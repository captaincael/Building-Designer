// Walls split where others meet them, act as one, and join again. node test/walls.js
const assert = require("assert"), M = require("../app/js/model.js"), G = require("../app/js/geom.js");
const mm = (v) => Math.round(v), lines = (f) => f.walls.map((w) => [w.a, w.b].map((p) => `${mm(p.x)},${mm(p.y)}`).sort().join(" ")).sort(), area = (f) => G.totalArea(G.plan(f).solid);
const make = () => { const f = M.newFloor(), c = G.rect(0, 0, 8000, 6000); c.forEach((p, i) => M.addWall(f, p, c[(i + 1) % 4])); return f; };
const stem = (f, x, y0 = 0, y1 = 6000) => { const [w] = M.addWall(f, { x, y: y0 }, { x, y: y1 }); return w; }, wallAt = (f, x, y) => f.walls.find((w) => Math.abs(M.across(w, { x, y })) < 1 && M.project(w, { x, y }) > 1 && M.project(w, { x, y }) < M.wallLen(w) - 1);
const edit = (f, fn, keep) => { const was = M.joints(f); fn(); return M.mend(f, was, keep); }, move = (f, ids, dx, dy) => edit(f, () => M.translate(f, new Set(ids), dx, dy));
const door = (w, at, o = {}) => ({ id: "d" + Math.random(), wall: w.id, kind: "door", at, w: 900, h: 2100, sill: 0, hinge: "l", side: 1, ...o }), place = (f, o) => M.along(f.walls.find((w) => w.id === o.wall), o.at);

