<p align="center">
  <img src="app-icon.svg" width="88" height="88" alt="HGhub+ 应用图标">
</p>

<h1 align="center">HGhub+</h1>
<p align="center"><strong>可能是最好的 HGhub iPhone 客户端</strong></p>

<p align="center">
  在 iPhone 上刷到喜欢的剧，从第一集追到下一季。<br>
  视频还在加载，手指可以接着滑；提前下载，路上没网也能接着看。
</p>

<p align="center">
  <a href="#为什么用-hghub">看看有什么不同</a>
  · <a href="#下载与安装">安装到 iPhone</a>
  · <a href="https://github.com/YPO123/HGhub-Plus/releases/latest">下载源码</a>
  · <a href="CHANGELOG.md">更新日志</a>
</p>

## 为什么用 HGhub+

- **从这一集，一直刷到下一季。** 能确认有下一季，就在同一个播放器里接着播；没有下一季才接推荐。滑过头了也能往回，按顺序找回刚才那一集，不用去搜索页重新找。
- **加载视频，不耽误翻页。** 已拿到分集列表时，网慢也能连续划。先显示片名、海报或占位，视频准备好就在这一页播。画面半路加载出来，也不打断正在滑的手势。
- **回到刚看过的分类，不用从空白等起。** 有缓存时先显示上次的列表；需要更新的话，就在后台刷新，不用先清空页面。
- **推荐看的是你的口味，不只是热榜。** 首页先按偏好选片源，再用同一来源的标签、播放量和热播榜挑作品。点赞、停留、快速划走和「不喜欢」都会影响推荐；不反复塞回已看完或收藏的同一部，也给新片源留位置。点进详情，同系列的作品优先排在前面。
- **给 iPhone Duo 的内外屏分别设计。** 合着用外屏刷，可以选铺满或保留原比例；打开后接着看，不用重开视频。横屏布局会给摄像头留出空间，亮画面下也能看清控件。

## 下载之后，还是同一个播放器

长按爱心就能选缓存这集还是整部。下载能暂停、继续和重试，同一部作品的分集归在一起，打开就是带海报和选集的详情。已下载的集走本地，没下载的集有网就接着播，在线和离线共用观看进度。兼容的视频还能导出到相册。

**追更、点赞、历史和已缓存都在「我的」。** 追更卡片能看到上次看到哪、最新到第几集；选集用淡色区分播过的集，另有已下载标记。临时缓存可以单独清理，不会删掉已下载的视频。

## 播放器的手感，换机的省心

- **横过来就好操作。** 单击显隐控件，中间双击暂停或继续，左右双击各跳 10 秒。拖画面按移动距离快进快退，拖进度条跟手。上下控件有渐隐底，不把整张画面压暗。
- **倍速按档滑过去。** 顶部和「更多」都用横向滚轮，换档有轻触感。也可以长按画面临时加速，记住上次选的速度。
- **画中画和隐私模式。** 小窗可以继续播。可选绿色／完整模式，开启后可用三连点切换，系统任务切换器会遮住内容。这不是密码锁。
- **设置随你走。** 日常用一张二维码从相册或相机导入；收藏、追更、点赞和历史多了，用完整文件保留观看记录与推荐偏好。备份不包含账号密码、令牌或离线视频。

