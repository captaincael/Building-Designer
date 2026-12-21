// Geometry: corners, rooms, slabs, and the solids. Each solid's volume, summed from its triangles, must be what the plan
// says: a face missing, doubled or turned inside out would show. node test/geom.js
const assert = require("assert"), path = require("path"), { pathToFileURL } = require("url");
const M = require("../app/js/model.js"), G = require("../app/js/geom.js");
const near = (a, b, e, what = "") => assert(Math.abs(a - b) <= e, `${what} ${a} is not ${b}`);
const box = (f, x0, y0, x1, y1, t = 200) => { const p = G.rect(x0, y0, x1, y1); return p.flatMap((q, i) => M.addWall(f, q, p[(i + 1) % 4], t)); };
const open = (w, o) => ({ id: M.uid(), wall: w.id, kind: "door", at: 1500, w: 900, h: 2100, sill: 0, hinge: "l", side: 1, ...o });
// Signed volume in m³ (positive when faces look outwards), and the sum of the faces' area vectors (0 when closed).
function measure(m) {
  let v = 0; const s = [0, 0, 0], p = m.pos;
  for (let i = 0; i < p.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.slice(i, i + 9);
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const u = [bx - ax, by - ay, bz - az], w = [cx - ax, cy - ay, cz - az]; s[0] += u[1] * w[2] - u[2] * w[1]; s[1] += u[2] * w[0] - u[0] * w[2]; s[2] += u[0] * w[1] - u[1] * w[0];
  }
  return { v, open: Math.hypot(...s) };
}
const check = (m, v, what) => { const r = measure(m); near(r.v, v, Math.max(1e-3, Math.abs(v) * 1e-4), what + " volume"); near(r.open, 0, 1e-3, what + " closed"); assert.equal(m.uv.length / 2, m.pos.length / 3); };

