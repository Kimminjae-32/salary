# 아르바이트 급여 계산기 Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 시급 × 근무시간으로 아르바이트 월 급여를 계산하고, 직원 명부·월별 확정 기록·계좌 정보를 브라우저에 저장하는 정적 웹페이지를 GitHub Pages용으로 만든다.

**Architecture:** 빌드 없는 정적 사이트. 순수 계산·데이터 로직은 `js/payroll.js`(ES module, DOM 없음)에 두고 Node 내장 테스트로 검증한다. 화면은 `index.html` + `js/app.js`가 Tabler CSS(CDN)로 그린다. 저장은 localStorage 키 하나(`salary-app-v1`)에 JSON.

**Tech Stack:** HTML, 순수 JavaScript(ES modules), Tabler 1.8.2 CSS(CDN), Pretendard(CDN), Node 24 `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-12-salary-calculator-design.md`

## Global Constraints

- 급여 = 시급 × 근무시간. 주휴수당, 공제, 가산수당 없음.
- 금액은 원 단위 정수. `Math.round(hourlyWage * hours)`. 근무시간은 0.5 단위까지 허용.
- 빌드 도구, npm 의존성 없음. 외부 리소스는 아래 두 CDN만:
  - `https://cdn.jsdelivr.net/npm/@tabler/core@1.8.2/dist/css/tabler.min.css`
  - `https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable.min.css`
- 공개 저장소다. 실제 직원 데이터·백업 JSON을 커밋하지 않는다. `.gitignore`에 `*.json`(단 `package.json`은 없으니 예외 불필요), `backup*`, `.superpowers/` 추가.
- UI 문구는 한국어. `<html lang="ko">`. 금액은 `1,234,560원` 형식, 숫자 열은 `font-variant-numeric: tabular-nums` + 오른쪽 정렬.
- 디자인 기준: `.superpowers/brainstorm/800-1797082192/content/layout.html` 시안. 단, 주휴수당·공제 열과 카드는 뺀다.

## Review Focus

- 직원을 퇴사 처리해도 이미 확정된 지난달 기록에는 그 직원이 그대로 남아야 한다.
- 확정 후 시급·계좌를 수정해도 확정된 달 스냅샷 금액·계좌는 바뀌지 않아야 한다.
- 근무시간 칸이 비었거나 음수·문자일 때 NaN이 화면에 나오면 안 된다(0으로 취급, 음수는 거부).
- 손상된 JSON이나 다른 형식의 파일을 불러오면 기존 데이터를 덮어쓰지 않고 오류 메시지를 보여야 한다.
- 아직 확정하지 않은 달에 새로 추가한 직원은 그 달 작성 중 표에 바로 들어와야 한다.

---

**순서:** Task 4(저장소 정리)를 가장 먼저 수행해서 이후 커밋이 가능하게 한다.

### Task 1: 계산·데이터 로직 (`js/payroll.js`)

**Files:**
- Create: `js/payroll.js`
- Test: `tests/payroll.test.mjs`

**Interfaces (Produces):**
- `emptyState() -> State` : `{ version: 1, employees: [], drafts: {}, months: {} }`
- `calcPay(hourlyWage: number, hours: number) -> number`
- `parseHours(input: string|number) -> number|null` : 빈 값 → 0, 음수·숫자 아님·0.5 단위 아님 → null
- `addEmployee(state, {name, hourlyWage, bank, account, holder, memo}) -> State` (id는 `crypto.randomUUID()`, `active: true`)
- `updateEmployee(state, id, patch) -> State`
- `setActive(state, id, active: boolean) -> State`
- `setHours(state, month: 'YYYY-MM', employeeId, hours: number) -> State`
- `draftRows(state, month) -> Row[]` : 확정 안 된 달이면 재직자 전원 + 그 달 시간(없으면 0). Row = `{employeeId, name, hourlyWage, hours, pay, bank, account, holder}`
- `monthTotals(rows) -> {count, totalPay}`
- `confirmMonth(state, month, now: string) -> State` : `months[month] = { confirmedAt: now, rows: draftRows(...) 깊은 복사 }`, `drafts[month]` 삭제
- `unconfirmMonth(state, month) -> State` : 스냅샷 rows의 hours를 `drafts[month]`로 되돌리고 `months[month]` 삭제
- `isConfirmed(state, month) -> boolean`
- `serialize(state) -> string`, `deserialize(text) -> State` (형식 오류면 `Error('잘못된 백업 파일입니다')` throw)
- `transferText(rows) -> string` : 줄마다 `예금주\t은행\t계좌번호\t금액` (금액은 쉼표 없는 정수)
- `formatWon(n) -> string` : `1,234,560원`

모든 함수는 state를 변경하지 않고 새 객체를 반환한다.

