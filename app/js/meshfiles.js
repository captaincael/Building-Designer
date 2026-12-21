// Mesh file writers: FBX (binary 7.4), OBJ + MTL, STL, PLY and USDZ. They take the scene of Viewer.exportScene (a node
// per floor, metres, Y up). glTF and GLB are written by three.js itself. Checked by test/mesh.js (read back) and
// test/blender.js (read by Blender).
import * as THREE from "../vendor/three/build/three.module.js";

// Reference meshes come with rigs, several materials and nested nodes: everything becomes plain triangles in the space
// of its floor. -> { name, floors: [{ name, y, meshes: [{ name, mat, pos, nrm, uv, index }] }] }
export function flatten(scene) {
  scene.updateMatrixWorld(true);
  const mats = new Map(), names = new Set(), v = new THREE.Vector3(), nm = new THREE.Matrix3(), m4 = new THREE.Matrix4();
  const unique = (n) => { let r = n, i = 2; while (names.has(r)) r = `${n} ${i++}`; names.add(r); return r; };
  const matNames = new Set(), byLook = new Map();
  const material = (m) => {
    if (mats.has(m)) return mats.get(m);
    const c = (m.color || new THREE.Color(0.8, 0.8, 0.8)).clone(), s = c.clone().convertLinearToSRGB();
    const o = { color: [c.r, c.g, c.b], srgb: [s.r, s.g, s.b], roughness: m.roughness ?? 0.8, metalness: m.metalness ?? 0, opacity: m.transparent ? m.opacity : 1 };
    const key = JSON.stringify([m.name, o]); // every floor makes its own materials: the same look is one material
    if (!byLook.has(key)) { let n = m.name || "Material", i = 2; while (matNames.has(n)) n = `${m.name || "Material"} ${i++}`; matNames.add(n); byLook.set(key, { name: n, ...o }); }
    mats.set(m, byLook.get(key)); return mats.get(m);
  };
  const floors = scene.children.map((g) => {
    const meshes = [], toFloor = g.matrixWorld.clone().invert();
    g.traverse((o) => {
      if (!o.isMesh || !o.geometry.attributes.position) return;
      const geo = o.geometry.attributes.normal && !o.isSkinnedMesh ? o.geometry : o.geometry.clone();
      const p = geo.attributes.position, uvs = geo.attributes.uv, n = p.count;
      m4.multiplyMatrices(toFloor, o.matrixWorld);
      const pos = new Float64Array(n * 3), nrm = new Float64Array(n * 3), uv = new Float64Array(n * 2);
      if (o.isSkinnedMesh) { // in the pose it's shown in
        const posed = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
        for (let i = 0; i < n; i++) { o.getVertexPosition(i, v); posed.setXYZ(i, v.x, v.y, v.z); }
        geo.setAttribute("position", posed); geo.deleteAttribute("normal");
      }
      if (!geo.attributes.normal) geo.computeVertexNormals();
      nm.getNormalMatrix(m4);
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(geo.attributes.position, i).applyMatrix4(m4).toArray(pos, i * 3);
        v.fromBufferAttribute(geo.attributes.normal, i).applyMatrix3(nm).normalize().toArray(nrm, i * 3);
        if (uvs) { uv[i * 2] = uvs.getX(i); uv[i * 2 + 1] = uvs.getY(i); }
      }
      const idx = geo.index ? Array.from(geo.index.array) : Array.from({ length: n }, (_, i) => i);
      if (m4.determinant() < 0) for (let i = 0; i + 2 < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      const list = Array.isArray(o.material) ? o.material : [o.material];
      const groups = list.length > 1 && geo.groups.length ? geo.groups : [{ start: 0, count: idx.length, materialIndex: 0 }];
      for (const gr of groups) {
        const part = idx.slice(gr.start, Math.min(idx.length, gr.start + gr.count)); if (part.length < 3) continue;
        const map = new Map(), keep = [], index = part.map((i) => { if (!map.has(i)) { map.set(i, keep.length); keep.push(i); } return map.get(i); });
        const take = (a, k) => { const r = new Float64Array(keep.length * k); keep.forEach((i, j) => { for (let c = 0; c < k; c++) r[j * k + c] = a[i * k + c]; }); return r; };
        meshes.push({ name: unique(o.name || g.name || "Mesh"), mat: material(list[gr.materialIndex] || list[0]), pos: take(pos, 3), nrm: take(nrm, 3), uv: take(uv, 2), index });
      }
    });
    return { name: g.name, y: g.position.y, meshes };
  }).filter((f) => f.meshes.length);
  return { name: scene.name || "Building", floors };
}
const materialsOf = (F) => [...new Set(F.floors.flatMap((f) => f.meshes.map((m) => m.mat)))];
const triangles = (F) => F.floors.reduce((n, f) => n + f.meshes.reduce((k, m) => k + m.index.length / 3, 0), 0);
// OBJ, STL and PLY don't say which way is up or how long a unit is: up "y" or "z", scale in units per metre.
const turn = (up) => (up === "z" ? (x, y, z) => [x, -z, y] : (x, y, z) => [x, y, z]);
const num = (x) => String(+x.toFixed(6) + 0); // + 0: no "-0"

