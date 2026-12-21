// Roofs in the app: fitted to an L-shaped house, every kind chosen from the list and the pictures, picked in 3D. node test/ui_roof.js [screenshot dir]
const { _electron: electron } = require("playwright");
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os"), M = require("../app/js/model.js");
(async () => {
  const shots = process.argv[2] || path.join(__dirname, "shots"); fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bd-ui5-")), env = { ...process.env, BD_USER_DATA: path.join(tmp, "ud") }; delete env.ELECTRON_RUN_AS_NODE;
  const P = M.newProject(), L = [[0, 0], [12000, 0], [12000, 6000], [4500, 6000], [4500, 11000], [0, 11000]].map(([x, y]) => ({ x, y })); L.forEach((p, i) => M.addWall(P.floors[0], p, L[(i + 1) % 6]));
  const doc = path.join(tmp, "house.bldg"); fs.writeFileSync(doc, M.serialize(P));
  const app = await electron.launch({ executablePath: process.env.BD_EXE || require("electron"), args: [...(process.env.BD_EXE ? [] : [path.resolve(__dirname, "..")]), doc], env });
  const w = await app.firstWindow(), errs = []; w.setDefaultTimeout(5000); w.on("pageerror", (e) => errs.push(e.stack)); w.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  try {
    await w.waitForFunction(() => window.BD && BD.V && BD.P.floors[0].walls.length === 6);
    const st = (fn, a) => w.evaluate(fn, a), key = (k) => w.keyboard.press(k), roofs = () => st(() => BD.P.floors.find((f) => f.roof).roofs), sel = () => st(() => BD.UI.sel.size), type = w.locator("#props label", { hasText: "Type" }).locator("select"), field = (n) => w.locator("#props label", { hasText: n }).locator("input").first();
    const shot = async (n) => { await w.evaluate(() => { BD.V.auto = true; BD.V.frame(); }); await w.waitForTimeout(250); await w.screenshot({ path: path.join(shots, n + ".png") }); }, set = async (n, v) => { await field(n).fill(v); await key("Enter"); await w.waitForTimeout(60); };
    await key("o"); assert.equal((await roofs()).length, 2); assert.equal(await sel(), 2); assert.equal(await type.inputValue(), "gable"); await shot("r1_gable");
    assert.deepEqual(await type.locator("optgroup").evaluateAll((l) => l.map((g) => [g.label, g.children.length])), [["Residential", 13], ["Industrial", 6]]);
    // Both wings at once; another kind keeps what was set and is fitted its own way; fitting again keeps the kind.
    await set("Overhang", "0.6"); assert((await roofs()).every((r) => r.overhang === 600)); await set("Overhang", "0.4"); await set("Pitch", "42"); await type.selectOption("hip"); await w.waitForTimeout(60); let r = await roofs(); assert.equal(r.length, 2); assert(r.every((x) => x.shape === "hip" && x.pitch === 42)); await shot("r2_hip");
    await key("o"); assert((await roofs()).every((x) => x.shape === "hip" && x.pitch === 42)); assert.equal((await roofs()).length, 2);
    // By picture: one box for a kind that has no wings, and back; one undo.
    await w.click("#props [data-p=roofs]"); await w.waitForTimeout(200); await w.screenshot({ path: path.join(shots, "r3_pictures.png") }); assert.equal(await w.locator("#modal .roofs canvas").count(), 19); assert(await st(() => { const m = document.querySelector("#modal"); return m.scrollHeight <= m.clientHeight && m.scrollWidth <= m.clientWidth && [...m.querySelectorAll(".roofs button")].every((b) => b.getBoundingClientRect().right <= m.getBoundingClientRect().right - 17); }), "it fits its dialog");
    assert(await st(() => [...document.querySelectorAll("#modal canvas")].every((c) => c.getContext("2d").getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 3 && v).length > 4000)), "every picture is drawn"); await w.click("#modal [data-m=sawtooth]"); await w.waitForTimeout(80); assert.deepEqual((await roofs()).map((x) => [x.shape, x.pitch]), [["sawtooth", 25]]); assert.equal(await sel(), 1);
    await set("Teeth", "6"); assert.equal((await roofs())[0].bays, 6); await shot("r4_sawtooth"); await key("Control+z"); await key("Control+z"); assert.equal((await roofs()).length, 2);
    // One of the two by itself.
    await key("Escape"); await w.click('.layer:has-text("Roof")'); await st(() => { BD.UI.sel = new Set([BD.P.floors.find((f) => f.roof).roofs[1].id]); BD.renderAll(); }); await type.selectOption("dutch"); await w.waitForTimeout(60); assert.deepEqual((await roofs()).map((x) => x.shape), ["hip", "dutch"]); await key("Control+z");
    // Its gable wall, clicked in 3D, selects the roof.
    await key("Escape"); await key("o"); await type.selectOption("gable"); await w.waitForTimeout(60); await st(() => { const f = BD.P.floors.find((x) => x.roof); BD.V.cb.onPick({ part: "walls", floor: f.id, x: 12100, y: 3000, z: 800 }, {}); }); assert.equal(await sel(), 1); assert.deepEqual(await st(() => [...BD.UI.sel]), [(await roofs())[0].id]);
    // Every kind on a plain hall, drawn in the plan and in 3D, saved and read.
    for (const shape of Object.keys(M.ROOFS)) await st((s) => { const f = BD.P.floors.find((x) => x.roof); BD.change(() => { f.roofs = [{ id: "one", x: 6000, y: 4000, rot: 0, w: 14000, d: 9000, t: 200, z: 0, shape: s, ...BD.M.roofMeasures(s) }]; }); if (BD.M.serialize(BD.M.parse(BD.M.serialize(BD.P))) !== BD.M.serialize(BD.P)) throw new Error(s); }, shape);
    await st(() => BD.change(() => { const f = BD.P.floors.find((x) => x.roof); BD.P.floors[0].walls = []; BD.P.floors[0].openings = []; f.roofs = Object.keys(BD.M.ROOFS).map((s, i) => ({ id: "k" + i, x: (i % 5) * 13000, y: Math.floor(i / 5) * 11000, rot: 0, w: 9000, d: 6500, t: 200, z: 0, shape: s, ...BD.M.roofMeasures(s) })); BD.UI.sel.clear(); BD.UI.floor = f.id; })); await w.click("[data-act=framePlan]"); await shot("r5_all");
    assert.deepEqual(errs.filter((e) => !/WebGL|GPU stall/.test(e)), []); console.log("ui_roof: ok");
  } catch (e) { await w.screenshot({ path: path.join(shots, "r_fail.png") }).catch(() => {}); console.error(e, errs.join("\n")); process.exitCode = 1; }
  await app.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true });
})();
