# rCoding 飞书渠道插件

`@rcodex-lab/channel-feishu` 是 rCoding Gateway 的官方可选插件，用于飞书通知、日常助手对话和管理员单次授权。

该插件不随 Gateway 默认安装。请在 rCoding Console 的通知渠道页面主动安装和配置，不要单独运行插件入口。

## 安全边界

- 使用飞书官方 WebSocket Channel，不要求公网回调地址。
- 不执行 npm 安装脚本，不接收 Gateway 登录凭据或内部持久化对象。
- 不向 Gateway 传递飞书原始事件、App Secret、图片或文件内容。
- 群聊消息必须明确提及机器人；最终白名单和授权决策由 Gateway 处理。

