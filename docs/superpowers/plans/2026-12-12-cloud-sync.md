# 클라우드 동기화 Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 급여 데이터를 Firestore 문서 하나(`payroll/main`)에 저장하고 구글 로그인으로 보호해서, 어느 기기에서든 같은 데이터를 실시간으로 본다.

**Architecture:** `js/payroll.js`(순수 계산)는 그대로 둔다. 새 순수 모듈 `js/sync.js`에 처음 옮기기 판단과 변경 적용 로직을 두고 Node로 테스트한다. `js/cloud.js`가 Firebase SDK(CDN ES module)를 감싸고, `js/app.js`는 로그인 게이트와 비동기 저장으로 바뀐다. `js/storage.js`는 예전 로컬 데이터 읽기 용도로만 남긴다.

**Tech Stack:** 기존 + Firebase JS SDK 13.5.0 (`firebase-app.js`, `firebase-auth.js`, `firebase-firestore.js` from `https://www.gstatic.com/firebasejs/13.5.0/`).

**Spec:** `docs/superpowers/specs/2026-12-12-cloud-sync-design.md` (기존 설계 `2026-12-12-salary-calculator-design.md` 위에 적용)

## Global Constraints

- 빌드 도구·npm 의존성 없음. Firebase는 위 CDN URL만 사용.
- Firestore 경로는 `payroll/main` 하나. 필드 `{ state, updatedAt: serverTimestamp(), updatedBy: <email> }`.
- 모든 쓰기는 `runTransaction`: 최신 문서를 읽고 updater를 적용해서 쓴다. 전체 state를 화면 사본으로 덮어쓰지 않는다(백업 불러오기만 예외).
- 근무시간 입력 저장은 500ms debounce.
- `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` 사용.
- localStorage `salary-app-v1`의 예전 데이터는 지우지 않는다.
- 설정값이 비어 있으면(`apiKey`가 빈 문자열) 앱은 "Firebase 설정이 필요합니다" 화면을 보이고 다른 동작을 하지 않는다.
- UI 문구 한국어, 코드 주석·커밋 메시지 영어. 사용자 입력은 `textContent`로만 넣는다.

## Review Focus

- 휴대폰에서 근무시간을 입력하는 도중 컴퓨터에서 다른 직원을 수정하면, 입력 중인 칸의 값과 포커스가 유지되어야 한다.
- 로그인했지만 허용되지 않은 계정은 권한 오류(`permission-denied`)를 받는다. 이때 빈 데이터로 시작해서 무언가를 쓰려고 하면 안 되고, "허용되지 않은 계정입니다" 화면을 보여야 한다.
- 클라우드 문서가 아직 없고 로컬 데이터도 없으면, 첫 직원을 추가할 때 문서가 생성되어야 한다.
- 오프라인 상태에서 입력한 변경은 다시 연결되면 올라가야 하고, 그동안 "오프라인" 표시가 보여야 한다.
- 확정된 달의 스냅샷은 동기화 이후에도 바뀌지 않아야 한다(기존 동작 유지).

---

### Task 1: 동기화 순수 로직 (`js/sync.js`)

**Files:** Create `js/sync.js`, `tests/sync.test.mjs`

**Interfaces (Produces):**
- `isEmptyState(state) -> boolean` : 직원 0명, drafts·months 비어 있음
- `initialAction({ cloudState: State|null, localState: State|null }) -> 'use-cloud' | 'offer-migrate' | 'start-empty'`
  - cloudState가 있으면 `'use-cloud'`
  - cloudState가 null이고 localState가 비어 있지 않으면 `'offer-migrate'`
  - 그 밖에는 `'start-empty'`
- `applyUpdater(latest: State|null, updater: (State) => State) -> State` : latest가 null이면 `emptyState()`에 적용
- `debounce(fn, ms) -> { call(...args), flush(), cancel() }`

- [ ] **Step 1:** 테스트 작성: 위 세 경우의 `initialAction`, `applyUpdater(null, s => addEmployee(s, ...))`가 직원 1명, 다른 기기에서 직원이 추가된 latest에 `setHours` updater를 적용해도 그 직원이 남아 있음, `debounce`는 `ms` 안에 여러 번 호출하면 마지막 인자로 한 번만 실행되고 `flush()`는 즉시 실행(가짜 타이머는 `node:test`의 `mock.timers` 사용)
- [ ] **Step 2:** `node --test tests/*.test.mjs` FAIL 확인
- [ ] **Step 3:** 구현
- [ ] **Step 4:** PASS 확인, 커밋 `feat: add sync decision and updater logic`

### Task 2: Firebase 연동 (`js/firebase-config.js`, `js/cloud.js`)

**Files:** Create `js/firebase-config.js`, `js/cloud.js`

