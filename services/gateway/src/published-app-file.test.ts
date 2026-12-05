import assert from "node:assert/strict";
import test from "node:test";
import {
  getPublishedAppFileCacheControl,
  getPublishedAppFileContentType,
  getPublishedAppFileNotFoundMessage,
  matchPublishedAppFileRoute,
} from "./published-app-file.js";

test("matchPublishedAppFileRoute 支持 APK 与 IPA 发布文件", () => {
  assert.deepEqual(matchPublishedAppFileRoute("/rcoding/rCoding-latest.apk"), {
    fileName: "rCoding-latest.apk",
    extension: "apk",
  });
  assert.deepEqual(matchPublishedAppFileRoute("/rcodex/rCoding-latest.apk"), {
    fileName: "rCoding-latest.apk",
    extension: "apk",
  });
  assert.deepEqual(matchPublishedAppFileRoute("/rcodex/rCoding-1.2.35.ipa"), {
    fileName: "rCoding-1.2.35.ipa",
    extension: "ipa",
  });
  assert.equal(matchPublishedAppFileRoute("/rcodex/releases/latest.html"), undefined);
});

test("发布文件下载头区分平台和 latest 缓存策略", () => {
  assert.equal(getPublishedAppFileContentType("apk"), "application/vnd.android.package-archive");
  assert.equal(getPublishedAppFileContentType("ipa"), "application/octet-stream");
  assert.equal(getPublishedAppFileCacheControl("rCoding-latest.ipa"), "no-store");
  assert.equal(getPublishedAppFileCacheControl("rCodex-latest.apk"), "no-store");
  assert.equal(getPublishedAppFileCacheControl("rCoding-1.2.35.ipa"), "public, max-age=300");
});

test("发布文件缺失文案按平台区分", () => {
  assert.match(getPublishedAppFileNotFoundMessage("apk"), /APK/);
  assert.match(getPublishedAppFileNotFoundMessage("ipa"), /IPA/);
});