let f = make(); const whole = lines(f); f.openings.push(door(f.walls[0], 1500), door(f.walls[0], 6500, { side: -1 }), door(f.walls[2], 2000)); const spots = f.openings.map((o) => place(f, o)); let s = stem(f, 5000), a0 = area(f), regs = G.plan(f).regions.map((r) => mm(r.area / 1e4)).sort();
M.mend(f); assert.equal(f.walls.length, 7); assert(Math.abs(area(f) - a0) < 100, "the same walls to look at"); assert.deepEqual(G.plan(f).regions.map((r) => mm(r.area / 1e4)).sort(), regs);
f.openings.forEach((o, i) => { assert(M.dist(place(f, o), spots[i]) < 0.2, "doors stay"); assert(M.openingFits(f, o)); }); const l1 = lines(f); M.mend(f); assert.deepEqual(lines(f), l1, "once is enough");
// Every room has its own walls; only the one between them is shared.
f.rooms.push({ id: "L", x: 1000, y: 3000, name: "L" }, { id: "R", x: 7000, y: 3000, name: "R" }); for (const n of G.tree(f).rooms) { const w = n.items.filter((x) => x.list === "walls"); assert.equal(w.length, 4); assert.equal(w.filter((x) => x.shared).length, 1); }
// The partition slides: the pieces follow; taken away, the wall is whole again, doors and all.
move(f, [s.id], -1000, 0); assert(lines(f).includes("0,0 4000,0") && lines(f).includes("0,6000 4000,6000") && f.walls.length === 7, lines(f).join("|"));
move(f, [s.id], 60, 0); assert(lines(f).includes("0,0 4060,0"), "a small step too"); move(f, [s.id], -60, 0);
move(f, [s.id], 0, 300); assert(lines(f).includes("0,0 8000,0") && lines(f).includes("0,6000 4000,6000"), "pulled off one side: " + lines(f)); move(f, [s.id], 0, -300); assert.equal(f.walls.length, 7, "and back");
edit(f, () => M.removeItems(f, new Set([s.id]))); assert.deepEqual(lines(f), whole); f.openings.forEach((o, i) => assert(M.dist(place(f, o), spots[i]) < 0.2)); assert.equal(f.openings[1].side, -1);
// One piece of an outer wall moved: all of it goes, straight, and the partition reaches it. Along itself nothing tilts.
s = stem(f, 5000); M.mend(f); move(f, [wallAt(f, 6000, 0).id], 0, -500); assert.deepEqual(lines(f), ["0,-500 0,6000", "0,-500 5000,-500", "0,6000 5000,6000", "5000,-500 5000,6000", "5000,-500 8000,-500", "5000,6000 8000,6000", "8000,-500 8000,6000"].sort()); move(f, [wallAt(f, 2000, -500).id], 0, 500);
move(f, [wallAt(f, 6000, 0).id], 700, 0); assert(f.walls.find((w) => w.id === s.id).a.x === 5000 && true, "the partition stays upright: " + lines(f).join("|")); assert(lines(f).includes("5000,0 8700,0") && lines(f).includes("5000,0 700,0"));
// A crossing splits both; a room moved takes its own part and its neighbour's walls stay straight.
f = make(); stem(f, 5000); M.addWall(f, { x: 0, y: 2000 }, { x: 8000, y: 2000 }); M.mend(f); assert.equal(f.walls.length, 4 + 4 + 4); assert.equal(G.plan(f).regions.length, 4); f.walls.forEach((w) => assert(M.wallLen(w) > 1900));
f = make(); stem(f, 5000); M.mend(f); const right = G.tree(f).rooms.find((n) => n.reg.outline.some((p) => p.x > 7000)).items.map((x) => x.item.id); move(f, right, 1000, 0); assert.deepEqual(lines(f), ["0,0 0,6000", "0,0 6000,0", "0,6000 6000,6000", "6000,0 6000,6000", "6000,0 9000,0", "6000,6000 9000,6000", "9000,0 9000,6000"].sort());
// Turned walls; a wall that stops at the other's face; corners and a wall's own continuation are left alone.
f = M.newFloor(); const tilt = G.rect(0, 0, 8000, 6000).map((p) => G.rotate(p, 33)); tilt.forEach((p, i) => M.addWall(f, p, tilt[(i + 1) % 4])); M.addWall(f, G.rotate({ x: 3000, y: 0 }, 33), G.rotate({ x: 3000, y: 6000 }, 33)); a0 = area(f); M.mend(f); assert.equal(f.walls.length, 7); assert(Math.abs(area(f) - a0) < 1500); const n7 = lines(f); M.mend(f, M.joints(f)); assert.deepEqual(lines(f), n7);
f = make(); stem(f, 5000, 90, 5950); M.mend(f); assert.equal(f.walls.length, 7); f = make(); M.mend(f); assert.equal(f.walls.length, 4); f = M.newFloor(); M.addWall(f, { x: 0, y: 0 }, { x: 1000, y: 0 }); M.addWall(f, { x: 1000, y: 0 }, { x: 3000, y: 0 }); edit(f, () => {}); assert.equal(f.walls.length, 2, "drawn in two: left in two");
// Not in a door, not when locked; pieces that differ stay apart; a later piece that joins the first is found again.
f = make(); f.openings.push(door(f.walls[0], 5000)); stem(f, 5000); M.mend(f); assert.equal(f.walls.length, 6); f = make(); stem(f, 5000); M.mend(f, [], new Set([f.walls[0].id])); assert.equal(f.walls.length, 6);
f = make(); s = stem(f, 5000); M.mend(f); wallAt(f, 6000, 0).t = 300; edit(f, () => M.removeItems(f, new Set([s.id]))); assert.equal(f.walls.length, 5);
f = make(); s = stem(f, 5000); M.mend(f); const later = wallAt(f, 6000, 0).id, now = move(f, [s.id], 500, 0); assert.equal(now.get(later)[0], wallAt(f, 6500, 0).id); { const g = make(), w = g.walls[0]; stem(g, 5000); assert.equal(M.mend(g).get(w.id).length, 2, "both pieces of a selected wall"); }
// Joined to a piece drawn the other way round: a door keeps its hinge and side.
f = M.newFloor(); M.addWall(f, { x: 0, y: 0 }, { x: 3000, y: 0 }); M.addWall(f, { x: 6000, y: 0 }, { x: 3000, y: 0 }); s = stem(f, 3000, 0, 2000); f.openings.push(door(f.walls[1], 1000)); const p0 = place(f, f.openings[0]), rect0 = JSON.stringify(G.openingRect(f.walls[1], f.openings[0]).map((p) => [mm(p.x), mm(p.y)]).sort()); edit(f, () => M.removeItems(f, new Set([s.id])));
assert.equal(f.walls.length, 1); assert(M.dist(place(f, f.openings[0]), p0) < 0.2); assert.deepEqual([f.openings[0].side, f.openings[0].hinge], [-1, "r"]); assert.equal(JSON.stringify(G.openingRect(f.walls[0], f.openings[0]).map((p) => [mm(p.x), mm(p.y)]).sort()), rect0);
// Quick on a large floor.
f = M.newFloor(); for (let i = 0; i <= 10; i++) { M.addWall(f, { x: i * 3000, y: 0 }, { x: i * 3000, y: 18000 }); if (i < 7) M.addWall(f, { x: 0, y: i * 3000 }, { x: 30000, y: i * 3000 }); } const t = performance.now(); M.mend(f, M.joints(f)); assert.equal(f.walls.length, 11 * 6 + 7 * 10); assert.equal(G.plan(f).regions.length, 60); const t2 = performance.now(); M.mend(f, M.joints(f)); console.log(`walls: ok (${f.walls.length} pieces, ${Math.round(performance.now() - t2)} ms an edit)`);