(async () => {
  const T = await import(pathToFileURL(path.join(__dirname, "../app/vendor/three/build/three.module.js")));
  const tri = (o, h) => { const v = (r) => r.map((p) => new T.Vector2(p.x, p.y)); return T.ShapeUtils.triangulateShape(v(o), h.map(v)); };
  // A room of walls: mitred corners, its floor and outer edge.
  let P = M.newProject(), f = P.floors[0], w = box(f, 0, 0, 4000, 3000);
  near(G.totalArea(G.plan(f).solid), 4200 * 3200 - 3800 * 2800, 10, "walls");
  assert.equal(G.plan(f).regions.length, 1); near(G.plan(f).regions[0].area, 3800 * 2800, 50, "room");
  near(Math.abs(G.area(G.plan(f).footprint[0])), 4200 * 3200, 50, "footprint");
  assert(G.roomAt(f, { x: 2000, y: 1500 })); assert(!G.roomAt(f, { x: 9000, y: 0 }));
  const A = (4200 * 3200 - 3800 * 2800) / 1e6;
  check(G.solids(P, 0, tri).walls, A * 3, "plain walls");
  check(G.solids(P, 0, tri).slab, 4.2 * 3.2 * 0.25, "slab");
  // A door and a window cut out, one lower wall, glass, and a section.
  f.openings.push(open(w[0]), open(w[1], { kind: "window", w: 1000, h: 1200, sill: 900 }));
  check(G.solids(P, 0, tri).walls, A * 3 - 0.9 * 2.1 * 0.2 - 1 * 1.2 * 0.2, "openings");
  check(G.solids(P, 0, tri).glass, 1 * 1.2 * 0.03, "glass");
  check(G.solids(P, 0, tri, 1200).walls, A * 1.2 - 0.9 * 1.2 * 0.2 - 1 * 0.3 * 0.2, "section");
  near(G.totalArea(G.plan(f).solid), A * 1e6 - 1900 * 200, 50, "plan with openings");
  // A partition makes two rooms, and joins the walls it stands on without filling twice.
  M.addWall(f, { x: 2500, y: 0 }, { x: 2500, y: 3000 }, 100); assert.equal(G.plan(f).regions.length, 2);
  near(G.totalArea(G.plan(f).solid), A * 1e6 - 1900 * 200 + 100 * 2800, 50, "partition");
  // Any angle, sharp ones too: walls stay closed and rooms are found.
  for (const deg of [20, 35, 60, 90, 120, 150, 160]) for (const t of [[200, 200], [300, 100]]) {
    const Q = M.newProject(), q = Q.floors[0], r = (deg * Math.PI) / 180, o = { x: 0, y: 0 }, a = { x: 5000, y: 0 }, b = { x: 5000 * Math.cos(r), y: 5000 * Math.sin(r) };
    M.addWall(q, o, a, t[0]); M.addWall(q, a, b, t[1]); M.addWall(q, b, o, t[1]);
    assert.equal(G.plan(q).regions.length, 1, `triangle ${deg}°`);
    check(G.solids(Q, 0, tri).walls, (G.totalArea(G.plan(q).solid) / 1e6) * 3, `triangle ${deg}°`);
    const reach = Math.max(...G.plan(q).footprint.flat().map((p) => Math.hypot(p.x, p.y))); assert(reach < 6500, `no spike at ${deg}°: ${reach}`);
  }
  // Walls nearly touching close a room; a real gap does not.
  { const Q = M.newProject(), q = Q.floors[0]; const l = box(q, 0, 0, 4000, 3000); l[0].b.x -= 120; assert.equal(G.plan(q).regions.length, 1); l[0].b.x -= 600; assert.equal(G.plan(q).regions.length, 0); }

  // Floors stacked: walls stop under the slab above; the slab covers the floor below and opens for stairs and holes.
  P = M.newProject(); f = P.floors[0]; box(f, 0, 0, 8000, 6000); const up = M.addFloor(P, "above", 0); box(up, 0, 0, 4000, 6000);
  assert.equal(M.clearHeight(P, 0), 2750);
  near(G.totalArea(G.slab(P, 1)), 8200 * 6200, 100, "slab over the wider floor below");
  const s = { id: "s", kind: "straight", x: 2000, y: 3000, rot: 90, w: 1000, run: 4200 }; f.stairs.push(s);
  near(G.totalArea(G.slab(P, 1)), 8200 * 6200 - 4200 * 1000, 100, "stairwell");
  up.areas.push({ id: "h", hole: true, pts: G.rect(5000, 1000, 6000, 2000) }, { id: "b", hole: false, pts: G.rect(8100, 0, 9100, 6000) });
  near(G.totalArea(G.slab(P, 1)), 8200 * 6200 - 4200 * 1000 - 1e6 + 6e6, 100, "hole and balcony");
  check(G.solids(P, 1, tri).slab, (8.2 * 6.2 - 4.2 - 1 + 6) * 0.25, "slab with holes");
  // Stairs: treads climb to the level of the floor above; their volume is the sum of the steps.
  for (const kind of ["straight", "u"]) {
    const st = { ...s, kind, w: kind === "u" ? 2100 : 1000, run: 4000 }, tr = G.stairTreads(3000, st), k = M.stairSteps(3000, st);
    assert.equal(tr.length, k.n); near(tr[tr.length - 1][1], 3000, 0.01, "last tread");
    f.stairs = [st]; check(G.solids(P, 0, tri).stairs, tr.reduce((n, [o, z]) => n + (Math.abs(G.area(o)) * z) / 1e9, 0), kind + " stairs");
    const b = G.stairOutline(st); for (const [o] of tr) for (const p of o) assert(b.some((c) => M.dist(c, p) < 1) || G.inPoly(G.rotate({ x: p.x - st.x, y: p.y - st.y }, -90), G.rect(-st.w / 2 - 1, -2001, st.w / 2 + 1, 2001)), "treads inside the stairwell");
  }
  // No gap: the opening is as large as the steps under it, but for the space between a switchback's flights; its last step meets the slab.
  for (const kind of ["straight", "u"]) for (let H = 2000; H <= 5200; H += 100) for (const run of [2600, 4000]) {
    const st = { id: "s", kind, x: 500, y: 700, rot: 30, w: kind === "u" ? 2100 : 1000, run }, tr = G.stairTreads(H, st), area = st.w * st.run, steps = tr.reduce((n, [o]) => n + Math.abs(G.area(o)), 0), k = M.stairSteps(H, st);
    near(area - steps, kind === "u" ? 100 * k.second * k.going : 0, 5, `${kind} ${H}: only the space between flights is open`);
    const local = (p) => G.rotate({ x: p.x - st.x, y: p.y - st.y }, -30), last = tr[tr.length - 1][0].map(local), hole = G.stairOutline(st).map(local), end = kind === "u" ? Math.max(...last.map((p) => p.y)) : Math.min(...last.map((p) => p.y)); assert(hole.filter((p) => Math.abs(p.y - end) < 0.5).length >= 2, `${kind} ${H}: the last step meets the slab`); near(tr[tr.length - 1][1], H, 0.01, `${kind} ${H}: level with the floor`);
    tr.forEach(([, z], i) => near(z, (i + 1) * k.rise, 0.01, "even risers")); assert(k.rise > 145 && k.rise < 210, `${kind} ${H}: ${k.rise}`);
  }
  { const Q = M.newProject(), q = Q.floors[0]; box(q, 0, 0, 8000, 6000); M.addFloor(Q, "above", 0); q.stairs.push({ id: "s", kind: "u", x: 4000, y: 3000, rot: 0, w: 2100, run: 4000 }); const k = G.solidsKey(Q, 1, Infinity); q.height = 3200; assert.notEqual(G.solidsKey(Q, 1, Infinity), k, "the slab over it follows the floor's height"); }
  // Stairs through several floors: a flight on each, every slab opened, and room to come up under the next flight.
  for (const kind of ["straight", "u"]) {
    const Q = M.newProject(), q = Q.floors[0]; box(q, 0, 0, 8000, 6000); for (let k = 0; k < 3; k++) { M.addFloor(Q, "above", k); box(Q.floors[k + 1], 0, 0, 8000, 6000); } Q.floors[1].height = 3500;
    const st = { id: "s", kind, x: 4000, y: 3000, rot: 0, w: kind === "u" ? 2100 : 1000, run: 4000 }, hole = st.w * st.run, whole = 8200 * 6200, slab = (i) => G.totalArea(G.slab(Q, i)), n = () => Q.floors.map((_, i) => G.flights(Q, i).length), steps = (i) => measure(G.solids(Q, i, tri).stairs); q.stairs.push(st);
    assert.deepEqual(n(), [1, 0, 0, 0]); near(slab(2), whole, 100); const k2 = G.solidsKey(Q, 2, Infinity), v0 = steps(0).v;
    st.to = Q.floors[2].id; assert.deepEqual(n(), [1, 1, 0, 0]); near(slab(1), whole - hole, 100); near(slab(2), whole - hole, 100); near(slab(3), whole, 100); assert.notEqual(G.solidsKey(Q, 2, Infinity), k2);
    near(steps(0).v, v0, 1e-6, "the lowest stands on the floor"); { const r = M.stairSteps(3500, st).rise; check(G.solids(Q, 1, tri).stairs, G.stairTreads(3500, st).reduce((a, [o, z]) => a + (Math.abs(G.area(o)) * (z - Math.max(0, z - r - 150))) / 1e9, 0), "open underneath"); }
    for (const [o, z] of G.stairTreads(3000, st)) { const c = { x: (o[0].x + o[2].x) / 2, y: (o[0].y + o[2].y) / 2 }, up = G.stairTreads(3500, st).find(([p]) => G.inPoly(c, p)); if (up) assert(3000 + Math.max(0, up[1] - M.stairSteps(3500, st).rise - 150) - z > 2000, "headroom"); }
    st.to = "top"; assert.deepEqual(n(), [1, 1, 1, 0]); M.addFloor(Q, "above", 3); assert.deepEqual(n(), [1, 1, 1, 1, 0], "and on to a new one"); M.addFloor(Q, "roof"); assert.deepEqual(n(), [1, 1, 1, 1, 0, 0], "not into the roof");
    st.hidden = true; assert.deepEqual(n(), [0, 0, 0, 0, 0, 0]); near(slab(3), whole, 100); delete st.hidden; assert.equal(M.parse(M.serialize(Q)).floors[0].stairs[0].to, "top");
    assert(!M.validate(Q).some((x) => /staircase/.test(x.msg))); Q.floors[2].stairs.push({ ...st, id: "s2", to: undefined }); assert(M.validate(Q).some((x) => x.floor === 2 && /already goes up/.test(x.msg))); Q.floors[2].stairs = [];
    const c = M.duplicateFloor(Q, 0); assert.equal(c.stairs.length, 0, "not twice"); assert.deepEqual(n(), [1, 1, 1, 1, 1, 0, 0]);
    st.to = Q.floors[3].id; M.deleteFloor(Q, 3); assert.equal(M.stairReach(Q, 0, st), 2, "its last floor deleted: up to the one under it"); assert.equal(st.to, Q.floors[2].id); delete st.to; assert.equal(M.duplicateFloor(Q, 0).stairs.length, 1);
  }
  { const Q = M.newProject(); Q.floors[0].stairs.push({ id: "s", kind: "straight", x: 0, y: 0, rot: 0, w: 1000, run: 4000, to: "top" }); assert.equal(G.flights(Q, 0).length, 1, "nothing over it"); }
  // Roofs: closed shells of their thickness, over any shape of box, no part under the walls' top inside them.
  const near2 = (a, b, m) => near(a, b, Math.max(1e-3, b * 2e-4), m);
  for (const shape of Object.keys(M.ROOFS)) for (const [w, d] of [[8000, 5000], [5000, 8000], [6000, 6000], [30000, 18000]]) for (const o of [undefined, 0]) {
    const r = { shape, x: 100, y: 200, rot: 30, w, d, t: 200, z: 0, ...M.roofMeasures(shape, o === 0 ? { overhang: 0 } : {}) }, m = G.roofMesh(r), s = G.roofParts(r), what = `${shape} ${w}x${d}`; up.roofs = [r];
    near2(measure(m.roof).v, s.patches.reduce((n, p) => n + (Math.abs(G.area(p.flat)) * p.tv) / 1e9, 0), what); for (const k of ["roof", "walls", "glass"]) { const q = measure(m[k]); near(q.open, 0, 1e-3, `${what} ${k} closed`); assert(q.v >= -1e-6, `${what} ${k} faces out`); assert(m[k].pos.every(Number.isFinite)); assert.equal(m[k].uv.length / 2, m[k].pos.length / 3); }
    const cover = s.patches.reduce((n, p) => n + Math.abs(G.area(p.flat)), 0), full = shape === "parapet" ? (w - 400) * (d - 400) : 4 * s.x * s.y; near(cover, full, full * 1e-6, what + " covers all of it, once");
    for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) { const x = (i / 12 - 0.5) * w, y = (j / 12 - 0.5) * d, p = s.patches.find((q) => G.inPoly({ x, y }, q.flat)); if (p) assert(p.c + p.gx * x + p.gy * y - p.tv > -0.5, `${what} above the walls at ${x}, ${y}`); }
    const b = G.roofShape(r); assert(b.hi > 0 && b.lo <= 0.1 && b.x >= w / 2); assert(G.roofLines(r).lines.flat().every((p) => Number.isFinite(p.x)));
    if (o === undefined) assert(["sawtooth", "monitor", "clerestory"].includes(shape) === m.glass.pos.length > 0, what + " glass");
  }
  { const r = { shape: "gable", x: 0, y: 0, rot: 0, w: 8000, d: 6000, t: 200, z: 0, pitch: 45, overhang: 500 }, m = G.roofMesh(r); near(measure(m.roof).v, 9 * 7 * 0.2 * Math.SQRT2, 1e-3, "a gable's slopes"); near(measure(m.walls).v, 2 * 9 * 0.2, 0.01, "its two gable walls"); const s = G.roofShape(r); near(s.hi, 3000 + 200 * Math.SQRT2, 0.1); near(s.lo, -500, 0.1); }
  // A house in an L: a roof for each wing, the smaller ending on the ridge of the larger; hipped ones overlap; a kind for one box is one box.
  { const Q = M.newProject(), q = Q.floors[0], L = [[0, 0], [12000, 0], [12000, 6000], [4000, 6000], [4000, 11000], [0, 11000]].map(([x, y]) => ({ x, y })); L.forEach((p, i) => M.addWall(q, p, L[(i + 1) % 6])); const fit = (shape) => G.fitRoofs(q, { shape, t: 200, z: 0, ...M.roofMeasures(shape) });
    const g = fit("gable"); assert.equal(g.length, 2); near(g[0].w, 12200, 5); near(g[0].d, 6200, 5); assert.equal(g[0].rot, 0); near(g[1].d, 4200, 5); assert.equal(g[1].rot, 90); near(g[1].y - g[1].w / 2, 3000 + 400, 5, "ends an overhang past the ridge"); near(g[1].y + g[1].w / 2, 11100, 5);
    { const m = G.roofMesh(g[1]), s = G.roofParts(g[1]), y = (p) => G.place(g[1], [p])[0]; near(measure(m.roof).open, 0, 1e-3, "tucked end closed"); near(measure(m.roof).v, s.patches.reduce((n, p) => n + (Math.abs(G.area(p.flat)) * p.tv) / 1e9, 0), 1e-2, "tucked"); assert(!s.patches.some((p) => p.flat.map(y).some((q) => q.y < 6099 && (q.x < -101 || q.x > 4101))), "no eaves in the larger roof"); assert(s.patches.some((p) => p.flat.map(y).some((q) => q.x < -499)), "eaves outside"); assert.equal(M.parse(M.serialize({ ...Q, floors: [{ ...q, roofs: [{ id: "z", ...g[1] }] }] })).floors[0].roofs[0].tuck, g[1].tuck); }
    const h = fit("hip"); assert(!h.some((r) => r.tuck)); assert.equal(h.length, 2); near(h[1].w, 11200, 5); assert.equal(fit("sawtooth").length, 1); const b = M.newProject().floors[0]; box(b, 0, 0, 8000, 5000); assert.equal(G.fitRoofs(b, { shape: "gable", ...M.roofMeasures("gable") }).length, 1); assert.equal(G.fitRoofs(M.newFloor(), { shape: "gable" }), null);
    // Covered everywhere, and turned walls the same.
    for (const list of [g, h]) for (const p of [{ x: 2000, y: 9000 }, { x: 2000, y: 3000 }, { x: 11000, y: 1000 }, { x: 3800, y: 5800 }, { x: 100, y: 10900 }]) assert(list.some((r) => G.inPoly(p, G.place(r, G.rect(-r.w / 2, -r.d / 2, r.w / 2, r.d / 2)))), JSON.stringify(p));
    const T2 = M.newProject().floors[0], l2 = L.map((p) => G.rotate(p, 20)); l2.forEach((p, i) => M.addWall(T2, p, l2[(i + 1) % 6])); assert.equal(G.fitRoofs(T2, { shape: "gable", t: 200, z: 0, ...M.roofMeasures("gable") }).length, 2); }
  // From kind to kind: what was changed stays, the rest takes the usual values; files.
  { const a = { shape: "gable", x: 1, y: 2, rot: 0, w: 8000, d: 6000, t: 200, z: 0, pitch: 35, overhang: 600 }, b = M.roofAs(a, "hip"); assert.deepEqual([b.pitch, b.overhang, b.w], [30, 600, 8000]); assert(!("overhang" in M.roofAs(a, "parapet"))); const Q = M.newProject(); Q.floors[0].roofs = [{ id: "r", ...M.roofAs(a, "sawtooth") }, { id: "q", shape: "constructor", w: 5000 }]; const [n, o] = M.parse(M.serialize(Q)).floors[0].roofs; assert.deepEqual([n.shape, n.bays, n.overhang], ["sawtooth", 4, 600]); assert.equal(o.shape, "gable"); }
  { const Q = M.newProject(), q = Q.floors[0], c = G.rect(0, 0, 4000, 9000).map((p) => G.rotate(p, 25)); c.forEach((p, i) => M.addWall(q, p, c[(i + 1) % 4])); const r = G.fitRoof(q); near(r.w, 9200, 15); near(r.d, 4200, 15); near(((r.rot % 180) + 180) % 180, 115, 0.1); }
  // The key follows whatever changes a floor's solids.
  { const k = G.solidsKey(P, 1, Infinity); f.stairs[0].x += 10; assert.notEqual(G.solidsKey(P, 1, Infinity), k); }
  // The layer list: what is in which room.
  { const Q = M.newProject(), q = Q.floors[0]; box(q, 0, 0, 8000, 6000); M.addWall(q, { x: 5000, y: 0 }, { x: 5000, y: 6000 }); const by = (t, r) => t.rooms.find((n) => n.label && n.label.id === r), ids = (n, l) => n.items.filter((x) => x.list === l).map((x) => x.item.id).sort();
    const mid = q.walls[4], left = q.walls.find((x) => x.a.x === 0 && x.b.x === 0); q.rooms.push({ id: "L", x: 2000, y: 3000, name: "L" }, { id: "R", x: 6500, y: 3000, name: "R" });
    q.openings.push({ ...open(mid), id: "between" }, { ...open(left), id: "front" }); q.stairs.push({ ...s, id: "st", x: 6500, y: 3000, rot: 0, run: 3000 }); q.refs.push({ id: "in", x: 1000, y: 1000 }, { id: "out", x: -5000, y: 0 });
    let t = G.tree(q); const L = by(t, "L"), R2 = by(t, "R"); assert.equal(t.rooms.length, 2);
    assert.deepEqual([ids(L, "openings"), ids(R2, "openings"), ids(R2, "stairs"), ids(L, "stairs"), ids(L, "refs"), ids(t, "refs")], [["between", "front"], ["between"], ["st"], [], ["in"], ["out"]]);
    assert(ids(L, "walls").includes(mid.id) && ids(R2, "walls").includes(mid.id) && L.items.find((x) => x.item === mid).shared && !ids(R2, "walls").includes(left.id));
    // A room and a loose wall inside a room: the inner room nests, with its walls; the loose wall is in the room.
    const n0 = q.walls.length; box(q, 1500, 1500, 3500, 2500, 100); M.addWall(q, { x: 1500, y: 4500 }, { x: 3500, y: 4500 }); q.openings.push({ ...open(q.walls[n0]), id: "closet", at: 1000, w: 700 });
    t = G.tree(q); const L2 = by(t, "L"), inner = L2.rooms[0]; assert.equal(t.rooms.length, 2); assert.equal(inner.items.filter((x) => x.list === "walls").length, 4); assert.deepEqual(ids(inner, "openings"), ["closet"]); assert(!ids(L2, "openings").includes("closet") && ids(L2, "walls").includes(q.walls[n0 + 4].id));
    const seen = new Set(); (function go(n) { n.items.forEach((x) => seen.add(x.item.id)); n.rooms.forEach(go); })(t); for (const l of M.LISTS) if (l !== "rooms") for (const x of q[l]) assert(seen.has(x.id), "listed: " + l); }
  // Hidden and locked: by itself, by the room, by the wall; what two rooms share.
  { const Q = M.newProject(), q = Q.floors[0]; box(q, 0, 0, 8000, 6000); M.addFloor(Q, "above", 0); const vol = (k, i = 0) => measure(G.solids(Q, i, tri)[k]).v;
    // Two boxes, sharing one wall.
    q.walls = []; for (const [x0, x1] of [[0, 4000], [4000, 8000]]) box(q, x0, 0, x1, 6000); const find = (x) => q.walls.find((w) => w.a.x === x && w.b.x === x), mid = find(4000), left = find(0), right = find(8000);
    q.rooms.push({ id: "L", x: 2000, y: 3000, name: "L" }, { id: "R", x: 6000, y: 3000, name: "R" }); q.openings.push({ ...open(left), id: "dl" }, { ...open(mid), id: "dm" }); q.stairs.push({ ...s, id: "st", x: 6000, y: 3000, rot: 0, run: 3000 });
    assert.equal(G.shown(q), q, "nothing hidden: the floor itself"); const walls = vol("walls"), slab1 = vol("slab", 1), regs = G.plan(q).regions.length, k0 = G.solidsKey(Q, 0, Infinity);
    q.openings[0].hidden = true; near(vol("walls"), walls + 0.9 * 0.2 * 2.1, 0.01, "plain wall where the door was"); assert.notEqual(G.solidsKey(Q, 0, Infinity), k0); delete q.openings[0].hidden;
    q.rooms[1].hidden = true; let v = G.shown(q); assert(!v.walls.includes(right) && v.walls.includes(mid) && v.walls.includes(left) && !v.stairs.length && v.openings.length === 2); assert(vol("walls") < walls - 3); near(vol("slab", 1), slab1 + 3 * 0.25, 0.01, "no stairwell"); assert.equal(G.plan(q).regions.length, regs);
    q.rooms[0].hidden = true; v = G.shown(q); assert(!v.walls.length && !v.openings.length && !v.rooms.length); assert.equal(G.solids(Q, 0, tri).walls.pos.length, 0); delete q.rooms[0].hidden; delete q.rooms[1].hidden;
    q.rooms[1].locked = true; let L = G.state(q).locked; assert(L.has(mid.id) && L.has("dm") && L.has("st") && L.has("R") && !L.has(left.id) && !L.has("dl")); delete q.rooms[1].locked;
    left.locked = true; L = G.state(q).locked; assert.deepEqual([...L].sort(), [left.id, "dl"].sort()); const T = M.parse(M.serialize(Q)); assert.equal(T.floors[0].walls.find((w) => w.id === left.id).locked, true); assert.equal(M.serialize(T), M.serialize(Q)); assert(!/hidden/.test(M.serialize(T))); }
  // Quick enough to follow a drag: a floor of 60 rooms.
  { const Q = M.newProject(), q = Q.floors[0]; for (let x = 0; x < 10; x++) for (let y = 0; y < 6; y++) box(q, x * 3000, y * 3000, x * 3000 + 3000, y * 3000 + 3000, 150); q.walls.forEach((x) => q.openings.push(open(x))); const t = performance.now(); assert.equal(G.plan(q).regions.length, 60); G.solids(Q, 0, tri); console.log(`geom: 60 rooms, ${q.walls.length} walls in ${Math.round(performance.now() - t)} ms`); const t2 = performance.now(); assert.equal(G.tree(q).rooms.length, 60); const t3 = performance.now(); G.tree(q); console.log(`geom: their layer list in ${Math.round(t3 - t2)} ms, then ${Math.round(performance.now() - t3)} ms`); }
  console.log("geom: ok");
})().catch((e) => { console.error(e); process.exit(1); });
