import assert from "node:assert/strict";
import { after, test } from "node:test";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Ray, Raycaster, Scene, Vector2, Vector3 } from "three";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { OrbitCamera, hitGround } = await vite.ssrLoadModule("/src/core/camera.ts");
const { CameraSight, markSight } = await vite.ssrLoadModule("/src/core/cameraSight.ts");
const { Game, Scheduler } = await vite.ssrLoadModule("/src/core/game.ts");
const { Effects } = await vite.ssrLoadModule("/src/core/effects.ts");
const { basicAttack, castUltimate, followUpTarget, skillState } = await vite.ssrLoadModule("/src/core/skills.ts");
const { rpgStore, newGameState, migrateSave, saveMirror, readMirror, clearMirror, applySave } =
  await vite.ssrLoadModule("/src/core/rpg.ts");
const { LootSystem } = await vite.ssrLoadModule("/src/core/loot.ts");
const { Player } = await vite.ssrLoadModule("/src/core/player.ts");
const { WuxiaUI } = await vite.ssrLoadModule("/src/ui/wuxiaUI.ts");
const { equipItem, equipFromInventory, gameStore, makeItem } = await vite.ssrLoadModule("/src/core/items.ts");
const { createArrowGeometry, createShurikenGeometry, createBoss, createMinionRig } = await vite.ssrLoadModule("/src/core/meshFactory.ts");
const { modelYaw, poseEnemy, strideAt } = await vite.ssrLoadModule("/src/core/enemyMotion.ts");
const { CollisionWorld } = await vite.ssrLoadModule("/src/core/collision.ts");
const { EnemyManager, ProjectileSystem } = await vite.ssrLoadModule("/src/core/combat.ts");
const { buildCreek, villageHeight } = await vite.ssrLoadModule("/src/core/village.ts");
const { SceneManager } = await vite.ssrLoadModule("/src/core/scene.ts");
const { altarHeight } = await vite.ssrLoadModule("/src/core/ProceduralProps.ts");
const { WuxiaCharacterBuilder } = await vite.ssrLoadModule("/src/core/WuxiaCharacterBuilder.ts");

test("切图立即清除刀光、残影、延迟光环和火花", () => {
  const scene = new Scene();
  const fx = new Effects(scene);
  const p = new Vector3();
  fx.sweep(p, 0, 3, 2, 0xffffff);
  fx.slashLine(p, new Vector3(2, 0, 0));
  fx.afterimage(p, 0);
  fx.ring(p, 0.4, 3, 0xffffff, 0.5, 0.08);
  fx.spark(p, 5, 0xffffff);
  fx.seal(p, 3, 0xffffff);
  fx.fracture(p, 4, 0xffffff);
  fx.update(0.02);
  const visible = () => scene.children.filter(m => m.visible && m.count !== 0).length;
  assert.ok(visible() >= 4);
  fx.clear();
  assert.equal(visible(), 0);
  fx.update(0.1);
  assert.equal(visible(), 0);
});

test("火花只绘制存活实例，过期后停止绘制", () => {
  const scene = new Scene();
  const fx = new Effects(scene);
  const sparks = scene.children.find(m => m.isInstancedMesh);
  fx.spark(new Vector3(), 5, 0xffffff);
  fx.update(0.02);
  assert.equal(sparks.count, 5);
  fx.update(1);
  assert.equal(sparks.count, 0);
});

test("主角有可开关的描边，且描边跟随骨骼", () => {
  const rig = new WuxiaCharacterBuilder().build();
  assert.ok(rig.outlines.length > 0);
  for (const on of [false, true]) {
    rig.setOutline(on);
    for (const mesh of rig.outlines) {
      assert.equal(mesh.visible, on);
      assert.ok(mesh.parent.children.some(o => o !== mesh && o.geometry === mesh.geometry));
    }
  }
});

function skillScene(weaponId) {
  const tasks = [];
  const scene = new Scene();
  return {
    scene, tasks, weaponId, time: 0, aimAngle: Math.PI / 2, movers: [],
    aimPoint: new Vector3(), effects: new Effects(scene),
    scenes: { playRadius: 72, groundAt: () => 0 },
    player: {
      pos: new Vector3(0, 0, 48), dir: new Vector3(1, 0, 0),
      stats: { iaiBonus: 0, area: 0, atkMul: 0, flatAtk: 0 },
      qi: 100, invuln: 0, status: { canAct: true }, startAnim() {}, rig: {},
    },
    weaponAtkMul: 1, dmgMul: 1,
    combo: { onAttack: () => ({ chained: false }) },
    audio: { ultimate() {}, slash() {} }, showBanner() {},
    scheduler: { after: (delay, fn) => tasks.push({ delay, fn }) },
  };
}

function heroScene() {
  const game = skillScene("greatsword");
  game.trail = game.effects.trail(0xffffff);
  game.scenes.collision = { resolve() {} };
  game.player = new Player(game);
  return game;
}

test("小角度回头不挪脚，转身时支撑脚保持原地，另一脚迈出", () => {
  const p = heroScene().player;
  const { root, torso, head, footL, footR } = p.rig;
  const pos = foot => foot.getWorldPosition(new Vector3());
  const left = pos(footL), right = pos(footR);
  const idle = new Vector3();
  p.update(1 / 60, idle, 0.3, false);
  assert.ok(head.rotation.y > torso.rotation.y && torso.rotation.y > 0);
  for (let i = 0; i < 30; i++) p.update(1 / 60, idle, 0.3, false);
  assert.ok(pos(footL).distanceTo(left) < 1e-5 && pos(footR).distanceTo(right) < 1e-5);

  let raisedL = false, raisedR = false;
  for (let i = 0; i < 30; i++) {
    const prevL = pos(footL), prevR = pos(footR);
    p.update(1 / 60, idle, Math.PI, false);
    const l = pos(footL), r = pos(footR);
    if (l.y > left.y + 0.1) {
      assert.ok(r.distanceTo(prevR) < 1e-5);
      raisedL = true;
    }
    if (r.y > right.y + 0.1) {
      assert.ok(l.distanceTo(prevL) < 1e-5);
      raisedR = true;
    }
  }
  assert.ok(raisedL && raisedR && Math.cos(root.rotation.y) < -0.999);
  assert.deepEqual(p.pos, idle);
});

test("跨过正负 π 不绕圈，转身中出招仍立即按鼠标方向判定", () => {
  const game = heroScene();
  const p = game.player, idle = new Vector3();
  const from = Math.PI - 0.05;
  p.facing = p.rig.root.rotation.y = from;
  p.update(1 / 60, idle, -from, false);
  assert.equal(p.rig.root.rotation.y, from);
  assert.ok(p.facing > from && p.facing < Math.PI);
  for (let i = 0; i < 3; i++) p.update(1 / 60, idle, 0, false);
  game.comboSide = 1;
  game.combo.onAttack = () => ({ fast: 1 });
  game.armSnow = () => {};
  assert.ok(basicAttack(game));
  assert.equal(p.facing, game.aimAngle);
  for (let i = 0; i < 8; i++) p.update(1 / 60, idle, game.aimAngle, false);
  assert.ok(Math.abs(p.rig.root.rotation.y - game.aimAngle) < 0.05);
});

test("边走边横扫仍交替迈步，顶住障碍后停步", () => {
  const game = heroScene();
  const p = game.player;
  const height = foot => foot.getWorldPosition(new Vector3()).y;
  const standing = height(p.rig.footR);
  game.comboSide = 1;
  game.combo.onAttack = () => ({ fast: 1 });
  game.armSnow = () => {};
  assert.ok(basicAttack(game));
  const heights = [];
  const step = () => p.update(1 / 60, p.dir, p.facing, true);
  for (let frame = 0; frame < 40; frame++) {
    step();
    heights.push(height(p.rig.footR) - height(p.rig.footL));
  }
  assert.equal(p.anim, "slash");
  assert.ok(Math.max(...heights) > 0.1 && Math.min(...heights) < -0.1);
  const wall = p.pos.clone();
  game.scenes.collision.resolve = pos => pos.copy(wall);
  for (let frame = 0; frame < 40; frame++) step();
  for (const foot of [p.rig.footL, p.rig.footR]) assert.ok(Math.abs(height(foot) - standing) < 0.001);
});

