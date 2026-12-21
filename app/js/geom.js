// Geometry worked out from the plan: wall outlines (mitred corners), rooms, slabs, and the solids of the 3D view.
// Nothing here is stored. No DOM, and no three.js: triangulation is passed in, so the Node tests load it too.
//
// Rooms, floors and roofs follow OpenCalque's method (MIT, (c) 2026 OpenCalque contributors; packages/core/src/rooms.ts,
// roofs.ts and ext-architecture/src/roof.ts): a room is what the walls, grown by half the gap taken as touching and
// united, leave enclosed, shrunk back by as much.
(function () {
"use strict";
const node = typeof module !== "undefined" && module.exports;
const M = node ? require("./model.js") : window.Model;
const C = node ? require("../vendor/clipper/clipper.js") : window.ClipperLib;
const GAP = 50, SCALE = 100, MITER = 2.5; // mm taken as touching; Clipper's units per mm; longest corner in half-thicknesses
const { ptSubject, ptClip } = C.PolyType, { ctUnion, ctDifference } = C.ClipType, NZ = C.PolyFillType.pftNonZero;

// ---------------------------------------------------------------- polygons (Clipper)
const toPath = (pts) => pts.map((p) => ({ X: Math.round(p.x * SCALE), Y: Math.round(p.y * SCALE) }));
const fromPath = (path) => path.map((p) => ({ x: p.X / SCALE, y: p.Y / SCALE }));
const oriented = (path) => (C.Clipper.Orientation(path) ? path : path.slice().reverse());
const paths = (list) => list.map(toPath).filter((p) => p.length > 2).map(oriented);
function area(pts) { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a.x * b.y - b.x * a.y; } return s / 2; }
const pieceArea = (p) => Math.abs(area(p.outline)) - p.holes.reduce((s, h) => s + Math.abs(area(h)), 0);
const totalArea = (ps) => ps.reduce((s, p) => s + pieceArea(p), 0);
// Piece: { outline, holes }, its outline running one way (area > 0) and its holes the other.
function run(type, subject, clip) {
  if (!subject.length) return [];
  const c = new C.Clipper();
  c.AddPaths(subject, ptSubject, true);
  if (clip && clip.length) c.AddPaths(clip, ptClip, true);
  const tree = new C.PolyTree();
  c.Execute(type, tree, NZ, NZ);
  const out = [], way = (pts, pos) => (area(pts) > 0 === pos ? pts : pts.reverse());
  const visit = (n) => { for (const ch of n.Childs()) {
    if (!ch.IsHole()) out.push({ outline: way(fromPath(ch.Contour()), true), holes: ch.Childs().map((h) => way(fromPath(h.Contour()), false)) });
    visit(ch);
  } };
  visit(tree);
  return out.filter((p) => p.outline.length > 2 && pieceArea(p) > 100); // slivers from rounding
}
const union = (polys) => run(ctUnion, paths(polys));
// Pieces keep their holes: their paths already run opposite ways, which non-zero filling reads as holes.
const rings = (pieces) => pieces.flatMap((p) => [oriented(toPath(p.outline)), ...p.holes.map((h) => oriented(toPath(h)).slice().reverse())]);
const minus = (pieces, cut) => (cut.length ? run(ctDifference, rings(pieces), cut) : pieces);
function grown(ps, by) {
  const o = new C.ClipperOffset(4, 0.25), out = [];
  o.AddPaths(ps, C.JoinType.jtMiter, C.EndType.etClosedPolygon);
  o.Execute(out, by * SCALE);
  return out;
}
function inPoly(p, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; }
  return c;
}
const rotate = (p, deg) => { const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }; };
const place = (o, pts) => pts.map((p) => { const q = rotate(p, o.rot || 0); return { x: q.x + o.x, y: q.y + o.y }; });
const rect = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

// ---------------------------------------------------------------- walls
// Each wall's outline, its ends brought together with the walls they meet: faces next to each other round a joint are
// extended to where they cross. A corner too sharp for that is cut off, and `fill` holds the wedge that closes it.
function wallOutlines(walls) {
  const ends = [];
  for (const w of walls) {
    const len = M.wallLen(w); if (len < 1) continue;
    const d = M.wallDir(w);
    ends.push({ w, e: "a", p: w.a, d, len, h: w.t / 2 }, { w, e: "b", p: w.b, d: { x: -d.x, y: -d.y }, len, h: w.t / 2 });
  }
  const fill = [];
  for (const r of ends) {
    r.ang = Math.atan2(r.d.y, r.d.x); r.n = { x: -r.d.y, y: r.d.x };
    r.plus = 0; r.minus = 0; // how far along the wall each face starts (negative: past the joint)
  }
  const at = (r, side, s) => ({ x: r.p.x + r.n.x * r.h * side + r.d.x * s, y: r.p.y + r.n.y * r.h * side + r.d.y * s });
  const done = new Set();
  for (const r of ends) {
    if (done.has(r)) continue;
    const joint = ends.filter((o) => !done.has(o) && M.dist(o.p, r.p) <= M.JOIN);
    joint.forEach((o) => done.add(o));
    if (joint.length === 1) {
      // Standing on another wall's side: its faces stop at that wall's middle line, so that none sticks out behind.
      const host = walls.find((o) => o !== r.w && Math.abs(M.across(o, r.p)) <= o.t / 2 && M.project(o, r.p) > 0 && M.project(o, r.p) < M.wallLen(o));
      if (host) for (const side of [1, -1]) {
        const hd = M.wallDir(host), q = at(r, side, 0), k = r.d.x * -hd.y + r.d.y * hd.x;
        if (Math.abs(k) > 0.17) r[side > 0 ? "plus" : "minus"] = Math.max(-host.t * 3, Math.min(r.len / 2, -M.across(host, q) / k));
      }
      continue;
    }
    joint.sort((a, b) => a.ang - b.ang);
    joint.forEach((a, i) => {
      const b = joint[(i + 1) % joint.length], cross = a.d.x * b.d.y - a.d.y * b.d.x;
      if (Math.abs(cross) < 0.01) return; // in line, or folded back on each other: square ends
      // a's face towards b meets b's face towards a.
      const p = at(a, 1, 0), q = at(b, -1, 0), dx = q.x - p.x, dy = q.y - p.y;
      const s = (dx * b.d.y - dy * b.d.x) / cross, u = (dx * a.d.y - dy * a.d.x) / cross;
      if (s >= 0 && u >= 0 ? s <= a.len && u <= b.len : Math.max(-s, -u) <= MITER * Math.max(a.h, b.h)) { a.plus = s; b.minus = u; }
      else if (s < 0 || u < 0) fill.push({ pts: [a.p, p, q], walls: [a.w, b.w] });
    });
  }
  const byWall = new Map();
  for (let i = 0; i < ends.length; i += 2) {
    const a = ends[i], b = ends[i + 1];
    // b looks the other way, so its plus side is a's minus side.
    byWall.set(a.w.id, [a.p, at(a, 1, a.plus), at(b, -1, b.minus), b.p, at(b, 1, b.plus), at(a, -1, a.minus)]);
  }
  return { byWall, fill };
}
// The stretch of a wall an opening takes, a little deeper than the wall so that its faces are cut clean.
function openingRect(w, o, deeper = 5) {
  const d = M.wallDir(w), n = { x: -d.y, y: d.x }, c = M.along(w, o.at), h = w.t / 2 + deeper, k = o.w / 2;
  return [[-k, -h], [k, -h], [k, h], [-k, h]].map(([s, t]) => ({ x: c.x + d.x * s + n.x * t, y: c.y + d.y * s + n.y * t }));
}

