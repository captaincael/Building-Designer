// Application controller: the 2D planner, the floor layers, properties, problems, files and export; drives the 3D view.
"use strict";
const M = window.Model, G = window.Geom;
const NATIVE = window.native || null;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let P = M.newProject(), V = null; // the project, the 3D viewer (once its module has loaded)
const UI = {
  floor: P.floors[0].id, sel: new Set(), tool: "select", view: { x: 0, y: 0, z: 0.06 }, // view: the plan point at the middle, px per mm
  mode: "all", onion: "below", layout: "split", split: 0.5, spread: 0, filePath: null, dirty: false, probOpen: false, renaming: null, open: {}, // open: what was opened or closed in the layer list, by floor id or room key
  // What each tool draws next.
  defs: { wallT: 200, opening: { door: { w: 900, h: 2100, sill: 0 }, double: { w: 1600, h: 2100, sill: 0 }, window: { w: 1200, h: 1200, sill: 900 }, opening: { w: 1200, h: 2100, sill: 0 } }, openKind: "door",
    stair: { kind: "straight", w: 1000, run: 4200, rot: 0 }, ref: { height: 1800, rot: 0 }, roof: "gable" },
};
const TOOLS = [
  ["select", "Select", "V", "Click to select, drag to move, drag on empty space to box-select. Shift adds. [ and ] turn stairs, roofs and characters."],
  ["wall", "Wall", "W", "Click corner after corner; Enter, Esc or right-click ends. Type a length (3.5, 250mm, 12'6\") then Enter. Shift: 45° steps. Alt: no snapping."],
  ["rect", "Room box", "R", "Click two opposite corners, or drag: four walls. Type a size (5x4) then Enter."],
  ["door", "Door", "D", "Click on a wall. The side the pointer is on is the side it opens to; F flips the hinge. Then drag its ends or itself, click a length to type it, or click its arrows to flip it."],
  ["window", "Window", "N", "Click on a wall. Then drag its ends or itself, or click a length to type it."],
  ["stair", "Stairs", "S", "Click to place; [ and ] turn it. It climbs to the floor above, or as far as 'Goes up to' says, and opens the slabs on its way. Then drag its sides, or the knob to turn it."],
  ["area", "Slab", "A", "Click the corners of a floor area outside the walls (a balcony, a terrace); Enter or the first corner closes it."],
  ["hole", "Hole", "H", "Click the corners of an opening in this floor's slab (a shaft, a double-height space); Enter closes it."],
  ["room", "Room name", "T", "Click inside a room to name it."],
  ["ref", "Character", "C", "Click to stand a scale character on this floor."],
];
const undo = [], redo = [];
let D = null; // what is being drawn: { pts, typed }
let drag = null, hover = null, mouse = null, ghost = null, snapMark = null, spaceDown = false;
const missing = new Set(), meshInfo = new Map();

const idx = () => Math.max(0, P.floors.findIndex((f) => f.id === UI.floor));
const floor = () => P.floors[idx()];
const len = (v) => M.fmtLen(v, P.units);
const selItems = () => [...UI.sel].map((id) => M.find(floor(), id)).filter(Boolean);
const one = () => { const s = selItems(); return s.length === 1 ? s[0] : null; };

// ---------------------------------------------------------------- history & persistence
function snapshot() { return M.serialize(P); }
function pushUndo(before) { undo.push(before); if (undo.length > 200) undo.shift(); redo.length = 0; }
// Every edit goes through change (or ends in endDrag), and there it is taken back if it altered something locked, or added
// something to a locked room. `free`: for hiding and locking itself.
function locks() {
  const out = []; for (const f of P.floors) { const s = G.state(f); if (s.locked.size) out.push({ id: f.id, all: new Set(M.LISTS.flatMap((l) => f[l].map((x) => x.id))), was: new Map([...s.locked].map((id) => [id, asText(f, id)])) }); }
  return out;
}
// What a locked part is and where it stands. A door or window goes by its place on the plan (its two ends, and the way it
// opens): it is moved when its wall is, and isn't when its wall is only split or joined.
const asText = (f, id) => {
  const x = M.find(f, id); if (!x) return { t: "", pts: [] }; if (x.list !== "openings") return { t: JSON.stringify({ ...x.item, hidden: 0, locked: 0 }), pts: [] };
  const o = x.item, w = f.walls.find((y) => y.id === o.wall), d = M.wallDir(w), k = o.hinge === "r" ? 1 : -1, p = M.along(w, o.at + (k * o.w) / 2);
  return { t: JSON.stringify({ ...o, wall: 0, at: 0, side: 0, hinge: 0, hidden: 0, locked: 0 }), pts: [p, M.along(w, o.at - (k * o.w) / 2), { x: p.x - d.y * o.side * 1000, y: p.y + d.x * o.side * 1000 }] };
};
const alike = (a, b) => a.t === b.t && a.pts.length === b.pts.length && a.pts.every((p, i) => M.dist(p, b.pts[i]) < 1);
function refused(before, was, sel = UI.sel) {
  let name = null;
  for (const o of was) {
    const f = P.floors.find((x) => x.id === o.id); if (!f) continue; // its floor was deleted, on purpose
    for (const [id, t] of o.was) if (!alike(asText(f, id), t)) name = name || M.find(M.parse(before).floors.find((x) => x.id === o.id), id);
    for (const id of G.state(f).locked) if (!o.all.has(id) && !M.find(f, id).item.locked) name = name || { room: true };
  }
  if (!name) return false;
  P = M.parse(before); UI.sel = sel; tidyUi(); toast(name.room ? "That room or wall is locked." : `Not changed: ${itemRow(name)[1]} is locked.`, true); return true;
}
// After each edit walls are split where others meet them, and joined where that has ended (M.mend).
const allJoints = () => new Map(P.floors.map((f) => [f.id, M.joints(f)]));
function mendAll(was) {
  for (const f of P.floors) { const now = M.mend(f, was && was.get(f.id), G.state(f).locked); if (f.id === UI.floor) for (const [old, ids] of now) if (UI.sel.delete(old)) ids.forEach((id) => UI.sel.add(id)); }
}
function change(fn, free) { const before = snapshot(), was = free ? [] : locks(), joined = allJoints(), sel = new Set(UI.sel); const r = fn(); if (snapshot() !== before) mendAll(joined); if (snapshot() !== before && !refused(before, was, sel)) { pushUndo(before); markDirty(); } renderAll(); return r; }
function restore(text) { P = M.parse(text); tidyUi(); markDirty(); renderAll(); }
function tidyUi() {
  if (!P.floors.some((f) => f.id === UI.floor)) UI.floor = P.floors[M.groundIndex(P)].id;
  UI.sel = new Set([...UI.sel].filter((id) => M.find(floor(), id)));
}
function cancelLive() { if (drag && drag.before) { P = M.parse(drag.before); tidyUi(); } drag = null; D = null; }
function doUndo() { if (drag) { cancelLive(); return renderAll(); } if (D) { D.typed = ""; const wall = UI.tool === "wall" && D.pts.length > 1; D.pts.pop(); if (!D.pts.length) D = null; if (!wall) return renderPlan(); } if (undo.length) { redo.push(snapshot()); restore(undo.pop()); } }
function doRedo() { if (redo.length && !drag) { undo.push(snapshot()); restore(redo.pop()); } }
function markDirty(d = true) { UI.dirty = d; NATIVE && NATIVE.setDirty(d); renderTitle(); queueAutosave(); }
let autosaveT = 0;
function queueAutosave() { clearTimeout(autosaveT); autosaveT = setTimeout(saveSession, 400); }
function saveSession() {
  try { localStorage.setItem("session", JSON.stringify({ P: snapshot(), filePath: UI.filePath, dirty: UI.dirty, floor: UI.floor, view: UI.view, mode: UI.mode, onion: UI.onion, layout: UI.layout, split: UI.split, open: UI.open })); } catch (e) { /* full */ }
}
const fileName = () => (UI.filePath ? UI.filePath.split(/[\\/]/).pop() : "Untitled.bldg");
function renderTitle() {
  $("#docname").textContent = (UI.dirty ? "● " : "") + fileName();
  NATIVE && NATIVE.setTitle(`${fileName()}${UI.dirty ? " *" : ""} - Building Designer`);
}
function toast(msg, bad) {
  const el = $("#toast"); el.textContent = msg; el.className = bad ? "bad" : ""; clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.add("hidden"), 3200);
}
function editable() {
  const f = floor();
  if (f.locked) { toast(`${f.name} is locked.`, true); return false; }
  if (!f.visible) { toast(`${f.name} is hidden; show it to edit it.`, true); return false; }
  return true;
}