test("刀剑连挥沿两侧交替，命中帧对准木桩，收势不拖光", t => {
  const before = gameStore.getState();
  t.after(() => gameStore.setState(before));
  for (const id of ["greatsword", "odachi", "sword", "katana"]) {
    const item = makeItem(id, 1, 1);
    item.affixes = [];
    equipItem(0, item);
    const game = heroScene();
    Object.assign(game, { weaponId: id, comboSide: 1, comboIdx: 0, aimAngle: 0, leftDown: true, armSnow() {} });
    game.combo.onAttack = () => ({ fast: 1 });
    const p = game.player, idle = new Vector3();
    const tick = () => p.update(1 / 60, idle, 0, false);
    const tip = () => p.weapon.tip.getWorldPosition(new Vector3());
    for (const side of [1, -1]) {
      assert.ok(basicAttack(game));
      const hit = Math.ceil(game.tasks.at(-1).delay * 60);
      for (let i = 1; i <= hit; i++) {
        tick();
        if (i === Math.floor(hit / 2)) {
          assert.ok(side * tip().x > 1 && !p.cutting, id);
        }
      }
      assert.ok(p.cutting && Math.abs(tip().x) < 0.15 && tip().z > 2, id);
      if (id === "greatsword" || id === "odachi") {
        const hilt = p.weapon.group.localToWorld(new Vector3(0, -0.2, 0));
        assert.ok(p.rig.handL.getWorldPosition(new Vector3()).distanceTo(hilt) < 0.03, id);
      }
      for (let i = hit; i < Math.ceil(p.animDur * 60) + 3; i++) tick();
      assert.ok(!p.cutting && side * tip().x < -1, id);
    }
    game.leftDown = false;
    for (let i = 0; i < 30; i++) tick();
    assert.ok(Math.abs(tip().x) < 0.8 && p.rig.body.position.z === 0, id);
    assert.deepEqual(p.pos, idle);
  }
});

function fighter(kind) {
  return { kind, pos: new Vector3(), stride: strideAt(0, 0), y: 0, yaw: 0,
    state: "chase", speed: 3, timer: 0, flash: 0, boss: kind === "boss" };
}

test("狼扑过目标后落地才回身，下一次起手对准目标", () => {
  const wolf = fighter("wolf");
  wolf.state = "attack";
  wolf.lungeDir = new Vector3(0, 0, 1);
  wolf.yaw = Math.PI;
  assert.equal(modelYaw(wolf, 1 / 60), 0);
  wolf.state = "chase";
  const turn = Math.abs(modelYaw(wolf, 1 / 60));
  assert.ok(turn > 0 && turn < Math.PI / 2);
  wolf.state = "windup";
  assert.equal(modelYaw(wolf, 1 / 60), wolf.yaw);
});

test("同批山贼各自迈步和收招，挥击经过正前方，不改变碰撞位置", () => {
  const rig = createMinionRig("bandit");
  const a = fighter("bandit"), b = fighter("bandit");
  const tick = (e, wind = 0, release = 0) => poseEnemy(rig, e, 0, 1 / 60, wind, release);
  const tip = () => rig.handR.localToWorld(new Vector3(0, 0, 1)).sub(a.pos);
  const steps = [];
  for (let i = 0; i < 32; i++) {
    a.pos.z += a.speed / 60;
    tick(a);
    steps.push(rig.legR.position.y - rig.legL.position.y);
    tick(b);
    assert.equal(rig.legR.position.y + rig.legL.position.y, 0);
  }
  assert.ok(Math.max(...steps) > 0.1 && Math.min(...steps) < -0.1);
  const pos = a.pos.clone();
  a.state = "windup";
  tick(a, 0.65);
  assert.ok(tip().x > 1);
  a.state = "attack";
  tick(a, 1);
  assert.ok(Math.abs(tip().x) < 0.25 && tip().z > 1.5);
  tick(a, 1, 0.36);
  assert.ok(tip().x < -1);
  tick(b);
  assert.equal(Math.abs(rig.body.rotation.y), 0);
  assert.deepEqual(a.pos, pos);
});

test("寨主举刀震地、压肩冲锋，禅师合掌到音波爆发时才展臂", () => {
  const e = fighter("boss");
  const judge = createBoss(), zen = createBoss("zen");
  const tick = (rig, wind, release = 0) => poseEnemy(rig, e, 0, 1 / 60, wind, release);
  const hand = arm => arm.getWorldPosition(new Vector3());
  e.bossMove = "quake";
  tick(judge, 0.67);
  assert.ok(hand(judge.handR).y > 3.6 && hand(judge.handL).y > 3.6);
  tick(judge, 1);
  assert.ok(hand(judge.handR).y < 0.8 && hand(judge.handL).y < 0.8);
  e.bossMove = "charge";
  tick(judge, 0.67);
  assert.ok(judge.body.rotation.x > 0.25 && hand(judge.handL).z > hand(judge.handR).z + 2);
  e.bossVariant = "zen";
  e.bossMove = "sonic";
  const span = () => hand(zen.handR).distanceTo(hand(zen.handL));
  tick(zen, 1, 0.7);
  assert.ok(span() < 0.5);
  tick(zen, 1, 1);
  assert.ok(span() > 3.5);
  e.state = "stun";
  tick(zen, 0);
  assert.ok(hand(zen.handR).y < 1.4 && zen.body.rotation.x > 0.4);
});

test("泰山压顶在空中收腿举剑，落地时下压，随后恢复站姿", () => {
  const game = heroScene();
  const p = game.player;
  game.aimPoint.set(4, 0, 0);
  assert.ok(castUltimate(game));
  const tick = () => p.update(1 / 60, new Vector3(), game.aimAngle, false);
  const height = obj => obj.getWorldPosition(new Vector3()).y - p.jumpY;
  const landing = Math.ceil(game.tasks[0].delay * 60);
  const apex = Math.floor(landing / 2);
  for (let i = 0; i < apex; i++) tick();
  assert.ok(p.jumpY > 3 && height(p.rig.footR) > 0.3);
  assert.ok(height(p.weapon.tip) > height(p.rig.head));
  for (let i = apex; i < landing; i++) tick();
  assert.equal(p.jumpY, 0);
  assert.deepEqual(p.pos.toArray(), game.aimPoint.toArray());
  assert.ok(height(p.weapon.tip) < 0.4 && p.rig.body.position.y < 0.7);
  for (let i = 0; i < 25; i++) tick();
  assert.equal(p.anim, "none");
  assert.ok(p.rig.body.position.y >= 0.88);
});

test("天工城出生点施展居合，落点和刀光均沿原方向前进 6 米", () => {
  const game = skillScene("odachi");
  assert.equal(castUltimate(game), true);
  game.tasks.find(t => t.delay < 0.13).fn();
  const line = game.scene.children.find(m => m.visible && m.isMesh && !m.isInstancedMesh);
  const tip = line.localToWorld(new Vector3(0, 0, 1));
  game.time = 0.13;
  assert.equal(game.movers[0].update(0.13), false);
  assert.deepEqual(game.player.pos.toArray(), [6, 0, 48]);
  assert.ok(tip.distanceTo(new Vector3(6, 1, 48)) < 1e-6);
});

test("箭雨三波共 30 次落点，箭和拖影一并回收", () => {
  const game = skillScene("bow");
  game.arrowGeo = createArrowGeometry();
  const before = game.scene.children.length;
  let hits = 0;
  const target = { pos: game.aimPoint, radius: 5 };
  game.enemies = { alive: () => [target], damage: (_, dmg) => {
    assert.ok(dmg > 17 && dmg < 20, "箭雨仍按起手时的弓计算伤害");
    hits++;
  } };
  assert.equal(castUltimate(game), true);
  game.weaponId = "greatsword";
  game.player.meleeEpoch = 1;
  const [rain] = game.movers;
  const batches = game.scene.children.slice(before);
  assert.equal(batches.length, 2);
  for (const wave of game.tasks) {
    wave.fn();
    rain.update(0.01);
    assert.ok(batches.every(m => m.isInstancedMesh && m.count === 10));
    rain.update(0.6);
  }
  assert.equal(hits, 30);
  rain.dispose();
  assert.ok(batches.every(m => !m.parent));
});

