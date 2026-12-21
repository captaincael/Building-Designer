// Export into a Hyperborea game project. The engine's own way in for tools is HyBrazil: a tool has a manifest in
// <project>/HyBrazil and writes its exports to HyBrazil/<tool>/out; the editor sees them, converts each to a .mesh in
// Content/assets/<tool>, and does so again whenever the file changes. So this writes:
//   HyBrazil/building-designer.hybrazil.json     the manifest (once; later only what is missing from it)
//   HyBrazil/building-designer/out/<Mesh>.glb    the building; its glass is a mesh of its own, as it needs its own material
//   Content/assets/building-designer/Building_Glass.hbmat    see-through glass (once: edit it in the Material Editor)
//   and, if asked, into one level: "prefab <Name> : Class.Structure" and one instance of it. Text is only ever added.
// .mesh, .hbmesh and .hbid files are the editor's and are never written here.
const fs = require("fs"), path = require("path");
const TOOL = "building-designer", GLASS = `${TOOL}/Building_Glass.hbmat`, EXT = ".glb";
const read = (p) => fs.readFileSync(p, "utf8"), isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
function write(p, data) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p + ".tmp", data); fs.renameSync(p + ".tmp", p); }

// A name the engine takes both as a mesh file and in Flecs Script (as LevelIO::sanitizeName does).
function safe(s) { const n = String(s).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Building"; return /^\d/.test(n) ? "_" + n : n; }

function resolveProject(p) {
  const dir = /\.hbproject$/i.test(p) ? path.dirname(p) : p;
  const file = isDir(dir) && fs.readdirSync(dir).find((f) => /\.hbproject$/i.test(f));
  if (!file || !isDir(path.join(dir, "Content"))) throw new Error("Not a Hyperborea project: pick the folder with the .hbproject file and Content in it.");
  return path.resolve(dir);
}
const projectInfo = (root) => ({ root, name: path.basename(root), levels: levels(root) });
// Projects opened in the editor lately, as it lists them itself.
function recentProjects(file = path.join(process.env.LOCALAPPDATA || "", "Hyperborea", "RecentProjects.txt")) {
  let lines = []; try { lines = read(file).split(/\r?\n/); } catch (e) { /* none yet */ }
  const out = []; for (const l of lines) { try { const r = resolveProject(l.trim()); if (l.trim() && !out.includes(r)) out.push(r); } catch (e) { /* gone */ } }
  return out;
}
function walk(dir, visit, skip = () => false) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!skip(e.name)) walk(p, visit, skip); } else visit(p, e.name); }
}
// Level files, relative to Content. A streamed level's cells (Name.cells/) are part of it, not levels.
function levels(root) {
  const content = path.join(root, "Content"), out = [];
  walk(content, (p, n) => { if (/\.flecs$/i.test(n)) out.push(path.relative(content, p).replace(/\\/g, "/")); }, (n) => /\.cells$/i.test(n) || n === "assets");
  return out.sort((a, b) => a.localeCompare(b));
}

// parts: [{ floor: "" (the whole building) or its name, y, solid: bool, glass: bool }] -> the meshes and the prefab
function layout(name, parts) {
  const base = safe(name), used = new Set(), unique = (n) => { let r = n; for (let i = 2; used.has(r.toLowerCase()); i++) r = `${n}_${i}`; used.add(r.toLowerCase()); return r; };
  const kids = new Set(["model", "collider", "position"]), kid = (n) => { let r = n; for (let i = 2; kids.has(r.toLowerCase()); i++) r = `${n}_${i}`; kids.add(r.toLowerCase()); return r; };
  const meshes = [], out = [`prefab ${base} : Class.Structure {`];
  const body = (pad, mesh, glass) => { out.push(`${pad}Model: {mesh: "${mesh}.mesh"}`); if (glass) out.push(`${pad}Material: {asset: "${GLASS}"}`); out.push(`${pad}Collider: {shape: TriangleMesh}`); };
  for (const p of parts) {
    const stem = p.floor ? `${base}_${safe(p.floor)}` : base;
    const solid = p.solid && unique(stem), glass = p.glass && unique(stem + "_Glass");
    meshes.push({ solid, glass });
    if (!p.floor) { if (solid) body("  ", solid); if (glass) { out.push(`  ${kid("Glass")} {`); body("    ", glass, true); out.push("  }"); } continue; }
    const pos = `    Position: {x: 0, y: ${+p.y.toFixed(4) + 0}, z: 0}`;
    if (solid) { out.push(`  ${kid(safe(p.floor))} {`, pos); body("    ", solid); out.push("  }"); }
    if (glass) { out.push(`  ${kid(safe(p.floor) + "_Glass")} {`, pos); body("    ", glass, true); out.push("  }"); }
  }
  out.push("}");
  return { base, meshes, names: meshes.flatMap((m) => [m.solid, m.glass]).filter(Boolean), prefab: out.join("\n") };
}

