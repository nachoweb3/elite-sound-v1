<p align="center">
  <img src="../../../src/web/logo.jpg" alt="Elite Sound V1" width="112">
</p>

<h1 align="center">Elite Sound V1</h1>

<p align="center">
  <strong>로컬 AI 음악 스튜디오 + 스템 분리</strong><br>
  제작: <a href="https://x.com/nacho_web3_">@nacho_web3_</a>
</p>

<p align="center">
  <a href="https://github.com/nachoweb3/elite-sound-v1"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-nachoweb3%2Felite--sound--v1-7c5cff?style=flat-square&logo=github"></a>
  <img alt="Local first" src="https://img.shields.io/badge/local--first-no%20cloud-3ef2c5?style=flat-square">
  <img alt="Demucs" src="https://img.shields.io/badge/stems-Demucs%204.1.0-7c5cff?style=flat-square">
  <img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-3ef2c5?style=flat-square">
</p>

[Español](../../../README.md) · [简体中文](../zh/README.md) · [日本語](../ja/README.md) · 한국어

**Elite Sound V1**은 Windows, Linux, macOS용 로컬 음악 스튜디오입니다. 설명과 가사로 완성된 곡을 생성하고, 생성 중에 재생하며, 모든 버전을 저장합니다. 또한 **AI Stem Separator**가 내장되어 완성된 곡에서 보컬, 반주, 개별 악기를 추출할 수 있습니다. 모든 처리는 내 컴퓨터에서 실행되며 계정, 업로드, 구독이 필요 없습니다.

## 스크린샷

| 라이브러리와 작곡 화면 | 보컬과 반주 분리 |
| --- | --- |
| ![Elite Sound V1 라이브러리](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/studio.png) | ![Vocal Separation 결과](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-vocal.png) |

| Multi-Stem Separation(6개 스템) | 분리 작업 설정 |
| --- | --- |
| ![Multi-Stem 결과](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-multi.png) | ![모드, 형식, 출력 폴더, 장치 설정](https://raw.githubusercontent.com/nachoweb3/elite-sound-v1/main/docs/screenshots/separation-setup.png) |

## 주요 기능

### 로컬 곡 생성

- 설명과 선택적 가사로 최대 10분 길이의 48 kHz 스테레오 곡을 생성합니다. 30개 언어의 보컬과 연주곡을 지원합니다.
- 스트리밍 생성 중에 곡을 재생할 수 있습니다. 각 버전은 라이브러리에 저장됩니다.
- 플랜과 ABC 악보를 생성하고 멜로디, 조성, 박자, 길이를 편집할 수 있습니다.
- 커버, 리테이크, 라이브러리, 워크스페이스, 재생 목록, 즐겨찾기, 오디오 업로드를 지원합니다.
- FLAC, WAV, MP3로 내보낼 수 있습니다. 30개 언어의 예시 프롬프트 200개가 포함됩니다.

### AI Stem Separator

- 라이브러리 행이나 곡 작업 메뉴에서 **Separate Audio**를 누릅니다. 이미 분리한 곡은 **View Stems**로 표시됩니다.
- **Vocal Separation**: `vocals`와 `instrumental`을 만듭니다.
- **Multi-Stem Separation**: Vocals, Drums, Bass, Guitar, Keyboard / Piano, Other 중에서 선택합니다.
- 형식은 WAV 24/16비트, FLAC 24/16비트, MP3 320/192kbps를 지원합니다.
- 장치는 Automatic, GPU, CPU 중에서 선택합니다. 기본 출력 폴더는 `곡제목/stems/`입니다.
- 원본 오디오는 변경되지 않습니다. 기존 파일을 덮어쓰기 전에 확인을 요청합니다.
- 각 스템 재생과 다운로드, **Download All Stems (ZIP)**, **Open Output Folder**, 분리 기록을 지원합니다.
- 엔진은 **Demucs 4.1.0**이며 로컬 분리 프로세스로 실행됩니다. 생성 엔진은 변경하지 않습니다.

## Windows 설치

빌드된 릴리스는 **Windows x64**용입니다. PowerShell에서 다음을 실행합니다.

```powershell
irm https://github.com/nachoweb3/elite-sound-v1/releases/latest/download/install.ps1 | iex
```

설치 프로그램은 `acemusic-windows-amd64.zip`을 다운로드하고 SHA-256을 확인한 뒤 `%USERPROFILE%\.local\bin`에 `acemusic.exe`를 설치합니다. 이어서 `uv`로 Python 환경을 준비하고 GPU용 생성 모델을 다운로드합니다. 처음에는 약 13GB의 모델과 환경이 필요합니다. 자동 설치에는 NVIDIA GPU가 필요합니다. AMD GPU나 수동 설치는 [Windows 가이드](../../WINDOWS.md)를 참고하세요.

```powershell
acemusic service start
```

브라우저에서 **http://127.0.0.1:23765**를 엽니다. 중지하려면 `acemusic service stop`을 실행합니다.

### 스템 분리

1. **Settings → Audio Separation Models**에서 **HTDemucs 6-stem**(약 52MB)을 확인하고 다운로드합니다. 필요하면 **HTDemucs**(약 80MB)도 다운로드합니다.
2. 라이브러리에서 완성된 곡을 열고 **Separate Audio**를 누릅니다.
3. **Vocal Separation** 또는 **Multi-Stem Separation**을 선택하고 형식, 장치, 출력 폴더를 설정합니다.
4. 분리를 실행하고 완료되면 각 스템을 재생하거나 다운로드하거나 **Download All Stems (ZIP)**을 사용합니다.

자세한 내용은 [docs/WINDOWS.md](../../WINDOWS.md)와 [docs/SEPARATION.md](../../SEPARATION.md)에 있습니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [Windows x64](../../WINDOWS.md) | 릴리스 설치, 시작, 스템 분리 단계 |
| [설치와 모델](../../INSTALL.md) | 하드웨어, 백엔드, 정밀도, 모델, 소스 빌드 |
| [AI Stem Separator](../../SEPARATION.md) | 사용법, 엔진, 모델, API, 안전성 |
| [앱](../../APP.md)와 [데스크톱](../../desktop.md) | 화면, 라이브러리, 설정, 데스크톱 클라이언트 |
| [명령줄](../../CLI.md)와 [CLI 참조](../../../skills/acemusic/references/cli.md) | 모든 명령과 옵션 |
| [HTTP API](../../API.md) | 엔드포인트, 예시, 오류 코드 |
| [프롬프트](../../PROMPTING.md) | 설명과 가사 작성법 |
| [작동 방식](../../HOW_IT_WORKS.md) | 언어 모델, DiT, 디코더, 스트리밍 |
| [개발](../../DEVELOPMENT.md) | 폴더, 테스트, 내부 인터페이스 |
| [감사의 글](../../ACKNOWLEDGEMENTS.md) | 서드파티 연구와 코드 |

## 라이선스

소스 코드는 [Apache License 2.0](../../../LICENSE)으로 배포됩니다. 모델 가중치는 원래 라이선스를 따릅니다. 서드파티 구성 요소는 [감사의 글과 서드파티 코드](../../ACKNOWLEDGEMENTS.md)에 정리되어 있습니다.

**Elite Sound V1**은 [@nacho_web3_](https://x.com/nacho_web3_)가 개발하고 유지합니다. 생성 엔진은 오픈 소스 ACE Music V1 Flash(Apache 2.0)를 기반으로 합니다.