test("天女散花最多弹射四次，每个敌人只命中一次", () => {
  const game = skillScene("shuriken");
  game.player.pos.set(0, 0, 0);
  game.player.stats.extraShuriken = 0;
  game.handPos = () => new Vector3(0, 1.1, 0);
  game.rollCrit = () => false;
  game.audio.metal = () => {};
  const hits = [];
  const enemies = Array.from({ length: 6 }, (_, id) => ({
    id, pos: new Vector3((id + 1) * 2, 0, 0), radius: 0.4,
  }));
  game.enemies = { alive: () => enemies, damage: e => hits.push(e.id) };
  game.projectiles = new ProjectileSystem(game, createArrowGeometry(), createShurikenGeometry());
  assert.equal(castUltimate(game), true);
  for (let i = 0; i < 60; i++) game.projectiles.update(1 / 60);
  assert.deepEqual(hits, [0, 1, 2, 3, 4]);
  assert.equal(game.projectiles.tails.count, 0);
});

test("祭坛预警贴合台面、台阶和八角边缘", () => {
  assert.equal(altarHeight(0, 0), 1.07);
  assert.equal(altarHeight(0, 8), 0.18);
  assert.equal(altarHeight(5, 5), 0.42);
  assert.equal(altarHeight(6, 6), 0);
});

test("自由镜头跨过 ±π，移动、导览始终与屏幕方向一致；两端缩放均可复位", () => {
  const camera = new PerspectiveCamera(), orbit = new OrbitCamera(), sight = new CameraSight();
  const pos = new Vector3(2, 0.3, -7);
  const place = () => orbit.place(camera, pos, 1, 1 / 60, sight, true);
  place();
  const original = camera.position.clone();
  assert.ok(original.distanceTo(new Vector3(15.5, 17.8, 6.5)) < 1e-6);
  const start = orbit.arrow(8.8, -51);
  for (let i = 1; i <= 360; i++) {
    const last = camera.position.clone();
    orbit.rotate(-Math.PI / 180 / 0.006, 0);
    place();
    assert.ok(camera.position.distanceTo(last) < 0.34);
    const forward = camera.getWorldDirection(new Vector3()).setY(0).normalize();
    assert.ok(forward.dot(orbit.direction(0, 1)) > 0.99999);
    assert.equal(orbit.arrow(forward.x, forward.z), "↑");
    assert.equal(orbit.arrow(-forward.z, forward.x), "→");
    if (i === 180) assert.equal(orbit.arrow(8.8, -51), "↙");
  }
  assert.equal(start, "↗");
  assert.ok(camera.position.distanceTo(original) < 1e-6);
  for (const sign of [-1, 1]) {
    orbit.rotate(500, sign * 800);
    assert.equal(Math.round(orbit.pitch * 180 / Math.PI), sign === 1 ? 75 : 15);
    for (let i = 0; i < 20; i++) orbit.wheel(sign);
    assert.equal(orbit.zoom, sign === 1 ? 1.5 : 0.42);
    orbit.select("classic", 0);
    place();
    assert.ok(camera.position.distanceTo(original) < 1e-6);
  }
});

test("第三人称只在切入时对准身后，首领倍率不写回设置，切图立即落位", () => {
  const camera = new PerspectiveCamera(), orbit = new OrbitCamera(), sight = new CameraSight();
  const p = new Vector3();
  orbit.select("third", 1.2);
  const forward = new Vector3(Math.sin(1.2), 0, Math.cos(1.2));
  assert.ok(forward.dot(orbit.direction(0, 1)) > 0.99999);
  orbit.rotate(70, 20);
  orbit.wheel(-1);
  const { yaw, pitch, zoom } = orbit;
  const distance = () => camera.position.distanceTo(p.clone().setY(p.y + 1.1));
  orbit.place(camera, p, 1, 0, sight, true);
  const base = distance();
  for (let n = 0; n < 2; n++) {
    for (const scale of [1.16, 1]) {
      for (let i = 0; i < 300; i++) orbit.place(camera, p, scale, 1 / 60, sight);
      assert.ok(Math.abs(distance() / base - scale) < 0.001);
    }
    p.set(10, 0.3, n ? 50 : -50);
    orbit.place(camera, p, 1, 0, sight, true);
    assert.ok(Math.abs(distance() - base) < 1e-6);
    assert.deepEqual([orbit.yaw, orbit.pitch, orbit.zoom], [yaw, pitch, zoom]);
  }
});

test("地面拾取优先近处台阶，箭雨中心在台面；无落点不耗真气、冷却或连携", () => {
  const out = new Vector3();
  const ray = new Ray(new Vector3(0, 2, 10), new Vector3(0, -0.1, -1).normalize());
  const scene = { playRadius: 38, groundAt: altarHeight };
  assert.ok(hitGround(ray, scene, out).distanceTo(new Vector3(0, 1.07, 0.7)) < 0.001);
  const bow = skillScene("bow");
  bow.arrowGeo = createArrowGeometry();
  bow.scenes = scene;
  bow.aimPoint.copy(out);
  assert.ok(castUltimate(bow));
  assert.ok(bow.effects.strokes.some(s => s.mesh.visible && s.mesh.position.distanceTo(out) < 0.13));
  const step = { playRadius: 38, groundAt: (_, z) => z > 7 && z < 7.5 ? 1.8 : 0 };
  assert.ok(Math.abs(hitGround(ray, step, out).z - 7.5) < 0.001);
  ray.direction.y *= -1;
  for (const id of ["bow", "greatsword", "katana"]) {
    const game = skillScene(id);
    game.aimPoint = hitGround(ray, scene, out);
    game.ultCd = 0;
    game.toast = () => {};
    game.combo.onAttack = () => assert.fail("消耗了连携");
    assert.equal(game.aimPoint, null);
    assert.equal(castUltimate(game), false);
    assert.deepEqual([game.player.qi, game.ultCd, game.tasks.length, game.movers.length], [100, 0, 0, 0]);
  }
});

test("遮挡只淡化命中的屋顶组，切图恢复共享材质；厚墙拉近，绕开后平滑退出", () => {
  const sight = new CameraSight(), scene = new Group(), roof = new Group();
  const mat = new MeshStandardMaterial(), geo = new BoxGeometry(5, 0.2, 4);
  const tile = new Mesh(geo, mat), ridge = tile.clone(), other = tile.clone();
  tile.position.set(0, 3, 5);
  ridge.position.set(0, 4, 8);
  other.position.set(10, 3, 5);
  roof.add(tile, ridge);
  markSight(roof);
  markSight(other);
  scene.add(roof, other);
  const eye = new Vector3(0, 5, 10), p = new Vector3();
  sight.setScene(scene);
  sight.update(eye, p, 0, 1 / 60);
  assert.ok(tile.material.opacity < 0.3 && ridge.material.opacity < 0.3);
  assert.equal(other.material.opacity, 1);
  const wall = new Mesh(new BoxGeometry(6, 5, 0.6), mat);
  wall.position.set(0, 2.5, 4);
  markSight(wall, "wall");
  const next = new Group();
  next.add(wall);
  sight.setScene(next);
  assert.equal(tile.material, mat);
  assert.equal(ridge.material, mat);
  const camera = new PerspectiveCamera(), orbit = new OrbitCamera();
  orbit.select("third", Math.PI);
  const place = () => orbit.place(camera, p, 1, 1 / 60, sight);
  place();
  assert.ok(camera.position.z < 3.7 && camera.position.z > 3);
  orbit.yaw = Math.PI / 2;
  place();
  assert.ok(camera.position.x < 5);
  for (let i = 0; i < 120; i++) place();
  assert.ok(camera.position.x > 10);
});

