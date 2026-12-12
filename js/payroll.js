const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const won = new Intl.NumberFormat('ko-KR');

export function emptyState() {
  return { version: 1, employees: [], drafts: {}, months: {} };
}

export function calcPay(hourlyWage, hours) {
  return Math.round(hourlyWage * hours);
}

export function parseHours(input) {
  if (typeof input !== 'number' && typeof input !== 'string') return null;
  if (typeof input === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)?$/.test(input.trim())) return null;
  const hours = Number(input);
  return hours >= 0 && Number.isSafeInteger(hours * 2) ? hours : null;
}

export function addEmployee(state, { name, hourlyWage, bank = '', account = '', holder = '', memo = '' }) {
  const employee = { id: crypto.randomUUID(), name, hourlyWage, bank, account, holder, memo, active: true };
  return { ...state, employees: [...state.employees, employee] };
}

export function updateEmployee(state, id, patch) {
  const employees = state.employees.map(employee =>
    employee.id === id ? { ...employee, ...patch, id } : employee);
  return { ...state, employees };
}

export function setActive(state, id, active) {
  return updateEmployee(state, id, { active });
}

export function deleteEmployee(state, id) {
  const employee = state.employees.find(employee => employee.id === id);
  if (!employee || employee.active) return state;

  const employees = state.employees.filter(employee => employee.id !== id);
  const drafts = { ...state.drafts };
  for (const [month, draft] of Object.entries(state.drafts)) {
    if (!Object.hasOwn(draft, id)) continue;
    const { [id]: removed, ...remaining } = draft;
    drafts[month] = remaining;
  }

  const months = { ...state.months };
  for (const [month, snapshot] of Object.entries(state.months)) {
    const rows = snapshot.rows.filter(row => row.employeeId !== id);
    if (rows.length === snapshot.rows.length) continue;
    if (rows.length) months[month] = { ...snapshot, rows };
    else delete months[month];
  }

  return { ...state, employees, drafts, months };
}

export function confirmedMonthsWith(state, id) {
  return Object.values(state.months).filter(snapshot =>
    snapshot.rows.some(row => row.employeeId === id)).length;
}

export function setHours(state, month, employeeId, hours) {
  if (isConfirmed(state, month)) return state;
  const draft = { ...state.drafts[month], [employeeId]: hours };
  return { ...state, drafts: { ...state.drafts, [month]: draft } };
}

export function draftRows(state, month) {
  if (isConfirmed(state, month)) return state.months[month].rows.map(row => ({ ...row }));
  return state.employees.filter(employee => employee.active).map(employee => {
    const { id: employeeId, name, hourlyWage, bank, account, holder } = employee;
    const hours = state.drafts[month]?.[employeeId] ?? 0;
    return { employeeId, name, hourlyWage, hours, pay: calcPay(hourlyWage, hours), bank, account, holder };
  });
}

export function monthTotals(rows) {
  return { count: rows.length, totalPay: rows.reduce((total, row) => total + row.pay, 0) };
}

export function confirmMonth(state, month, now) {
  if (isConfirmed(state, month)) return state;
  const { [month]: removed, ...drafts } = state.drafts;
  return { ...state, drafts, months: { ...state.months, [month]: { confirmedAt: now, rows: draftRows(state, month) } } };
}

export function unconfirmMonth(state, month) {
  if (!isConfirmed(state, month)) return state;
  const { [month]: snapshot, ...months } = state.months;
  const restored = Object.fromEntries(snapshot.rows.map(({ employeeId, hours }) => [employeeId, hours]));
  return { ...state, months, drafts: { ...state.drafts, [month]: restored } };
}

export function isConfirmed(state, month) {
  return Object.hasOwn(state.months, month);
}

export function serialize(state) {
  return JSON.stringify(state);
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasText = (value, keys) => keys.every(key => typeof value[key] === 'string');
const validWage = value => Number.isSafeInteger(value) && value > 0;
const validHours = value => typeof value === 'number' && parseHours(value) !== null;

function validPayrollData(state) {
  if (!isObject(state) || state.version !== 1 || !Array.isArray(state.employees)
      || !isObject(state.drafts) || !isObject(state.months)) return false;
  if (!state.employees.every(employee => isObject(employee)
      && hasText(employee, ['id', 'name', 'bank', 'account', 'holder', 'memo'])
      && employee.id && employee.name.trim() && validWage(employee.hourlyWage)
      && typeof employee.active === 'boolean')) return false;
  const ids = new Set(state.employees.map(employee => employee.id));
  return ids.size === state.employees.length
    && Object.entries(state.drafts).every(([month, draft]) => monthPattern.test(month)
      && !isConfirmed(state, month) && isObject(draft)
      && Object.entries(draft).every(([id, hours]) => ids.has(id) && validHours(hours)))
    && Object.entries(state.months).every(([month, snapshot]) => monthPattern.test(month)
      && isObject(snapshot) && typeof snapshot.confirmedAt === 'string'
      && Number.isFinite(Date.parse(snapshot.confirmedAt)) && Array.isArray(snapshot.rows)
      && new Set(snapshot.rows.map(row => row?.employeeId)).size === snapshot.rows.length
      && snapshot.rows.every(row => isObject(row)
        && hasText(row, ['employeeId', 'name', 'bank', 'account', 'holder'])
        && ids.has(row.employeeId) && row.name.trim() && validWage(row.hourlyWage)
        && validHours(row.hours) && Number.isSafeInteger(row.pay)
        && row.pay === calcPay(row.hourlyWage, row.hours)));
}

export function deserialize(text) {
  try {
    const state = JSON.parse(text);
    if (validPayrollData(state)) return state;
  } catch {
    // Invalid JSON and invalid state share the same user-facing error.
  }
  throw new Error('잘못된 백업 파일입니다');
}

export function transferText(rows) {
  return rows.filter(row => row.pay > 0).map(({ holder, bank, account, pay }) => [holder, bank, account, pay].join('\t')).join('\n');
}

export function formatWon(amount) {
  return `${won.format(amount)}원`;
}