// ---------------------------------------------------------------- OBJ + MTL
// mtl: the name the material file will have beside the OBJ.
export function writeOBJ(F, { up = "y", scale = 1, mtl = "building.mtl" } = {}) {
  const t = turn(up), word = (s) => s.replace(/\s+/g, "_"), out = [`# ${F.name.replace(/[\r\n]+/g, " ")} - Building Designer`, `mtllib ${mtl}`]; let base = 1;
  for (const f of F.floors) for (const m of f.meshes) {
    out.push(`o ${word(m.name)}`);
    for (let i = 0; i < m.pos.length; i += 3) out.push("v " + t(m.pos[i] * scale, (m.pos[i + 1] + f.y) * scale, m.pos[i + 2] * scale).map(num).join(" "));
    for (let i = 0; i < m.uv.length; i += 2) out.push(`vt ${num(m.uv[i])} ${num(1 - m.uv[i + 1])}`);
    for (let i = 0; i < m.nrm.length; i += 3) out.push("vn " + t(m.nrm[i], m.nrm[i + 1], m.nrm[i + 2]).map(num).join(" "));
    out.push(`usemtl ${word(m.mat.name)}`);
    for (let i = 0; i < m.index.length; i += 3) out.push("f " + [0, 1, 2].map((k) => { const j = m.index[i + k] + base; return `${j}/${j}/${j}`; }).join(" "));
    base += m.pos.length / 3;
  }
  const lib = ["# Building Designer"];
  for (const m of materialsOf(F)) lib.push(`newmtl ${word(m.name)}`, `Kd ${m.srgb.map(num).join(" ")}`, "Ks 0.04 0.04 0.04", `Ns ${num(1000 * (1 - m.roughness) ** 2)}`, `Pr ${num(m.roughness)}`, `Pm ${num(m.metalness)}`, `d ${num(m.opacity)}`, `illum 2`, "");
  return { obj: out.join("\n") + "\n", mtl: lib.join("\n") };
}