function bindControls(t, game) {
  const canvas = Object.assign(new EventTarget(), { classList: { add() {}, remove() {} } });
  globalThis.window = Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 });
  globalThis.document = Object.assign(new EventTarget(), { getElementById: () => new EventTarget() });
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  Object.assign(game, {
    started: true, renderer: { domElement: canvas }, keys: new Set(), orbit: new OrbitCamera(),
    ndc: new Vector2(), pointerDowns: 0, updateAim() {},
  });
  game.bindInput();
  const send = (target, type, data) => target.dispatchEvent(Object.assign(new Event(type), data));
  return { canvas, send };
}

function swapScene(t) {
  const before = gameStore.getState();
  t.after(() => gameStore.setState(before));
  equipItem(0, makeItem("greatsword", 1, 1));
  equipItem(1, makeItem("bow", 1, 1));
  const game = heroScene();
  for (const key of ["weaponId", "weaponAtkMul"]) delete game[key];
  Object.setPrototypeOf(game, Game.prototype);
  Object.assign(game, {
    basicReadyAt: [0, 0], attacks: 0, comboSide: 1, comboIdx: 0, ultCd: 1,
    enemies: { alive: () => [] }, onWeaponSwapped() {}, toast() {},
  });
  game.combo = { swaps: 0, onSwap() { this.swaps++; }, onAttack: () => ({ fast: 1 }) };
  const { canvas, send } = bindControls(t, game);
  const key = (key, repeat = false) => send(window, "keydown", { key, repeat });
  return { game, p: game.player, key, send, canvas };
}

test("Tab 长按只易武一次，重复选中或空槽不打断蓄力、不加冷却", t => {
  const { game, p, key, send, canvas } = swapScene(t);
  key("Tab");
  assert.equal(p.activeSlot, 1);
  assert.equal(game.basicCd, 0.2);
  assert.ok(p.invuln > 0);
  game.time += 0.3;
  send(canvas, "mousedown", { button: 0, clientX: 120, clientY: 120 });
  key("Tab", true);
  assert.deepEqual([p.activeSlot, game.combo.swaps], [1, 1]);
  key("2");
  equipItem(0, null);
  key("Tab");
  assert.deepEqual([p.activeSlot, game.combo.swaps, p.drawing, game.basicCd], [1, 1, true, 0]);
});

test("按住蓄力切回重剑不自动挥剑，松开不射箭；新输入可出招", t => {
  const { game, p, key, send, canvas } = swapScene(t);
  key("2");
  send(canvas, "mousedown", { button: 0, clientX: 120, clientY: 120 });
  assert.ok(p.drawing && game.leftDown);
  p.anim = "shoot";
  p.drawT = 0.6;
  key("1");
  assert.deepEqual([game.leftDown, p.drawing, p.drawT, p.anim], [false, false, 0, "none"]);
  send(window, "mouseup", { button: 0 });
  key("j");
  assert.equal(p.anim, "slash");
  assert.equal(game.ultCd, 1);
});

test("普攻间隔各槽独立，快速换回不能跳过原槽收招", t => {
  const { game, p, key } = swapScene(t);
  key("2");
  game.basicCd = 0.55;
  key("1");
  key("j");
  assert.equal(p.anim, "slash");
  game.time += 0.2;
  key("2");
  assert.ok(Math.abs(game.basicCd - 0.35) < 1e-6);
  key("1");
  key("j");
  assert.equal(game.attacks, 1);
  game.time += 1;
  key("j");
  assert.equal(game.attacks, 2);
});

test("近战普攻命中前换兵不再打出旧招，切回也不补刀；命中后换兵保留这次伤害", t => {
  const { game, p, key } = swapScene(t);
  const dummy = { pos: p.pos.clone().add(new Vector3(2, 0, 0)), radius: 0.5 };
  let hits = 0, sweeps = 0;
  game.enemies = { alive: () => [dummy], damage: () => hits++ };
  game.rollCrit = () => false;
  game.effects.sweep = () => sweeps++;
  for (const swapBack of [false, true]) {
    assert.ok(basicAttack(game));
    const impact = game.tasks.pop();
    key("2");
    if (swapBack) key("1");
    impact.fn();
    assert.deepEqual([hits, sweeps, p.anim], [0, 0, "none"]);
    key("1");
  }
  assert.ok(basicAttack(game));
  game.tasks.pop().fn();
  key("2");
  assert.deepEqual([hits, sweeps], [1, 1]);
});

test("按下即区分转镜与攻击；先松 Alt、移出、失焦或暂停均不放箭", t => {
  const game = Object.assign(Object.create(Game.prototype), { player: { status: { canAct: true } } });
  Object.defineProperty(game, "weaponId", { value: "bow" });
  const { canvas, send } = bindControls(t, game);
  for (const button of [0, 1]) {
    send(canvas, "mousedown", { button, altKey: true, clientX: 100, clientY: 100 });
    send(canvas, "mousemove", { buttons: button ? 4 : 1, altKey: true, clientX: 180, clientY: 75 });
    if (!button) send(window, "keyup", { key: "Alt" });
    else send(canvas, "mouseleave");
    assert.equal(game.orbitDrag, null);
    send(window, "mouseup", { button });
    assert.equal(game.pointerDowns, 0);
  }
  for (const pause of [true, false]) {
    game.paused = false;
    send(window, "keydown", { key: "w", code: "KeyW" });
    send(canvas, "mousedown", { button: 0, clientX: 110, clientY: 120 });
    assert.ok(game.player.drawing && game.leftDown);
    if (pause) game.paused = true;
    else send(window, "blur");
    send(window, "mouseup", { button: 0 });
    assert.deepEqual([game.player.drawing, game.player.drawT, game.leftDown, game.keys.size], [false, 0, false, 0]);
  }
});

test("震屏不改变准星射线，首领离开视野距离后恢复玩家缩放", () => {
  const camera = new PerspectiveCamera(44, 1.6, 0.1, 420);
  const game = Object.assign(Object.create(Game.prototype), {
    camera, orbit: new OrbitCamera(), ndc: new Vector2(0.28, 0.1),
    player: { pos: new Vector3() }, scenes: { sight: new CameraSight(), groundAt: () => 0, playRadius: 38 },
    enemies: { boss: { pos: new Vector3(2, 0, 2) } }, groundHit: new Vector3(),
    raycaster: new Raycaster(), steadyEye: new Vector3(), shake: 1, shakeScale: 1,
  });
  game.updateAim(0, true);
  const eye = camera.position.clone(), aim = game.aimPoint.clone();
  let frame;
  game.composer = { render() { frame = camera.position.clone(); camera.updateMatrixWorld(); } };
  game.render();
  assert.ok(!frame.equals(eye) && camera.position.equals(eye));
  game.shakeScale = 0;
  game.render();
  assert.ok(frame.equals(eye));
  game.updateAim();
  assert.ok(game.aimPoint.distanceTo(aim) < 1e-7);
  game.enemies.boss.pos.z = 20;
  for (let i = 0; i < 300; i++) game.updateAim(1 / 60);
  assert.ok(camera.position.distanceTo(new Vector3(13.5, 17.5, 13.5)) < 0.01);
});

function arena(t) {
  const ctx = swapScene(t);
  const { game, p } = ctx;
  Object.assign(game, {
    scheduler: new Scheduler(), rage: 0, shake: 0, hitstop: 0, hits: 0, ultCd: 0,
    ui: { flashHurt() {}, spawnFloater() {}, bossHp() {}, banner() {} },
    stunHalos: { show() {} }, encounters: { interact: () => false }, loot: { takeNearest() {} },
  });
  Object.assign(game.audio, { dash() {}, hurt() {}, roar() {}, metal() {}, hit() {} });
  game.scenes.collision = new CollisionWorld();
  game.enemies = new EnemyManager(game, null);
  game.projectiles = new ProjectileSystem(game, createArrowGeometry(), createShurikenGeometry());
  const tick = (dt = 1 / 60) => {
    game.time += dt;
    game.tryBasic(false);
    p.update(dt, new Vector3(), game.aimAngle, false);
    game.scheduler.update(dt);
    game.enemies.update(dt);
    game.projectiles.update(dt);
  };
  return { ...ctx, tick, foes: game.enemies };
}

