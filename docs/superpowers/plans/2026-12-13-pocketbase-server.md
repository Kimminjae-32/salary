# PocketBase 이전 Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Firebase 연동을 PocketBase(카페24 서버)로 바꾸고, 서버 설정 파일과 자동 배포를 저장소에 추가한다.

**Architecture:** `js/payroll.js`, `js/sync.js`(createWriteQueue 포함)는 유지. `js/cloud.js`를 PocketBase 구현으로 교체하되 `app.js`가 쓰는 export 이름·의미는 유지한다(`isConfigured`, `startCloud`, `signIn`, `signOut`, `updateCloud`, `replaceCloud`). 로그인은 이메일/비밀번호 폼으로 바뀐다. 서버 쪽은 `server/` 폴더(훅, 마이그레이션, nginx 예시, 배포 스크립트)로 둔다.

**Tech Stack:** PocketBase v0.40.6(서버), PocketBase JS SDK 0.29.0 `https://cdn.jsdelivr.net/npm/pocketbase@0.29.0/dist/pocketbase.es.mjs`, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-13-pocketbase-server-design.md`

## Global Constraints

- 레코드 id `main0000000000a`, 컬렉션 `payroll`, 필드 `state`(json), `version`(number), `updated_by`(text).
- 서버 주소는 페이지와 같은 출처: `new PocketBase(location.origin)`. 로컬 개발용으로 `js/server-config.js`의 `export const serverUrl = ''`(빈 값이면 `location.origin`).
- 쓰기는 비교 후 교체만 사용. 409 재시도 최대 5회. 강제 교체는 `replaceCloud`(백업 불러오기)만.
- Firebase 코드와 `js/firebase-config.js`는 삭제한다.
- 서버에서 다른 서비스(codexia-server, nadja-bot, MariaDB, `/etc/nginx/sites-enabled/codexia`, `default`)를 건드리는 스크립트를 쓰지 않는다.
- UI 한국어, 코드 주석·커밋 영어, 사용자 입력은 `textContent`.

## Review Focus

- 두 탭에서 동시에 다른 직원의 근무시간을 바꿔도 두 변경이 모두 남아야 한다(409 후 재적용).
- 로그인 토큰이 만료되거나 로그아웃된 상태에서 저장하면 조용히 실패하지 말고 로그인 화면으로 돌아가야 한다.
- 오프라인에서 시작하면 캐시된 데이터가 보이고, 입력은 대기열에 쌓였다가 재연결 시 반영되어야 한다.
- SSE 연결이 끊겼다 다시 붙으면 최신 레코드를 한 번 다시 읽어야 한다(끊긴 동안의 변경 누락 방지).
- 다른 사용자 계정으로 로그인하면 이전 사용자의 캐시가 보이면 안 된다.

---

### Task 1: 서버 훅과 마이그레이션 (`server/`)

**Files:** Create `server/pb_migrations/1_init_payroll.js`, `server/pb_hooks/payroll.pb.js`, `server/README.md`

- 마이그레이션: `payroll` 컬렉션(규칙은 설계서대로) 생성, 레코드 `main0000000000a`를 `{ state: emptyState 형태, version: 0, updated_by: '' }`로 생성, `users` createRule을 null로, 자동 백업 설정(`backups.cron = "0 4 * * *"`, `cronMaxKeep = 7`).
- 훅: `onRecordUpdateRequest` (collection `payroll`)에서 요청 body의 `version`이 `original.version + 1`이 아니면 `throw new BadRequestError`가 아니라 409 응답(`e.json(409, {...})` 또는 `ApiError(409, ...)`; v0.40 JSVM API를 공식 문서로 확인), `force: true` 필드가 오면 검사 생략하고 version을 `original + 1`로 설정. `updated_by`는 서버에서 `e.auth.email()`로 채운다.
- README: 서버 설치 순서(바이너리 다운로드, PM2, nginx 블록 예시 `server/nginx-salary.conf.example`, certbot, 관리자·사용자 계정 생성 `./pocketbase superuser create`, `users` 레코드 생성)를 한국어로.
- [ ] **검증:** PocketBase v0.40.6 Windows 바이너리를 scratch 폴더(저장소 밖)에 받아 `--dir`, `--hooksDir`, `--migrationsDir`로 `server/` 를 지정해 로컬 실행. curl로: 비로그인 조회 401/403, 사용자 생성 거부, 로그인 후 version 0→1 성공, 같은 version 재전송 409, force 교체 성공을 확인하고 출력 기록.
- [ ] 커밋 `feat: add PocketBase schema, CAS hook and server docs`

### Task 2: 클라이언트 연동 교체 (`js/cloud.js`, `js/app.js`, `index.html`)

**Interfaces:** `cloud.js` export 이름·인자는 현재와 동일하게 유지. 차이:
- `signIn(email, password) -> Promise<void>` (실패 시 한국어 메시지를 담은 Error)
- `startCloud`의 `onUser(user)`에서 user는 `{ email }`.
- `onStatus`에 `'signed-out'` 추가(토큰 만료·401).
- 순수 로직으로 뺄 수 있는 것(409 재시도 루프 `casUpdate({ read, write, updater, maxRetries })`)은 `js/sync.js`에 두고 테스트: 409 두 번 후 성공 시 최신 state에 updater가 재적용됨, 5회 초과 시 실패, 409가 아닌 오류는 즉시 전파.
- `app.js`: 구글 로그인 버튼을 이메일·비밀번호 폼으로. 설정 필요 화면 제거(같은 출처라 항상 설정됨).
- [ ] `node --test tests/*.test.mjs` PASS
- [ ] Task 1의 로컬 PocketBase에 사이트를 `--publicDir`로 띄우고 브라우저 두 창에서 로그인 → 한쪽 직원 추가가 다른 쪽에 실시간 반영, 동시 수정 보존, 네트워크 끊기(서버 중지) 후 입력 → 재시작 시 반영을 확인.
- [ ] 커밋 `feat: switch sync layer from Firebase to PocketBase`

### Task 3: 자동 배포 (`.github/workflows/deploy.yml`, `server/deploy.sh`)

- codexia-server의 `.github/workflows/deploy.yml` 구조를 참고(파일: `D:/대학/웹서버/codexia-server/.github/workflows/deploy.yml`, 읽기만). 시크릿 `SALARY_HOST`, `SALARY_USER`, `SALARY_SSH_KEY`, `SALARY_SSH_PORT`(선택). 시크릿이 없으면 경고 후 건너뜀.
- 서버로 보내는 것: `index.html`, `css/`, `js/` → `~/salary-server/pb_public/`, `server/pb_hooks/` → `~/salary-server/pb_hooks/`, `server/pb_migrations/` → `~/salary-server/pb_migrations/`. 전송은 임시 폴더에 받은 뒤 교체(rsync 또는 tar). `pb_data`는 절대 건드리지 않음. 이후 `pm2 restart salary-server` 후 `curl -fsS http://127.0.0.1:8090/api/health` 확인.
- `*.md`만 바뀐 커밋은 배포하지 않음.
- [ ] 커밋 `ci: deploy site and PocketBase hooks to Cafe24`

### Task 4: 서버 설치와 전환 (코디네이터)

DuckDNS 도메인 준비 후: 바이너리 설치, PM2 등록, nginx 블록 추가 후 `nginx -t`, certbot, 계정 생성, 배포 키·시크릿 등록, 첫 배포, 실제 확인, GitHub Pages 끄기.
