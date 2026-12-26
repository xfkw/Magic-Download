# Magic Download v1.54

> GitHub 项目主页：https://github.com/xfkw/Magic-Download

**免费 · 多线程 · 全平台视频与直链下载工具** —— 内置抖音 / TikTok 原生无水印直连与主页批量抓取引擎，支持 YouTube / B站 / X / Instagram 等视频站点解析、任意 HTTP(S) 直链多线程加速、批量增量去重与多链接队列、直播分段录制、语音转 `.srt` 字幕、四级容灾应用内在线升级与四语切换。

## 安装

**方式一：标准 Windows 安装向导（推荐）**

双击 `Magic-Download-Windows-v1.54-Setup.exe` → 按简体中文安装向导选择安装位置（默认 `%LOCALAPPDATA%\Magic Download`，无需管理员权限，支持自定义目录、创建桌面/开始菜单快捷方式）→ 安装完成后勾选即可直接启动。

- 程序位置：默认 `%LOCALAPPDATA%\Magic Download`（可自定义）
- 配置与历史位置：`%APPDATA%\Magic Download`（覆盖升级自动保留配置、Cookie 与历史记录）
- 卸载：系统「设置 → 应用 → Magic Download → 卸载」，或开始菜单 → Magic Download →「卸载 Magic Download」

**方式二：便携版（免安装）**

直接运行 `app\Magic Download.exe` 即可（若被环境变量 `ELECTRON_RUN_AS_NODE` 干扰，请运行 `app\Launch-Magic-Download.bat`）。

## 重新打包（Inno Setup 6）

```powershell
powershell -ExecutionPolicy Bypass -File scripts\repack-installer.ps1
```