test("猎弓左键、J 和无指针点击共用 0.7 秒间隔，切回也不重置", t => {
  const { game, p, key, send, canvas } = arena(t);
  key("2");
  p.stats.haste = 0;
  const arrows = game.projectiles.pools.arrow.items;
  const mouse = { button: 0, clientX: 400, clientY: 300 };
  const click = () => {
    send(canvas, "mousedown", mouse);
    send(window, "mouseup", mouse);
    send(canvas, "click", { ...mouse, detail: 1 });
  };
  for (let i = 0; i < 10; i++) {
    game.time = i / 10;
    if (i === 0 || i % 3 === 2) click();
    else if (i % 3 === 1) { key("j"); send(window, "keyup", { key: "j" }); }
    else send(canvas, "click", { detail: 0 });
    if (i === 2) { key("1"); key("2"); }
    assert.equal(arrows.length, i < 7 ? 1 : 2);
    assert.ok(!p.drawing);
  }
  game.time = 1.4;
  p.stats.haste = 0.4;
  send(canvas, "click", { detail: 0 });
  assert.equal(arrows.length, 3);
  assert.ok(arrows.every(a => a.pierce === 0 && a.vel.length() === 24));
  assert.ok(Math.abs(game.basicCd - 0.5) < 1e-6);
});

test("猎弓轻点只搭箭，超过 0.2 秒才聚气，满弓箭头和箭迹更亮", t => {
  const { game, p, key, tick, send, canvas } = arena(t);
  key("2");
  const { nock, wind, bladeMats } = p.weapon;
  const mouse = { button: 0, clientX: 400, clientY: 300 };
  const frames = n => { for (let i = 0; i < n; i++) tick(); };
  send(canvas, "mousedown", mouse);
  frames(12);
  assert.ok(nock.visible && !wind.visible);
  const dim = bladeMats[0].emissiveIntensity;
  send(window, "mouseup", mouse);
  const [quick] = game.projectiles.pools.arrow.items;
  assert.ok(Math.abs(quick.vel.length() - (24 + 34 * 0.2 / 1.15)) < 1e-6);
  key("j");
  frames(12);
  assert.ok(!wind.visible);
  tick();
  assert.ok(wind.visible && wind.material.opacity > 0 && wind.material.opacity < 0.01);
  frames(27);
  const mid = wind.material.opacity;
  assert.ok(mid > 0.1 && bladeMats[0].emissiveIntensity === dim);
  frames(29);
  assert.ok(wind.material.opacity > mid && bladeMats[0].emissiveIntensity > dim);
  send(window, "keyup", { key: "j" });
  const full = game.projectiles.pools.arrow.items.at(-1);
  assert.ok(full.color.b > quick.color.b && full.vel.length() === 58);
  tick();
  assert.ok(!nock.visible && !wind.visible);
});

test("猎弓由起手键松弦，1.15 秒满弓；另一键不能抢放，拉弓、射出和命中不冒火花", t => {
  const { game, p, foes, key, tick, send, canvas } = arena(t);
  const mouse = { button: 0, clientX: 400, clientY: 300 };
  const releaseJ = () => send(window, "keyup", { key: "j" });
  const arrows = game.projectiles.pools.arrow.items;
  game.effects.spark = () => assert.fail("猎弓普攻不应产生火花");
  key("2");
  key("j");
  for (let i = 0; i < 68; i++) tick();
  send(canvas, "mousedown", mouse);
  send(window, "mouseup", mouse);
  key("j", true);
  assert.ok(p.drawT > 0.98 && p.drawT < 1 && p.weapon.nock.visible && !arrows.length);
  tick();
  assert.equal(p.drawT, 1);
  releaseJ();
  assert.equal(arrows.length, 1);
  assert.deepEqual([arrows[0].pierce, arrows[0].vel.length()], [2, 58]);
  const dummy = foes.spawnDummy(new Vector3(3, 0, 0));
  send(canvas, "mousedown", mouse);
  key("j");
  releaseJ();
  assert.ok(p.drawing && game.leftDown);
  for (let i = 0; i < 69; i++) tick();
  assert.equal(dummy.dummyHits, 1);
  send(window, "mouseup", mouse);
  assert.equal(arrows.length, 2);
  assert.equal(arrows[1].pierce, 2);
});

test("J 蓄力在换兵、闪避、暂停和失焦时取消，松手不补箭", t => {
  const { game, p, key, tick, send } = arena(t);
  key("2");
  for (const cancel of [() => {key("1"); key("2");}, () => send(window, "blur"),
    () => {game.paused = true; game.paused = false;}, () => key(" ")]) {
    key("j");
    tick();
    assert.ok(p.drawing);
    cancel();
    send(window, "keyup", { key: "j" });
    tick();
    assert.deepEqual([p.drawing, p.drawT, p.weapon.nock.visible, game.basicCd], [false, 0, false, 0]);
    assert.equal(game.projectiles.pools.arrow.items.length, 0);
  }
});

test("本机恢复点按账号隔离，不覆盖手动档，断网、写满和重开均保留正确状态", t => {
  const { game, p } = arena(t);
  const previous = rpgStore.getState();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const storage = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } });
  t.after(() => {
    rpgStore.setState(previous);
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const alice = "hero+1@example.org", bob = "hero_1@example.org";
  const manual = migrateSave({ version: 2, time: 1000, rpg: { level: 6 } });
  saveMirror(alice, manual);
  rpgStore.setState({ savedAt: manual.time, hasSave: true });
  game.accountEmail = alice;
  game.scenes.current = "capital";
  gameStore.setState({ inventory: [makeItem("sword")] });
  game.rage = 57;
  game.autosave();
  const auto = readMirror(alice, "auto");
  assert.equal(auto.scene, "capital");
  assert.equal(auto.rage, 57);
  assert.equal(auto.inventory.length, 1);
  assert.equal(readMirror(bob, "auto"), null);
  assert.equal(readMirror(alice).time, 1000);
  assert.equal(readMirror(alice).insightPoints, 3);
  assert.equal(rpgStore.getState().savedAt, 1000);
  game.accountEmail = bob;
  game.rage = 29;
  game.autosave();
  assert.equal(readMirror(bob, "auto").rage, 29);
  assert.equal(readMirror(alice, "auto").rage, 57);
  p.dead = true;
  game.rage = 0;
  game.autosave();
  assert.equal(readMirror(bob, "auto").rage, 29);
  p.dead = false;
  localStorage.setItem = () => { throw new Error("quota"); };
  const messages = [];
  game.toast = msg => messages.push(msg);
  game.autosave();
  assert.match(messages.at(-1), /失败/);
  assert.equal(readMirror(bob, "auto").rage, 29);
  newGameState();
  assert.equal(gameStore.getState().inventory.length, 0);
  auto.inventory[0].uid = 5000;
  applySave(auto, 1000);
  assert.ok(makeItem("spear").uid > 5000);
  assert.equal(rpgStore.getState().savedAt, 1000);
  assert.equal(gameStore.getState().inventory[0].weaponId, "sword");
  clearMirror(alice);
  assert.equal(readMirror(alice), null);
  assert.equal(readMirror(alice, "auto"), null);
  assert.equal(readMirror(bob, "auto").rage, 29);
});