- [ ] **Step 1: 실패하는 테스트 작성** (`node:test`, `node:assert/strict`). 최소한 아래 단언 포함:
  - `calcPay(10320, 86) === 887520`, `calcPay(10320, 0.5) === 5160`, `calcPay(11000, 60) === 660000`
  - `parseHours('') === 0`, `parseHours('12.5') === 12.5`, `parseHours('-1') === null`, `parseHours('abc') === null`, `parseHours('1.3') === null`
  - 직원 2명 추가 → `draftRows(s,'2026-12').length === 2`
  - 한 명 `setActive(false)` 후 `draftRows` 길이 1
  - `confirmMonth` 후 `updateEmployee`로 시급 변경 → `s.months['2026-12'].rows[0].hourlyWage` 그대로
  - 확정 후 퇴사 처리 → 확정 기록 rows 길이 그대로
  - `unconfirmMonth` → `isConfirmed === false`, 근무시간 유지
  - `deserialize('{oops')` throw, `deserialize(serialize(s))` deepEqual s
  - `transferText` 형식, `formatWon(1234560) === '1,234,560원'`
- [ ] **Step 2:** `node --test tests/` 실행 → FAIL 확인
- [ ] **Step 3:** `js/payroll.js` 구현
- [ ] **Step 4:** `node --test tests/` → 전부 PASS
- [ ] **Step 5:** 커밋 `feat: add payroll calculation and state logic`

### Task 2: 저장소 (`js/storage.js`)

**Files:** Create `js/storage.js`

**Interfaces:**
- Consumes: `emptyState`, `serialize`, `deserialize`
- Produces: `loadState() -> State` (없거나 깨졌으면 `emptyState()`), `saveState(state) -> void`, 키 `'salary-app-v1'`

- [ ] 구현 후 커밋 `feat: add localStorage persistence` (DOM 의존이라 단위 테스트 없음, Task 3 브라우저 확인으로 검증)

### Task 3: 화면 (`index.html`, `css/app.css`, `js/app.js`)

**Files:** Create `index.html`, `css/app.css`, `js/app.js`

**Interfaces:** Consumes Task 1·2 전부.

화면(해시 라우팅 `#pay`, `#staff`, `#history`, `#backup`, 기본 `#pay`):
- **이번 달 급여:** 월 선택(`<input type="month">`, 기본 이번 달), 카드 2개(근무 인원, 총 지급액), 표(이름, 시급, 근무시간 입력, 지급액, 은행·계좌). 시간 입력 시 즉시 재계산·저장. 잘못된 값은 칸을 빨간 테두리(`is-invalid`)로 표시하고 저장 안 함. 버튼: 이체 목록 복사(`navigator.clipboard.writeText(transferText(rows))`), 명세서 인쇄(`window.print()`), 이번 달 급여 확정(`confirm()` 확인 후). 확정된 달이면 입력 칸 비활성화 + "확정됨 (일시)" 배지 + "확정 취소" 버튼.
- **직원 관리:** 재직자/퇴사자 목록, 추가·수정 폼(모달 또는 인라인; 이름·시급 필수, 시급은 양의 정수), 퇴사 처리/복직 버튼.
- **월별 기록:** 확정된 달 최신순 목록(월, 인원, 총액). 누르면 그 달 상세 표(스냅샷 기준).
- **백업/불러오기:** 내보내기 → `급여백업-YYYY-MM-DD.json` 다운로드. 불러오기 → 파일 선택, `deserialize` 실패 시 오류 표시하고 기존 데이터 유지, 성공 시 `confirm()` 후 덮어쓰기.
- 사이드바(넓은 화면) / 하단 또는 상단 탭(768px 미만). 768px 미만에서 급여표는 직원별 카드로, 계좌번호 옆에 "복사" 버튼.
- `@media print`: 사이드바·버튼 숨기고 급여표만 인쇄.
- 데이터가 비어 있으면 "직원 관리에서 직원을 추가하세요" 안내.
- 사용자 입력은 `textContent`로 넣는다(innerHTML에 이름·메모 직접 삽입 금지).

- [ ] **Step 1:** 화면 구현
- [ ] **Step 2:** `npx --yes http-server -p 8080 -c-1 .` 같은 정적 서버(또는 `python -m http.server 8080`)로 띄우고 브라우저에서 확인: 직원 2명 추가 → 시간 입력 → 합계 일치 → 새로고침 후 데이터 유지 → 확정 → 시급 변경 후 지난 기록 불변 → 백업 내보내기/불러오기 → 375px 폭 카드 화면.
- [ ] **Step 3:** `node --test tests/` 재실행 PASS
- [ ] **Step 4:** 커밋 `feat: add payroll UI`

### Task 4: 저장소 정리

**Files:** Create `.gitignore`, `README.md`(한국어, 짧게: 사이트 주소, 데이터는 브라우저에만 저장, 백업 방법)

- [ ] `git init -b main`, `git remote add origin https://github.com/Kimminjae-32/salary.git` (push 금지)
- [ ] 커밋 `chore: add gitignore and readme`