// ---------------------------------------------------------------- STL and PLY (binary)
export function writeSTL(F, { up = "z", scale = 1000 } = {}) {
  const n = triangles(F), out = new Uint8Array(84 + n * 50), dv = new DataView(out.buffer), t = turn(up); let o = 84;
  out.set(new TextEncoder().encode("Building Designer".padEnd(80)), 0); dv.setUint32(80, n, true);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const f of F.floors) for (const m of f.meshes) for (let i = 0; i < m.index.length; i += 3) {
    [a, b, c].forEach((p, k) => { const j = m.index[i + k] * 3; p.set(...t(m.pos[j] * scale, (m.pos[j + 1] + f.y) * scale, m.pos[j + 2] * scale)); });
    const nn = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (const p of [nn, a, b, c]) for (const x of p.toArray()) { dv.setFloat32(o, x, true); o += 4; }
    o += 2;
  }
  return out;
}
export function writePLY(F, { up = "z", scale = 1 } = {}) {
  const list = F.floors.flatMap((f) => f.meshes.map((m) => [f, m])), nv = list.reduce((k, [, m]) => k + m.pos.length / 3, 0), nt = triangles(F), t = turn(up);
  const head = new TextEncoder().encode(["ply", "format binary_little_endian 1.0", "comment Building Designer", `element vertex ${nv}`,
    ...["x", "y", "z", "nx", "ny", "nz", "s", "t"].map((x) => `property float ${x}`), ...["red", "green", "blue", "alpha"].map((x) => `property uchar ${x}`),
    `element face ${nt}`, "property list uchar int vertex_indices", "end_header", ""].join("\n"));
  const out = new Uint8Array(head.length + nv * 36 + nt * 13), dv = new DataView(out.buffer); let o = head.length, base = 0; out.set(head);
  for (const [f, m] of list) for (let i = 0; i < m.pos.length / 3; i++) {
    for (const x of [...t(m.pos[i * 3] * scale, (m.pos[i * 3 + 1] + f.y) * scale, m.pos[i * 3 + 2] * scale), ...t(m.nrm[i * 3], m.nrm[i * 3 + 1], m.nrm[i * 3 + 2]), m.uv[i * 2], 1 - m.uv[i * 2 + 1]]) { dv.setFloat32(o, x, true); o += 4; }
    for (const x of [...m.mat.srgb, m.mat.opacity]) out[o++] = Math.round(Math.max(0, Math.min(1, x)) * 255);
  }
  for (const [, m] of list) {
    for (let i = 0; i < m.index.length; i += 3) { out[o++] = 3; for (let k = 0; k < 3; k++) { dv.setInt32(o, m.index[i + k] + base, true); o += 4; } }
    base += m.pos.length / 3;
  }
  return out;
}

