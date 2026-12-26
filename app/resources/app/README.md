# Magic Download v1.54

> GitHub 项目主页：https://github.com/xfkw/Magic-Download

**免费 · 多线程 · 视频下载工具** —— 支持 YouTube / B站等视频站点解析、任意 HTTP(S) 直链多线程加速、批量增量去重与多链接队列、直播分段录制、语音转 `.srt` 字幕、应用内一键在线升级与四语切换。

## 安装

**方式一：安装包（推荐）**

双击 `Magic-Download-Windows-v1.54-Setup.exe` → 按安装向导选择安装位置（默认 `%LOCALAPPDATA%\Magic Download`，支持自定义目录、创建桌面快捷方式、系统「应用与功能」卸载）→ 安装完成后勾选即可直接启动。

- 程序位置：`%LOCALAPPDATA%\Magic Download`（无需管理员权限）
- 配置与历史位置：`%APPDATA%\Magic Download`（升级覆盖安装自动迁移并保留配置，卸载时可选保留）
- 卸载：系统「设置 → 应用 → Magic Download → 卸载」，或运行安装目录内的 `Uninstall-Magic-Download.bat`

**方式二：便携版（免安装）**

直接运行 `app\Magic Download.exe` 即可（若被环境变量 `ELECTRON_RUN_AS_NODE` 干扰，请运行 `app\Launch-Magic-Download.bat`）。

## 重新打包

```powershell
powershell -ExecutionPolicy Bypass -File scripts\repack-installer.ps1
```