// ---------------------------------------------------------------- rendering
let frameT = 0;
function renderAll() { renderTools(); renderLayers(); renderProps(); renderProblems(); renderTitle(); renderPlan(); sync3D(); }
// While dragging: the plan and the 3D view, once a frame.
function renderLive() { renderPlan(); if (!frameT) frameT = requestAnimationFrame(() => { frameT = 0; sync3D(); }); }
function setTool(t) {
  if (t !== UI.tool) D = null;
  UI.tool = t; ghost = null;
  if (t !== "select") UI.sel.clear();
  if (t === "door" || t === "window") UI.defs.openKind = t;
  renderAll(); updateGhost();
}
function setFloor(id) { if (id === UI.floor) return; UI.floor = id; UI.sel.clear(); D = null; ghost = null; renderAll(); queueAutosave(); }
function renderTools() {
  $("#tools").innerHTML = TOOLS.map(([k, l, key, hint]) => `<button data-tool="${k}" class="${UI.tool === k ? "on" : ""}" title="${esc(hint)}">${l}<small>${key}</small></button>` + (["select", "rect", "window", "hole"].includes(k) ? '<span class="bar"></span>' : "")).join("") +
    `<button data-act="fitRoof" title="Put a roof over the walls of the top floor (on the roof layer), then choose its type">Fit roof<small>O</small></button><button data-act="importMesh" title="Place a GLB, glTF, FBX or OBJ as a size reference">Import mesh<small>I</small></button>`;
  $("#hint").textContent = TOOLS.find((t) => t[0] === UI.tool)[3];
  $$("[data-act=undo]").forEach((b) => (b.disabled = !undo.length));
  $$("[data-act=redo]").forEach((b) => (b.disabled = !redo.length));
  $$("#mode button").forEach((b) => b.classList.toggle("on", b.dataset.mode === UI.mode));
  $$("#layout button").forEach((b) => b.classList.toggle("on", b.dataset.layout === UI.layout));
  $("#main").className = UI.layout === "split" ? "" : UI.layout;
  $("#planWrap").style.flexGrow = UI.split; $("#viewWrap").style.flexGrow = 1 - UI.split;
  $("#onion").value = UI.onion;
}
// The layer list: floors, in them their rooms, in those what is in the room (G.tree). The active floor and rooms are open
// unless closed by hand.
const isOpen = (key) => UI.open[key] ?? (key === UI.floor || !P.floors.some((f) => f.id === key));
const ICONS = { door: "◧", double: "◫", window: "▤", opening: "⊓", stairs: "☰", walls: "▬", refs: "☻", hole: "◌", area: "▱", roofs: "⌂", rooms: "T" };
function itemRow({ list, item: x }) {
  if (list === "openings") return [ICONS[x.kind], M.OPENING_KINDS[x.kind], `${len(x.w)} × ${len(x.h)}`];
  if (list === "walls") return [ICONS.walls, "Wall", len(M.wallLen(x))];
  if (list === "stairs") return [ICONS.stairs, "Stairs", M.STAIR_KINDS[x.kind]];
  if (list === "areas") return x.hole ? [ICONS.hole, "Hole", M.fmtArea(Math.abs(G.area(x.pts)), P.units)] : [ICONS.area, "Slab", M.fmtArea(Math.abs(G.area(x.pts)), P.units)];
  if (list === "roofs") return [ICONS.roofs, M.ROOF_SHAPES[x.shape], "roof"];
  if (list === "refs") return [ICONS.refs, x.name, x.height ? len(x.height) : ""];
  return [ICONS.rooms, x.name || "Unnamed room", "room name"];
}
const isLocked = (id) => G.state(floor()).locked.has(id);
const roomIds = (n) => [...(n.label ? [n.label.id] : []), ...n.items.map((x) => x.item.id), ...n.rooms.flatMap(roomIds)];
const allRooms = (t) => t.rooms.flatMap((n) => [n, ...allRooms(n)]);
const tw = (key, open) => `<button class="tw" data-tw="${key}" title="${open ? "Close" : "Open"}">${open ? "▾" : "▸"}</button>`;
// The eye and the lock of a row: its own setting on the button, what it gets from its room by the row's look.
const flagBtn = (x, k) => { const on = !!(x && x[k]); return k === "hidden" ? `<button class="lb eye ${on ? "dimmed" : ""}" data-f="hidden" title="${on ? "Show" : "Hide"}">👁</button>` : `<button class="lb lock ${on ? "set" : ""}" data-f="locked" title="${on ? "Unlock" : "Lock"}">${on ? "🔒" : "🔓"}</button>`; };
function treeRows(f, i, t, depth, st = G.state(f)) {
  const row = (cls, attrs, x, body) => `<div class="node ${cls}" data-i="${i}" data-depth="${depth}" ${attrs}>${flagBtn(x, "hidden")}<span class="in" style="width:${(depth - 1) * 13}px"></span>${body}${flagBtn(x, "locked")}</div>`;
  return t.rooms.map((n) => {
    const open = isOpen(n.key), name = n.label && n.label.name, on = f.id === UI.floor && UI.sel.size && roomIds(n).every((id) => UI.sel.has(id));
    return row(`room ${on ? "on" : ""} ${st.rooms.has(n.reg) ? "off" : ""} ${n.label && st.locked.has(n.label.id) ? "fixed" : ""}`, `data-room="${n.key}" title="Click to select the room and what is in it, double-click to name it"`, n.label,
      `${tw(n.key, open)}${UI.renaming === n.key ? `<input id="rename" value="${esc(name || "")}">` : `<b class="${name ? "" : "none"}">${esc(name || "Unnamed room")}</b>`}<small>${M.fmtArea(n.reg.area, P.units)}</small>`) + (open ? treeRows(f, i, n, depth + 1, st) : "");
  }).join("") + t.items.map((x) => {
    const [icon, name, info] = itemRow(x), id = x.item.id;
    return row(`${f.id === UI.floor && UI.sel.has(id) ? "on" : ""} ${st.hidden.has(id) ? "off" : ""} ${st.locked.has(id) ? "fixed" : ""}`, `data-item="${id}"${x.shared ? ` title="Also in the room on its other side"` : ""}`, x.item,
      `<span class="ic">${icon}</span><b>${esc(name)}</b>${x.shared ? `<span class="ic">⇄</span>` : ""}<small>${info}</small>`);
  }).join("");
}
// What was just drawn, or selected elsewhere, is shown in the list: its floor and rooms are opened.
let listed = { floor: null, ids: new Set(), sel: "" };
function revealed(f, t) {
  const ids = new Set(M.LISTS.flatMap((l) => f[l].map((x) => x.id))), sel = [...UI.sel].join(), same = listed.floor === f.id;
  const show = same ? [...ids].filter((id) => !listed.ids.has(id)) : []; if (sel !== listed.sel && UI.sel.size === 1) show.push(...UI.sel);
  listed = { floor: f.id, ids, sel }; if (!show.length) return null;
  const want = new Set(show), open = (n) => { const has = [...n.items.map((x) => x.item.id)].some((id) => want.has(id)) || n.rooms.map(open).some(Boolean); if (has && n.key && !isOpen(n.key)) UI.open[n.key] = true; return has || !!(n.label && want.has(n.label.id)); };
  if (open(t) && !isOpen(f.id)) UI.open[f.id] = true;
  return show[show.length - 1];
}
function renderLayers() {
  const elev = M.elevations(P), f0 = floor(), t0 = G.tree(f0), show = revealed(f0, t0);
  $("#opacity").value = Math.round(f0.opacity * 100); $("#opacityV").textContent = Math.round(f0.opacity * 100) + "%";
  $("#layers").innerHTML = P.floors.map((f, i) => {
    const type = M.floorType(P, i);
    const t = f === f0 ? t0 : isOpen(f.id) ? G.tree(f) : null, any = t ? t.rooms.length + t.items.length : M.LISTS.some((l) => f[l].length);
    return `<div class="layer ${type} ${f.id === UI.floor ? "on" : ""} ${f.visible ? "" : "off"}" data-i="${i}" draggable="${!f.roof && UI.renaming !== f.id}" title="Double-click to rename, drag to reorder">${any ? tw(f.id, isOpen(f.id)) : `<span class="tw"></span>`}` +
      `<button class="lb ${f.visible ? "" : "dimmed"}" data-l="visible" title="${f.visible ? "Hide" : "Show"}">👁</button><canvas width="80" height="64"></canvas>` +
      `<div class="nm">${UI.renaming === f.id ? `<input id="rename" value="${esc(f.name)}">` : `<b>${esc(f.name)}</b>`}<small><i>${type}</i> · ${len(elev[i])}</small></div>` +
      `<button class="lb ${f.locked ? "" : "dimmed"}" data-l="locked" title="${f.locked ? "Unlock" : "Lock"}">${f.locked ? "🔒" : "🔓"}</button></div>` + (t && isOpen(f.id) ? treeRows(f, i, t, 1) : "");
  }).reverse().join("");
  $("[data-act=addRoof]").disabled = P.floors.some((f) => f.roof);
  // Thumbnails share one frame, so that floors compare.
  const pts = P.floors.flatMap((f) => [...G.plan(f).footprint.flat(), ...f.roofs.flatMap(G.roofOutline)]), b = box(pts) || { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  for (const el of $$("#layers .layer")) {
    const f = P.floors[+el.dataset.i], c = $("canvas", el).getContext("2d"), z = Math.min(70 / (b.x1 - b.x0 || 1), 54 / (b.y1 - b.y0 || 1));
    c.setTransform(z, 0, 0, z, 40 - (z * (b.x0 + b.x1)) / 2, 32 - (z * (b.y0 + b.y1)) / 2);
    c.fillStyle = "#33383f"; trace(c, G.plan(f).regions); c.fill("evenodd");
    c.fillStyle = "#c9ced6"; trace(c, G.plan(G.shown(f)).solid); c.fill("evenodd");
    c.strokeStyle = "#c98a76"; c.lineWidth = 2 / z; for (const r of G.shown(f).roofs) { ringPath(c, [G.roofOutline(r)]); c.stroke(); }
  }
  const input = $("#rename"); if (input) { input.focus(); input.select(); }
  else if (show) $(`#layers [data-item="${show}"], #layers [data-room="${show}"]`)?.scrollIntoView({ block: "nearest" });
}
function renderProblems() {
  const probs = M.validate(P, missing), n = (l) => probs.filter((p) => p.level === l).length, s = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
  $("#probBar").innerHTML = probs.length
    ? `<span class="e">${s(n("error"), "error")}</span><span class="w">${s(n("warn"), "warning")}</span><span>${s(n("info"), "note")}</span><span style="flex:1"></span><span>${UI.probOpen ? "▾ hide" : "▴ show"}</span>`
    : `<span class="ok">✓ No problems</span><span style="flex:1"></span><span>${s(P.floors.length, "floor")}</span>`;
  $("#probList").classList.toggle("hidden", !UI.probOpen || !probs.length);
  $("#probList").innerHTML = probs.map((p, i) => `<div class="${p.level}" data-prob="${i}">${esc(p.msg)}</div>`).join("");
  renderProblems.list = probs;
}
function sync3D() {
  if (!V) return;
  const i = idx(), f = floor(), s = selItems(), marks = [];
  for (const { list, item: x } of s) {
    const top = M.clearHeight(P, i);
    if (list === "walls") { const o = G.plan(f).byWall.get(x.id); if (o) marks.push({ floor: i, pts: o, z0: 0, z1: M.wallHeight(P, i, x) }); }
    if (list === "openings") marks.push({ floor: i, pts: G.openingRect(f.walls.find((w) => w.id === x.wall), x), z0: x.sill, z1: x.sill + x.h });
    if (list === "stairs") for (let j = i, n = Math.max(i + 1, M.stairReach(P, i, x)); j < n; j++) marks.push({ floor: j, pts: G.stairOutline(x), z0: 0, z1: P.floors[j].height });
    if (list === "areas") marks.push({ floor: i, pts: x.pts, z0: -f.slab, z1: 0 });
    if (list === "roofs") marks.push({ floor: i, pts: G.roofOutline(x), z0: x.z + G.roofShape(x).lo, z1: x.z + G.roofShape(x).hi });
    if (list === "rooms") { const r = G.roomAt(f, x); if (r) marks.push({ floor: i, pts: r.outline, z0: 0, z1: top }); }
  }
  V.spread = UI.spread;
  V.sync(P, { active: i, mode: UI.mode, marks, ref: s.length === 1 && s[0].list === "refs" && !f.locked && !isLocked(s[0].item.id) ? s[0].item.id : null });
}

// ---------------------------------------------------------------- the plan (Canvas 2D)
const cv = $("#plan"), cx = cv.getContext("2d");
const toScreen = (p) => ({ x: (p.x - UI.view.x) * UI.view.z + cv.clientWidth / 2, y: (p.y - UI.view.y) * UI.view.z + cv.clientHeight / 2 });
const toPlan = (sx, sy) => ({ x: (sx - cv.clientWidth / 2) / UI.view.z + UI.view.x, y: (sy - cv.clientHeight / 2) / UI.view.z + UI.view.y });
function box(pts) { if (!pts.length) return null; const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; for (const p of pts) { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); } return b; }
function ringPath(c, rings) { c.beginPath(); for (const r of rings) { r.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); } }
const trace = (c, pieces) => ringPath(c, pieces.flatMap((p) => [p.outline, ...p.holes]));
const extent = (f) => [...G.plan(f).footprint.flat(), ...f.walls.flatMap((w) => [w.a, w.b]), ...f.areas.flatMap((a) => a.pts), ...f.stairs.flatMap(G.stairOutline), ...f.roofs.flatMap(G.roofOutline), ...f.refs];
function framePlan() {
  const b = box(extent(floor())) || box(P.floors.flatMap(extent));
  if (!b) UI.view = { x: 0, y: 0, z: 0.06 };
  else { const z = Math.min((cv.clientWidth - 90) / Math.max(b.x1 - b.x0, 1000), (cv.clientHeight - 130) / Math.max(b.y1 - b.y0, 1000)); UI.view = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, z: Math.max(0.005, Math.min(0.5, z)) }; }
  renderPlan(); queueAutosave();
}
const INK = { wall: "#c9ced6", line: "#8d949e", room: "#262b31", text: "#dedede", dim: "#8d8d8d", glass: "#8fd0ee", stair: "#c9a24a", roof: "#c98a76", ref: "#e0913a", area: "#2c3a33", areaLine: "#5fae87", hole: "#e5605f" };
const PAPER = { wall: "#222222", line: "#222222", room: "#ffffff", text: "#111111", dim: "#666666", glass: "#3a7ca5", stair: "#666666", roof: "#999999", ref: "#999999", area: "#f0f0f0", areaLine: "#777777", hole: "#999999" };
function renderPlan() {
  const w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const c = cx, z = UI.view.z, i = idx(), f = floor(), px = 1 / z; labels = [];
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = "#1b1b1b"; c.fillRect(0, 0, w, h);
  c.setTransform(z * dpr, 0, 0, z * dpr, (w / 2 - UI.view.x * z) * dpr, (h / 2 - UI.view.y * z) * dpr);
  grid(c, w, h, px);
  if (f.visible) drawFloor(c, i, px, INK);
  if (UI.onion === "below" || UI.onion === "both") if (P.floors[i - 1]?.visible) onion(c, P.floors[i - 1], "90,162,255", px);
  if (UI.onion === "above" || UI.onion === "both") if (P.floors[i + 1]?.visible) onion(c, P.floors[i + 1], "217,146,15", px);
  drawSelection(c, f, px); drawTool(c, f, px);
  $("#zoom").textContent = `Grid ${len(gridStep())}${f.visible ? "" : " · floor hidden"}${f.locked ? " · locked" : ""}`;
}
function gridStep() { let g = P.grid; const up = P.units === "ft" ? [2, 6, 2, 2, 5] : [5, 2]; for (let k = 0; g * UI.view.z < 9; k++) g *= up[k % up.length]; return g; }
function grid(c, w, h, px) {
  const g = gridStep(), a = toPlan(0, 0), b = toPlan(w, h);
  const lines = (s, col) => { c.strokeStyle = col; c.lineWidth = px; c.beginPath(); for (let x = Math.ceil(a.x / s) * s; x <= b.x; x += s) { c.moveTo(x, a.y); c.lineTo(x, b.y); } for (let y = Math.ceil(a.y / s) * s; y <= b.y; y += s) { c.moveTo(a.x, y); c.lineTo(b.x, y); } c.stroke(); };
  lines(g, "#222325"); lines(g * (P.units === "ft" ? 4 : 5), "#2a2c2f");
  c.strokeStyle = "#3d4046"; c.beginPath(); c.moveTo(0, a.y); c.lineTo(0, b.y); c.moveTo(a.x, 0); c.lineTo(b.x, 0); c.stroke();
}
function onion(c, f, rgb, px) {
  const stairs = G.flights(P, P.floors.indexOf(f));
  f = G.shown(f);
  const a = 0.25 + 0.75 * f.opacity;
  c.lineWidth = px; c.strokeStyle = `rgba(${rgb},${0.6 * a})`; c.fillStyle = `rgba(${rgb},${0.13 * a})`;
  trace(c, G.plan(f).solid); c.fill("evenodd"); c.stroke();
  c.setLineDash([6 * px, 4 * px]);
  for (const { st } of stairs) { ringPath(c, [G.stairOutline(st)]); c.stroke(); }
  for (const r of f.roofs) { ringPath(c, [G.roofOutline(r)]); c.stroke(); }
  c.setLineDash([]);
}
function text(c, s, x, y, size, px, col, align = "center") { c.fillStyle = col; c.font = `${size * px}px "Segoe UI", sans-serif`; c.textAlign = align; c.textBaseline = "middle"; c.fillText(s, x, y); }
function drawFloor(c, i, px, ink) {
  const all = P.floors[i], st = G.state(all), f = st.view, pl = { solid: G.plan(f).solid, regions: G.plan(all).regions.filter((r) => !st.rooms.has(r)) };
  c.lineJoin = "round"; c.lineWidth = px;
  for (const a of f.areas) {
    ringPath(c, [a.pts]);
    if (!a.hole) { c.fillStyle = ink.area; c.fill(); }
  }
  c.fillStyle = ink.room; trace(c, pl.regions); c.fill("evenodd");
  for (const a of f.areas) { ringPath(c, [a.pts]); c.strokeStyle = a.hole ? ink.hole : ink.areaLine; c.lineWidth = 1.4 * px; if (a.hole) c.setLineDash([7 * px, 4 * px]); c.stroke(); c.setLineDash([]); if (a.hole) { const b = box(a.pts); text(c, "open", (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 11, px, ink.hole); } }
  // The stairs of the floor below arrive through this one's slab.
  const below = P.floors[i - 1];
  if (below) { c.setLineDash([4 * px, 4 * px]); c.strokeStyle = ink.stair; c.lineWidth = px; for (const { st } of G.flights(P, i - 1)) { ringPath(c, [G.stairOutline(st)]); c.stroke(); } c.setLineDash([]); }
  for (const { st, from } of G.flights(P, i)) drawStair(c, st, f.height, px, ink, from < i ? `UP · from ${P.floors[from].name}` : "UP");
  c.fillStyle = ink.wall; c.strokeStyle = ink.line; c.lineWidth = px; trace(c, pl.solid); c.fill("evenodd"); c.stroke();
  for (const o of f.openings) drawOpening(c, f.walls.find((w) => w.id === o.wall), o, px, ink);
  for (const r of f.roofs) drawRoof(c, r, px, ink);
  const named = new Map(); for (const r of [...f.rooms].sort((a, b) => !a.name - !b.name)) { const reg = G.roomAt(all, r); if (reg && !named.has(reg)) named.set(reg, r); else roomText(c, r.name, reg ? null : "not enclosed", r.x, r.y, px, ink); }
  for (const reg of pl.regions) {
    const r = named.get(reg), at = r || G.labelPoint(reg), wide = box(reg.outline);
    if ((wide.x1 - wide.x0) / px > 46 && (wide.y1 - wide.y0) / px > 24) roomText(c, r ? r.name : "", M.fmtArea(reg.area, P.units), at.x, at.y, px, ink);
  }
  if (ink === INK) for (const r of f.refs) drawRef(c, r, px, ink);
}
function roomText(c, name, sub, x, y, px, ink) { if (name) text(c, name, x, y - (sub ? 7 * px : 0), 12.5, px, ink.text); if (sub) text(c, sub, x, y + (name ? 8 * px : 0), 11, px, ink.dim); }
function drawOpening(c, w, o, px, ink) {
  const d = M.wallDir(w), n = { x: -d.y, y: d.x }, m = M.along(w, o.at), k = o.w / 2, h = w.t / 2;
  const at = (s, t) => ({ x: m.x + d.x * s + n.x * t, y: m.y + d.y * s + n.y * t });
  const seg = (...ps) => { c.beginPath(); ps.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.stroke(); };
  c.lineWidth = px; c.strokeStyle = ink.line;
  if (o.kind === "window") { c.strokeStyle = ink.glass; seg(at(-k, -h), at(k, -h)); seg(at(-k, h), at(k, h)); c.lineWidth = 2 * px; seg(at(-k, 0), at(k, 0)); return; }
  if (o.kind === "opening") { c.setLineDash([5 * px, 4 * px]); seg(at(-k, -h), at(k, -h)); seg(at(-k, h), at(k, h)); c.setLineDash([]); return; }
  const leaf = (hinge, r, sign) => { // the leaf open at a right angle, and the way it swings
    const p = at(hinge, h * o.side), q = at(hinge, (h + r) * o.side), e = at(hinge + r * sign, h * o.side);
    c.lineWidth = 2 * px; c.strokeStyle = ink.wall; seg(p, q);
    const a0 = Math.atan2(q.y - p.y, q.x - p.x), a1 = Math.atan2(e.y - p.y, e.x - p.x), turn = Math.sin(a1 - a0) < 0;
    c.lineWidth = px; c.strokeStyle = ink.line; c.beginPath(); c.arc(p.x, p.y, r, a0, a1, turn); c.stroke();
  };
  if (o.kind === "double") { leaf(-k, k, 1); leaf(k, k, -1); } else leaf(o.hinge === "l" ? -k : k, o.w, o.hinge === "l" ? 1 : -1);
}
function drawStair(c, s, height, px, ink, label = "UP") {
  c.strokeStyle = ink.stair; c.lineWidth = px;
  const treads = G.stairTreads(height, s);
  for (const [pts] of treads) { ringPath(c, [pts]); c.globalAlpha = 0.12; c.fillStyle = ink.stair; c.fill(); c.globalAlpha = 1; c.stroke(); }
  // An arrow up it.
  const k = M.stairSteps(height, s), y0 = s.run / 2, line = s.kind === "u" ? [{ x: s.w / 4, y: y0 }, { x: s.w / 4, y: -y0 + k.landing / 2 }, { x: -s.w / 4, y: -y0 + k.landing / 2 }, { x: -s.w / 4, y: -y0 + k.landing + k.second * k.going }] : [{ x: 0, y: y0 }, { x: 0, y: -y0 }];
  const e = line[line.length - 1], dir = s.kind === "u" ? 1 : -1, a = Math.min(200, s.w / 5);
  c.lineWidth = 1.6 * px;
  for (const l of [line, [{ x: e.x - a, y: e.y - dir * a }, e, { x: e.x + a, y: e.y - dir * a }]]) { c.beginPath(); G.place(s, l).forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.stroke(); }
  // At its foot, clear of the steps whichever way it is turned.
  c.font = `${10 * px}px "Segoe UI", sans-serif`; const out = G.rotate({ x: 0, y: 1 }, s.rot || 0), away = Math.abs(out.y) * 11 * px + Math.abs(out.x) * (c.measureText(label).width / 2 + 5 * px);
  const [t] = G.place(s, [{ x: s.kind === "u" ? s.w / 4 : 0, y: y0 + away }]); text(c, label, t.x, t.y, 10, px, ink.stair);
}
function drawRoof(c, r, px, ink) {
  // Its eaves, the walls it stands on (dashed), ridges and valleys, and an arrow down each slope.
  c.strokeStyle = ink.roof; c.lineWidth = 1.5 * px; ringPath(c, [G.roofOutline(r)]); c.globalAlpha = 0.08; c.fillStyle = ink.roof; c.fill(); c.globalAlpha = 1; c.stroke();
  const seg = (a, b) => { c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }, { lines, arrows } = G.roofLines(r);
  c.lineWidth = px; c.setLineDash([5 * px, 4 * px]); ringPath(c, [G.place(r, G.rect(-r.w / 2, -r.d / 2, r.w / 2, r.d / 2))]); c.stroke(); c.setLineDash([]);
  for (const [a, b] of lines) seg(a, b);
  c.globalAlpha = 0.6; for (const [a, b] of arrows) { const d = M.wallDir({ a, b }), k = Math.min(140, M.dist(a, b) / 3); seg(a, b); for (const s of [1, -1]) seg(b, { x: b.x - d.x * k + d.y * k * 0.5 * s, y: b.y - d.y * k - d.x * k * 0.5 * s }); } c.globalAlpha = 1;
}
const refRadius = (r) => (r.kind === "human" ? Math.max(120, r.height * 0.14) : 350);
function drawRef(c, r, px, ink) {
  const R = refRadius(r), [nose, l, q] = G.place(r, [{ x: 0, y: -R * 1.6 }, { x: -R * 0.5, y: -R * 0.9 }, { x: R * 0.5, y: -R * 0.9 }]);
  c.fillStyle = ink.ref; c.strokeStyle = ink.ref; c.lineWidth = 1.5 * px;
  c.beginPath(); c.arc(r.x, r.y, R, 0, 7); c.globalAlpha = 0.4; c.fill(); c.globalAlpha = 1; c.stroke();
  ringPath(c, [[nose, l, q]]); c.fill();
  text(c, r.name, r.x, r.y + R + 9 * px, 10.5, px, ink.ref);
}
const outlineOf = (f, { list, item: x }) => list === "walls" ? G.plan(f).byWall.get(x.id) : list === "openings" ? G.openingRect(f.walls.find((w) => w.id === x.wall), x, 20) : list === "stairs" ? G.stairOutline(x) : list === "roofs" ? G.roofOutline(x)
  : list === "areas" ? x.pts : G.place(x, G.rect(...(list === "refs" ? [-1, -1, 1, 1].map((k) => k * refRadius(x) * 1.3) : [-600, -300, 600, 300])));
// ---------------------------------------------------------------- adjusting what is selected, on the plan
// The one part selected has its controls on it: handles for its size and its turn, arrows that flip a door, and lengths
// that are typed over. They work in the select tool, and in the tool that has just placed it.
const PLACED = { door: "openings", window: "openings", stair: "stairs" };
let labels = []; // the lengths written by the selected part, as last drawn: { p, ang, hw, v, set, min }
function tuned() { const x = one(), f = floor(); return x && !f.locked && f.visible && !isLocked(x.item.id) && (UI.tool === "select" || PLACED[UI.tool] === x.list) ? x : null; }
// The staircase from a floor below that goes up through this one at p.
const passing = (p) => { const i = idx(); return P.floors[i].visible ? G.flights(P, i).find((x) => x.from < i && G.inPoly(p, G.stairOutline(x.st))) : null; };
const placedAt = (p) => { const id = PLACED[UI.tool] && hit(p), x = id && M.find(floor(), id); return x && x.list === PLACED[UI.tool] ? id : null; };
const halfSize = ({ list, item: x }) => (list === "stairs" ? { x: x.w / 2, y: x.run / 2 } : list === "roofs" ? G.roofShape(x) : null);
// Arrows that turn a door over: across its wall for its side, along it for its hinge; on the side it doesn't open to.
function flips() {
  const x = tuned(); if (!x || x.list !== "openings" || !["door", "double"].includes(x.item.kind) || drag) return [];
  const o = x.item, px = 1 / UI.view.z, w = floor().walls.find((y) => y.id === o.wall), d = M.wallDir(w), m = M.along(w, o.at), at = (s, t) => ({ x: m.x + d.x * s + d.y * t * o.side, y: m.y + d.y * s - d.x * t * o.side }), t = w.t / 2 + 26 * px;
  return [{ k: "flipSide", a: at(0, t), b: at(0, t + 26 * px) }, ...(o.kind === "door" ? [{ k: "flipHinge", a: at(-13 * px, t + 40 * px), b: at(13 * px, t + 40 * px) }] : [])];
}
function controlAt(p) {
  const px = 1 / UI.view.z, grip = handles().find((h) => M.dist(h.p, p) < (h.r || 8) * px); if (grip) return { grip };
  const flip = flips().find(({ a, b }) => { const w = { a, b }; return M.dist(M.along(w, Math.max(0, Math.min(M.wallLen(w), M.project(w, p)))), p) < 8 * px; }); if (flip) return { flip };
  const label = tuned() && labels.find((l) => { const q = G.rotate({ x: p.x - l.p.x, y: p.y - l.p.y }, (-l.ang * 180) / Math.PI); return Math.abs(q.x) < l.hw && Math.abs(q.y) < 9 * px; }); return label ? { label } : null;
}
const cursorOf = (c) => { if (!c.grip) return c.label ? "text" : "pointer"; const d = c.grip.dir; if (!d) return "grab"; return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][((Math.round(Math.atan2(d.y, d.x) / (Math.PI / 4)) % 4) + 4) % 4]; };
// Changes an opening if it then still fits its wall and the openings beside it.
function setOpening(id, make) {
  const f = floor(), x = M.find(f, id); if (!x) return; const w = f.walls.find((y) => y.id === x.item.wall), n = M.clampOpening(w, { ...x.item, ...make(x.item, w) });
  if (!M.openingFits(f, n)) return toast("It doesn't fit there.", true);
  change(() => Object.assign(M.find(floor(), id).item, n));
}
function editLabel(l) {
  const el = $("#dimEdit"), s = toScreen(l.p); let open = true;
  el.value = len(l.v); el.style.left = `${s.x}px`; el.style.top = `${s.y}px`; el.classList.remove("hidden"); el.focus(); el.select();
  const close = (keep) => {
    if (!open) return; open = false; el.onblur = el.onkeydown = null; el.classList.add("hidden"); el.blur();
    if (!keep || el.value === len(l.v)) return;
    const v = M.parseLen(el.value, P.units); if (v == null || v < l.min) return toast(v == null ? "Not a length." : `At least ${len(l.min)}.`, true); l.set(v);
  };
  el.onblur = () => close(true); el.onkeydown = (e) => { if (e.key === "Enter") close(true); if (e.key === "Escape") close(false); };
}
// A handle dragged: Ctrl keeps the middle where it is, Alt leaves the grid.
function dragJamb(d, p, e) {
  const f = floor(), o = d.item, c = d.copy, w = f.walls.find((y) => y.id === o.wall), least = Math.min(100, c.w), snapTo = (v) => (e.altKey ? v : Math.round(v / P.grid) * P.grid);
  let lo = 0, hi = M.wallLen(w); const a = c.at - c.w / 2, b = c.at + c.w / 2;
  for (const x of f.openings) if (x.id !== o.id && x.wall === o.wall && x.sill < c.sill + c.h && c.sill < x.sill + x.h) { if (x.at < c.at) lo = Math.max(lo, x.at + x.w / 2); else hi = Math.min(hi, x.at - x.w / 2); }
  const s = Math.max(lo, Math.min(hi, snapTo(M.project(w, p))));
  if (e.ctrlKey || e.metaKey) { o.at = c.at; o.w = M.r1(Math.max(least, Math.min(2 * d.e * (s - c.at), 2 * (c.at - lo), 2 * (hi - c.at)))); return; }
  const [x0, x1] = d.e < 0 ? [Math.min(s, b - least), b] : [a, Math.max(s, a + least)]; o.w = M.r1(x1 - x0); o.at = M.r1((x0 + x1) / 2);
}
function dragSize(d, p, e) {
  const o = d.item, c = d.copy, k = d.ex ? "x" : "y", key = d.ex ? "w" : d.list === "stairs" ? "run" : "d", sign = d.ex || d.ey, extra = 2 * d.half[k] - c[key], mid = e.ctrlKey || e.metaKey;
  const q = G.rotate({ x: p.x - c.x, y: p.y - c.y }, -(c.rot || 0))[k] * sign, raw = (mid ? 2 * q : q + d.half[k]) - extra, least = d.list === "roofs" ? 500 : key === "w" ? 200 : 300;
  o[key] = Math.max(least, e.altKey ? Math.round(raw) : Math.round(raw / P.grid) * P.grid); o[key] = M.r1(o[key]);
  const by = mid ? 0 : (sign * (o[key] - c[key])) / 2, [n] = G.place(c, [{ x: d.ex ? by : 0, y: d.ex ? 0 : by }]); o.x = M.r1(n.x); o.y = M.r1(n.y);
}
function dragTurn(d, p, e) { const a = (Math.atan2(p.y - d.item.y, p.x - d.item.x) * 180) / Math.PI + 90, step = e.altKey ? 1 : 15; d.item.rot = (Math.round(a / step) * step + 720) % 360; }
function handles() {
  // The corner handles of what is selected: wall ends, and the corners of a slab or a hole.
  const f = floor(), out = [];
  for (const { list, item: x } of selItems()) {
    if (list === "walls") for (const e of ["a", "b"]) if (!out.some((h) => M.dist(h.p, x[e]) <= M.JOIN)) out.push({ p: x[e], kind: "end" });
    if (list === "areas" && UI.sel.size === 1) x.pts.forEach((p, i) => out.push({ p, kind: "vertex", item: x, i }));
  }
  const x = tuned();
  if (x && x.list === "openings") { const w = f.walls.find((y) => y.id === x.item.wall); for (const e of [-1, 1]) out.push({ p: M.along(w, x.item.at + (e * x.item.w) / 2), kind: "jamb", item: x.item, e, dir: M.wallDir(w), r: Math.min(8, (x.item.w * UI.view.z) / 4) }); }
  const s = x && halfSize(x);
  if (s) for (const [ex, ey] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) out.push({ p: G.place(x.item, [{ x: ex * s.x, y: ey * s.y }])[0], kind: "size", list: x.list, item: x.item, ex, ey, dir: G.rotate({ x: ex, y: ey }, x.item.rot || 0) });
  if (x && "rot" in x.item) out.push({ p: G.place(x.item, [{ x: 0, y: -(s ? s.y : refRadius(x.item) * 1.6) - (s ? 34 : 16) / UI.view.z }])[0], kind: "turn", item: x.item });
  return f.locked ? [] : out.filter((h) => !(h.kind === "end" ? f.walls.some((w) => ["a", "b"].some((k) => M.dist(w[k], h.p) <= M.JOIN) && isLocked(w.id)) : isLocked(h.item.id)));
}
function drawSelection(c, f, px) {
  if (hover && (UI.tool === "select" || PLACED[UI.tool]) && !drag && !UI.sel.has(hover)) { const x = M.find(f, hover), o = x && outlineOf(f, x); if (o) { ringPath(c, [o]); c.strokeStyle = "#5aa2ff90"; c.lineWidth = 1.5 * px; c.stroke(); } }
  for (const x of selItems()) {
    const o = outlineOf(f, x); if (!o) continue;
    ringPath(c, [o]); c.fillStyle = "#5aa2ff33"; c.fill(); c.strokeStyle = "#5aa2ff"; c.lineWidth = 2 * px; c.stroke();
    const live = UI.sel.size === 1 && tuned(), id = x.item.id, mark = (l, v, set, min = 10) => { if (l && live) labels.push({ ...l, v, set, min }); };
    if (x.list === "walls" && UI.sel.size < 6) mark(dim(c, x.item.a, x.item.b, px, x.item.t / 2 + 12 * px), M.wallLen(x.item), (v) => { const q = fields.find((y) => y.label === "Length"); if (q) change(() => q.set(v)); });
    if (x.list === "openings") {
      const w = f.walls.find((y) => y.id === x.item.wall), o = x.item, [a, b, e] = openingDims(c, w, o, px);
      mark(a, o.at - o.w / 2, (v) => setOpening(id, (y) => ({ at: v + y.w / 2 })), 0); mark(b, o.w, (v) => setOpening(id, () => ({ w: v }))); mark(e, M.wallLen(w) - o.at - o.w / 2, (v) => setOpening(id, (y, z) => ({ at: M.wallLen(z) - v - y.w / 2 })), 0);
    }
    if (live && x.list === "stairs") {
      // Its width and its length, each on the side where the writing falls outside.
      const n = o.length, side = (i, key, min) => { const up = (j) => { const a = o[j], b = o[(j + 1) % n]; return { a, b, y: a.y + b.y, x: a.x + b.x }; }, s = up(i), t = up((i + 2) % n), d = M.wallDir(s), up1 = d.x < -1e-6 || (Math.abs(d.x) <= 1e-6 && d.y < 0) ? -1 : 1, u = (s.x - t.x) * d.y * up1 - (s.y - t.y) * d.x * up1 > 0 ? s : t; mark(dim(c, u.a, u.b, px, 12 * px), x.item[key], (v) => change(() => { M.find(floor(), id).item[key] = v; }), min); };
      side(0, "w", 200); side(1, "run", 300);
    }
  }
  c.strokeStyle = c.fillStyle = "#5aa2ff"; c.lineWidth = 1.6 * px;
  for (const { a, b } of flips()) {
    const d = M.wallDir({ a, b }), head = (p, s) => ringPath(c, [[p, { x: p.x + (d.x * 7 * s - d.y * 4.5) * px, y: p.y + (d.y * 7 * s + d.x * 4.5) * px }, { x: p.x + (d.x * 7 * s + d.y * 4.5) * px, y: p.y + (d.y * 7 * s - d.x * 4.5) * px }]]);
    c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); head(a, 1); c.fill(); head(b, -1); c.fill();
  }
  for (const h of handles()) if (h.kind === "turn") { c.fillStyle = "#1b1b1b"; c.lineWidth = 2 * px; c.beginPath(); c.arc(h.p.x, h.p.y, 5 * px, 0, 7); c.fill(); c.stroke(); } else { c.fillStyle = "#1b1b1b"; c.strokeStyle = "#5aa2ff"; c.lineWidth = 2 * px; c.beginPath(); c.rect(h.p.x - 4 * px, h.p.y - 4 * px, 8 * px, 8 * px); c.fill(); c.stroke(); }
}
function dim(c, a, b, px, off = 14 * px, label) {
  const l = M.dist(a, b); if (l < 1) return null;
  let ang = Math.atan2(b.y - a.y, b.x - a.x); if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += Math.PI;
  c.save(); c.translate((a.x + b.x) / 2, (a.y + b.y) / 2); c.rotate(ang);
  const s = label || len(l); c.font = `${11.5 * px}px "Segoe UI", sans-serif`; const w = c.measureText(s).width + 8 * px;
  c.fillStyle = "#1b1b1bd8"; c.fillRect(-w / 2, -off - 8 * px, w, 16 * px); text(c, s, 0, -off, 11.5, px, "#9cc4f5"); c.restore();
  return { p: { x: (a.x + b.x) / 2 + Math.sin(ang) * off, y: (a.y + b.y) / 2 - Math.cos(ang) * off }, ang, hw: w / 2 };
}
function openingDims(c, w, o, px) { const off = w.t / 2 + 12 * px, a = M.along(w, o.at - o.w / 2), b = M.along(w, o.at + o.w / 2); return [dim(c, w.a, a, px, off), dim(c, a, b, px, off), dim(c, b, w.b, px, off)]; }
function drawTool(c, f, px) {
  if (drag && drag.kind === "marquee") { const { a, b } = drag; c.fillStyle = "#5aa2ff14"; c.strokeStyle = "#5aa2ff"; c.lineWidth = px; c.beginPath(); c.rect(a.x, a.y, b.x - a.x, b.y - a.y); c.fill(); c.stroke(); }
  if (snapMark && (UI.tool !== "select" || drag)) {
    const s = snapMark; c.strokeStyle = "#ffd166"; c.lineWidth = px;
    c.setLineDash([4 * px, 4 * px]); for (const g of s.guides || []) { c.beginPath(); c.moveTo(g.x, g.y); c.lineTo(s.x, s.y); c.stroke(); } c.setLineDash([]);
    if (s.kind) { c.lineWidth = 1.6 * px; c.beginPath(); if (s.kind === "end") c.rect(s.x - 5 * px, s.y - 5 * px, 10 * px, 10 * px); else c.arc(s.x, s.y, 5 * px, 0, 7); c.stroke(); }
  }
  if (ghost) {
    const bad = ghost.bad ? "#e5605f" : "#5aa2ff";
    if (ghost.opening) { const w = f.walls.find((x) => x.id === ghost.opening.wall); ringPath(c, [G.openingRect(w, ghost.opening, 0)]); c.fillStyle = "#1b1b1b"; c.fill(); drawOpening(c, w, ghost.opening, px, { ...INK, wall: bad, line: bad, glass: bad }); openingDims(c, w, ghost.opening, px); }
    if (ghost.stair) drawStair(c, ghost.stair, f.height, px, { ...INK, stair: bad });
    if (ghost.ref) drawRef(c, ghost.ref, px, INK);
  }
  if (!D || !D.pts.length) return;
  const cur = drawPoint(), a = D.pts[D.pts.length - 1];
  c.strokeStyle = "#5aa2ff"; c.lineWidth = 2 * px;
  if (UI.tool === "rect") {
    const o = G.rect(a.x, a.y, cur.x, cur.y); c.lineWidth = Math.max(UI.defs.wallT, 2 * px); c.globalAlpha = 0.4; ringPath(c, [o]); c.lineJoin = "miter"; c.stroke(); c.globalAlpha = 1;
    dim(c, o[0], o[1], px, 16 * px, typedLabel(0)); dim(c, o[1], o[2], px, 16 * px, typedLabel(1));
  } else {
    if (UI.tool === "wall") { c.lineWidth = Math.max(UI.defs.wallT, 2 * px); c.globalAlpha = 0.4; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(cur.x, cur.y); c.stroke(); c.globalAlpha = 1; }
    else { c.beginPath(); [...D.pts, cur].forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.stroke(); for (const p of D.pts) { c.fillStyle = "#5aa2ff"; c.beginPath(); c.arc(p.x, p.y, 3.5 * px, 0, 7); c.fill(); } }
    dim(c, a, cur, px, (UI.tool === "wall" ? UI.defs.wallT / 2 : 0) + 14 * px, D.typed ? D.typed + "▏" : "");
  }
}
const typedLabel = (i) => { if (!D.typed) return ""; const t = D.typed.split(/[x*]/); return t[i] ? t[i] + (t.length - 1 === i ? "▏" : "") : ""; };

