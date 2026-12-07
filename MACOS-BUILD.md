# Magic Download macOS 客户端构建指南

Magic Download 已实现 **Windows (`win32`) + macOS (`darwin`)** 单套代码跨平台支持，在 macOS 上原生适配：
- 原生红黄绿「交通灯」标题栏（`hiddenInset`）与顶部避让留白
- macOS 标准应用菜单（支持 `Cmd+C / Cmd+V / Cmd+X / Cmd+A / Cmd+Q`）
- `scutil --proxy` 自动读取 macOS 系统代理
- `osascript` Finder 废纸篓删除、`open -R` 访达定位文件、`open` 启动浏览器与扩展目录
- 进程组干净终止下载子进程、`yt-dlp_macos` 跨平台更新

---

## 方式一：无需 Mac 电脑，通过 GitHub Actions 云端自动出 `.dmg`（推荐）

1. 将代码推送到 GitHub 仓库（确保包含 `.github/workflows/build-macos.yml`）。
2. 在 GitHub 仓库页面点击 **Actions → Build macOS Client → Run workflow**（或推送版本标签如 `git tag v1.49 && git push --tags`）。
3. 云端免费 macOS 构建机会并行编译两个版本：
   - **Apple Silicon (M1/M2/M3/M4)**：`Magic-Download-v1.49.0-mac-arm64.dmg`
   - **Intel Mac**：`Magic-Download-v1.49.0-mac-x64.dmg`
4. 构建完成后可在 Actions 工件或 GitHub Releases 页面直接下载 `.dmg`。

---

## 方式二：直接在 Mac 电脑本地打包

```bash
# 1. 进入应用目录安装依赖
cd app/resources/app
npm install
npm install --no-save electron-builder@^25.1.8

# 2. 准备 Mac 版 yt-dlp / ffmpeg / aria2c 与 .icns 图标
cd ../../..
chmod +x scripts/prepare-mac-bins.sh
./scripts/prepare-mac-bins.sh

# 3. 打出 DMG 安装包
cd app/resources/app
npx electron-builder --config electron-builder.mac.yml --mac --arm64
```

> **提示（未申请 Apple Developer \$99 证书前）**：
> 首次在 Mac 上运行未公证的 `.dmg` 安装的应用时，若 macOS 提示“无法打开 / 已损坏”，在终端执行一次即可正常启动：
> ```bash
> xattr -cr "/Applications/Magic Download.app"
> ```
