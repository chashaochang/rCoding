# rCoding 桌面客户端

`apps/desktop` 是 rCoding 的 Electron 桌面客户端。当前支持 Windows 10/11 x64 和 Apple Silicon macOS arm64，客户端连接已有 Gateway 并直接加载 `<Gateway origin>/console`，不内置、不安装也不管理 Gateway。

当前官网正式分发版本为 `0.3.5`。Windows x64 NSIS、Apple Silicon macOS ARM64 DMG 和自动更新 Feed 已上传 R2，同时保留版本化追溯文件和官网稳定下载入口；本版新增 Console 与 Desktop 原生标题栏、窗口按钮和本地弹层的明暗主题联动。Windows 安装包尚未使用代码签名证书，也未完成 Windows 10/11 真机完整验收；macOS 应用已使用 Developer ID Application 签名并启用 hardened runtime，但尚未完成 Apple notarization。

## 技术栈

- Electron `44.0.0`
- electron-builder `26.15.3`
- JavaScript ESM / Node.js 22
- HTML / CSS
- Node.js 内置 `node:test`

工程不使用 React、Vue、Vite、Tauri、Rust、electron-store、Jest 或 Playwright。

## 开发命令

```bash
cd apps/desktop
npm ci
npm run check
npm start
```

没有可用图形环境时，Electron smoke 会明确输出：

```text
SKIP: Electron GUI unavailable
```

这表示未执行 GUI 验证，不等同于通过。

## Windows 构建

推荐在 Windows 本机直接构建，或通过环境变量 / `.local/desktop-build.env` 配置远程 Linux Docker Builder：

```bash
npm run pack:windows
# 或配置好远程构建主机后运行：
# ./scripts/build_desktop_release.sh --windows-only
```

本地交叉构建可使用 Docker Builder：

```bash
npm run build:windows:local
```

以下底层 electron-builder 命令可用于本地打包与调试：

```bash
npm run pack:windows:dir
npm run pack:windows
```

预期产物：

- `dist/win-unpacked/rCoding.exe`
- `dist/rCoding-<版本>-windows-x64-setup.exe`

安装后的应用、主程序、桌面快捷方式、开始菜单和卸载项统一显示为 `rCoding`。NSIS 使用当前用户安装、不申请管理员权限，并允许用户选择安装目录。

为兼容已安装的 `0.2.0`，应用内部继续使用原 `rCoding Desktop` 用户数据目录，Gateway profiles、Console Cookie、本地存储和窗口状态不会因产品显示名变化而切换目录。

Console 窗口右上角、Windows 最小化按钮左侧提供 `⋮` 菜单。菜单包含空间切换、新增/管理空间、重新加载、强制重新加载、缩放和退出；新增和管理空间会在当前 Console 内容区显示本地模态层，不再创建第二个业务窗口。原生 Electron 应用菜单已完全移除，按 `Alt` 不会显示备用菜单。`Alt+F4` 继续使用 Windows 原生关闭行为。

远程 Console 中选中普通文本后，右键菜单提供“复制”；在可编辑输入区域中，右键菜单按当前可用状态提供“剪切、复制、粘贴、全选”。原有消息级整段复制继续保留，两种复制方式互不替代。该能力由 Desktop 原生菜单提供，不修改 Gateway Console Web。

Windows 真机验证：

```powershell
npm run verify:windows
```

验证脚本会检查安装包和 unpacked 主程序、SHA256、真实 Electron smoke、安全选项以及退出后的残留进程。

## macOS ARM64 构建

macOS 包仅面向使用 M 系列芯片的 MacBook，不构建 Intel x64 或 Universal 包。可在 Apple Silicon Mac 本机直接构建，或通过 `.local/desktop-build.env` 配置远程构建机：

```bash
npm run pack:macos:dir
npm run pack:macos
npm run verify:macos
# 或配置好远程构建主机后运行：
# ./scripts/build_desktop_release.sh --macos-only
```

预期产物：

- `dist/mac-arm64/rCoding.app`
- `dist/rCoding-<版本>-macos-arm64.dmg`

macOS Console 使用系统原生红黄绿窗口按钮，`⋮` 菜单固定在窗口右侧。构建启用 hardened runtime 并使用 Developer ID Application 签名；当前未配置 Apple notarization 凭据，因此验证结果必须区分代码签名通过和 Gatekeeper 公证状态，不能把未公证产物描述为已完成公证。

macOS 安装、首次启动和签名验证见 `docs/deploy/macos-desktop-client.md`。

## 正式发布

若配置了双平台远程构建机与 R2 存储，可使用统一发布脚本：

```bash
./scripts/build_desktop_release.sh --publish-r2
```

## 架构边界