// ---------------------------------------------------------------- snapping & hit tests
function ends(skip) {
  const f = G.shown(floor()), out = [], i = idx();
  for (const w of f.walls) for (const e of ["a", "b"]) if (!skip || !skip(w, e)) out.push(w[e]);
  if (UI.onion === "below" || UI.onion === "both") if (P.floors[i - 1]?.visible) out.push(...G.shown(P.floors[i - 1]).walls.flatMap((w) => [w.a, w.b]));
  if (UI.onion === "above" || UI.onion === "both") if (P.floors[i + 1]?.visible) out.push(...G.shown(P.floors[i + 1]).walls.flatMap((w) => [w.a, w.b]));
  return out;
}
// Where a click at p lands: a wall's end, else on a wall, else the grid, lined up with ends nearby. From `from` with
// Shift: in steps of 45°. `skip` leaves out the ends being dragged.
function snap(p, e = {}, { from, skip, noWalls } = {}) {
  const tol = 10 / UI.view.z, g = P.grid, r = (v) => Math.round(v / g) * g;
  if (e.altKey) return { ...p };
  const pts = ends(skip); if (D && D.pts.length > 2) pts.push(D.pts[0]);
  let best = null; for (const q of pts) { const d = M.dist(p, q); if (d < tol && (!best || d < best.d)) best = { d, q }; }
  if (e.shiftKey && from) {
    const a = Math.round(Math.atan2(p.y - from.y, p.x - from.x) / (Math.PI / 4)) * (Math.PI / 4), l = Math.max(0, r((p.x - from.x) * Math.cos(a) + (p.y - from.y) * Math.sin(a)));
    return { x: M.r1(from.x + Math.cos(a) * l), y: M.r1(from.y + Math.sin(a) * l), guides: [from] };
  }
  if (best) return { ...best.q, kind: "end" };
  if (!noWalls) for (const w of G.shown(floor()).walls) {
    if (skip && (skip(w, "a") || skip(w, "b"))) continue;
    if (Math.abs(M.across(w, p)) > Math.max(tol, w.t / 2) || M.project(w, p) < 0 || M.project(w, p) > M.wallLen(w)) continue;
    const d = M.wallDir(w), s = Math.abs(d.x) < 1e-6 || Math.abs(d.y) < 1e-6 ? M.project(w, { x: r(p.x), y: r(p.y) }) : r(M.project(w, p));
    const q = M.along(w, Math.max(0, Math.min(M.wallLen(w), s))); return { x: M.r1(q.x), y: M.r1(q.y), kind: "wall" };
  }
  const out = { x: r(p.x), y: r(p.y), guides: [] }; let gx = tol / 2, gy = tol / 2;
  for (const q of pts) { if (Math.abs(q.x - p.x) < gx) { gx = Math.abs(q.x - p.x); out.x = q.x; out.guides[0] = q; } if (Math.abs(q.y - p.y) < gy) { gy = Math.abs(q.y - p.y); out.y = q.y; out.guides[1] = q; } }
  out.guides = out.guides.filter(Boolean);
  return out;
}
// The point being drawn to: where the pointer is, or as far as the length typed that way.
function drawPoint() {
  const a = D.pts[D.pts.length - 1], m = mouse ? snap(mouse.p, mouse.e, { from: a }) : a;
  if (!D.typed) return m;
  if (UI.tool === "rect") {
    const [w, h] = D.typed.split(/[x*]/).map((t) => (t.trim() ? M.parseLen(t, P.units) : null));
    return { x: w == null ? m.x : a.x + (m.x < a.x ? -w : w), y: h == null ? m.y : a.y + (m.y < a.y ? -h : h) };
  }
  const l = M.parseLen(D.typed, P.units), d = M.dist(a, m); if (l == null) return m;
  const u = d < 1 ? { x: 1, y: 0 } : { x: (m.x - a.x) / d, y: (m.y - a.y) / d };
  return { x: M.r1(a.x + u.x * l), y: M.r1(a.y + u.y * l) };
}
function hit(p) {
  const all = floor(), f = G.shown(all), tol = 5 / UI.view.z; if (!f.visible) return null;
  const last = (list, test) => { for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) return list[i].id; return null; };
  const line = (pts) => pts.some((a, i) => { const w = { a, b: pts[(i + 1) % pts.length] }, s = M.project(w, p); return s >= 0 && s <= M.wallLen(w) && Math.abs(M.across(w, p)) < tol * 1.5; });
  return last(f.refs, (r) => M.dist(r, p) < refRadius(r) + tol) || last(f.openings, (o) => G.inPoly(p, G.openingRect(f.walls.find((w) => w.id === o.wall), o, tol))) ||
    last(f.walls, (w) => { const s = M.project(w, p); return Math.abs(M.across(w, p)) < w.t / 2 + tol / 2 && s > -w.t / 2 && s < M.wallLen(w) + w.t / 2; }) ||
    last(f.stairs, (s) => G.inPoly(p, G.stairOutline(s))) || last(f.rooms, (r) => r.name && Math.abs(r.x - p.x) < 45 / UI.view.z && Math.abs(r.y - p.y) < 14 / UI.view.z) ||
    last(f.areas, (a) => line(a.pts) || (G.inPoly(p, a.pts) && (a.hole || !G.roomAt(all, p)))) || last(f.roofs, (r) => line(G.roofOutline(r)) || (!f.walls.length && G.inPoly(p, G.roofOutline(r))));
}
function nearestWall(p) {
  let best = null;
  for (const w of G.shown(floor()).walls) { const s = M.project(w, p), d = Math.abs(M.across(w, p)); if (s < 0 || s > M.wallLen(w) || d > w.t / 2 + 16 / UI.view.z) continue; if (!best || d < best.d) best = { w, d }; }
  return best && best.w;
}
function openingAt(p, o, e = {}) {
  const w = nearestWall(p); if (!w) return null;
  const s = M.project(w, p), n = { ...o, wall: w.id, side: M.across(w, p) < 0 ? -1 : 1 };
  // Its edge on the grid along the wall, measured from the wall's start.
  n.at = e.altKey ? s : Math.round((s - n.w / 2) / P.grid) * P.grid + n.w / 2;
  return M.clampOpening(w, n);
}
let flipHinge = false;
function updateGhost() {
  ghost = null; snapMark = null;
  if (!mouse || drag) return;
  const t = UI.tool, d = UI.defs, f = floor();
  if (t === "select" || f.locked || !f.visible) return;
  if (PLACED[t] && (controlAt(mouse.p) || placedAt(mouse.p))) return; // on a part already there: a click adjusts it
  if (t === "door" || t === "window") { const k = d.openKind, o = openingAt(mouse.p, { id: "ghost", kind: k, ...d.opening[k], hinge: flipHinge ? "r" : "l" }, mouse.e); if (o) ghost = { opening: o, bad: !M.openingFits(f, o) }; return; }
  if (t === "room") return;
  const s = snap(mouse.p, mouse.e, { from: D && D.pts[D.pts.length - 1], noWalls: t === "stair" || t === "ref" });
  snapMark = s;
  if (t === "stair") ghost = { stair: { ...d.stair, x: s.x, y: s.y } };
  if (t === "ref") ghost = { ref: { kind: "human", name: "Character", ...d.ref, x: s.x, y: s.y } };
}

