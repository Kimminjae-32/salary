# 가계부 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> 이 계획은 Codex가 Task 1~4를 구현하고, Claude(코디네이터)가 각 Task를 검토한 뒤 Task 5를 직접 진행한다.

**Goal:** 급여 계산기 사이트에 가정 생활비 가계부(`#ledger`)를 더한다. 지출은 PocketBase에 레코드 한 건씩 저장하고, 오프라인 입력은 localStorage 대기열에 남겼다가 올린다.

**Architecture:** 순수 로직은 `js/ledger.js`(Node 테스트). `js/ledger-cloud.js`는 PocketBase 클라이언트를 주입받는 저장소(`createLedgerStore`)와, `js/cloud.js`의 로그인 상태에 연결하는 `startLedger`로 나뉜다. 화면은 `js/ledger-view.js`, 연결은 `js/app.js`. 급여 쪽 데이터와 훅은 건드리지 않는다.

**Tech Stack:** 기존(순수 JS ES modules, Tabler 1.8.2 CDN, Pretendard, `node --test`) + PocketBase 서버 v0.40.6 마이그레이션, PocketBase JS SDK 0.29.0(`https://cdn.jsdelivr.net/npm/pocketbase@0.29.0/dist/pocketbase.es.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-12-household-ledger-design.md` (승인된 시안: https://claude.ai/artifact/NMLifwVB2LYYSVQoQ6sjNx)

## Global Constraints

- 빌드 도구·npm 의존성 없음. 테스트는 `node --test tests/*.test.mjs`.
- 금액은 정수 원, 1 이상 100,000,000 이하. 메모 최대 100자, 분류 이름 1~20자(앞뒤 공백 제거 후).
- 레코드 id는 15자 `[a-z0-9]`. 미분류 id는 `uncategorized00`이고 숨길 수 없다.
- 기본 분류 13개의 id·이름·아이콘·순서는 spec의 표 그대로(`sort` 0~12, 표 순서).
- localStorage 키: `ledger-last-category`, `salary-last-route`, 저장소 캐시·대기열은 `ledger-pocketbase:<serverUrl>:<userId>:cache` / `:pending`.
- `js/payroll.js`, 급여 백업 형식, `payroll` 컬렉션, `server/pb_hooks/payroll.pb.js`는 바꾸지 않는다.
- UI 문구 한국어, 코드 주석·커밋 메시지 영어. 사용자 입력은 `textContent`로만 넣는다.
- 휴대폰 기준 너비는 기존 CSS와 같은 `max-width: 767px`.

## Review Focus

- 오프라인에서 지출을 적고 새로고침하면 내역과 "서버에 올라가지 않은 지출 1건"이 그대로 보이고, 연결되면 0건이 된다. → Task 2 `pending survives a new store on the same storage`
- 같은 작업을 두 번 보내도(응답 유실 후 재시도) 서버에 지출이 하나만 생긴다. → Task 2 `upsert retried after lost response creates one record`
- 토큰 만료로 로그인 상태가 풀리면 대기열을 지우지 않고, 사용자가 로그아웃을 눌렀을 때만 지운다. → Task 2 `stop keeps pending, clear removes it`
- 서버가 검증 오류(400)로 거절한 작업은 대기열에서 빠지고 오류를 알리며, 뒤의 작업은 계속 전송된다. → Task 2 `400 drops only the rejected op`
- 1월의 지난달은 전년 12월이고, 3월 31일의 같은 기간 비교는 2월 말일까지다. → Task 1 `comparison crosses year and clamps to month end`

---

### Task 1: 가계부 순수 로직 (`js/ledger.js`)

**Files:**
- Create: `js/ledger.js`
- Test: `tests/ledger.test.mjs`

**Interfaces (Produces):**
- `UNCATEGORIZED = 'uncategorized00'`
- `DEFAULT_CATEGORIES: Array<{ id, name, icon, hidden: false, sort }>` (spec 표 순서)
- `newId(fill = bytes => crypto.getRandomValues(bytes)) -> string` (15자 `[a-z0-9]`)
- `parseAmount(text: string) -> number | null` (쉼표·공백 제거 후 숫자만, 범위 밖이면 null)
- `formatAmountInput(text: string) -> string` (숫자만 남겨 앞자리 0 제거, 최대 9자리, `'12,345'`; 비면 `''`)
- `validEntry(entry) -> boolean` (id, 실제 존재하는 날짜 `YYYY-MM-DD`, 금액 범위, `category` 비지 않은 문자열, `memo` 문자열 ≤100자)
- `validCategoryName(name) -> string | null` (trim 후 1~20자면 그 값)
- `makeCategory(categories, name, id = newId()) -> { id, name, icon: 'tag', hidden: false, sort: 최대 sort + 1 }`
- `categoryById(categories, id) -> category` (모르는 id면 미분류 기본 분류)
- `monthSummary({ entries, categories, month, today, filter = null }) -> { total, comparison: { basis: 'month' | 'same-period', previousTotal, diff, hasBasis }, categories: [{ id, name, icon, amount, percent, ratio }], days: [{ date, total, entries }] }`
  - `month`·`today`는 `'YYYY-MM'`·`'YYYY-MM-DD'`. `month`가 `today`의 달이면 `same-period`(전달 1일~min(오늘 일, 전달 말일)), 아니면 `month`(전달 전체).
  - 분류 합계는 금액 내림차순, `percent = Math.round(amount / total * 100)`, `ratio = amount / total`. `filter`와 무관.
  - `days`는 `filter`(분류 id)가 있으면 그 분류만. 날짜 내림차순, 같은 날 안에서는 `created` 내림차순이고 `created`가 없는 항목(아직 서버에 없는 것)이 맨 위.
- 대기열: 작업 `{ collection: 'ledger_entries' | 'ledger_categories', id, op: 'upsert' | 'delete', data? }`
  - `queueOp(pending: object, op) -> object` (키 `${collection}:${id}`, 같은 키는 덮어씀, 원본 불변)
  - `mergePending(items: Array<{id}>, pending, collection) -> Array` (upsert는 교체·추가, delete는 제거)
- 백업:
  - `serializeLedger({ categories, entries }, now = new Date().toISOString()) -> string` (`{ kind: 'ledger', version: 1, exportedAt, categories, entries }`, 엔트리는 `id,date,amount,category,memo`만)
  - `parseLedger(text) -> { categories, entries }` (실패 시 `Error('잘못된 가계부 백업 파일입니다')`; JSON 오류, kind/version 불일치, 잘못된 엔트리·분류, 중복 id 모두)
  - `importOps(current: { categories, entries }, incoming) -> op[]` (incoming 분류·엔트리 전부 upsert, current에만 있는 엔트리는 delete, 분류는 delete 하지 않음)

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/ledger.test.mjs`)
  - `newId`: 길이 15, `/^[a-z0-9]{15}$/`, 고정 `fill`이면 같은 결과
  - `parseAmount`: `'12,000'`→12000, `' 5000 '`→5000, `'0'`·`''`·`'-1'`·`'1.5'`·`'100000001'`→null, `'100,000,000'`→100000000
  - `formatAmountInput`: `'0012a345'`→`'12,345'`, `''`→`''`, `'1234567890'`→`'123,456,789'`
  - `validEntry`: 정상 엔트리 true, `'2026-02-30'` false, 금액 0 false, 메모 101자 false
  - `validCategoryName('  간식 ')`→`'간식'`, 빈 문자열·21자→null; `makeCategory`의 sort는 13(기본 분류 기준)
  - `categoryById(DEFAULT_CATEGORIES, 'nope').id === UNCATEGORIZED`
  - `monthSummary` (`today: '2026-12-12'`, 12월 엔트리 54300 장보기, 38000 교통, 23500 외식; 11월 1일 10000, 11월 12일 20000, 11월 13일 99999):
    - `total === 115800`, `comparison.basis === 'same-period'`, `previousTotal === 30000`, `diff === 85800`
    - `categories[0].id === 'catgroceries000'`, `percent === 47`
    - `filter: 'cattransport000'`이면 `days`의 엔트리가 38000 하나뿐이고 `total`은 그대로 115800
    - 같은 날짜에서 `created` 없는 엔트리가 첫 번째
  - `comparison crosses year and clamps to month end`: `month: '2027-01', today: '2027-01-05'`이면 전달은 2026-12(1~5일); `month: '2026-03', today: '2026-03-31'`이면 2월 28일 엔트리 포함; `month: '2026-11', today: '2026-12-12'`이면 `basis === 'month'`이고 10월 31일 포함
  - 전달 기록이 없으면 `hasBasis === false`
  - `queueOp`/`mergePending`: 같은 id upsert 두 번이면 마지막 data, delete 후 merge하면 사라짐, 새 id upsert는 추가
  - 백업 왕복: `parseLedger(serializeLedger(x))`가 같은 categories·entries; `'{'`, `kind: 'payroll'`, 중복 id는 오류
  - `importOps`: current에만 있는 엔트리 id에 delete, incoming 엔트리 전부 upsert, 분류 delete 없음

- [ ] **Step 2:** `node --test tests/*.test.mjs` → ledger 테스트 FAIL 확인
- [ ] **Step 3:** `js/ledger.js` 구현 (날짜 계산은 문자열과 `Date.UTC`로, 시간대에 흔들리지 않게)
- [ ] **Step 4:** `node --test tests/*.test.mjs` → 전체 PASS
- [ ] **Step 5:** 커밋 `feat: add household ledger logic`

### Task 2: 서버 컬렉션과 가계부 저장소 (`server/pb_migrations/2_ledger.js`, `js/ledger-cloud.js`, `js/cloud.js`)

**Files:**
- Create: `server/pb_migrations/2_ledger.js`, `js/ledger-cloud.js`
- Modify: `js/cloud.js` (로그인 상태 공유용 export 두 개 추가, 기존 동작 불변)
- Test: `tests/ledger-cloud.test.mjs`

**Interfaces:**
- Consumes: Task 1의 `DEFAULT_CATEGORIES`, `queueOp`, `mergePending`, `importOps`
- Produces:
  - `cloud.js`: `loadSdk() -> Promise<module>` (SDK import를 한 번만; `startCloud`도 이것을 쓰게 바꾼다), `onAuthChange(listener) -> unsubscribe` (세션이 생기면 `listener({ id, token, record })`, 풀리면 `listener(null)`, 등록 즉시 현재 상태로 한 번 호출)
  - `ledger-cloud.js`:
    - `createLedgerStore({ client, storage, cacheKey, onChange, retryMs = 3000 }) -> store`
      - `store.start()`: 캐시(`${cacheKey}:cache`)와 대기열(`${cacheKey}:pending`)을 읽어 `onChange`, 두 컬렉션 `getFullList()`로 전체 받기 → 캐시 저장 → `onChange`, `client.collection(name).subscribe('*', ...)`와 `client.realtime.subscribe('PB_CONNECT', ...)`(재연결 시 다시 받기), 대기열 전송
      - `store.snapshot() -> { categories, entries, pendingCount, online, loaded, error }` (categories·entries는 서버 데이터에 대기열을 합친 것; 서버·캐시 모두 분류가 비면 `DEFAULT_CATEGORIES`)
      - `store.saveEntry(entry)`, `store.deleteEntry(id)`, `store.saveCategory(category)`: 대기열에 기록(localStorage 즉시 저장) → `onChange` → 전송 시작. 반환값 없음(동기)
      - `store.replaceAll({ categories, entries }) -> Promise<boolean>`: 오프라인이면 false. `importOps`를 대기열에 넣고 전송이 끝날 때까지 기다린 뒤 성공 여부 반환
      - `store.stop()`: 구독 해제, 타이머 정리. 캐시·대기열은 남김
      - `store.clear()`: `stop()` + 캐시·대기열 키 삭제
    - 전송 규칙: 작업을 하나씩 순서대로. upsert는 `update(id, data)`, 404면 `create({ id, ...data })`. delete는 `delete(id)`, 404면 성공. 성공하면 서버 데이터에 반영하고 대기열에서 제거. 상태 없음·5xx면 멈추고 `online: false`, `retryMs` 뒤나 `window` `online` 이벤트에 재시도. 400이면 그 작업만 버리고 `error`에 문구('서버가 거절한 지출이 있습니다') 설정 후 계속. 401·403이면 멈추고 대기열 유지
    - 실시간 이벤트 `{ action, record }`: create/update는 서버 데이터에 반영, delete는 제거. 대기열에 같은 id가 있으면 화면은 대기열 쪽을 보인다(`mergePending` 순서로 자연히 보장)
    - `startLedger({ onChange }) -> void`: `onAuthChange`를 구독. 세션이 생기면 `loadSdk()`의 `PocketBase`·`BaseAuthStore`로 `cloud.js`와 같은 방식의 별도 클라이언트(`autoCancellation(false)`)를 만들고 `cacheKey = ledger-pocketbase:${serverUrl}:${id}`로 저장소를 만들어 `start()`. 세션이 풀리면 `stop()`만
    - `currentLedger() -> store | null`
    - `clearLedger()`: 현재 저장소 `clear()` (로그아웃 버튼 전용)
- 마이그레이션: spec "데이터와 저장"의 두 컬렉션, 필드 제약(`amount` onlyInt min 1 max 100000000, `date` pattern `^\d{4}-\d{2}-\d{2}$`, `memo` max 100, `name` required max 20), 권한 규칙, 기본 분류 13개를 고정 id로 저장. 기본 분류 목록은 마이그레이션에 복사해 둔다(서버는 `js/ledger.js`를 import할 수 없음). 되돌리기 함수는 두 컬렉션 삭제.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/ledger-cloud.test.mjs`): 메모리 `storage`(getItem/setItem/removeItem)와 가짜 `client`(컬렉션별 Map, `getFullList`·`update`·`create`·`delete`·`subscribe`, `realtime.subscribe`, 호출마다 실패를 끼울 수 있는 스위치; 오류 객체는 `{ status }`)를 테스트 파일 안에 만든다. `retryMs`는 작게, 대기는 `node:test` `mock.timers` 또는 짧은 await.
  - `start shows cache before server`: 캐시에 엔트리 1건 → `start()` 직후 첫 `onChange`에서 보임, 서버 응답 뒤 서버 데이터로 바뀜
  - `pending survives a new store on the same storage`: 서버가 상태 없는 오류를 던지는 동안 `saveEntry` → `pendingCount === 1`; 같은 storage로 새 저장소를 만들어 `start()` → 그 엔트리가 보이고 `pendingCount === 1`; 서버를 살리고 재시도 후 `pendingCount === 0`, 서버 Map에 1건
  - `upsert retried after lost response creates one record`: 첫 `create`는 서버에 저장한 뒤 상태 없는 오류를 던짐 → 재시도에서 `update` 성공 → 서버에 1건, 대기열 0
  - `delete of missing record succeeds`: 서버에 없는 id 삭제 → 404 → 대기열 0
  - `400 drops only the rejected op`: 작업 두 개 중 첫 번째만 400 → 두 번째는 서버에 반영, `error` 설정, 대기열 0
  - `401 keeps pending`: 401 → 대기열 유지
  - `stop keeps pending, clear removes it`: `stop()` 후 storage에 `:pending` 남음, `clear()` 후 `:cache`·`:pending` 모두 없음
  - `realtime update does not override pending edit`: 대기 중인 수정이 있는 id에 다른 금액의 update 이벤트 → snapshot은 대기열 금액
  - `empty categories fall back to defaults`: 서버·캐시 분류가 비면 `snapshot().categories.length === 13`
  - `replaceAll deletes entries missing from file`: 서버 3건, 파일 1건 → 성공 후 서버 1건; 오프라인이면 false
- [ ] **Step 2:** 테스트 FAIL 확인
- [ ] **Step 3:** `js/cloud.js`에 `loadSdk`·`onAuthChange` 추가 (세션 생성·해제 지점에서 리스너 호출. 기존 테스트와 급여 동작 불변)
- [ ] **Step 4:** `js/ledger-cloud.js` 구현 (`createLedgerStore`는 `window`가 없으면 `online` 이벤트 등록을 건너뛰어 Node에서 돈다)
- [ ] **Step 5:** `server/pb_migrations/2_ledger.js` 작성. `node --check server/pb_migrations/2_ledger.js`로 문법 확인. `server/README.md`의 배포 설명에 "마이그레이션은 서버 재시작 때 자동 적용" 한 줄과 새 컬렉션 이름 추가
- [ ] **Step 6:** `node --test tests/*.test.mjs` → 전체 PASS
- [ ] **Step 7:** 커밋 `feat: add ledger collections and offline-first ledger store`

### Task 3: 가계부 화면 (`js/ledger-view.js`, `js/app.js`, `index.html`, `css/app.css`)

**Files:**
- Create: `js/ledger-view.js`
- Modify: `js/app.js`, `index.html`, `css/app.css`

**Interfaces:**
- Consumes: Task 1 전체, Task 2의 `startLedger`, `currentLedger`
- Produces: `createLedgerView({ getStore, notify }) -> { render(container, { openNew = false }), closeDialog() }`
  - 입력 `<dialog>`와 분류 관리 `<dialog>`는 처음 한 번 `document.body`에 붙여 두고 재사용한다. 그래서 저장소 `onChange`로 `view`를 다시 그려도 입력 중인 창과 값이 유지된다.
  - 달·분류 필터 상태는 이 모듈이 가진다. 처음 달은 오늘의 달, 이번 달보다 뒤로는 못 간다.
  - `notify(text, isError)`는 app의 `message`.

- [ ] **Step 1: `index.html`·`app.js` 메뉴와 경로**: nav에 `<a href="#ledger">가계부</a>`(월별 기록 다음), `routes`에 `#ledger`, `#ledger/new`(nav 강조는 `#ledger`). 휴대폰 nav는 `repeat(5, minmax(0, 1fr))`.
- [ ] **Step 2: 시작과 다시 그리기**: 앱 시작 시 `startLedger({ onChange })`; `onChange`는 현재 경로가 `#ledger`로 시작할 때만 `render()`. 로그인되어 있고 경로가 `#ledger`로 시작하면 급여 `ready`와 상관없이 사이드바와 가계부를 보인다(급여 데이터 대기 화면 대신). 이 상태에서 다른 메뉴로 가면 기존 대기 화면.
- [ ] **Step 3: `ledger-view.js` 조회 화면**: spec "화면"과 시안대로 월 이동, 총지출 카드와 비교 문구, 분류별 `.progress` 막대(누르면 필터, "전체 보기"), 날짜별 내역(`'12월 12일 토'` 형식, 소계), 빈 달 문구, 대기열 N건 표시, "분류 관리" 링크, "+ 지출 기록"(휴대폰은 하단 고정, 컴퓨터는 제목 줄). 분류 아이콘은 Tabler Icons(MIT)에서 13개 + `tag` SVG path만 인라인 상수로 넣는다. 컴퓨터(768px 이상)는 왼쪽(요약·분류) / 오른쪽(내역) 두 칸.
- [ ] **Step 4: 입력 창**: 새 지출은 금액 포커스, `formatAmountInput`으로 입력 중 쉼표, 날짜 기본 오늘(`<input type="date">`, 미래 날짜 허용 안 함), 분류 기본 `ledger-last-category`(숨김·없는 id면 미분류), 3열 분류 버튼(숨긴 분류 제외), 메모, 금액이 null이면 저장 버튼 비활성. 저장은 `newId()`로 엔트리를 만들어 `store.saveEntry`, `ledger-last-category` 갱신, 창 닫기. 기존 행을 누르면 같은 창이 값이 채워진 채 열리고 삭제 버튼(확인 창 → `deleteEntry`)이 보인다. 휴대폰에서는 화면 아래에 붙는 모양(`dialog` CSS), 컴퓨터는 가운데.
- [ ] **Step 5: 분류 관리 창**: 목록(이름 입력칸, 숨기기 체크), 추가 입력칸. `validCategoryName` 실패 시 입력칸에 오류 표시. 미분류는 숨기기 체크를 끈다. 변경은 `store.saveCategory`.
- [ ] **Step 6: 확인**: `node --test tests/*.test.mjs` PASS. 브라우저에서 `index.html`을 열 수 없으면(서버 CORS) 코드 검토로 대신하고, 그 사실을 보고에 적는다.
- [ ] **Step 7:** 커밋 `feat: add household ledger screen`

### Task 4: 바로 열기, 백업, 로그아웃 (`js/app.js`)

**Files:**
- Modify: `js/app.js`

**Interfaces:**
- Consumes: Task 1 `serializeLedger`, `parseLedger`; Task 2 `currentLedger`, `clearLedger`; Task 3 `createLedgerView`

- [ ] **Step 1: 마지막 메뉴 기억**: `hashchange` 때 `routes`에 있는 경로면 `salary-last-route`에 저장(`#ledger/new`는 `#ledger`로 저장). 시작할 때 `location.hash`가 비어 있으면 저장된 경로로 `location.replace`.
- [ ] **Step 2: `#ledger/new`**: 이 경로로 들어오면 가계부를 그리고 입력 창을 연다. 창을 닫거나 저장하면 `history.replaceState`로 `#ledger`가 된다(뒤로 가기로 창이 다시 열리지 않게).
- [ ] **Step 3: 백업 화면**: 기존 급여 백업 아래에 "가계부" 소제목, "가계부 내보내기"(`serializeLedger(store.snapshot())`, 파일명 `ledger-YYYY-MM-DD.json`; 대기열이 있으면 "올라가지 않은 지출도 포함됩니다" 안내), "가계부 불러오기"(파일 → `parseLedger` → `window.confirm('서버의 가계부를 이 파일 내용으로 바꿀까요? 파일에 없는 지출은 삭제됩니다.')` → `replaceAll`; 오프라인이면 '인터넷에 연결된 상태에서 불러오세요.'). 급여 백업 동작은 그대로.
- [ ] **Step 4: 로그아웃**: `logoutAccount`에서 가계부 대기열이 있으면 `window.confirm('서버에 올라가지 않은 지출 N건이 사라집니다. 로그아웃할까요?')`, 확인하면 `clearLedger()` 후 기존 로그아웃. 취소하면 아무것도 안 함.
- [ ] **Step 5:** `node --test tests/*.test.mjs` PASS
- [ ] **Step 6:** 커밋 `feat: add ledger shortcuts, backup and logout handling`

### Task 5: 서버 반영과 실제 확인 (코디네이터)

- [ ] **Step 1:** 전체 브랜치 검토(Claude). Review Focus 다섯 항목이 테스트로 고정됐는지 확인
- [ ] **Step 2:** 사용자 확인 후 `bash server/deploy.sh <서버 주소>`로 마이그레이션 반영, `/api/health` 응답 확인. 관리자 화면에서 `ledger_entries`, `ledger_categories`(기본 분류 13개)가 생겼는지 확인
- [ ] **Step 3:** 사용자 확인 후 `main` push(GitHub Pages 반영)
- [ ] **Step 4:** 실제 사이트에서 확인: 컴퓨터에서 지출 기록 → 휴대폰에 보임, 휴대폰 비행기 모드로 기록 → 새로고침 후 남아 있음 → 연결 후 컴퓨터에 보임, `#ledger/new` 바로 열림, 가계부 백업 내보내기/불러오기, 급여 화면과 급여 백업이 이전과 같음