**和原版有什么不同？** [HGhub](https://github.com/Minireel/HGhub) 本来就有插件、搜索、收藏、追更和续播。HGhub+ 沿用了这些基础，是一个非官方的 iPhone 分支，重点做连续刷剧、离线接播和 Duo 手感，不是全平台替代版。

## 下载与安装

**当前公开版：v1.2.32（Build 68）。本版本只发布源码。** [Releases](https://github.com/YPO123/HGhub-Plus/releases/latest) 的 `Source code (zip)` 和 `Source code (tar.gz)` 都是源代码，不是在 iPhone 上点开就能装的文件。没有 App Store、TestFlight 或可直接下载的 IPA；目前需要 Mac 和 Xcode 才能安装。

| 你想做什么 | 选这个方式 |
| --- | --- |
| 装到自己的 iPhone 或 iPhone Duo | 下载源码，在 Xcode 用自己的 Apple 开发签名运行。见下方步骤。 |
| 先在 Mac 上看看效果，不装到手机 | [用 Xcode 跑 iPhone 模拟器](DuoSimulator/README.md)，不用真机签名。 |

<details>
<summary><strong>展开：从源码安装到 iPhone</strong></summary>

1. 准备一台 Apple 芯片的 Mac、带 iOS 27.1 或更新 SDK 的 Xcode、Node.js 22、pnpm 和通过 `rustup` 安装的 Rust。这里的 SDK 版本是编译要求，不是手机系统的最低版本。
2. 从 [v1.2.32 的 Assets](https://github.com/YPO123/HGhub-Plus/releases/tag/v1.2.32) 下载 **Source code (zip)**，在 Mac 解压。用终端进入有 `package.json` 的文件夹，运行：

   ```sh
   pnpm install --frozen-lockfile
   pnpm build
   rustup target add aarch64-apple-ios
   zsh scripts/build-ios-hls-remux.sh iphoneos
   export CARGO_TARGET_DIR="$PWD/.duo-tools/target"
   cargo build --manifest-path src-tauri/Cargo.toml --locked --target aarch64-apple-ios --lib
   open DuoSimulator/HGhubDuoSimulator.xcodeproj
   ```

3. 用数据线连接并解锁 iPhone，按提示信任这台 Mac。打开 Xcode 的 `HGhubDuoSimulator` target，在 **Signing & Capabilities** 打开 **Automatically manage signing**，选择自己的 Team。如果 Bundle Identifier 提示不可用，改成自己能注册的唯一标识。
4. 在 Xcode 顶部选你的 iPhone，当成运行目标点 **▶ Run**（`⌘R`）。如果提示需要 Developer Mode，在 iPhone 的「设置 → 隐私与安全性 → 开发者模式」开启，重启并按提示确认，再回 Xcode 点运行。

签名或配对卡住时，见 Apple 的[在真机上运行](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)和[开启开发者模式](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)说明。

</details>

**更新版本：** 先在 App 的「设置 → 设备迁移 → 导出」留一份备份。去 Releases 下载新版本源码，重新构建；尽量沿用原来的签名 Team 和 Bundle Identifier，覆盖安装前不要先卸载。备份不包含已下载的视频。

## 怎么开始

HGhub+ 是播放器，不是视频服务。**不附带片源、第三方插件、账号或订阅列表。** 安装后，从「我的 → 插件中心 → 导入与订阅」添加自己信任且有权使用的来源。离线和导出取决于片源和格式，不绕过 DRM 或来源限制。

[安装到 iPhone](#下载与安装) · [插件开发文档](docs/plugin-protocol/README.md) · [反馈与贡献](CONTRIBUTING.md)

### 从原版 macOS 迁移

安装 Node.js 22、Xcode 命令行工具和 pnpm，运行 `pnpm install --frozen-lockfile`，再运行：

```sh
node scripts/export-mac-migration.mjs
```

脚本只读原版 HGhub 的本机数据，生成用于迁移的单张二维码；超过容量时输出备份文件。用 HGhub+ 的「设置 → 设备迁移 → 导入」从相机、图库或文件恢复。用 `--help` 查看选项，`--settings-only` 仅导出设置和订阅。二维码和备份可能包含你配置的插件来源，且未加密，请勿公开或提交到 Git。

## 来源与许可

- **上游**：[Minireel/HGhub](https://github.com/Minireel/HGhub)，起点为 [v0.0.6](https://github.com/Minireel/HGhub/tree/v0.0.6)（`9a2585e`）。
- **Powered by HGhub v0.1.0** 指本项目的首个 iPhone 改版基线，不是上游发行版本。HGhub+ 版本号独立维护。
- 保留上游 HPP 协议、版权与必要通知，沿用 [PolyForm Noncommercial 1.0.0](LICENSE)。源码可在该许可证的非商业条款下查看、修改与再分发，不是 MIT、Apache 或 OSI 定义的开源许可。第三方组件仍按各自条款提供；详见 [第三方许可说明](THIRD_PARTY_NOTICES.md)。
