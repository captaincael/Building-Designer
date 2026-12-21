// The Hyperborea export's files and level edits, in a temporary project. node test/hyperborea.js
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), H = require("../hyperborea.js");
(async () => {
const root = fs.mkdtempSync(path.join(os.tmpdir(), "bd-hb-")), at = (...p) => path.join(root, ...p), put = (p, t) => { fs.mkdirSync(path.dirname(at(p)), { recursive: true }); fs.writeFileSync(at(p), t); }, get = (p) => fs.readFileSync(at(p), "utf8");
const launch = { program: process.execPath.replace(/\\/g, "/"), args: ["${file}"] }, D = (s) => new Uint8Array(Buffer.from(s));
const all = () => { const o = {}; (function go(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) go(p); else o[path.relative(root, p).replace(/\\/g, "/")] = fs.readFileSync(p, "latin1"); } })(root); return o; };
try {
  assert.throws(() => H.resolveProject(root), /Not a Hyperborea project/);
  const level = "// c\n\n// ---- Prefabs ----\n\nprefab Crate {\n  Lid {\n  }\n}\n\n// ---- Level ----\n\nSun {\n}\n\nHouse_1 : Crate\n\n// ---- Asset IDs (x) ----\n// asset 3f \"a.hbmat\"\n";
  put("Game.hbproject", "name = Game\n"); put("Content/Main.flecs", level); put("Content/maps/Win.flecs", "Sun {\r\n}\r\n"); put("Content/Main.cells/c_0_0.flecs", ""); put("Content/assets/x.flecs", "");
  assert.deepEqual(H.projectInfo(H.resolveProject(at("Game.hbproject"))).levels, ["Main.flecs", "maps/Win.flecs"]);
  put("recent.txt", `${root.replace(/\\/g, "/")}/Game.hbproject\nC:/gone/Gone.hbproject\n`); assert.deepEqual(H.recentProjects(at("recent.txt")), [root]);
  assert.deepEqual(["My House!", "2 Rooms", "", "Zoë's"].map(H.safe), ["My_House", "_2_Rooms", "Building", "Zo_s"]);

  const o = { root, name: "House", level: "Main.flecs", parts: [{ floor: "", y: 0, solid: true, glass: true }], data: [{ solid: D("solid"), glass: D("glass") }] }, before = all();
  const p = H.plan(o, launch); assert.deepEqual(all(), before, "planning writes nothing"); assert.deepEqual(p.problems, []);
  assert.deepEqual(p.writes.map((w) => [w.state, w.file]), [["new", "HyBrazil/building-designer/out/House.glb"], ["new", "HyBrazil/building-designer/out/House_Glass.glb"], ["new", "Content/assets/building-designer/Building_Glass.hbmat"], ["new", "HyBrazil/building-designer.hybrazil.json"], ["changed", "Content/Main.flecs"]]);
  H.run(o, launch); assert.equal(get("HyBrazil/building-designer/out/House_Glass.glb"), "glass");
  const now = all(), text = now["Content/Main.flecs"]; assert.deepEqual(Object.keys(before).filter((k) => before[k] !== now[k]), ["Content/Main.flecs"], "nothing else changed"); assert(!Object.keys(now).some((k) => /\.tmp$/.test(k)));
  assert(text.indexOf("prefab House : Class.Structure {") < text.indexOf("// ---- Level ----") && text.indexOf("House_2 : House {") > text.indexOf("House_1 : Crate") && text.indexOf("House_2 : House {") < text.indexOf("// ---- Asset IDs")); // House_1 was taken
  let rest = text; for (const l of level.split("\n")) { const i = rest.indexOf(l); assert(i >= 0, "kept: " + l); rest = rest.slice(i + l.length); }
  assert(/Glass \{\n    Model: \{mesh: "House_Glass\.mesh"\}\n    Material: \{asset: "building-designer\/Building_Glass\.hbmat"\}\n    Collider: \{shape: TriangleMesh\}/.test(text));

  // Again: the meshes are updated; the level, the material and the manifest are left as they are.
  put("Content/assets/building-designer/Building_Glass.hbmat", "mine"); const s1 = all(); o.data[0].solid = D("solid 2"); const r2 = H.run(o, launch), s2 = all();
  assert.deepEqual(Object.keys(s2).filter((k) => s1[k] !== s2[k]), ["HyBrazil/building-designer/out/House.glb"]); assert(/already has the prefab/.test(r2.notes[0]));
  // Per floor: new meshes that the prefab lacks are named.
  const per = { ...o, parts: [{ floor: "Ground floor", y: 0, solid: true, glass: true }, { floor: "ground-floor", y: 3.00004, solid: true, glass: false }], data: [{ solid: D("a"), glass: D("b") }, { solid: D("c"), glass: null }] };
  const pp = H.plan(per, launch); assert(/left alone.*House_Glass/.test(pp.notes[0]) && /It doesn't use House_Ground_floor, House_Ground_floor_Glass, House_ground_floor_2: add them/.test(pp.notes[1]), pp.notes.join());
  H.run({ ...per, level: "maps/Win.flecs", name: "Tower" }, launch); const win = get("Content/maps/Win.flecs"); assert(win.startsWith("Sun {\r\n}\r\n") && !/[^\r]\n/.test(win) && /ground_floor_2 \{\r\n    Position: \{x: 0, y: 3, z: 0\}/.test(win), win);
  assert.equal(win.split("{").length, win.split("}").length);

  // A mesh of that name that this tool didn't make, a taken name in the level, a changed level: refused, nothing written.
  put("Content/assets/old/House.mesh", "x"); let s = all(); assert(/another House\.mesh \(Content\/assets\/old/.test(H.plan(o, launch).problems[0])); assert.throws(() => H.run(o, launch)); assert.deepEqual(all(), s);
  put("Content/assets/old/House.mesh.hbsource", '{"tool":"building-designer"}'); assert.deepEqual(H.plan(o, launch).problems, []);
  assert(/already has an object called Sun/.test(H.plan({ ...o, name: "Sun" }, launch).problems[0])); assert.throws(() => H.plan({ ...o, level: "../Game.hbproject" }, launch), /no level/);
  assert(/nothing to export/.test(H.plan({ ...o, parts: [] }, launch).problems[0]));
  // Once the editor has imported everything, the level gets a new time (and only that), so that it shows the meshes.
  const lv = at("Content/Main.flecs"), old = new Date(2020, 1, 1), txt = get("Content/Main.flecs"); fs.utimesSync(lv, old, old);
  assert.equal(H.run(o, launch).refresh, true); const wait = H.settle(root, ["House", "House_Glass"], "Main.flecs", { every: 30, tries: 60 }); await new Promise((r) => setTimeout(r, 120)); assert.equal(+fs.statSync(lv).mtime, +old, "not before all are there");
  put("Content/assets/old/House_Glass.mesh", "x"); put("Content/assets/old/House_Glass.mesh.hbsource", '{"tool":"building-designer"}'); assert.equal(await wait, true); assert(fs.statSync(lv).mtime > old && get("Content/Main.flecs") === txt); assert.equal(H.run(o, launch).refresh, false);
  // The manifest: what the user changed stays, what is missing comes back, an app that moved is found again.
  put("HyBrazil/building-designer.hybrazil.json", JSON.stringify({ id: "building-designer", name: "Mine", program: "C:/gone/x.exe" })); H.run({ ...o, level: "" }, launch);
  const m = JSON.parse(get("HyBrazil/building-designer.hybrazil.json")); assert(m.name === "Mine" && m.program === launch.program && m.produces[0].import === "mesh");
  console.log("hyperborea: ok");
} finally { fs.rmSync(root, { recursive: true, force: true }); }
})();
