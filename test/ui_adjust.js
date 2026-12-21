// Doors, windows, stairs, roofs and characters adjusted on the plan itself. node test/ui_adjust.js [screenshot dir]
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
    const op = async (i = 0) => (await F("openings"))[i], near = (a, b, m) => assert(Math.abs(a - b) < 1, `${m || ""} ${a} for ${b}`), tool = () => st(() => BD.UI.tool), sel = () => st(() => [...BD.UI.sel]), type = async (x, y, v, k = "Enter") => { await click(x, y); assert(await w.isVisible("#dimEdit"), `a length at ${x}, ${y}`); await w.fill("#dimEdit", v); await key(k); assert(!(await w.isVisible("#dimEdit"))); };
    const off = 100 + 12 / 0.06, A = 100 + 26 / 0.06; // where the lengths and the arrows are, out from the wall's middle
    // Dropped and still in the door tool: its ends, itself, its lengths and its arrows, all at once to hand.
    await key("d"); await click(2000, 60); let o = await op(); assert.equal(await tool(), "door"); assert.deepEqual(await sel(), [o.id]); near(o.at - o.w / 2, 1600); near(o.w, 900); assert.equal(o.side, 1); await w.screenshot({ path: path.join(shots, "a1_door.png") });
    await dragTo([2500, 0], [3000, 0]); o = await op(); near(o.w, 1400, "right end"); near(o.at, 2300); await dragTo([1600, 0], [1000, 0]); o = await op(); near(o.w, 2000, "left end"); near(o.at, 2000);
    await w.keyboard.down("Control"); await dragTo([3000, 0], [2500, 0]); await w.keyboard.up("Control"); o = await op(); near(o.w, 1000, "both"); near(o.at, 2000); await key("Control+z"); near((await op()).w, 2000, "one undo a drag"); await key("Control+y");
    await dragTo([2000, 0], [3000, 0]); near((await op()).at, 3000, "moved"); assert.equal((await F("openings")).length, 1, "nothing else placed");
    await type(3000, -off, "0.8"); o = await op(); near(o.w, 800); near(o.at, 3000); await type((o.at - 400) / 2, -off, "1.2"); o = await op(); near(o.at - o.w / 2, 1200, "from the start"); await type((6000 + o.at + 400) / 2, -off, "500mm"); o = await op(); near(6000 - o.at - o.w / 2, 500, "from the end");
    await type(o.at, -off, "2", "Escape"); near((await op()).w, 800, "Esc leaves it"); await type(o.at, -off, "9"); near((await op()).w, 800, "too wide"); await type(o.at, -off, "x"); near((await op()).w, 800);
    // The arrows, on the side it doesn't open to; then F.
    await click(o.at, -(A + 13 / 0.06)); o = await op(); assert.equal(o.side, -1); await click(o.at, A + 13 / 0.06); assert.equal((await op()).side, 1); await click(o.at, -(A + 40 / 0.06)); assert.equal((await op()).hinge, "r"); await move(o.at, 0); await key("f"); assert.equal((await op()).hinge, "l");
    // A click elsewhere places the next; dragged wide, it stops at its neighbour. A click on the first selects it again.
    await click(1000, 60); assert.equal((await F("openings")).length, 2); let q = await op(1); near(q.w, 900, "the tool keeps its own size"); await dragTo([q.at + 450, 0], [5900, 0]); q = await op(1); o = await op(0); near(q.at + q.w / 2, o.at - o.w / 2, "up to the next door"); await click(o.at, 0); assert.deepEqual(await sel(), [o.id]); assert.equal((await F("openings")).length, 2);
    // The bar has the placed one's settings, or the next one's.
    assert.equal(await w.inputValue("#props [data-i='1']"), "0.80 m"); await w.click("#props [data-p=next]"); assert.equal(await w.inputValue("#props [data-i='1']"), "0.90 m"); assert.deepEqual(await sel(), []);
    // A window on an upright wall, and Esc back to select with it still in hand; locked, it has no controls.
    await key("n"); await click(6000, 2000); let n = await op(2); near(n.w, 1200); await key("Escape"); assert.equal(await tool(), "select"); assert.deepEqual(await sel(), [n.id]); await dragTo([6000, n.at + 600], [6000, n.at + 900]); near((await op(2)).w, 1500); await key("Control+z"); await w.screenshot({ path: path.join(shots, "a2_window.png") });
    await st((id) => BD.change(() => { BD.M.find(BD.P.floors[0], id).item.locked = true; }), n.id); const ws0 = await F("walls"); await dragTo([6000, n.at + 600], [6000, n.at + 900]); near((await op(2)).w, 1200, "locked"); assert.deepEqual(await F("walls"), ws0, "nor does its wall take it along"); await dragTo([3000, 4000], [3000, 4500]); assert.notDeepEqual(await F("walls"), ws0, "a wall beside it still moves"); assert.equal((await op(2)).at, n.at); await key("Control+z"); await st((id) => BD.change(() => { delete BD.M.find(BD.P.floors[0], id).item.locked; }, true), n.id);
    // Stairs: sides, lengths and the knob, still in their tool; a character's knob; a roof's side.
    await key("Escape"); await key("s"); await click(3000, 2500); let s0 = (await F("stairs"))[0]; const S = async () => (await F("stairs"))[0]; assert.deepEqual(await sel(), [s0.id]); await w.screenshot({ path: path.join(shots, "a3_stairs.png") });
    await dragTo([s0.x + 500, s0.y], [s0.x + 900, s0.y]); let s = await S(); near(s.w, 1400); near(s.x, s0.x + 200, "the other side stays"); await dragTo([s.x, s.y + 2100], [s.x, s.y + 1800]); s = await S(); near(s.run, 3900); near(s.y - s.run / 2, s0.y - 2100);
    await type(s.x, s.y - s.run / 2 - 200, "1.1"); near((await S()).w, 1100); await type(s.x + 550 + 200, s.y, "4"); near((await S()).run, 4000, "its length, written beside it"); await key("Control+z"); await dragTo([s.x, s.y - s.run / 2 - 34 / 0.06], [s.x + 3000, s.y + 30]); near((await S()).rot, 90); assert.equal((await F("stairs")).length, 1);
    s = await S(); await dragTo([s.x + s.run / 2, s.y], [s.x + s.run / 2 + 300, s.y]); const t = await S(); near(t.run, s.run + 300, "turned"); near(t.x, s.x + 150); near(t.y, s.y);
    // Up through more floors: chosen once, seen and found on each; from there back to where it starts.
    await st(() => BD.change(() => { BD.M.addFloor(BD.P, "above", 1); BD.M.addFloor(BD.P, "above", 2); })); const goes = w.locator("#props label", { hasText: "Goes up to" }).locator("select"), fl = () => st(() => BD.P.floors.findIndex((f) => f.id === BD.UI.floor)), N = () => st(() => BD.P.floors.map((_, i) => BD.G.flights(BD.P, i).length));
    assert.deepEqual(await goes.locator("option").allTextContents(), ["Floor 1", "Floor 2", "Floor 3", "Always the top floor"]); await goes.selectOption({ label: "Floor 2" }); await w.waitForTimeout(60); assert.deepEqual(await N(), [1, 1, 0, 0]); await goes.selectOption("top"); await w.waitForTimeout(60); assert.deepEqual(await N(), [1, 1, 1, 0]); assert.match(await w.textContent("#props .ttl"), /9.00 m, 3 floors/); await w.waitForTimeout(250); await w.screenshot({ path: path.join(shots, "a4_floors.png") });
    await key("Escape"); await key("PageUp"); await key("PageUp"); assert.equal(await fl(), 2); await w.waitForTimeout(100); await w.screenshot({ path: path.join(shots, "a5_upper.png") }); await click(t.x, t.y); assert.match(await w.textContent("#toast"), /start on Ground floor/); await click(t.x, t.y, { clickCount: 2 }); assert.equal(await fl(), 0); assert.deepEqual(await sel(), [s0.id]);
    await st((p) => BD.V.cb.onPick({ part: "stairs", floor: BD.P.floors[2].id, x: p.x, y: p.y, z: 500 }, {}), t); assert.equal(await fl(), 0); assert.deepEqual(await sel(), [s0.id]);
    await key("Escape"); await key("Escape"); await key("c"); await click(1000, 3200); const r = (await F("refs"))[0], R = 1800 * 0.14 * 1.6; await dragTo([r.x, r.y - R - 16 / 0.06], [r.x - 1500, r.y]); near((await F("refs"))[0].rot, 270); await key("Escape");
    await key("o"); const roof = (await F("roofs"))[0], h = await st(() => { const x = BD.P.floors.find((f) => f.id === BD.UI.floor).roofs[0], s = BD.G.roofShape(x); BD.UI.view = { x: x.x, y: x.y, z: 0.04 }; BD.renderAll(); return BD.G.place(x, [{ x: s.x, y: 0 }])[0]; }), c = Math.cos(roof.rot * Math.PI / 180), i = Math.sin(roof.rot * Math.PI / 180);
    await dragTo([h.x, h.y], [h.x + 1000 * c, h.y + 1000 * i]); const r2 = (await F("roofs"))[0]; assert(Math.abs(r2.w - roof.w - 1000) <= 60, `${roof.w} to ${r2.w}`); near(r2.d, roof.d);
    assert.deepEqual(errs.filter((e) => !/WebGL|GPU stall/.test(e)), []); console.log("ui_adjust: ok");
  } catch (e) { await w.screenshot({ path: path.join(shots, "a_fail.png") }).catch(() => {}); console.error(e, errs.join("\n")); process.exitCode = 1; }
  await app.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true });
})();
