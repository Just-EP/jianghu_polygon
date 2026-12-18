import * as THREE from "three";
import { markSight } from "./cameraSight";
import type { CollisionWorld } from "./collision";
import { lerp, rand, smoothstep, TAU, terrainHeight } from "./mathx";
import { GeoBuilder, LPVertex } from "./meshFactory";
import { createShopFlag } from "./ProceduralProps";

const bridgeZ = -7.6, span = 3.7, halfWidth = 2.35, water = -0.21;
const streamZ = (x: number) => bridgeZ + smoothstep(3, 13, Math.abs(x)) * (7.6 + Math.sin(x * 0.35) * 1.4);
export const bankDistance = (x: number, z: number) => Math.abs(z - streamZ(x));

// 浅滩可涉水，河床与桥面分开采样，桥下不隆起。
export function villageBed(x: number, z: number) {
  const bank = smoothstep(1.5, 2.85, bankDistance(x, z));
  return lerp(water - 0.22, terrainHeight(x, z), bank);
}

function deck(d: number) {
  return 1 - (d < 0 ? 0.91 : 0.8) * (d / span) ** 2;
}

export function villageHeight(x: number, z: number) {
  const d = z - bridgeZ;
  return Math.abs(x) <= halfWidth && Math.abs(d) <= span ? deck(d) : villageBed(x, z);
}

function solid(root: THREE.Group, b: GeoBuilder) {
  const mesh = new THREE.Mesh(b.build(), LPVertex());
  mesh.castShadow = mesh.receiveShadow = true;
  root.add(mesh);
  return mesh;
}

function stoneBridge(root: THREE.Group, col: CollisionWorld) {
  const b = new GeoBuilder();
  const step = span / 6;
  for (let i = -6; i < 6; i++) {
    const a = deck(i * step), h = deck((i + 1) * step) - a;
    const z = bridgeZ + (i + 0.5) * step, y = a + h / 2;
    const slope = -Math.atan2(h, step), length = Math.hypot(step, h);
    const slab = new THREE.BoxGeometry(halfWidth * 2, 0.44, length);
    slab.translate(0, -0.22, 0);
    b.add(slab, i % 2 ? 0xbdb9a5 : 0xc9c5b3, [0, y, z], [slope, 0, 0]);
    for (const x of [-2.16, 2.16]) {
      b.add(new THREE.BoxGeometry(0.35, 0.17, length), 0x7b8683, [x, y + 0.07, z], [slope, 0, 0]);
      b.add(new THREE.BoxGeometry(0.23, 0.15, length), 0xb3b6a9, [x, y + 0.8, z], [slope, 0, 0]);
      b.add(new THREE.BoxGeometry(0.13, 0.7, 0.13), 0x939d96, [x, y + 0.42, z]);
    }
  }
  for (const x of [-2.16, 2.16]) {
    col.addBox(x, bridgeZ, 0.23, span + 0.14);
    for (let i = -2; i <= 2; i++) {
      const d = span * i / 2, z = bridgeZ + d, y = deck(d);
      b.add(new THREE.BoxGeometry(0.36, 1.1, 0.36), 0xa4ada5, [x, y + 0.5, z]);
      b.add(new THREE.BoxGeometry(0.47, 0.12, 0.47), 0x6e7a7b, [x, y + 1.04, z]);
      b.add(new THREE.DodecahedronGeometry(0.21), 0xc5bba2, [x, y + 1.27, z]);
    }
  }
  const post = bridgeZ + span;
  b.add(new THREE.CylinderGeometry(0.065, 0.08, 3.4, 6), 0x733829, [2.16, 2.9, post]);
  b.add(new THREE.BoxGeometry(1.55, 0.09, 0.09), 0x694429, [2.73, 4.38, post]);
  const flag = createShopFlag("出村", "#973631");
  flag.position.set(2.84, 3.35, post);
  root.add(flag);
  solid(root, b);
}