test("轻功与掠影步共用调息，真气不足、受控时说明原因且不扣资源", t => {
  const { game, p, key } = arena(t);
  const messages = [];
  game.toast = msg => messages.push(msg);
  p.qi = 8;
  key("Shift");
  assert.match(messages.at(-1), /22/);
  assert.deepEqual([p.qi, p.dashCd], [8, 0]);
  key(" ");
  assert.deepEqual([p.qi, p.dashCd], [0, 1.05]);
  assert.equal(skillState(game, "shadow").label, skillState(game, "dash").label);
  key("Shift");
  assert.match(messages.at(-1), /共用/);
  p.qi = 22;
  p.dashCd = 0;
  key("Shift");
  assert.deepEqual([p.qi, p.dashCd], [0, 3.2]);
  assert.equal(skillState(game, "dash").label, "3.2");
  p.dashCd = 0;
  p.qi = 50;
  p.status.apply("STUN", { dur: 1 });
  key(" ");
  assert.match(messages.at(-1), /受控/);
  assert.equal(p.qi, 50);
});

test("技能栏与出招共用真气门槛，战意满可不耗气施展江湖绝学", t => {
  const { game, p } = arena(t);
  const messages = [];
  game.toast = msg => messages.push(msg);
  p.qi = 21;
  assert.equal(skillState(game, "dash").label, "");
  assert.equal(skillState(game, "shadow").label, "缺气");
  assert.equal(castUltimate(game), false);
  assert.match(messages.at(-1), /30/);
  game.artCd = 0;
  assert.equal(game.castArt(), false);
  assert.match(messages.at(-1), /60/);
  game.rage = 100;
  assert.equal(skillState(game, "art").label, "");
  assert.ok(game.castArt());
  assert.deepEqual([p.qi, game.rage, game.artCd], [21, 0, 9]);
  assert.equal(game.castArt(), false);
  assert.match(messages.at(-1), /调息/);
});

test("拾取高战力兵器只入行囊，不抢手持、不挤掉第 1 件物品", t => {
  const { game, p } = arena(t);
  const inventory = Array.from({ length: 16 }, () => makeItem("sword"));
  gameStore.setState({ inventory });
  const before = gameStore.getState();
  const loot = new LootSystem(game);
  const item = makeItem("spear", 3, 1);
  item.power = 9999;
  game.scenes.groundAt = () => 1;
  const feedback = [];
  game.audio.pickup = rarity => feedback.push(rarity);
  game.ui.banner = text => feedback.push(text);
  game.effects.spark = game.effects.ring = () => assert.fail("拾取不应触发战斗粒子");
  loot.spawn(p.pos, item);
  loot.update(1 / 60);
  assert.equal(loot.nearest.pos.y, 1);
  loot.takeNearest();
  loot.takeNearest();
  const after = gameStore.getState();
  assert.deepEqual(after.slots, before.slots);
  assert.equal(p.activeSlot, before.active);
  assert.deepEqual(after.inventory, [...inventory, item]);
  const state = rpgStore.getState();
  t.after(() => rpgStore.setState(state));
  for (const kind of ["stone", "coin"]) {
    loot.spawnMaterial(kind, p.pos, 3);
    loot.update(1 / 60);
    loot.takeNearest();
  }
  assert.deepEqual(feedback, [3, 3, "极品 现 世", 1, 0]);
  assert.equal(game.shake, 0);
  assert.equal(rpgStore.getState().stones, state.stones + 3);
  assert.equal(rpgStore.getState().copper, state.copper + 3);
});

test("挥空和普通命中不溅火花，铜人、正面格挡和破韧有不同力度", t => {
  const { game, foes, key, tick } = arena(t);
  const sparks = [];
  game.effects.spark = (_, count) => sparks.push(count);
  key("j");
  for (let i = 0; i < 32; i++) tick();
  const monk = foes.spawn("monk", new Vector3(0, 0, -2));
  foes.damage(monk, 1);
  Object.assign(monk, { state: "windup", yaw: Math.PI });
  foes.damage(monk, 1);
  const bronze = foes.spawn("bronze", new Vector3(3, 0, 0));
  foes.damage(bronze, 1, { spark: false });
  assert.deepEqual(sparks, []);
  foes.damage(bronze, 1);
  monk.yaw = 0;
  foes.damage(monk, 1);
  assert.deepEqual(sparks, [4, 8]);
  const state = rpgStore.getState();
  t.after(() => rpgStore.setState(state));
  game.onEnemyKilled = () => {};
  const bandit = foes.spawn("bandit", new Vector3(2, 0, 0));
  foes.damage(bandit, bandit.hp);
  assert.equal(bandit.state, "dead");
  assert.deepEqual(sparks, [4, 8]);
  const elite = foes.spawn("elite", new Vector3(-2, 0, 0));
  foes.damage(elite, 1, { poise: 200 });
  assert.equal(sparks.at(-1), 22);
});

test("青溪村石桥的可走高度贴合石板，两侧有栏，桥外仍可涉水", t => {
  const root = new Group(), col = new CollisionWorld();
  globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {}, fillText() {} }) }) };
  t.after(() => { delete globalThis.document; });
  buildCreek(root, col);
  root.updateMatrixWorld();
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  for (let z = -11.29; z < -3.9; z += 0.11) {
    assert.ok(col.isFree(0, z, 0.42));
    ray.ray.origin.set(0, 5, z);
    const [top] = ray.intersectObjects(root.children);
    assert.ok(Math.abs(top.point.y - villageHeight(0, z)) < 0.01);
  }
  assert.ok(!col.isFree(-2, -7.6, 0.42) && !col.isFree(2, -7.6, 0.42));
  assert.ok(villageHeight(3, -7.6) < 0);
});

test("切图时只推进当前地图的行人、NPC 和传送圈", () => {
  const updates = [];
  const npc = { updateSecondary: () => updates.push("村长") };
  const ring = () => ({ group: { parent: { visible: false } }, runes: { rotation: { z: 0 } },
    ring: { scale: { setScalar() {} }, material: {} } });
  const village = ring(), wild = ring();
  const s = Object.assign(Object.create(SceneManager.prototype), {
    elapsed: { village: 0, capital: 0, wilderness: 0 }, windUniforms: { uTime: {} },
    villageNpcs: [npc], lanterns: [], smoke: [], creek() {}, portals: [village, wild],
    capitalFx: { npcs: [], update: () => updates.push("市集") },
  });
  for (const current of ["village", "capital", "wilderness", "village"]) {
    s.current = current;
    village.group.parent.visible = current === "village";
    wild.group.parent.visible = current === "wilderness";
    s.update(1);
  }
  assert.deepEqual(updates, ["村长", "市集", "村长"]);
  assert.equal(village.runes.rotation.z, 1.8);
  assert.equal(wild.runes.rotation.z, 0.9);
});

test("完美闪避只奖励一次实际交锋，F 消耗追击，重复判定不续时", t => {
  const { game, p, foes, key, tick } = arena(t);
  const e = foes.spawn("elite", new Vector3(2, 0, 0));
  const labels = [];
  game.ui.spawnFloater = (_, text) => labels.push(text);
  key(" ");
  assert.equal(p.counterT, 0);
  Object.assign(e, { state: "windup", stateT: 0.01 });
  tick();
  assert.equal(p.counterT, 1.5);
  tick();
  game.hurtPlayer(15);
  assert.ok(p.counterT < 1.5 && p.hp === p.maxHp);
  assert.deepEqual(labels, ["完美闪避"]);
  for (let i = 0; i < 12; i++) tick();
  assert.equal(followUpTarget(game).enemy, e);
  key("f");
  key("f");
  assert.equal(p.counterT, 0);
  for (let i = 0; i < 12; i++) tick();
  assert.ok(e.hp < e.maxHp && game.hits === 1);
  assert.equal(followUpTarget(game), null);
});

test("晚到的攻击、绝学无敌、受击保护不奖励完美闪避，掠影步也有窗口", t => {
  const { game, p, tick } = arena(t);
  p.tryDash(p.dir);
  tick(0.16);
  assert.equal(game.hurtPlayer(10), false);
  assert.equal(p.counterT, 0);
  tick(1);
  p.invuln = 0.3;
  p.tryDash(p.dir);
  game.hurtPlayer(10);
  assert.equal(p.counterT, 0);
  tick(1.1);
  assert.equal(game.hurtPlayer(10), true);
  p.tryDash(p.dir);
  game.hurtPlayer(10);
  assert.equal(p.counterT, 0);
  tick(1.1);
  p.tryDash(p.dir, 2);
  game.hurtPlayer(10);
  assert.ok(p.counterT > 0);
  tick(1.51);
  assert.equal(p.counterT, 0);
});

