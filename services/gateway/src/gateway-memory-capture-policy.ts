/**
 * 捕获窗口参考 OpenMausBot 的 CaptureBuffer / memory-upkeep（2 分钟、6 轮），
 * 并结合 OpenClaw 记忆分层理念增加前置低信号噪声过滤，避免一次性口令污染长期记忆。
 */
export const MEMORY_CAPTURE_QUIET_MS = 120_000;
export const MEMORY_CAPTURE_MAX_TURNS = 6;
export const MEMORY_CAPTURE_MAX_BYTES = 24_000;
export const MEMORY_DAILY_DISTILL_INTERVAL_MS = 24 * 60 * 60 * 1_000;

const DURABLE_SIGNAL = /(?:以后|一直|总是|默认|习惯|偏好|约定|规范|不要再|切勿|记住|服务器|地址|端口|路径|目录|账号|密码|令牌|构建机|prefer|always|never|default|convention|remember|https?:\/\/|\b\d{1,3}(?:\.\d{1,3}){3}\b)/iu;

const TRIVIAL_ACK = /^(?:好|好的|可以|行|嗯|收到|明白|继续|开干|执行|执行吧|是的|对|没错|谢谢|感谢|推送|推送吧|推送一下|提交|提交吧|提交一下|更新一下代码|拉一下代码|重启一下|ok|okay|yes|yep|sure|go|continue|lgtm|thanks|thx|push|commit|pull)[。！!?.，,\s]*$/iu;

const EPHEMERAL_COMMAND = /^(?:帮我|请你|请|麻烦)?(?:推送|提交|拉取|更新|重启|刷新|看下|看看|查一下|检查一下|改一下|修一下|删掉|取消|停止)(?:到\s*\S+|一下)?(?:代码|吧|这个|这里|报错|日志|图|截图|页面|gitea|github)?[。！!?.，,\s]*$/iu;

/**
 * 判断一条用户发言或候选记忆是否属于明显无跨会话价值的低信号噪声：
 * 含明确持续性信号（偏好/约定/服务器地址等）时绝不误杀。
 */
export function isLowSignalMemoryText(raw: string): boolean {
  const text = raw.normalize("NFKC").trim();
  if (!text) return true;
  if (DURABLE_SIGNAL.test(text)) return false;
  if (TRIVIAL_ACK.test(text) || EPHEMERAL_COMMAND.test(text)) return true;
  const compact = text.replace(/[\s，。！？、,.!?:;'"()（）【】[\]]+/gu, "");
  return compact.length < 6;
}
