# MD Studio Desktop

Windows에서 설치 없이 실행하는 로컬 Markdown 편집기입니다. 브라우저에서 문서를 작성하고 인쇄하려면 [웹에서 바로 쓰기](https://md-studio-desktop.vercel.app/web/)를 이용하세요.

- 다운로드·사용자 가이드 사이트: https://md-studio-desktop.vercel.app
- 사용자 가이드: https://md-studio-desktop.vercel.app/guide/

## 다운로드

- [Windows x64 최신 버전 다운로드](https://md-studio-desktop.vercel.app/#download)
- [버전별 변경 사항과 이전 버전](https://md-studio-desktop.vercel.app/versions/)
- [GitHub 최신 릴리스](https://github.com/jungdae/md-studio-desktop/releases/latest)

현재 Windows용 빌드에는 코드 서명이 없습니다. 실행 전에 [파일 확인 방법](https://md-studio-desktop.vercel.app/guide/#verify)을 따라 받은 파일의 SHA-256과 해당 버전의 검증값을 대조하세요.

2.0.5부터 **도움말 → 업데이트 확인**에서 배포 버전을 조회할 수 있습니다. **설정 → 환경 설정 → 일반 → 시작 시 업데이트 확인**을 켜면 새 버전이 있을 때만 상단에 표시합니다. 기본값은 꺼짐이며 실행 파일은 직접 내려받습니다.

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

## 버전과 배포 기록 관리

1. `desktop/package.json`과 잠금 파일의 버전은 `npm version patch --no-git-tag-version`으로 함께 올립니다. 창 제목과 앱 정보, 출력 폴더, 포터블 파일명에는 이 버전이 쓰입니다.
2. 데스크톱 테스트와 빌드를 완료하고 최종 실행 파일의 크기 및 SHA-256을 확인합니다. `promo/release.json`에서 직전 버전의 정보와 변경 사항을 `history` 맨 앞에 옮기고 새 배포 정보를 입력합니다. 날짜는 한국 시간 기준입니다.
3. `node promo/build.mjs`는 같은 배포 정보로 홈과 가이드, 버전 관리 페이지의 다운로드 및 검증 링크를 생성합니다. `promo`에서 `npm install --no-save --package-lock=false playwright-core`로 브라우저 검사 도구를 준비한 뒤 `node tests/web.cjs`를 실행합니다. Chrome 또는 Edge를 사용합니다.
4. GitHub Releases에 해당 버전 태그로 포터블 파일과 SHA-256 검증 파일을 게시한 후 사이트를 배포합니다. 공개 링크의 파일 크기와 검증값을 다시 대조합니다.
