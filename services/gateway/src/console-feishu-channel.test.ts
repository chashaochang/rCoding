import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildFeishuChannelRequest,
  feishuPluginPresentation,
} from "./console-assets/console-feishu-channel.js";

test("新建飞书渠道必须提交完整凭据，编辑时空凭据不覆盖现有配置", () => {
  assert.deepEqual(buildFeishuChannelRequest({
    name: "研发飞书",
    appId: "cli-app",
    appSecret: "app-secret",
    domain: "feishu",
  }, false), {
    name: "研发飞书",
    appId: "cli-app",
    appSecret: "app-secret",
    domain: "feishu",
  });

  assert.deepEqual(buildFeishuChannelRequest({
    name: "国际飞书",
    appId: "",
    appSecret: "",
    domain: "lark",
  }, true), {
    name: "国际飞书",
    domain: "lark",
  });
});

test("飞书插件状态只呈现用户可理解的连接状态", () => {
  assert.deepEqual(feishuPluginPresentation(undefined), {
    label: "未安装",
    tone: "muted",
    action: "install",
  });
  assert.deepEqual(feishuPluginPresentation({
    installed: true,
    enabled: true,
    workerStatus: "ready",
  }), {
    label: "可用",
    tone: "ok",
    action: "disable",
  });
  assert.deepEqual(feishuPluginPresentation({
    installed: true,
    enabled: true,
    workerStatus: "restarting",
  }), {
    label: "正在重连",
    tone: "attention",
    action: "disable",
  });
});

test("Console 提供飞书安装、配置、绑定和白名单管理且不暴露实现细节", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );
  const channelSource = readFileSync(
    new URL("./console-assets/console-notification-channels.js", import.meta.url),
    "utf8",
  );
  const source = readFileSync(
    new URL("./console-assets/console-feishu-channel.js", import.meta.url),
    "utf8",
  );
  const css = readFileSync(
    new URL("./console-assets/console-notification-channels.css", import.meta.url),
    "utf8",
  );

  assert.match(html, /id="view-system"[\s\S]*id="gatewayFeishuManageButton"/);
  assert.match(html, /id="scheduleFeishuDialog"[\s\S]*?role="dialog"/);
  assert.match(html, /id="scheduleFeishuAppSecret"[^>]*type="password"/);
  assert.match(channelSource, /createConsoleFeishuChannelController/);
  assert.match(channelSource, /dataset\.channelAction/);
  assert.match(source, /\/channel-plugins/);
  assert.match(source, /\/notification-channels\/feishu/);
  assert.match(source, /feishu\/binding-code/);
  assert.match(source, /feishu\/allowlist/);
  assert.match(source, /feishu\/admins/);
  assert.match(source, /confirmAction = async \(\) => false/);
  assert.match(source, /title: t\("卸载飞书组件"\)/);
  assert.doesNotMatch(source, /windowRef\.confirm/);
  assert.doesNotMatch(source, /elements\.appSecret\.value\s*=\s*channel/);
  assert.doesNotMatch(source, /npm|node_modules|\.staging|\bIPC\b/i);
  assert.match(css, /\.schedule-feishu-drawer/);
  assert.match(css, /\.schedule-feishu-identity-list/);
});