// Adds the prefab and an instance to a level's text. A prefab of that name is left as it is: it may have been added to
// in the editor, and it follows the meshes by name anyway.
function addToLevel(text, base, prefab) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n", t = text.replace(/\r\n/g, "\n"), top = new Set([...t.matchAll(/^(?:prefab\s+)?([A-Za-z_]\w*)[^\S\n]*(?:[:{]|$)/gm)].map((m) => m[1]));
  if (new RegExp(`^prefab\\s+${base}\\b`, "m").test(t)) return { had: true, text };
  if (top.has(base)) return { taken: true, text };
  let inst = `${base}_1`; for (let i = 2; top.has(inst); i++) inst = `${base}_${i}`;
  const instance = `${inst} : ${base} {\n  Position: {x: 0, y: 0, z: 0}\n}\n`;
  // The instance goes before the editor's asset ID table (a comment block that ends the file).
  const ids = t.search(/^\/\/ ---- Asset IDs /m), end = ids < 0 ? t.length : ids, mark = t.indexOf("\n// ---- Level ----\n");
  const head = t.slice(0, end).replace(/\n*$/, "\n"), tail = t.slice(end);
  const out = mark < 0 ? `${head}\n${prefab}\n\n${instance}` : `${head.slice(0, mark + 1)}${prefab}\n${head.slice(mark)}\n${instance}`;
  return { instance: inst, text: (out + (tail ? "\n" + tail : "")).replace(/\n/g, nl) };
}

const GLASS_TEXT = "# Hyperborea material (Material Editor). Plain text: edit it by hand if you like.\ncolor 0.62 0.78 0.85\nopacity 0.28\nroughness 0.05\nmetalness 0\nemissive 0 0 0 1\nnormalStrength 1\nblend Transparent\nalphaCutoff 0.5\ntwoSided true\nunlit false\n";
function manifest(root, launch) {
  const file = path.join(root, "HyBrazil", TOOL + ".hybrazil.json"), rule = { glob: `out/**/*${EXT}`, import: "mesh" };
  if (!fs.existsSync(file)) return { file, text: JSON.stringify({ id: TOOL, name: "Building Designer", version: "0.2", kind: "app", description: "Modular buildings: floors drawn in 2D and stacked as layers, beside a 3D view. Its exports become static meshes, with a Structure prefab in the level picked there. Opens .bldg projects.", program: launch.program, args: launch.args, opens: [".bldg"], produces: [rule] }, null, 2) + "\n" };
  let m; try { m = JSON.parse(read(file)); } catch (e) { throw new Error(`${file} isn't valid JSON (${e.message}). Fix or delete it, then export again.`); }
  const before = JSON.stringify(m);
  m.produces = m.produces || []; if (!m.produces.some((p) => p && p.import === "mesh" && [rule.glob, "out/*" + EXT].includes(p.glob))) m.produces.push(rule);
  if (m.program && path.isAbsolute(m.program) && !fs.existsSync(m.program)) { m.program = launch.program; m.args = launch.args; } // the app moved
  return JSON.stringify(m) === before ? null : { file, text: JSON.stringify(m, null, 2) + "\n" };
}

// Which of these meshes the editor has imported from this tool (it writes the .hbsource last). -> { mine: Set, others: [path] }
function importedMeshes(root, names) {
  const assets = path.join(root, "Content", "assets"), want = new Set(names.map((n) => n.toLowerCase())), mine = new Set(), others = [];
  if (isDir(assets)) walk(assets, (p, n) => {
    const k = n.slice(0, -5).toLowerCase(); if (!/\.mesh$/i.test(n) || !want.has(k)) return;
    let src = {}; try { src = JSON.parse(read(p + ".hbsource")); } catch (e) { /* not from a tool */ }
    if (src.tool === TOOL) mine.add(k); else others.push(p);
  });
  return { mine, others };
}
// An object whose mesh didn't exist yet when the level was loaded stays empty in the editor after the import; it reloads a
// level whose file has a new time. So once the editor has imported the meshes, the level gets one. -> true if it did
async function settle(root, names, level, { every = 2000, tries = 300 } = {}) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => { const t = setTimeout(r, every); if (every > 100) t.unref(); });
    try { if (importedMeshes(root, names).mine.size < names.length) continue; const now = new Date(); fs.utimesSync(path.join(root, "Content", level), now, now); return true; } catch (e) { return false; }
  }
  return false;
}