test("Q 正面弹反免伤免控并削韧，背击、震地和错过窗口仍会命中", t => {
  const { game, p, foes, key, tick } = arena(t);
  p.qi = 0;
  const e = foes.spawn("elite", new Vector3(2, 0, 0));
  const strike = () => {
    Object.assign(e, { state: "windup", stateT: 0.01 });
    tick();
  };
  key("q");
  assert.equal(skillState(game, "parry").label, "0.9");
  strike();
  assert.deepEqual([p.hp, p.status.canAct, p.status.consumeImpulse(), game.rage], [p.maxHp, true, null, 0]);
  assert.ok(e.poise > 0 && e.poise < e.maxPoise);
  assert.equal(followUpTarget(game).execute, false);
  key("q");
  strike();
  assert.ok(p.hp < p.maxHp && p.status.stunned);
  for (const [kind, x, delay] of [["bandit", -2, 0], ["bronze", 2, 0], ["bandit", 2, 0.21]]) {
    const a = arena(t);
    const enemy = a.foes.spawn(kind, new Vector3(x, 0, 0));
    a.key("q");
    if (delay) a.tick(delay);
    Object.assign(enemy, { state: "windup", stateT: 0.01 });
    a.tick();
    assert.ok(a.p.hp < a.p.maxHp && !a.p.counterT, kind);
  }
});

test("破韧精英优先处决，不能隔墙、打断后不能补刀，击杀只结算一次", t => {
  const before = rpgStore.getState();
  t.after(() => rpgStore.setState(before));
  const { game, p, foes, key, tick } = arena(t);
  const e = foes.spawn("elite", new Vector3(2.5, 0, 0));
  const other = foes.spawn("bandit", new Vector3(0, 0, 1.5));
  let kills = 0;
  game.onEnemyKilled = victim => { assert.equal(victim, e); kills++; };
  e.poise = 1;
  Object.assign(e, { state: "windup", stateT: 0.01 });
  key("q");
  tick();
  assert.ok(e.poiseBreakT > 0);
  game.scenes.collision.addBox(1.3, 0, 0.1, 1);
  assert.equal(followUpTarget(game).enemy, other);
  game.scenes.collision.clear();
  assert.ok(followUpTarget(game).execute);
  key("f");
  key("2");
  for (let i = 0; i < 15; i++) tick();
  assert.equal(e.hp, e.maxHp);
  e.pos.x = 3.5;
  assert.equal(followUpTarget(game), null);
  e.pos.x = 2.5;
  key("f");
  key("f");
  for (let i = 0; i < 18; i++) tick();
  assert.deepEqual([e.hp, e.state, kills, other.hp], [0, "dead", 1, other.maxHp]);
});

test("弹反能停下首领冲锋；首领、木桩和普通眩晕不能处决", t => {
  const { game, p, foes, key, tick } = arena(t);
  const boss = foes.spawnBoss(new Vector3(2, 0, 0));
  Object.assign(boss, { state: "attack", stateT: 0.25, bossMove: "charge",
    lungeDir: new Vector3(-1, 0, 0), poise: 1 });
  key("q");
  tick();
  assert.ok(boss.poiseBreakT > 0 && !boss.lungeDir && p.hp === p.maxHp);
  assert.equal(followUpTarget(game).execute, false);
  p.counterT = 0;
  foes.spawnDummy(new Vector3(1, 0, 1), 0.6, "armor").poiseBreakT = 1;
  foes.spawn("elite", new Vector3(0, 0, 2)).status.apply("STUN", { dur: 1 });
  assert.equal(followUpTarget(game), null);
});

test("铜人砸地：闪避免伤、免控、不给战意；受击保护不挡流血", t => {
  const { game, p, foes } = arena(t);
  const e = foes.spawn("bronze", new Vector3(0, 0, -2));
  const slam = () => {
    e.state = "windup"; e.stateT = 0.01;
    foes.update(0.02);
  };
  const hp = p.hp;
  p.tryDash(p.dir);
  slam();
  assert.deepEqual([p.hp, p.pos.z, p.status.canAct, p.status.consumeImpulse(), game.rage], [hp, 0, true, null, 0]);
  p.update(0.4, new Vector3(), 0, false);
  slam();
  const damaged = p.hp;
  assert.ok(damaged < hp && p.status.stunned && p.status.consumeImpulse().force === 10);
  slam();
  assert.deepEqual([p.hp, game.rage, p.status.consumeImpulse()], [damaged, 3, null]);
  p.status.apply("BLEED", { dur: 2, atk: 4 });
  p.update(0.5, new Vector3(), 0, false);
  assert.equal(p.hp, damaged - 4);
});

test("禅师音波：延迟爆发时才判定闪避，站定只受击一次", t => {
  const { game, p, foes } = arena(t);
  const boss = foes.spawnBoss(new Vector3(0, 0, -3), 1, "zen");
  const cast = () => {
    Object.assign(boss, { state: "windup", stateT: 0.01, bossMove: "sonic" });
    foes.update(0.02);
    game.scheduler.update(0.54);
  };
  const hp = p.hp;
  cast();
  p.tryDash(p.dir);
  game.scheduler.update(0.02);
  assert.deepEqual([p.hp, game.rage, p.status.consumeImpulse()], [hp, 0, null]);
  p.update(0.4, new Vector3(), 0, false);
  cast();
  assert.equal(p.hp, hp);
  game.scheduler.update(0.02);
  assert.ok(p.hp < hp && p.status.consumeImpulse().force === 12);
  assert.equal(game.rage, 3);
});

test("闪避或眩晕打断未命中的近战，已命中的一刀和独立任务不撤回", t => {
  const { game, p, foes, key, tick } = arena(t);
  let hits = 0, sweeps = 0, callbacks = 0;
  foes.spawnDummy(new Vector3(2, 0, 0));
  foes.damage = () => hits++;
  game.effects.sweep = () => sweeps++;
  for (const action of ["dash", "stun", "late"]) {
    p.dashCd = 0;
    p.pos.set(0, 0, 0);
    key("j");
    game.scheduler.after(0.5, () => callbacks++);
    if (action === "late") for (let i = 0; i < 25; i++) tick();
    if (action === "stun") p.status.apply("STUN", { dur: 0.2 });
    else assert.ok(p.tryDash(p.dir));
    for (let i = 0; i < 60; i++) tick();
    const expected = action === "late" ? 1 : 0;
    assert.deepEqual([hits, sweeps], [expected, expected], action);
  }
  assert.equal(callbacks, 3);
});

test("绝学换兵中断：跳斩不落伤害、居合不再位移，扫枪后换兵不会追加掷枪", t => {
  const { game, p, key, foes } = arena(t);
  foes.spawnDummy(new Vector3(2, 0, 0));
  let hits = 0;
  foes.damage = () => hits++;
  for (const id of ["greatsword", "odachi", "spear"]) {
    equipItem(0, makeItem(id, 0));
    p.equip(0);
    game.ultCd = 0;
    p.qi = 100;
    game.aimPoint.set(2, 0, 0);
    assert.ok(castUltimate(game));
    if (id === "spear") game.scheduler.update(0.13);
    key("2");
    game.scheduler.update(1);
    assert.equal(game.projectiles.pools.spear.items.length, 0);
    assert.equal(p.leap, null);
    for (const m of game.movers) assert.equal(m.update(0.1), false);
    assert.equal(hits, id === "spear" ? 1 : 0);
  }
});

