# rCoding macOS Desktop 使用说明

## 适用设备

当前 macOS 安装包只支持 Apple Silicon，也就是搭载 M 系列芯片的 MacBook、Mac mini、Mac Studio 或 iMac。安装包架构为 `arm64`，不支持 Intel Mac，也不是 Universal 包。

客户端只连接已有 rCoding Gateway，不会在 Mac 上安装、启动或管理 Gateway。使用前需要准备可从这台 Mac 访问的 Gateway 地址。

## 安装

1. 下载并打开 `rCoding-macos-arm64.dmg`：`https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-macos-arm64.dmg`。
2. 将 `rCoding` 拖到“应用程序”目录。
3. 从“应用程序”打开 `rCoding`。
4. 首次使用时在主窗口的“空间管理”模态层填写空间名称和 Gateway 地址，连接成功后原地进入 Console。

当前包使用 Developer ID Application 签名，但尚未完成 Apple notarization。若 macOS 首次启动时阻止打开，可在“系统设置 > 隐私与安全性”中确认应用名称和来源后选择“仍要打开”。不要在无法确认安装包来源和 SHA256 时绕过系统提示。

当前官网稳定入口提供 `0.3.5` Apple Silicon 安装包，版本化文件、稳定文件和自动更新 Feed 均已上传 R2；Console 明暗主题会同步到 Desktop 原生标题栏和本地弹层，应用启动后也会显式刷新当前包内 Dock 图标，避免同一 Bundle ID 沿用旧图标缓存。

正式安装包启动后会异步检查更新，不阻塞 Console 打开。也可以从窗口菜单手动选择“检查更新”；发现新版后在后台下载，完成后可立即重启安装或稍后处理。自动检查失败不会打断当前工作，手动检查失败时可打开官网稳定下载入口。

## 空间与登录

- 最多保存 `20` 个空间，窗口菜单展示当前空间和最近使用空间，最多 `8` 个。
- 新增、编辑、删除和切换都在当前主窗口的本地模态层完成，不创建第二个业务窗口；已有 Console 时可点击关闭按钮或按 `Esc` 返回。
- 切换空间前会探测目标 Gateway，失败时保留当前 Console，不覆盖当前活动空间。
- Desktop 不保存 Console 账号、密码或 Token；登录态由每个 Gateway origin 对应的 Chromium 存储维护。
- 删除空间时会清理该 Gateway origin 对应的 Cookie 和本地存储。

## 窗口操作

- 左上角保留 macOS 原生红黄绿窗口按钮。
- 窗口右上角 `⋮` 提供空间切换、空间管理、重新加载、缩放和退出。
- 窗口快捷键使用 `Command` 键映射，原生 Electron 应用菜单不保留。
- Console 普通文本选区右键提供“复制”；可编辑输入区域按状态提供“剪切、复制、粘贴、全选”，消息级整段复制继续保留。

## 构建

维护者可从仓库根目录调度远端 Apple Silicon 构建机：

```bash
./scripts/build_desktop_release.sh --macos-only
```

远端主机、SSH、Git、钥匙串和签名信息从 `.local/desktop-build.env` 读取。固定构建机使用 Node `v22.22.2`、专用 Git 目录和登录钥匙串，构建前要求远端 HEAD 与本机提交完全一致。

正式双平台构建和 R2 发布使用：

```bash
./scripts/build_desktop_release.sh --publish-r2
```

只有直接登录 macOS 构建机排障时才手动执行：

```bash
cd apps/desktop
npm ci
npm run check
npm run smoke
CSC_NAME='<Developer ID Certificate Subject (TEAM_ID)>' npm run pack:macos
npm run verify:macos
```

预期产物：

- `apps/desktop/dist/mac-arm64/rCoding.app`
- `apps/desktop/dist/rCoding-<版本>-macos-arm64.dmg`

`verify:macos` 会检查 DMG 完整性、主程序 ARM64 架构、ASAR 发布边界、Developer ID 签名、Team ID、SHA256 和 Gatekeeper 评估结果。Gatekeeper 评估失败不能被忽略；若原因是缺少 notarization，发布记录必须明确写为“已签名、未公证”。

当前 `0.3.5` 版本化追溯地址为 `https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-0.3.5-macos-arm64.dmg`，大小 `127691499` 字节，SHA256=`11220a2f58c26e1c370ba00cf65848d7f0dadd86bcea1baa5d731da1258f108e`。官网稳定入口为 `https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-macos-arm64.dmg`，稳定文件与版本化文件逐字节一致。Developer ID、hardened runtime、ARM64 架构、深度签名和 DMG 完整性已通过；Gatekeeper 状态为 `rejected / Unnotarized Developer ID`。

## 性能边界

- 任意时刻只保留一个远程 Console 业务视图，不为其他空间后台常驻页面或 WebSocket。
- 空间列表最大 `20` 条，菜单最多处理 `8` 条，相关 CPU 和内存开销为有界 `O(G)`。
- 空间模态视图和菜单子窗口都按需创建并在关闭后销毁；标题栏、空间模态和菜单没有轮询、动画或网络请求。
- Gateway 健康探测默认超时 `5s`，重复切换同一目标时复用在途任务。
- 每个 Console 只保留一个原生右键监听器，每次固定检查最多 `4` 个动作，时间与额外空间均为 `O(1)`；不增加网络、轮询、Timer、缓存、持久化、renderer 或 IPC。
- 会话列表、事件规模、分页、缓存和限流继续由 Gateway Console 负责。

后续需要在 M 系列 MacBook 上补充记录冷启动、可操作时间、空闲内存、空闲 CPU 和进程数量。构建成功不能替代真机运行性能验证。
