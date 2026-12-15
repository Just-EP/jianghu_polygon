import * as THREE from "three";
import { damp } from "./mathx";

/** 只把场景静态构件加入镜头检测。细柱、檐口等只淡出，不参与推镜。 */
export function markSight(object: THREE.Object3D, type: "fade" | "wall" = "fade") {
  object.userData.sight = type;
}

type Fade = { original: THREE.Material; ghost: THREE.Material };

export class CameraSight {
  private walls: THREE.Mesh[] = [];
  private cover: THREE.Mesh[] = [];
  private parts = new WeakMap<THREE.Mesh, THREE.Mesh[]>();
  private ray = new THREE.Raycaster();
  private hits: THREE.Intersection[] = [];
  private dir = new THREE.Vector3();
  private blocked = new Set<THREE.Mesh>();
  private fading = new Map<THREE.Mesh, Fade>();
  private materials = new WeakMap<THREE.Mesh, Fade>();
  private hero = new THREE.Vector3();

  setScene(root: THREE.Group) {
    for (const [mesh, fade] of this.fading) mesh.material = fade.original;
    this.fading.clear();
    this.walls.length = this.cover.length = 0;
    root.updateMatrixWorld(true);
    root.traverse(o => {
      if (o.userData.sight === "wall" && o instanceof THREE.Mesh) this.walls.push(o);
      if (o.userData.sight !== "fade") return;
      // 一座屋顶可能由两坡、屋脊和檐口拼成，淡化以构件组为单位。
      const parts: THREE.Mesh[] = [];
      o.traverse(part => {
        if (part instanceof THREE.Mesh) parts.push(part);
      });
      this.cover.push(...parts);
      for (const part of parts) this.parts.set(part, parts);
    });
  }

  wallDistance(pos: THREE.Vector3, eye: THREE.Vector3, distance: number) {
    // 从脚边向理想机位反查，取离角色最近的墙，不能只避开胸口以上的部分。
    const { origin, direction } = this.ray.ray;
    origin.copy(pos);
    origin.y += 0.18;
    direction.subVectors(eye, origin);
    const length = direction.length();
    direction.normalize();
    this.ray.far = length + 0.3;
    this.hits.length = 0;
    this.ray.intersectObjects(this.walls, false, this.hits);
    return this.hits.length ? Math.max(0.15, (this.hits[0].distance - 0.3) * distance / length) : distance;
  }

  update(eye: THREE.Vector3, pos: THREE.Vector3, jump: number, dt: number) {
    this.hero.copy(pos);
    this.blocked.clear();
    for (const height of [1.95 + jump, 1.1 + jump, 0.18]) {
      const d = this.dir.copy(pos).sub(eye);
      d.y += height;
      this.ray.far = d.length();
      this.ray.set(eye, d.normalize());
      this.hits.length = 0;
      this.ray.intersectObjects(this.cover, false, this.hits);
      for (const hit of this.hits) {
        for (const mesh of this.parts.get(hit.object as THREE.Mesh)!) this.blocked.add(mesh);
      }
    }
    for (const mesh of this.blocked) {
      if (this.fading.has(mesh)) continue;
      let fade = this.materials.get(mesh);
      if (!fade) {
        const original = mesh.material;
        if (Array.isArray(original)) continue;
        const ghost = original.clone();
        ghost.transparent = true;
        ghost.depthWrite = false;
        fade = { original, ghost };
        this.materials.set(mesh, fade);
      }
      mesh.material = fade.ghost;
      this.fading.set(mesh, fade);
    }
    for (const [mesh, fade] of this.fading) {
      if (this.blocked.has(mesh)) {
        fade.ghost.opacity = 0.14;
        continue;
      }
      fade.ghost.opacity = damp(fade.ghost.opacity, 1, 12, dt);
      if (fade.ghost.opacity > 0.99) {
        mesh.material = fade.original;
        this.fading.delete(mesh);
      }
    }
  }

  /** 实例植被不整批透明，也不逐棵做三角形求交。仅沿视线在前景开一个羽化窗口。 */
  veilInstances(mat: THREE.MeshStandardMaterial) {
    const compile = mat.onBeforeCompile;
    const key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + ":sight";
    mat.onBeforeCompile = (shader, renderer) => {
      compile.call(mat, shader, renderer);
      shader.uniforms.uHero = { value: this.hero };
      shader.fragmentShader = "uniform vec3 uHero;\n" + shader.fragmentShader.replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
        vec3 center = (viewMatrix * vec4(uHero + vec3(0., 1.05, 0.), 1.)).xyz;
        float t = -vViewPosition.z / center.z;
        if (t > 0. && t < 1.04) {
          float r = length(vViewPosition.xy + center.xy * t) / max(t, 0.16);
          float fade = smoothstep(1.25, 2.45, r);
          float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
          if (grain > fade) discard;
        }`
      );
    };
  }
}