- 本地空间管理最多保存 `20` 个非敏感连接配置，自定义标题栏菜单展示当前项和最近使用项，最多 `8` 个。
- Console 宿主 `BrowserWindow` 只加载本地标题栏，远程 Gateway `/console` 独立加载到 `WebContentsView`，不复制 Console 业务源码。
- 空间新增、编辑、删除和切换使用同一主窗口内按需创建的本地 `WebContentsView` 模态层；首次无空间时模态不可关闭，已有 Console 时可通过关闭按钮或 `Esc` 返回。
- 远程 Console 的文本右键菜单直接调用当前 `WebContentsView` 编辑命令，不增加 renderer、preload、IPC 或剪贴板中转。
- 切换前先探测目标 `/healthz`，成功后复用同一个远程 Console 视图导航到新 origin。
- 菜单面板是按需创建的本地子窗口，失焦、执行动作、按 `Esc` 或父窗口变化后立即销毁，不进入任务栏。
- Desktop 不新增业务 API、数据库、轮询、后台同步或第二套 WebSocket。
- 正式打包环境使用 Generic Feed 异步检查更新；手动检查复用同一在途任务，下载完成后可稍后处理或通过受控退出流程立即安装。
- Desktop 不保存 Console 账号、密码或 Token；登录态由 Gateway origin 对应的 Chromium 存储隔离。
- 普通切换不清理旧 origin，只有删除 Gateway 配置时才清理对应 Cookie 和本地存储。
- 本地配置只保存 Gateway 名称、origin、最近使用时间、活动 ID 和窗口状态。

## 安全边界

- 本地标题栏和菜单：严格 CSP、`connect-src 'none'`、`nodeIntegration=false`、`contextIsolation=true`、`sandbox=true`，preload 只暴露固定菜单 IPC。
- 远程 Console：`nodeIntegration=false`、`contextIsolation=true`、`sandbox=true`、`webSecurity=true`；只注入固定主题 preload，且不向页面暴露任何 API，仅允许 Gateway 同源导航。
- 主进程校验标题栏 sender、菜单 sender、菜单动作白名单和空间 ID；renderer 只接收最多 `8` 条清洗后的空间数据。
- 外部 HTTP/HTTPS 链接交给系统浏览器，危险协议直接拒绝。
- 系统权限默认拒绝，只允许 Gateway 同源的剪贴板写入。
- 右键菜单只使用 Electron 提供的可编辑状态和“是否存在非空选择”判定动作，不传输、持久化或记录选中文本。
- HTTPS 证书错误始终拒绝，不提供忽略证书入口。
- 打包白名单只包含 `src/`、`assets/` 和 `package.json`。

## 性能边界

- 任意时刻只保留一个业务主窗口；空间管理不创建第二个业务窗口，应用使用单实例锁。
- Gateway 健康检查只在启动、新增、编辑、切换或删除活动项后选择下一项时执行，单次默认超时 `5s`；重复操作复用同一个在途任务。
- Gateway 列表相关处理最大规模为 `20`，菜单打开最多清洗和渲染 `8` 项，时间和内存均为有界 `O(G)`。
- 每个主窗口常驻一个极小本地标题栏 Renderer 和至多一个远程 Console Renderer；空间模态 Renderer 与菜单 Renderer 都只在打开期间存在，关闭后销毁。
- 窗口尺寸变化最多更新 Console 与空间模态两个视图的固定 bounds，复杂度为 `O(1)`；标题栏、空间模态和菜单没有轮询、动画、网络请求或后台任务。
- 每个 Console 只安装一个右键事件监听器，窗口关闭时同步清理；每次右键固定检查最多 `4` 个动作，时间和额外空间均为 `O(1)`，不新增网络、Timer、缓存、持久化、renderer 或 IPC。
- 每次成功切换只增加一次健康探测和一次 Console 主页面导航，不在后台保持其他 Gateway 页面或 WebSocket。
- 窗口移动和缩放状态以 `250ms` 有界防抖写入，退出前强制保存一次。
- 更新检查不阻塞主窗口，下载进度按固定间隔节流；安装包由 updater/Chromium 流式处理，不在内存中复制完整文件。
- 会话规模、事件窗口、分页、缓存和限流继续由现有 Gateway Console 负责。

Windows 冷启动、可操作时间、空闲内存、空闲 CPU 和进程数量必须在 Windows 10/11 x64 真机补测后记录；macOS 对应指标必须在 Apple Silicon 真机补测，不能用 Ubuntu 测试或打包结果替代。

Windows x64 官网稳定入口：`https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-windows-x64-setup.exe`。版本化追溯地址为 `https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-0.3.5-windows-x64-setup.exe`，大小 `111415119` 字节，SHA256=`95aee6322751ea7c3580a787dc8ddd2517477b938a77178e79aeb0943d36f252`。稳定文件与版本化文件逐字节一致；当前未使用 Windows 代码签名证书，Windows 真机验收仍未完成。

M 系列 MacBook 官网稳定入口：`https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-macos-arm64.dmg`。版本化追溯地址为 `https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-0.3.5-macos-arm64.dmg`，大小 `127691499` 字节，SHA256=`11220a2f58c26e1c370ba00cf65848d7f0dadd86bcea1baa5d731da1258f108e`。稳定文件与版本化文件逐字节一致；Developer ID、hardened runtime、ARM64 架构、深度签名和 DMG 完整性已验证，Gatekeeper 状态为 `rejected / Unnotarized Developer ID`。

## 当前不支持

- 内置或自动安装 Gateway
- 多 Gateway 同时在线
- 托盘、后台常驻和系统通知
- Windows ARM64、Microsoft Store
- Intel Mac、Universal macOS 包和 Mac App Store
- Linux 正式包

Windows 使用说明见 `docs/deploy/windows-desktop-client.md`，M 系列 MacBook 使用说明见 `docs/deploy/macos-desktop-client.md`。
