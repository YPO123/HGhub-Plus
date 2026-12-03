# HGhub+

**想做最好用的 HGhub iOS 客户端。**

HGhub+ 是基于 [Minireel/HGhub](https://github.com/Minireel/HGhub) 的非官方 iPhone 插件式播放器。为直板 iPhone 和 iPhone Duo 的内外屏优化，主打刷视频、连续追剧和离线续播。

An unofficial HGhub client built specifically for iPhone and iPhone Duo, with immersive playback, offline viewing, and device migration.

[版本记录](CHANGELOG.md) · [iPhone 构建与签名](DuoSimulator/README.md) · [HPP 插件协议](docs/plugin-protocol/README.md)

HGhub+ 是播放器，不是视频服务。它不附带片源、第三方插件、账号或官方源列表。打开「我的 → 插件中心 → 导入与订阅」，自行导入信任且有权使用的来源插件。

## 为 iPhone 改了什么

- **给 iPhone Duo 单独做的界面**：内屏、外屏分别布局，展开时支持自动旋转，横屏控件绕开摄像头。外屏可选择居中铺满或保留原比例，部分竖片的留白可用画面边缘模糊填充。播放和暂停使用原生 Liquid Glass；横竖切换延续当前播放器状态。
- **会学你喜好的首页推荐**：先根据点赞、有效观看时长和主动反馈选择片源，再用该片源自己的标签推荐作品。保留随机探索和新片源的试推机会，不会一直推同一个来源。图文留在分类，不混进首页视频流。
- **滑到下一条，不用等首帧**：播放当前视频时预检下一条和可用的备用线路，已预检的播放会话可以复用。切换时锁定预览和目标，避免先显示 A 的标题再播 B；预检不通过的条目不会强行推荐。海报和部分浏览元数据会缓存，减少重复请求。
- **下载和在线播放是同一套片库**：可缓存本集、指定分集或整个系列，支持暂停、重试、批量管理，以及将兼容的本地视频导出到相册。下载前保存已取得的详情和海报。已缓存和在线分集可在同一作品里上下滑切换，共用观看进度。
- **下载管理不是清缓存**：追更、点赞、观看历史和已缓存各有入口。缺海报时先用可取得的视频首帧，仍没有就显示片名，之后会再尝试补图。清理临时缓存不会删掉下载的视频及随下载保存的海报。
- **一张二维码备份和迁移**：可从相机或图库导入，也可用容量更大的备份文件。支持恢复兼容设置、分类排序、订阅和插件清单；不传账号密码、令牌或已下载视频。也能用附带脚本从原版 macOS HGhub 迁移。

### 后续版本

- **绿色／完整双模式**：可选「三连点首页按钮切换绿色／成人模式」。开启后离开 App 自动回到绿色模式，系统任务切换器遮住画面；三击返回完整版后恢复原来的搜索历史和播放位置。这是隐私显示功能，不是密码锁。
- **更细的推荐反馈**：来源提供播放量、热度或榜单时，只在各自片源内用于推荐。快速划走会暂时小幅降低作品和来源权重；播放明确失败不当作喜好反馈。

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
