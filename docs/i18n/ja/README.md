<p align="center">
  <img src="../../../src/web/logo.jpg" alt="Elite Sound V1" width="112">
</p>

<h1 align="center">Elite Sound V1</h1>

<p align="center">
  <strong>ローカル AI 音楽スタジオ + ステム分離</strong><br>
  制作: <a href="https://x.com/nacho_web3_">@nacho_web3_</a>
</p>

<p align="center">
  <a href="https://github.com/nachoweb3/elite-sound-v1"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-nachoweb3%2Felite--sound--v1-7c5cff?style=flat-square&logo=github"></a>
  <img alt="Local first" src="https://img.shields.io/badge/local--first-no%20cloud-3ef2c5?style=flat-square">
  <img alt="Demucs" src="https://img.shields.io/badge/stems-Demucs%204.1.0-7c5cff?style=flat-square">
  <img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-3ef2c5?style=flat-square">
</p>

[Español](../../../README.md) · [简体中文](../zh/README.md) · 日本語 · [한국어](../ko/README.md)

**Elite Sound V1** は、Windows、Linux、macOS 向けのローカル音楽スタジオです。説明文と歌詞から曲全体を生成し、生成中に再生し、すべてのバージョンを保存します。さらに **AI Stem Separator** を内蔵し、完成した曲からボーカル、インストゥルメンタル、個別の楽器を抽出できます。すべての処理は自分のコンピューター上で行われ、アカウント、アップロード、サブスクリプションは不要です。

## スクリーンショット

| ライブラリと作曲画面 | ボーカルとインストゥルメンタルの分離 |
| --- | --- |
| ![Elite Sound V1 のライブラリ](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/studio.png) | ![Vocal Separation の結果](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-vocal.png) |

| Multi-Stem Separation（6 ステム） | 分離ジョブの設定 |
| --- | --- |
| ![Multi-Stem の結果](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-multi.png) | ![モード、形式、出力先、デバイスの設定](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-setup.png) |

## 主な機能

### ローカルでの曲生成

- 説明文と任意の歌詞から、最大 10 分の 48 kHz ステレオ曲を生成します。30 言語の歌声とインストゥルメンタルに対応します。
- ストリーミング生成中に曲を再生できます。各バージョンはライブラリに保存されます。
- プランと ABC 記譜法の楽譜を生成し、メロディー、キー、拍子、長さを編集できます。
- カバー、リテイク、ライブラリ、ワークスペース、プレイリスト、お気に入り、音声アップロードに対応します。
- FLAC、WAV、MP3 で書き出せます。30 言語・200 件のサンプルプロンプトを同梱しています。

### AI Stem Separator

- ライブラリの曲または曲の操作メニューから **Separate Audio** を押します。分離済みの曲では **View Stems** と表示されます。
- **Vocal Separation**: `vocals` と `instrumental` を作成します。
- **Multi-Stem Separation**: Vocals、Drums、Bass、Guitar、Keyboard / Piano、Other から選択します。
- 形式は WAV 24/16 bit、FLAC 24/16 bit、MP3 320/192 kbps に対応します。
- デバイスは Automatic、GPU、CPU から選択できます。既定の出力先は `曲名/stems/` です。
- 元の音声は変更されません。既存ファイルを上書きする前に確認を求めます。
- 各ステムの再生とダウンロード、**Download All Stems (ZIP)**、**Open Output Folder**、分離履歴に対応します。
- エンジンは **Demucs 4.1.0** で、ローカルの分離プロセスとして動作します。生成エンジンは変更しません。

## Windows へのインストール

ビルド済みリリースは **Windows x64** 向けです。PowerShell で次を実行します。

```powershell
irm https://github.com/nachoweb3/elite-sound-v1/releases/latest/download/install.ps1 | iex
```

インストーラーは `acemusic-windows-amd64.zip` をダウンロードし、SHA-256 を確認して、`%USERPROFILE%\.local\bin` に `acemusic.exe` をインストールします。続いて `uv` で Python 環境を準備し、GPU 向けの生成モデルをダウンロードします。初回は約 13 GB のモデルと環境が必要です。自動セットアップには NVIDIA GPU が必要です。AMD GPU や手動インストールについては [Windows ガイド](../../WINDOWS.md) を参照してください。

```powershell
acemusic service start
```

ブラウザーで **http://127.0.0.1:23765** を開きます。停止するには `acemusic service stop` を実行します。

### ステムを分離する

1. **Settings → Audio Separation Models** を開き、**HTDemucs 6-stem**（約 52 MB）を確認してダウンロードします。必要なら **HTDemucs**（約 80 MB）もダウンロードします。
2. ライブラリで完成した曲を開き、**Separate Audio** を押します。
3. **Vocal Separation** または **Multi-Stem Separation** を選び、形式、デバイス、出力先を設定します。
4. 分離を実行し、完了後に各ステムを再生・ダウンロードするか、**Download All Stems (ZIP)** を使います。

詳しい手順は [docs/WINDOWS.md](../../WINDOWS.md) と [docs/SEPARATION.md](../../SEPARATION.md) にあります。

## ドキュメント

| ドキュメント | 内容 |
| --- | --- |
| [Windows x64](../../WINDOWS.md) | リリースからのインストール、起動、ステム分離の手順 |
| [インストールとモデル](../../INSTALL.md) | ハードウェア、バックエンド、精度、モデル、ソースからのビルド |
| [AI Stem Separator](../../SEPARATION.md) | 使い方、エンジン、モデル、API、安全性 |
| [アプリ](../../APP.md) と [デスクトップ](../../desktop.md) | 画面、ライブラリ、設定、デスクトップクライアント |
| [コマンドライン](../../CLI.md) と [CLI リファレンス](../../../skills/acemusic/references/cli.md) | すべてのコマンドとオプション |
| [HTTP API](../../API.md) | エンドポイント、例、エラーコード |
| [プロンプト](../../PROMPTING.md) | 説明文と歌詞の書き方 |
| [仕組み](../../HOW_IT_WORKS.md) | 言語モデル、DiT、デコーダー、ストリーミング |
| [開発](../../DEVELOPMENT.md) | フォルダー、テスト、内部インターフェース |
| [謝辞](../../ACKNOWLEDGEMENTS.md) | サードパーティの研究とコード |

## ライセンス

ソースコードは [Apache License 2.0](../../../LICENSE) で公開されています。モデルの重みは元のライセンスに従います。サードパーティのコンポーネントは [謝辞とサードパーティコード](../../ACKNOWLEDGEMENTS.md) に記載しています。

**Elite Sound V1** は [@nacho_web3_](https://x.com/nacho_web3_) が開発・維持しています。生成エンジンはオープンソースの ACE Music V1 Flash（Apache 2.0）を基盤としています。