test("道士每次一符一阵，弓弩只发箭；法阵锁定原地，命中才减速", t => {
  const { game, p, foes } = arena(t);
  const fire = kind => {
    const e = foes.spawn(kind, new Vector3(0, 0, -8));
    e.state = "windup"; e.stateT = 0.01;
    foes.update(0.02);
    e.cd = 20;
    return e;
  };
  const hp = p.hp;
  fire("archer"); fire("crossbow");
  assert.ok(game.scheduler.isEmpty());
  assert.equal(game.projectiles.pools.arrow.items.length, 2);
  game.projectiles.clear();
  fire("taoist");
  assert.ok(!game.scheduler.isEmpty());
  assert.equal(game.projectiles.pools.talisman.items.length, 1);
  p.invuln = 1;
  for (let i = 0; i < 40; i++) game.projectiles.update(1 / 60);
  assert.ok(!p.status.has("SLOW") && p.hp === hp);
  p.invuln = 0;
  p.pos.x = 3.1;
  game.scheduler.update(1);
  assert.equal(p.hp, hp);
  p.pos.x = 0;
  fire("taoist");
  game.projectiles.clear();
  game.scheduler.update(0.94);
  assert.equal(p.hp, hp);
  game.scheduler.update(0.011);
  assert.ok(p.hp < hp && p.status.remaining("SLOW") === 2);
  assert.ok(game.scheduler.isEmpty());
});

test("首领最后 0.2 秒锁向，横扫和冲锋沿预警出招，背后可躲，震地无死角", t => {
  const { game, p, foes } = arena(t);
  const boss = foes.spawnBoss(new Vector3());
  const hp = p.hp;
  for (const move of ["sweep", "charge", "quake"]) {
    Object.assign(boss, { state: "windup", stateT: 0.29, bossMove: move, yaw: 0 });
    boss.pos.set(0, 0, 0);
    p.pos.set(3, 0, 0);
    foes.update(0.05);
    foes.update(0.05);
    assert.equal(foes.warning.material.uniforms.yaw.value, Math.PI / 2);
    p.pos.x = -3;
    foes.update(0.1);
    if (move !== "quake") {
      assert.equal(foes.warning.material.uniforms.yaw.value, Math.PI / 2);
      assert.equal(foes.bossRig.root.rotation.y, Math.PI / 2);
    }
    foes.update(0.1);
    if (move === "quake") assert.ok(p.hp < hp);
    else {
      for (let i = 0; i < 14; i++) foes.update(0.02);
      assert.equal(p.hp, hp);
      if (move === "charge") assert.ok(Math.abs(boss.pos.x - 3.92) < 1e-5);
    }
  }
  assert.equal(game.rage, 3);
});

test("山贼直路不绕行，碰到石块才绕，三人从同侧分开并各自归位", t => {
  const { game, p, foes } = arena(t);
  const spawn = (x, z) => {
    const e = foes.spawn("bandit", new Vector3(x, 0, z));
    e.strafeT = 20;
    e.cd = 0;
    return e;
  };
  const walk = n => { for (let i = 0; i < n; i++) foes.update(1 / 60); };
  const first = spawn(0, -6);
  walk(42);
  assert.equal(first.pos.x, 0);
  assert.equal(first.blockedT, 0);
  first.pos.copy(first.home);
  game.scenes.collision.addCircle(0, -3, 0.8);
  walk(40);
  assert.ok(first.blockedT > 0 && first.pos.x === 0);
  for (let i = 0; i < 26; i++) {
    walk(1);
    assert.ok(Math.hypot(first.pos.x, first.pos.z + 3) >= 1.3 - 1e-6);
  }
  assert.ok(Math.abs(first.pos.x) > 0.1);
  walk(120);
  assert.ok(first.pos.z > -2.5);
  game.scenes.collision.clear();
  foes.clear();
  const group = [spawn(0, -4), spawn(0, -5.05), spawn(0, -6.1)];
  walk(64);
  const sides = group.map(e => e.pos.x);
  assert.ok(Math.min(...sides) < -0.7 && Math.max(...sides) > 0.7, sides.join(","));
  p.pos.set(0, 0, 20);
  walk(230);
  for (const e of group) assert.ok(!e.aggro && e.pos.distanceTo(e.home) <= 1.2);
});

test("收招末 150ms 只保存一次点按，单手剑两斩一刺；长按松开后不补刀", t => {
  const { game, p, key, tick } = arena(t);
  const sword = makeItem("sword", 0, 1);
  equipItem(0, sword);
  p.equip(0);
  const frames = n => { for (let i = 0; i < n; i++) tick(); };
  key("j");
  assert.deepEqual([p.anim, p.animSide], ["slash", 1]);
  frames(18);
  key("j");
  assert.equal(game.bufferedBasic, false);
  for (const expected of ["slash", "thrust"]) {
    frames(4);
    key("j"); key("j"); key("j");
    assert.equal(game.bufferedBasic, true);
    frames(7);
    assert.equal(p.anim, expected);
    assert.equal(game.bufferedBasic, false);
    frames(18);
  }
  frames(32);
  assert.equal(game.attacks, 3);
  game.leftDown = true;
  frames(54);
  game.leftDown = false;
  frames(45);
  assert.equal(game.attacks, 5);
  for (const cancel of [() => { game.paused = true; game.paused = false; }, () => key("2")]) {
    key("j"); frames(22); key("j");
    assert.equal(game.bufferedBasic, true);
    cancel();
    assert.equal(game.bufferedBasic, false);
    frames(36);
  }
});

test("禅师二阶段横扫后留出闪避间隔，冲锋有独立预警", t => {
  const { p, foes } = arena(t);
  const boss = foes.spawnBoss(new Vector3(0, 0, -3), 1, "zen");
  Object.assign(boss, { phase: 2, state: "windup", stateT: 0.01, bossMove: "sweep" });
  foes.update(0.02);
  const hp = p.hp;
  for (let i = 0; i < 38; i++) foes.update(1 / 60);
  assert.equal(boss.state, "recover");
  for (let i = 0; i < 8; i++) foes.update(1 / 60);
  assert.ok(boss.state === "windup" && boss.bossMove === "charge" && foes.warning.visible);
  for (let i = 0; i < 21; i++) foes.update(1 / 60);
  assert.ok(p.hp === hp && boss.state === "windup");
});

test("行囊默认先选位置：点击兵器和取消都不换装，确认后才装备", t => {
  const before = gameStore.getState();
  t.after(() => gameStore.setState(before));
  const item = makeItem("sword");
  gameStore.setState({ inventory: [item], active: 0 });
  const card = {}, cancel = {};
  const choices = ["0", "1"].map(slot => ({ dataset: { slot } }));
  const equipped = [];
  const ui = Object.assign(Object.create(WuxiaUI.prototype), {
    inventoryEl: {
      querySelectorAll: selector => selector === "[data-slot]" ? choices : [card],
      querySelector: () => cancel,
    },
    equip: (...args) => equipped.push(args),
  });
  ui.renderInventory();
  card.onclick();
  assert.deepEqual(equipped, []);
  assert.match(ui.inventoryEl.innerHTML, /装备到主兵[\s\S]*装备到副兵/);
  cancel.onclick();
  assert.deepEqual(equipped, []);
  card.onclick();
  choices[1].onclick();
  assert.deepEqual(equipped, [[item, 1]]);
});

test("行囊只换目标槽，双向保留手持槽；旧物归囊，重复确认和空槽不丢物", t => {
  const before = gameStore.getState();
  t.after(() => gameStore.setState(before));
  const a = makeItem("greatsword"), b = makeItem("bow"), c = makeItem("sword");
  for (const active of [0, 1]) {
    const other = 1 - active;
    gameStore.setState({ active, slots: [a, b], inventory: [c] });
    assert.ok(equipFromInventory(c, other));
    assert.ok(!equipFromInventory(c, other));
    const st = gameStore.getState();
    assert.equal(st.active, active);
    assert.equal(st.slots[active], [a, b][active]);
    assert.equal(st.slots[other], c);
    assert.deepEqual(st.inventory, [[a, b][other]]);
    equipItem(other, null);
    assert.ok(equipFromInventory(st.inventory[0], other));
    assert.deepEqual(gameStore.getState().slots, [a, b]);
    assert.equal(gameStore.getState().inventory.length, 0);
  }
});
