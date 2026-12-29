# 웹 버전 Google Drive 연동 (테스트)

백엔드 없이 브라우저에서 Google Identity Services, Google Picker, Drive API v3를 사용합니다.
권한은 `https://www.googleapis.com/auth/drive.file`만 요청합니다.
로그인 계정은 Drive API의 `about.get`으로 확인하며, 액세스 토큰은 메모리에만 보관합니다.

## 설정

`promo/web/config.js`에 공개용 OAuth 웹 클라이언트 ID와 Picker API 키를 입력합니다.
또는 Vercel 프로젝트의 빌드 환경 변수를 설정하고 다시 배포합니다.

- `MD_STUDIO_GOOGLE_CLIENT_ID`: OAuth 2.0 웹 애플리케이션 클라이언트 ID
- `MD_STUDIO_GOOGLE_API_KEY`: Google Picker API 키 (웹사이트 및 API 제한 적용)
- `MD_STUDIO_GOOGLE_APP_ID`: 선택 사항. Google Cloud 프로젝트 번호. 비워 두면 클라이언트 ID에서 가져옵니다.

클라이언트 보안 비밀번호는 필요하지 않으며 저장소에 넣지 않습니다.
설정이 없으면 Drive 버튼은 비활성화되고 기존 로컬 편집 기능은 그대로 동작합니다.

## 사용

- 상단 **Drive**에서 로그인, 파일 열기, 새 파일 저장, 최근 파일 열기를 사용합니다.
- 먼저 본인의 Google 계정으로 로그인해야 파일을 열거나 저장할 수 있습니다. 최근 파일 목록은 Google 계정별로 분리되며, 로그아웃하면 Drive 기능이 다시 잠깁니다.
- Drive 문서는 수정 후 3초가 지나면 자동 저장됩니다. **Ctrl+S**는 즉시 Drive에 저장합니다.
- 로컬 문서에서 **Ctrl+S**와 **MD 저장** 버튼은 기존처럼 파일을 내려받습니다.
- 저장 전에 Drive의 파일이 다른 곳에서 변경되었으면 덮어쓰기 또는 다시 불러오기를 선택합니다.
- 로그아웃하면 현재 문서는 브라우저 초안에 남고, 최근 Drive 파일 목록은 삭제됩니다.
- 지원 파일: UTF-8 마크다운 및 텍스트 파일, 최대 5MB.

## 새 문서와 Google Drive UI 연동

- Drive 메뉴의 새 문서는 빈 문서를 엽니다. 처음 저장할 때 이름을 입력하면 Google Drive에 저장됩니다.
- Drive 메뉴의 현재 파일 옆 연필 버튼으로 파일 이름을 바꿀 수 있습니다.
- Drive UI integration의 Open URL과 New URL: https://md-studio-desktop.vercel.app/web/
- 기본 MIME 형식: text/markdown,text/x-markdown / 기본 확장자: md,markdown
- 보조 MIME 형식: text/plain / 보조 확장자: txt
