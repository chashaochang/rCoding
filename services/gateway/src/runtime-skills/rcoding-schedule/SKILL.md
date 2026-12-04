---
name: rcoding-schedule
description: Manage schedules and outbound iLink, Feishu, or Telegram notifications owned by rCoding Gateway. Use for explicit requests to create, list, update, pause, resume, delete, or run rCoding schedules; do not use for OpenAI, ChatGPT, or Codex official Scheduled Tasks.
---

# rCoding 定时任务

这是 rCoding Gateway 自有调度能力，不是 OpenAI 官方 Scheduled Tasks。

## 工具边界

- 只使用 `rcoding_schedule` MCP。不要调用 `openai-docs`、shell、系统 cron 或正文 JSON 解析来管理任务。
- `list_schedules`、`get_schedule` 和 `list_notification_channels` 可以直接查询。
- 其他工具只生成待确认草稿。用户在 App 或 Console 确认前，不得声称任务已经创建、修改、删除或执行。
- 不要把通知 token、收件人 ID 或其他凭据写入任务提示词。

## 操作顺序

1. 创建任务或修改 Provider/模型/通知时，先调用 `list_schedule_options` 获取可用配置；不得猜测 Provider、模型或渠道 ID。
2. 修改、暂停、恢复、删除或立即执行前，先用 `list_schedules` 或 `get_schedule` 获取任务 ID 和当前 `version`。
3. 创建或更新时使用工具 Schema 中的 `trigger`，不要使用 `schedule` 字段。
4. 通知渠道使用 `notificationChannelIds`，不要使用 `notification` 或渠道类型字符串代替 ID。
5. 草稿返回后，提示用户检查确认卡；不要再次创建相同草稿。
6. 新建默认带入当前对话的 Provider 和具体模型；修改时保留任务已有绑定。切换 Provider 必须选择新 Provider 的模型，并清除不适用的 reasoningEffort/serviceTier。通知明确使用 notificationMode: none 或 channels；用户可在确认卡修改后再确认。
7. 已绑定 Provider 的普通任务独立执行并把结果回传原会话，不修改原聊天模型。修改从下一次启动生效，进行中的运行保持原配置。

## 执行模式

- `assistant`：不填写 `workspacePath`、`targetSessionId`、`skillName` 或 `permissionMode`。日常新闻、提醒和普通问答默认回到发起任务的会话；只有用户明确要求隔离，或任务不应影响原会话时，才填写 `deliveryMode: "isolated"`。
- `development`：必须填写绝对 `workspacePath`，可选一个 `skillName`，`permissionMode` 只能是 `auto`。
- `heartbeat`：必须填写 `targetSessionId`，不能填写工作区或 Skill。

仅在缺少会改变任务含义的关键信息时询问用户。时区未指定时使用 `Asia/Shanghai`；普通定时任务的最短间隔为 5 分钟。