// ---------------------------------------------------------------- FBX 7.4, binary
// Centimetres with a unit scale of 1, Y up: what Maya, Unreal and Unity expect, and importers that read the unit agree.
class Out {
  constructor() { this.b = new Uint8Array(1 << 16); this.dv = new DataView(this.b.buffer); this.n = 0; }
  need(k) { if (this.n + k <= this.b.length) return; const b = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); b.set(this.b); this.b = b; this.dv = new DataView(b.buffer); }
  u8(x) { this.need(1); this.b[this.n++] = x; }
  u32(x) { this.need(4); this.dv.setUint32(this.n, x, true); this.n += 4; }
  bytes(a) { this.need(a.length); this.b.set(a, this.n); this.n += a.length; }
}
const enc = new TextEncoder();
const I = (x) => ["I", x], L = (x) => ["L", x], Dbl = (x) => ["D", x], C = (x) => ["C", x], R = (x) => ["R", x], da = (x) => ["d", x], ia = (x) => ["i", x];
const node = (name, props = [], kids = []) => ({ name, props, kids });
function prop(w, p) {
  const [t, x] = typeof p === "string" ? ["S", p] : p; w.u8(t.charCodeAt(0));
  if (t === "S" || t === "R") { const b = t === "S" ? enc.encode(x) : x; w.u32(b.length); w.bytes(b); }
  else if (t === "I") { w.need(4); w.dv.setInt32(w.n, x, true); w.n += 4; }
  else if (t === "L") { w.need(8); w.dv.setBigInt64(w.n, BigInt(x), true); w.n += 8; }
  else if (t === "D") { w.need(8); w.dv.setFloat64(w.n, x, true); w.n += 8; }
  else if (t === "C") w.u8(x ? 1 : 0);
  else { const size = t === "d" ? 8 : 4; w.u32(x.length); w.u32(0); w.u32(x.length * size); w.need(x.length * size); for (const y of x) { if (t === "d") w.dv.setFloat64(w.n, y, true); else w.dv.setInt32(w.n, y, true); w.n += size; } }
}
function put(w, e) {
  const at = w.n, name = enc.encode(e.name); w.u32(0); w.u32(e.props.length); w.u32(0); w.u8(name.length); w.bytes(name);
  const start = w.n; for (const p of e.props) prop(w, p); const len = w.n - start;
  if (e.kids.length || !e.props.length) { for (const k of e.kids) put(w, k); w.bytes(new Uint8Array(13)); }
  w.dv.setUint32(at, w.n, true); w.dv.setUint32(at + 8, len, true);
}
const hex = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));
const P = (name, type, label, flags, ...v) => node("P", [name, type, label, flags, ...v]);
const vec = (name, x, y, z, type = name, flags = "A") => P(name, type, "", flags, Dbl(x), Dbl(y), Dbl(z));
export function writeFBX(F) {
  const CM = 100, mats = materialsOf(F), objects = [], links = []; let id = 1000000;
  const cls = (name, kind) => `${name}\0\x01${kind}`, link = (a, b) => links.push(node("C", ["OO", L(a), L(b)]));
  const model = (name, kind, y, parent) => {
    const me = ++id; link(me, parent);
    objects.push(node("Model", [L(me), cls(name, "Model"), kind], [node("Version", [I(232)]), node("Properties70", [], [P("InheritType", "enum", "", "", I(1)), P("DefaultAttributeIndex", "int", "Integer", "", I(0)), vec("Lcl Translation", 0, y * CM, 0), vec("Lcl Rotation", 0, 0, 0), vec("Lcl Scaling", 1, 1, 1)]), node("Shading", [C(true)]), node("Culling", ["CullingOff"])]));
    return me;
  };
  const matId = new Map(mats.map((m) => [m, ++id]));
  const root = model(F.name, "Null", 0, 0);
  let nModel = 1, nGeo = 0;
  for (const f of F.floors) {
    const floor = model(f.name, "Null", f.y, root); nModel++;
    for (const m of f.meshes) {
      const me = model(m.name, "Mesh", 0, floor), geo = ++id; nModel++; nGeo++;
      const layer = (type, name, map, ref, kids) => node(type, [I(0)], [node("Version", [I(101)]), node("Name", [name]), node("MappingInformationType", [map]), node("ReferenceInformationType", [ref]), ...kids]);
      const nrm = new Float64Array(m.index.length * 3), uv = new Float64Array(m.uv.length); m.index.forEach((j, i) => { for (let k = 0; k < 3; k++) nrm[i * 3 + k] = m.nrm[j * 3 + k]; });
      for (let i = 0; i < uv.length; i += 2) { uv[i] = m.uv[i]; uv[i + 1] = 1 - m.uv[i + 1]; } // V runs up in FBX
      objects.push(node("Geometry", [L(geo), cls(m.name, "Geometry"), "Mesh"], [node("Properties70"), node("GeometryVersion", [I(124)]),
        node("Vertices", [da(m.pos.map((x) => x * CM))]), node("PolygonVertexIndex", [ia(m.index.map((j, i) => (i % 3 === 2 ? -j - 1 : j)))]),
        layer("LayerElementNormal", "", "ByPolygonVertex", "Direct", [node("Normals", [da(nrm)])]),
        layer("LayerElementUV", "UVMap", "ByPolygonVertex", "IndexToDirect", [node("UV", [da(uv)]), node("UVIndex", [ia(m.index)])]),
        layer("LayerElementMaterial", "", "AllSame", "IndexToDirect", [node("Materials", [ia([0])])]),
        node("Layer", [I(0)], [node("Version", [I(100)]), ...["LayerElementNormal", "LayerElementUV", "LayerElementMaterial"].map((t) => node("LayerElement", [], [node("Type", [t]), node("TypedIndex", [I(0)])]))])]));
      link(geo, me); link(matId.get(m.mat), me);
    }
  }
  for (const m of mats) {
    const c = m.srgb, shine = 100 * (1 - m.roughness) ** 2;
    objects.push(node("Material", [L(matId.get(m)), cls(m.name, "Material"), ""], [node("Version", [I(102)]), node("ShadingModel", ["phong"]), node("MultiLayer", [I(0)]),
      node("Properties70", [], [vec("DiffuseColor", ...c, "Color"), P("DiffuseFactor", "Number", "", "A", Dbl(1)), vec("AmbientColor", 0, 0, 0, "Color"), vec("SpecularColor", 1, 1, 1, "Color"), P("SpecularFactor", "Number", "", "A", Dbl(0.25)),
        P("Shininess", "Number", "", "A", Dbl(shine)), P("ShininessExponent", "Number", "", "A", Dbl(shine)), P("ReflectionFactor", "Number", "", "A", Dbl(m.metalness)),
        vec("TransparentColor", 1, 1, 1, "Color"), P("TransparencyFactor", "Number", "", "A", Dbl(1 - m.opacity)), P("Opacity", "Number", "", "A", Dbl(m.opacity))])]));
  }
  const int = (n, x) => P(n, "int", "Integer", "", I(x)), type = (n, k) => node("ObjectType", [n], [node("Count", [I(k)])]);
  const time = "1970-01-01 10:00:00:000", doc = ++id;
  const top = [
    node("FBXHeaderExtension", [], [node("FBXHeaderVersion", [I(1003)]), node("FBXVersion", [I(7400)]), node("EncryptionType", [I(0)]),
      node("CreationTimeStamp", [], [["Version", 1000], ["Year", 1970], ["Month", 1], ["Day", 1], ["Hour", 10], ["Minute", 0], ["Second", 0], ["Millisecond", 0]].map(([n, x]) => node(n, [I(x)]))), node("Creator", ["Building Designer"])]),
    node("FileId", [R(hex("28b32aebb624ccc2bfc8b02aa92bfcf1"))]), node("CreationTime", [time]), node("Creator", ["Building Designer"]),
    node("GlobalSettings", [], [node("Version", [I(1000)]), node("Properties70", [], [int("UpAxis", 1), int("UpAxisSign", 1), int("FrontAxis", 2), int("FrontAxisSign", 1), int("CoordAxis", 0), int("CoordAxisSign", 1), int("OriginalUpAxis", 1), int("OriginalUpAxisSign", 1), P("UnitScaleFactor", "double", "Number", "", Dbl(1)), P("OriginalUnitScaleFactor", "double", "Number", "", Dbl(1))])]),
    node("Documents", [], [node("Count", [I(1)]), node("Document", [L(doc), "Scene", "Scene"], [node("Properties70"), node("RootNode", [L(0)])])]), node("References"),
    node("Definitions", [], [node("Version", [I(100)]), node("Count", [I(1 + nModel + nGeo + mats.length)]), type("GlobalSettings", 1), type("Model", nModel), type("Geometry", nGeo), type("Material", mats.length)]),
    node("Objects", [], objects), node("Connections", [], links), node("Takes", [], [node("Current", [""])]),
  ];
  const w = new Out(); w.bytes(enc.encode("Kaydara FBX Binary  \0\x1a\0")); w.u32(7400);
  for (const e of top) put(w, e); w.bytes(new Uint8Array(13));
  w.bytes(hex("fabcab09d0c8d466b176fb831cf7267e")); w.bytes(new Uint8Array(4)); w.bytes(new Uint8Array(16 - (w.n % 16))); w.u32(7400); w.bytes(new Uint8Array(120)); w.bytes(hex("f85a8c6adef5d97eece90ce3758f290b"));
  return w.b.slice(0, w.n);
}