// ---------------------------------------------------------------- drawing
function commitPoint(p) {
  const f = floor(), t = UI.tool;
  if (!D) { D = { pts: [{ x: p.x, y: p.y }], typed: "" }; return renderPlan(); }
  const a = D.pts[D.pts.length - 1]; D.typed = "";
  if (t === "wall") {
    if (M.dist(a, p) < 10) { D = null; return renderAll(); }
    change(() => M.addWall(f, a, p, UI.defs.wallT));
    const closes = M.dist(p, D.pts[0]) <= M.JOIN; D.pts.push({ x: p.x, y: p.y }); if (closes) D = null;
  } else if (t === "rect") {
    if (Math.abs(p.x - a.x) < 10 || Math.abs(p.y - a.y) < 10) return;
    const r = G.rect(a.x, a.y, p.x, p.y); D = null;
    change(() => r.forEach((q, i) => M.addWall(f, q, r[(i + 1) % 4], UI.defs.wallT)));
  } else {
    if (D.pts.length > 2 && M.dist(p, D.pts[0]) < 10 / UI.view.z) return closeArea();
    if (M.dist(a, p) >= 10) D.pts.push({ x: p.x, y: p.y });
  }
  renderPlan();
}
function closeArea() {
  const pts = D ? D.pts : []; D = null;
  if (pts.length > 2 && Math.abs(G.area(pts)) > 1e4) change(() => floor().areas.push({ id: M.uid(), hole: UI.tool === "hole", pts })); else renderPlan();
}
function finishDrawing() { if (D && (UI.tool === "area" || UI.tool === "hole")) closeArea(); else { D = null; renderPlan(); } }
function placeAt(p, e) {
  const f = floor(), t = UI.tool;
  updateGhost();
  if (t === "door" || t === "window") {
    if (!ghost) return toast("Click on a wall.", true);
    if (ghost.bad) return toast("It doesn't fit there.", true);
    const o = { ...ghost.opening, id: M.uid() }; ghost = null; UI.sel = new Set([o.id]); change(() => f.openings.push(o));
  } else if (t === "stair") { const s = { ...ghost.stair, id: M.uid() }; ghost = null; UI.sel = new Set([s.id]); change(() => f.stairs.push(s)); if (!P.floors[idx() + 1]) toast("Add a floor above for these stairs to reach."); }
  else if (t === "ref") { const r = { ...ghost.ref, id: M.uid(), z: 0, path: "" }; UI.tool = "select"; UI.sel = new Set([r.id]); ghost = null; change(() => f.refs.push(r)); }
  else if (t === "room") {
    const reg = G.roomAt(f, p); if (!reg) return toast("Click inside a closed room.", true);
    let r = f.rooms.find((x) => G.roomAt(f, x) === reg); UI.tool = "select";
    if (!r) { r = { id: M.uid(), x: Math.round(p.x), y: Math.round(p.y), name: "Room" }; UI.sel = new Set([r.id]); change(() => f.rooms.push(r)); } else { UI.sel = new Set([r.id]); renderAll(); }
    const i = $("#props [data-i='0']"); if (i) { i.focus(); i.select(); }
  }
}

