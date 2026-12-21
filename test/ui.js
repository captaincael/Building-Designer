// Drives the real app (Electron + Playwright), off the screen and with its own profile: draws a house, stacks floors,
// roof, characters, export, save and reload. npm i --no-save playwright && node test/ui.js [screenshot dir]
const { _electron: electron } = require("playwright");
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os");
(async () => {
  const shots = process.argv[2] || path.join(__dirname, "shots"); fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bd-ui-"));
  const env = { ...process.env, BD_USER_DATA: path.join(tmp, "ud") }; delete env.ELECTRON_RUN_AS_NODE;
  const launch = () => electron.launch({ executablePath: require("electron"), args: [path.resolve(__dirname, "..")], env });
  let app = await launch(), w = await app.firstWindow(); const errs = [];
  const listen = () => { w.setDefaultTimeout(5000); w.on("pageerror", (e) => errs.push(e.stack)); w.on("console", (m) => m.type() === "error" && errs.push(m.text())); };
  listen();
  try {
    await w.waitForFunction(() => window.BD && BD.V);
    const shot = async (n) => { await w.waitForTimeout(150); await w.screenshot({ path: path.join(shots, n + ".png") }); };
    const st = (fn, a) => w.evaluate(fn, a), F = (k) => st((k) => BD.P.floors.find((f) => f.id === BD.UI.floor)[k], k);
    const pos = (x, y) => st(([x, y]) => { const p = BD.toScreen({ x, y }), r = document.querySelector("#plan").getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; }, [x, y]);
    const move = async (x, y) => w.mouse.move(...(await pos(x, y))), click = async (x, y) => { await move(x, y); await w.mouse.down(); await w.mouse.up(); };
    const dragTo = async (a, b) => { await move(...a); await w.mouse.down(); await move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); await move(...b); await w.mouse.up(); };
    const key = (k) => w.keyboard.press(k);
    await st(() => { BD.UI.view = { x: 4500, y: 3000, z: 0.055 }; BD.renderAll(); });

    // Draw: a room box, a wall by clicks and one by a typed length, a second box sharing a wall.
    await key("r"); await click(0, 0); await click(6000, 6000); assert.equal((await F("walls")).length, 4);
    await click(6000, 0); await move(8000, 3000); await w.keyboard.type("4x3.5"); await shot("1_drawing"); await key("Enter");
    assert.equal((await F("walls")).length, 8, "the shared wall isn't doubled, but split where the new room ends");
    await key("w"); await click(0, 3500); await move(3000, 3500); await w.keyboard.type("6"); await key("Enter"); await key("Escape");
    const part = (l) => l.find((x) => x.a.y === 3500 && x.b.y === 3500 && x.a.x === 0); let ws = await F("walls"); assert.equal(ws.length, 10); assert.deepEqual(part(ws).b, { x: 6000, y: 3500 });
    assert.equal(await st(() => BD.G.plan(BD.P.floors[0]).regions.length), 3);
    // Doors and windows; one that doesn't fit is refused.
    await key("d"); await click(1500, 6000); await click(3000, 3500); await click(6000, 1700); await click(3000, 3500);
    assert.equal((await F("openings")).length, 3, "a door over a door is refused");
    await key("n"); for (const [x, y] of [[3000, 0], [0, 1700], [8000, 0], [4500, 6000]]) await click(x, y);
    assert.equal((await F("openings")).length, 7);
    // Room name, with its field ready to type in.
    await key("t"); await click(1500, 1500); await w.keyboard.type("Kitchen"); await key("Enter"); assert.equal((await F("rooms"))[0].name, "Kitchen");
    // Move a wall by dragging: joined walls follow; undo puts it back; a wall's length by its field.
    await key("Escape"); const before = await st(() => BD.M.serialize(BD.P));
    await dragTo([10000, 1500], [11000, 1500]); ws = await F("walls"); assert(ws.some((x) => x.b.x === 11000 && x.a.y === 0 && x.b.y === 0), "neighbours stretch");
    await key("Control+z"); assert.equal(await st(() => BD.M.serialize(BD.P)), before);
    await click(4500, 3500); await w.fill("#props [data-i='1']", "120mm"); await key("Enter"); await w.waitForTimeout(50); assert.equal(part(await F("walls")).t, 120);
    // Stairs, a character, a floor over it all, a basement and the roof.
    await key("Escape"); await key("s"); await key("["); await click(3000, 4700); assert.equal((await F("stairs")).length, 1);
    await key("c"); await click(2000, 2000); assert.equal((await F("refs")).length, 1); await shot("2_ground");
    await w.click("[data-act=dupFloor]"); assert.equal((await F("walls")).length, 10);
    await st(() => BD.change(() => { const f = BD.P.floors[1]; f.name = "First floor"; f.stairs = []; f.areas.push({ id: "balc", hole: false, pts: BD.G.rect(6100, 3600, 9000, 5500) }); f.openings = f.openings.filter((o) => o.kind === "window"); }));
    await w.click("[data-act=addBasement]"); await key("r"); await click(0, 0); await click(6000, 6000); await key("PageUp"); await key("PageUp");
    await key("o"); const names = await st(() => BD.P.floors.map((f) => f.name)); assert.deepEqual(names, ["Basement", "Ground floor", "First floor", "Roof"]);
    assert.equal((await F("roofs")).length, 2, "one for each part of the L"); await key("Escape"); await w.click("[data-act=frame3d]"); await shot("3_building");
    // Layers: hide, lock, reorder by dragging, rename.
    const layer = (n) => w.locator("#layers .layer", { hasText: n });
    await layer("Roof").locator("[data-l=visible]").click(); await layer("First floor").click(); await layer("First floor").locator("[data-l=locked]").click();
    await key("w"); await click(1000, 1000); await click(2000, 1000); assert.equal((await F("walls")).length, 10, "a locked floor isn't drawn on"); await key("Escape");
    await layer("First floor").locator("[data-l=locked]").click();
    await layer("Basement").dragTo(layer("First floor"), { targetPosition: { x: 60, y: 3 } }); assert.deepEqual(await st(() => BD.P.floors.map((f) => f.name)), ["Ground floor", "First floor", "Basement", "Roof"]);
    await key("Control+z"); await layer("First floor").dblclick(); await w.fill("#rename", "Bedrooms"); await key("Enter"); assert.equal(await F("name"), "Bedrooms");
    // Looking inside: section of the ground floor, explode, top view.
    await layer("Ground floor").click(); await w.click("[data-mode=cut]"); await w.click("[data-act=frame3d]"); await shot("4_section");
    await w.click("[data-mode=all]"); await layer("Roof").locator("[data-l=visible]").click();
    await st(() => { const r = document.querySelector("#explode"); r.value = 40; r.dispatchEvent(new Event("input")); BD.V.frame(); }); await shot("5_explode");
    await st(() => { const r = document.querySelector("#explode"); r.value = 0; r.dispatchEvent(new Event("input")); });
    // Picking in 3D selects on the plan: a ray through the middle of the ground floor's front wall.
    const picked = await st(() => { BD.UI.sel.clear(); BD.V.cb.onPick({ part: "walls", floor: BD.P.floors[1].id, x: 5000, y: 6050, z: 1000 }, {}); return [...BD.UI.sel].map((id) => BD.M.find(BD.P.floors[1], id).item.a.y); }); assert.deepEqual(picked, [6000]);
    { const b = await w.locator("#vhost canvas").boundingBox(); await w.click("[data-act=viewTop]"); await key("Escape"); await w.mouse.click(b.x + b.width / 2, b.y + b.height / 2); assert.equal(await F("name"), "Roof", "a click from above meets the roof"); assert.equal(await st(() => BD.UI.sel.size), 1); }
    // Walking: forward until a wall stops it; down the stairs is by what is underfoot.
    await layer("Ground floor").click(); await w.click("[data-act=walk]"); const eye = () => st(() => BD.V.camera.position.toArray()); await w.waitForTimeout(200);
    const e0 = await eye(); assert(Math.abs(e0[1] - 1.656) < 0.02, "at eye height " + e0[1]); await shot("6_walk");
    await w.keyboard.down("w"); await w.waitForTimeout(1500); await w.keyboard.up("w"); const e1 = await eye(); assert(e1[2] < e0[2] - 0.5 && e1[2] > 0.3, `walked and stopped at the wall: ${e0[2]} -> ${e1[2]}`); await key("Escape"); assert.equal(await st(() => !!BD.V.walking), false);

    // Up the stairs, through the slab, onto the floor above.
    await st(() => BD.V.walk(true, { floor: 1, x: 5400, y: 4700, z: 0, rot: 270, height: 1800 })); await w.keyboard.down("w"); await w.waitForTimeout(3000); await w.keyboard.up("w");
    const e2 = await eye(); assert(Math.abs(e2[1] - 4.656) < 0.02 && e2[0] < 0.9, "upstairs: " + e2); await key("Escape");

    // Export: GLB with a node per floor at its height, read back as a scale reference; OBJ; the plan as PNG.
    const glb = Buffer.from(await st(async () => Array.from(await (await BD.V.exportMesh(BD.P, "glb", { refs: true })).data))), file = path.join(tmp, "house.glb"); fs.writeFileSync(file, glb);
    assert.equal(glb.toString("ascii", 0, 4), "glTF"); const j = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    for (const [n, y] of [["Basement", -2.8], ["Bedrooms", 3], ["Roof", 6]]) assert(Math.abs((j.nodes.find((x) => x.name === n).translation || [0, 0, 0])[1] - y) < 1e-6, n);
    assert(j.nodes.some((x) => /Ground floor Walls/.test(x.name))); assert(j.nodes.some((x) => x.name === "Character"));
    assert((await st(() => BD.V.exportMesh(BD.P, "obj").then((r) => r.data))).includes("\nf "));
    fs.writeFileSync(path.join(shots, "7_plan.png"), Buffer.from(await st(() => Array.from(BD.planPng()))));
    await st((p) => BD.importMesh(p), file); await w.waitForFunction(() => document.querySelector("#props input[placeholder]:not([placeholder=''])")?.placeholder.startsWith("1")); await st(() => BD.change(() => { const f = BD.P.floors[1], r = f.refs.find((x) => x.kind === "mesh"); r.height = 1000; r.x = 9000; r.y = 1500; })); await shot("8_mesh");
    await st((p) => BD.importMesh(p + ".missing.glb"), file); await w.waitForFunction(() => /1 error/.test(document.querySelector("#probBar").textContent)); await key("Delete");

    // Save through the dialog, then open the app again: the session comes back.
    const doc = path.join(tmp, "house.bldg"); await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, doc);
    await key("Control+s"); await w.waitForFunction(() => !BD.UI.dirty && BD.UI.filePath); const saved = fs.readFileSync(doc, "utf8"); assert.equal(saved, await st(() => BD.M.serialize(BD.P)));
    await w.waitForTimeout(500); await app.close(); app = await launch(); w = await app.firstWindow(); listen(); await w.waitForFunction(() => window.BD && BD.V);
    assert.equal(await w.evaluate(() => BD.M.serialize(BD.P)), saved); assert.equal(await w.evaluate(() => BD.UI.filePath), doc);
    await w.waitForTimeout(600); await w.screenshot({ path: path.join(shots, "9_reopened.png") });
    const real = errs.filter((e) => !/WebGL|GPU stall/.test(e)); assert.deepEqual(real, [], "page errors");
    console.log("ui: ok, screenshots in", shots);
  } catch (e) { await w.screenshot({ path: path.join(shots, "fail.png") }).catch(() => {}); console.error(e, errs.length ? "\nPAGE ERRORS:\n" + errs.join("\n") : ""); process.exitCode = 1; }
  await app.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true });
})();
