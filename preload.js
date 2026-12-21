const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("native", {
  argFile: () => ipcRenderer.invoke("argFile"),
  saveFile: (o) => ipcRenderer.invoke("saveFile", o),
  openFile: (o) => ipcRenderer.invoke("openFile", o),
  pickMesh: () => ipcRenderer.invoke("pickMesh"),
  readMesh: (p) => ipcRenderer.invoke("readMesh", p),
  hbProjects: (extra) => ipcRenderer.invoke("hbProjects", extra),
  hbPick: () => ipcRenderer.invoke("hbPick"),
  hbPlan: (o) => ipcRenderer.invoke("hbPlan", o),
  hbExport: (o) => ipcRenderer.invoke("hbExport", o),
  showItem: (p) => ipcRenderer.send("showItem", p),
  setDirty: (d) => ipcRenderer.send("setDirty", d),
  setTitle: (t) => ipcRenderer.send("setTitle", t),
});