// ---------------------------------------------------------------- pointer
const at = (e) => { const r = cv.getBoundingClientRect(); return toPlan(e.clientX - r.left, e.clientY - r.top); };
cv.addEventListener("pointerdown", (e) => {
  cv.setPointerCapture(e.pointerId); cv.focus(); if (document.activeElement !== cv) document.activeElement?.blur?.();
  const p = at(e); mouse = { p, e };
  if (e.button === 1 || e.button === 2 || spaceDown) { drag = { kind: "pan", sx: e.clientX, sy: e.clientY, view: { ...UI.view }, right: e.button === 2 }; return; }
  if (e.button !== 0 || drag) return;
  const ctl = UI.tool === "select" || PLACED[UI.tool] ? controlAt(p) : null;
  if (UI.tool !== "select" && !ctl && !placedAt(p)) {
    if (!editable()) return;
    if (["wall", "rect", "area", "hole"].includes(UI.tool)) {
      const first = !D; commitPoint(D ? drawPoint() : snap(p, e)); updateGhost();
      if (first && UI.tool === "rect") drag = { kind: "rect", sx: e.clientX, sy: e.clientY };
    } else placeAt(p, e);
    return;
  }
  if (ctl && ctl.label) return editLabel(ctl.label);
  if (ctl && ctl.flip) return propAct(ctl.flip.k);
  const f = floor(), h = ctl && ctl.grip; ghost = null;
  if (h) {
    const before = snapshot(), was = locks(), joined = allJoints();
    if (h.kind === "vertex") drag = { kind: "vertex", before, was, item: h.item, i: h.i };
    else if (h.kind !== "end") drag = { ...h, before, was, joined, copy: { ...h.item }, half: h.kind === "size" ? { ...halfSize(h) } : null, sx: e.clientX, sy: e.clientY };
    else {
      const own = M.stems(f, h.p), ends = (own.length ? own : f.walls).flatMap((w) => ["a", "b"].filter((k) => M.dist(w[k], h.p) <= M.JOIN).map((k) => ({ w, e: k, n: null, from: { ...w[k] } })));
      drag = { kind: "end", before, was, joined, start: { ends, items: [], ops: f.openings.map((o) => [o, o.at]) }, from: { ...h.p }, skip: (w, k) => ends.some((j) => j.w === w && j.e === k) };
    }
    return;
  }
  const id = hit(p);
  if (!id) { const s = passing(p); if (s) toast(`These stairs start on ${P.floors[s.from].name}. Double-click them to go there.`); }
  if (!id) { drag = { kind: "marquee", a: p, b: p, keep: e.shiftKey ? new Set(UI.sel) : new Set() }; if (!e.shiftKey) UI.sel.clear(); return renderAll(); }
  if (e.shiftKey) { UI.sel.has(id) ? UI.sel.delete(id) : UI.sel.add(id); return renderAll(); }
  if (!UI.sel.has(id)) UI.sel = new Set([id]);
  renderAll();
  if (f.locked) return;
  const stuck = { kind: "locked", sx: e.clientX, sy: e.clientY }, s = one();
  if (s && s.list === "openings") { if (isLocked(s.item.id)) { drag = stuck; return; } drag = { kind: "opening", before: snapshot(), was: locks(), item: s.item, wall: f.walls.find((w) => w.id === s.item.wall), copy: { ...s.item }, from: p, sx: e.clientX, sy: e.clientY }; return; }
  const items = selItems(), a = items.find((x) => x.list === "walls") || items.find((x) => x.list !== "openings"); if (!a) return;
  const start = M.moveStart(f, UI.sel); if (items.some((x) => isLocked(x.item.id)) || start.ends.some((x) => isLocked(x.w.id))) { drag = stuck; return; } // it, or what would go along
  const ref = a.list === "walls" ? { ...(M.dist(a.item.a, p) < M.dist(a.item.b, p) ? a.item.a : a.item.b) } : a.list === "areas" ? { ...a.item.pts[0] } : { x: a.item.x, y: a.item.y };
  drag = { kind: "move", before: snapshot(), was: locks(), joined: allJoints(), start, from: p, ref, sx: e.clientX, sy: e.clientY, skip: (w, k) => start.ends.some((j) => j.w === w && j.e === k) };
});
cv.addEventListener("pointermove", (e) => {
  const p = at(e); mouse = { p, e: { altKey: e.altKey, shiftKey: e.shiftKey } };
  if (!drag) { const h = UI.tool === "select" ? hit(p) : placedAt(p), c = controlAt(p); hover = h; updateGhost(); cv.style.cursor = c && (UI.tool === "select" || PLACED[UI.tool]) ? cursorOf(c) : h ? "move" : UI.tool === "select" ? "default" : "crosshair"; return renderPlan(); }
  const f = floor();
  if (drag.sx !== undefined && !drag.on) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return; drag.on = true; if (drag.kind === "locked") toast("Locked, or joined to something locked. Unlock it in the list first.", true); }
  if (drag.kind === "locked") return;
  snapMark = null;
  if (drag.kind === "pan") { UI.view.x = drag.view.x - (e.clientX - drag.sx) / UI.view.z; UI.view.y = drag.view.y - (e.clientY - drag.sy) / UI.view.z; return renderPlan(); }
  if (drag.kind === "rect") { snapMark = snap(p, e); return renderPlan(); }
  if (drag.kind === "marquee") {
    drag.b = p; const b = box([drag.a, p]); UI.sel = new Set(drag.keep);
    for (const k of M.LISTS) for (const x of G.shown(f)[k]) if (k !== "openings" && (k !== "rooms" || x.name)) { const o = box(k === "walls" ? [x.a, x.b] : outlineOf(f, { list: k, item: x })); if (o.x0 >= b.x0 && o.y0 >= b.y0 && o.x1 <= b.x1 && o.y1 <= b.y1) UI.sel.add(x.id); }
    return renderPlan();
  }
  if (drag.kind === "jamb") dragJamb(drag, p, e);
  if (drag.kind === "size") dragSize(drag, p, e);
  if (drag.kind === "turn") dragTurn(drag, p, e);
  if (drag.kind === "vertex") { snapMark = snap(p, e); drag.item.pts[drag.i] = { x: snapMark.x, y: snapMark.y }; }
  if (drag.kind === "end") { snapMark = snap(p, e, { skip: drag.skip }); M.moveItems(f, new Set(), drag.start, snapMark.x - drag.from.x, snapMark.y - drag.from.y); }
  if (drag.kind === "move") {
    // The nearest end (or the item's own place) lands on the grid or on another wall's end.
    const q = { x: drag.ref.x + p.x - drag.from.x, y: drag.ref.y + p.y - drag.from.y }; snapMark = snap(q, { altKey: e.altKey }, { skip: drag.skip, noWalls: true });
    let dx = snapMark.x - drag.ref.x, dy = snapMark.y - drag.ref.y;
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    M.moveItems(f, UI.sel, drag.start, dx, dy);
  }
  if (drag.kind === "opening") {
    const c = M.along(drag.wall, drag.copy.at), n = openingAt({ x: c.x + p.x - drag.from.x, y: c.y + p.y - drag.from.y }, drag.copy, e) || (nearestWall(p) && openingAt(p, drag.copy, e));
    if (n) Object.assign(drag.item, { wall: n.wall, at: n.at, side: n.wall === drag.wall.id ? drag.copy.side : n.side });
  }
  renderLive();
});
function endDrag(e) {
  if (!drag) return;
  const d = drag; drag = null; snapMark = null;
  if (d.kind === "pan") { if (d.right && !d.on) finishDrawing(); queueAutosave(); return renderPlan(); }
  if (d.kind === "rect") { if (d.on && D) commitPoint(snap(at(e), e)); return; }
  if (d.before && snapshot() !== d.before) {
    // A door dropped over another goes back where it was.
    if (d.kind === "opening" && !M.openingFits(floor(), d.item)) { P = M.parse(d.before); tidyUi(); toast("It doesn't fit there.", true); }
    else {
      floor().walls.filter((w) => M.wallLen(w) < 10).forEach((w) => M.removeItems(floor(), new Set([w.id]))); mendAll(d.joined);
      if (!refused(d.before, d.was)) { tidyUi(); pushUndo(d.before); markDirty(); }
    }
  }
  renderAll();
}
cv.addEventListener("pointerup", endDrag);
cv.addEventListener("pointercancel", () => { cancelLive(); renderAll(); });
cv.addEventListener("pointerleave", () => { if (!drag) { mouse = null; hover = null; ghost = null; snapMark = null; renderPlan(); } });
// The browser would take the focus off a field a click has just opened (a room's name).
cv.addEventListener("mousedown", (e) => e.preventDefault());
cv.addEventListener("contextmenu", (e) => e.preventDefault());
cv.addEventListener("dblclick", (e) => { if (D && UI.tool === "wall") { D = null; renderPlan(); } else if (UI.tool === "select") { const p = at(e), id = hit(p), s = !id && passing(p); if (s) { setFloor(P.floors[s.from].id); UI.sel = new Set([s.st.id]); return renderAll(); } if (!id && G.roomAt(floor(), p) && editable()) { UI.tool = "room"; placeAt(p, e); } } });
cv.addEventListener("wheel", (e) => {
  e.preventDefault(); $("#dimEdit").blur(); const p = at(e), z = Math.max(0.003, Math.min(1.5, UI.view.z * Math.exp(-e.deltaY * 0.0015)));
  const k = UI.view.z / z; UI.view = { x: p.x - (p.x - UI.view.x) * k, y: p.y - (p.y - UI.view.y) * k, z }; renderPlan(); queueAutosave();
}, { passive: false });