// What the 2D plan and the other floors need of a floor: worked out again only when its walls or openings change.
const cache = new WeakMap();
function plan(f) {
  const key = JSON.stringify([f.walls, f.openings]), c = cache.get(f);
  if (c && c.key === key) return c;
  const { byWall, fill } = wallOutlines(f.walls), polys = [...byWall.values(), ...fill.map((x) => x.pts)];
  const r = { key, byWall, fill, solid: [], regions: [], footprint: [] };
  if (polys.length) {
    const cut = [], whole = [];
    for (const w of f.walls) {
      const o = byWall.get(w.id), ops = f.openings.filter((x) => x.wall === w.id);
      if (!o) continue;
      if (ops.length) cut.push(...minus(union([o]), paths(ops.map((x) => openingRect(w, x))))); else whole.push(o);
    }
    r.solid = run(ctUnion, [...rings(cut), ...paths(whole), ...paths(fill.map((x) => x.pts))]);
    const fat = grown(paths(polys), GAP / 2), c2 = new C.Clipper(), tree = new C.PolyTree();
    c2.AddPaths(fat, ptSubject, true); c2.Execute(ctUnion, tree, NZ, NZ);
    const visit = (n) => { for (const ch of n.Childs()) {
      if (ch.IsHole()) {
        const floor = grown([ch.Contour(), ...ch.Childs().map((x) => x.Contour())], GAP / 2).map(fromPath);
        if (floor.length) {
          floor.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
          const piece = { outline: floor[0], holes: floor.slice(1) }; piece.area = pieceArea(piece);
          if (piece.area > 1e4) r.regions.push(piece);
        }
      }
      visit(ch);
    } };
    visit(tree);
    const outer = tree.Childs().filter((ch) => !ch.IsHole()).map((ch) => ch.Contour());
    r.footprint = grown(outer, -GAP / 2).map(fromPath);
  }
  cache.set(f, r);
  return r;
}
const roomAt = (f, p) => plan(f).regions.find((r) => inPoly(p, r.outline) && !r.holes.some((h) => inPoly(p, h))) || null;
// Where to write a room's name: the middle of its widest stretch, so that it stays inside an L.
function labelPoint(r) {
  const ys = r.outline.map((p) => p.y), y0 = Math.min(...ys), y1 = Math.max(...ys), all = [r.outline, ...r.holes];
  let best = null;
  for (let k = 1; k < 8; k++) {
    const y = y0 + ((y1 - y0) * k) / 8 + 0.01, xs = [];
    for (const ring of all) ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)); });
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) { const w = xs[i + 1] - xs[i] - Math.abs(k - 4) * 1; if (!best || w > best.w) best = { w, x: (xs[i] + xs[i + 1]) / 2, y }; }
  }
  return best || r.outline[0];
}

// What is in what, for the layer list: { rooms, items }, a room being { reg, label, key, rooms, items } and an item
// { list, item, shared }. It follows from the drawing: walls belong to the rooms they border, doors and windows to those
// on their two sides, the rest to the room it stands in. So one item can be in two rooms (shared); but of a room and
// one inside it, only the inner one gets it. Items in no room are in the floor's own list.
const wallRooms = new WeakMap(); // by plan: walking along the walls is the slow part
function tree(f) {
  const pl = plan(f), nodes = new Map(pl.regions.map((reg) => [reg, { reg, label: null, key: "", rooms: [], items: [], up: null }])), out = { rooms: [], items: [] };
  // roomAt, for many points: without looking the plan up each time, and by the rooms' boxes first.
  const boxes = pl.regions.map((r) => { const x = r.outline.map((p) => p.x), y = r.outline.map((p) => p.y); return [r, Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]; });
  const at = (p) => { const b = boxes.find(([r, x0, x1, y0, y1]) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && inPoly(p, r.outline) && !r.holes.some((h) => inPoly(p, h))); return b ? b[0] : null; };
  // A room inside another one lies in one of its holes; of several around it, the smallest is the nearest.
  for (const n of nodes.values()) {
    const p = n.reg.outline[0], around = pl.regions.filter((r) => r !== n.reg && r.holes.some((h) => inPoly(p, h))).sort((a, b) => Math.abs(area(a.outline)) - Math.abs(area(b.outline)));
    n.up = nodes.get(around[0]) || null; (n.up || out).rooms.push(n);
  }
  const sides = (w, s) => { const d = M.wallDir(w), p = M.along(w, s), k = w.t / 2 + 20; return [at({ x: p.x - d.y * k, y: p.y + d.x * k }), at({ x: p.x + d.y * k, y: p.y - d.x * k })]; };
  if (!wallRooms.has(pl)) wallRooms.set(pl, new Map(f.walls.map((w) => {
    const l = M.wallLen(w), n = Math.min(60, Math.max(3, Math.ceil(l / 400))), s = new Set(); for (let i = 0; i < n; i++) for (const r of sides(w, (l * (i + 0.5)) / n)) if (r) s.add(r); return [w.id, s];
  })));
  const add = (list, item, regs) => {
    const all = new Set([...regs].filter(Boolean).map((r) => nodes.get(r))); for (const n of [...all]) for (let u = n.up; u; u = u.up) all.delete(u);
    for (const n of all) n.items.push({ list, item, shared: all.size > 1 }); if (!all.size) out.items.push({ list, item, shared: false });
  };
  const inside = (pts) => { const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 }); return [[c, ...pts].map((p) => at(p)).find(Boolean)]; };
  for (const r of [...f.rooms].sort((a, b) => !a.name - !b.name)) { const n = nodes.get(at(r)); if (n && !n.label) n.label = r; else add("rooms", r, [at(r)]); }
  for (const o of f.openings) { const w = f.walls.find((x) => x.id === o.wall), s = sides(w, o.at); add("openings", o, s.some(Boolean) ? s : wallRooms.get(pl).get(w.id)); }
  for (const s of f.stairs) add("stairs", s, inside(stairOutline(s)));
  for (const r of f.refs) add("refs", r, [at(r)]);
  for (const a of f.areas) add("areas", a, inside(a.pts));
  for (const r of f.roofs) add("roofs", r, []);
  for (const w of f.walls) add("walls", w, wallRooms.get(pl).get(w.id));
  for (const n of nodes.values()) n.key = n.label ? n.label.id : "r:" + n.items.filter((x) => x.list === "walls").map((x) => x.item.id).sort().join();
  return out;
}

