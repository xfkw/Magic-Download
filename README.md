# Magic Download 魔法下载器 (v1.54)

**免费 · 多线程 · 全平台视频与直链下载工具**（支持 **Windows / macOS / Android**），内置 **抖音 / TikTok 原生无水印直连与主页批量抓取引擎**，集成 Apple 液态玻璃主题、四国语言界面、浏览器扩展接管、四级容灾应用内在线更新，以及基于 `AES-256-GCM` 端到端加密的自托管云端 Cookie 同步能力。

- 仓库主页：https://github.com/xfkw/Magic-Download
- 最新版本下载：[GitHub Releases](https://github.com/xfkw/Magic-Download/releases/latest)（保留最近 5 个版本）
- 问题反馈：[GitHub Issues](https://github.com/xfkw/Magic-Download/issues)

---

## 核心特性

### 1. 全平台音视频解析与直链加速
- 支持 **YouTube、B站 (Bilibili)、抖音、TikTok、X (Twitter)、Instagram** 等主流视频站点解析，自由选择分辨率（最高 4K / 1080p）或仅提取音频（MP3 / M4A 等）。
- 支持任意 **HTTP(S) 直链多线程加速下载**（内置 `yt-dlp`、`FFmpeg`、`aria2c`）。
- 支持 **3 级分类目录整理**（主分类 / 子文件夹 / UP主或创作者目录），下载完成自动归档。

### 2. Apple 液态玻璃质感 & 4 国语言
- 桌面端与原生安卓端统一 **6 套精选主题**（Glacier Light、Alabaster Warm、Sapphire Dark、Aurora Dark、Obsidian、跟随系统），桌面端支持可调窗口透明度。
- 内置 **简体中文 / English / 日本語 / 한국어** 四国语言，界面与提示文案实时切换。

### 3. 内置浏览器扩展（桌面端）
- 支持接管浏览器常规下载（自动透传 `Cookie` 与 `Referer`）。
- 在 YouTube / B站页面展示液态玻璃悬浮分辨率选择面板，一键发送到桌面客户端下载。
- 支持一键导出/导入任意站点标准 `cookies.txt` 与登录态同步。

### 4. 原生安卓客户端（Jetpack Compose + Material 3）
- **完全离线独立运行**：基于 Kotlin + Jetpack Compose + `youtubedl-android` 构建，无需连接电脑即可在手机端独立解析下载。
- **完整批量下载弹窗**：主界面提供「**批量**」入口（支持「主页 / 列表」与「多行链接队列」双模式），粘贴多条链接或主页链接自动进入批量弹窗；内置隐藏 **Android WebView 抓包器**解析抖音主页作品，YouTube/B站列表支持 `--flat-playlist`，并内置 `Semaphore(2)` 并发保护防止手机内存溢出。
- **系统「分享」直达**：在 YouTube / B站 / X / 抖音 / 浏览器中点击「分享 → Magic Download」即自动填入链接并打开解析。
- **真机状态栏适配 & 后台保活**：顶部自动避让系统状态栏并根据深浅主题切换状态栏图标颜色；Foreground Service 实时通知进度与速度。
- **内置 WebView 登录 & Cookie 导入**：支持应用内网页直接登录 YouTube / B站，或一键导入电脑同步的 Cookie。
- **内置更新与 YouTube 多策略回退**：支持自定义代理与镜像站加速一键更新内置 `yt-dlp` 内核；内置 `--remote-components ejs:github` 与三层 YouTube 客户端自动回退机制。
- **兼容 Android 10+ Scoped Storage**：下载完成后自动落盘至公共目录 `Download/Magic Download/`，系统相册/文件管理器立即可见。

### 5. 私有云端 Cookie 单向加密同步（`cloud-sync-server`）
- **PC → 手机单向同步**：桌面端可在本地自动提取或同步登录态，并端到端加密推送到您自建的云端服务器；安卓端启动或手动点击时自动拉取，**安卓端不会回写覆盖 PC 端**。
- **零信任服务端存储**：采用与同步口令绑定的 `SHA-256` 派生密钥 + `AES-256-GCM` 端到端加密；云端仅存储密文 Blob，服务端无法读取您的 Cookie 明文。
- **隐私构建隔离**：安卓端私有云地址与同步口令通过 `android/cloud-sync.local.properties`（已被 `.gitignore` 忽略）注入，源码仓库不包含任何个人凭证。

### 6. 内置抖音 / TikTok 原生无水印直连引擎 & 主页批量抓取
- 借鉴 [Evil0ctal/Douyin_TikTok_Download_API](https://github.com/Evil0ctal/Douyin_TikTok_Download_API) v5 核心下载链路，零外部依赖内置到桌面端与安卓端（无需部署 Docker 或 Python 服务）：
  - **短链安全展开**：逐跳手动跟随重定向（最多 5 跳），每跳校验域名白名单并防循环。
  - **无水印干净流直取**：自动解析抖音 `_ROUTER_DATA` / `RENDER_DATA`（`playwm → play` 归一化）与 TikTok `__UNIVERSAL_DATA_FOR_REHYDRATION__`，支持视频、图集、实况 Live Photo 与原声。
  - **动态边缘 CDN 公网安全校验**：放行抖音 `302` 动态边缘 CDN 节点，同时严格拦截内网 / 回环 / 链路本地地址，回退至 `yt-dlp` 时自动将 `/jingxuan?modal_id=<id>` 规范化为标准 `/video/<id>` 链接。
  - **主页批量抓取（免手动 Cookie）**：桌面端内置隐藏静音 Electron Chromium 抓包器，安卓端内置隐藏 `WebView` 抓包器，自动捕获真实浏览器签名后的 `/aweme/v1/web/aweme/post/` 响应并预热直连无水印缓存。
  - **安全 Bound Cookie 策略**：TikTok CDN 仅透传匿名 `tt_chain_token`，绝不向第三方 CDN 泄露登录态 Cookie。
  - **Go-Downloader 级传输可靠性**：多镜像容灾切换、严格 `Content-Type` MIME 校验（拒绝 `200` 伪装错误页）、`.part` 临时写入 + 字节上限 + SHA-256 校验 + 原子重命名、断流 `Range + If-Range` 断点续传（最多 3 次）。
  - **风控检测与无缝兜底**：识别验证码/空包/风控状态码后自动无缝回退至 `yt-dlp`。

### 7. 工作台效率套件 & 四级容灾应用内在线升级
- **批量增量去重 + 多行链接队列 + 并发防风控限流/阶梯重试**：二次解析同一频道/UP主/抖音主页自动标记并跳过已下载作品（可选磁盘文件缺失时自动补下）；支持一次粘贴多条混合链接批量排队；支持自定义重试次数与并发随机抖动防风控间隔。
- **桌面批量弹窗防误关 & 快捷操作**：「频道 / 列表批量」「多行链接队列」「直播分段录制」三个页签均配备一键「粘贴」与「清空」按钮（保持手动点击「解析」）；修复划选删除拖出弹窗边框及误按 `Backspace` 关闭弹窗的问题。
- **桌面工作台升级**：左侧栏外置「账号/Cookie 状态卡」与云端同步状态；任务区顶部新增「今日已保存 / 进行中 / 需关注」概览条、快捷目录入口与「一键重试全部失败」。
- **自定义文件名模板 + 直播分段录制 + 语音转字幕**：支持 `{date}_{author}_{title}_{quality}_{id}` 等自由组合模板；支持直播间 / `.m3u8` / `.flv` 自动分段录制 MP4（防止断网损坏）；媒体工具箱新增语音识别生成 `.srt` / `.txt` 字幕。
- **四级容灾应用内在线升级**：PC 端（Windows / macOS）与 Android 端均支持静默红点提醒，检查链路按 `GitHub REST API → /releases/latest GET 重定向 → releases.atom → jsDelivr CDN` 自动回退（国内免代理可用，不受 API 限流影响），自动匹配平台/CPU 架构并在应用内拉起覆盖升级。

---

## 快速下载与安装

请前往 [GitHub Releases](https://github.com/xfkw/Magic-Download/releases/latest) 下载对应安装包（仓库保留**最近 5 个版本**）：

| 平台 | 文件名 | 说明 |
| --- | --- | --- |
| **Windows (x64)** | `Magic-Download-Windows-v1.54-Setup.exe` | 标准 Windows 安装向导程序（Inno Setup 6，简体中文向导），支持自定义安装路径、桌面/开始菜单快捷方式、系统「应用与功能」原生卸载，升级自动保留本地配置与历史记录 |
| **Android 真机（推荐）** | `Magic-Download-Android-v1.54-arm64.apk` | 适用绝大多数现代安卓手机（仅含 `arm64-v8a`，体积更小） |
| **Android 模拟器 / 全架构** | `Magic-Download-Android-v1.54-universal.apk` | 包含全架构二进制，兼容雷电 / MuMu / BlueStacks 等 `x86_64` 模拟器及所有安卓真机 |
| **macOS** | 见 [MACOS-BUILD.md](MACOS-BUILD.md) | 支持通过 GitHub Actions 云端自动构建 Apple Silicon (`arm64`) 与 Intel (`x64`) `.dmg` / `.zip` |

> **Windows 卸载方式**：系统「设置 → 应用 → Magic Download → 卸载」，或开始菜单 → Magic Download →「卸载 Magic Download」。

---

## 近期版本更新记录

- **v1.54**：Windows 桌面端升级为标准 **Inno Setup 6** 简体中文 GUI 安装向导；PC 批量弹窗新增三页签「粘贴 / 清空」按钮并修复划选删除误关闭；Android 端新增完整「主页 / 列表」与「多行链接队列」批量下载弹窗（内置 WebView 抖音主页抓包器 + `Semaphore(2)` 并发保护）。
- **v1.53**：修复桌面端下载抖音视频时 `task._speedTracker` 进度回调崩溃问题；桌面端新增隐藏静音 Electron Chromium 抖音用户主页批量抓取并预热直连缓存。
- **v1.52**：放行抖音动态边缘 CDN `302` 重定向（公网安全校验）并规范化 `modal_id` 回退链接；双端升级为四级容灾在线更新检测（含 jsDelivr CDN 免代理兜底）；GitHub Releases 调整为保留最近 5 个版本。
- **v1.51**：内置借鉴 `Evil0ctal/Douyin_TikTok_Download_API` v5 的抖音 / TikTok 原生无水印直连引擎（短链展开、干净流选择、MIME 校验、SHA-256 与 `Range + If-Range` 断点续传）。

---

## 项目结构

```text
.
├── app/resources/app/          # Electron + Node.js 桌面端源码（Windows & macOS 共用）
│   ├── electron/               # Electron 主进程、Chromium 主页抓包器与预加载脚本
│   ├── src/                    # Express 后端、douyin-tiktok.js、yt-dlp/aria2/ffmpeg 调度
│   ├── public/                 # 桌面端前端 UI、液态玻璃样式、多语言与元数据
│   └── browser-extension/      # Chrome / Edge 浏览器伴侣扩展
├── android/                    # Kotlin + Jetpack Compose 原生安卓端源码与单元测试
├── cloud-sync-server/          # Node.js 私有云端加密 Cookie 中转服务（Docker / systemd / Nginx）
├── scripts/                    # Inno Setup 安装脚本 (installer.iss)、中文语言包与构建脚本
├── .github/workflows/          # GitHub Actions CI（Android APK 与 macOS DMG 自动构建）
├── ANDROID-BUILD.md            # 安卓端本地编译与模拟器使用说明
└── MACOS-BUILD.md              # macOS 云端 CI 与本地打包指南
```

---

## 自建与构建文档

- **Android 本地编译 & GitHub Actions 说明**：[ANDROID-BUILD.md](ANDROID-BUILD.md)
- **macOS 云端构建 & 本地打包说明**：[MACOS-BUILD.md](MACOS-BUILD.md)
- **云端 Cookie 同步服务端部署指南**：[cloud-sync-server/README.md](cloud-sync-server/README.md)

---

## 隐私与安全承诺

1. 本软件所有视频解析、下载与合并均在您本地设备完成，不会向任何第三方上传您的下载记录或浏览历史。
2. 若您启用私有云端 Cookie 同步，建议部署在您自己的服务器并配置 HTTPS（Nginx 反代模板见 [cloud-sync-server/nginx-https.conf.example](cloud-sync-server/nginx-https.conf.example)），客户端在上传前已完成 `AES-256-GCM` 加密。

---

## 作者与许可

- **作者**：叮咚哥（[@xfkw](https://github.com/xfkw)）
- **仓库地址**：https://github.com/xfkw/Magic-Download
- **Copyright** © 2026 Magic Download. All Rights Reserved.