// ---------------------------------------------------------------- properties
// Each field: { label, type: len | num | text | select | check | color, get, set, options, cls }. set runs inside change().
let fields = [];
const F = (label, type, o, k, more = {}) => ({ label, type, get: () => o()[k], set: (v) => { o()[k] = v; }, ...more });
function renderProps() {
  const act = document.activeElement, keep = act && act.closest && act.closest("#props") ? act.dataset.i : null;
  const f = floor(), i = idx(), s = selItems(), x = s.length === 1 ? s[0] : null, d = UI.defs;
  const get = (o) => () => o, id = x && x.item.id, cur = () => M.find(floor(), id).item, btns = [];
  let title = "", sub = "", stat = "";
  fields = []; const own = x && PLACED[UI.tool] === x.list; // just placed: its own settings, not those of the next
  if (UI.tool === "wall" || UI.tool === "rect") { title = "New walls"; fields = [F("Thickness", "len", get(d), "wallT", { ui: true, min: 10 })]; }
  else if ((UI.tool === "door" || UI.tool === "window") && !own) {
    title = "New " + M.OPENING_KINDS[d.openKind].toLowerCase(); const o = get(d.opening[d.openKind]);
    fields = [F("Kind", "select", get(d), "openKind", { ui: true, options: M.OPENING_KINDS, cls: "wide" }), F("Width", "len", o, "w", { ui: true, min: 100 }), F("Height", "len", o, "h", { ui: true, min: 100 }), F("Sill height", "len", o, "sill", { ui: true, min: 0 })];
  } else if (UI.tool === "stair" && !own) { title = "New stairs"; fields = stairFields(get(d.stair), { ui: true }); }
  else if (UI.tool === "ref") { title = "New character"; fields = [F("Height", "len", get(d.ref), "height", { ui: true, min: 100 })]; }
  else if (s.length && s.every((y) => y.list === "roofs")) {
    // One roof, or several (the wings of a house) set together.
    const rs = () => selItems().map((y) => y.item), a = rs()[0], kind = rs().every((r) => r.shape === a.shape) ? M.ROOFS[a.shape] : null, NAMES = { pitch: "num", pitch2: "num", cut: "num", bays: "num", step: "len", overhang: "len" };
    const each = (label, type, k, more = {}) => { const same = rs().every((r) => r[k] === a[k]); return { label, type, get: () => (same ? rs()[0][k] : null), set: (v) => rs().forEach((r) => (r[k] = k === "bays" ? Math.round(v) : v)), hint: same ? "" : "mixed", ...more }; };
    title = s.length > 1 ? `${s.length} roofs` : "Roof"; sub = kind ? kind.group.toLowerCase() : "";
    fields = [{ label: "Type", type: "select", cls: "wide", options: { ...(kind ? {} : { "": "Mixed" }), ...M.ROOF_SHAPES }, groups: (k) => (M.ROOFS[k] ? M.ROOFS[k].group : ""), get: () => (kind ? a.shape : ""), set: (v) => v && roofType(v) },
      ...(kind ? Object.entries(kind.p).map(([k, [label]]) => each(label, NAMES[k], k, { min: M.ROOF_LIMITS[k][0], max: M.ROOF_LIMITS[k][1] })) : []), each("Thickness", "len", "t", { min: 20, max: 2000 }),
      ...(x ? [F("Length", "len", cur, "w", { min: 500 }), F("Depth", "len", cur, "d", { min: 500 }), F("Rotation °", "num", cur, "rot")] : []), each("Raise", "len", "z")];
    btns.push(["roofs", "Pictures…"]); const hi = Math.max(...rs().map((r) => r.z + G.roofShape(r).hi)); stat = `<b>${len(hi)}</b> high`;
  } else if (s.length > 1) {
    title = `${s.length} selected`; const w = s.filter((y) => y.list === "walls").map((y) => y.item.id), ws = () => floor().walls.filter((y) => w.includes(y.id));
    if (w.length) { sub = `${w.length} wall${w.length > 1 ? "s" : ""}`; const same = (k) => new Set(ws().map((y) => y[k])).size === 1, all = (label, k, more) => ({ label, type: "len", get: () => (same(k) ? ws()[0][k] : null), set: (v) => ws().forEach((y) => (y[k] = v)), hint: same(k) ? "" : "mixed", ...more });
      fields = [all("Thickness", "t", { min: 10 }), all("Height", "h", { min: 1, empty: null, ...(same("h") ? { hint: len(M.clearHeight(P, i)) + " (floor)" } : {}) })];
      if (ws().some((y) => y.h != null)) btns.push(["floorH", "Walls to floor height"]); }
  } else if (x && x.list === "walls") {
    title = "Wall"; const w = x.item;
    fields = [{ label: "Length", type: "len", min: 10, get: () => M.wallLen(cur()), set: (v) => { const c = cur(), p = M.along(c, v), end = { ...c.b }, own = M.stems(floor(), end).filter((y) => y !== c); if (own.length) return M.translate(floor(), new Set(own.map((y) => y.id)), p.x - end.x, p.y - end.y); /* a piece: what ends it moves */ M.setEnds(floor(), floor().walls.flatMap((y) => ["a", "b"].filter((k) => M.dist(y[k], end) <= M.JOIN).map((k) => [y, k, p]))); } },
      F("Thickness", "len", cur, "t", { min: 10 }), { label: "Height", type: "len", min: 1, hint: len(M.clearHeight(P, i)) + " (floor)", get: () => cur().h, set: (v) => (cur().h = v), empty: null }];
    stat = `${f.openings.filter((o) => o.wall === w.id).length} openings`;
  } else if (x && x.list === "openings") {
    title = M.OPENING_KINDS[x.item.kind]; const w = () => floor().walls.find((y) => y.id === cur().wall), fit = (k) => ({ min: k === "sill" ? 0 : 10, set: (v) => { cur()[k] = v; M.clampOpening(w(), cur()); } });
    fields = [F("Kind", "select", cur, "kind", { options: M.OPENING_KINDS, cls: "wide" }), F("Width", "len", cur, "w", fit("w")), F("Height", "len", cur, "h", { min: 10 }), F("Sill height", "len", cur, "sill", { min: 0 }),
      { label: "From wall start", type: "len", min: 0, get: () => cur().at - cur().w / 2, set: (v) => { cur().at = v + cur().w / 2; M.clampOpening(w(), cur()); } }];
    if (x.item.kind === "door") btns.push(["flipHinge", "Flip hinge (F)"]);
    if (x.item.kind !== "window" && x.item.kind !== "opening") btns.push(["flipSide", "Flip side"]);
  } else if (x && x.list === "stairs") {
    title = "Stairs"; const k = M.stairSteps(f.height, x.item); const to = Math.max(i + 1, M.stairReach(P, i, x.item)); sub = `climbs ${len(P.floors.slice(i, to).reduce((n, y) => n + y.height, 0))}${to > i + 1 ? `, ${to - i} floors` : ""}`; fields = stairFields(cur);
    stat = `<b>${k.n}</b> risers of <b>${Math.round(k.rise)} mm</b>${to > i + 1 ? " here" : ""}<br>treads of <b>${Math.round(k.going)} mm</b>`;
  } else if (x && x.list === "areas") { title = x.item.hole ? "Hole in the slab" : "Slab"; fields = [F("Cut a hole", "check", cur, "hole")]; stat = M.fmtArea(Math.abs(G.area(x.item.pts)), P.units); }
  else if (x && x.list === "rooms") { title = "Room"; const r = G.roomAt(f, x.item); fields = [F("Name", "text", cur, "name", { cls: "wide" })]; stat = r ? `floor area <b>${M.fmtArea(r.area, P.units)}</b>` : "not enclosed by walls"; }
  else if (x && x.list === "refs") {
    const r = x.item, info = meshInfo.get(r.path); title = r.kind === "mesh" ? "Reference mesh" : "Scale character";
    fields = [F("Name", "text", cur, "name", { cls: "wide" }), F("Height", "len", cur, "height", r.kind === "mesh" ? { min: 1, empty: 0, hint: info && info.height ? len(info.height) : "as in file", get: () => cur().height || null } : { min: 100 }), F("Rotation °", "num", cur, "rot"), F("Raise", "len", cur, "z")];
    if (r.kind === "human") for (const [n, h] of [["Adult", 1800], ["Short", 1600], ["Child", 1200]]) btns.push(["refH:" + h, n]); else { btns.push(["natural", "Size as in file"]); if (missing.has(r.path)) btns.push(["relink", "Find file…"]); }
  } else {
    title = f.name; sub = M.floorType(P, i); const rooms = G.plan(f).regions;
    fields = [F("Name", "text", floor, "name", { cls: "wide", need: true }), F(f.roof ? "Parapet height" : "Height, floor to floor", "len", floor, "height", { min: 100 }), F("Slab thickness", "len", floor, "slab", { min: 0, max: 5000 }), F("Colour", "color", floor, "color"),
      { bar: true }, F("Building", "text", () => P, "name", { cls: "wide", need: true }), F("Units", "select", () => P, "units", { options: { m: "Metric", ft: "Feet, inches" }, set: (v) => { P.units = v; P.grid = v === "ft" ? 152.4 : 100; } }),
      { label: "Grid", type: "select", options: P.units === "ft" ? { 25.4: '1"', 76.2: '3"', 152.4: '6"', 304.8: "1'" } : { 10: "1 cm", 50: "5 cm", 100: "10 cm", 250: "25 cm", 500: "50 cm", 1000: "1 m" }, get: () => P.grid, set: (v) => (P.grid = +v) }];
    if (!f.roof && f.id !== P.ground) btns.push(["ground", "Make ground floor"]);
    const el = M.elevations(P);
    stat = `level <b>${len(el[i])}</b> · <b>${rooms.length}</b> room${rooms.length === 1 ? "" : "s"}, <b>${M.fmtArea(rooms.reduce((n, r) => n + r.area, 0), P.units)}</b><br>building <b>${len(el[el.length - 1] + P.floors[P.floors.length - 1].height - el[0])}</b> from bottom to top`;
  }
  if (own) btns.push(["next", "Set up the next one"]);
  if (s.length && (UI.tool === "select" || own)) btns.push(["dup", "Duplicate"], ["del", "Delete"]);
  const lock = s.length && (f.locked || s.some((y) => isLocked(y.item.id))) ? "disabled" : "";
  $("#props").innerHTML = `<div class="ttl"><b>${esc(title)}</b><small>${esc(sub)}</small></div>` + fields.map((q, n) => {
    if (q.bar) return '<span class="bar"></span>';
    const v = q.get(), a = `data-i="${n}" ${lock}`;
    if (q.type === "check") return `<label class="check"><input type="checkbox" ${a} ${v ? "checked" : ""}><span>${esc(q.label)}</span></label>`;
    if (q.type === "select") return `<label class="${q.cls || ""}"><span>${esc(q.label)}</span><select ${a}>${Object.entries(q.options).sort((m, o) => (isNaN(m[0]) ? 0 : m[0] - o[0])).map(([k, l], n, all) => { const g = q.groups ? q.groups(k) : "", was = q.groups && n ? q.groups(all[n - 1][0]) : ""; return `${g !== was ? `${was ? "</optgroup>" : ""}${g ? `<optgroup label="${esc(g)}">` : ""}` : ""}<option value="${esc(k)}" ${String(k) === String(v) ? "selected" : ""}>${esc(l)}</option>`; }).join("")}</select></label>`;
    return `<label class="${q.cls || ""}"><span>${esc(q.label)}</span><input ${a} ${q.type === "color" ? 'type="color"' : ""} value="${esc(v == null ? "" : q.type === "len" ? len(v) : v)}" placeholder="${esc(q.hint || "")}"></label>`;
  }).join("") + btns.map(([k, l]) => `<button data-p="${k}" class="${k === "del" ? "danger" : ""}" ${lock}>${esc(l)}</button>`).join("") + (stat ? `<div class="stat">${stat}</div>` : "");
  if (keep != null) { const el = $(`#props [data-i="${keep}"]`); if (el) { el.focus(); if (el.select && el.type !== "color") el.select(); } }
}
function stairFields(o, more = {}) {
  const i = idx();
  return [F("Kind", "select", o, "kind", { options: M.STAIR_KINDS, cls: "wide", ...more, set: (v) => { const s = o(); s.kind = v; if (v === "u" && s.w < 1600) { s.w = 2100; s.run = 3200; } if (v === "straight" && s.w > 1600) { s.w = 1000; s.run = 4200; } } }),
    { label: "Goes up to", type: "select", cls: "wide", ...more, options: { "": P.floors[i + 1] ? P.floors[i + 1].name : "Next floor", ...Object.fromEntries(P.floors.slice(i + 2).map((f) => [f.id, f.name])), top: "Always the top floor" },
      get: () => (o().to === "top" || P.floors.findIndex((f) => f.id === o().to) > i + 1 ? o().to : ""), set: (v) => { if (v) o().to = v; else delete o().to; } },
    F("Width", "len", o, "w", { min: 200, ...more }), F("Length", "len", o, "run", { min: 300, ...more }), F("Rotation °", "num", o, "rot", more)];
}
$("#props").addEventListener("change", (e) => {
  const q = fields[e.target.dataset.i]; if (!q) return;
  let v = q.type === "check" ? e.target.checked : e.target.value;
  if (q.type === "len" || q.type === "num") {
    if (!String(v).trim() && "empty" in q) v = q.empty;
    else { v = q.type === "len" ? M.parseLen(v, P.units) : M.num(v, null); if (v == null) toast("Not a number.", true); else v = Math.max(q.min ?? -1e6, Math.min(q.max ?? 1e6, v)); if (v == null) return setTimeout(renderProps); }
  }
  if (q.type === "text") { v = v.trim(); if (!v && q.need) return setTimeout(renderProps); }
  // After the focus has moved to the next field, which renderProps then keeps.
  setTimeout(() => { if (q.ui) { q.set(v); renderProps(); updateGhost(); renderPlan(); } else change(() => q.set(v)); });
});
$("#props").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") { renderProps(); document.activeElement?.blur?.(); } });
$("#props").addEventListener("click", (e) => { const b = e.target.closest("[data-p]"); if (b) propAct(b.dataset.p); });
async function propAct(k) {
  const x = one();
  if (k === "del") return removeSel(); if (k === "dup") return duplicateSel();
  if (k === "roofs") return roofPictures();
  if (k === "next") { UI.sel.clear(); return renderAll(); }
  if (k === "ground") return change(() => { P.ground = UI.floor; });
  if (k === "floorH") return change(() => selItems().forEach((y) => { if (y.list === "walls") y.item.h = null; }));
  if (!x) return;
  if (k === "relink") { const p = await NATIVE.pickMesh(); if (p) { const old = x.item.path; change(() => P.floors.forEach((f) => f.refs.forEach((r) => { if (r.path === old) r.path = p; }))); } return; }
  change(() => {
    if (k === "flipHinge") x.item.hinge = x.item.hinge === "l" ? "r" : "l";
    if (k === "flipSide") x.item.side *= -1;
    if (k === "natural") x.item.height = 0;
    if (k.startsWith("refH:")) x.item.height = +k.slice(5);
  });
}

// ---------------------------------------------------------------- edit commands
function removeSel() { if (UI.sel.size && editable()) change(() => { M.removeItems(floor(), UI.sel); UI.sel.clear(); }); }
let clip = null;
function copySel() { const c = M.newFloor(); if (!M.copyItems(floor(), c, UI.sel).length) return UI.sel.size ? toast("A door or window is copied with its wall: select the wall.", true) : null; clip = { floor: UI.floor, data: c }; toast("Copied. Paste on any floor with Ctrl+V."); }
function pasteClip(c, from) {
  if (!c || !editable()) return;
  change(() => { const f = floor(), made = M.copyItems(c, f); for (const id of made) { const x = M.find(f, id).item; delete x.hidden; delete x.locked; } f.rooms = f.rooms.filter((x) => x.name || x.hidden || x.locked); UI.tool = "select"; UI.sel = new Set(made.filter((id) => M.find(f, id).list !== "openings")); if (from === UI.floor) { const d = Math.max(P.grid, 500); copyOffset(f, d); } });
}
// Copies alone: not joined to what they lie on, so they are moved without it.
function copyOffset(f, d) { const lone = { ...M.newFloor() }; for (const k of M.LISTS) lone[k] = f[k].filter((x) => UI.sel.has(x.id)); M.translate(lone, UI.sel, d, d); }
function duplicateSel() { const c = M.newFloor(); if (!UI.sel.size) return; if (!M.copyItems(floor(), c, UI.sel).length) return toast("Select the wall to duplicate it with its openings.", true); pasteClip(c, UI.floor); }
function rotateSel(k) {
  if (UI.tool === "stair" && (ghost || !one())) { UI.defs.stair.rot = (UI.defs.stair.rot + k * 90 + 360) % 360; updateGhost(); renderProps(); return renderPlan(); }
  if (UI.tool === "ref") { UI.defs.ref.rot = (UI.defs.ref.rot + k * 45 + 360) % 360; updateGhost(); return renderPlan(); }
  const s = selItems().filter((x) => "rot" in x.item); if (s.length && editable()) change(() => s.forEach(({ list, item }) => { item.rot = (item.rot + k * (list === "refs" ? 15 : 90) + 360) % 360; }));
}
// The floor whose walls the roof stands on.
function roofBase() { let i = P.floors.length - 1; while (i > 0 && (P.floors[i].roof || !P.floors[i].walls.length)) i--; return P.floors[i]; }
const likeRoof = (a, b) => ["x", "y", "w", "d"].every((k) => Math.abs(a[k] - b[k]) < 2) && Math.abs(a.rot - b.rot) < 0.1;
// Fitted over the walls: a new roof is of the kind last chosen, and one already there keeps its kind and its measures.
function fitRoof() {
  const layer = P.floors.find((f) => f.roof), old = layer && layer.roofs[0], spec = old ? { ...old, id: 0 } : { shape: UI.defs.roof, ...M.roofMeasures(UI.defs.roof), t: 200, z: 0 }; delete spec.hidden; delete spec.locked;
  const made = G.fitRoofs(roofBase(), spec); if (!made) return toast("Draw some walls first: the roof is fitted over them.", true);
  if (layer && layer.locked) return toast(`${layer.name} is locked.`, true);
  change(() => { const f = M.addFloor(P, "roof"); f.visible = true; UI.floor = f.id; UI.tool = "select"; f.roofs = made.map((r) => ({ ...r, id: M.uid() })); UI.sel = new Set(f.roofs.map((r) => r.id)); });
}
// Makes the selected roofs another kind (inside change()). Roofs still as they were fitted are fitted again, since a kind
// may cover the wings of a house in its own way; any that were moved or resized stay where they are.
function roofType(shape) {
  const f = floor(), list = selItems().filter((x) => x.list === "roofs").map((x) => x.item); if (!list.length) return; UI.defs.roof = shape;
  const fitted = f.roof && list.length === f.roofs.length ? G.fitRoofs(roofBase(), { ...list[0], id: 0 }) : null;
  if (fitted && fitted.length === list.length && fitted.every((a, i) => likeRoof(a, list[i]))) { f.roofs = G.fitRoofs(roofBase(), M.roofAs(list[0], shape)).map((r, i) => ({ ...r, id: list[i] ? list[i].id : M.uid() })); UI.sel = new Set(f.roofs.map((r) => r.id)); return; }
  for (const r of list) { const n = M.roofAs(r, shape); for (const k of Object.keys(r)) if (!["id", "hidden", "locked"].includes(k)) delete r[k]; Object.assign(r, n); }
}
// A small picture of a kind of roof on a box, from its real shape.
function roofPicture(cv2, shape) {
  const long = M.ROOFS[shape].group === "Industrial", r = { shape, x: 0, y: 0, rot: 0, z: 0, t: 200, w: shape === "pyramid" ? 7000 : long ? 13000 : 9000, d: long ? 9000 : 7000, ...M.roofMeasures(shape) }, m = G.roofMesh(r), c = cv2.getContext("2d"), W = cv2.width, H = cv2.height;
  const a = -0.62, b = 0.5, view = ([x, y, z]) => { const u = x * Math.cos(a) - z * Math.sin(a), v = x * Math.sin(a) + z * Math.cos(a); return [u, -y * Math.cos(b) + v * Math.sin(b), v * Math.cos(b) + y * Math.sin(b)]; }, tris = [];
  // Each triangle with its own light, nearest point first (a depth for every pixel).
  const add = (pos, col) => { for (let i = 0; i < pos.length; i += 9) { const p = [0, 3, 6].map((k) => [pos[i + k], pos[i + k + 1], pos[i + k + 2]]), u = p[1].map((v, k) => v - p[0][k]), v = p[2].map((x, k) => x - p[0][k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1, s = Math.max(0.35, Math.min(1.1, 0.6 + 0.4 * ((n[1] * 0.75 + n[2] * 0.6 - n[0] * 0.3) / l))); tris.push({ q: p.map(view), col: col.map((x) => x * s) }); } };
  const x = r.w / 2000, z = r.d / 2000, h = -2.6, c4 = [[-x, z], [x, z], [x, -z], [-x, -z]], wall = [];
  c4.forEach(([ax, az], i) => { const [bx, bz] = c4[(i + 1) % 4]; wall.push(ax, h, az, bx, h, bz, bx, 0, bz, ax, h, az, bx, 0, bz, ax, 0, az); });
  add(wall, [176, 182, 190]); add(m.walls.pos, [196, 202, 210]); add(m.glass.pos, [110, 185, 225]); add(m.roof.pos, long ? [128, 146, 166] : [186, 112, 90]);
  const all = tris.flatMap((t) => t.q), x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0])), y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1])), k = Math.min((W - 12) / (x1 - x0), (H - 12) / (y1 - y0)), img = c.createImageData(W, H), deep = new Float32Array(W * H).fill(-Infinity);
  for (const { q, col } of tris) {
    const [A, B, C] = q.map((p) => [W / 2 + (p[0] - (x0 + x1) / 2) * k, H / 2 + (p[1] - (y0 + y1) / 2) * k, p[2]]), S = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]); if (Math.abs(S) < 1e-6) continue;
    for (let py = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))); py <= Math.min(H - 1, Math.max(A[1], B[1], C[1])); py++) for (let px = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))); px <= Math.min(W - 1, Math.max(A[0], B[0], C[0])); px++) {
      const X = px + 0.5, Y = py + 0.5, u = ((X - A[0]) * (C[1] - A[1]) - (Y - A[1]) * (C[0] - A[0])) / S, v = ((B[0] - A[0]) * (Y - A[1]) - (B[1] - A[1]) * (X - A[0])) / S; if (u < 0 || v < 0 || u + v > 1) continue;
      const d = A[2] + u * (B[2] - A[2]) + v * (C[2] - A[2]), n = py * W + px; if (d > deep[n]) { deep[n] = d; img.data.set([col[0], col[1], col[2], 255], n * 4); }
    }
  }
  c.putImageData(img, 0, 0);
}
async function roofPictures() {
  const now = one() && one().item.shape, card = ([k, v]) => `<button data-m="${k}" class="${k === now ? "on" : ""}"><canvas width="200" height="124" data-roof="${k}"></canvas>${esc(v.name)}</button>`;
  const shown = modal(["Residential", "Industrial"].map((g) => `<h3>${g} roofs</h3><div class="roofs">${Object.entries(M.ROOFS).filter(([, v]) => v.group === g).map(card).join("")}</div>`).join("") + `<div class="btns"><button data-m="cancel">Cancel</button></div>`);
  for (const el of document.querySelectorAll("#modal [data-roof]")) roofPicture(el, el.dataset.roof);
  const k = await shown; if (k && M.ROOFS[k]) change(() => roofType(k));
}
async function importMesh(path) {
  if (!editable()) return;
  const p = path || (NATIVE && (await NATIVE.pickMesh())); if (!p) return;
  const r = { id: M.uid(), kind: "mesh", name: p.split(/[\\/]/).pop().replace(/\.\w+$/, ""), x: Math.round(UI.view.x / P.grid) * P.grid, y: Math.round(UI.view.y / P.grid) * P.grid, z: 0, rot: 0, height: 0, path: p };
  UI.tool = "select"; UI.sel = new Set([r.id]); change(() => floor().refs.push(r));
}
const addFloor = (kind) => change(() => { UI.floor = M.addFloor(P, kind, idx()).id; UI.sel.clear(); D = null; });
function walk() {
  if (!V) return; if (V.walking) return V.walk(false);
  if (UI.layout === "plan") { UI.layout = "split"; renderAll(); }
  const s = one(), f = floor(), r = s && s.list === "refs" ? s.item : G.shown(f).refs.find((x) => x.kind === "human");
  const reg = G.plan(f).regions.slice().sort((a, b) => b.area - a.area)[0], p = r || (reg ? G.labelPoint(reg) : { x: UI.view.x, y: UI.view.y });
  const h = r && r.kind === "human" ? r.height : 1800; V.walk(true, { floor: idx(), x: p.x, y: p.y, z: r ? r.z : 0, rot: r ? r.rot : 0, height: h, ref: r && r.id });
}

