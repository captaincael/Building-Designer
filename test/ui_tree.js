// The layer list in the real app: what is drawn in a room nests in it. node test/ui_tree.js [screenshot dir]
const { _electron: electron } = require("playwright"), assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os");
(async () => {
  const shots = process.argv[2] || path.join(__dirname, "shots"), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bd-tree-")), env = { ...process.env, BD_USER_DATA: path.join(tmp, "ud") }; fs.mkdirSync(shots, { recursive: true }); delete env.ELECTRON_RUN_AS_NODE;
  const exe = process.env.BD_EXE, app = await electron.launch({ executablePath: exe || require("electron"), args: exe ? [] : [path.resolve(__dirname, "..")], env }), w = await app.firstWindow(), errs = []; w.setDefaultTimeout(5000); w.on("pageerror", (e) => errs.push(e.stack));
  try {
    await w.waitForFunction(() => window.BD && BD.V); await w.evaluate(() => { BD.UI.view = { x: 4500, y: 3000, z: 0.055 }; BD.renderAll(); });
    const click = async (x, y) => { const p = await w.evaluate(([x, y]) => { const p = BD.toScreen({ x, y }), r = document.querySelector("#plan").getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; }, [x, y]); await w.mouse.move(...p); await w.mouse.down(); await w.mouse.up(); }, key = (k) => w.keyboard.press(k);
    // The list as text: depth by indent, names only.
    const list = () => w.evaluate(() => [...document.querySelectorAll("#layers .node")].map((n) => " ".repeat(+n.dataset.depth - 1) + n.querySelector("b").textContent)), F = () => w.evaluate(() => BD.P.floors.find((f) => f.id === BD.UI.floor)), sel = () => w.evaluate(() => BD.UI.sel.size);
    await key("r"); await click(0, 0); await click(8000, 6000); assert.deepEqual(await list(), ["Unnamed room", " Wall", " Wall", " Wall", " Wall"]);
    await key("w"); await click(5000, 0); await click(5000, 6000); await key("Escape"); await key("Escape");
    await key("d"); await click(5000, 3000); await key("n"); await click(2500, 0); await key("s"); await click(6500, 3000); await key("Escape");
    const l = await list(); assert.equal(l.filter((x) => x === " Door").length, 2, "in both rooms"); assert.equal(l.filter((x) => x === " Window").length, 1); assert.equal(l.filter((x) => x === " Stairs").length, 1); assert.equal(l.filter((x) => x === "Unnamed room").length, 2);
    // Naming by the list.
    const rooms = w.locator("#layers .room"), withStairs = await w.evaluate(() => { let r = -1, out; for (const n of document.querySelectorAll("#layers .node")) { if (n.matches(".room")) r++; if (/Stairs/.test(n.textContent)) out = r; } return out; });
    await rooms.nth(withStairs).locator("b").dblclick(); await w.keyboard.type("Hall"); await key("Enter"); assert.equal((await F()).rooms[0].name, "Hall"); assert((await list()).includes("Hall")); await key("Escape");
    // A closet in the other room nests in it.
    await key("r"); await click(1500, 2500); await click(3500, 4500); await key("Escape"); assert((await list()).includes(" Unnamed room"), "a room in a room"); assert((await list()).includes("  Wall"));
    // A row selects; a room's row selects what is in it, Shift adds; closing hides, and drawing in it opens it again.
    await w.locator("#layers .node", { hasText: "Window" }).click(); assert.equal(await sel(), 1); assert.equal(await w.locator("#layers .node.on").count(), 1);
    const hall = w.locator("#layers .room", { hasText: "Hall" }); await hall.locator("b").click(); const n = await sel(); assert(n >= 6, "Hall: " + n); await w.screenshot({ path: path.join(shots, "t1_tree.png") });
    await w.locator("#layers .node", { hasText: "Window" }).click({ modifiers: ["Shift"] }); assert.equal(await sel(), n + 1); await key("Escape");
    await hall.locator(".tw").click(); assert(!(await list()).includes(" Stairs")); await key("c"); await click(7500, 700); assert((await list()).some((x) => x === " Character")); assert((await list()).includes(" Stairs"));
    // Another floor: this one closes, and a row of it brings it back.
    await w.click("[data-act=addFloor]"); assert.deepEqual(await list(), []); await w.locator("#layers .layer", { hasText: "Ground floor" }).locator(".tw").click(); assert((await list()).includes("Hall")); await w.locator("#layers .node", { hasText: "Stairs" }).click(); assert.equal((await F()).name, "Ground floor"); assert.equal(await sel(), 1);
    await key("Delete"); assert(!(await list()).includes(" Stairs")); await key("Control+z"); assert((await list()).includes(" Stairs"));
    // Hide and lock. The plan, the 3D view, the export and the pointer leave out what is hidden.
    const row = (t) => w.locator("#layers .node", { hasText: t }).first(), flag = async (r, k) => { await r.hover(); await r.locator(`[data-f=${k}]`).click(); }, names = () => w.evaluate(() => { const n = []; BD.V.exportScene(BD.P).traverse((o) => o.isMesh && n.push(o.name)); return n.join(); }), toast = () => w.evaluate(() => document.querySelector("#toast").textContent);
    const drag = async (a, b) => { const q = await w.evaluate((l) => l.map(([x, y]) => { const p = BD.toScreen({ x, y }), r = document.querySelector("#plan").getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; }), [a, b]); await w.mouse.move(...q[0]); await w.mouse.down(); await w.mouse.move(...q[1], { steps: 4 }); await w.mouse.up(); };
    await key("Escape"); await key("v"); assert(/Stairs/.test(await names())); await flag(row("Stairs"), "hidden"); assert(!/Stairs/.test(await names())); assert.equal(await row("Stairs").evaluate((e) => e.classList.contains("off")), true);
    await click(6500, 4200); assert.equal(await sel(), 0, "a hidden part can't be clicked"); await key("Control+z"); assert(/Stairs/.test(await names()));
    await flag(row("Stairs"), "locked"); const st0 = (await F()).stairs[0]; await drag([6500, 4200], [6000, 4200]); assert.deepEqual((await F()).stairs[0], st0); assert(/Locked/.test(await toast())); assert(await w.isDisabled("#props [data-p=del]"));
    await key("Delete"); assert.equal((await F()).stairs.length, 1); assert(/Stairs is locked/.test(await toast())); await key("ArrowLeft"); assert.deepEqual((await F()).stairs[0], st0); await flag(row("Stairs"), "locked"); await key("ArrowLeft"); assert.equal((await F()).stairs[0].x, st0.x - 100); await key("Control+z");
    // A locked room: nothing in it moves, also not by a neighbour's wall; nothing is added; the rest can still be edited.
    await key("Escape"); await flag(hall, "locked"); const f0 = await F(); await w.screenshot({ path: path.join(shots, "t2_locked.png") }); await drag([5000, 1000], [4600, 1000]); assert.deepEqual((await F()).walls, f0.walls); await key("Escape");
    await key("c"); await click(7000, 5000); assert.equal((await F()).refs.length, f0.refs.length); assert(/locked/.test(await toast())); await key("d"); await click(8000, 1500); assert.equal((await F()).openings.length, f0.openings.length);
    await key("n"); await click(0, 3000); await key("Escape"); assert.equal((await F()).openings.length, f0.openings.length + 1, "the other room is free"); await flag(hall, "locked");
    // Hiding the unnamed room: its own walls go, the shared one stays, the closet goes too; showing it leaves no mark behind.
    const free = row("Unnamed room"), marks = (await F()).rooms.length, on = () => w.evaluate(() => BD.G.shown(BD.P.floors.find((f) => f.id === BD.UI.floor)).walls.length), n0 = await on(); await flag(free, "hidden"); assert((await on()) <= n0 - 5, `${await on()} of ${n0}`); assert.equal((await F()).rooms.length, marks + 1); await w.waitForTimeout(150); await w.screenshot({ path: path.join(shots, "t3_hidden.png") });
    const saved = await w.evaluate(() => { const t = BD.M.serialize(BD.P); return t === BD.M.serialize(BD.M.parse(t)) && /"hidden": true/.test(t); }); assert(saved); await flag(row("Unnamed room"), "hidden"); assert.equal(await on(), n0); assert.equal((await F()).rooms.length, marks);
    // Walls are split at the partition: with Hall locked, the other room's piece of the outer wall still takes a window; the partition slides and types.
    const len = async () => (await F()).walls.length, W = await len(); await key("Escape"); await flag(hall, "locked"); const o1 = (await F()).openings.length; await key("n"); await click(1500, 6000); assert.equal((await F()).openings.length, o1 + 1, "next to a locked room"); await key("Escape"); await key("Escape"); await flag(hall, "locked");
    await drag([5000, 1000], [4500, 1000]); assert.equal(await len(), W); assert((await F()).walls.some((x) => x.a.x === 0 && x.b.x === 4500 || x.b.x === 0 && x.a.x === 4500), "the split goes along"); await key("Control+z");
    await click(3800, 0); assert.equal(await sel(), 1); const at = await w.evaluate(() => { const x = BD.M.find(BD.P.floors[0], [...BD.UI.sel][0]).item; return [x.a.x, x.b.x]; }); assert.deepEqual(at, [0, 5000]); await w.fill("#props [data-i='0']", "4.6"); await key("Enter"); await w.waitForTimeout(60);
    assert.deepEqual(await w.evaluate(() => { const f = BD.P.floors[0], x = f.walls.find((y) => y.a.x === 4600 && y.b.x === 4600); return x && [x.a.y, x.b.y].sort(); }), [0, 6000], "the partition moved, upright"); await key("Control+z"); await key("Escape");
    await click(5000, 1000); await key("Delete"); assert.equal(await len(), W - 3, "outer walls whole again"); await key("Control+z"); assert.equal(await len(), W);
    // Height of several walls at once: set, mixed, and back to the floor's.
    const hs = async (n) => (await F()).walls.filter((x) => x.h === n).length, field = w.locator("#props label", { hasText: "Height" }).locator("input"), setH = async (v) => { await field.fill(v); await key("Enter"); await w.waitForTimeout(60); };
    await key("Escape"); await hall.locator("b").click(); assert.equal(await field.inputValue(), ""); assert(/floor/.test(await field.getAttribute("placeholder"))); await setH("2.2"); assert.equal(await hs(2200), 4); assert.equal(await field.inputValue(), "2.20 m"); await w.screenshot({ path: path.join(shots, "t4_height.png") });
    await key("Escape"); await key("Control+a"); assert.equal(await field.getAttribute("placeholder"), "mixed"); assert.equal(await hs(2200), 4); await w.click("#props [data-p=floorH]"); assert.equal(await hs(null), await len()); await key("Control+z"); assert.equal(await hs(2200), 4);
    await hall.locator("b").click(); await setH(""); assert.equal(await hs(null), await len());
    assert.deepEqual(errs, []); console.log("ui_tree: ok");
  } catch (e) { await w.screenshot({ path: path.join(shots, "t_fail.png") }).catch(() => {}); console.error(e, errs.join("\n")); process.exitCode = 1; }
  await app.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true });
})();
