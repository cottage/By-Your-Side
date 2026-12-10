type FileReadModule = typeof import("../sidepanel/file-read/index.js");

let fileReadModule: Promise<FileReadModule> | null = null;

export function loadFileRead(): Promise<FileReadModule> {
  fileReadModule ??= import(chrome.runtime.getURL("file-read.js")) as Promise<FileReadModule>;
  fileReadModule.catch(() => { fileReadModule = null; });

  return fileReadModule;
}