// ---------------------------------------------------------------- layers panel
$("#layers").addEventListener("click", (e) => {
  const el = e.target.closest(".layer,.node"); if (!el || e.target.id === "rename") return;
  const t = e.target.closest("[data-tw]"); if (t) { UI.open[t.dataset.tw] = !isOpen(t.dataset.tw); queueAutosave(); return renderLayers(); }
  const k = e.target.closest("[data-f]"); if (k) return flip(P.floors[+el.dataset.i], el.dataset, k.dataset.f);
  if (el.classList.contains("node")) return pickNode(el, e);
  const f = P.floors[+el.dataset.i], b = e.target.closest("[data-l]");
  if (b) return change(() => { f[b.dataset.l] = !f[b.dataset.l]; });
  setFloor(f.id);
});
// Hides or shows, locks or unlocks a part or a room. A room without a name gets a nameless mark to carry it.
function flip(f, { item, room }, k) {
  change(() => {
    if (item) { const x = M.find(f, item).item; if (x[k]) delete x[k]; else x[k] = true; }
    else {
      const n = allRooms(G.tree(f)).find((x) => x.key === room), open = isOpen(room); let x = n.label;
      if (!x) { const p = G.labelPoint(n.reg); f.rooms.push((x = { id: M.uid(), x: Math.round(p.x), y: Math.round(p.y), name: "" })); }
      if (x[k]) delete x[k]; else x[k] = true;
      if (!x.name && !x.hidden && !x.locked) f.rooms = f.rooms.filter((y) => y !== x);
      UI.open[allRooms(G.tree(f)).find((y) => y.reg === n.reg).key] = open;
    }
    const h = G.state(f).hidden; if (f.id === UI.floor) UI.sel = new Set([...UI.sel].filter((id) => !h.has(id) && M.find(f, id)));
  }, true);
}
// A row of the list selects like a click on the plan; a room's row selects all that is in the room.
function pickNode(el, e) {
  const f = P.floors[+el.dataset.i], ids = el.dataset.item ? [el.dataset.item] : roomIds(allRooms(G.tree(f)).find((n) => n.key === el.dataset.room));
  if (f.id !== UI.floor) setFloor(f.id);
  const was = [...UI.sel].join(), more = e.shiftKey || e.ctrlKey, off = more && ids.every((id) => UI.sel.has(id)); if (!more) UI.sel.clear(); for (const id of ids) off ? UI.sel.delete(id) : UI.sel.add(id);
  if (UI.tool === "select" && !D && was === [...UI.sel].join()) return; // the row stays, for a double-click
  UI.tool = "select"; D = null; listed.sel = [...UI.sel].join(); renderAll();
}
$("#layers").addEventListener("dblclick", (e) => { const r = e.target.closest(".room"); if (r && !e.target.closest("button,input") && editable()) { UI.renaming = r.dataset.room; return renderLayers(); } const el = e.target.closest(".layer"); if (!el || e.target.closest("button,input")) return; UI.renaming = P.floors[+el.dataset.i].id; renderLayers(); });
function endRename(ok) { const id = UI.renaming, v = $("#rename")?.value.trim(); if (!id) return; UI.renaming = null; 
  const f = P.floors.find((x) => x.id === id), n = !f && allRooms(G.tree(floor())).find((x) => x.key === id);
  if (ok && v && f) change(() => { f.name = v; });
  else if (ok && v && n) change(() => { if (n.label) n.label.name = v; else { const p = G.labelPoint(n.reg), r = { id: M.uid(), x: Math.round(p.x), y: Math.round(p.y), name: v }; floor().rooms.push(r); if (UI.open[id] === false) UI.open[r.id] = false; UI.sel.add(r.id); } });
  else renderLayers();
}
$("#layers").addEventListener("focusout", (e) => { if (e.target.id === "rename") endRename(true); });
$("#layers").addEventListener("keydown", (e) => { if (e.target.id !== "rename") return; e.stopPropagation(); if (e.key === "Enter") endRename(true); if (e.key === "Escape") endRename(false); });
let dragLayer = -1;
const dropAt = (e) => { const el = e.target.closest(".layer"); if (!el) return null; const r = el.getBoundingClientRect(), over = e.clientY < r.top + r.height / 2; return { el, over, to: +el.dataset.i + (over ? 1 : 0) }; };
const clearDrop = () => $$(".layer.before,.layer.after").forEach((x) => x.classList.remove("before", "after"));
$("#layers").addEventListener("dragstart", (e) => { dragLayer = +e.target.closest(".layer").dataset.i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); setTimeout(() => $("#layers").classList.add("moving")); }); // only floors while one is dragged
$("#layers").addEventListener("dragover", (e) => { if (dragLayer < 0) return; const d = dropAt(e); clearDrop(); if (d) { e.preventDefault(); d.el.classList.add(d.over ? "before" : "after"); } });
$("#layers").addEventListener("drop", (e) => { e.preventDefault(); const d = dropAt(e), i = dragLayer; dragLayer = -1; clearDrop(); $("#layers").classList.remove("moving"); if (d && i >= 0) change(() => M.moveFloor(P, i, d.to)); });
$("#layers").addEventListener("dragend", () => { dragLayer = -1; clearDrop(); $("#layers").classList.remove("moving"); });
let opBefore = null;
$("#opacity").addEventListener("input", (e) => { opBefore ??= snapshot(); floor().opacity = e.target.value / 100; $("#opacityV").textContent = e.target.value + "%"; renderLive(); });
$("#opacity").addEventListener("change", () => { if (opBefore && opBefore !== snapshot()) { pushUndo(opBefore); markDirty(); } opBefore = null; renderAll(); $("#opacity").blur(); });

// ---------------------------------------------------------------- dialogs & files
function modal(html, onOk) {
  return new Promise((done) => {
    $("#modal").innerHTML = html; $("#modalBack").classList.remove("hidden");
    const close = (v) => { $("#modalBack").classList.add("hidden"); $("#modalBack").onclick = null; modal.close = null; done(v); };
    modal.close = () => close(null);
    $("#modalBack").onclick = (e) => { if (e.target.id === "modalBack") return close(null); const b = e.target.closest("[data-m]"); if (b) close(b.dataset.m === "cancel" ? null : onOk ? onOk() : b.dataset.m); };
    ($("#modal .primary") || $("#modal button"))?.focus();
  });
}
const confirmDiscard = async () => !UI.dirty || (await modal(`<h3>Unsaved changes</h3><p class="note">This building has changes that aren't saved. Go on without them?</p><div class="btns"><button data-m="cancel">Cancel</button><button class="primary" data-m="ok">Discard changes</button></div>`)) === "ok";
const BLDG = [{ name: "Building", extensions: ["bldg"] }];
function load(text, path) {
  const n = M.parse(text); // throws before anything is touched
  P = n; mendAll(); undo.length = redo.length = 0; D = drag = null; UI.sel.clear(); UI.floor = P.ground; UI.filePath = path; UI.tool = "select"; missing.clear();
  markDirty(false); renderAll(); framePlan(); if (V) { V.auto = true; V.frame(); }
}
async function openDoc() {
  if (!(await confirmDiscard())) return;
  const r = await NATIVE.openFile({ filters: BLDG }); if (!r) return;
  if (r.error) return toast(r.error, true);
  try { load(r.text, r.path); } catch (err) { toast(err.message, true); }
}
async function saveDoc(as) {
  const data = snapshot(), r = await NATIVE.saveFile({ path: as ? null : UI.filePath, defaultName: UI.filePath || safeName() + ".bldg", filters: BLDG, data });
  if (!r) return; if (r.error) return toast("Not saved: " + r.error, true);
  UI.filePath = r; markDirty(snapshot() !== data); toast("Saved.");
}
const safeName = () => P.name.replace(/[\\/:*?"<>|]+/g, "_") || "Building";
function planPng() {
  // The active floor, black on white, at 1 px per cm (within reason).
  const i = idx(), b = box(extent(P.floors[i])); if (!b) return null;
  const m = 600, w = b.x1 - b.x0 + 2 * m, h = b.y1 - b.y0 + 2 * m, z = Math.min(0.2, 6000 / Math.max(w, h)), c = document.createElement("canvas");
  c.width = Math.ceil(w * z); c.height = Math.ceil(h * z); const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.setTransform(z, 0, 0, z, (m - b.x0) * z, (m - b.y0) * z); drawFloor(g, i, 1.6 / z, PAPER);
  const bin = atob(c.toDataURL("image/png").split(",")[1]); return Uint8Array.from(bin, (x) => x.charCodeAt(0));
}
const FORMATS = { glb: "GLB: Blender, Unreal, Unity, Godot, the web", gltf: "glTF: the same as GLB, as text in one file", fbx: "FBX: Unreal, Unity, Maya, 3ds Max", obj: "OBJ + MTL: nearly everything", stl: "STL: 3D printing and CAD, no colours", ply: "PLY: with colours on the points", usdz: "USDZ: Apple AR, USD programs", png: "PNG: a picture of the plan of the active floor" };
const LOOSE = { obj: ["y", 1], stl: ["z", 1000], ply: ["z", 1] }; // these files don't say which way is up or how long a unit is
const UNITS = [[1, "Metres"], [100, "Centimetres"], [1000, "Millimetres"], [1 / 0.3048, "Feet"], [1 / 0.0254, "Inches"]];
const remember = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full */ } }, recall = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } };
const opts = (list, on) => list.map(([v, t]) => `<option value="${esc(String(v))}"${String(v) === String(on) ? " selected" : ""}>${esc(t)}</option>`).join("");
async function exportDoc() {
  const was = { kind: "glb", ...recall("export") };
  const shown = modal(`<h3>Export</h3><label><span>Format</span><select id="xf">${opts(Object.entries(FORMATS), was.kind)}</select></label>` +
    `<div class="cols" id="xl"><label><span>Up axis</span><select id="xu">${opts([["y", "Y up"], ["z", "Z up"]])}</select></label><label><span>Units</span><select id="xs">${opts(UNITS)}</select></label></div>` +
    `<div id="x3"><label><span>Origin</span><select id="xo">${opts([["plan", "Where the plan has it"], ["centre", "Middle of the building, at ground level"]], was.origin)}</select></label><label class="check"><input type="checkbox" id="xr"> Include the scale characters and reference meshes</label></div>` +
    `<p class="note" id="xn"></p><div class="btns"><button data-m="cancel">Cancel</button><button class="primary" data-m="ok">Export</button></div>`, () => ({ kind: $("#xf").value, refs: $("#xr").checked, centre: $("#xo").value === "centre", up: $("#xu").value, scale: +$("#xs").value }));
  const sync = () => {
    const k = $("#xf").value, l = LOOSE[k]; $("#xl").classList.toggle("hidden", !l); $("#x3").classList.toggle("hidden", k === "png"); if (l) { $("#xu").value = l[0]; $("#xs").value = l[1]; }
    $("#xn").textContent = k === "png" ? "The active floor, black on white." : (k === "stl" || k === "ply" ? "Every visible floor in one mesh." : `Every visible floor is its own object, with a mesh for its walls, floor, glass, stairs and roof. ${{ fbx: "In centimetres, Y up.", obj: "" }[k] ?? "In metres, Y up."}`) + " Hidden floors are left out." + (k === "glb" || k === "gltf" ? "" : " Reference meshes come without their textures" + (k === "stl" ? " and colours." : ".")); // rigs too, but they are posed
  };
  $("#xf").onchange = sync; sync();
  const o = await shown; if (!o) return;
  remember("export", { kind: o.kind, origin: o.centre ? "centre" : "plan" });
  try {
    const png = o.kind === "png", bytes = png ? planPng() : null, out = png ? bytes && { data: bytes } : await V.exportMesh(P, o.kind, o);
    if (!out || !out.data.length) return toast("Nothing to export yet.", true);
    const name = png ? `${safeName()} - ${floor().name.replace(/[\\/:*?"<>|]+/g, "_")}` : safeName();
    const r = await NATIVE.saveFile({ defaultName: `${name}.${o.kind}`, filters: [{ name: o.kind.toUpperCase(), extensions: [o.kind] }], ...out });
    if (r && r.error) toast("Not exported: " + r.error, true); else if (r) { toast("Exported."); NATIVE.showItem(r); }
  } catch (err) { toast("Export failed: " + err.message, true); }
}
// Into a Hyperborea project (hyperborea.js). The dialog lists what would be written before anything is.
async function exportGame() {
  const was = recall("hyperborea"); let list = await NATIVE.hbProjects(was.root); if (list.error) return toast(list.error, true);
  let whole, floors; try { whole = await V.exportGame(P, false); floors = await V.exportGame(P, true); } catch (err) { return toast("Export failed: " + err.message, true); }
  const read = () => { const data = $("#hs").value === "floors" ? floors : whole; return { root: $("#hp").value, level: $("#hl").value, name: P.name, split: $("#hs").value, data, parts: data.map((p) => ({ floor: p.floor, y: p.y, solid: !!p.solid, glass: !!p.glass })) }; };
  const shown = modal(`<h3>Export to Hyperborea</h3><label><span>Project</span><div class="row"><select id="hp"></select><button data-hb="pick">Choose folder...</button></div></label>` +
    `<div class="cols"><label><span>Meshes</span><select id="hs">${opts([["whole", "The building as one"], ["floors", "One per floor, to show or hide"]], was.split)}</select></label><label><span>Structure prefab</span><select id="hl"></select></label></div>` +
    `<div id="hw"></div><p class="note">In metres, from the middle of the building. Hidden floors and scale references are left out. The Hyperborea editor turns the files into meshes: at once if it has the project open, otherwise when it next opens it. Exporting again updates them. If a new building doesn't show up in the level, reopen the level.</p>` +
    `<div class="btns"><button data-m="cancel">Cancel</button><button class="primary" data-m="ok" id="hgo" disabled>Export</button></div>`, read);
  let turn = 0;
  const check = async () => {
    const me = ++turn, { data, ...o } = read(), r = o.root ? await NATIVE.hbPlan(o) : { error: "Choose the game project's folder: the one with the .hbproject file." }; if (me !== turn || !$("#hw")) return;
    $("#hgo").disabled = !!(r.error || r.problems.length);
    $("#hw").innerHTML = r.error ? `<p class="bad">${esc(r.error)}</p>` : r.problems.map((x) => `<p class="bad">${esc(x)}</p>`).join("") + `<ul>${r.writes.map((x) => `<li><b>${x.state}</b> ${esc(x.file)}</li>`).join("")}</ul>` + r.notes.map((x) => `<p>${esc(x)}</p>`).join("");
  };
  const levels = () => { const p = list.find((x) => x.root === $("#hp").value); $("#hl").innerHTML = opts([["", "None: only the meshes"], ...(p ? p.levels : []).map((l) => [l, "Add to " + l])], p && p.root === was.root ? was.level : ""); };
  const fill = (on) => { $("#hp").innerHTML = opts(list.map((p) => [p.root, `${p.name}  (${p.root})`]), on); levels(); return check(); };
  $("#hp").onchange = () => { levels(); check(); }; $("#hs").onchange = $("#hl").onchange = check;
  $("[data-hb=pick]").onclick = async (e) => { e.preventDefault(); const r = await NATIVE.hbPick(); if (!r) return; if (r.error) return toast(r.error, true); list = [r, ...list.filter((x) => x.root !== r.root)]; fill(r.root); };
  fill(was.root);
  const o = await shown; if (!o) return;
  const r = await NATIVE.hbExport(o); if (r.error) return toast("Not exported: " + r.error, true);
  remember("hyperborea", { root: o.root, level: o.level, split: o.split }); toast(`${r.base} exported to Hyperborea.` + (r.files.some((f) => /\.hybrazil\.json$/.test(f)) ? " Press Rescan in the HyBrazil panel if the editor is open." : ""));
}
const help = () => modal(`<h3>Building Designer</h3><table>${TOOLS.map((t) => `<tr><td><kbd>${t[2]}</kbd> ${t[1]}</td><td>${esc(t[3])}</td></tr>`).join("")}
<tr><td>Plan view</td><td>Wheel zooms; middle or right drag, or <kbd>Space</kbd> + drag, pans; <kbd>F</kbd> fits. <kbd>Tab</kbd> switches 2D, split and 3D.</td></tr>
<tr><td>Floors</td><td><kbd>PgUp</kbd> <kbd>PgDn</kbd> change floor; drag layers to restack; <kbd>Ctrl+J</kbd> duplicates one. The roof stays on top.</td></tr>
<tr><td>Rooms</td><td>A floor opens (▸) to its rooms, and a room to what is in it. Click a row to select it, a room to select all of it; double-click a room to name it. ⇄ marks what two rooms share. The eye and the lock work on a floor, a room or a single part; hidden parts are left out of exports too.</td></tr>
<tr><td>Editing</td><td><kbd>Ctrl+C</kbd> <kbd>Ctrl+V</kbd> copy between floors, <kbd>Ctrl+D</kbd> duplicate, <kbd>Del</kbd> delete, arrows nudge by the grid, <kbd>Ctrl+Z</kbd> <kbd>Ctrl+Y</kbd> undo and redo.</td></tr>
<tr><td>Export</td><td><kbd>Ctrl+E</kbd> a mesh file or the plan, <kbd>Ctrl+Shift+E</kbd> into a Hyperborea project.</td></tr>
<tr><td>3D view</td><td>Drag orbits, right drag pans, wheel zooms, click selects. A selected character has a move gizmo. Walk: WASD, drag to look, Shift runs, Esc leaves.</td></tr></table><div class="btns"><button class="primary" data-m="ok">Close</button></div>`);

