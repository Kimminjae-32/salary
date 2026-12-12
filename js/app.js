import {
  addEmployee, updateEmployee, setActive, setHours, draftRows, monthTotals,
  confirmMonth, unconfirmMonth, isConfirmed, serialize, deserialize, parseHours,
  transferText, formatWon, calcPay,
} from './payroll.js';
import { loadState, saveState } from './storage.js';

const view = document.getElementById('view');
const notice = document.getElementById('notice');
const recent = document.getElementById('recent-months');
const navigation = [...document.querySelectorAll('nav a')];
const monthFormat = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long' });
const dateTimeFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const emptyMessage = '직원 관리에서 직원을 추가하세요';
const routes = ['#pay', '#staff', '#history', '#backup'];
const months = () => Object.keys(state.months).sort().reverse();

const loaded = loadState();
let state = loaded.state;
const recoveryWarning = loaded.recovered
  ? '저장된 데이터를 읽지 못해 빈 상태로 시작했습니다. 원본은 브라우저에 따로 보관했습니다.'
  : '';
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
  if (!text && recoveryWarning) {
    text = recoveryWarning;
    error = true;
  }
  notice.hidden = !text;
  notice.className = `mt-3 ${error ? 'text-danger' : 'text-success'}`;
  notice.textContent = text;
}

function commit(next) {
  try {
    saveState(next);
    state = next;
    message();
    return true;
  } catch {
    message('브라우저에 저장하지 못했습니다. 저장 공간과 브라우저 설정을 확인하세요.', true);
    return false;
  }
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
    if (window.confirm(`${monthLabel(month)} 급여를 확정할까요?`) &&
        commit(confirmMonth(state, month, new Date().toISOString()))) render();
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
    if (!commit(setHours(state, month, id, hours))) return false;
    updateTotals();
    return true;
  });
  if (!confirmed) table.append(element('div', 'card-footer text-secondary small',
    '재직자는 매달 자동으로 급여표에 표시됩니다. 근무시간을 입력하면 급여가 계산되고 저장됩니다.'));
  view.append(table);
}

function reopenMonth(month) {
  if (window.confirm(`${monthLabel(month)} 급여 확정을 취소할까요?`) &&
      commit(unconfirmMonth(state, month))) {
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
        if (commit(setActive(state, staff.id, !active))) render();
      }));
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
    if (commit(employee ? updateEmployee(state, employee.id, values) : addEmployee(state, values))) {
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
    const [file] = input.files;
    if (!file) return;
    try {
      const restored = deserialize(await file.text());
      if (window.confirm('현재 데이터를 백업 파일의 내용으로 바꿀까요?') && commit(restored)) {
        render();
        message('백업을 불러왔습니다.');
      }
    } catch {
      message('잘못된 백업 파일입니다', true);
    } finally {
      input.value = '';
    }
  });

  body.append(element('p', '', '급여 데이터는 이 브라우저에 저장됩니다. 백업 파일을 내려받아 보관하거나 다른 기기에서 불러올 수 있습니다.'),
    button('백업 내보내기', () => {
      const url = URL.createObjectURL(new Blob([serialize(state)], { type: 'application/json' }));
      const link = element('a');
      link.href = url;
      link.download = `급여백업-${localDate()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'btn-primary mb-3'), label, input);
  card.append(body);
  view.append(heading('백업 / 불러오기'), card);
}

function render() {
  view.replaceChildren();
  message();
  const route = routes.includes(location.hash) ? location.hash : '#pay';
  navigation.forEach(link => {
    if (link.hash === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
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
}

window.addEventListener('hashchange', render);
render();