**Interfaces (Produces):**
- `firebase-config.js`: `export const firebaseConfig = { apiKey: '', authDomain: '', projectId: '', appId: '' }` (빈 값으로 커밋, 사용자가 값을 넣는다)
- `cloud.js`:
  - `isConfigured() -> boolean`
  - `startCloud({ onUser(user|null), onState(state|null, { fromCache: boolean }), onStatus('saved'|'saving'|'offline'|'denied'|'error') }) -> void` : 로그인 상태를 구독하고, 로그인되면 `payroll/main`을 `onSnapshot`(`includeMetadataChanges: true`)으로 구독. 문서가 없으면 `onState(null)`. `permission-denied`면 `onStatus('denied')`.
  - `signIn() -> Promise<void>` : `signInWithPopup`, 실패 코드가 `auth/popup-blocked` 또는 `auth/operation-not-supported-in-this-environment`면 `signInWithRedirect`
  - `signOut() -> Promise<void>`
  - `updateCloud(updater) -> Promise<boolean>` : `runTransaction` + `applyUpdater`, `updatedBy`에 현재 이메일
  - `replaceCloud(state) -> Promise<boolean>` : 백업 불러오기·처음 옮기기 전용 `setDoc`
- 오프라인 판단: `navigator.onLine`과 snapshot `metadata.hasPendingWrites`/`fromCache` 조합. 오프라인에서 `runTransaction`은 실패하므로, 오프라인일 때 `updateCloud`는 `setDoc(ref, { state: applyUpdater(lastSnapshotState, updater), ... })`로 대체하고 캐시에 쌓이게 한다(구현자 판단 허용, 리포트에 설명).

- [ ] **Step 1:** 구현 (SDK 의존이라 단위 테스트 없음; Task 3 브라우저 확인과 Task 4 실제 연결 확인으로 검증)
- [ ] **Step 2:** 커밋 `feat: add Firebase auth and Firestore sync layer`

### Task 3: 앱 연결 (`js/app.js`, `index.html`, `css/app.css`)

**Files:** Modify `js/app.js`, `index.html`, `css/app.css`, `README.md`

- 시작 흐름: `isConfigured()`가 false면 설정 필요 화면 → 아니면 `startCloud`. 로그인 전: 로그인 화면(서비스 이름, "구글 계정으로 로그인" 버튼). `denied`: 허용되지 않은 계정 안내 + 로그인한 이메일 + 로그아웃 버튼.
- 첫 `onState`에서 `initialAction`: `'offer-migrate'`면 `confirm('이 기기의 급여 데이터를 클라우드로 옮길까요?')` 후 `replaceCloud(localState)`. 거절하면 빈 상태로 시작(로컬은 보존).
- `commit(next)`를 `commit(updater)`로 바꾼다. 화면은 낙관적으로 먼저 `state = updater(state)`를 반영하고 `updateCloud(updater)` 실패 시 오류 메시지. 기존 호출부(`commit(setHours(state, ...))` 형태)를 모두 `commit(s => setHours(s, ...))`로 바꾼다.
- 근무시간 입력은 `debounce(…, 500)`; 페이지 이탈(`visibilitychange` hidden) 시 `flush()`.
- `onState`로 다시 그릴 때, 포커스된 `.hours-input`이 있으면 그 직원 id와 입력값·커서 위치를 기억했다가 다시 그린 뒤 복원한다.
- 사이드바(휴대폰은 상단)에 로그인 이메일, 로그아웃 버튼, 연결 상태 배지(저장됨/저장 중/오프라인).
- 백업 화면: 불러오기는 `replaceCloud`. localStorage에 예전 데이터가 있으면 "이 기기에 남은 예전 데이터 내보내기" 버튼.
- README: Firebase 설정 방법은 쓰지 않고(코디네이터가 사용자에게 안내), "로그인한 계정으로 어느 기기에서든 같은 데이터를 봅니다" 정도로 갱신.

- [ ] **Step 1:** 구현
- [ ] **Step 2:** 정적 서버로 띄워서 설정값이 빈 상태에서 "Firebase 설정이 필요합니다" 화면이 뜨고 콘솔 오류가 없는지 확인. 가능하면 임시로 가짜 설정값을 넣어 로그인 화면까지 그려지는지 확인한 뒤 되돌린다(가짜 값은 커밋 금지).
- [ ] **Step 3:** `node --test tests/*.test.mjs` 전부 PASS
- [ ] **Step 4:** 커밋 `feat: require Google sign-in and sync payroll via Firestore`

### Task 4: 실제 연결 확인 (코디네이터)

사용자가 Firebase 설정값과 보안 규칙을 넣은 뒤 코디네이터가 수행한다: `js/firebase-config.js`에 값 반영, push, 컴퓨터와 휴대폰 폭 두 창에서 로그인 → 직원 추가가 다른 창에 반영되는지, 허용 안 된 계정 차단을 확인.