function willow(root: THREE.Group, col: CollisionWorld, x: number, z: number, scale: number) {
  const b = new GeoBuilder();
  b.add(new THREE.CylinderGeometry(0.23, 0.46, 3.4, 7), 0x5b4c37, [0, 1.56, 0.18], [0.13, 0, 0]);
  for (let i = 0; i < 7; i++) {
    const a = i * TAU / 7, dx = Math.cos(a), dz = Math.sin(a), y = rand(3.9, 4.65);
    b.add(new THREE.CylinderGeometry(0.08, 0.2, 2.35, 5), 0x60513b,
      [dx * 0.78, y - 0.94, 0.3 + dz * 0.78], [0, -a, -0.83]);
    b.add(new THREE.IcosahedronGeometry(1.45), i % 2 ? 0x668d41 : 0x83a94f,
      [dx * 1.47, y, 0.3 + dz * 1.47], [0, a, 0], [1.15, 0.72, 1]);
    for (let j = -4; j <= 4; j++) {
      const t = a + j * 0.1, r = rand(1.85, 2.65), h = rand(1.5, 3.5);
      b.add(new THREE.CylinderGeometry(0.17, 0.022, h, 4), j % 2 ? 0x99bc58 : 0x638e43,
        [Math.cos(t) * r, y - h / 2, 0.3 + Math.sin(t) * r], [0, -t, 0.14]);
    }
  }
  const tree = solid(root, b);
  tree.position.set(x, villageBed(x, z), z);
  tree.scale.setScalar(scale);
  markSight(tree);
  col.addCircle(x, z, 0.46 * scale);
}

export function buildCreek(root: THREE.Group, col: CollisionWorld) {
  const surface = new THREE.PlaneGeometry(88, 5.8, 132, 6).rotateX(-Math.PI / 2);
  const p = surface.attributes.position;
  const colors = [], c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), d = p.getZ(i);
    p.setZ(i, streamZ(x) + d);
    c.setHex(Math.abs(d) > 1.4 ? 0x70bbae : 0x328c8d).multiplyScalar(rand(0.83, 1.15));
    colors.push(c.r, c.g, c.b);
  }
  surface.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const creek = new THREE.Mesh(surface, LPVertex({ roughness: 0.38 }));
  creek.position.y = water;
  creek.receiveShadow = true;
  root.add(creek);
  stoneBridge(root, col);

  const bank = new GeoBuilder(), glints = new GeoBuilder();
  for (let x = -35; x < 35; x += rand(0.36, 0.86)) {
    const z = streamZ(x), side = rand() < 0.5 ? -1 : 1;
    const yaw = -Math.atan(streamZ(x + 0.5) - streamZ(x - 0.5));
    glints.add(new THREE.OctahedronGeometry(1), 0x9de9df,
      [x, water + 0.018, z + rand(-1.4, 1.4)], [0, yaw, 0], [rand(0.16, 0.62), 0.009, 0.045]);
    if (Math.abs(x) < 3.4) continue;
    const edge = z + side * rand(1.85, 2.34);
    if (rand() < 0.4) {
      const r = rand(0.24, 0.66);
      bank.add(new THREE.DodecahedronGeometry(r), 0x768680, [x, -0.15, edge], [0, x, 0], [1, 0.85, 1.1]);
      col.addCircle(x, edge, r * 0.83);
    } else {
      for (let j = 0; j < 9; j++) {
        const h = rand(0.5, 1.35), dx = rand(-0.43, 0.43);
        bank.add(new THREE.ConeGeometry(0.093, h, 4), j % 2 ? 0x8caa42 : 0x477c46,
          [x + dx, h / 2 - 0.3, edge + rand(-0.35, 0.35)], [rand(-0.35, 0.35), 0, -dx]);
        if (j < 2) bank.add(new THREE.CylinderGeometry(0.04, 0.05, 0.29, 5), 0xac7135, [x + dx, h - 0.26, edge]);
      }
    }
  }
  solid(root, bank);
  const glimmer = solid(root, glints);
  glimmer.castShadow = false;
  for (const x of [-26, -12, 10, 18, 30]) {
    willow(root, col, x, streamZ(x) + (x === 10 || x === -26 ? -3.1 : 3.1), x === -12 ? 1.13 : 0.94);
  }

  // 院内晾晒的靛布与粗麻。
  const rack = new GeoBuilder();
  for (const z of [-15.6, -11.5]) rack.add(new THREE.CylinderGeometry(0.068, 0.09, 2.5, 6), 0x694629, [-12.5, 1.2, z]);
  rack.add(new THREE.BoxGeometry(0.1, 0.1, 4.45), 0x8e663e, [-12.5, 2.23, -13.55]);
  [0x387388, 0xeedba9, 0xb75642].forEach((color, i) => {
    const z = -14.8 + 1.24 * i;
    rack.add(new THREE.BoxGeometry(0.07, 1.5, 1.04), color, [-12.45, 1.54, z]);
    rack.add(new THREE.BoxGeometry(0.08, 0.09, 1.04), 0xe1bc76, [-12.45, 0.94, z]);
  });
  markSight(solid(root, rack));
  col.addBox(-12.5, -13.55, 0.13, 2.1);
  return (t: number) => {
    glimmer.position.x = Math.sin(t * 0.87) * 0.48;
    glimmer.position.z = Math.sin(t * 1.7) * 0.09;
  };
}
