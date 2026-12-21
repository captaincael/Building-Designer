// The 3D view: the building raised from its plans (Geom.solids), scale characters and reference meshes with a move
// gizmo, picking, a walk mode, and the scene that exports are made from. In metres, Y up: the plan's X is X and its Y (down) is Z.
import * as THREE from "../vendor/three/build/three.module.js";
import { OrbitControls } from "../vendor/three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "../vendor/three/examples/jsm/controls/TransformControls.js";
import { GLTFLoader } from "../vendor/three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "../vendor/three/examples/jsm/loaders/FBXLoader.js";
import { OBJLoader } from "../vendor/three/examples/jsm/loaders/OBJLoader.js";
import { GLTFExporter } from "../vendor/three/examples/jsm/exporters/GLTFExporter.js";
import { flatten, writeFBX, writeOBJ, writePLY, writeSTL, writeUSDZ } from "./meshfiles.js";
import { clone as cloneRigged } from "../vendor/three/examples/jsm/utils/SkeletonUtils.js";
import { mergeVertices } from "../vendor/three/examples/jsm/utils/BufferGeometryUtils.js";

const M = window.Model, G = window.Geom, K = 0.001, EYE = 0.92; // eye height, as a part of the character's
const PARTS = { slab: "Floor", walls: "Walls", glass: "Glass", stairs: "Stairs", roof: "Roof" };
const triangulate = (outline, holes) => {
  const v = (r) => r.map((p) => new THREE.Vector2(p.x, p.y));
  return THREE.ShapeUtils.triangulateShape(v(outline), holes.map(v));
};
function geometry(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(m.pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(m.uv, 2));
  g.computeVertexNormals(); // no shared vertices: flat faces
  return g;
}

// ---------------------------------------------------------------- characters and meshes
// A plain mannequin 1.8 m tall, facing up the plan (-Z), its feet at 0.
function mannequin() {
  const g = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: 0xe0913a, roughness: 0.75 });
  const add = (geo, x, y, z, rz = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.z = rz; g.add(o); return o; };
  add(new THREE.SphereGeometry(0.105, 20, 14), 0, 1.68, 0).scale.set(0.88, 1.14, 1);
  add(new THREE.BoxGeometry(0.03, 0.03, 0.03), 0, 1.67, -0.105); // a nose, to see which way it faces
  add(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 12), 0, 1.53, 0);
  add(new THREE.CapsuleGeometry(0.15, 0.32, 6, 16), 0, 1.25, 0).scale.set(1.25, 1, 0.75);
  add(new THREE.CapsuleGeometry(0.14, 0.08, 6, 16), 0, 0.97, 0).scale.set(1.15, 1, 0.8);
  for (const s of [-1, 1]) {
    add(new THREE.CapsuleGeometry(0.047, 0.56, 4, 10), s * 0.255, 1.1, 0, s * 0.09);
    add(new THREE.CapsuleGeometry(0.068, 0.7, 4, 10), s * 0.095, 0.49, 0);
    add(new THREE.BoxGeometry(0.09, 0.07, 0.25), s * 0.095, 0.035, -0.045);
  }
  return g;
}
const files = new Map(); // path -> Promise<Object3D>: the parsed file, in metres, standing on 0 and centred
function loadMesh(path) {
  if (!files.has(path)) {
    const p = (async () => {
      const r = await window.native.readMesh(path);
      if (!r || r.error) throw new Error(r ? r.error : "can't read it");
      const buf = r.bytes && r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength);
      let obj, k = 1;
      if (r.ext === ".glb" || r.ext === ".gltf") obj = await new Promise((ok, bad) => new GLTFLoader().parse(buf || r.text, "", (g) => ok(g.scene), bad));
      else if (r.ext === ".fbx") { obj = new FBXLoader().parse(buf, ""); k = 0.01; } // FBX is in centimetres
      else obj = new OBJLoader().parse(r.text);
      if (r.ext === ".fbx" || r.ext === ".obj") { // their textures are rarely beside them
        const mat = new THREE.MeshStandardMaterial({ color: 0x9aa7b5, roughness: 0.7, side: THREE.DoubleSide });
        obj.traverse((o) => { if (o.isMesh) o.material = mat; });
      }
      const hold = new THREE.Group(); hold.add(obj); obj.scale.multiplyScalar(k); hold.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(hold, true);
      if (box.isEmpty()) throw new Error("it has no geometry");
      const c = box.getCenter(new THREE.Vector3());
      obj.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
      hold.userData.size = box.getSize(new THREE.Vector3());
      return hold;
    })();
    files.set(path, p);
    p.catch(() => {});
  }
  return files.get(path);
}

