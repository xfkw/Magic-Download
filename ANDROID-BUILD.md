# Magic Download Android 客户端构建与安装指南 (v1.48)

本目录 (`android/`) 为 **Magic Download (叮咚下载器)** 的原生 Android 客户端，基于 **Kotlin + Jetpack Compose + Material 3** 与 `youtubedl-android` (`0.18.1`：内嵌 Python / yt-dlp / FFmpeg / aria2c) 构建，完全离线独立运行，无需连接电脑端。

## 核心功能

- **多平台视频 / 音频解析下载**：支持 B站、YouTube、TikTok、Douyin、Instagram、X (Twitter) 等主流平台。
- **系统分享直达**：在手机任意 App 点击「分享 → Magic Download」即可自动提取链接并打开解析面板。
- **三级文件夹归类**：默认输出到公共目录 `Download/Magic Download/<媒体分类>/<子文件夹>`，支持自定义一级/二级目录、一键填充创作者/UP主名称（`Use Creator`）以及快捷复用历史三级目录。
- **多语言与 6 套桌面同款主题**：内置简体中文 / English / 日本語 / 한국어，以及 Glacier Light、Alabaster Warm、Sapphire Dark、Aurora Dark、Obsidian、跟随系统 6 套配色主题。
- **后台保活通知 & 引擎在线升级**：支持 Foreground Service 通知栏进度显示、`cookies.txt` 导入、下载片段截取（Clip Range）、字幕模式选择，以及一键在线更新 `yt-dlp`。

---

## 环境要求（本地构建）

- **JDK 17**（不支持 JDK 21+ 与当前 AGP/Gradle 8.7 搭配时的部分旧插件问题，推荐使用 Temurin / OpenJDK 17）
- **Android SDK**：`compileSdk 34`、`build-tools 34.0.0`、`platform-tools`
- 配置 `android/local.properties`：
  ```properties
  sdk.dir=你的Android_SDK路径
  ```
  （Windows 路径中的反斜杠请写成 `\\` 或 `/`）

---

## 常用构建命令

在 `android/` 目录下执行：

```bash
# 运行单元测试
./gradlew testDebugUnitTest

# 仅构建主流手机架构 (arm64-v8a) Release APK
./gradlew assembleRelease

# 构建全架构 APK (arm64-v8a / armeabi-v7a / x86_64)
./gradlew assembleRelease -PbuildAllAbis=true
```

> Windows 请将 `./gradlew` 替换为 `.\gradlew.bat`。如仓库所在路径包含中文字符，Windows 下 JDK 17 执行单元测试可能会因编码问题找不到测试类，建议将仓库放到纯 ASCII 路径或通过临时 NTFS 目录联接（`mklink /J`）后运行 Gradle。

构建完成后，APK 位于：
`android/app/build/outputs/apk/release/`

---

## GitHub Actions 云端自动构建

仓库已内置 [build-android.yml](.github/workflows/build-android.yml)：

1. 每次推送到 `main` / `master` 或手动触发 `workflow_dispatch` 时，自动运行 `testDebugUnitTest` 并打包全架构 Release APK，上传为 Workflow Artifact (`magic-download-android-apks`)。
2. 推送 `v*` 标签（如 `v1.48`）时，会自动将所有生成的 APK 附加到对应的 GitHub Release。

---

## 安装与真机权限说明

1. 默认构建使用项目调试签名备用方案（无需额外配置即可直接安装到安卓手机测试；如需上架应用商店，请自行在 `app/build.gradle.kts` 配置正式 `signingConfigs`）。
2. **架构选择建议**：
   - 真机（主流安卓手机）请安装体积更小的 `Magic-Download-Android-v1.48-arm64.apk`（仅含 `arm64-v8a`）。
   - **雷电模拟器 / MuMu / BlueStacks 等 PC 端安卓模拟器**（`x86_64` 架构）必须安装 `Magic-Download-Android-v1.48-x86_64.apk` 或通用版 `Magic-Download-Android-v1.48-universal.apk`（若强行安装纯 `arm64-v8a` 包，模拟器会通过 `houdini64` 转译运行 `libpython.so` 并触发 `SIGSEGV` 崩溃）。
3. 将对应 APK 发送至手机/模拟器点击安装（允许「安装未知来源应用」）。
4. 首次启动请授予通知权限，以便下载任务在后台持续运行并展示实时进度；在模拟器中如需下载 YouTube 等需代理的站点，请在「设置 → 代理」填写电脑局域网 IP 与代理端口（或宿主网关代理地址）。
