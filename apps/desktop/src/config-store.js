import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
} from "./window-state.js";
import { normalizeGatewayState } from "./gateway-profiles.js";

const DEFAULT_WINDOW_STATE = Object.freeze({
  bounds: Object.freeze({
    x: 0,
    y: 0,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  }),
  maximized: false,
});

export const DEFAULT_DESKTOP_CONFIG = Object.freeze({
  version: 2,
  gateways: Object.freeze([]),
  activeGatewayId: null,
  window: DEFAULT_WINDOW_STATE,
});

function cloneDefaultConfig() {
  return {
    version: 2,
    gateways: [],
    activeGatewayId: null,
    window: {
      bounds: { ...DEFAULT_WINDOW_STATE.bounds },
      maximized: false,
    },
  };
}

function finiteNumber(value, fallback) {
  return Number.isFinite(value) ? Math.round(value) : fallback;
}

function normalizeConfig(raw) {
  const defaults = cloneDefaultConfig();
  const gatewayState = normalizeGatewayState(raw);
  return {
    version: 2,
    gateways: gatewayState.gateways,
    activeGatewayId: gatewayState.activeGatewayId,
    window: {
      bounds: {
        x: finiteNumber(raw?.window?.bounds?.x, defaults.window.bounds.x),
        y: finiteNumber(raw?.window?.bounds?.y, defaults.window.bounds.y),
        width: finiteNumber(raw?.window?.bounds?.width, defaults.window.bounds.width),
        height: finiteNumber(raw?.window?.bounds?.height, defaults.window.bounds.height),
      },
      maximized: typeof raw?.window?.maximized === "boolean"
        ? raw.window.maximized
        : false,
    },
  };
}

export class DesktopConfigStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.fs = options.fsImpl || fs;
  }

  async load() {
    try {
      const raw = JSON.parse(await this.fs.readFile(this.filePath, "utf8"));
      return normalizeConfig(raw);
    } catch {
      return cloneDefaultConfig();
    }
  }

  async save(value) {
    const config = normalizeConfig(value);
    const directory = path.dirname(this.filePath);
    const tempPath = path.join(
      directory,
      `.${path.basename(this.filePath)}.${process.pid}.${randomUUID()}.tmp`,
    );

    await this.fs.mkdir(directory, { recursive: true });
    try {
      await this.fs.writeFile(
        tempPath,
        `${JSON.stringify(config, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      await this.fs.rename(tempPath, this.filePath);
      return config;
    } finally {
      await this.fs.rm(tempPath, { force: true }).catch(() => {});
    }
  }
}
