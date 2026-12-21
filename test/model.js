// The project model: floors, walls, moving joined walls, openings, lengths, the file format. node test/model.js
const assert = require("assert"), M = require("../app/js/model.js");
const near = (a, b, e = 0.2) => assert(Math.abs(a - b) <= e, `${a} is not ${b}`);
const box = (f, x0, y0, x1, y1, t = 200) => { const p = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y })); return p.flatMap((q, i) => M.addWall(f, q, p[(i + 1) % 4], t)); };

// Floors: elevations, types, order, the roof on top.
let P = M.newProject(), g = P.floors[0];
const f1 = M.addFloor(P, "above", 0), roof = M.addFloor(P, "roof"), b1 = M.addFloor(P, "basement"), f2 = M.addFloor(P, "above", 3);
assert.deepEqual(P.floors.map((f) => f.name), ["Basement", "Ground floor", "Floor 1", "Floor 2", "Roof"]);
assert.deepEqual(M.elevations(P), [-2800, 0, 3000, 6000, 9000]);
assert.deepEqual(P.floors.map((_, i) => M.floorType(P, i)), ["Basement", "Ground", "Upper", "Upper", "Roof"]);
assert.equal(M.addFloor(P, "roof"), roof, "one roof");
assert.equal(M.moveFloor(P, 2, 5), 3, "a floor dropped over the roof goes just under it"); assert.equal(P.floors[4], roof);
assert.equal(M.moveFloor(P, 4, 0), 4, "the roof doesn't move");
M.moveFloor(P, 3, 0); assert.equal(M.floorType(P, 0), "Basement", "a floor put under the ground floor is a basement"); assert.equal(M.elevations(P)[2], 0);
assert(M.deleteFloor(P, 2)); assert(P.floors.some((f) => f.id === P.ground), "deleting the ground floor names another");
{ const Q = M.newProject(); M.addFloor(Q, "roof"); assert(!M.deleteFloor(Q, 0), "a roof can't be all there is"); }

// Walls: shared walls are not doubled.
P = M.newProject(); g = P.floors[0];
assert.equal(box(g, 0, 0, 4000, 3000).length, 4);
assert.equal(box(g, 4000, 0, 7000, 3000).length, 3, "the shared wall is there already");
assert.equal(M.addWall(g, { x: 3000, y: 0 }, { x: 8000, y: 0 }).length, 1, "only the uncovered end is added");

// Moving a wall takes its neighbours' ends along; a door keeps its place on the plan.
P = M.newProject(); g = P.floors[0]; const [top, right, , left] = box(g, 0, 0, 4000, 3000);
const door = { id: "d", wall: left.id, kind: "door", at: 1000, w: 900, h: 2100, sill: 0, hinge: "l", side: 1 }; g.openings.push(door);
const y0 = M.along(left, door.at).y; M.translate(g, new Set([top.id]), 0, -500);
assert.deepEqual([top.a, top.b], [{ x: 0, y: -500 }, { x: 4000, y: -500 }]); near(right.a.y, -500); near(left.b.y, -500); near(M.along(left, door.at).y, y0);
M.translate(g, new Set([left.id]), -300, 0); near(M.along(left, door.at).y, y0); near(top.a.x, -300);
// A wall standing on a moved wall's side follows it sideways only.
const tee = M.addWall(g, { x: 2000, y: -500 }, { x: 2000, y: 1000 })[0]; M.translate(g, new Set([top.id]), 100, 200); assert.deepEqual(tee.a, { x: 2000, y: -300 });

// Openings.
assert(M.openingFits(g, door)); assert(!M.openingFits(g, { ...door, id: "e", at: door.at + 500 })); assert(!M.openingFits(g, { ...door, id: "e", w: 9000 }));
M.removeItems(g, new Set([left.id])); assert.equal(g.openings.length, 0, "a wall takes its openings with it");

// Duplicating a floor: fresh ids, openings on the copied walls, characters left behind.
P = M.newProject(); g = P.floors[0]; const w = box(g, 0, 0, 4000, 3000)[0]; g.openings.push({ ...door, wall: w.id }); g.refs.push({ id: "r", kind: "human", name: "A", x: 0, y: 0, z: 0, rot: 0, height: 1800, path: "" });
const copy = M.duplicateFloor(P, 0); assert.equal(copy.walls.length, 4); assert.equal(copy.refs.length, 0); assert(copy.walls.some((x) => x.id === copy.openings[0].wall)); assert(!g.walls.some((x) => x.id === copy.walls[0].id));

// Lengths.
for (const [s, u, v] of [["3.5", "m", 3500], ["250mm", "m", 250], ["30 cm", "ft", 300], ["12'6\"", "m", 3810], ["8", "ft", 2438.4], ["6in", "m", 152.4], ["8ft 3", "m", 2514.6], ["-1.5", "m", -1500], ["0,9", "m", 900]]) near(M.parseLen(s, u), v, 0.01);
for (const s of ["", "abc", "3x", "1.2.3"]) assert.equal(M.parseLen(s), null);
for (const v of [0, 900, 3810, 12345]) { near(M.parseLen(M.fmtLen(v, "m"), "m"), v, 1); near(M.parseLen(M.fmtLen(v, "ft"), "ft"), v, 4); }
assert.equal(M.fmtLen(304.8 * 12 - 0.01, "ft"), "12' 0\"", "no 11' 12\"");

// The file: a round trip is exact; bad files are refused, damaged values mended.
assert.equal(M.serialize(M.parse(M.serialize(P))), M.serialize(P));
for (const bad of ["{", "null", "{}", '{"format":"building-designer","version":99}']) assert.throws(() => M.parse(bad));
const odd = M.parse(JSON.stringify({ format: M.FORMAT, version: 1, floors: [{ height: "x", walls: [{ id: "a", a: { x: 0, y: null }, b: {} }, { id: "a" }], openings: [{ wall: "gone" }], areas: [{ pts: [] }], refs: null }] }));
assert.equal(odd.floors[0].height, 3000); assert.equal(odd.floors[0].openings.length, 0); assert.notEqual(odd.floors[0].walls[0].id, odd.floors[0].walls[1].id); assert.equal(odd.ground, odd.floors[0].id);

// Problems.
P = M.newProject(); g = P.floors[0]; const v = box(g, 0, 0, 4000, 3000)[0];
g.openings.push({ ...door, id: "a", wall: v.id }, { ...door, id: "b", wall: v.id, at: 1200 }); g.stairs.push({ id: "s", kind: "straight", x: 0, y: 0, rot: 0, w: 1000, run: 4200 });
assert.equal(M.validate(P).filter((p) => p.level === "error").length, 2); assert(M.validate(P).some((p) => /goes up to nothing/.test(p.msg)));
console.log("model: ok");
