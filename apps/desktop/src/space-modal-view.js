import { fileURLToPath } from "node:url";

import { TITLEBAR_HEIGHT } from "./window-factory.js";

const SPACE_MODAL_HTML_PATH = fileURLToPath(new URL("./space-modal/index.html", import.meta.url));
const SPACE_MODAL_PRELOAD_PATH = fileURLToPath(
  new URL("./space-modal-preload.cjs", import.meta.url),
);

export function buildSpaceModalViewOptions(options = {}) {
  return {
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: options.preloadPath || SPACE_MODAL_PRELOAD_PATH,
    },
  };
}

export function layoutSpaceModalView(parentWindow, view) {
  if (!parentWindow || !view) return;
  const [width, height] = parentWindow.getContentSize();
  view.setBounds({
    x: 0,
    y: TITLEBAR_HEIGHT,
    width: Math.max(0, width),
    height: Math.max(0, height - TITLEBAR_HEIGHT),
  });
}

export function createSpaceModalView(options = {}) {
  const View = options.WebContentsView;
  if (!View) throw new TypeError("createSpaceModalView 需要 WebContentsView。");
  const parentWindow = options.parentWindow;
  if (!parentWindow) throw new TypeError("createSpaceModalView 需要父窗口。");

  const view = new View(buildSpaceModalViewOptions(options));
  parentWindow.contentView.addChildView(view);
  parentWindow.spaceModalView = view;
  layoutSpaceModalView(parentWindow, view);

  if (options.onRendererGone) {
    view.webContents.on("render-process-gone", (_event, details) => {
      options.onRendererGone(details);
    });
  }
  view.loadPromise = view.webContents.loadFile(
    options.htmlPath || SPACE_MODAL_HTML_PATH,
  );
  return view;
}

export function destroySpaceModalView(parentWindow, view = parentWindow?.spaceModalView) {
  if (!parentWindow || !view) return;
  if (parentWindow.spaceModalView === view) {
    parentWindow.spaceModalView = null;
  }
  parentWindow.contentView.removeChildView?.(view);
  if (!view.webContents.isDestroyed?.()) {
    view.webContents.close();
  }
}
