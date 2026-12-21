// Every mesh format out of the real app, read back by three.js's loaders and, where installed, Blender (BLENDER=path):
// same size, volume, names and colours. Then the Hyperborea dialog, on a temporary project. node test/mesh.js [shots dir] [export dir]
const { _electron: electron } = require("playwright"), assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os"), { execFile } = require("child_process");
const near = (a, b, e, m) => assert(Math.abs(a - b) <= e, `${m}: ${a} is not ${b}`);
(async () => {
  const shots = process.argv[2] || path.join(__dirname, "shots"), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bd-mesh-")), out = process.argv[3] || tmp; fs.mkdirSync(shots, { recursive: true }); fs.mkdirSync(out, { recursive: true });
  const proj = path.join(tmp, "Game"); fs.mkdirSync(path.join(proj, "Content"), { recursive: true }); fs.writeFileSync(path.join(proj, "Game.hbproject"), "name = Game\n"); fs.writeFileSync(path.join(proj, "Content", "Main.flecs"), "// ---- Level ----\n\nSun {\n}\n"); fs.writeFileSync(path.join(tmp, "recent.txt"), path.join(proj, "Game.hbproject"));
  const env = { ...process.env, BD_USER_DATA: path.join(tmp, "ud"), BD_HB_RECENT: path.join(tmp, "recent.txt") }; delete env.ELECTRON_RUN_AS_NODE;
  const exe = process.env.BD_EXE, app = await electron.launch({ executablePath: exe || require("electron"), args: exe ? [] : [path.resolve(__dirname, "..")], env }), w = await app.firstWindow(), errs = [];
  w.setDefaultTimeout(8000); w.on("pageerror", (e) => errs.push(e.stack)); w.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  try {
    await w.waitForFunction(() => window.BD && BD.V);
    // Two floors and a roof, a door and a window, away from the plan's origin; a character for the "references" case.
    await w.evaluate(() => {
      const { M, G } = BD, P = BD.P, f = P.floors[0]; P.name = "Test House";
      const box = (f, x, y, X, Y) => { const c = [{ x, y }, { x: X, y }, { x: X, y: Y }, { x, y: Y }]; c.forEach((p, i) => M.addWall(f, p, c[(i + 1) % 4])); };
      box(f, 10000, 2000, 18000, 8000);
      const w = f.walls[0]; f.openings.push({ id: "o1", wall: w.id, kind: "window", at: 3000, w: 1200, h: 1200, sill: 900 });
      M.duplicateFloor(P, 0); BD.load(M.serialize(P), null);
    });
    await w.evaluate(() => { BD.UI.floor = BD.P.floors[BD.P.floors.length - 1].id; }); await w.keyboard.press("o"); await w.waitForTimeout(200);
    const kinds = ["glb", "gltf", "fbx", "obj", "stl", "ply", "usdz"], files = {};
    for (const k of kinds) {
      const r = await w.evaluate(async (k) => { const r = await BD.V.exportMesh(BD.P, k); return { t: typeof r.data === "string", d: typeof r.data === "string" ? r.data : Array.from(r.data), b: r.beside }; }, k);
      files[k] = path.join(out, "house." + k); if (r.b) { r.d = r.d.replace(r.b.token, "house.mtl"); fs.writeFileSync(path.join(out, "house.mtl"), r.b.data); } fs.writeFileSync(files[k], r.t ? r.d : Buffer.from(r.d));
    }
    // three.js
    const got = await w.evaluate(async () => {
      const T = await import("./vendor/three/build/three.module.js"), { FBXLoader } = await import("./vendor/three/examples/jsm/loaders/FBXLoader.js"), { OBJLoader } = await import("./vendor/three/examples/jsm/loaders/OBJLoader.js"), { GLTFLoader } = await import("./vendor/three/examples/jsm/loaders/GLTFLoader.js");
      const measure = (root, k = 1) => {
        root.updateMatrixWorld(true); const b = new T.Box3(), names = [], cols = {}, a = [0, 1, 2].map(() => new T.Vector3()), n = new T.Vector3(); let vol = 0, bad = 0;
        root.traverse((o) => { if (!o.isMesh) return; names.push(o.name); cols[o.material.name] = [...o.material.color.toArray(), o.material.opacity]; const p = o.geometry.attributes.position, N = o.geometry.attributes.normal, ix = o.geometry.index;
          for (let i = 0; i < (ix ? ix.count : p.count); i += 3) { const j = [0, 1, 2].map((q) => (ix ? ix.getX(i + q) : i + q)); a.forEach((v, q) => { v.fromBufferAttribute(p, j[q]).applyMatrix4(o.matrixWorld).multiplyScalar(k); b.expandByPoint(v); }); vol += a[0].dot(a[1].clone().cross(a[2])) / 6; n.fromBufferAttribute(N, j[0]).transformDirection(o.matrixWorld); if (a[1].clone().sub(a[0]).cross(a[2].clone().sub(a[0])).dot(n) < 0) bad++; } });
        return { lo: b.min.toArray(), hi: b.max.toArray(), vol, bad, names: names.sort(), cols };
      };
      const get = async (k) => (await BD.V.exportMesh(BD.P, k)).data, r = { scene: measure(BD.V.exportScene(BD.P)) };
      r.glb = measure((await new GLTFLoader().parseAsync((await get("glb")).buffer, "")).scene); r.gltf = measure((await new GLTFLoader().parseAsync(await get("gltf"), "")).scene);
      r.fbx = measure(new FBXLoader().parse((await get("fbx")).buffer, ""), 0.01); r.obj = measure(new OBJLoader().parse(await get("obj")));
      const c = await BD.V.exportScene(BD.P, true, true); r.centred = measure(c); return r;
    });
    const S = got.scene, norm = (l) => l.map((x) => x.replace(/[\s_.]+/g, "_").toLowerCase()).sort(); assert(S.vol > 20 && S.hi[1] > 6 && S.names.length >= 5, JSON.stringify(S));
    for (const k of ["glb", "gltf", "fbx", "obj"]) { const g = got[k]; for (let i = 0; i < 3; i++) { near(g.lo[i], S.lo[i], 1e-3, k + " min"); near(g.hi[i], S.hi[i], 1e-3, k + " max"); } near(g.vol, S.vol, 0.01, k + " volume"); assert.equal(g.bad, 0, k + ": normals against the faces"); assert.deepEqual(norm(g.names), norm(S.names), k); }
    for (const [n, c] of Object.entries(S.cols)) got.fbx.cols[n].forEach((x, i) => near(x, c[i], 0.01, "fbx colour of " + n));
    near(got.centred.lo[0], -got.centred.hi[0], 0.002, "centred"); near(got.centred.lo[1], S.lo[1], 1e-6, "ground level kept");
    const stl = fs.readFileSync(files.stl); assert.equal(stl.length, 84 + stl.readUInt32LE(80) * 50);
    const zip = fs.readFileSync(files.usdz); assert.equal((30 + zip.readUInt16LE(26) + zip.readUInt16LE(28)) % 64, 0, "USDZ data is aligned");
    const blender = process.env.BLENDER || ["5.1", "5.0", "4.5", "4.2"].map((v) => `C:/Program Files/Blender Foundation/Blender ${v}/blender.exe`).find((p) => fs.existsSync(p));
    if (!blender) console.log("mesh: Blender not found, its part is skipped");
    else {
      const text = await new Promise((ok, no) => execFile(blender, ["-b", "--factory-startup", "-P", path.join(__dirname, "blender.py"), "--", ...kinds.map((k) => files[k])], { timeout: 90000, maxBuffer: 1e8 }, (e, so, se) => (/RESULT/.test(so) ? ok(so) : no(e || new Error(so + se)))));
      const B = JSON.parse(text.match(/RESULT (.*)/)[1]), want = { lo: [S.lo[0], -S.hi[2], S.lo[1]], hi: [S.hi[0], -S.lo[2], S.hi[1]] }; // Z up
      for (const k of kinds) { const g = B[k]; assert(!g.error, `Blender, ${k}: ${g.error}`); for (let i = 0; i < 3; i++) { near(g.lo[i], want.lo[i], 2e-3, `Blender ${k} min ${i}`); near(g.hi[i], want.hi[i], 2e-3, `Blender ${k} max ${i}`); } near(g.vol, S.vol, 0.05, `Blender ${k} volume`); if (k !== "stl" && k !== "ply") assert.deepEqual(norm(g.names), norm(S.names), "Blender " + k); }
      console.log("mesh: Blender reads", kinds.join(", "), "| colours", JSON.stringify(Object.fromEntries(["glb", "fbx", "obj", "usdz"].map((k) => [k, B[k].mats]))));
    }
    // The dialogs: OBJ with its MTL beside it, then Hyperborea.
    const dst = path.join(tmp, "my house.obj"); await app.evaluate(({ dialog, shell }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); shell.showItemInFolder = () => {}; }, dst);
    await w.keyboard.press("Control+e"); await w.selectOption("#xf", "stl"); assert.equal(await w.inputValue("#xs"), "1000"); await w.selectOption("#xf", "obj"); await w.screenshot({ path: path.join(shots, "m1_export.png") }); await w.click("#modal .primary");
    await w.waitForFunction(() => /Exported/.test(document.body.innerText)); assert(fs.readFileSync(dst, "utf8").includes("mtllib my_house.mtl\n") && fs.existsSync(path.join(tmp, "my_house.mtl")));
    await w.click("[data-act=hyperborea]"); await w.selectOption("#hl", "Main.flecs"); await w.selectOption("#hs", "floors"); await w.waitForFunction(() => /changed Content\/Main/.test(document.querySelector("#hw").innerText.replace(/\s+/g, " "))); await w.waitForTimeout(200); await w.screenshot({ path: path.join(shots, "m2_hyperborea.png") });
    await w.click("#hgo"); await w.waitForFunction(() => /exported to Hyperborea/.test(document.body.innerText));
    const level = fs.readFileSync(path.join(proj, "Content", "Main.flecs"), "utf8"), glbs = fs.readdirSync(path.join(proj, "HyBrazil/building-designer/out")); console.log(level); assert(/prefab Test_House : Class\.Structure/.test(level) && glbs.length >= 4, glbs.join());
    for (const g of glbs) { const b = fs.readFileSync(path.join(proj, "HyBrazil/building-designer/out", g)), j = JSON.parse(b.toString("utf8", 20, 20 + b.readUInt32LE(12))); assert(level.includes(`"${g.replace(".glb", ".mesh")}"`)); assert.equal(j.materials.some((m) => m.name === "Glass"), /_Glass/.test(g), g); }
    await w.click("[data-act=hyperborea]"); await w.waitForFunction(() => /already has the prefab/.test(document.querySelector("#hw").innerText)); assert.equal(await w.inputValue("#hs"), "floors"); await w.keyboard.press("Escape");
    assert.deepEqual(errs.filter((e) => !/WebGL|GPU stall/.test(e)), []); console.log("mesh: ok");
  } catch (e) { await w.screenshot({ path: path.join(shots, "m_fail.png") }).catch(() => {}); console.error(e, errs.join("\n")); process.exitCode = 1; }
  await app.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true });
})();
