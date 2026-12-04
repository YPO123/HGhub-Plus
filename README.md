<p align="center">
  <img src="app-icon.svg" width="88" height="88" alt="HGhub+ 应用图标">
</p>

<h1 align="center">HGhub+</h1>
<p align="center"><strong>在 iPhone 上，想刷就刷，想追就接着看。</strong></p>

<p align="center">
  为 iPhone 和 iPhone Duo 做的非官方 HGhub 播放器。<br>
  竖屏刷到喜欢的剧，横过来安心看；下载之后，没网也从上次看到的地方接着播。
</p>

<p align="center">
  <a href="https://github.com/YPO123/HGhub-Plus/releases/latest">查看最新发布</a>
  · <a href="#下载与安装">安装到 iPhone</a>
  · <a href="CHANGELOG.md">更新日志</a>
</p>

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

## 展开也好看，合上也好用

**iPhone Duo 的内外屏各有自己的布局。** 合上用外屏刷视频，可以铺满，也可以保留原比例；展开后能旋转，播放器会保留正在看的内容和状态。横屏时按钮和进度条绕开摄像头。不需要设置的地方，尽量让画面自己说话。

## 刷到喜欢的，不用重新找

**推荐先挑片源，再挑这个片源里的作品。** 点赞、停留、快速划走和「不喜欢」都会影响推荐，也留一些位置给不常看的来源和新插件。首页不反复推已经看完或追更收藏的同一部，没看过的同系列作品仍有机会出现。

下一条会提前检查能不能播，不用等首帧才让你划过去。进入详情，同系列和近似片名先排在一横排里，首排不够再用同来源、相近标签补位。能明确识别下一季时，按你的连播设置接下去。

## 在线和离线，是同一段观看记录

**提前下几集，路上接着看。** 支持单集或批量下载、暂停和重试。已下载的分集有标记；有网时可以直接滑到还没下载的下一集，进度和历史不会拆成两份。能导出的本地视频也可以保存到相册。

海报和已经取得的作品详情会尽量随下载保存。临时缓存可以单独清理，不会删掉下载的视频。

## 这一版：连着滑，不用等网

- **先翻页，再加载。** 分集列表到手后，连续上滑会按集向前，即使视频还没加载出来。当前这集还在加载时，也能接着滑；下一季和推荐可以先用占位接上。
- **跨季也能滑回来。** 验证到下一季后在同一个播放流里续播，没有下一季才接推荐。反向滑可回到上一季或上一集。
- **看完与刷走分开。** 在正式播放页手动翻走已开始播放的一集，会记为看完；首页划过和没开始播放的分集不计。

## 更多播放器功能

- **横屏看得清。** 上下控件有半透明渐变底，中间画面不变。单击显隐，中间双击暂停／继续，两侧双击各跳 10 秒。
- **倍速不用瞄准。** 顶部和「更多」共用横向八档倍速滚轮，按下和换档轻震，松手不跳档。长按临时倍速记住上次选的档位，从 3× 往左先到 2×，再到 1.5×。
- **哪集播过，一眼就知道。** 开始播放过的分集会灰显，不等播完；当前集仍有单独高亮。
- **换机不从零开始。** 设置、插件、追更和点赞可以用单张二维码迁移；数据太多就用完整备份文件，保留播放记录和推荐偏好。备份不含账号密码、令牌或离线视频。
- **离开 App 不把画面露在后台。** 可选绿色／完整模式，系统任务切换器会遮住内容。画中画播放期间保留当前模式，离开 App 后关掉小窗才回绿色模式。这不是密码锁。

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
