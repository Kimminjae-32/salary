# 퇴사자 삭제 Implementation Plan

> Codex가 구현하고 Claude가 검토한다. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 직원 관리의 퇴사자를 삭제하고, 그 직원의 미확정 근무시간과 확정 기록 줄도 함께 지운다.

**Spec:** `docs/superpowers/specs/2026-12-13-delete-employee-design.md`

## Global Constraints

- 빌드·의존성 없음. 테스트 `node --test tests/*.test.mjs`. UI 문구 한국어, 주석·커밋 영어, 사용자 입력은 `textContent`.
- 급여 백업 형식, `validPayrollData`, 서버 코드는 바꾸지 않는다.

## Review Focus

- 재직자(`active: true`)는 `deleteEmployee`로도 지워지지 않는다(state 그대로 반환). → 테스트 `deleteEmployee keeps active employees`
- 삭제 결과가 `deserialize(serialize(next))`를 통과한다(백업·캐시가 깨지지 않음). → 테스트 `deleted state stays valid`

### Task 1: `deleteEmployee`와 삭제 버튼

**Files:** Modify `js/payroll.js`, `js/app.js`; Test `tests/payroll.test.mjs`

**Interfaces (Produces):**
- `deleteEmployee(state, id) -> State`: 직원이 없거나 `active`면 그대로 반환. 아니면 직원 제거, 모든 `drafts[month][id]` 제거, 모든 `months[month].rows`에서 `employeeId === id` 줄 제거, 줄이 0개가 된 달은 `months`에서 제거. 다른 달·직원·`confirmedAt`은 그대로.
- `confirmedMonthsWith(state, id) -> number`: 그 직원 줄이 있는 확정 달 수.

- [ ] **Step 1:** 테스트 작성: 퇴사자 A(12월 확정 줄 있음, 11월은 A만 있는 확정 달, 2027-01 draft 있음)와 B를 둔 state에서 `deleteEmployee(state, A)` 결과 — A가 명부에 없음, 12월 rows에 B만 남고 `confirmedAt` 동일, 11월 달 없음, 2027-01 draft에 A 없음; `confirmedMonthsWith(state, A) === 2`; `deleteEmployee keeps active employees`; `deleted state stays valid`(`deserialize(serialize(next))` 성공); 없는 id면 같은 객체 반환
- [ ] **Step 2:** FAIL 확인
- [ ] **Step 3:** `js/payroll.js`에 구현
- [ ] **Step 4:** `js/app.js` `renderStaff`: 퇴사자 항목(`active === false`)의 actions에 `button('삭제', ..., 'btn-outline-danger')`. spec 문구로 `window.confirm`, 확인하면 `hoursSave.flush()` 후 `commit(latest => deleteEmployee(latest, staff.id))`, 성공하면 `editingEmployee`가 그 id면 `undefined`, `historyMonth`가 사라진 달이면 `undefined`, `render()`, `message('직원을 삭제했습니다.')`
- [ ] **Step 5:** 전체 테스트 PASS
