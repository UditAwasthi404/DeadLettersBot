import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("hostChip", {
  stop: () => ipcRenderer.send("host:chip-stop"),
  resume: () => ipcRenderer.send("host:chip-resume"),
});
