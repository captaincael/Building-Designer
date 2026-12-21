// Project model: the building, its floors (layers) and what is drawn on them, the .bldg format, editing helpers and
// validation. No DOM: the Node tests load it too.
//
// Units are millimetres; on the plan X points right and Y points down (as in OpenCalque); heights go up from the
// floor's own level. `floors` runs from the lowest to the highest; `ground` is the id of the one whose floor is at 0.
(function () {
"use strict";
const FORMAT = "building-designer", VERSION = 1;
const LISTS = ["walls", "openings", "areas", "stairs", "rooms", "roofs", "refs"];
const OPENING_KINDS = { door: "Door", double: "Double door", window: "Window", opening: "Open gap" };
// The kinds of roof: which measures each one has, as [label, usual value]. Angles in degrees, `cut` in per cent, `step` a length.
const ROOFS = {
  gable: { name: "Gable", group: "Residential", p: { pitch: ["Pitch °", 35], overhang: ["Overhang", 400] } },
  hip: { name: "Hip", group: "Residential", p: { pitch: ["Pitch °", 30], overhang: ["Overhang", 400] } },
  cross: { name: "Cross gable", group: "Residential", p: { pitch: ["Pitch °", 35], cut: ["Cross width %", 45], overhang: ["Overhang", 400] } },
  dutch: { name: "Dutch gable", group: "Residential", p: { pitch: ["Pitch °", 35], cut: ["Gable size %", 45], overhang: ["Overhang", 400] } },
  halfhip: { name: "Half-hip (clipped gable)", group: "Residential", p: { pitch: ["Pitch °", 40], cut: ["Clipped %", 40], overhang: ["Overhang", 400] } },
  pyramid: { name: "Pyramid", group: "Residential", p: { pitch: ["Pitch °", 35], overhang: ["Overhang", 400] } },
  gambrel: { name: "Gambrel (barn)", group: "Residential", p: { pitch: ["Lower pitch °", 60], pitch2: ["Upper pitch °", 28], step: ["Lower height", 1800], overhang: ["Overhang", 250] } },
  mansard: { name: "Mansard", group: "Residential", p: { pitch: ["Lower pitch °", 70], pitch2: ["Upper pitch °", 12], step: ["Lower height", 2200], overhang: ["Overhang", 120] } },
  saltbox: { name: "Saltbox", group: "Residential", p: { pitch: ["Front pitch °", 45], cut: ["Ridge at %", 30], overhang: ["Overhang", 300] } },
  shed: { name: "Shed", group: "Residential", p: { pitch: ["Pitch °", 12], overhang: ["Overhang", 400] } },
  butterfly: { name: "Butterfly", group: "Residential", p: { pitch: ["Pitch °", 10], overhang: ["Overhang", 500] } },
  clerestory: { name: "Clerestory", group: "Residential", p: { pitch: ["Pitch °", 15], cut: ["Split at %", 50], step: ["Window height", 900], overhang: ["Overhang", 400] } },
  flat: { name: "Flat", group: "Residential", p: { overhang: ["Overhang", 300] } },
  portal: { name: "Low gable (portal frame)", group: "Industrial", p: { pitch: ["Pitch °", 8], overhang: ["Overhang", 150] } },
  sawtooth: { name: "Sawtooth (north light)", group: "Industrial", p: { pitch: ["Pitch °", 25], bays: ["Teeth", 4], overhang: ["Overhang", 150] } },
  monitor: { name: "Monitor (raised middle)", group: "Industrial", p: { pitch: ["Pitch °", 10], cut: ["Raised width %", 30], step: ["Window height", 1200], overhang: ["Overhang", 150] } },
  multispan: { name: "Multi-span gable", group: "Industrial", p: { pitch: ["Pitch °", 15], bays: ["Spans", 3], overhang: ["Overhang", 150] } },
  barrel: { name: "Barrel vault", group: "Industrial", p: { pitch: ["Edge angle °", 45], overhang: ["Overhang", 100] } },
  parapet: { name: "Flat with parapet", group: "Industrial", p: { step: ["Parapet height", 900] } },
};
const ROOF_LIMITS = { pitch: [1, 75], pitch2: [0, 60], cut: [5, 95], step: [0, 20000], bays: [1, 20], overhang: [0, 5000] };
const ROOF_SHAPES = Object.fromEntries(Object.entries(ROOFS).map(([k, v]) => [k, v.name]));
// The measures of a roof of a kind, from `from` where given, else the usual ones.
const roofMeasures = (shape, from = {}) => Object.fromEntries(Object.entries(ROOFS[shape].p).map(([k, [, usual]]) => { const v = num(from[k], usual, ...ROOF_LIMITS[k]); return [k, k === "bays" ? Math.round(v) : v]; }));
// Roof r turned into another kind: its place, size and thickness stay, and so do the measures that had been changed (but
// for angles between houses and halls, which are far apart).
function roofAs(r, shape) {
  const old = ROOFS[r.shape].p, keep = Object.fromEntries(Object.keys(ROOFS[shape].p).filter((k) => old[k] && (k !== "pitch" || ROOFS[r.shape].group === ROOFS[shape].group) && old[k][0] === ROOFS[shape].p[k][0] && r[k] !== old[k][1]).map((k) => [k, r[k]]));
  const { x, y, rot, w, d, t, z } = r; return { x, y, rot, w, d, t, z, shape, ...roofMeasures(shape, keep) };
}
const STAIR_KINDS = { straight: "Straight", u: "Switchback (U)" };
const JOIN = 2; // wall ends closer than this (mm) are joined

const uid = () => Math.random().toString(36).slice(2, 10);
const num = (v, d, lo = -1e7, hi = 1e7) => { const n = typeof v === "number" ? v : parseFloat(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const r1 = (v) => Math.round(v * 10) / 10;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const pt = (p) => ({ x: num(p && p.x, 0), y: num(p && p.y, 0) });

// ---------------------------------------------------------------- making things
function newFloor(o = {}) {
  return { id: uid(), name: "Floor", roof: false, height: 3000, slab: 250, visible: true, locked: false, opacity: 1, color: "#b9bec6",
    walls: [], openings: [], areas: [], stairs: [], rooms: [], roofs: [], refs: [], ...o };
}
function newProject() {
  const g = newFloor({ name: "Ground floor" });
  return { format: FORMAT, version: VERSION, name: "Building", units: "m", grid: 100, ground: g.id, floors: [g] };
}

// ---------------------------------------------------------------- reading a file
const NORM = {
  walls: (w) => ({ a: pt(w.a), b: pt(w.b), t: num(w.t, 200, 10, 5000), h: w.h == null ? null : num(w.h, null, 1, 1e6) }),
  openings: (o) => ({ wall: String(o.wall), kind: OPENING_KINDS[o.kind] ? o.kind : "door", at: num(o.at, 0), w: num(o.w, 900, 10), h: num(o.h, 2100, 10), sill: num(o.sill, 0, 0), hinge: o.hinge === "r" ? "r" : "l", side: o.side === -1 ? -1 : 1 }),
  areas: (a) => ({ hole: !!a.hole, pts: (Array.isArray(a.pts) ? a.pts : []).map(pt) }),
  stairs: (s) => ({ kind: STAIR_KINDS[s.kind] ? s.kind : "straight", x: num(s.x, 0), y: num(s.y, 0), rot: num(s.rot, 0), w: num(s.w, 1000, 200), run: num(s.run, 4000, 300), ...(typeof s.to === "string" && /^[\w-]{1,64}$/.test(s.to) ? { to: s.to } : {}) }),
  rooms: (r) => ({ x: num(r.x, 0), y: num(r.y, 0), name: String(r.name ?? "Room") }),
  roofs: (r) => ({ shape: Object.hasOwn(ROOFS, r.shape) ? r.shape : "gable", x: num(r.x, 0), y: num(r.y, 0), rot: num(r.rot, 0), w: num(r.w, 8000, 500), d: num(r.d, 6000, 500), ...roofMeasures(Object.hasOwn(ROOFS, r.shape) ? r.shape : "gable", r), t: num(r.t, 200, 20, 2000), z: num(r.z, 0), ...(num(r.tuck, 0) ? { tuck: num(r.tuck, 0) } : {}) }),
  refs: (r) => ({ kind: r.kind === "mesh" ? "mesh" : "human", name: String(r.name ?? "Character"), x: num(r.x, 0), y: num(r.y, 0), z: num(r.z, 0), rot: num(r.rot, 0), height: num(r.height, r.kind === "mesh" ? 0 : 1800, 0), path: r.kind === "mesh" ? String(r.path || "") : "" }),
};
// Any item can be hidden or locked; a room mark carries it for its whole room (one without a name is only there for that).
const flags = (x) => ({ ...(x.hidden ? { hidden: true } : {}), ...(x.locked ? { locked: true } : {}) });
// The same drawing is always the same text, however its items were made: undo and "unsaved" compare it.
function serialize(P) {
  const floors = P.floors.map((f) => { const n = { ...f }; for (const k of LISTS) n[k] = f[k].map((x) => ({ id: x.id, ...NORM[k](x), ...flags(x) })); return n; });
  return JSON.stringify({ ...P, floors }, null, 1);
}
function parse(text) {
  let d;
  try { d = JSON.parse(text); } catch (e) { throw new Error("Not a building file (it isn't valid JSON)."); }
  if (!d || d.format !== FORMAT) throw new Error("Not a Building Designer file.");
  if (d.version > VERSION) throw new Error("This file was saved by a newer Building Designer.");
  const P = { ...newProject(), name: String(d.name || "Building"), units: d.units === "ft" ? "ft" : "m", grid: num(d.grid, 100, 1, 10000) };
  const seen = new Set();
  const id = (v) => { let k = typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : uid(); while (seen.has(k)) k = uid(); seen.add(k); return k; };
  P.floors = (Array.isArray(d.floors) ? d.floors : []).map((f) => {
    const n = newFloor({ id: id(f.id), name: String(f.name || "Floor"), roof: !!f.roof, height: num(f.height, 3000, 100, 100000), slab: num(f.slab, 250, 0, 5000),
      visible: f.visible !== false, locked: !!f.locked, opacity: num(f.opacity, 1, 0.05, 1), color: /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : "#b9bec6" });
    for (const k of LISTS) n[k] = (Array.isArray(f[k]) ? f[k] : []).map((x) => ({ id: id(x.id), ...NORM[k](x), ...flags(x) }));
    const walls = new Set(n.walls.map((w) => w.id));
    n.openings = n.openings.filter((o) => walls.has(o.wall));
    n.areas = n.areas.filter((a) => a.pts.length >= 3);
    return n;
  });
  if (!P.floors.length) P.floors = [newFloor({ name: "Ground floor" })];
  P.ground = P.floors.some((f) => f.id === d.ground) ? d.ground : P.floors[0].id;
  return P;
}

// ---------------------------------------------------------------- floors (layers)
const groundIndex = (P) => Math.max(0, P.floors.findIndex((f) => f.id === P.ground));
// The height of each floor's level: 0 at the ground floor, up by each floor's height over it, down under it.
function elevations(P) {
  const g = groundIndex(P), z = new Array(P.floors.length).fill(0);
  for (let i = g + 1; i < z.length; i++) z[i] = z[i - 1] + P.floors[i - 1].height;
  for (let i = g - 1; i >= 0; i--) z[i] = z[i + 1] - P.floors[i].height;
  return z;
}
function floorType(P, i) { const g = groundIndex(P); return P.floors[i].roof ? "Roof" : i < g ? "Basement" : i === g ? "Ground" : "Upper"; }
// How high walls stand on floor i: up to the slab of the floor over it.
function clearHeight(P, i) { const f = P.floors[i], up = P.floors[i + 1]; return Math.max(50, f.height - (up ? up.slab : 0)); }
function wallHeight(P, i, w) { const c = clearHeight(P, i); return w.h == null ? c : P.floors[i + 1] ? Math.min(w.h, c) : w.h; }
function freeName(P, base) {
  const names = new Set(P.floors.map((f) => f.name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}
// kind: "above" (over floor i, never over the roof), "basement" (under the lowest), "roof" (on top, one at most).
function addFloor(P, kind, i = P.floors.length - 1) {
  const like = P.floors[Math.max(0, Math.min(i, P.floors.length - 1))];
  let f, at;
  if (kind === "roof") {
    const r = P.floors.findIndex((x) => x.roof);
    if (r >= 0) return P.floors[r];
    f = newFloor({ name: freeName(P, "Roof"), roof: true, height: 1000 }); at = P.floors.length;
  } else if (kind === "basement") {
    f = newFloor({ name: freeName(P, "Basement"), height: 2800 }); at = 0;
  } else {
    at = Math.min(i + 1, topIndex(P) + 1);
    f = newFloor({ height: like.roof ? 3000 : like.height, slab: like.slab });
    const g = groundIndex(P);
    f.name = at <= g ? freeName(P, "Basement") : freeName(P, `Floor ${at - g}`);
  }
  P.floors.splice(at, 0, f);
  return f;
}
// The floor a staircase of floor i ends on. `to`: a floor's id, "top" (the highest under the roof layer, whatever is added),
// or none: the next one up. It has a flight on each floor on the way.
function stairReach(P, i, s) { return P.floors[i + 1] ? Math.max(i + 1, s.to === "top" ? topIndex(P) : P.floors.findIndex((f) => f.id === s.to)) : i; }
const topIndex = (P) => { const n = P.floors.length - 1; return P.floors[n].roof ? n - 1 : n; };
function copyItems(from, to, ids) {
  // Copies items (all, or those in ids) with fresh ids; openings go with their walls. Returns the new ids.
  const map = new Map(), made = [];
  const want = (x) => !ids || ids.has(x.id);
  for (const k of LISTS) for (const x of from[k]) {
    if (k === "openings" ? !map.has(x.wall) : !want(x)) continue;
    const c = JSON.parse(JSON.stringify(x)); c.id = uid(); map.set(x.id, c.id);
    if (k === "openings") c.wall = map.get(x.wall);
    to[k].push(c); made.push(c.id);
  }
  return made;
}
function duplicateFloor(P, i) {
  const s = P.floors[i];
  if (s.roof) return null;
  const at = i + 1, f = newFloor({ name: freeName(P, /copy/i.test(s.name) ? s.name : s.name + " copy"), height: s.height, slab: s.slab, opacity: s.opacity, color: s.color });
  // Characters stay where they are: one is enough to read the scale. Stairs set to go further go through the copy by themselves.
  copyItems({ ...s, refs: [], stairs: s.stairs.filter((x) => !x.to || (x.to !== "top" && P.floors.findIndex((y) => y.id === x.to) <= i)) }, f);
  P.floors.splice(at, 0, f);
  return f;
}
function deleteFloor(P, i) {
  if (P.floors.length < 2 || (P.floors.length === 2 && P.floors.some((f, j) => j !== i && f.roof))) return false;
  const [f] = P.floors.splice(i, 1);
  // Stairs that went up to it now end on the floor that was under it.
  P.floors.forEach((x, j) => x.stairs.forEach((y) => { if (y.to === f.id) { if (j < i - 1) y.to = P.floors[i - 1].id; else delete y.to; } }));
  if (f.id === P.ground) P.ground = P.floors[Math.max(0, Math.min(i, topIndex(P)))].id;
  return true;
}
// Moves floor i to place `to` in the list (counted before it is taken out). The roof stays on top.
function moveFloor(P, i, to) {
  if (P.floors[i].roof) return i;
  const [f] = P.floors.splice(i, 1);
  let at = to > i ? to - 1 : to;
  at = Math.max(0, Math.min(at, topIndex(P) + 1));
  P.floors.splice(at, 0, f);
  return at;
}

// ---------------------------------------------------------------- items
function find(f, id) { for (const k of LISTS) { const x = f[k].find((y) => y.id === id); if (x) return { list: k, item: x }; } return null; }
function removeItems(f, ids) {
  for (const k of LISTS) f[k] = f[k].filter((x) => !ids.has(x.id));
  const walls = new Set(f.walls.map((w) => w.id));
  f.openings = f.openings.filter((o) => walls.has(o.wall));
}
const wallLen = (w) => dist(w.a, w.b);
const wallDir = (w) => { const l = wallLen(w) || 1; return { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }; };
const along = (w, s) => { const d = wallDir(w); return { x: w.a.x + d.x * s, y: w.a.y + d.y * s }; };
const project = (w, p) => { const d = wallDir(w); return (p.x - w.a.x) * d.x + (p.y - w.a.y) * d.y; };
const across = (w, p) => { const d = wallDir(w); return (p.x - w.a.x) * -d.y + (p.y - w.a.y) * d.x; };
// Adds a wall from a to b, leaving out what an existing wall on the same line already covers. Returns the walls made.
function addWall(f, a, b, t = 200, h = null) {
  const w = { a: pt(a), b: pt(b) }, len = wallLen(w);
  if (len < 10) return [];
  let free = [[0, len]];
  for (const o of f.walls) {
    if (Math.abs(across(w, o.a)) > 1 || Math.abs(across(w, o.b)) > 1) continue;
    const s0 = Math.min(project(w, o.a), project(w, o.b)), s1 = Math.max(project(w, o.a), project(w, o.b));
    free = free.flatMap(([x, y]) => [[x, Math.min(y, s0)], [Math.max(x, s1), y]].filter(([p, q]) => q - p > 10));
  }
  return free.map(([x, y]) => {
    const p = along(w, x), q = along(w, y);
    const n = { id: uid(), a: { x: r1(p.x), y: r1(p.y) }, b: { x: r1(q.x), y: r1(q.y) }, t, h };
    f.walls.push(n);
    return n;
  });
}
function clampOpening(w, o) { const l = wallLen(w), hw = o.w / 2; o.at = r1(l <= o.w ? l / 2 : Math.max(hw, Math.min(l - hw, o.at))); return o; }
function openingFits(f, o) {
  const w = f.walls.find((x) => x.id === o.wall);
  if (!w || o.w > wallLen(w) + 0.5) return false;
  return !f.openings.some((x) => x.id !== o.id && x.wall === o.wall && Math.abs(x.at - o.at) < (x.w + o.w) / 2 - 0.5 && x.sill < o.sill + o.h && o.sill < x.sill + x.h);
}
// Changes where wall ends are: `moves` is a list of [wall, "a" | "b", point]. Doors and windows stay where they were
// on the plan, as near as the new line allows.
function setEnds(f, moves) {
  const kept = new Map();
  for (const [w] of moves) if (!kept.has(w)) kept.set(w, f.openings.filter((o) => o.wall === w.id).map((o) => [o, along(w, o.at)]));
  const shift = new Map();
  for (const [w, e, p] of moves) { const s = shift.get(w) || {}; s[e] = { x: p.x - w[e].x, y: p.y - w[e].y }; shift.set(w, s); w[e] = { x: r1(p.x), y: r1(p.y) }; }
  for (const [w, list] of kept) {
    const s = shift.get(w), rigid = s.a && s.b && dist(s.a, s.b) < 0.01;
    for (const [o, p] of list) { if (!rigid) o.at = project(w, p); clampOpening(w, o); }
  }
}
// ---------------------------------------------------------------- walls in pieces
// A wall is split where another one meets it, so that every room has walls of its own. The pieces still act as one wall:
// they stay in line when one is moved, and join again when what met them there has gone.
const cross = (v, w) => { const d = wallDir(v), e = wallDir(w); return d.x * e.y - d.y * e.x; };
// Two walls in line, one going on from the other: the point between them, or null.
function between(v, w) {
  if (v === w || Math.abs(cross(v, w)) > 0.01) return null;
  for (const e of ["a", "b"]) for (const k of ["a", "b"]) if (dist(v[e], w[k]) <= JOIN) { const o = v[e === "a" ? "b" : "a"], q = w[k === "a" ? "b" : "a"]; if ((o.x - v[e].x) * (q.x - w[k].x) + (o.y - v[e].y) * (q.y - w[k].y) < 0) return v[e]; }
  return null;
}
// Where along w wall o meets or crosses it (their middle lines), or null. It may stop at w's face.
function meets(o, w) {
  const k = cross(w, o); if (Math.abs(k) < 0.05) return null;
  const d = wallDir(o), n = wallDir(w), reach = (w.t / 2 + JOIN) / Math.abs(k), u = -across(w, o.a) / k; // how far along o it is on w's line
  if (u < -reach || u > wallLen(o) + reach) return null;
  return (o.a.x + d.x * u - w.a.x) * n.x + (o.a.y + d.y * u - w.a.y) * n.y;
}
const stemsAt = (f, v, w, p) => f.walls.filter((o) => { if (o === v || o === w) return false; const s = meets(o, v); return s != null && Math.abs(s - project(v, p)) <= JOIN; });
// The places where two pieces in line are met by another wall, as pairs of ids: mend joins those that have lost it.
function joints(f) {
  const out = [];
  f.walls.forEach((v, i) => f.walls.slice(i + 1).forEach((w) => { const p = between(v, w); if (p && stemsAt(f, v, w, p).length) out.push([v.id, w.id]); }));
  return out;
}
// Joins and splits after an edit: `was` is joints() from before it; walls in `keep` (locked) are left alone, and no wall is
// split inside a door or window. Returns the ids to select instead of those selected before: Map of id -> [ids].
function mend(f, was = [], keep = new Set()) {
  const now = new Map(), into = new Map(), mid = new Map(), get = (id) => { while (into.has(id)) id = into.get(id); return f.walls.find((w) => w.id === id); };
  for (const [i, j] of was) {
    const v = get(i), w = get(j), p = v && w && between(v, w);
    if (!p || keep.has(v.id) || keep.has(w.id) || v.t !== w.t || v.h !== w.h || !v.hidden !== !w.hidden || stemsAt(f, v, w, p).length) continue;
    const ops = f.openings.filter((o) => o.wall === v.id || o.wall === w.id).map((o) => [o, along(o.wall === v.id ? v : w, o.at)]), turned = wallDir(v).x * wallDir(w).x + wallDir(v).y * wallDir(w).y < 0;
    mid.set(w.id, along(w, wallLen(w) / 2)); into.set(w.id, v.id);
    v[dist(v.a, p) <= JOIN ? "a" : "b"] = { ...w[dist(w.a, p) <= JOIN ? "b" : "a"] };
    f.walls = f.walls.filter((x) => x !== w);
    for (const [o, q] of ops) { if (o.wall === w.id && turned) { o.side *= -1; o.hinge = o.hinge === "l" ? "r" : "l"; } o.wall = v.id; o.at = r1(project(v, q)); }
  }
  for (const w of [...f.walls]) {
    if (keep.has(w.id)) continue;
    const len = wallLen(w), ops = f.openings.filter((o) => o.wall === w.id), cuts = [];
    for (const o of f.walls) {
      const s = o === w ? null : meets(o, w), edge = Math.max(10, o.t / 2); if (s == null || s < edge || s > len - edge) continue; // at its end: a corner
      if (ops.some((x) => Math.abs(x.at - s) < x.w / 2) || cuts.some((c) => Math.abs(c - s) < 10)) continue;
      cuts.push(s);
    }
    if (!cuts.length) continue;
    const pts = [...cuts.sort((a, b) => a - b).map((s) => { const p = along(w, s); return { x: r1(p.x), y: r1(p.y) }; }), { ...w.b }], at = ops.map((o) => [o, along(w, o.at), o.at]);
    const pieces = [w, ...cuts.map((_, n) => ({ ...w, id: uid(), a: { ...pts[n] }, b: { ...pts[n + 1] } }))]; w.b = pts[0];
    f.walls.splice(f.walls.indexOf(w) + 1, 0, ...pieces.slice(1));
    if (![...into.values()].includes(w.id)) now.set(w.id, pieces.map((x) => x.id)); // one just put together was several before: its first piece stays it
    for (const [o, p, s] of at) { const x = pieces[cuts.filter((c) => c < s).length]; o.wall = x.id; o.at = r1(project(x, p)); }
  }
  for (const [id, p] of mid) { const near = f.walls.find((w) => Math.abs(across(w, p)) < 1 && project(w, p) >= 0 && project(w, p) <= wallLen(w)); if (near) now.set(id, [near.id]); }
  return now;
}
// The walls with an end at p that aren't pieces of a wall running through it; [] if none runs through, or if all do.
function stems(f, p) {
  const here = f.walls.filter((w) => dist(w.a, p) <= JOIN || dist(w.b, p) <= JOIN), through = here.filter((w) => here.some((o) => between(w, o)));
  return through.length ? here.filter((w) => !through.includes(w)) : [];
}
// The ends that go along when `ids` move by (dx, dy): the moved walls' own and ends joined to them. Pieces in line with a
// moved wall keep in line: they follow sideways, and stretch along; if nothing but one line is moved, all of it goes. Ends standing on a moved wall's side, or on
// the place between two of its pieces, follow sideways. A wall whose pieces aren't moved stays where it is when what meets it moves.
// Worked out once, at the start of a drag.
function followers(f, ids) {
  const moved = f.walls.filter((w) => ids.has(w.id)), line = [...moved], out = [], side = (m) => { const d = wallDir(m); return { x: -d.y, y: d.x }; };
  const grow = (l) => { for (let i = 0; i < l.length; i++) for (const w of f.walls) if (!l.includes(w) && between(l[i], w)) l.push(w); return l; }; grow(line);
  const first = grow(moved.slice(0, 1)), full = moved.every((w) => first.includes(w)) ? line : moved;
  const rest = f.walls.filter((w) => !line.includes(w)), ending = (list, p) => list.filter((m) => dist(m.a, p) <= JOIN || dist(m.b, p) <= JOIN);
  for (const w of moved) out.push([w, "a", null], [w, "b", null]);
  for (const w of line.slice(moved.length)) for (const e of ["a", "b"]) out.push([w, e, ending(full, w[e]).length ? null : side(w)]);
  for (const w of rest) for (const e of ["a", "b"]) {
    const p = w[e], free = ending(full, p).filter((m) => !line.some((o) => between(m, o) && dist(between(m, o), p) <= JOIN));
    const host = ending(line, p)[0] || line.find((m) => Math.abs(across(m, p)) <= JOIN && project(m, p) > 0 && project(m, p) < wallLen(m));
    if (!host || rest.some((o) => { const q = between(w, o); return q && dist(q, p) <= JOIN; })) continue;
    out.push([w, e, free.length ? null : side(host)]);
  }
  return out.map(([w, e, n]) => ({ w, e, n, from: { ...w[e] } }));
}
function moveItems(f, ids, start, dx, dy) {
  // `start` (moveStart): everything as it was when the drag began; put back first, so that nothing drifts on the way.
  for (const { w, e, from } of start.ends) w[e] = { ...from };
  for (const [o, at] of start.ops) o.at = at;
  setEnds(f, start.ends.map(({ w, e, n, from }) => {
    const k = n ? dx * n.x + dy * n.y : 0;
    return [w, e, n ? { x: from.x + n.x * k, y: from.y + n.y * k } : { x: from.x + dx, y: from.y + dy }];
  }));
  for (const [x, c] of start.items) {
    if (x.pts) x.pts = c.pts.map((p) => ({ x: r1(p.x + dx), y: r1(p.y + dy) }));
    else if ("x" in x) { x.x = r1(c.x + dx); x.y = r1(c.y + dy); }
  }
}
function moveStart(f, ids) {
  const items = [];
  for (const k of ["areas", "stairs", "rooms", "roofs", "refs"]) for (const x of f[k]) if (ids.has(x.id)) items.push([x, JSON.parse(JSON.stringify(x))]);
  return { ends: followers(f, ids), items, ops: f.openings.map((o) => [o, o.at]) };
}
const translate = (f, ids, dx, dy) => moveItems(f, ids, moveStart(f, ids), dx, dy);

// ---------------------------------------------------------------- lengths as text
// Plain numbers are metres, or feet in a project in feet; a unit after the number wins: 250mm, 30cm, 3.5m, 12'6", 8ft, 6in.
function parseLen(text, units = "m") {
  const s = String(text).trim().toLowerCase().replace(/,/g, ".").replace(/[′’]/g, "'").replace(/[″”]|''/g, '"');
  let m;
  if ((m = /^(-?)(\d*\.?\d+)\s*(?:'|ft)\s*(?:(\d*\.?\d+)\s*(?:"|in)?)?$/.exec(s))) return (m[1] ? -1 : 1) * (parseFloat(m[2]) * 304.8 + (m[3] ? parseFloat(m[3]) * 25.4 : 0));
  if (!(m = /^(-?\d*\.?\d+)\s*(mm|cm|m|"|in)?$/.exec(s))) return null;
  const k = { mm: 1, cm: 10, m: 1000, '"': 25.4, in: 25.4 }[m[2]] || (units === "ft" ? 304.8 : 1000);
  return parseFloat(m[1]) * k;
}
function fmtLen(mm, units = "m") {
  if (units !== "ft") return (Math.round(mm) / 1000).toFixed(3).replace(/(\.\d\d)0$/, "$1") + " m";
  const sign = mm < 0 ? "-" : "", q = Math.round(Math.abs(mm) / 25.4 * 4) / 4, ft = Math.floor(q / 12), inch = q - ft * 12;
  return `${sign}${ft}' ${+inch.toFixed(2)}"`;
}
const fmtArea = (mm2, units = "m") => (units === "ft" ? (mm2 / 92903.04).toFixed(0) + " ft²" : (mm2 / 1e6).toFixed(1) + " m²");

// ---------------------------------------------------------------- problems
// Whether the middle of staircase o is on staircase s.
function within(s, o) { const r = ((s.rot || 0) * Math.PI) / 180, x = o.x - s.x, y = o.y - s.y; return Math.abs(x * Math.cos(r) + y * Math.sin(r)) < s.w / 2 && Math.abs(y * Math.cos(r) - x * Math.sin(r)) < s.run / 2; }
function validate(P, missing = new Set()) {
  const out = [], add = (level, floor, id, msg) => out.push({ level, floor, id, msg: `${P.floors[floor].name}: ${msg}` });
  P.floors.forEach((f, i) => {
    for (const o of f.openings) {
      const w = f.walls.find((x) => x.id === o.wall), name = OPENING_KINDS[o.kind].toLowerCase();
      if (o.w > wallLen(w) + 0.5) add("error", i, o.id, `a ${name} is wider than its wall.`);
      else if (!openingFits(f, o)) add("error", i, o.id, `a ${name} overlaps another opening.`);
      if (o.sill + o.h > wallHeight(P, i, w) + 0.5) add("warn", i, o.id, `a ${name} reaches over the top of its wall (cut off there).`);
    }
    for (const w of f.walls) if (w.h != null && P.floors[i + 1] && w.h > clearHeight(P, i) + 0.5) add("warn", i, w.id, "a wall is higher than its floor (cut off under the slab over it).");
    for (const s of f.stairs) {
      if (!P.floors[i + 1]) add("warn", i, s.id, "a staircase goes up to nothing; add a floor over it.");
      else for (let j = i, n = stairReach(P, i, s); j < n; j++) if (stairSteps(P.floors[j].height, s).going < 200) { add("warn", i, s.id, `a staircase is steep${j > i ? ` on ${P.floors[j].name}` : ""} (treads under 200 mm); make it longer.`); break; }
      for (let j = i + 1; j < stairReach(P, i, s); j++) for (const o of P.floors[j].stairs) if (within(s, o) || within(o, s)) add("warn", j, o.id, `a staircase stands where the one from ${f.name} already goes up; delete one of them.`);
    }
    for (const r of f.refs) if (r.kind === "mesh" && missing.has(r.path)) add("error", i, r.id, `can't read the mesh ${r.path.split(/[\\/]/).pop() || "(no file)"}.`);
    if (!f.roof && !f.walls.length) add("info", i, null, "nothing drawn yet.");
  });
  const order = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
// Steps of a staircase climbing `rise` mm; the last one is level with the floor over it. A switchback has an odd number, a
// landing between two flights of as many steps, so that both end at its front edge.
function stairSteps(rise, s) {
  if (s.kind !== "u") { const n = Math.max(2, Math.round(rise / 175)); return { n, rise: rise / n, going: s.run / n, first: n, second: 0 }; }
  const landing = Math.min(s.w / 2, s.run * 0.6), each = Math.max(1, Math.round((rise / 175 - 1) / 2)), n = 2 * each + 1;
  return { n, rise: rise / n, going: (s.run - landing) / each, first: each, second: each, landing };
}

const Model = { FORMAT, VERSION, LISTS, OPENING_KINDS, ROOFS, ROOF_LIMITS, ROOF_SHAPES, roofMeasures, roofAs, STAIR_KINDS, JOIN, uid, num, r1, dist, newFloor, newProject, serialize, parse,
  groundIndex, topIndex, elevations, floorType, clearHeight, wallHeight, addFloor, duplicateFloor, deleteFloor, moveFloor, copyItems, find, removeItems,
  wallLen, wallDir, along, project, across, addWall, clampOpening, openingFits, setEnds, joints, mend, stems, moveStart, moveItems, translate, parseLen, fmtLen, fmtArea, validate, stairSteps, stairReach };
if (typeof module !== "undefined" && module.exports) module.exports = Model; else window.Model = Model;
})();
