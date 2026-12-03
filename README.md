# HGhub+

**想做最好用的 HGhub iOS 客户端。**

HGhub+ 是基于 [Minireel/HGhub](https://github.com/Minireel/HGhub) 的非官方 iPhone 插件式播放器。为直板 iPhone 和 iPhone Duo 的内外屏优化，主打刷视频、连续追剧和离线续播。

An unofficial HGhub client built specifically for iPhone and iPhone Duo, with immersive playback, offline viewing, and device migration.

[版本记录](CHANGELOG.md) · [iPhone 构建与签名](DuoSimulator/README.md) · [HPP 插件协议](docs/plugin-protocol/README.md)

HGhub+ 是播放器，不是视频服务。它不附带片源、第三方插件、账号或官方源列表。打开「我的 → 插件中心 → 导入与订阅」，自行导入信任且有权使用的来源插件。

## 为 iPhone 改了什么

- **直板与 Duo**：内屏、外屏分别布局，横屏控件避让摄像头；Duo 外屏可选居中铺满、高斯模糊或黑边。支持沉浸播放、原生 Liquid Glass 播放／暂停控件、手势切集和全局倍速记忆。
- **首页推荐**：根据点赞、有效观看时长和反馈先选片源，再按该片源的标签选片；保留随机推荐和新片源试推。看当前视频时预检下一条和可用备用线路，上滑不等首帧；滑到哪一条就接哪一条。图文不混进首页视频流。
- **片库与续播**：追更、点赞、历史和下载分开。已下载的集从本机播放；同一作品里可以上滑切到尚未下载的在线集，再下滑切回本地。两者共用分集进度，已下载的作品详情也能离线打开。
- **海报与下载**：可下载本集、选定分集或整个系列。海报优先显示原图，缺图时用可取得的视频首帧，再不行显示片名；重新进入会重试缺失的原图。下载的视频和随下载保存的海报不计入临时缓存，清理临时缓存不会删除它们。
- **导出与迁移**：兼容的本机视频可批量保存到相册。设备迁移可用单张二维码或备份文件，涵盖支持的设置、排序、订阅和插件清单，不传账号密码、令牌或下载视频。

离线和导出只支持能够合法保存、且客户端支持的来源与格式，不能绕过 DRM 或来源限制。实际加载速度和内容可用性取决于网络、来源和设备。

## 构建、测试与反馈

当前公开源码版本为 **v1.2.24（Build 46）**，已在 iPhone Duo 真机覆盖安装并确认启动。请按 [iPhone 构建说明](DuoSimulator/README.md) 从源码运行：模拟器不需要签名；真机需用自己的 Apple Development 证书和配置文件。本项目未上架 App Store，不提供预签名 IPA，也不发布桌面、Android 或 iPad 版本。

| 我想…… | 入口 |
| --- | --- |
| 在 iPhone 模拟器运行，或自行签名安装 | [构建说明](DuoSimulator/README.md) |
| 阅读插件接口 | [HPP 插件协议](docs/plugin-protocol/README.md) |
| 回报问题或参与维护 | [贡献指南](CONTRIBUTING.md) |
| 查看改动 | [CHANGELOG](CHANGELOG.md) |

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
