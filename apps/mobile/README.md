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

## HarmonyOS 迁移说明

当前客户端适合做 HarmonyOS 化，原因是：

- 主体界面和业务逻辑基本都是纯 Flutter / Dart
- 网关通信依赖 `http` 和 `web_socket_channel`，不是 Android 独占能力
- 需要额外适配的平台插件只有 `shared_preferences`、`url_launcher`、`package_info_plus`

本仓库已经先做了第一轮迁移准备：

- `pubspec.yaml` 已补充 HarmonyOS 对应插件实现包
- 外链打开逻辑已经收口到 `ExternalLinkService`
- 版本读取逻辑已经收口到 `AppPackageInfoService`

后续在 `flutter_flutter` 环境中落 HarmonyOS 目标工程时，优先执行 `flutter pub get`，再按 HarmonyOS Flutter 工具链文档生成目标工程，并补齐网络权限和插件联调。详细步骤见：

- `docs/deploy/harmonyos-adaptation.md`
