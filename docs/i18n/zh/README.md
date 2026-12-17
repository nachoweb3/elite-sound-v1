<p align="center">
  <img src="../../../src/web/logo.jpg" alt="Elite Sound V1" width="112">
</p>

<h1 align="center">Elite Sound V1</h1>

<p align="center">
  <strong>本地 AI 音乐工作室 + 分轨工具</strong><br>
  作者：<a href="https://x.com/nacho_web3_">@nacho_web3_</a>
</p>

<p align="center">
  <a href="https://github.com/nachoweb3/elite-sound-v1"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-nachoweb3%2Felite--sound--v1-7c5cff?style=flat-square&logo=github"></a>
  <img alt="Local first" src="https://img.shields.io/badge/local--first-no%20cloud-3ef2c5?style=flat-square">
  <img alt="Demucs" src="https://img.shields.io/badge/stems-Demucs%204.1.0-7c5cff?style=flat-square">
  <img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-3ef2c5?style=flat-square">
</p>

[Español](../../../README.md) · 简体中文 · [日本語](../ja/README.md) · [한국어](../ko/README.md)

**Elite Sound V1** 是一款适用于 Windows、Linux 和 macOS 的本地音乐工作室。它可以根据描述和歌词生成完整歌曲，在生成时播放，并保存所有版本。它还内置 **AI Stem Separator**，可以从完成的歌曲中提取人声、伴奏或单独乐器。所有处理都在你的电脑上完成，无需账号、上传或订阅。

## 截图

| 曲库与作曲界面 | 人声与伴奏分离 |
| --- | --- |
| ![Elite Sound V1 曲库](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/studio.png) | ![Vocal Separation 结果](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-vocal.png) |

| Multi-Stem Separation（6 条分轨） | 分离任务设置 |
| --- | --- |
| ![Multi-Stem 结果](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-multi.png) | ![模式、格式、输出文件夹和设备设置](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-setup.png) |

## 主要功能

### 本地歌曲生成

- 根据描述和可选歌词生成最长 10 分钟的 48 kHz 立体声歌曲，支持 30 种语言的人声或纯音乐。
- 可以在流式生成时播放歌曲，每个版本都会保存在曲库中。
- 生成计划和 ABC 乐谱，并可编辑旋律、调性、拍号和时长。
- 支持翻唱、局部重生成、曲库、工作区、播放列表、收藏和音频上传。
- 可导出 FLAC、WAV 和 MP3，内置 30 种语言的 200 条示例提示词。

### AI Stem Separator

- 在曲库行或歌曲操作菜单中点击 **Separate Audio**。已分离的歌曲会显示 **View Stems**。
- **Vocal Separation**：生成 `vocals` 和 `instrumental`。
- **Multi-Stem Separation**：可选择 Vocals、Drums、Bass、Guitar、Keyboard / Piano 和 Other。
- 支持 WAV 24/16 位、FLAC 24/16 位和 MP3 320/192 kbps。
- 设备可选 Automatic、GPU 或 CPU。默认输出到 `歌曲名/stems/`。
- 原始音频不会被修改。覆盖已有文件前会要求确认。
- 支持播放和下载每条分轨、**Download All Stems (ZIP)**、**Open Output Folder** 以及分离历史。
- 引擎为 **Demucs 4.1.0**，作为本地分离进程运行，不改变生成引擎。

## 在 Windows 上安装

预编译版本面向 **Windows x64**。在 PowerShell 中运行：

```powershell
irm https://github.com/nachoweb3/elite-sound-v1/releases/latest/download/install.ps1 | iex
```

安装程序会下载 `acemusic-windows-amd64.zip`，校验 SHA-256，把 `acemusic.exe` 安装到 `%USERPROFILE%\.local\bin`，然后用 `uv` 准备 Python 环境并下载适合 GPU 的生成模型。首次需要约 13 GB 的模型和运行环境。自动安装需要 NVIDIA GPU；AMD GPU 或手动安装请参阅 [Windows 指南](../../WINDOWS.md)。

```powershell
acemusic service start
```

在浏览器中打开 **http://127.0.0.1:23765**。停止服务请运行 `acemusic service stop`。

### 分离分轨

1. 打开 **Settings → Audio Separation Models**，确认并下载 **HTDemucs 6-stem**（约 52 MB）。可选下载 **HTDemucs**（约 80 MB）。
2. 在曲库中打开一首完成的歌曲，点击 **Separate Audio**。
3. 选择 **Vocal Separation** 或 **Multi-Stem Separation**，设置格式、设备和输出文件夹。
4. 开始分离，完成后播放或下载每条分轨，或使用 **Download All Stems (ZIP)**。

详细步骤见 [docs/WINDOWS.md](../../WINDOWS.md) 和 [docs/SEPARATION.md](../../SEPARATION.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [Windows x64](../../WINDOWS.md) | 从发布版安装、启动和分离分轨的步骤 |
| [安装与模型](../../INSTALL.md) | 硬件、后端、精度、模型和源码构建 |
| [AI Stem Separator](../../SEPARATION.md) | 用法、引擎、模型、API 和安全性 |
| [应用](../../APP.md) 与 [桌面端](../../desktop.md) | 界面、曲库、设置和桌面客户端 |
| [命令行](../../CLI.md) 与 [CLI 参考](../../../skills/acemusic/references/cli.md) | 所有命令和选项 |
| [HTTP API](../../API.md) | 接口、示例和错误码 |
| [提示词](../../PROMPTING.md) | 如何编写描述和歌词 |
| [工作原理](../../HOW_IT_WORKS.md) | 语言模型、DiT、解码器和流式生成 |
| [开发](../../DEVELOPMENT.md) | 文件夹、测试和内部接口 |
| [致谢](../../ACKNOWLEDGEMENTS.md) | 第三方研究和代码 |

## 许可证

源代码采用 [Apache License 2.0](../../../LICENSE)。模型权重遵循各自的原始许可证。第三方组件列在 [致谢与第三方代码](../../ACKNOWLEDGEMENTS.md) 中。

**Elite Sound V1** 由 [@nacho_web3_](https://x.com/nacho_web3_) 开发和维护。生成引擎基于开源项目 ACE Music V1 Flash（Apache 2.0）。