// What is hidden or locked on a floor, by itself or by its room: { hidden, locked (ids), rooms (hidden regions), view }.
// An item shared by two rooms is hidden when both are, and locked when either is; a door goes with its wall. `view` is
// the floor without what is hidden. Hiding never changes which rooms there are.
const states = new WeakMap();
function state(f) {
  if (!M.LISTS.some((l) => f[l].some((x) => x.hidden || x.locked))) return { hidden: new Set(), locked: new Set(), rooms: new Set(), view: f };
  const key = JSON.stringify(M.LISTS.map((l) => f[l])), c = states.get(f); if (c && c.key === key) return c;
  const s = { key, hidden: new Set(), locked: new Set(), rooms: new Set(), view: null }, inRooms = new Map();
  (function go(list, up) {
    for (const n of list) {
      const now = { hidden: up.hidden || !!(n.label && n.label.hidden), locked: up.locked || !!(n.label && n.label.locked) }; if (now.hidden) s.rooms.add(n.reg);
      for (const x of [...n.items.map((y) => y.item), ...(n.label ? [n.label] : [])]) { if (!inRooms.has(x.id)) inRooms.set(x.id, []); inRooms.get(x.id).push(now); }
      go(n.rooms, now);
    }
  })(tree(f).rooms, { hidden: false, locked: false });
  for (const l of ["walls", ...M.LISTS.filter((k) => k !== "walls")]) for (const x of f[l]) {
    const r = inRooms.get(x.id) || [], on = l === "openings" ? x.wall : null;
    if (x.hidden || (r.length && r.every((n) => n.hidden)) || s.hidden.has(on)) s.hidden.add(x.id);
    if (x.locked || r.some((n) => n.locked) || s.locked.has(on)) s.locked.add(x.id);
  }
  s.view = { ...f }; for (const l of M.LISTS) s.view[l] = f[l].filter((x) => !s.hidden.has(x.id));
  states.set(f, s); return s;
}
const shown = (f) => state(f).view;

// ---------------------------------------------------------------- slabs, stairs, roofs
const stairOutline = (s) => place(s, rect(-s.w / 2, -s.run / 2, s.w / 2, s.run / 2));
// The flights that climb floor i: its own stairs, and those from floors under it that go on through it. `open`: over
// another flight, which comes up under it, so it has an underside instead of standing on the floor.
function flights(P, i) {
  const on = (j) => P.floors.slice(0, j + 1).flatMap((f, k) => shown(f).stairs.filter((s) => k === j || M.stairReach(P, k, s) > j).map((st) => ({ st, from: k })));
  const under = i > 0 ? on(i - 1).map((x) => stairOutline(x.st)) : [];
  return on(i).map((x) => { const o = stairOutline(x.st); return { ...x, open: under.length > 0 && totalArea(minus(union([o]), paths(under))) < Math.abs(area(o)) - 1e4 }; });
}
// The slab floor i stands on: under its own walls and rooms, over the whole floor below it (its ceiling, or a terrace
// where this floor is smaller), and the areas drawn; less the holes drawn and the stairwells of the flights coming up.
function slab(P, i) {
  const f = P.floors[i], below = P.floors[i - 1];
  if (!(f.slab > 0)) return [];
  const add = [...plan(f).footprint, ...(below ? plan(below).footprint : []), ...shown(f).areas.filter((a) => !a.hole).map((a) => a.pts)];
  const cut = [...shown(f).areas.filter((a) => a.hole).map((a) => a.pts), ...(below ? flights(P, i - 1).map((x) => stairOutline(x.st)) : [])];
  return minus(union(add), paths(cut));
}
// Treads as [outline, top], climbing from +Y to -Y before the staircase is turned.
function stairTreads(rise, s) {
  const k = M.stairSteps(rise, s), y0 = s.run / 2, hw = s.w / 2, out = [];
  if (s.kind !== "u") { for (let i = 0; i < k.first; i++) out.push([rect(-hw, y0 - (i + 1) * k.going, hw, y0 - i * k.going), (i + 1) * k.rise]); }
  else {
    const top = -s.run / 2 + k.landing, gap = Math.min(100, s.w * 0.05) / 2;
    for (let i = 0; i < k.first; i++) out.push([rect(gap, top + (k.first - i - 1) * k.going, hw, top + (k.first - i) * k.going), (i + 1) * k.rise]);
    out.push([rect(-hw, -s.run / 2, hw, top), (k.first + 1) * k.rise]);
    for (let i = 0; i < k.second; i++) out.push([rect(-hw, top + i * k.going, -gap, top + (i + 1) * k.going), (k.first + 2 + i) * k.rise]);
  }
  return out.map(([pts, z]) => [place(s, pts), z]);
}
// A roof over the walls of a floor: the smallest box round them turned the way one of them runs, ridge along its longer side.
function fitRoof(f) {
  const pts = plan(f).footprint.flat();
  if (!pts.length) return null;
  let best = null;
  for (const a of new Set([0, ...f.walls.map((w) => Math.round((((Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI % 90) + 90) % 90 * 100) / 100)])) {
    const q = pts.map((p) => rotate(p, -a)), xs = q.map((p) => p.x), ys = q.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), A = (x1 - x0) * (y1 - y0);
    if (!best || A < best.A * 0.9999) best = { A, a, w: x1 - x0, d: y1 - y0, c: rotate({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, a) };
  }
  const turn = best.d > best.w;
  return { x: M.r1(best.c.x), y: M.r1(best.c.y), rot: best.a + (turn ? 90 : 0), w: M.r1(turn ? best.d : best.w), d: M.r1(turn ? best.w : best.d) };
}

// Roofs like `spec` over the walls of a floor. A building that isn't one box gets a roof for each wing where its shape
// allows it: they run into each other. A gabled wing stops at the ridge it meets; hipped ones go through to the far wall.
const WINGS = { gable: "stop", portal: "stop", gambrel: "stop", hip: "through", mansard: "through", dutch: "through", halfhip: "through" };
function fitRoofs(f, spec) {
  const whole = fitRoof(f); if (!whole) return null;
  const mode = WINGS[spec.shape], { tuck: _t, ...plain } = spec, one = [{ ...plain, ...whole }]; if (!mode) return one;
  const turn = whole.rot, foot = plan(f).footprint.map((r) => r.map((p) => rotate(p, -turn))), near = (l) => l.sort((a, b) => a - b).filter((v, i, a) => !i || v - a[i - 1] > 100);
  const xs = near(foot.flat().map((p) => p.x)), ys = near(foot.flat().map((p) => p.y)), nx = xs.length - 1, ny = ys.length - 1; if (nx > 12 || ny > 12 || nx * ny < 2) return one;
  const size = (i, j) => (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]), inside = xs.slice(1).map((_, i) => ys.slice(1).map((__, j) => foot.some((r) => inPoly({ x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 }, r))));
  let cells = 0, total = 0; for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { total += size(i, j); if (inside[i][j]) cells += size(i, j); }
  const real = foot.reduce((n, r) => n + Math.abs(area(r)), 0); if (Math.abs(cells - real) > real * 0.03 || cells > total * 0.98) return one; // slanted, or a plain box
  const all = [], left = inside.map((c) => [...c]), got = [];
  for (let i0 = 0; i0 < nx; i0++) for (let j0 = 0; j0 < ny; j0++) for (let i1 = i0; i1 < nx; i1++) for (let j1 = j0; j1 < ny; j1++) { let ok = true; for (let i = i0; ok && i <= i1; i++) for (let j = j0; ok && j <= j1; j++) ok = inside[i][j]; if (ok) all.push({ i0, i1, j0, j1 }); }
  const covers = (b, fresh) => { let n = 0; for (let i = b.i0; i <= b.i1; i++) for (let j = b.j0; j <= b.j1; j++) if (!fresh || left[i][j]) n += size(i, j); return n; };
  while (got.length < 7) {
    let best = null; for (const b of all) { const v = covers(b, true), a = covers(b); if (v > real * 0.01 && (!best || v > best.v + 1 || (Math.abs(v - best.v) <= 1 && a > best.a))) best = { b, v, a }; }
    if (!best) break; const { b } = best; for (let i = b.i0; i <= b.i1; i++) for (let j = b.j0; j <= b.j1; j++) left[i][j] = false;
    got.push({ x: [xs[b.i0], xs[b.i1 + 1]], y: [ys[b.j0], ys[b.j1 + 1]] });
  }
  if (got.length > 6) return one;
  const long = (b) => b.x[1] - b.x[0] - (b.y[1] - b.y[0]), span = (b, k) => b[k][1] - b[k][0], meet = (a, b) => ["x", "y"].every((k) => Math.min(a[k][1], b[k][1]) - Math.max(a[k][0], b[k][0]) > 1);
  got.sort((a, b) => Math.min(span(b, "x"), span(b, "y")) - Math.min(span(a, "x"), span(a, "y")));
  got.forEach((b, n) => {
    // Its ridge runs along it; a nearly square one, or one right across a larger wing, turns to the other.
    b.k = long(b) >= 0 ? "x" : "y"; const o = got.find((c, m) => (n ? m < n : m > 0) && meet(b, c)); if (!o) return;
    if (!n) { if (Math.abs(long(b)) < 0.15 * Math.max(span(b, "x"), span(b, "y"))) b.k = long(o) >= 0 ? "y" : "x"; return; }
    const k = o.k === "x" ? "y" : "x"; if (b[k][0] <= o[k][0] + 1 && b[k][1] > o[k][1] + 1 || b[k][1] >= o[k][1] - 1 && b[k][0] < o[k][0] - 1) b.k = k;
  });
  if (mode === "stop") got.forEach((b, n) => got.slice(0, n).forEach((o) => {
    if (o.k === b.k || b.tuck || !meet(b, o)) return; const c = (o[b.k][0] + o[b.k][1]) / 2, l = b[b.k], from = spec.overhang; // its eave ends on the other's ridge
    if (l[0] >= o[b.k][0] - 1 && l[1] > c + from + 500) { l[0] = c + from; b.tuck = l[0] - o[b.k][1]; } else if (l[1] <= o[b.k][1] + 1 && l[0] < c - from - 500) { l[1] = c - from; b.tuck = l[1] - o[b.k][0]; }
  }));
  return got.map((b) => { const c = rotate({ x: (b.x[0] + b.x[1]) / 2, y: (b.y[0] + b.y[1]) / 2 }, turn), other = b.k === "x" ? "y" : "x"; const { tuck: _, ...like } = spec; return { ...like, ...(b.tuck ? { tuck: M.r1(b.tuck) } : {}), x: M.r1(c.x), y: M.r1(c.y), rot: (turn + (b.k === "y" ? 90 : 0)) % 360, w: M.r1(span(b, b.k)), d: M.r1(span(b, other)) }; });
}

