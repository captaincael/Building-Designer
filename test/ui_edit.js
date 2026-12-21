// More of the real app: slabs and holes by clicks, corner handles, box-select, copy between floors, feet and inches,
// the move gizmo, a door dragged along its wall, undo while drawing, a file on the command line. node test/ui_edit.js [dir]
const { _electron: electron } = require("playwright");
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os"), M = require("../app/js/model.js");
(async () => {
  const shots = process.argv[2] || path.join(__dirname, "shots"); fs.mkdirSync(shots, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bd-ui2-")), env = { ...process.env, BD_USER_DATA: path.join(tmp, "ud") }; delete env.ELECTRON_RUN_AS_NODE;
  const P = M.newProject(); P.name = "From file"; const c = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]].map(([x, y]) => ({ x, y })); c.forEach((p, i) => M.addWall(P.floors[0], p, c[(i + 1) % 4])); M.addFloor(P, "above", 0);
  const doc = path.join(tmp, "a house.bldg"); fs.writeFileSync(doc, M.serialize(P));
  const app = await electron.launch({ executablePath: process.env.BD_EXE || require("electron"), args: [...(process.env.BD_EXE ? [] : [path.resolve(__dirname, "..")]), doc], env });
  const w = await app.firstWindow(), errs = []; w.setDefaultTimeout(5000); w.on("pageerror", (e) => errs.push(e.stack)); w.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  try {
    await w.waitForFunction(() => window.BD && BD.V && BD.P.name === "From file");
    const st = (fn, a) => w.evaluate(fn, a), F = (k) => st((k) => BD.P.floors.find((f) => f.id === BD.UI.floor)[k], k), key = (k) => w.keyboard.press(k);
    const move = async (x, y) => w.mouse.move(...(await st(([x, y]) => { const p = BD.toScreen({ x, y }), r = document.querySelector("#plan").getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; }, [x, y])));
    const click = async (x, y, o) => { await move(x, y); await w.mouse.down(o); await w.mouse.up(o); }, dragTo = async (a, b) => { await move(...a); await w.mouse.down(); await move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); await move(...b); await w.mouse.up(); };
    await st(() => { BD.UI.view = { x: 3000, y: 2500, z: 0.06 }; BD.renderAll(); });
    // A corner handle: both walls at it move.
    await click(3000, 0); await dragTo([6000, 0], [7000, -500]); let ws = await F("walls"); assert.deepEqual([ws[0].b, ws[1].a], [{ x: 7000, y: -500 }, { x: 7000, y: -500 }]); await key("Control+z");
    // A door dragged along its wall, and onto another.
    await key("Escape"); await key("d"); await click(2000, 0); await key("Escape"); await dragTo([2000, 0], [4000, 0]); assert(Math.abs((await F("openings"))[0].at - 4000) < 60); await dragTo([4000, 0], [6000, 2000]); assert.equal((await F("openings"))[0].wall, (await F("walls"))[1].id);
    // Undo in the middle of a chain of walls takes back one wall and goes on from the corner before it.
    await key("Escape"); await key("w"); await click(1000, 1000); await click(3000, 1000); await click(3000, 2000); assert.equal((await F("walls")).length, 6); await key("Control+z"); assert.equal((await F("walls")).length, 5); await click(3000, 3000); assert.equal((await F("walls"))[5].a.x, 3000);
    await click(0, 0, { button: "right" }); await key("Escape");
    // Box-select everything, copy it to the floor above.
    await dragTo([-1000, -1000], [7000, 5000]); assert.equal(await st(() => BD.UI.sel.size), 6); await key("Control+c"); await key("PageUp"); await key("Control+v"); ws = await F("walls"); assert.equal(ws.length, 6); assert.equal(ws[0].a.x, 0, "pasted in place"); assert.equal((await F("openings")).length, 1);
    await key("Control+d"); assert.equal((await F("walls")).length, 18, "split where the copy crosses"); await key("Delete"); assert.equal((await F("walls")).length, 6, "and whole again");
    // A balcony and a hole, by clicks; the hole's own corner dragged.
    await key("a"); for (const p of [[1000, 4200], [5000, 4200], [5000, 6000], [1000, 6000]]) await click(...p); await key("Enter");
    await key("h"); for (const p of [[4000, 1500], [5000, 1500], [5000, 2500], [4000, 2500], [4000, 1500]]) await click(...p); assert.deepEqual((await F("areas")).map((a) => [a.hole, a.pts.length]), [[false, 4], [true, 4]]);
    await key("Escape"); await click(4500, 2000); await dragTo([4000, 2500], [3500, 2700]); assert.deepEqual((await F("areas"))[1].pts[3], { x: 3500, y: 2700 });
    await st(() => BD.V.frame()); await w.waitForTimeout(150); await w.screenshot({ path: path.join(shots, "e1_balcony.png") });
    // The 3D gizmo moves a character, in one undo step.
    await key("Escape"); await key("c"); await click(2000, 2500); const u = await st(() => BD.undo.length);
    await st(() => { const g = BD.V.gizmo; g.dispatchEvent({ type: "dragging-changed", value: true }); g.object.position.x += 1; g.dispatchEvent({ type: "objectChange" }); g.dispatchEvent({ type: "dragging-changed", value: false }); });
    assert.equal((await F("refs"))[0].x, 3000); assert.equal(await st(() => BD.undo.length), u + 1);
    await w.click("[data-p='refH:1200']"); assert.equal((await F("refs"))[0].height, 1200);
    // Feet and inches; a wall's typed length moves its neighbour too.
    await key("Escape"); await w.selectOption("#props select >> nth=0", "ft"); await click(3000, 4000); await w.fill("#props [data-i='0']", "22'"); await key("Enter"); await w.waitForTimeout(60);
    ws = await F("walls"); assert(ws.some((x) => Math.abs(M.wallLen(x) - 6705.6) < 0.2)); assert.equal(await st(() => BD.G.plan(BD.P.floors[1]).regions.length), 1, "the room stays closed"); assert.equal(await w.inputValue("#props [data-i='0']"), "22' 0\"");
    await w.waitForTimeout(150); await w.screenshot({ path: path.join(shots, "e2_feet.png") });
    // 2D / 3D alone; help opens and closes.
    await key("Tab"); assert.equal(await st(() => document.querySelector("#main").className), "plan"); await key("Tab"); await key("Tab"); await key("?"); assert(await w.isVisible("#modal table")); await key("Escape"); assert(!(await w.isVisible("#modal")));
    assert.deepEqual(errs.filter((e) => !/WebGL|GPU stall/.test(e)), []); console.log("ui_edit: ok");
  } catch (e) { await w.screenshot({ path: path.join(shots, "e_fail.png") }).catch(() => {}); console.error(e, errs.join("\n")); process.exitCode = 1; }
  await app.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true });
})();
