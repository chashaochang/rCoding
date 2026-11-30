# mobile

Flutter Android 客户端最小联调壳子。

## 当前能力

- 登录页：输入网关地址、账号和密码
- 本地持久化：保存网关地址、账号和 token
- 会话首页：查看会话列表、创建新会话
- 会话详情页：查看状态、输出流和审批卡片
- 审批操作：批准或拒绝待审批项
- 会话详情页：先回放事件历史，再订阅实时输出

## 当前依赖的网关接口

- `POST /auth/login`
- `GET /sessions`
- `POST /sessions`
- `GET /sessions/:id`
- `GET /sessions/:id/approvals`
- `POST /sessions/:id/approvals/:approvalId/resolve`
- `WS /ws`

## 开发校验

```bash
flutter pub get
flutter analyze
flutter test
```