// ---------------------------------------------------------------- roofs
// A roof is worked out in its own coordinates, centred on its place: x along its ridge, y across, z up from the top of
// the walls under it, whose outer faces are at ±w/2 and ±d/2. It is a list of patches, flat pieces of its top side that
// are convex and don't overlap, each `tv` thick straight down. A patch's underside starts from the wall's outer edge, so
// eaves hang below it. `steps` are upright faces between a lower patch and a higher one, closed by glass or a wall.
const DEG = Math.PI / 180, GABLE = 200; // thickness of the walls that close a roof's ends
function roofParts(r) {
  const hw = r.w / 2, hd = r.d / 2, o = r.overhang || 0, k = Math.tan(r.pitch * DEG), tv = r.t / Math.cos((r.pitch || 0) * DEG), cut = (r.cut || 50) / 100;
  const out = { x: hw + o, y: hd + o, patches: [], steps: [], glazed: false, boxes: [], arched: false }, eave = tv - k * o;
  const add = (t, ...pts) => {
    const p = pts.filter((a, i) => { const b = pts[(i + 1) % pts.length]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5; });
    if (p.length > 2 && Math.abs(area(p.map(([x, y]) => ({ x, y })))) > 100) out.patches.push({ tv: t, pts: area(p.map(([x, y]) => ({ x, y }))) > 0 ? p : p.reverse() });
  };
  const X = out.x, Y = out.y, strip = (t, a, za, b, zb) => add(t, [-X, a, za], [X, a, za], [X, b, zb], [-X, b, zb]), across = (t, a, za, b, zb) => add(t, [a, -Y, za], [a, Y, za], [b, Y, zb], [b, -Y, zb]);
  // Four slopes up from a rectangle: to a ridge, or to a point.
  const hip = (t, x, y, z, s) => {
    const m = Math.min(x, y), top = z + s * m, p = x >= y ? [m - x, 0, top] : [0, m - y, top], q = x >= y ? [x - m, 0, top] : [0, y - m, top], c = [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
    if (x >= y) { add(t, c[0], c[1], q, p); add(t, c[1], c[2], q); add(t, c[2], c[3], p, q); add(t, c[3], c[0], p); } else { add(t, c[0], c[1], p); add(t, c[1], c[2], q, p); add(t, c[2], c[3], q); add(t, c[3], c[0], p, q); }
  };
  const S = {
    gable() { strip(tv, -Y, eave, 0, tv + k * hd); strip(tv, 0, tv + k * hd, Y, eave); },
    hip() { hip(tv, X, Y, eave, k); },
    pyramid() {
      const m = Math.min(hw, hd), z = tv + k * m; out.x = hw + (o * hw) / m; out.y = hd + (o * hd) / m; const x = out.x, y = out.y, c = [[-x, -y, eave], [x, -y, eave], [x, y, eave], [-x, y, eave]];
      c.forEach((p, i) => add(tv, p, c[(i + 1) % 4], [0, 0, z]));
    },
    cross() {
      // A gable across the middle, as wide as `cut` says, its ridge no higher than the long one.
      const b = Math.min(cut * r.w, r.d) / 2, yc = hd - b, zc = tv + k * b, top = tv + k * hd;
      for (const s of [1, -1]) for (const e of [1, -1]) { add(tv, [e * X, s * Y, eave], [e * (b + o), s * Y, eave], [0, s * yc, zc], [0, 0, top], [e * X, 0, top]); add(tv, [0, s * yc, zc], [e * (b + o), s * Y, eave], [0, s * Y, zc]); }
    },
    saltbox() { const y = -hd + r.d * cut, h = k * (y + hd), back = h / (hd - y); strip(tv, -Y, eave, y, tv + h); strip(tv, y, tv + h, Y, tv - back * o); },
    gambrel() {
      const c = Math.min(r.step / k, hd * 0.85), z = tv + k * c, k2 = Math.tan(r.pitch2 * DEG), t2 = r.t / Math.cos(r.pitch2 * DEG), y = hd - c, top = z + k2 * y;
      strip(tv, -Y, eave, -y, z); strip(t2, -y, z, 0, top); strip(t2, 0, top, y, z); strip(tv, y, z, Y, eave);
    },
    mansard() {
      const c = Math.min(r.step / k, Math.min(hw, hd) * 0.85), z = tv + k * c, x = hw - c, y = hd - c, k2 = Math.tan(r.pitch2 * DEG), a = [[-X, -Y], [X, -Y], [X, Y], [-X, Y]], b = [[-x, -y], [x, -y], [x, y], [-x, y]];
      a.forEach((p, i) => { const j = (i + 1) % 4; add(tv, [...p, eave], [...a[j], eave], [...b[j], z], [...b[i], z]); }); hip(r.t / Math.cos(r.pitch2 * DEG), x, y, z, k2);
    },
    halfhip() {
      const y = Math.min(cut * hd, X * 0.95), x = X - y, z = tv + k * (hd - y), top = tv + k * hd;
      for (const s of [1, -1]) { add(tv, [-X, s * Y, eave], [X, s * Y, eave], [X, s * y, z], [x, 0, top], [-x, 0, top], [-X, s * y, z]); add(tv, [s * X, -y, z], [s * X, y, z], [s * x, 0, top]); }
    },
    dutch() {
      const y = Math.min(hd * 0.95, Math.max(cut * hd, hd - hw + 2 * GABLE)), x = hw - hd + y, z = tv + k * (hd - y), top = tv + k * hd;
      for (const s of [1, -1]) {
        add(tv, [-X, s * Y, eave], [X, s * Y, eave], [x, s * y, z], [-x, s * y, z]); add(tv, [-x, s * y, z], [x, s * y, z], [x, 0, top], [-x, 0, top]); add(tv, [s * X, -Y, eave], [s * X, Y, eave], [s * x, y, z], [s * x, -y, z]);
        out.steps.push({ axis: "x", at: s * x, dir: -s, s0: -y, s1: y, z0: z - tv });
      }
    },
    shed() { strip(tv, -Y, tv + k * (2 * hd + o), Y, eave); },
    butterfly() { strip(tv, -Y, tv + k * Y, 0, tv); strip(tv, 0, tv, Y, tv + k * Y); },
    clerestory() {
      const y = -hd + r.d * cut, z = tv + k * (hd - y), up = Math.max(z + r.step + tv, tv + k * (y + hd)); strip(tv, -Y, up - k * (y + Y), y, up); strip(tv, y, z, Y, eave);
      out.steps.push({ axis: "y", at: y, dir: -1, s0: -hw + GABLE, s1: hw - GABLE, z0: z - tv, sill: z + 100, glass: true });
    },
    flat() { strip(r.t, -Y, r.t, Y, r.t); },
    monitor() {
      const y = hd * cut, z = tv + k * (hd - y), up = z + r.step + tv; strip(tv, -Y, eave, -y, z); strip(tv, -y, up, 0, up + k * y); strip(tv, 0, up + k * y, y, up); strip(tv, y, z, Y, eave);
      for (const s of [1, -1]) out.steps.push({ axis: "y", at: s * y, dir: -s, s0: -hw + GABLE, s1: hw - GABLE, z0: z - tv, sill: z + 100, glass: true });
    },
    sawtooth() {
      const n = r.bays, l = r.w / n; out.glazed = true; // the last tooth's face, on the wall under it
      for (let i = 0; i < n; i++) {
        const a = -hw + i * l, b = a + l; across(tv, i ? a : -X, i ? tv : eave, i < n - 1 ? b : X, tv + k * (i < n - 1 ? l : l + o));
        if (i < n - 1) out.steps.push({ axis: "x", at: b, dir: -1, s0: -hd + GABLE, s1: hd - GABLE, z0: 0, sill: tv + 100, glass: true });
      }
    },
    multispan() { const n = r.bays, l = r.d / n; for (let i = 0; i < n; i++) { const a = -hd + i * l, b = a + l, m = (a + b) / 2, top = tv + (k * l) / 2; strip(tv, i ? a : -Y, i ? tv : eave, m, top); strip(tv, m, top, i < n - 1 ? b : Y, i < n - 1 ? tv : eave); } },
    barrel() {
      // An arc that leaves the walls at the angle of its pitch.
      const R = hd / Math.sin(r.pitch * DEG), n = 20, z = (y) => r.t + Math.sqrt(R * R - y * y) - R * Math.cos(r.pitch * DEG), ys = Array.from({ length: n + 1 }, (_, i) => -R * Math.sin(r.pitch * DEG * (1 - (2 * i) / n))); out.arched = true;
      ys.forEach((y, i) => i && strip(r.t, ys[i - 1], z(ys[i - 1]), y, z(y))); if (o > 0) { strip(r.t, -Y, r.t - k * o, -hd, r.t); strip(r.t, hd, r.t, Y, r.t - k * o); }
    },
    parapet() {
      const g = Math.min(GABLE, hw / 2, hd / 2), z = r.t + r.step, x = hw - g, y = hd - g; out.x = hw; out.y = hd; add(r.t, [-x, -y, r.t], [x, -y, r.t], [x, y, r.t], [-x, y, r.t]);
      for (const s of [1, -1]) out.boxes.push([rect(Math.min(s * x, s * hw), -hd, Math.max(s * x, s * hw), hd), 0, z], [rect(-x, Math.min(s * y, s * hd), x, Math.max(s * y, s * hd)), 0, z]);
    },
  };
  (S[r.shape] || S.gable)();
  if (r.tuck) {
    // The end of a wing that lies in a larger roof has no eaves there: they would stick out through that roof's gable.
    const c = Math.sign(r.tuck) * (hw - Math.abs(r.tuck)), split = (list, at) => list.flatMap((p) => [1, -1].map((s) => {
      const q = []; p.pts.forEach((a, i) => { const b = p.pts[(i + 1) % p.pts.length], u = s * at(a), v = s * at(b); if (u >= 0) q.push(a); if (u * v < 0) { const f = u / (u - v); q.push(a.map((n, j) => n + (b[j] - n) * f)); } });
      return { tv: p.tv, pts: q };
    })).filter((p) => p.pts.length > 2 && Math.abs(area(p.pts.map(([x, y]) => ({ x, y })))) > 100);
    out.patches = [(p) => p[0] - c, (p) => p[1] - hd, (p) => p[1] + hd].reduce(split, out.patches).filter(({ pts }) => { const n = pts.length, x = pts.reduce((a, p) => a + p[0], 0) / n, y = pts.reduce((a, p) => a + p[1], 0) / n; return Math.abs(y) < hd || (x - c) * Math.sign(r.tuck) < 0; });
  }
  for (const p of out.patches) {
    // Its plane, z = c + gx x + gy y, by Newell's sum: right for any flat polygon.
    let a = 0, b = 0, c = 0; p.pts.forEach((u, i) => { const v = p.pts[(i + 1) % p.pts.length]; a += (u[1] - v[1]) * (u[2] + v[2]); b += (u[2] - v[2]) * (u[0] + v[0]); c += (u[0] - v[0]) * (u[1] + v[1]); });
    const [q] = p.pts; p.gx = -a / c; p.gy = -b / c; p.c = q[2] - p.gx * q[0] - p.gy * q[1]; p.flat = p.pts.map(([x, y]) => ({ x, y }));
  }
  return out;
}
const zOn = (p, x, y) => p.c + p.gx * x + p.gy * y;
// Its half sizes with the overhang, and its lowest and highest points.
function roofShape(r) {
  const { x, y, patches, boxes } = roofParts(r), z = patches.flatMap((p) => p.pts.map((q) => q[2]));
  return { x, y, lo: Math.min(...patches.flatMap((p) => p.pts.map((q) => q[2] - p.tv))), hi: Math.max(...z, ...boxes.map((b) => b[2])) };
}
const roofOutline = (r) => { const s = roofShape(r); return place(r, rect(-s.x, -s.y, s.x, s.y)); };
// The edges of patches, each once: { a, b, p, q (patch on the other side), at both ends their tops za/zb and qa/qb }.
function roofEdges(patches) {
  const key = (a, b) => [a[0], a[1], b[0], b[1]].map((v) => Math.round(v)).join(), all = new Map();
  for (const p of patches) p.pts.forEach((a, i) => { const b = p.pts[(i + 1) % p.pts.length]; all.set(key(a, b), { a, b, p }); });
  for (const e of all.values()) { const o = all.get(key(e.b, e.a)); if (o) { e.q = o.p; e.other = o; } }
  return [...all.values()];
}
const bend = (p, q) => { const l = (s) => Math.hypot(s.gx, s.gy, 1); return Math.acos(Math.min(1, (p.gx * q.gx + p.gy * q.gy + 1) / (l(p) * l(q)))) / DEG; };
// For the plan: ridges, hips, valleys and steps as lines, and arrows pointing down each slope.
function roofLines(r) {
  const s = roofParts(r), lines = [], arrows = [], P = (x, y) => place(r, [{ x, y }])[0], done = new Set();
  for (const e of roofEdges(s.patches)) { if (!e.q || done.has(e.other)) continue; done.add(e); if (bend(e.p, e.q) > 12 || (!s.arched && bend(e.p, e.q) > 1) || Math.abs(e.a[2] - e.other.b[2]) > 1 || Math.abs(e.b[2] - e.other.a[2]) > 1) lines.push([P(e.a[0], e.a[1]), P(e.b[0], e.b[1])]); }
  for (const t of s.steps) lines.push(t.axis === "x" ? [P(t.at, t.s0), P(t.at, t.s1)] : [P(t.s0, t.at), P(t.s1, t.at)]);
  if (!s.arched) for (const p of s.patches) { const g = Math.hypot(p.gx, p.gy); if (g < 0.015) continue; const n = p.pts.length, m = p.pts.reduce((a, q) => [a[0] + q[0] / n, a[1] + q[1] / n], [0, 0]); if (r.tuck && Math.abs(m[1]) > r.d / 2) continue; const l = Math.min(500, Math.sqrt(Math.abs(area(p.flat))) / 5); arrows.push([P(m[0] + (p.gx / g) * l, m[1] + (p.gy / g) * l), P(m[0] - (p.gx / g) * l, m[1] - (p.gy / g) * l)]); }
  return { lines, arrows };
}
// Adds a roof to a floor's meshes: its shell to `roof`, what closes it to `walls` and `glass`.
function buildRoof(out, r) {
  const s = roofParts(r), hw = r.w / 2, hd = r.d / 2, W = (p) => { const [v] = place(r, [{ x: p[0], y: p[1] }]); return [v.x, v.y, p[2] + r.z]; };
  // A flat convex face, turned so that it looks along `n`. The plan's axes are mirrored in 3D, which turns it over.
  const face = (m, pts, n, uv) => {
    for (let i = 1; i + 1 < pts.length; i++) {
      let [a, b, c] = [pts[0], pts[i], pts[i + 1]]; const u = b.map((v, j) => v - a[j]), v = c.map((x, j) => x - a[j]), N = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (Math.hypot(...N) < 1e-3) continue; if (N[0] * n[0] + N[1] * n[1] + N[2] * n[2] > 0) [b, c] = [c, b]; tri(m, W(a), W(b), W(c), uv(a), uv(b), uv(c));
    }
  };
  const edge = (m, a, b) => line(m, W(a), W(b)), upright = (n) => (Math.abs(n[0]) > Math.abs(n[1]) ? (p) => [p[1], p[2]] : (p) => [p[0], p[2]]);
  for (const p of s.patches) {
    // Texture runs level along the slope and true to length up it, as tiles and sheets do.
    const g = Math.hypot(p.gx, p.gy), up = g > 1e-6 ? [p.gx / g, p.gy / g] : [0, 1], l = Math.hypot(1, g), uv = (q) => [q[0] * up[1] - q[1] * up[0], (q[0] * up[0] + q[1] * up[1]) * l];
    face(out.roof, p.pts, [0, 0, 1], uv); face(out.roof, p.pts.map(([x, y, z]) => [x, y, z - p.tv]), [0, 0, -1], uv);
  }
  for (const { a, b, p, q, other } of roofEdges(s.patches)) {
    // The side of p along this edge, but for the part its neighbour covers.
    const n = [b[1] - a[1], a[0] - b[0], 0], A = [a[0], a[1]], B = [b[0], b[1]], side = (a0, a1, b0, b1) => { if (a1 - a0 > 0.05 || b1 - b0 > 0.05) face(out.roof, [[...A, a0], [...B, b0], [...B, Math.max(b0, b1)], [...A, Math.max(a0, a1)]], n, upright(n)); };
    if (!q) { side(a[2] - p.tv, a[2], b[2] - p.tv, b[2]); edge(out.roof, a, b); edge(out.roof, [...A, a[2] - p.tv], [...B, b[2] - p.tv]); if (Math.abs(Math.abs(a[0]) - s.x) < 1 && Math.abs(Math.abs(a[1]) - s.y) < 1) edge(out.roof, a, [...A, a[2] - p.tv]); continue; }
    const qa = other.b[2], qb = other.a[2], step = Math.abs(qa - a[2]) > 0.05 || Math.abs(qb - b[2]) > 0.05;
    if (a[2] > qa + 0.05 || b[2] > qb + 0.05) side(Math.max(a[2] - p.tv, qa), a[2], Math.max(b[2] - p.tv, qb), b[2]);
    if (p.tv - a[2] > q.tv - qa + 0.05 || p.tv - b[2] > q.tv - qb + 0.05) side(a[2] - p.tv, Math.min(a[2], qa - q.tv), b[2] - p.tv, Math.min(b[2], qb - q.tv));
    if (step || bend(p, q) > 12) { edge(out.roof, a, b); edge(out.roof, [...A, a[2] - p.tv], [...B, b[2] - p.tv]); }
  }
  // A block between four corners (going round) with a bottom and a top height at each.
  const block = (m, c, lo, hi) => {
    const at = (i, z) => [c[i].x, c[i].y, z], turn = area(c) > 0 ? 1 : -1; if (c.every((_, i) => hi[i] - lo[i] < 0.05)) return;
    face(m, c.map((_, i) => at(i, hi[i])), [0, 0, 1], (p) => [p[0], p[1]]); face(m, c.map((_, i) => at(i, lo[i])), [0, 0, -1], (p) => [p[0], p[1]]);
    c.forEach((p, i) => { const j = (i + 1) % 4, n = [(c[j].y - p.y) * turn, (p.x - c[j].x) * turn, 0]; face(m, [at(i, lo[i]), at(j, lo[j]), at(j, hi[j]), at(i, hi[i])], n, upright(n)); });
  };
  // A wall under the roof along a line, from z0 up to the underside wherever that is higher; `at` is its outer face.
  const panel = ({ axis, at, dir, s0, s1, z0, sill, glass }) => {
    const g = Math.min(GABLE, Math.min(r.w, r.d) / 4), P = (v, t) => (axis === "x" ? { x: at + dir * t, y: v } : { x: v, y: at + dir * t }), low = (v, hint, t) => { const h = P(hint, t ? t - 1 : 1), p = s.patches.find((x) => inPoly(h, x.flat)); if (!p) return z0; const q = P(v, t); return zOn(p, q.x, q.y) - p.tv; };
    let cuts = [s0, s1];
    for (const t of [1, g - 1]) for (const p of s.patches) p.flat.forEach((a, i) => { const b = p.flat[(i + 1) % p.flat.length], [ua, ub, va, vb] = axis === "x" ? [a.x, b.x, a.y, b.y] : [a.y, b.y, a.x, b.x], c = at + dir * t; if ((ua - c) * (ub - c) < 0) cuts.push(va + ((c - ua) / (ub - ua)) * (vb - va)); });
    const tidy = () => { cuts = cuts.filter((v) => v >= s0 - 0.01 && v <= s1 + 0.01).sort((a, b) => a - b).filter((v, i, l) => !i || v - l[i - 1] > 2); }; tidy();
    for (let i = cuts.length - 1; i > 0; i--) { const [a, b] = [cuts[i - 1], cuts[i]], m = (a + b) / 2; for (const t of [0, g]) { const u = low(a, m, t) - z0, v = low(b, m, t) - z0; if (u * v < 0) cuts.push(a + (u / (u - v)) * (b - a)); } } tidy();
    const parts = []; for (let i = 1; i < cuts.length; i++) { const a = cuts[i - 1], b = cuts[i], m = (a + b) / 2, h = [low(a, m, 0), low(b, m, 0), low(b, m, g), low(a, m, g)].map((z) => Math.max(z0, z)); if (h[0] > z0 + 1 || h[1] > z0 + 1) parts.push({ a, b, h }); }
    parts.forEach(({ a, b, h }, i) => {
      const c = [P(a, 0), P(b, 0), P(b, g), P(a, g)], lo = c.map(() => z0), head = Math.min(...h) - 100, from = sill || z0 + 100;
      if (glass && head - from > 200) { block(out.walls, c, lo, c.map(() => from)); block(out.walls, c, c.map(() => head), h); block(out.glass, [P(a, g / 2 - 15), P(b, g / 2 - 15), P(b, g / 2 + 15), P(a, g / 2 + 15)], c.map(() => from), c.map(() => head)); for (const z of [from, head]) edge(out.walls, [c[0].x, c[0].y, z], [c[1].x, c[1].y, z]); } else block(out.walls, c, lo, h);
      edge(out.walls, [c[0].x, c[0].y, z0], [c[1].x, c[1].y, z0]); edge(out.walls, [c[0].x, c[0].y, h[0]], [c[1].x, c[1].y, h[1]]);
      if (!i) edge(out.walls, [c[0].x, c[0].y, z0], [c[0].x, c[0].y, h[0]]); if (i === parts.length - 1) edge(out.walls, [c[1].x, c[1].y, z0], [c[1].x, c[1].y, h[1]]);
    });
  };
  if (!s.boxes.length) for (const e of [1, -1]) { panel({ axis: "x", at: e * hw, dir: -e, s0: -hd, s1: hd, z0: 0, glass: s.glazed && e > 0 }); panel({ axis: "y", at: e * hd, dir: -e, s0: -hw + GABLE, s1: hw - GABLE, z0: 0 }); }
  s.steps.forEach(panel);
  for (const [c, z0, z1] of s.boxes) { block(out.walls, c, c.map(() => z0), c.map(() => z1)); c.forEach((p, i) => { const q = c[(i + 1) % 4]; for (const z of [z0, z1]) edge(out.walls, [p.x, p.y, z], [q.x, q.y, z]); edge(out.walls, [p.x, p.y, z0], [p.x, p.y, z1]); }); }
}
// One roof by itself: { roof, walls, glass }.
function roofMesh(r) { const out = { roof: newMesh(), walls: newMesh(), glass: newMesh() }; buildRoof(out, r); return out; }

// ---------------------------------------------------------------- solids
// A mesh being built: triangles, texture coordinates and drawn edges, in metres with Y up (glTF's axes): the plan's
// X stays X, its Y is Z, heights are Y.
const newMesh = () => ({ pos: [], uv: [], edge: [] });
const K = 0.001;
function tri(m, a, b, c, ua, ub, uc) { for (const p of [a, b, c]) m.pos.push(p[0] * K, p[2] * K, p[1] * K); for (const u of [ua, ub, uc]) m.uv.push(u[0] * K, u[1] * K); }
const line = (m, a, b) => m.edge.push(a[0] * K, a[2] * K, a[1] * K, b[0] * K, b[2] * K, b[1] * K);
function sides(m, pieces, z0, z1) {
  for (const piece of pieces) for (const ring of [piece.outline, ...piece.holes]) {
    let run = 0;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], p = ring[(i + ring.length - 1) % ring.length], l = M.dist(a, b);
      const A = [a.x, a.y, z0], B = [b.x, b.y, z0], A1 = [a.x, a.y, z1], B1 = [b.x, b.y, z1], u0 = [run, z0], u1 = [run + l, z0], v0 = [run, z1], v1 = [run + l, z1];
      tri(m, A, A1, B1, u0, v0, v1); tri(m, A, B1, B, u0, v1, u1);
      run += l;
      const t = Math.abs((a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x)) / ((M.dist(p, a) * l) || 1);
      if (t > 0.15) line(m, A, A1);
    });
  }
}
function cap(m, pieces, z, up, triangulate) {
  for (const piece of pieces) {
    const all = [piece.outline, ...piece.holes].flat();
    for (const [i, j, k] of triangulate(piece.outline, piece.holes)) {
      let a = all[i], b = all[j], c = all[k];
      const s = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (!s) continue;
      if (s > 0 === up) [b, c] = [c, b];
      tri(m, [a.x, a.y, z], [b.x, b.y, z], [c.x, c.y, z], [a.x, a.y], [b.x, b.y], [c.x, c.y]);
    }
    for (const ring of [piece.outline, ...piece.holes]) ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; line(m, [a.x, a.y, z], [b.x, b.y, z]); });
  }
}
// Upright solids as one closed mesh: items are { pts, z0, z1, cuts: [{ pts, z0, z1 }] }. Between each two heights where
// something starts or stops, what stands there is united; faces show only where the next stretch has nothing.
function raise(m, items, triangulate, top = Infinity) {
  const zs = [...new Set(items.flatMap((x) => [x.z0, x.z1, ...(x.cuts || []).flatMap((c) => [c.z0, c.z1])]).concat(top).map((z) => Math.round(Math.min(z, top) * 100) / 100))]
    .filter((z) => Number.isFinite(z)).sort((a, b) => a - b);
  const bands = [];
  for (let i = 0; i + 1 < zs.length; i++) {
    const mid = (zs[i] + zs[i + 1]) / 2, plain = [], cut = [];
    for (const x of items) {
      if (mid < x.z0 || mid > x.z1) continue;
      const cs = (x.cuts || []).filter((c) => mid > c.z0 && mid < c.z1);
      if (cs.length) cut.push(...minus(union([x.pts]), paths(cs.map((c) => c.pts)))); else plain.push(x.pts);
    }
    bands.push({ z0: zs[i], z1: zs[i + 1], ps: run(ctUnion, [...paths(plain), ...rings(cut)]) });
  }
  bands.forEach((b, i) => {
    const under = bands[i - 1], over = bands[i + 1];
    sides(m, b.ps, b.z0, b.z1);
    cap(m, under ? minus(b.ps, rings(under.ps)) : b.ps, b.z0, false, triangulate);
    cap(m, over ? minus(b.ps, rings(over.ps)) : b.ps, b.z1, true, triangulate);
  });
}
function wallItems(P, i) {
  const f = shown(P.floors[i]), { byWall, fill } = plan(f), items = [];
  for (const w of f.walls) {
    const pts = byWall.get(w.id); if (!pts) continue;
    items.push({ pts, z0: 0, z1: M.wallHeight(P, i, w), cuts: f.openings.filter((o) => o.wall === w.id).map((o) => ({ pts: openingRect(w, o), z0: o.sill, z1: o.sill + o.h })) });
  }
  for (const x of fill) items.push({ pts: x.pts, z0: 0, z1: Math.min(...x.walls.map((w) => M.wallHeight(P, i, w))) });
  return items;
}
const WAIST = 150; // under the steps of a flight that is open below
// The solids of floor i, from its own level: { slab, walls, glass, stairs, roof }. `top` cuts it at a height.
function solids(P, i, triangulate, top = Infinity) {
  const f = shown(P.floors[i]), out = { slab: newMesh(), walls: newMesh(), glass: newMesh(), stairs: newMesh(), roof: newMesh() };
  const s = slab(P, i);
  if (s.length) { sides(out.slab, s, -f.slab, 0); cap(out.slab, s, -f.slab, false, triangulate); cap(out.slab, s, 0, true, triangulate); }
  if (f.walls.length) raise(out.walls, wallItems(P, i), triangulate, top);
  for (const o of f.openings) if (o.kind === "window") {
    const w = f.walls.find((x) => x.id === o.wall), z1 = Math.min(o.sill + o.h, M.wallHeight(P, i, w), top);
    if (z1 > o.sill) raise(out.glass, [{ pts: openingRect({ ...w, t: 30 }, o, 0), z0: o.sill, z1 }], triangulate);
  }
  for (const { st, open } of flights(P, i)) { const { rise } = M.stairSteps(f.height, st); raise(out.stairs, stairTreads(f.height, st).map(([pts, z1]) => ({ pts, z0: open ? Math.max(0, z1 - rise - WAIST) : 0, z1 })), triangulate, top); }
  if (top === Infinity) for (const r of f.roofs) buildRoof(out, r);
  return out;
}
// What floor i's solids are made from: the 3D view builds them again only when this changes.
function solidsKey(P, i, top) {
  const f = P.floors[i], v = shown(f), b = P.floors[i - 1], u = P.floors[i + 1];
  return JSON.stringify([f.height, f.slab, f.walls, v === f ? 0 : v.walls, v.openings, v.areas, flights(P, i), v.roofs, b && [b.height, b.walls, flights(P, i - 1)], u ? u.slab : -1, top === Infinity ? 0 : top]);
}

const Geom = { GAP, area, pieceArea, totalArea, union, inPoly, rotate, place, rect, wallOutlines, openingRect, plan, roomAt, labelPoint, tree, state, shown, slab, flights, stairOutline, stairTreads, roofShape, roofOutline, roofLines, roofParts, roofMesh, fitRoof, fitRoofs, wallItems, solids, solidsKey };
if (node) module.exports = Geom; else window.Geom = Geom;
})();
