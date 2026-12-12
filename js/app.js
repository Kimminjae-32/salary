import {
  addEmployee, updateEmployee, setActive, setHours, draftRows, monthTotals,
  confirmMonth, unconfirmMonth, isConfirmed, serialize, deserialize, parseHours,
  transferText, formatWon, calcPay, emptyState, deleteEmployee, confirmedMonthsWith,
} from './payroll.js';
import { loadState } from './storage.js';
import { debounce, initialAction, isEmptyState } from './sync.js';
import { isConfigured, startCloud, signIn, signOut, updateCloud, replaceCloud, isCloudOffline } from './cloud.js';
import { serializeLedger, parseLedger } from './ledger.js';
import { currentLedger, clearLedger, startLedger } from './ledger-cloud.js';
import { createLedgerView } from './ledger-view.js';

const view = document.getElementById('view');
const notice = document.getElementById('notice');
const recent = document.getElementById('recent-months');
const sidebar = document.querySelector('.sidebar');
const gate = document.getElementById('account-gate');
const accountEmail = document.getElementById('account-email');
const syncStatus = document.getElementById('sync-status');
const logout = document.getElementById('logout');
const navigation = [...document.querySelectorAll('nav a')];
const monthFormat = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long' });
const dateTimeFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const emptyMessage = '직원 관리에서 직원을 추가하세요';
const routes = ['#pay', '#staff', '#history', '#ledger', '#ledger/new', '#backup'];
const lastRouteKey = 'salary-last-route';
const ledgerView = createLedgerView({
  getStore: currentLedger,
  notify: message,
  onDialogClose() {
    if (location.hash !== '#ledger/new') return;
    history.replaceState(null, '', '#ledger');
    render();
  },
});
const months = () => Object.keys(state.months).sort().reverse();

let state = emptyState();
let serverState = state;
let localState;
let user;
let ready = false;
let denied = false;
let checkedMigration = false;
let access = 0;
let pending = new Set();
let pendingHours = new Map();
const hoursSave = debounce(() => {
  const updates = [...pendingHours.values()];
  pendingHours.clear();
  if (updates.length) commit(latest => updates.reduce((next, update) => update(next), latest));
}, 500);
let selectedMonth = localDate().slice(0, 7);
let historyMonth;
let editingEmployee;

