# Windows Desktop 客户端

## 使用条件

- Windows 10 或 Windows 11 x64。
- 已有可访问的 rCoding Gateway。
- Windows 设备能够访问 Gateway 的 HTTP 或 HTTPS 地址。

Desktop 客户端不会安装或启动 Gateway。如果还没有 Gateway，请先按 Gateway npm 部署文档完成安装。

当前官网分发版本为 `0.3.5`，已包含多空间切换、断网后的原地重连、自定义 Windows 标题栏菜单、Console 与原生标题栏主题联动、选中文本右键复制、自定义安装目录、主窗口内空间管理和自动更新。安装包已上传 R2，但尚未使用 Windows 代码签名证书，也未完成 Windows 10/11 真机完整验收。

## 安装

1. 下载并运行 `rCoding-windows-x64-setup.exe`：`https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-windows-x64-setup.exe`。
2. 确认安装目录；需要时可以选择其他目录。
3. 安装完成后，从桌面快捷方式或开始菜单打开 `rCoding`。

`0.3.5` 版本化追溯地址为 `https://dl.rcoding.hmos.site/rcoding/desktop/rCoding-0.3.5-windows-x64-setup.exe`，大小 `111415119` 字节，SHA256=`95aee6322751ea7c3580a787dc8ddd2517477b938a77178e79aeb0943d36f252`。官网稳定文件与版本化文件逐字节一致。

安装器采用当前用户安装，不申请管理员权限。安装后的应用、主程序、快捷方式和卸载项名称均为 `rCoding`。

从 `0.2.0` 覆盖安装时，应用会继续读取原用户数据目录，已保存的 Gateway、各 origin 登录态和窗口状态不会因为显示名称变化而切换到空目录。

当前安装包未使用 Windows 代码签名证书，首次运行可能出现 SmartScreen 提示。安装、自定义目录、覆盖安装、登录、标题栏、多显示器/DPI、卸载和运行资源指标仍需在 Windows 10/11 x64 真机验收。

正式安装包启动后会异步检查更新，不阻塞 Console 打开。也可以从窗口菜单手动选择“检查更新”；发现新版后在后台下载，完成后可立即重启安装或稍后处理。自动检查失败不会打断当前工作，手动检查失败时可打开官网稳定下载入口。

## 维护与构建

维护者应从仓库根目录使用固定 Docker Builder：

```bash
./scripts/build_desktop_release.sh --windows-only
```

需要重建专用镜像时使用：

```bash
./scripts/build_desktop_release.sh --windows-only --rebuild-windows-image
```

正式双平台构建和 R2 发布使用 `./scripts/build_desktop_release.sh --publish-r2`。固定环境、缓存、产物校验、R2 公网完整文件校验和失败恢复见 `docs/deploy/desktop-release-runbook.md`。

固定 Builder 的 Wine/PE/ASAR 验证不能替代后续 Windows 10/11 真机验收。

## 连接 Gateway

首次启动会在 rCoding 主窗口内显示不可关闭的“空间管理”模态层。点击“新增空间”，填写名称和地址，例如：

```text
http://192.168.1.10:8787
```

也可以粘贴完整 Console 地址：

```text
https://code.example.com/console
```

客户端会自动规范化为 Gateway 根地址，并检查 `/healthz`。保存成功后进入现有 Console 登录页。最多保存 `20` 个 Gateway，配置只包含名称、origin 和最近使用时间，不包含账号、密码或 Token。

地址中不能包含用户名、密码、查询参数或片段。客户端只支持 HTTP 和 HTTPS。

## 登录与使用

进入 Console 后，登录、会话、审批、输入请求、下载和实时消息体验与浏览器 Console 一致。Desktop 不单独保存账号、密码或 Token。

需要更换 Gateway 时，点击窗口右上角、最小化按钮左侧的 `⋮`。自定义菜单会列出当前空间和最近使用空间，最多展示 `8` 个，也可以选择“新增空间”或“管理空间”在当前 Console 上方打开模态层。已有 Console 时可点击关闭按钮或按 `Esc` 返回；首次配置或删除最后一个空间后必须先保存可用空间。菜单还提供重新加载、强制重新加载、缩放和退出。

