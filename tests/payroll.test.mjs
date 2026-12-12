import test from 'node:test';
import assert from 'node:assert/strict';
import * as payroll from '../js/payroll.js';
import {
  emptyState, calcPay, parseHours, addEmployee, updateEmployee, setActive,
  setHours, draftRows, monthTotals, confirmMonth, unconfirmMonth, isConfirmed,
  serialize, deserialize, transferText, formatWon,
} from '../js/payroll.js';

const month = '2026-12';
const employee = { name: '테스트', hourlyWage: 10320, bank: '은행', account: '123-456', holder: '예금주', memo: '' };
const roster = () => addEmployee(addEmployee(emptyState(), employee), { ...employee, hourlyWage: 11000 });

test('calculates wages and rounds to whole won', () => {
  assert.equal(calcPay(10320, 86), 887520);
  assert.equal(calcPay(10320, 0.5), 5160);
  assert.equal(calcPay(11000, 60), 660000);
  assert.equal(calcPay(10321, 0.5), 5161);
});

test('accepts blank and half-hour values', () => {
  assert.equal(parseHours(''), 0);
  assert.equal(parseHours('12.5'), 12.5);
  for (const input of ['-1', 'abc', '1.3', 'Infinity']) assert.equal(parseHours(input), null);
});

test('live drafts include only active employees and compute totals', () => {
  const state = roster();
  const [first, second] = state.employees;
  assert.equal(draftRows(state, month).length, 2);
  const updated = setHours(setHours(state, month, first.id, 86), month, second.id, 60);
  assert.deepEqual(monthTotals(draftRows(updated, month)), { count: 2, totalPay: 1547520 });
  assert.equal(draftRows(setActive(updated, first.id, false), month).length, 1);
  assert.equal(draftRows(state, month)[0].hours, 0);
});

test('confirmation freezes wages, accounts and roster until reopened', () => {
  const state = roster();
  const [first] = state.employees;
  const confirmed = confirmMonth(setHours(state, month, first.id, 86), month, '2026-12-12T00:00:00.000Z');
  const changed = setActive(updateEmployee(confirmed, first.id, { hourlyWage: 12000, account: '987' }), first.id, false);
  const rows = changed.months[month].rows;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].hourlyWage, 10320);
  assert.equal(rows[0].account, '123-456');
  assert.equal(rows[0].pay, 887520);
  assert.equal(isConfirmed(changed, month), true);
  const reopened = unconfirmMonth(changed, month);
  assert.equal(isConfirmed(reopened, month), false);
  assert.equal(reopened.drafts[month][first.id], 86);
  assert.equal(draftRows(setActive(reopened, first.id, true), month)[0].hours, 86);
});

test('validates and round-trips backup data', () => {
  const state = roster();
  const draft = setHours(state, month, state.employees[0].id, 12.5);
  const confirmed = confirmMonth(draft, month, '2026-12-12T00:00:00.000Z');
  for (const value of [state, draft, confirmed]) assert.deepEqual(deserialize(serialize(value)), value);
  for (const input of ['{oops', '{}', serialize({ ...state, employees: [{}] })]) {
    assert.throws(() => deserialize(input), { message: '잘못된 백업 파일입니다' });
  }
});

function rosterWithFormerEmployee() {
  const state = roster();
  const [first, second] = state.employees;
  const confirmedAt = '2026-12-12T00:00:00.000Z';
  const december = confirmMonth(state, month, confirmedAt);
  const november = confirmMonth(setActive(december, second.id, false), '2026-11', confirmedAt);
  const former = setActive(setActive(november, second.id, true), first.id, false);
  return setHours(setHours(former, '2027-01', first.id, 12.5), '2027-01', second.id, 60);
}

test('deleteEmployee removes former employees from the roster, drafts, and confirmed months', () => {
  const state = rosterWithFormerEmployee();
  const [first, second] = state.employees;
  const next = payroll.deleteEmployee(state, first.id);
  assert.deepEqual(next.employees, [second]);
  assert.deepEqual(next.months[month].rows, [state.months[month].rows[1]]);
  assert.equal(next.months[month].confirmedAt, state.months[month].confirmedAt);
  assert.equal(Object.hasOwn(next.months, '2026-11'), false);
  assert.deepEqual(next.drafts['2027-01'], { [second.id]: 60 });
});

test('confirmedMonthsWith counts confirmed months containing the employee', () => {
  const state = rosterWithFormerEmployee();
  assert.equal(payroll.confirmedMonthsWith(state, state.employees[0].id), 2);
  assert.equal(payroll.confirmedMonthsWith(state, 'missing'), 0);
});

test('deleteEmployee keeps active employees', () => {
  const state = rosterWithFormerEmployee();
  assert.strictEqual(payroll.deleteEmployee(state, state.employees[1].id), state);
});

test('deleted state stays valid', () => {
  const state = rosterWithFormerEmployee();
  const next = payroll.deleteEmployee(state, state.employees[0].id);
  assert.deepEqual(deserialize(serialize(next)), next);
});

test('deleteEmployee returns the same state for a missing employee', () => {
  const state = rosterWithFormerEmployee();
  assert.strictEqual(payroll.deleteEmployee(state, 'missing'), state);
});

test('formats transfer text and Korean won', () => {
  const state = roster();
  const rows = draftRows(setHours(state, month, state.employees[0].id, 0.5), month);
  assert.equal(transferText(rows), '예금주\t은행\t123-456\t5160');
  assert.equal(formatWon(1234560), '1,234,560원');
});
