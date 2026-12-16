# MD Studio Desktop

Windows에서 설치 없이 실행하는 로컬 Markdown 편집기입니다. 웹 버전([ITDA · MD Studio](https://md-beryl-eight.vercel.app/))과는 별개의 프로그램입니다.

- 다운로드·사용자 가이드 사이트: https://md-studio-desktop.vercel.app
- 사용자 가이드: https://md-studio-desktop.vercel.app/guide/

## 다운로드

| 항목 | 내용 |
| --- | --- |
| 버전 | 2.0.1 |
| 파일 | [MD-Studio-2.0.1-Portable.exe](https://github.com/jungdae/md-studio-desktop/releases/download/v2.0.1/MD-Studio-2.0.1-Portable.exe) |
| 지원 환경 | Windows 64비트(x64), 설치 없이 실행(포터블) |
| 크기 | 105,168,655 바이트 (약 100.3 MiB) |
| SHA-256 | `ae99f5d1b180da088ba83d4cee6bc0cee18b0a07a79a4824aaef60f1b1d5d9f5` |

이 빌드는 코드 서명 인증서가 없어 Windows SmartScreen에서 "Windows의 PC 보호" 경고가 나올 수 있습니다. 실행 전에 받은 파일의 SHA-256 값이 위 값과 같은지 확인하세요.

```powershell
Get-FileHash .\MD-Studio-2.0.1-Portable.exe -Algorithm SHA256
```

## 사용 방법

1. 실행 파일을 PC의 로컬 폴더에 저장하고 두 번 클릭해 엽니다. 창 제목 끝에서 버전을 확인할 수 있습니다.
2. **파일 → 양식으로 새 문서**에서 회의록 같은 양식을 고르거나, **파일 → 열기**(Ctrl+O)로 기존 문서를 엽니다. Markdown 파일을 끌어 놓아도 됩니다.
3. 창 오른쪽 아래에서 **직접 편집** 또는 **분할** 화면을 고릅니다.
4. **Ctrl+S**로 저장합니다. 다른 편집기와 함께 쓸 때는 Markdown(`.md`), 표 너비·글자 모양·그림 크기·문서 설정까지 보관하려면 전용 형식(`.mdstudio`)을 고릅니다.
5. **Ctrl+P**로 인쇄 미리보기를 열고 인쇄하거나 PDF로 저장합니다.

자세한 설명은 [사용자 가이드](https://md-studio-desktop.vercel.app/guide/)와 [desktop/README.md](desktop/README.md)에 있습니다.

## 주요 기능

- 직접 편집과 분할 화면(왼쪽 원문, 오른쪽 결과), 제목 단계에 맞춘 왼쪽 목차
- 양식으로 새 문서, 사용자 양식 등록과 기본 양식 지정
- 표 삽입, 표 오른쪽 클릭으로 행·열·셀 색상·디자인 변경, Excel 표 붙여넣기
- 그림 삽입(PNG, JPEG, GIF, WebP), 붙여넣기·끌어 놓기로 삽입
- 찾기·바꾸기(Ctrl+F, Ctrl+H, 대소문자·정규식), 문서 비교
- 자동 임시 저장과 **도구 → 임시 문서 복구**, 저장 시 이전 버전 보관(기본 10개)
- A4·A3·B5 인쇄와 PDF 출력, 쪽 나누기(Ctrl+Enter)
- Mermaid 구성도, 수식, 코드 강조 표시(분할 미리보기와 인쇄 화면)
- DOCX·HWPX 내보내기
- 다크 모드, 집중 모드(F10), 전체 화면(F11), 단축키 설정
- 선택 기능: **도구 → AI 작성 도우미** (같은 PC에 Ollama와 로컬 모델이 있을 때만 동작)

## 저장소 구성

- `desktop/`: Electron 데스크톱 앱 소스
- `promo/`: 다운로드·가이드 정적 사이트 (`node promo/build.mjs`로 `promo/dist` 생성)

실행 파일(`.exe`)은 저장소에 넣지 않고 [GitHub Releases](https://github.com/jungdae/md-studio-desktop/releases)에 올립니다.

## 개발

Node.js 24와 npm을 사용합니다. `desktop/`에서 `npm ci` 후 `npm start`로 실행하고, `npm run portable`로 Windows x64 포터블 실행 파일을 만듭니다.
