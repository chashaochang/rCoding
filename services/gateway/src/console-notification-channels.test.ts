import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildIlinkQrPresentation,
  notificationChannelPresentation,
  ilinkErrorMessage,
} from "./console-assets/console-notification-channels.js";

test("后台连接成功仍展示发送失败，提示只使用安全文案", () => {
  const presentation = notificationChannelPresentation({ type: "ilink", enabled: true, status: "connected",
    lastDeliveryErrorCode: "ilink_context_expired" });
  assert.equal(presentation.label, "发送失败");
  assert.match(presentation.message, /给机器人发一条消息/);
  assert.equal(notificationChannelPresentation({ type: "ilink", enabled: false, status: "connected",
    lastDeliveryErrorCode: "ilink_session_expired" }).label, "已停用");
  assert.equal(notificationChannelPresentation({ type: "ilink", enabled: true, status: "connected" }).label, "已连接");
  assert.equal(ilinkErrorMessage("secret arbitrary text"), "");
});

test("微信扫码后持续引导发消息，收到消息后引导测试，停用及连接异常优先", () => {
  const initial = { type: "ilink", enabled: true, status: "connected", needsUserMessage: true };
  const waiting = notificationChannelPresentation(initial);
  assert.equal(waiting.label, "待发消息");
  assert.match(waiting.message, /给机器人发一条消息/);
  assert.match(waiting.message, /检查连接/);
  const ready = notificationChannelPresentation({ ...initial, needsUserMessage: false });
  assert.equal(ready.label, "待测试");
  assert.match(ready.message, /测试发送/);
  assert.equal(notificationChannelPresentation({ ...initial, needsUserMessage: false,
    lastDeliveryAt: "2026-10-20T05:38:16Z" }).label, "已连接");
  assert.equal(notificationChannelPresentation({ ...initial, enabled: false }).label, "已停用");
  const expired = notificationChannelPresentation({ ...initial, lastDeliveryErrorCode: "ilink_session_expired" });
  assert.match(expired.message, /重新扫码/);
  assert.notEqual(expired.label, "待发消息");
  const offline = notificationChannelPresentation({ ...initial, status: "error", lastErrorCode: "ilink_network_error" });
  assert.match(offline.message, /网络/);
  assert.notEqual(offline.label, "待发消息");
  assert.match(ilinkErrorMessage("ilink_context_required"), /给机器人发一条消息/);
  assert.match(ilinkErrorMessage("ilink_send_failed"), /给机器人发一条新消息/);
});

test("iLink 二维码优先显示本地 SVG 并保留 HTTPS 入口", () => {
  const presentation = buildIlinkQrPresentation({
    qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1H0z"/></svg>',
    scanContent: "https://liteapp.weixin.qq.com/scan/qr-code",
  });

  assert.match(
    presentation.imageSrc,
    /^data:image\/svg\+xml;charset=utf-8,%3Csvg/,
  );
  assert.equal(
    presentation.linkHref,
    "https://liteapp.weixin.qq.com/scan/qr-code",
  );
});

test("iLink 二维码缺失或非法时只保留安全链接", () => {
  assert.deepEqual(buildIlinkQrPresentation({
    qrSvg: "<html>not svg</html>",
    scanContent: "https://liteapp.weixin.qq.com/scan/qr-code",
  }), {
    imageSrc: "",
    linkHref: "https://liteapp.weixin.qq.com/scan/qr-code",
  });
  assert.deepEqual(buildIlinkQrPresentation({
    qrSvg: "",
    scanContent: "weixin://scan/qr-code",
  }), {
    imageSrc: "",
    linkHref: "",
  });
});

test("通知渠道归属系统页面并作为独立模块按需加载", () => {
  const html = readFileSync(
    new URL("./console-assets/index.html", import.meta.url),
    "utf8",
  );
  const source = readFileSync(
    new URL("./console-assets/console-notification-channels.js", import.meta.url),
    "utf8",
  );
  const css = readFileSync(
    new URL("./console-assets/console-notification-channels.css", import.meta.url),
    "utf8",
  );
  const scheduleCss = readFileSync(
    new URL("./console-assets/console-schedules.css", import.meta.url),
    "utf8",
  );

  assert.match(
    html,
    /id="view-automation"[\s\S]*id="gatewayNotificationSection"[\s\S]*id="gatewayChannelList"/,
  );
  assert.match(
    html,
    /id="view-system"[\s\S]*id="serverHealthGrid"/,
  );
  assert.match(source, /createConsoleNotificationChannelsController/);
  assert.match(source, /confirmAction = async \(\) => false/);
  assert.match(source, /title: t\("删除通知渠道"\)/);
  assert.match(source, /createConsoleFeishuChannelController\(\{[\s\S]*confirmAction/);
  assert.doesNotMatch(source, /windowRef\.confirm/);
  assert.match(source, /createConsoleIlinkBindingController/);
  assert.match(source, /createConsoleFeishuChannelController/);
  assert.match(source, /deactivate/);
  assert.doesNotMatch(source, /channel\.token/);
  assert.match(css, /\.notification-channel-row/);
  assert.match(css, /\.schedule-feishu-provider/);
  assert.doesNotMatch(scheduleCss, /\.schedule-feishu-/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(
    css,
    /\.notification-channel-toolbar-actions\s*\{[\s\S]*?width:\s*100%/,
  );
  assert.match(
    css,
    /\.notification-channel-toolbar-actions button\s*\{[\s\S]*?min-width:\s*0/,
  );
});