function localDate(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

function monthLabel(month) {
  const [year, number] = month.split('-').map(Number);
  const date = new Date();
  date.setFullYear(year, number - 1, 1);
  return monthFormat.format(date);
}

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(text, onClick, className = 'btn-outline-secondary') {
  const node = element('button', `btn ${className}`, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function message(text = '', error = false) {
  notice.hidden = !text;
  notice.className = `mt-3 ${error ? 'text-danger' : 'text-success'}`;
  notice.textContent = text;
}

function reconcile() {
  const next = [...pending, ...pendingHours.values()]
    .reduce((latest, update) => update(latest), serverState);
  if (serialize(state) === serialize(next)) return;
  state = next;
  render(true);
}

function commit(updater, save = () => updateCloud(updater)) {
  if (!ready || denied) return false;
  const currentAccess = access;
  const operation = latest => updater(latest);
  pending.add(operation);
  state = updater(state);
  message();
  const finish = (success, errorText = '변경 사항을 저장하지 못했습니다.') => {
    if (access !== currentAccess) return;
    pending.delete(operation);
    if (!denied) reconcile();
    if (!success && !denied) {
      message(errorText, true);
    }
  };
  save().then(finish, error => finish(false, error.code === 'unavailable' ? '인터넷에 연결된 뒤 불러오세요' : undefined));
  return true;
}

async function copy(text, success) {
  try {
    await navigator.clipboard.writeText(text);
    message(success);
  } catch {
    message('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인하세요.', true);
  }
}

function heading(text, printHidden = false) {
  const header = element('header', printHidden ? 'page-heading print-hide' : 'page-heading');
  header.append(element('h1', 'h2', text));
  return header;
}

function summaryCard(label, primary = false) {
  const card = element('div', 'card card-sm');
  const body = element('div', 'card-body');
  const value = element('div', `h2 m-0 ${primary ? 'num text-primary' : ''}`);
  if (primary) value.style.textAlign = 'left';
  body.append(element('div', 'text-secondary small', label), value);
  card.append(body);
  return { card, value };
}

function payrollTable(rows, editHours) {
  const card = element('div', 'card payroll-card');
  const container = element('div', 'table-responsive');
  const table = element('table', 'table table-vcenter card-table payroll-table');
  const head = table.createTHead().insertRow();
  const body = table.createTBody();
  table.setAttribute('aria-label', '급여표');
  for (const [index, text] of ['이름', '시급', '근무시간', '지급액', '입금 계좌'].entries()) {
    const cell = element('th', index >= 1 && index <= 3 ? 'num' : '', text);
    cell.scope = 'col';
    head.append(cell);
  }

  for (const row of rows) {
    const line = body.insertRow();
    line.append(
      element('td', 'fw-bold', row.name),
      element('td', 'num', formatWon(row.hourlyWage)),
      element('td', 'num'),
      element('td', 'num fw-bold', formatWon(row.pay)),
      element('td'),
    );
    line.cells[1].prepend(element('span', 'mobile-label', '시급 '));
    const hoursCell = line.cells[2];
    const printHours = element('span', 'print-hours', `${row.hours}시간`);
    const input = element('input', 'form-control form-control-sm hours-input num');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.value = String(row.hours);
    input.dataset.employeeId = row.employeeId;
    input.disabled = !editHours;
    input.setAttribute('aria-label', `${row.name} 근무시간`);
    const control = element('span', 'hours-control');
    control.append(input, element('span', '', '시간'));
    hoursCell.append(control, printHours);
    if (editHours) {
      input.addEventListener('input', () => {
        const hours = parseHours(input.value);
        const pay = calcPay(row.hourlyWage, hours);
        const valid = hours !== null && Number.isSafeInteger(pay);
        input.classList.toggle('is-invalid', !valid);
        input.setAttribute('aria-invalid', String(!valid));
        if (valid && editHours(row.employeeId, hours)) {
          line.cells[3].textContent = formatWon(pay);
          printHours.textContent = `${hours}시간`;
        }
      });
    }
    const account = line.cells[4];
    const details = [row.bank, row.holder].filter(Boolean).join(' · ');
    account.append(element('div', '', details || (row.account ? '' : '—')));
    if (row.account) {
      account.append(element('span', 'account-number', row.account),
        button('복사', () => copy(row.account, '계좌번호를 복사했습니다.'), 'btn-sm btn-outline-secondary copy-account'));
    }
  }
  container.append(table);
  card.append(container);
  return card;
}

function renderPay() {
  const month = selectedMonth;
  const confirmed = isConfirmed(state, month);
  const header = heading(`${monthLabel(month)} 급여`);
  const status = confirmed
    ? `확정됨 (${dateTimeFormat.format(new Date(state.months[month].confirmedAt))})`
    : '작성 중';
  const title = element('div');
  title.append(element('span', confirmed ? 'badge bg-green-lt print-hide' : 'small text-secondary print-hide', status), header.firstChild);
  header.append(title);

  const actions = element('div', 'actions');
  const monthInput = element('input', 'form-control month-input');
  monthInput.type = 'month';
  monthInput.min = '0001-01';
  monthInput.max = '9999-12';
  monthInput.value = month;
  monthInput.setAttribute('aria-label', '급여 산정 월');
  monthInput.addEventListener('change', () => {
    if (!monthInput.value || !monthInput.checkValidity()) {
      monthInput.value = month;
      return;
    }
    selectedMonth = monthInput.value;
    render();
  });

  const rows = draftRows(state, month);
  const copyButton = button('이체 목록 복사', () =>
    copy(transferText(draftRows(state, month)), '이체 목록을 복사했습니다.'));
  const printButton = button('명세서 인쇄', () => window.print());
  const confirmButton = button(confirmed ? '확정 취소' : '이번 달 급여 확정', () => {
    if (confirmed) {
      reopenMonth(month);
      return;
    }
    if (view.querySelector('.is-invalid')) {
      message('잘못된 근무시간을 수정한 뒤 확정하세요.', true);
      return;
    }
    if (window.confirm(`${monthLabel(month)} 급여를 확정할까요?`)) {
      hoursSave.flush();
      const now = new Date().toISOString();
      if (commit(latest => confirmMonth(latest, month, now))) render();
    }
  }, confirmed ? 'btn-outline-secondary' : 'btn-primary');

  copyButton.disabled = printButton.disabled = rows.length === 0;
  confirmButton.disabled = !confirmed && rows.length === 0;
  actions.append(monthInput, copyButton, printButton, confirmButton);
  header.append(actions);

  const people = summaryCard('근무 인원');
  const payment = summaryCard('총 지급액', true);
  const summary = element('div', 'summary mb-3');
  summary.append(people.card, payment.card);
  const updateTotals = () => {
    const { count, totalPay } = monthTotals(draftRows(state, month));
    people.value.textContent = `${count}명`;
    payment.value.textContent = formatWon(totalPay);
  };
  updateTotals();
  view.append(header, summary);

  if (!rows.length) {
    view.append(element('p', 'text-secondary', emptyMessage));
    return;
  }
  const table = payrollTable(rows, confirmed ? null : (id, hours) => {
    const update = latest => latest.employees.some(employee => employee.id === id)
      ? setHours(latest, month, id, hours) : latest;
    pendingHours.set(JSON.stringify([month, id]), update);
    state = update(state);
    hoursSave.call();
    updateTotals();
    return true;
  });
  if (!confirmed) table.append(element('div', 'card-footer text-secondary small',
    '재직자는 매달 자동으로 급여표에 표시됩니다. 근무시간을 입력하면 급여가 계산되고 저장됩니다.'));
  view.append(table);
}

function reopenMonth(month) {
  if (window.confirm(`${monthLabel(month)} 급여 확정을 취소할까요?`) &&
      commit(latest => unconfirmMonth(latest, month))) {
    selectedMonth = month;
    if (location.hash === '#pay') render();
    else location.hash = '#pay';
  }
}

function renderStaff(focusForm = false) {
  const header = heading('직원 관리');
  const employee = state.employees.find(({ id }) => id === editingEmployee);
  header.append(button('직원 추가', () => {
    editingEmployee = undefined;
    view.replaceChildren();
    renderStaff(true);
  }, 'btn-primary'));
  view.append(header);

  for (const [active, title] of [[true, '재직자'], [false, '퇴사자']]) {
    const section = element('section', 'staff-list');
    section.append(element('h2', 'h3', title));
    const list = element('ul', 'list-group');
    for (const staff of state.employees.filter(employee => employee.active === active)) {
      const item = element('li', 'list-group-item');
      const info = element('div');
      info.append(element('strong', '', staff.name),
        element('div', 'text-secondary', [formatWon(staff.hourlyWage), staff.bank, staff.account, staff.holder].filter(Boolean).join(' · ')));
      if (staff.memo) info.append(element('div', 'text-secondary small', staff.memo));
      const actions = element('div', 'actions');
      actions.append(button('수정', () => {
        editingEmployee = staff.id;
        view.replaceChildren();
        renderStaff(true);
      }), button(active ? '퇴사 처리' : '복직', () => {
        if (active && !window.confirm(`${staff.name} 직원을 퇴사 처리할까요?`)) return;
        hoursSave.flush();
        if (commit(latest => setActive(latest, staff.id, !active))) render();
      }));
      if (!active) {
        actions.append(button('삭제', () => {
          const count = confirmedMonthsWith(state, staff.id);
          const confirmation = count
            ? `${staff.name} 직원과 월별 기록 ${count}개월치에 있는 이 직원의 급여 줄을 삭제합니다. 되돌릴 수 없습니다. 삭제할까요?`
            : `${staff.name} 직원을 삭제합니다. 되돌릴 수 없습니다. 삭제할까요?`;
          if (!window.confirm(confirmation)) return;
          hoursSave.flush();
          if (commit(latest => deleteEmployee(latest, staff.id))) {
            if (editingEmployee === staff.id) editingEmployee = undefined;
            if (historyMonth && !isConfirmed(state, historyMonth)) historyMonth = undefined;
            render();
            message('직원을 삭제했습니다.');
          }
        }, 'btn-outline-danger'));
      }
      item.append(info, actions);
      list.append(item);
    }
    section.append(list.children.length ? list : element('p', 'text-secondary', active ? emptyMessage : '퇴사자가 없습니다.'));
    view.append(section);
  }

  const form = element('form', 'card staff-form');
  const body = element('div', 'card-body');
  const fields = element('div', 'row g-3');
  const inputs = {};
  for (const [name, label] of Object.entries({
    name: '이름', hourlyWage: '시급 (원)', bank: '은행명', account: '계좌번호', holder: '예금주', memo: '메모',
  })) {
    const field = element('label', 'form-label col-sm-6 mb-0', label);
    const input = element('input', 'form-control');
    input.name = name;
    input.value = employee?.[name] ?? '';
    input.required = name === 'name' || name === 'hourlyWage';
    if (name === 'hourlyWage') {
      input.type = 'number';
      input.min = '1';
      input.step = '1';
    }
    field.append(input);
    fields.append(field);
    inputs[name] = input;
  }

  const submit = element('button', 'btn btn-primary mt-3', employee ? '수정 저장' : '직원 등록');
  submit.type = 'submit';
  form.addEventListener('submit', event => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    values.hourlyWage = Number(values.hourlyWage);
    if (!values.name || !Number.isSafeInteger(values.hourlyWage) || values.hourlyWage < 1) {
      message('이름과 양의 정수 시급을 입력하세요.', true);
      return;
    }
    hoursSave.flush();
    const added = employee ? null : addEmployee(emptyState(), values).employees[0];
    const update = employee
      ? latest => updateEmployee(latest, employee.id, values)
      : latest => latest.employees.some(({ id }) => id === added.id) ? latest
        : { ...latest, employees: [...latest.employees, added] };
    if (commit(update)) {
      editingEmployee = undefined;
      render();
      message(employee ? '직원 정보를 수정했습니다.' : '직원을 등록했습니다.');
    }
  });
  body.append(element('h2', 'h3', employee ? '직원 수정' : '직원 추가'), fields, submit);
  if (employee) body.append(button('취소', () => {
    editingEmployee = undefined;
    render();
  }, 'btn-outline-secondary mt-3 ms-2'));
  form.append(body);
  view.append(form);
  if (focusForm) inputs.name.focus();
}

function renderHistory() {
  const list = element('div', 'list-group history-list mb-3');
  view.append(heading('월별 기록', true), list);
  for (const month of months()) {
    const { count, totalPay } = monthTotals(state.months[month].rows);
    const entry = button(`${monthLabel(month)} · ${count}명 · ${formatWon(totalPay)}`, () => {
      historyMonth = month;
      render();
    }, 'list-group-item list-group-item-action text-start');
    entry.setAttribute('aria-pressed', String(month === historyMonth));
    if (month === historyMonth) entry.classList.add('active');
    list.append(entry);
  }
  if (!list.children.length) {
    view.append(element('p', 'text-secondary', '확정된 급여 기록이 없습니다.'));
    return;
  }
  const snapshot = state.months[historyMonth];
  if (!snapshot) return;
  const header = heading(`${monthLabel(historyMonth)} 급여`);
  const actions = element('div', 'actions');
  actions.append(button('명세서 인쇄', () => window.print()),
    button('확정 취소', () => reopenMonth(historyMonth)));
  header.append(actions);
  view.append(header, payrollTable(snapshot.rows, null));
}

function renderBackup() {
  const card = element('div', 'card');
  const body = element('div', 'card-body');
  const input = element('input', 'form-control backup-picker');
  input.type = 'file';
  input.accept = '.json,application/json';
  const label = element('label', 'form-label', '백업 파일 불러오기');
  input.id = 'backup-file';
  label.htmlFor = input.id;
  input.addEventListener('change', async () => {
    const currentAccess = access;
    const [file] = input.files;
    if (!file) return;
    try {
      const restored = deserialize(await file.text());
      if (access !== currentAccess) return;
      if (isCloudOffline()) {
        message('인터넷에 연결된 뒤 불러오세요', true);
        return;
      }
      if (window.confirm('현재 데이터를 백업 파일의 내용으로 바꿀까요?')) {
        hoursSave.flush();
        if (commit(() => restored, () => replaceCloud(restored))) render();
      }
    } catch {
      message('잘못된 백업 파일입니다', true);
    } finally {
      input.value = '';
    }
  });

  body.append(element('p', '', '백업 파일을 내려받아 보관할 수 있습니다. 백업을 불러오면 클라우드의 급여 데이터가 바뀝니다.'),
    button('백업 내보내기', () => downloadBackup(state, '급여백업'), 'btn-primary mb-3'), label, input);
  if (localState && !isEmptyState(localState)) {
    body.append(button('이 기기에 남은 예전 데이터 내보내기',
      () => downloadBackup(localState, '예전-급여백업'), 'btn-outline-secondary mt-3'));
  }
  card.append(body);
  view.append(heading('백업 / 불러오기'), card);
  renderLedgerBackup();
}

function renderLedgerBackup() {
  const card = element('section', 'card mt-3');
  const body = element('div', 'card-body');
  const exportButton = button('가계부 내보내기', () => {
    const store = currentLedger();
    if (store) downloadJson(serializeLedger(store.snapshot()), 'ledger');
  }, 'btn-primary mb-3');
  exportButton.id = 'ledger-backup-export';
  const input = element('input', 'form-control backup-picker');
  input.id = 'ledger-backup-file';
  input.type = 'file';
  input.accept = '.json,application/json';
  const label = element('label', 'form-label', '가계부 불러오기');
  label.htmlFor = input.id;
  const note = element('p', 'small text-secondary');
  note.id = 'ledger-backup-note';
  input.addEventListener('change', async () => {
    const store = currentLedger();
    const currentAccess = access;
    const [file] = input.files;
    input.value = '';
    if (!store || !file) return;
    const sameSession = () => access === currentAccess && store === currentLedger();
    const offline = () => !store.snapshot().online || navigator.onLine === false;
    const offlineMessage = '인터넷에 연결된 상태에서 불러오세요.';
    let restored;
    try {
      restored = parseLedger(await file.text());
    } catch {
      if (sameSession()) message('잘못된 가계부 백업 파일입니다', true);
      return;
    }
    if (!sameSession()) return;
    if (offline()) {
      message(offlineMessage, true);
      return;
    }
    if (!window.confirm('서버의 가계부를 이 파일 내용으로 바꿀까요? 파일에 없는 지출은 삭제됩니다.')) return;
    try {
      const success = await store.replaceAll(restored);
      if (!sameSession()) return;
      if (success) message('가계부를 불러왔습니다.');
      else message(offline() ? offlineMessage : '가계부를 불러오지 못했습니다.', true);
    } catch {
      if (sameSession()) message('가계부를 불러오지 못했습니다.', true);
    }
  });
  body.append(element('h2', 'h3', '가계부'), note, exportButton, label, input);
  card.append(body);
  view.append(card);
  updateLedgerBackup();
}

function updateLedgerBackup() {
  const exportButton = view.querySelector('#ledger-backup-export');
  if (!exportButton) return;
  const store = currentLedger();
  exportButton.disabled = view.querySelector('#ledger-backup-file').disabled = !store;
  const note = view.querySelector('#ledger-backup-note');
  note.textContent = !store ? '가계부를 불러오는 중입니다.'
    : store.snapshot().pendingCount ? '올라가지 않은 지출도 포함됩니다' : '';
  note.hidden = !note.textContent;
}

function downloadBackup(data, prefix) {
  downloadJson(serialize(data), prefix);
}

function downloadJson(json, prefix) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = element('a');
  link.href = url;
  link.download = `${prefix}-${localDate()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function render(preserveHours = false) {
  if (!user || denied) return;
  const route = routes.includes(location.hash) ? location.hash : '#pay';
  const ledgerRoute = route.startsWith('#ledger');
  if (!ledgerRoute && !ready) {
    showGate('급여 데이터를 불러오는 중입니다.', user.email, button('로그아웃', logoutAccount));
    return;
  }
  sidebar.hidden = view.hidden = false;
  gate.hidden = true;
  const focused = document.activeElement;
  const editingHours = preserveHours && focused.matches('.hours-input') ? focused : null;
  navigation.forEach(link => {
    if (link.hash === (ledgerRoute ? '#ledger' : route)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (ledgerRoute) {
    ledgerView.render(view, { openNew: route === '#ledger/new' });
    return;
  }
  ledgerView.closeDialog();
  view.replaceChildren();
  message();
  recent.replaceChildren();
  if (months().length) {
    recent.append(element('p', '', '확정된 달'));
    for (const month of months().slice(0, 3)) {
      const total = monthTotals(state.months[month].rows).totalPay;
      const link = element('a', '', `${monthLabel(month)} · ${formatWon(total)}`);
      link.href = '#history';
      link.addEventListener('click', () => {
        historyMonth = month;
        if (location.hash === '#history') render();
      });
      recent.append(link);
    }
  }

  if (route === '#staff') renderStaff();
  else if (route === '#history') renderHistory();
  else if (route === '#backup') renderBackup();
  else renderPay();

  if (!editingHours) return;
  const nextInput = [...view.querySelectorAll('.hours-input:not(:disabled)')]
    .find(input => input.dataset.employeeId === editingHours.dataset.employeeId);
  if (!nextInput) return;
  nextInput.value = editingHours.value;
  nextInput.classList.toggle('is-invalid', editingHours.classList.contains('is-invalid'));
  if (editingHours.hasAttribute('aria-invalid')) {
    nextInput.setAttribute('aria-invalid', editingHours.getAttribute('aria-invalid'));
  }
  nextInput.focus({ preventScroll: true });
  nextInput.setSelectionRange(editingHours.selectionStart, editingHours.selectionEnd, editingHours.selectionDirection);
}

function showGate(title, detail, action) {
  ledgerView.closeDialog();
  sidebar.hidden = true;
  view.hidden = true;
  view.replaceChildren();
  recent.replaceChildren();
  gate.hidden = false;
  gate.replaceChildren(element('h1', 'h2', title));
  if (detail) gate.append(element('p', 'text-secondary', detail));
  if (action) gate.append(action);
  message();
}

async function logoutAccount() {
  const pendingCount = currentLedger()?.snapshot().pendingCount;
  if (pendingCount
      && !window.confirm(`서버에 올라가지 않은 지출 ${pendingCount}건이 사라집니다. 로그아웃할까요?`)) return;
  if (ready && (pending.size || pendingHours.size)
      && !window.confirm('저장되지 않은 변경 사항이 있습니다. 로그아웃할까요?')) return;
  hoursSave.flush();
  try {
    clearLedger();
    await signOut();
  } catch {
    message('로그아웃하지 못했습니다. 다시 시도하세요.', true);
  }
}

function changeUser(nextUser) {
  access += 1;
  ready = denied = checkedMigration = false;
  hoursSave.cancel();
  pendingHours.clear();
  pending = new Set();
  state = serverState = emptyState();
  editingEmployee = historyMonth = undefined;
  user = nextUser;
  accountEmail.textContent = user?.email ?? '';
  if (user) {
    render();
    return;
  }
  const form = element('form', 'd-grid gap-3');
  const fields = [
    ['아이디', 'text', 'username'],
    ['비밀번호', 'password', 'current-password'],
  ];
  const inputs = fields.map(([label, type, autocomplete]) => {
    const field = element('label', 'form-label');
    const input = element('input', 'form-control');
    field.textContent = label;
    input.type = type;
    input.autocomplete = autocomplete;
    input.required = true;
    field.append(input);
    form.append(field);
    return input;
  });
  const [identity, password] = inputs;
  const login = element('button', 'btn btn-primary', '로그인');
  login.type = 'submit';
  form.append(login);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    login.disabled = true;
    try {
      await signIn(identity.value.trim(), password.value);
    } catch (error) {
      message(error.message, true);
    } finally {
      password.value = '';
      login.disabled = false;
    }
  });
  showGate('급여 계산기', '', form);
}

function receiveState(cloudState, { fromCache, version }) {
  if (!user || denied) return;
  serverState = cloudState ?? emptyState();
  if (ready) {
    reconcile();
  } else {
    localState = loadState().state;
    ready = true;
    state = serverState;
    sidebar.hidden = view.hidden = false;
    gate.hidden = true;
    gate.replaceChildren();
    render();
  }
  if (fromCache || checkedMigration) return;
  checkedMigration = true;
  if (initialAction({ cloudState: version === 0 ? null : cloudState, localState }) !== 'offer-migrate'
      || !window.confirm('이 기기의 급여 데이터를 클라우드로 옮길까요?')) return;
  const currentAccess = access;
  replaceCloud(localState, { onlyIfMissing: true }).catch(() => false).then(success => {
    if (!success && access === currentAccess && !denied) message('예전 데이터를 옮기지 못했습니다.', true);
  });
}

function changeStatus(status, count = 0) {
  syncStatus.textContent = {
    saved: '저장됨', saving: '저장 중', offline: count ? `오프라인 · 저장 대기 ${count}건` : '오프라인',
    denied: '', 'signed-out': '', error: '동기화 오류',
  }[status];
  syncStatus.dataset.status = status;
  if (status === 'denied') {
    ready = false;
    denied = true;
    hoursSave.cancel();
    pendingHours.clear();
    pending.clear();
    state = serverState = emptyState();
    showGate('허용되지 않은 계정입니다', user?.email, button('로그아웃', logoutAccount));
  } else if (status === 'error') {
    message('클라우드에 연결하지 못했습니다. 인터넷 연결을 확인하세요.', true);
  } else if (status === 'offline' && user && !ready) {
    message('오프라인 상태입니다. 인터넷에 연결하면 계정 권한을 확인합니다.', true);
  }
}

logout.addEventListener('click', logoutAccount);
window.addEventListener('hashchange', () => {
  const route = location.hash;
  if (routes.includes(route)) {
    try {
      localStorage.setItem(lastRouteKey, route === '#ledger/new' ? '#ledger' : route);
    } catch {
      // Navigation still works without local storage.
    }
  }
  render();
});
window.addEventListener('beforeunload', event => {
  if (!ready || (!pending.size && !pendingHours.size)) return;
  event.preventDefault();
  event.returnValue = true;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hoursSave.flush();
});

if (!location.hash) {
  try {
    const route = localStorage.getItem(lastRouteKey);
    if (routes.includes(route)) location.replace(route);
  } catch {
    // The last route is an optional preference.
  }
}

if (!isConfigured()) {
  showGate('서버 주소가 설정되지 않았습니다');
} else {
  showGate('급여 계산기', '로그인 상태를 확인하는 중입니다.');
  startLedger({ onChange: () => {
    if (location.hash.startsWith('#ledger')) render();
    else if (location.hash === '#backup') updateLedgerBackup();
  } });
  startCloud({ onUser: changeUser, onState: receiveState, onStatus: changeStatus }).catch(() => {
    showGate('급여 계산기를 열지 못했습니다.', '인터넷 연결과 서버 주소를 확인한 뒤 새로고침하세요.');
  });
}