const ACTS = {
  new: async () => { if (await confirmDiscard()) load(M.serialize(M.newProject()), null); }, open: openDoc, save: () => saveDoc(false), saveas: () => saveDoc(true), undo: doUndo, redo: doRedo, export: exportDoc, hyperborea: exportGame, help,
  addFloor: () => addFloor("above"), addBasement: () => addFloor("basement"), addRoof: () => addFloor("roof"),
  dupFloor: () => (floor().roof ? toast("The roof can't be duplicated.", true) : change(() => { UI.floor = M.duplicateFloor(P, idx()).id; UI.sel.clear(); })),
  delFloor: () => change(() => { const i = idx(); if (!M.deleteFloor(P, i)) return toast("A building needs at least one floor.", true); UI.floor = P.floors[Math.min(i, P.floors.length - 1)].id; UI.sel.clear(); D = null; }),
  framePlan, fitRoof, importMesh: () => importMesh(), walk, frame3d: () => { if (V) { V.auto = true; V.frame(); } }, viewTop: () => V && V.topView(),
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act],[data-tool],[data-mode],[data-layout]"); if (!b || b.disabled) return;
  const d = b.dataset; b.blur();
  if (d.tool) setTool(d.tool); else if (d.mode) { UI.mode = d.mode; renderAll(); queueAutosave(); } else if (d.layout) setLayout(d.layout); else ACTS[d.act]();
});
function setLayout(l) { UI.layout = l; renderAll(); queueAutosave(); }
$("#probBar").addEventListener("click", () => { UI.probOpen = !UI.probOpen; renderProblems(); });
$("#probList").addEventListener("click", (e) => { const el = e.target.closest("[data-prob]"); if (!el) return; const p = renderProblems.list[+el.dataset.prob]; UI.tool = "select"; UI.floor = P.floors[p.floor].id; UI.sel = new Set(p.id ? [p.id] : []); D = null; renderAll(); });
$("#onion").addEventListener("change", (e) => { UI.onion = e.target.value; e.target.blur(); renderPlan(); queueAutosave(); });
$("#explode").addEventListener("input", (e) => { UI.spread = e.target.value * 60; sync3D(); });
$("#split").addEventListener("pointerdown", (e) => {
  const el = $("#split"); el.setPointerCapture(e.pointerId);
  el.onpointermove = (m) => { const a = $("#planWrap").getBoundingClientRect(), b = $("#viewWrap").getBoundingClientRect(); UI.split = Math.max(0.15, Math.min(0.85, (m.clientX - a.left) / (b.right - a.left))); $("#planWrap").style.flexGrow = UI.split; $("#viewWrap").style.flexGrow = 1 - UI.split; };
  el.onpointerup = () => { el.onpointermove = el.onpointerup = null; queueAutosave(); };
});

// ---------------------------------------------------------------- keyboard
window.addEventListener("keyup", (e) => { if (e.code === "Space") spaceDown = false; });
window.addEventListener("blur", () => { spaceDown = false; });
window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
  if (!$("#modalBack").classList.contains("hidden")) { if (k === "escape") modal.close?.(); return; }
  if (ctrl && ["s", "o", "e"].includes(k)) { e.preventDefault(); if (/INPUT/.test(document.activeElement.tagName)) document.activeElement.blur(); return setTimeout(() => (k === "s" ? saveDoc(e.shiftKey) : k === "o" ? openDoc() : e.shiftKey ? exportGame() : exportDoc())); }
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || (V && V.walking)) return;
  if (ctrl) {
    const f = { z: () => (e.shiftKey ? doRedo() : doUndo()), y: doRedo, c: copySel, v: () => pasteClip(clip && clip.data, clip && clip.floor), d: duplicateSel, j: ACTS.dupFloor, a: () => { UI.tool = "select"; UI.sel = new Set(M.LISTS.flatMap((l) => (l === "openings" ? [] : G.shown(floor())[l].map((x) => x.id)))); renderAll(); } }[k];
    if (f && !(drag && k !== "z")) { e.preventDefault(); f(); } return;
  }
  // A length being typed while drawing.
  if (D && UI.tool !== "area" && UI.tool !== "hole" || D && D.pts.length) {
    if (/^[0-9.,'"]$/.test(e.key) || (D.typed && /^[mcftin x*]$/.test(k))) { e.preventDefault(); D.typed += k; return renderPlan(); }
    if (k === "backspace" && D.typed) { e.preventDefault(); D.typed = D.typed.slice(0, -1); return renderPlan(); }
    if (k === "enter" && D.typed) {
      e.preventDefault(); const ok = D.typed.split(UI.tool === "rect" ? /[x*]/ : /$^/).every((t) => !t.trim() || M.parseLen(t, P.units) > 0);
      if (!ok) { D.typed = ""; toast("Not a length.", true); return renderPlan(); } return commitPoint(drawPoint());
    }
  }
  if (k === " ") { spaceDown = true; return e.preventDefault(); }
  if (k === "enter") return finishDrawing();
  if (k === "escape") { if (drag) { cancelLive(); return renderAll(); } if (D) { D = null; return renderPlan(); } if (UI.tool !== "select") return setTool("select"); UI.sel.clear(); return renderAll(); }
  if (drag) return;
  if (k === "delete" || k === "backspace") return removeSel();
  if (k === "tab") { e.preventDefault(); return setLayout({ split: "plan", plan: "view", view: "split" }[UI.layout]); }
  if (k === "pageup" || k === "pagedown") { e.preventDefault(); const f = P.floors[idx() + (k === "pageup" ? 1 : -1)]; return f && setFloor(f.id); }
  if (k.startsWith("arrow") && UI.sel.size) { e.preventDefault(); const s = P.grid * (e.shiftKey ? 5 : 1), v = { arrowleft: [-s, 0], arrowright: [s, 0], arrowup: [0, -s], arrowdown: [0, s] }[k]; return editable() && change(() => { const o = one(); if (o && o.list === "openings") { const w = floor().walls.find((y) => y.id === o.item.wall), d = M.wallDir(w), old = o.item.at; o.item.at += Math.sign(v[0] * d.x + v[1] * d.y) * s; M.clampOpening(w, o.item); if (!M.openingFits(floor(), o.item)) o.item.at = old; } else M.translate(floor(), UI.sel, v[0], v[1]); }); }
  if (k === "[" || k === "]") return rotateSel(k === "[" ? -1 : 1);
  if (k === "f") { const x = one(); if (UI.tool === "door" && (ghost || !x)) { flipHinge = !flipHinge; updateGhost(); return renderPlan(); } if (x && x.item.kind === "door" && editable()) return propAct("flipHinge"); return framePlan(); }
  if (k === "o") return fitRoof(); if (k === "i") return importMesh(); if (e.key === "?") return help();
  const t = TOOLS.find((x) => x[2].toLowerCase() === k); if (t) setTool(t[0]);
});

// ---------------------------------------------------------------- the 3D view
function pick3D(h, e) {
  if (!h) { UI.sel.clear(); return renderAll(); }
  let f = null, id = null;
  if (h.ref) { f = P.floors.find((x) => x.refs.some((r) => r.id === h.ref)); id = h.ref; }
  else {
    f = P.floors.find((x) => x.id === h.floor); const pl = G.plan(f), at2 = (l) => l.find((s) => G.inPoly(h, s.o))?.id;
    if (h.part === "walls") id = at2(f.walls.map((w) => ({ id: w.id, o: pl.byWall.get(w.id) || [] })));
    if (h.part === "glass") id = f.openings.map((o) => ({ id: o.id, d: M.dist(M.along(f.walls.find((w) => w.id === o.wall), o.at), h) + (h.z >= o.sill && h.z <= o.sill + o.h ? 0 : 1e6) })).sort((a, b) => a.d - b.d)[0]?.id;
    if (h.part === "stairs") { const i = P.floors.indexOf(f), s = G.flights(P, i).find((x) => G.inPoly(h, G.stairOutline(x.st))); if (s) { id = s.st.id; f = P.floors[s.from]; } } // on the floor they start from
    if (!id && ["roof", "walls", "glass"].includes(h.part)) id = [...f.roofs].reverse().find((r) => { const o = G.roofShape(r), q = G.rotate({ x: h.x - r.x, y: h.y - r.y }, -r.rot); return Math.abs(q.x) < o.x + 5 && Math.abs(q.y) < o.y + 5 && h.z >= r.z + o.lo - 5; })?.id; // its gable walls and windows too
    if (h.part === "slab") id = at2(f.areas.filter((a) => !a.hole).map((a) => ({ id: a.id, o: a.pts })));
  }
  UI.tool = "select"; D = null; const add = e.shiftKey && f.id === UI.floor; UI.floor = f.id; if (!add) UI.sel.clear(); if (id) UI.sel.add(id); renderAll();
}
let refBefore = null;
function startViewer() {
  if (V || !window.Viewer) return;
  try {
    V = new window.Viewer($("#vhost"), {
      onPick: pick3D, onRefStart: () => { refBefore = snapshot(); },
      onRefMove: (id, p, done) => {
        const r = floor().refs.find((x) => x.id === id); if (r) Object.assign(r, p);
        if (!done) return renderPlan(); if (refBefore && refBefore !== snapshot()) { pushUndo(refBefore); markDirty(); } refBefore = null; renderAll();
      },
      onMesh: (p, r) => { if (r.error) { missing.add(p); toast(`Can't read ${p.split(/[\\/]/).pop()}: ${r.error}`, true); } else { missing.delete(p); meshInfo.set(p, r); } renderProblems(); renderProps(); },
      onWalk: (on) => { $("[data-act=walk]").classList.toggle("on", on); $("#vmsg").textContent = "Walking: WASD to move, drag to look, Shift to run, Esc to leave"; $("#vmsg").classList.toggle("hidden", !on); },
    });
    sync3D(); V.frame();
  } catch (err) { $("#vmsg").textContent = "The 3D view couldn't start: " + err.message; $("#vmsg").classList.remove("hidden"); V = null; }
}
window.addEventListener("viewer-ready", startViewer);

// ---------------------------------------------------------------- start
(async () => {
  let s = null; try { s = JSON.parse(localStorage.getItem("session") || "null"); } catch (e) { /* none */ }
  if (s) try {
    P = M.parse(s.P); mendAll(); Object.assign(UI, { filePath: s.filePath || null, floor: s.floor, view: s.view || UI.view, mode: s.mode || "all", onion: s.onion || "below", layout: s.layout || "split", split: s.split || 0.5, open: s.open || {} });
    tidyUi(); markDirty(!!s.dirty);
  } catch (e) { P = M.newProject(); UI.floor = P.floors[0].id; }
  renderAll();
  new ResizeObserver(() => renderPlan()).observe($("#planWrap"));
  startViewer();
  const a = NATIVE && (await NATIVE.argFile());
  if (a && !a.error && (a.path !== UI.filePath || !UI.dirty)) { if (await confirmDiscard()) try { load(a.text, a.path); } catch (err) { toast(err.message, true); } }
})();
// For the tests and the console.
window.BD = { get P() { return P; }, get V() { return V; }, UI, M, G, load, renderAll, toScreen, importMesh, planPng, change, get undo() { return undo; } };
