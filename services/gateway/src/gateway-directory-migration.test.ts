import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { migrateGatewayUserDirectories } from "./gateway-directory-migration.js";

function fixture(t: test.TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-directory-migration-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const source = path.join(home, ".rcodex");
  const destination = path.join(home, ".rcoding");
  fs.mkdirSync(path.join(source, "gateway", "data"), { recursive: true });
  return { home, source, destination };
}

test("default directory migration preserves credentials, database, permissions and old absolute paths", (t) => {
  const { home, source, destination } = fixture(t);
  const envPath = path.join(source, "gateway", "gateway.env");
  const databasePath = path.join(source, "gateway", "data", "sessions.sqlite");
  const unrelated = `${source}-custom/data`;
  fs.writeFileSync(databasePath, "database-and-wal-content");
  fs.writeFileSync(envPath, [
    `GATEWAY_DATA_DIR=${path.dirname(databasePath)}`,
    `GATEWAY_APP_RELEASE_DIR=${source}/gateway/releases`,
    `GATEWAY_ASSISTANT_DATA_DIR=${source}/gateway/assistant-sessions`,
    `GATEWAY_CODEX_RUNTIME_DIR=${unrelated}`,
    "GATEWAY_AUTH_PASSWORD=existing-password",
    "GATEWAY_AUTH_TOKEN=existing-token",
    "",
  ].join("\n"), { mode: 0o600 });
  const env: NodeJS.ProcessEnv = { HOME: home, RCODING_GATEWAY_ENV: envPath, GATEWAY_DATA_DIR: path.dirname(databasePath) };

  migrateGatewayUserDirectories(env);
  migrateGatewayUserDirectories(env);

  assert.equal(env.RCODING_GATEWAY_ENV, path.join(destination, "gateway", "gateway.env"));
  assert.equal(env.GATEWAY_DATA_DIR, path.join(destination, "gateway", "data"));
  assert.equal(fs.realpathSync(source), fs.realpathSync(destination));
  assert.equal(fs.readFileSync(databasePath, "utf8"), "database-and-wal-content");
  const persisted = fs.readFileSync(env.RCODING_GATEWAY_ENV!, "utf8");
  assert.ok(persisted.includes(`GATEWAY_DATA_DIR=${destination}/gateway/data`));
  assert.ok(persisted.includes(`GATEWAY_APP_RELEASE_DIR=${destination}/gateway/releases`));
  assert.ok(persisted.includes(`GATEWAY_ASSISTANT_DATA_DIR=${destination}/gateway/assistant-sessions`));
  assert.ok(persisted.includes(`GATEWAY_CODEX_RUNTIME_DIR=${unrelated}`));
  assert.match(persisted, /^GATEWAY_AUTH_PASSWORD=existing-password$/m);
  assert.match(persisted, /^GATEWAY_AUTH_TOKEN=existing-token$/m);
  assert.equal(fs.statSync(env.RCODING_GATEWAY_ENV!).mode & 0o777, 0o600);
});

test("directory migration resumes after a rename interrupted before alias creation", (t) => {
  const { home, source, destination } = fixture(t);
  fs.writeFileSync(path.join(source, ".rcoding-directory-migration.json"), JSON.stringify({ source, destination }));
  fs.renameSync(source, destination);

  migrateGatewayUserDirectories({ HOME: home });

  assert.equal(fs.realpathSync(source), fs.realpathSync(destination));
});

test("directory migration retains legacy runtime defaults and explicit runtime overrides", (t) => {
  const { home, source, destination } = fixture(t);
  for (const directory of ["assistant-sessions", "plugins/codex", "plugins/claude-code", "plugins/pi-agent"]) {
    fs.mkdirSync(path.join(source, "gateway", directory), { recursive: true });
  }
  fs.writeFileSync(path.join(source, "gateway", "gateway.env"), [
    "GATEWAY_CLAUDE_RUNTIME_DIR=/custom/claude-code",
    "GATEWAY_PI_AGENT_RUNTIME_DIR=",
    "",
  ].join("\n"));
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    GATEWAY_CODEX_RUNTIME_DIR: path.join(home, "custom-codex"),
  };

  migrateGatewayUserDirectories(env);
  migrateGatewayUserDirectories(env);

  const assistantPath = path.join(destination, "gateway", "assistant-sessions");
  const piPath = path.join(destination, "gateway", "plugins", "pi-agent");
  assert.equal(env.GATEWAY_ASSISTANT_DATA_DIR, assistantPath);
  assert.equal(env.GATEWAY_PI_AGENT_RUNTIME_DIR, piPath);
  assert.equal(env.GATEWAY_CODEX_RUNTIME_DIR, path.join(home, "custom-codex"));
  assert.equal(env.GATEWAY_CLAUDE_RUNTIME_DIR, undefined);
  const persisted = fs.readFileSync(path.join(destination, "gateway", "gateway.env"), "utf8");
  assert.ok(persisted.includes(`GATEWAY_ASSISTANT_DATA_DIR=${assistantPath}`));
  assert.ok(persisted.includes(`GATEWAY_PI_AGENT_RUNTIME_DIR=${piPath}`));
  assert.match(persisted, /^GATEWAY_CLAUDE_RUNTIME_DIR=\/custom\/claude-code$/m);
  assert.doesNotMatch(persisted, /^GATEWAY_CODEX_RUNTIME_DIR=/m);
});