export class Viewer {
  constructor(host, cb = {}) {
    this.host = host; this.cb = cb; this.floors = new Map(); this.refs = new Map(); this.spread = 0; this.walking = null; this.keys = new Set();
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(0x15171a);
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const el = this.renderer.domElement;
    host.appendChild(el);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 3000);
    this.camera.position.set(-10, 11, 15);
    this.orbit = new OrbitControls(this.camera, el);
    this.orbit.enableDamping = true; this.orbit.dampingFactor = 0.18;
    this.orbit.addEventListener("change", () => this.draw());
    // Until the user moves the camera (and again after Fit), it keeps the whole building in view as it is drawn.
    this.auto = true; this.orbit.addEventListener("start", () => { this.auto = false; });
    this.scene.add(new THREE.HemisphereLight(0xe6edff, 0x3a3630, 1.7));
    this.sun = new THREE.DirectionalLight(0xfff4e0, 2.4); this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.grid = new THREE.GridHelper(100, 100, 0x454b53, 0x272b30); this.scene.add(this.grid);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.3, depthWrite: false }));
    this.ground.receiveShadow = true; this.ground.position.y = -0.002; this.scene.add(this.ground);
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.marks = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x5aa2ff, depthTest: false, transparent: true }));
    this.marks.renderOrder = 5; this.marks.frustumCulled = false; this.scene.add(this.marks);
    this.gizmo = new TransformControls(this.camera, el); this.gizmo.setSize(0.7);
    this.scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener("change", () => this.draw());
    const moved = (done) => { const o = this.gizmo.object; if (o) this.cb.onRefMove?.(o.userData.ref, { x: M.r1(o.position.x / K), y: M.r1(o.position.z / K), z: M.r1(o.position.y / K) }, done); };
    this.gizmo.addEventListener("dragging-changed", (e) => { this.orbit.enabled = !e.value; if (e.value) this.cb.onRefStart?.(); else moved(true); });
    this.gizmo.addEventListener("objectChange", () => moved(false));
    this.ray = new THREE.Raycaster();
    let down = null;
    el.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; el.setPointerCapture?.(e.pointerId); });
    el.addEventListener("pointermove", (e) => { if (this.walking && down && e.buttons) { this.walking.yaw -= e.movementX * 0.004; this.walking.pitch = Math.max(-1.5, Math.min(1.5, this.walking.pitch - e.movementY * 0.004)); } });
    el.addEventListener("pointerup", (e) => {
      const click = down && e.button === 0 && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5; down = null;
      if (click && !this.walking && !this.gizmo.dragging && !this.gizmo.axis) this.pick(e);
    });
    window.addEventListener("keydown", (e) => {
      if (!this.walking || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === "Escape") return this.walk(false);
      this.keys.add(e.code); if (/^(Arrow|Space|Key[WASDQE])/.test(e.code)) e.preventDefault();
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    let last = performance.now();
    const loop = (t) => {
      requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      if (this.walking) this.step(dt); else this.orbit.update();
      if (this.need) { this.need = false; this.renderer.render(this.scene, this.camera); }
    };
    requestAnimationFrame(loop);
  }
  draw() { this.need = true; }
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.need = false; this.renderer.render(this.scene, this.camera); // now: resizing cleared the picture
  }

  // ---- the scene from the project. st: { active, mode: all | upto | only | cut, marks: [{ floor, pts, z0, z1 }], ref: id | null }
  sync(P, st) {
    this.P = P; this.st = st;
    const elev = M.elevations(P), seen = new Set(), CUT = 1200;
    P.floors.forEach((f, i) => {
      seen.add(f.id);
      let F = this.floors.get(f.id);
      if (!F) { F = { group: new THREE.Group(), body: new THREE.Group(), refs: new THREE.Group(), key: "", look: "" }; F.group.add(F.body, F.refs); this.root.add(F.group); this.floors.set(f.id, F); }
      F.group.position.y = (elev[i] + (i - M.groundIndex(P)) * this.spread) * K;
      F.group.visible = f.visible && (st.mode === "all" || (st.mode === "only" ? i === st.active : i <= st.active));
      if (!F.group.visible) return;
      const top = st.mode === "cut" && i === st.active ? CUT : Infinity, key = G.solidsKey(P, i, top);
      if (key !== F.key) { F.key = key; F.look = ""; this.build(F, G.solids(P, i, triangulate, top), f, i); }
      const look = f.color + f.opacity;
      if (look !== F.look) { F.look = look; this.paint(F, f); }
    });
    for (const [id, F] of this.floors) if (!seen.has(id)) { this.empty(F.body); this.root.remove(F.group); this.floors.delete(id); }
    this.syncRefs(P);
    this.setMarks(P, st.marks || []);
    // The ground lies under the lowest floor shown: at 0 its lines would run across the basements.
    const low = Math.min(0, ...[...this.floors.values()].filter((F) => F.group.visible).map((F) => F.group.position.y));
    this.grid.position.y = low; this.ground.position.y = low - 0.002;
    this.light();
    if (this.auto && !this.walking && !this.gizmo.dragging) this.frame();
    this.draw();
  }
  empty(g) { for (const o of [...g.children]) { g.remove(o); o.geometry?.dispose(); o.material?.dispose(); } }
  build(F, parts, f, i) {
    this.empty(F.body);
    for (const k of Object.keys(PARTS)) {
      if (!parts[k].pos.length) continue;
      const glass = k === "glass";
      const o = new THREE.Mesh(geometry(parts[k]), new THREE.MeshStandardMaterial({ roughness: glass ? 0.1 : 0.9, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      o.name = PARTS[k]; o.userData = { part: k, floor: f.id }; o.castShadow = !glass; o.receiveShadow = !glass;
      F.body.add(o);
      if (glass) continue;
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(parts[k].edge, 3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x23272d })); l.userData = { line: true }; F.body.add(l);
    }
  }
  paint(F, f) {
    const c = new THREE.Color(f.color), tint = { walls: c, slab: c.clone().multiplyScalar(0.55), stairs: c.clone().lerp(new THREE.Color(0xc9a24a), 0.45), roof: c.clone().lerp(new THREE.Color(0x9a4b3a), 0.6), glass: new THREE.Color(0x8fd0ee) };
    for (const o of F.body.children) {
      const a = o.userData.part === "glass" ? 0.32 * f.opacity : f.opacity;
      if (o.userData.part) o.material.color.copy(tint[o.userData.part]);
      o.material.opacity = a; o.material.transparent = a < 1; o.material.depthWrite = a > 0.6; o.material.needsUpdate = true;
      if (o.isMesh) o.castShadow = o.userData.part !== "glass" && a > 0.5;
    }
  }
  syncRefs(P) {
    const seen = new Set();
    for (const f of P.floors) for (const r of G.shown(f).refs) {
      seen.add(r.id);
      let R = this.refs.get(r.id);
      const want = r.kind === "mesh" ? r.path : "human";
      if (!R || R.want !== want) {
        if (R) R.group.removeFromParent();
        R = { want, group: new THREE.Group(), size: null }; R.group.userData.ref = r.id; this.refs.set(r.id, R);
        const fill = (obj, h) => { obj.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.userData.ref = r.id; } }); R.group.add(obj); R.obj = obj; R.size = h; };
        if (want === "human") fill(mannequin(), 1.8);
        else if (want) loadMesh(want).then((o) => { if (this.refs.get(r.id) !== R) return; fill(cloneRigged(o), o.userData.size.y || 1); this.cb.onMesh?.(want, { height: o.userData.size.y / K }); this.sync(this.P, this.st); },
          (err) => this.cb.onMesh?.(want, { error: err.message }));
      }
      const F = this.floors.get(f.id);
      if (R.group.parent !== F.refs) F.refs.add(R.group);
      if (!(this.gizmo.dragging && this.gizmo.object === R.group)) R.group.position.set(r.x * K, r.z * K, r.y * K);
      R.group.rotation.y = (-r.rot * Math.PI) / 180;
      if (R.obj) R.obj.scale.setScalar(r.height > 0 ? (r.height * K) / R.size : 1);
    }
    for (const [id, R] of this.refs) if (!seen.has(id)) { if (this.gizmo.object === R.group) this.gizmo.detach(); R.group.removeFromParent(); this.refs.delete(id); }
    const on = this.st.ref && this.refs.get(this.st.ref), shown = on && !this.walking && on.group.parent.parent.visible;
    if (shown) { if (this.gizmo.object !== on.group) this.gizmo.attach(on.group); } else if (this.gizmo.object) this.gizmo.detach();
  }
  // Outlines round what is selected, seen through the walls.
  setMarks(P, marks) {
    const v = [];
    for (const m of marks) {
      const F = this.floors.get(P.floors[m.floor].id); if (!F.group.visible) continue;
      const y = F.group.position.y;
      m.pts.forEach((a, i) => {
        const b = m.pts[(i + 1) % m.pts.length], A = [a.x * K, a.y * K], B = [b.x * K, b.y * K];
        for (const z of [m.z0 * K + y, m.z1 * K + y]) v.push(A[0], z, A[1], B[0], z, B[1]);
        v.push(A[0], m.z0 * K + y, A[1], A[0], m.z1 * K + y, A[1]);
      });
    }
    this.marks.geometry.dispose(); this.marks.geometry = new THREE.BufferGeometry();
    this.marks.geometry.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    this.marks.visible = v.length > 0;
  }
  bounds() {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    for (const F of this.floors.values()) if (F.group.visible) F.group.traverse((o) => { if (o.isMesh) box.expandByObject(o); });
    if (box.isEmpty()) box.set(new THREE.Vector3(-4, 0, -4), new THREE.Vector3(4, 3, 4));
    return box;
  }
  light() {
    const b = this.bounds(), c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2 + 2;
    this.sun.target.position.copy(c); this.sun.position.copy(c).add(new THREE.Vector3(-0.55, 1, 0.45).normalize().multiplyScalar(r * 2));
    const s = this.sun.shadow.camera; s.left = s.bottom = -r; s.right = s.top = r; s.near = 0.1; s.far = r * 4; s.updateProjectionMatrix();
  }
  frame(dir) {
    if (this.walking) this.walk(false);
    const b = this.bounds(), c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
    const d = dir || this.camera.position.clone().sub(this.orbit.target).normalize();
    const half = Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, this.camera.aspect));
    this.orbit.target.copy(c); this.camera.position.copy(c).addScaledVector(d, Math.max(2, r / Math.sin(half)));
    this.orbit.update(); this.draw();
  }
  topView() { this.frame(new THREE.Vector3(0, 1, 0.0001).normalize()); }

  // ---- picking
  solid() { const out = []; for (const F of this.floors.values()) if (F.group.visible) for (const o of F.body.children) if (o.isMesh) out.push(o); return out; }
  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
    const refs = []; for (const R of this.refs.values()) if (R.group.parent.parent.visible) refs.push(R.group);
    const hit = this.ray.intersectObjects([...this.solid(), ...refs], true)[0];
    if (!hit) return this.cb.onPick?.(null, e);
    let o = hit.object; while (o && !o.userData.ref && !o.userData.part) o = o.parent;
    if (o.userData.ref) return this.cb.onPick?.({ ref: o.userData.ref }, e);
    // A point just inside the face, so that it falls in the wall and not on its edge.
    const p = hit.point.clone().addScaledVector(hit.face.normal, -0.01);
    this.cb.onPick?.({ part: o.userData.part, floor: o.userData.floor, x: p.x / K, y: p.z / K, z: (p.y - this.floors.get(o.userData.floor).group.position.y) / K }, e);
  }

  // ---- walking: at eye height over whatever is underfoot, stopped by walls
  walk(on, at) {
    if (!!this.walking === !!on) return;
    if (on) {
      this.saved = { p: this.camera.position.clone(), t: this.orbit.target.clone(), fov: this.camera.fov };
      const F = this.floors.get(this.P.floors[at.floor].id), tall = at.height * K * EYE;
      this.walking = { yaw: (-at.rot * Math.PI) / 180, pitch: 0, eye: tall };
      this.camera.position.set(at.x * K, F.group.position.y + at.z * K + tall, at.y * K);
      this.self = this.refs.get(at.ref)?.group; if (this.self) this.self.visible = false; // not one's own head
      this.camera.fov = 70; this.orbit.enabled = false; this.gizmo.detach();
      document.activeElement?.blur?.();
    } else {
      this.walking = null; this.keys.clear(); if (this.self) this.self.visible = true;
      this.camera.position.copy(this.saved.p); this.orbit.target.copy(this.saved.t); this.camera.fov = this.saved.fov;
      this.camera.up.set(0, 1, 0); this.orbit.enabled = true; this.orbit.update();
      this.sync(this.P, this.st);
    }
    this.camera.updateProjectionMatrix(); this.draw(); this.cb.onWalk?.(!!on);
  }
  step(dt) {
    const w = this.walking, k = (a, b) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0), cam = this.camera;
    const f = k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown"), s = k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft");
    cam.quaternion.setFromEuler(new THREE.Euler(w.pitch, w.yaw, 0, "YXZ"));
    const solid = this.solid();
    if (f || s) {
      const go = new THREE.Vector3(s, 0, -f).applyAxisAngle(new THREE.Vector3(0, 1, 0), w.yaw).normalize(), d = dt * (this.keys.has("ShiftLeft") ? 5 : 2.2);
      // Along X then Z, so that one slides along a wall; probed at the knee (over a step) and at the chest.
      for (const axis of ["x", "z"]) {
        if (!go[axis]) continue;
        const dir = new THREE.Vector3(); dir[axis] = Math.sign(go[axis]);
        const free = [0.3, 0.7].every((h) => { this.ray.set(cam.position.clone().setY(cam.position.y - w.eye * (1 - h)), dir); this.ray.far = 0.3 + Math.abs(go[axis] * d); const hit = this.ray.intersectObjects(solid, false).length === 0; this.ray.far = Infinity; return hit; });
        if (free) cam.position[axis] += go[axis] * d;
      }
    }
    this.ray.set(cam.position, new THREE.Vector3(0, -1, 0));
    const hit = this.ray.intersectObjects(solid, false)[0], base = Math.min(0, cam.position.y - w.eye);
    const want = (hit ? hit.point.y : base) + w.eye, dy = want - cam.position.y;
    cam.position.y += dy > 0 ? Math.min(dy, dt * 3) : Math.max(dy, -dt * 5);
    this.draw();
  }

  // ---- export: a node per visible floor, a mesh per part; metres, Y up
  // centre: X and Z from the middle of the building instead of the plan's origin.
  exportScene(P, withRefs, centre) {
    const out = new THREE.Group(); out.name = P.name || "Building";
    const elev = M.elevations(P), used = new Set(), mats = new Map();
    P.floors.forEach((f, i) => {
      if (!f.visible) return;
      const g = new THREE.Group(); let name = f.name; for (let n = 2; used.has(name); n++) name = `${f.name} ${n}`; used.add(name);
      g.name = name; g.position.y = elev[i] * K;
      const parts = G.solids(P, i, triangulate), look = { body: new THREE.Group() };
      this.build({ body: look.body }, parts, f, i); this.paint({ body: look.body }, { ...f, opacity: 1 });
      for (const o of [...look.body.children]) if (o.isMesh) {
        o.geometry = mergeVertices(o.geometry); o.name = `${name} ${o.name}`; o.material.name = PARTS[o.userData.part]; o.userData = {}; g.add(o);
        const look = o.material.name + o.material.color.getHexString() + o.material.opacity; if (!mats.has(look)) mats.set(look, o.material); o.material = mats.get(look); // one material for the same look, not one per floor
      }
      if (withRefs) for (const r of G.shown(f).refs) { const R = this.refs.get(r.id); if (R && R.obj) { const c = cloneRigged(R.group); c.name = r.name; c.traverse((o) => { o.userData = {}; }); g.add(c); } }
      if (g.children.length) out.add(g);
    });
    if (centre) {
      const b = new THREE.Box3(), own = []; for (const g of out.children) for (const o of g.children) if (o.isMesh) { o.geometry.computeBoundingBox(); b.union(o.geometry.boundingBox); own.push(o); }
      if (!b.isEmpty()) {
        const x = -Math.round((b.min.x + b.max.x) / 2 / K) * K, z = -Math.round((b.min.z + b.max.z) / 2 / K) * K;
        for (const g of out.children) for (const o of g.children) if (own.includes(o)) o.geometry.translate(x, 0, z); else { o.position.x += x; o.position.z += z; }
      }
    }
    out.updateMatrixWorld(true);
    return out;
  }
  async glb(scene) { return new Uint8Array(await new GLTFExporter().parseAsync(scene, { binary: true, trs: true })); }
  // kind: glb, gltf, fbx, obj, stl, ply or usdz. up ("y", "z") and scale (units per metre) are for obj, stl and ply; the
  // others say it in the file. -> { data, beside? } (beside: see saveFile in main.js), or null when there is nothing.
  async exportMesh(P, kind, { refs = false, centre = false, up, scale } = {}) {
    const scene = this.exportScene(P, refs, centre); if (!scene.children.length) return null;
    if (kind === "glb") return { data: await this.glb(scene) };
    if (kind === "gltf") return { data: JSON.stringify(await new GLTFExporter().parseAsync(scene, { trs: true })) };
    const F = flatten(scene), o = { up, scale };
    if (kind === "obj") { const r = writeOBJ(F, { ...o, mtl: "@MTL@" }); return { data: r.obj, beside: { ext: ".mtl", data: r.mtl, token: "@MTL@" } }; }
    const make = { fbx: writeFBX, stl: writeSTL, ply: writePLY, usdz: writeUSDZ }[kind]; if (!make) throw new Error("Unknown format " + kind);
    return { data: make(F, o) };
  }
  // For the game: GLBs of the whole building, or of each floor with its own level as height 0; the glass apart, as the
  // engine gives a see-through material to a whole mesh only. Centred. -> [{ floor, y, solid, glass }] (GLB bytes or null)
  async exportGame(P, perFloor) {
    const scene = this.exportScene(P, false, true), parts = [], isGlass = (o) => o.material.name === PARTS.glass;
    const take = async (groups, want, y) => {
      const s = new THREE.Group(); s.name = P.name || "Building";
      for (const g of groups) { const n = new THREE.Group(); n.name = g.name; n.position.y = g.position.y - y; for (const o of g.children) if (isGlass(o) === want) n.add(o.clone()); if (n.children.length) s.add(n); }
      return s.children.length ? this.glb(s) : null;
    };
    for (const [floor, groups, y] of perFloor ? scene.children.map((g) => [g.name, [g], g.position.y]) : scene.children.length ? [["", scene.children, 0]] : []) parts.push({ floor, y, solid: await take(groups, false, y), glass: await take(groups, true, y) });
    return parts;
  }
}
window.Viewer = Viewer;
window.dispatchEvent(new Event("viewer-ready"));