在 Console 中选中普通文本后点击右键，可以使用“复制”；在输入框等可编辑区域点击右键，会按当前状态显示“剪切、复制、粘贴、全选”。消息右上角原有的整段复制仍然保留。右键菜单属于 Desktop 原生能力，浏览器中的 Gateway Console Web 保持不变。

原生 Electron 应用菜单已移除，按 `Alt` 不会显示备用菜单。以下窗口内快捷键继续可用：

- `Ctrl+Shift+G`：新增空间
- `Ctrl+,`：管理空间
- `Ctrl+R`：重新加载
- `Ctrl+Shift+R`：强制重新加载
- `Ctrl+0`：恢复实际大小
- `Ctrl++` / `Ctrl+-`：放大 / 缩小
- `Alt+F4`：由 Windows 原生关闭窗口

切换前会先检查目标 Gateway；探测失败时不会修改当前配置或当前 Console。探测成功后复用同一个 Console 窗口加载新地址，不会在后台同时连接多个 Gateway。普通切换不会清理旧 Gateway 的 Cookie 和本地存储，回切时可继续使用该 origin 已有登录态；只有删除某个 Gateway 配置时才清理对应存储。

## 常见问题

### 无法连接 Gateway

- 确认 Gateway 已启动。
- 确认 Windows 可以访问 Gateway 端口。
- 确认地址没有多余路径、查询参数或用户名密码。
- 在浏览器访问 `<Gateway origin>/healthz`，确认返回可用状态。

### HTTPS 证书错误

客户端不会忽略无效证书。请修复证书过期、域名不匹配、自签名链或中间证书配置后重试。

### Console 加载失败

应用会在当前主窗口显示空间管理模态层。确认 Gateway 在线后重试；如果 Gateway 地址已经变化，请编辑对应配置。主页面加载失败时会尝试恢复切换前的活动配置。

### 外部链接没有在客户端内打开

非 Gateway 同源的 HTTP/HTTPS 链接会交给 Windows 默认浏览器，这是预期行为。

## 卸载

在 Windows“设置 -> 应用”中找到 `rCoding` 并卸载。卸载桌面客户端不会删除或停止 Gateway，也不会影响 Codex CLI、工作区或 Gateway 会话数据。

## Windows 真机补充验收清单

后续必须在 Windows 10/11 x64 真机补充完成：

- `npm run check`
- `npm run verify:windows`
- 首次安装、启动、登录和真实 Console 操作
- 默认目录、自定义目录安装，以及从旧版默认目录覆盖安装到自定义目录
- 会话切换、实时消息、审批、输入请求和下载
- 错误地址、Gateway 离线和证书错误恢复
- 重复启动只聚焦已有窗口
- 覆盖安装保留 Gateway origin 和 Console 登录态
- 覆盖安装正确替换旧 `rCoding Desktop` 快捷方式和卸载项，不产生重复入口
- 保存多个 Gateway，验证 `A -> B -> A` 切换和各 origin 登录态隔离
- 首次无空间时只有一个主窗口且模态不可关闭；新增成功后原地进入 Console
- 已有 Console 时新增/管理空间不创建第二个业务窗口，关闭按钮和 `Esc` 可返回
- 删除最后一个空间后主窗口保留、Console 卸载且模态重新变为不可关闭
- 自定义标题栏在浅色/深色模式下与 Console 风格一致，`⋮` 位于最小化按钮左侧且不遮挡原生窗口按钮
- 菜单在最大化、还原、窗口移动、多显示器和不同 DPI 下保持在当前工作区内
- 菜单失焦、`Esc`、执行动作和父窗口变化后关闭，重复点击 `⋮` 可开关菜单
- 按 `Alt` 不显示原生菜单，保留的窗口快捷键和 `Alt+F4` 行为正确
- 普通文本选区右键只显示“复制”，输入区按可用状态显示“剪切、复制、粘贴、全选”，消息整段复制仍可用
- 卸载后应用文件和快捷方式清理
- 冷启动、可操作时间、空闲内存、空闲 CPU 和进程数量记录
- 代码签名和 SmartScreen 状态记录