test("directory migration tolerates another process completing the move before rename", (t) => {
  const { home, source, destination } = fixture(t);
  const databasePath = path.join(source, "gateway", "data", "sessions.sqlite");
  fs.writeFileSync(databasePath, "existing-database");
  const rename = fs.renameSync;
  let interleaved = false;
  t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
    if (from === source && to === destination && !interleaved) {
      interleaved = true;
      migrateGatewayUserDirectories({ HOME: home });
    }
    rename(from, to);
  });

  migrateGatewayUserDirectories({ HOME: home });

  assert.equal(interleaved, true);
  assert.equal(fs.realpathSync(source), fs.realpathSync(destination));
  assert.equal(fs.readFileSync(databasePath, "utf8"), "existing-database");
});

test("directory migration accepts an empty destination and preserves populated conflicts", (t) => {
  const { home, source, destination } = fixture(t);
  fs.mkdirSync(destination);
  migrateGatewayUserDirectories({ HOME: home });
  assert.equal(fs.realpathSync(source), fs.realpathSync(destination));
  fs.unlinkSync(source);
  fs.mkdirSync(path.join(source, "gateway"), { recursive: true });
  fs.writeFileSync(path.join(source, "gateway", "gateway.env"), "GATEWAY_AUTH_TOKEN=old");
  fs.rmSync(path.join(destination, ".rcoding-directory-migration.json"));
  fs.writeFileSync(path.join(destination, "gateway", "gateway.env"), "GATEWAY_AUTH_TOKEN=new");

  assert.throws(() => migrateGatewayUserDirectories({ HOME: home }), /conflicting directories/);
  assert.equal(fs.readFileSync(path.join(source, "gateway", "gateway.env"), "utf8"), "GATEWAY_AUTH_TOKEN=old");
  assert.equal(fs.readFileSync(path.join(destination, "gateway", "gateway.env"), "utf8"), "GATEWAY_AUTH_TOKEN=new");
});

test("explicit custom configuration directories keep their existing paths", (t) => {
  const { home, source, destination } = fixture(t);
  const env = { HOME: home, RCODING_GATEWAY_CONFIG_DIR: path.join(home, "custom"), GATEWAY_DATA_DIR: `${source}/data` };
  migrateGatewayUserDirectories(env);
  assert.equal(fs.existsSync(source), true);
  assert.equal(fs.existsSync(destination), false);
  assert.equal(env.GATEWAY_DATA_DIR, `${source}/data`);
});

test("fresh installations do not create legacy directories", (t) => {
  const { home, source, destination } = fixture(t);
  fs.rmSync(source, { recursive: true });
  migrateGatewayUserDirectories({ HOME: home });
  assert.equal(fs.existsSync(source), false);
  assert.equal(fs.existsSync(destination), false);
});

for (const scenario of [
  { name: "shared default", sharedEnvExists: true, explicitLocal: false, preferShared: true },
  { name: "local default", sharedEnvExists: false, explicitLocal: false, preferShared: false },
  { name: "explicit local configuration", sharedEnvExists: true, explicitLocal: true, preferShared: false },
]) {
  test(`Windows migration preserves the active source for ${scenario.name}`, (t) => {
    const home = "C:\\Users\\migration-test";
    const localAppData = path.win32.join(home, "AppData", "Local");
    const localDirectory = path.win32.join(localAppData, "rCodex", "Gateway");
    const sharedDirectory = "C:\\ProgramData\\rCodex\\Gateway";
    const inspected: string[] = [];
    t.mock.method(fs, "existsSync", (candidate: fs.PathLike) =>
      scenario.sharedEnvExists && candidate === path.win32.join(sharedDirectory, "gateway.env"));
    t.mock.method(fs, "lstatSync", (candidate: fs.PathLike) => {
      inspected.push(String(candidate));
      throw Object.assign(new Error("missing migration fixture"), { code: "ENOENT" });
    });

    migrateGatewayUserDirectories({
      USERPROFILE: home,
      LOCALAPPDATA: localAppData,
      ProgramData: "C:\\ProgramData",
      ...(scenario.explicitLocal ? { RCODING_GATEWAY_CONFIG_DIR: localDirectory } : {}),
    }, { platform: "win32" });

    assert.deepEqual(inspected, [
      ...(scenario.preferShared ? [sharedDirectory, localDirectory] : [localDirectory, sharedDirectory]),
      path.win32.join(home, ".rcodex"),
    ]);
  });
}
