import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { parseUpdateManifest } from "./update-manifest.js";

test("源码候选版本同步且未发布候选不进入稳定升级投影", () => {
  const manifest = JSON.parse(fs.readFileSync("../../deploy/version/version.json", "utf8"));
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
  const mobile = fs.readFileSync("../../apps/mobile/pubspec.yaml", "utf8")
    .match(/^version: ([^+\s]+)\+(\d+)$/m);
  const candidate = manifest.developmentCandidate;
  assert.equal(pkg.version, candidate?.gatewayVersion ?? manifest.gateway.latestVersion);
  assert.equal(pkg.version, lock.version);
  assert.equal(pkg.version, lock.packages[""].version);
  assert.equal(mobile?.[1], candidate?.appVersion ?? manifest.app.latestVersion);
  if (candidate) {
    assert.equal(candidate.status, "unpublished");
    assert.equal(Number(mobile?.[2]), candidate.appBuildNumber);
    assert.ok(fs.existsSync("../../deploy/version/" + candidate.releaseNotesFile));
  }
  const config = fs.readFileSync("src/config.ts", "utf8");
  assert.ok(config.includes('cachedPackageVersion = "' + pkg.version + '"'));
  const stable = parseUpdateManifest(manifest);
  assert.equal(stable?.gateway?.latestVersion, manifest.gateway.latestVersion);
  assert.equal(stable?.app?.latestVersion, manifest.app.latestVersion);
  assert.equal("developmentCandidate" in (stable ?? {}), false);
  assert.equal(stable?.app?.apkUrl, "https://dl.rcoding.hmos.site/rcoding/rCoding-latest.apk");
  assert.equal(stable?.app?.ipaUrl, "https://dl.rcoding.hmos.site/rcoding/rCoding-latest.ipa");
});