// What an export would do, for the dialog: { base, writes, notes, problems }. Nothing is written.
function plan({ root, name, parts, level }, launch) {
  root = resolveProject(root); const L = layout(name, parts), writes = [], notes = [], problems = [], rel = (p) => path.relative(root, p).replace(/\\/g, "/");
  const out = path.join(root, "HyBrazil", TOOL, "out"), assets = path.join(root, "Content", "assets"), names = new Set(L.names.map((n) => n.toLowerCase()));
  if (!L.names.length) problems.push("There is nothing to export yet: draw some walls first.");
  // Meshes are found by bare name, in whatever folder: one that isn't this tool's would be replaced by the import.
  const have = importedMeshes(root, L.names);
  for (const p of have.others) problems.push(`The project has another ${path.basename(p)} (${rel(p)}), which this would replace. Rename the building${parts[0] && parts[0].floor ? " or floor" : ""}.`);
  for (const n of L.names) { const f = path.join(out, n + EXT), old = fs.existsSync(f); writes.push({ file: rel(f), state: old ? "updated" : "new" }); }
  if (isDir(out)) { const stale = fs.readdirSync(out).filter((f) => f.endsWith(EXT) && !names.has(f.slice(0, -EXT.length).toLowerCase()) && f.toLowerCase().startsWith(L.base.toLowerCase() + "_")); if (stale.length) notes.push(`Not part of this export and left alone, maybe from an earlier one: ${stale.join(", ")}.`); }
  const mat = path.join(assets, GLASS); if (parts.some((p) => p.glass) && !fs.existsSync(mat)) writes.push({ file: rel(mat), state: "new", text: GLASS_TEXT });
  const man = manifest(root, launch); if (man) notes.push("The editor reads the HyBrazil manifest when it starts. If it has this project open now, press Rescan in its HyBrazil panel after this export: this once.");
  if (man) writes.push({ file: rel(man.file), state: fs.existsSync(man.file) ? "updated" : "new", text: man.text });
  if (level) {
    if (!levels(root).includes(level)) throw new Error("There is no level " + level + " in the project.");
    const file = path.join(root, "Content", level), text = read(file), r = addToLevel(text, L.base, L.prefab);
    if (r.taken) problems.push(`${level} already has an object called ${L.base}. Rename the building.`);
    else if (r.had) {
      const lost = L.names.filter((n) => !text.includes(`"${n}.mesh"`));
      notes.push(`${level} already has the prefab ${L.base}: it's left as it is and gets the new meshes.` + (lost.length ? ` It doesn't use ${lost.join(", ")}: add ${lost.length > 1 ? "them" : "it"} in the Prefab Editor, or delete the prefab and its instances there and export again.` : ""));
    } else { writes.push({ file: rel(file), state: "changed", text: r.text, was: text }); notes.push(`Adds the prefab ${L.base} and one instance, ${r.instance}, at the origin. If the editor has unsaved changes in that level, save them there first.`); }
  }
  return { base: L.base, writes, notes, problems, meshes: L.meshes, names: L.names, pending: have.mine.size < L.names.length };
}
// data: [{ solid, glass }] of GLB bytes, one per part.
function run(o, launch) {
  const p = plan(o, launch), root = resolveProject(o.root); if (p.problems.length) throw new Error(p.problems.join(" "));
  const at = (f) => path.join(root, f), files = p.meshes.flatMap((m, i) => ["solid", "glass"].filter((k) => m[k]).map((k) => {
    const d = o.data[i] && o.data[i][k]; if (!d || !d.length) throw new Error("No mesh for " + m[k]); return [path.join("HyBrazil", TOOL, "out", m[k] + EXT), Buffer.from(d)];
  }));
  // The meshes and the material first, so that a level never points at something that couldn't be written.
  for (const w of p.writes.filter((x) => x.text && x.state !== "changed")) write(at(w.file), w.text);
  for (const [f, d] of files) write(at(f), d);
  for (const w of p.writes.filter((x) => x.state === "changed")) { if (read(at(w.file)) !== w.was) throw new Error(`${w.file} changed meanwhile. The meshes are exported; export again to add the prefab.`); write(at(w.file), w.text); }
  return { base: p.base, names: p.names, refresh: !!o.level && p.pending, notes: p.notes, files: p.writes.map((w) => w.file), folder: at(path.join("HyBrazil", TOOL, "out")) };
}
const brief = (p) => ({ ...p, writes: p.writes.map(({ file, state }) => ({ file, state })) });
module.exports = { safe, resolveProject, projectInfo, recentProjects, levels, layout, addToLevel, plan, brief, run, settle, TOOL, GLASS };