// ---------------------------------------------------------------- USDZ: a USD text file in an uncompressed zip, its data on a 64 byte boundary
export function writeUSDZ(F) {
  const used = new Set(), id = (s) => { let n = s.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(?=\d|$)/, "_"), r = n; for (let i = 2; used.has(r); i++) r = `${n}_${i}`; used.add(r); return r; };
  const root = id(F.name), mats = new Map(materialsOf(F).map((m) => [m, id("M_" + m.name)])), tuples = (a, k) => { const r = []; for (let i = 0; i < a.length; i += k) r.push(`(${Array.from(a.slice(i, i + k), num).join(", ")})`); return r.join(", "); };
  const out = [`#usda 1.0`, `(`, `  defaultPrim = "${root}"`, `  metersPerUnit = 1`, `  upAxis = "Y"`, `)`, `def Xform "${root}"`, `{`];
  for (const f of F.floors) {
    out.push(`  def Xform "${id(f.name)}"`, `  {`, `    double3 xformOp:translate = (0, ${num(f.y)}, 0)`, `    uniform token[] xformOpOrder = ["xformOp:translate"]`);
    for (const m of f.meshes) out.push(`    def Mesh "${id(m.name)}" (`, `      prepend apiSchemas = ["MaterialBindingAPI"]`, `    )`, `    {`, `      uniform bool doubleSided = 1`,
      `      int[] faceVertexCounts = [${new Array(m.index.length / 3).fill(3).join(", ")}]`, `      int[] faceVertexIndices = [${m.index.join(", ")}]`, `      point3f[] points = [${tuples(m.pos, 3)}]`,
      `      normal3f[] normals = [${tuples(m.nrm, 3)}] (`, `        interpolation = "vertex"`, `      )`, `      texCoord2f[] primvars:st = [${tuples(m.uv.map((x, i) => (i % 2 ? 1 - x : x)), 2)}] (`, `        interpolation = "vertex"`, `      )`,
      `      uniform token subdivisionScheme = "none"`, `      rel material:binding = </${root}/Materials/${mats.get(m.mat)}>`, `    }`);
    out.push(`  }`);
  }
  out.push(`  def Scope "Materials"`, `  {`);
  for (const [m, n] of mats) out.push(`    def Material "${n}"`, `    {`, `      token outputs:surface.connect = </${root}/Materials/${n}/Surface.outputs:surface>`, `      def Shader "Surface"`, `      {`, `        uniform token info:id = "UsdPreviewSurface"`,
    `        color3f inputs:diffuseColor = (${m.color.map(num).join(", ")})`, `        float inputs:roughness = ${num(m.roughness)}`, `        float inputs:metallic = ${num(m.metalness)}`, `        float inputs:opacity = ${num(m.opacity)}`, `        token outputs:surface`, `      }`, `    }`);
  out.push(`  }`, `}`, ``);
  const data = enc.encode(out.join("\n")), name = enc.encode("building.usda"), pad = (64 - ((30 + name.length + 4) % 64)) % 64, w = new Out();
  let crc = -1; for (const b of data) { crc ^= b; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } crc = (crc ^ -1) >>> 0;
  const u16 = (x) => { w.u8(x & 255); w.u8(x >> 8); }, common = () => { u16(0); u16(0); u16(0); u16(0x21); w.u32(crc); w.u32(data.length); w.u32(data.length); u16(name.length); };
  w.u32(0x04034b50); u16(20); common(); u16(pad + 4); w.bytes(name); u16(0x1986); u16(pad); w.bytes(new Uint8Array(pad)); w.bytes(data);
  const dir = w.n; w.u32(0x02014b50); u16(20); u16(20); common(); u16(0); u16(0); u16(0); u16(0); w.u32(0); w.u32(0); w.bytes(name);
  const size = w.n - dir; w.u32(0x06054b50); u16(0); u16(0); u16(1); u16(1); w.u32(size); w.u32(dir); u16(0);
  return w.b.slice(0, w.n);
}
