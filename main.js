// Electron main process: Building Designer
const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const hyperborea = require("./hyperborea.js");

let win, dirty = false;
// Tests run with their own profile (session, settings), off the screen, so they never touch the user's.
const TEST = !!process.env.BD_USER_DATA;
if (TEST) app.setPath("userData", process.env.BD_USER_DATA);
// A .bldg passed on the command line opens at launch.
const argFile = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => /\.bldg$/i.test(a) && fs.existsSync(a)) || null;

function create() {
  win = new BrowserWindow({
    width: 1680, height: 980, minWidth: 1100, minHeight: 680,
    ...(TEST ? { x: -20000, y: -20000, skipTaskbar: true, focusable: false } : {}),
    backgroundColor: "#141414", title: "Building Designer",
    icon: path.join(__dirname, "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: !TEST },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Window", submenu: [{ role: "reload", accelerator: "F5" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "togglefullscreen" }, { role: "resetZoom", accelerator: "" }, { type: "separator" }, { role: "quit" }] },
  ]));
  win.loadFile(path.join(__dirname, "app", "index.html"));
  win.on("close", (e) => {
    if (!dirty || TEST) return;
    const r = dialog.showMessageBoxSync(win, { type: "question", buttons: ["Quit without saving", "Cancel"], defaultId: 1, cancelId: 1, title: "Unsaved changes", message: "You have unsaved changes. Quit anyway?" });
    if (r === 1) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
}
function refocus() { if (win && !win.isDestroyed()) { win.focus(); win.webContents.focus(); } }
const guard = (fn) => async (_e, ...a) => { try { return await fn(...a); } catch (err) { return { error: err.message }; } };

ipcMain.handle("argFile", guard(() => (argFile ? { path: argFile, name: path.basename(argFile), text: fs.readFileSync(argFile, "utf8") } : null)));
// data: text, or bytes (a Uint8Array). beside: a second file { ext, data, token }, named after the first one; token in the
// first file's text becomes its name (an OBJ and its MTL).
ipcMain.handle("saveFile", guard(async (o) => {
  let p = o.path;
  if (!p) {
    const r = await dialog.showSaveDialog(win, { defaultPath: o.defaultName, filters: o.filters || [] });
    refocus();
    if (r.canceled || !r.filePath) return null;
    p = r.filePath;
  }
  // Written beside it first, so that a crash or a full disk never leaves half a file in place of a good one.
  const put = (file, data) => { fs.writeFileSync(file + ".tmp", typeof data === "string" ? data : Buffer.from(data)); fs.renameSync(file + ".tmp", file); };
  let data = o.data;
  if (o.beside) {
    // The dialog asked about replacing the first file only: a second one that belongs to something else is kept.
    const dir = path.dirname(p), base = path.basename(p, path.extname(p)).replace(/\s+/g, "_"), again = fs.existsSync(p); let name = base + o.beside.ext;
    for (let i = 2; !again && fs.existsSync(path.join(dir, name)); i++) name = `${base}_${i}${o.beside.ext}`;
    put(path.join(dir, name), o.beside.data); data = data.replace(o.beside.token, () => name);
  }
  put(p, data);
  return p;
}));
ipcMain.handle("openFile", guard(async (o) => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: o.filters || [] });
  refocus();
  if (r.canceled || !r.filePaths.length) return null;
  const p = r.filePaths[0];
  return { path: p, name: path.basename(p), text: fs.readFileSync(p, "utf8") };
}));
ipcMain.handle("pickMesh", async () => {
  const r = await dialog.showOpenDialog(win, { title: "Mesh or character (GLB, glTF, FBX or OBJ)", properties: ["openFile"], filters: [{ name: "3D model", extensions: ["glb", "gltf", "fbx", "obj"] }] });
  refocus();
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});
ipcMain.handle("readMesh", guard((p) => {
  const ext = path.extname(p).toLowerCase();
  if (![".glb", ".gltf", ".fbx", ".obj"].includes(ext)) throw new Error("Unsupported model type " + ext);
  if (ext === ".glb" || ext === ".fbx") return { ext, bytes: fs.readFileSync(p) };
  let text = fs.readFileSync(p, "utf8");
  if (ext === ".gltf") {
    // Its buffers and images are separate files: put into it, so the page needs no access to the disk.
    const g = JSON.parse(text), mime = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
    for (const x of [...(g.buffers || []), ...(g.images || [])]) if (x.uri && !/^data:/i.test(x.uri)) {
      const file = path.join(path.dirname(p), decodeURIComponent(x.uri));
      x.uri = `data:${mime[path.extname(file).toLowerCase()] || "application/octet-stream"};base64,${fs.readFileSync(file).toString("base64")}`;
    }
    text = JSON.stringify(g);
  }
  return { ext, text };
}));
// Hyperborea: how its editor starts this app again (packaged, or from the source folder).
const launch = () => { const s = (p) => p.replace(/\\/g, "/"); return { program: s(process.execPath), args: app.isPackaged ? ["${file}"] : [s(__dirname), "${file}"] }; };
ipcMain.handle("hbProjects", guard((extra) => {
  const list = hyperborea.recentProjects(process.env.BD_HB_RECENT || undefined);
  if (extra) try { const r = hyperborea.resolveProject(extra); if (!list.includes(r)) list.unshift(r); } catch (e) { /* moved or deleted */ }
  return list.map(hyperborea.projectInfo);
}));
ipcMain.handle("hbPick", guard(async () => {
  const r = await dialog.showOpenDialog(win, { title: "Hyperborea project folder", properties: ["openDirectory"] });
  refocus(); return r.canceled || !r.filePaths.length ? null : hyperborea.projectInfo(hyperborea.resolveProject(r.filePaths[0]));
}));
ipcMain.handle("hbPlan", guard((o) => hyperborea.brief(hyperborea.plan(o, launch()))));
ipcMain.handle("hbExport", guard((o) => {
  const r = hyperborea.run(o, launch()); if (r.refresh) hyperborea.settle(o.root, r.names, o.level); // in the background, for as long as this app is open (10 minutes at most)
  return r;
}));
ipcMain.on("showItem", (_e, p) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); });
ipcMain.on("setDirty", (_e, d) => { dirty = !!d; });
ipcMain.on("setTitle", (_e, t) => { if (win) win.setTitle(t); });
app.whenReady().then(create);
app.on("window-all-closed", () => app.quit());
