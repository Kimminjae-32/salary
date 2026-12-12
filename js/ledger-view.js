import {
  UNCATEGORIZED, categoryById, formatAmountInput, makeCategory, monthSummary,
  newId, parseAmount, validCategoryName, validEntry,
} from './ledger.js';

// Tabler Icons v3.31.0 outline (MIT, https://github.com/tabler/tabler-icons). Static paths only.
const iconPaths = new Map(Object.entries({
  'shopping-cart': 'M6 19m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M17 19m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M17 17h-11v-14h-2 M6 5l14 1l-1 7h-13',
  'tools-kitchen-2': 'M19 3v12h-5c-.023 -3.681 .184 -7.406 5 -12zm0 12v6h-1v-3m-10 -14v17m-3 -17v3a3 3 0 1 0 6 0v-3',
  basket: 'M10 14a2 2 0 1 0 4 0a2 2 0 0 0 -4 0 M5.001 8h13.999a2 2 0 0 1 1.977 2.304l-1.255 7.152a3 3 0 0 1 -2.966 2.544h-9.512a3 3 0 0 1 -2.965 -2.544l-1.255 -7.152a2 2 0 0 1 1.977 -2.304z M17 10l-2 -6 M7 10l2 -6',
  home: 'M5 12l-2 0l9 -9l9 9l-2 0 M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7 M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6',
  car: 'M7 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M17 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M5 17h-2v-6l2 -5h9l4 5h1a2 2 0 0 1 2 2v4h-2m-4 0h-6m-6 -6h15m-6 0v-5',
  'device-mobile': 'M6 5a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2v-14z M11 4h2 M12 17v.01',
  pill: 'M4.5 12.5l8 -8a4.94 4.94 0 0 1 7 7l-8 8a4.94 4.94 0 0 1 -7 -7 M8.5 8.5l7 7',
  school: 'M22 9l-10 -4l-10 4l10 4l10 -4v6 M6 10.6v5.4a6 3 0 0 0 12 0v-5.4',
  shirt: 'M15 4l6 2v5h-3v8a1 1 0 0 1 -1 1h-10a1 1 0 0 1 -1 -1v-8h-3v-5l6 -2a3 3 0 0 0 6 0',
  plane: 'M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2 -7h-4l-2 2h-3l2 -4l-2 -4h3l2 2h4l-2 -7h3z',
  gift: 'M3 8m0 1a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1z M12 8l0 13 M19 12v7a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-7 M7.5 8a2.5 2.5 0 0 1 0 -5a4.8 8 0 0 1 4.5 5a4.8 8 0 0 1 4.5 -5a2.5 2.5 0 0 1 0 5',
  dots: 'M5 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0 M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0 M19 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
  tag: 'M7.5 7.5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0 M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592 -5.592a2.41 2.41 0 0 0 0 -3.408l-7.71 -7.71a2 2 0 0 0 -1.414 -.586h-5.172a3 3 0 0 0 -3 3z',
}));

const number = new Intl.NumberFormat('ko-KR');
const won = amount => number.format(amount) + '원';
const weekdays = '일월화수목금토';
const lastCategoryKey = 'ledger-last-category';
const storageError = '이 기기에 저장 공간이 부족합니다';

function todayDate() {
  const now = new Date();
  return [String(now.getFullYear()).padStart(4, '0'), now.getMonth() + 1, now.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

function moveMonth(month, delta) {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, monthNumber - 1 + delta, 1);
  return [String(date.getUTCFullYear()).padStart(4, '0'), String(date.getUTCMonth() + 1).padStart(2, '0')].join('-');
}

function dayLabel(date) {
  const [, month, day] = date.split('-').map(Number);
  return `${month}월 ${day}일 ${weekdays[new Date(date + 'T00:00:00Z').getUTCDay()]}`;
}

function comparisonLabel({ basis, hasBasis, diff }) {
  const period = basis === 'same-period' ? '지난달 같은 기간' : '지난달';
  if (!hasBasis) return period + ' 기록이 없습니다';
  if (!diff) return period + '과 같습니다';
  return `${period}보다 ${won(Math.abs(diff))} ${diff > 0 ? '늘었습니다' : '줄었습니다'}`;
}

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(text, click, className = 'btn btn-outline-secondary') {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', click);
  return node;
}

function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  for (const [key, value] of Object.entries({
    viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none',
    stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round',
    'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) svg.setAttribute(key, value);
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', iconPaths.get(name) ?? iconPaths.get('tag'));
  svg.append(path);
  return svg;
}

function categoryLabel({ name, icon: symbol }) {
  const label = element('span', 'ledger-category-label');
  label.append(icon(symbol), element('span', '', name));
  return label;
}

function card(title) {
  const section = element('section', 'card card-body ledger-card');
  section.append(element('h2', 'h3', title));
  return section;
}

function dialog(id) {
  const node = element('dialog', 'ledger-dialog');
  const title = element('h2', 'h3 m-0');
  title.id = id;
  node.setAttribute('aria-labelledby', id);
  const header = element('header', 'ledger-dialog-header');
  header.append(title, button('닫기', () => node.close(), 'btn btn-sm btn-outline-secondary'));
  node.append(header);
  document.body.append(node);
  return { node, title, header };
}

function orderedCategories(categories) {
  return [...categories].sort((a, b) => a.sort - b.sort);
}

export function createLedgerView({ getStore, notify, onDialogClose }) {
  let month = todayDate().slice(0, 7);
  let filter = null;
  let entryDialog;
  let categoryDialog;
  let shortcutOpened = false;
  let renderedStore = null;
  const reportedErrors = new Set();

  function closeDialog() {
    if (entryDialog?.node.open) entryDialog.node.close();
    if (categoryDialog?.node.open) categoryDialog.node.close();
    shortcutOpened = false;
  }

  function write(store, status, operation) {
    status.textContent = '';
    if (store !== getStore()) return false;
    try {
      operation();
      return true;
    } catch {
      status.textContent = storageError;
      notify(storageError, true);
      return false;
    }
  }

  function openEntry(store, entry) {
    if (!entryDialog) {
      entryDialog = dialog('ledger-entry-title');
      entryDialog.node.addEventListener('close', () => onDialogClose?.());
    }
    const { node, title, header } = entryDialog;
    if (node.open) return;
    title.textContent = entry ? '지출 수정' : '지출 기록';
    const categories = orderedCategories(store.snapshot().categories);
    const visible = categories.filter(category => !category.hidden || category.id === UNCATEGORIZED);
    let lastCategory;
    try {
      lastCategory = localStorage.getItem(lastCategoryKey);
    } catch {
      // The preference is optional.
    }
    let selected = entry
      ? categoryById(categories, entry.category).id
      : categoryById(visible, lastCategory).id;
    const form = element('form', 'ledger-dialog-form');
    const amountField = element('label', 'ledger-amount');
    const amount = element('input', 'form-control');
    amount.type = 'text';
    amount.inputMode = 'numeric';
    amount.placeholder = '0';
    amount.autofocus = true;
    amount.setAttribute('aria-label', '금액 (원)');
    amount.value = entry ? formatAmountInput(String(entry.amount)) : '';
    amountField.append(amount, element('span', '', '원'));

    const chips = element('div', 'ledger-chips');
    const date = element('input', 'form-control ledger-date');
    date.type = 'date';
    date.required = true;
    date.max = todayDate();
    date.value = entry?.date ?? date.max;
    date.setAttribute('aria-label', '지출 날짜');
    const chosen = element('span', 'ledger-choice');
    chips.append(date, chosen);

    const choices = element('div', 'ledger-choices');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', '분류');
    const categoryButtons = visible.map(category => {
      const control = button('', () => {
        selected = category.id;
        updateCategory();
      }, 'btn btn-outline-secondary ledger-choice-button');
      control.append(categoryLabel(category));
      choices.append(control);
      return [category.id, control];
    });
    function updateCategory() {
      chosen.replaceChildren(categoryLabel(categoryById(categories, selected)));
      for (const [id, control] of categoryButtons) {
        control.setAttribute('aria-pressed', String(id === selected));
      }
    }
    updateCategory();

    const memo = element('input', 'form-control');
    memo.setAttribute('aria-label', '메모');
    memo.placeholder = '메모 (선택)';
    memo.maxLength = 100;
    memo.value = entry?.memo ?? '';
    const status = element('p', 'ledger-dialog-status text-danger');
    status.setAttribute('role', 'status');
    const save = element('button', 'btn btn-primary w-100', '저장');
    save.type = 'submit';
    function updateAmount() {
      amount.value = formatAmountInput(amount.value);
      save.disabled = parseAmount(amount.value) === null;
    }
    updateAmount();
    amount.addEventListener('input', updateAmount);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const updated = {
        id: entry?.id ?? newId(), amount: parseAmount(amount.value),
        date: date.value, category: selected, memo: memo.value,
      };
      if (date.value > todayDate() || !date.checkValidity() || !validEntry(updated)) return;
      if (!write(store, status, () => store.saveEntry(updated))) return;
      try {
        localStorage.setItem(lastCategoryKey, selected);
      } catch {
        // A saved entry does not depend on persisting the preference.
      }
      node.close();
    });

    form.append(amountField, chips, choices, memo, status, save);
    if (entry) {
      form.append(button('삭제', () => {
        if (window.confirm('이 지출 기록을 삭제할까요?')
            && write(store, status, () => store.deleteEntry(entry.id))) node.close();
      }, 'btn btn-outline-danger w-100'));
    }
    node.replaceChildren(header, form);
    node.showModal();
    amount.focus();
  }

  function openCategories(store) {
    categoryDialog ??= dialog('ledger-category-title');
    const { node, title, header } = categoryDialog;
    title.textContent = '분류 관리';
    const list = element('div', 'ledger-dialog-form');
    const status = element('p', 'ledger-dialog-status text-danger');
    status.setAttribute('role', 'status');

    function categoryForm(category) {
      const form = element('form', 'ledger-category-form');
      const name = element('input', 'form-control');
      name.value = category?.name ?? '';
      name.placeholder = '새 분류 이름';
      name.setAttribute('aria-label', category ? '분류 이름' : '새 분류 이름');
      const hidden = element('input', 'form-check-input');
      hidden.type = 'checkbox';
      hidden.checked = Boolean(category?.hidden) && category.id !== UNCATEGORIZED;
      hidden.disabled = category?.id === UNCATEGORIZED;
      if (category) {
        const label = element('label', 'ledger-hide-category');
        label.append(hidden, element('span', '', '숨기기'));
        form.append(name, label);
      } else {
        form.append(name);
      }

      const save = element('button', 'btn btn-outline-primary', category ? '저장' : '추가');
      save.type = 'submit';
      form.append(save);
      name.addEventListener('input', () => {
        name.setCustomValidity('');
        name.removeAttribute('aria-invalid');
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        const validName = validCategoryName(name.value);
        if (validName === null) {
          name.setAttribute('aria-invalid', 'true');
          name.setCustomValidity('분류 이름을 1~20자로 입력하세요.');
          name.reportValidity();
          return;
        }
        const updated = category
          ? { id: category.id, name: validName, icon: category.icon, sort: category.sort, hidden: hidden.checked }
          : makeCategory(store.snapshot().categories, validName);
        if (!write(store, status, () => store.saveCategory(updated))) return;
        if (category) {
          name.value = validName;
        } else {
          list.insertBefore(categoryForm(updated), form);
          name.value = '';
        }
      });
      return form;
    }

    list.append(...orderedCategories(store.snapshot().categories).map(categoryForm), categoryForm(), status);
    node.replaceChildren(header, list);
    node.showModal();
  }

  function render(container, { openNew = false } = {}) {
    const store = getStore();
    if (store !== renderedStore) {
      closeDialog();
      reportedErrors.clear();
      renderedStore = store;
    }
    if (!openNew) shortcutOpened = false;
    if (!store) {
      container.replaceChildren(element('p', 'text-secondary', '가계부를 불러오는 중입니다.'));
      return;
    }
    const snapshot = store.snapshot();
    if (snapshot.error && !reportedErrors.has(snapshot.error)) {
      reportedErrors.add(snapshot.error);
      notify(snapshot.error, true);
      const activeDialog = [entryDialog, categoryDialog].find(item => item?.node.open);
      if (activeDialog) activeDialog.node.querySelector('.ledger-dialog-status').textContent = snapshot.error;
    }

    const today = todayDate();
    const currentMonth = today.slice(0, 7);
    if (month > currentMonth) month = currentMonth;
    const redraw = () => render(container, { openNew });
    const changeMonth = delta => {
      month = moveMonth(month, delta);
      filter = null;
      redraw();
    };
    const [year, monthNumber] = month.split('-').map(Number);
    const header = element('header', 'ledger-header');
    const title = element('div', 'ledger-title');
    const monthNav = element('div', 'ledger-month');
    const previous = button('‹', () => changeMonth(-1), 'btn btn-outline-secondary');
    previous.setAttribute('aria-label', '이전 달');
    previous.disabled = month === '0001-01';
    const next = button('›', () => changeMonth(1), 'btn btn-outline-secondary');
    next.setAttribute('aria-label', '다음 달');
    next.disabled = month >= currentMonth;
    monthNav.append(previous, element('strong', '', `${year}년 ${monthNumber}월`), next);
    title.append(element('h1', 'h2 m-0', '가계부'), monthNav);
    const actions = element('div', 'ledger-actions');
    actions.append(
      button('분류 관리', () => openCategories(store), 'btn btn-link ledger-manage'),
      button('+ 지출 기록', () => openEntry(store), 'btn btn-primary ledger-add'),
    );
    header.append(title, actions);

    const summary = monthSummary({ ...snapshot, month, today, filter });
    const totals = card('총지출');
    totals.append(element('strong', 'ledger-total', won(summary.total)),
      element('p', summary.comparison.diff > 0 && summary.comparison.hasBasis
        ? 'ledger-increase mb-0' : 'text-secondary mb-0', comparisonLabel(summary.comparison)));
    const categories = card('분류별 지출');
    for (const category of summary.categories) {
      const control = button('', () => {
        filter = filter === category.id ? null : category.id;
        redraw();
      }, 'ledger-category');
      control.setAttribute('aria-pressed', String(filter === category.id));
      const caption = element('span', 'ledger-category-caption');
      caption.append(categoryLabel(category), element('strong', 'num', won(category.amount)),
        element('span', 'text-secondary num', category.percent + '%'));
      const progress = element('span', 'progress');
      progress.setAttribute('aria-hidden', 'true');
      const bar = element('span', 'progress-bar');
      bar.style.width = category.ratio * 100 + '%';
      progress.append(bar);
      control.append(caption, progress);
      categories.append(control);
    }
    if (!summary.categories.length) categories.append(element('p', 'text-secondary mb-0', '표시할 분류별 지출이 없습니다.'));
    if (filter) categories.append(button('전체 보기', () => {
      filter = null;
      redraw();
    }, 'btn btn-link align-self-start px-0'));

    const history = card('내역');
    for (const day of summary.days) {
      const group = element('section', 'ledger-day');
      const dayHeading = element('h3', 'ledger-day-heading');
      dayHeading.append(element('span', '', dayLabel(day.date)), element('span', 'num', won(day.total)));
      group.append(dayHeading);
      for (const entry of day.entries) {
        const row = button('', () => openEntry(store, entry), 'ledger-entry');
        row.append(categoryLabel(categoryById(snapshot.categories, entry.category)),
          element('span', 'ledger-memo text-secondary', entry.memo),
          element('strong', 'num', won(entry.amount)));
        group.append(row);
      }
      history.append(group);
    }
    if (!summary.days.length) history.append(element('p', 'text-secondary mb-0',
      summary.total ? '이 분류의 지출이 없습니다' : '이 달에 기록한 지출이 없습니다'));

    const overview = element('div', 'ledger-overview');
    overview.append(totals, categories);
    const columns = element('div', 'ledger-columns');
    columns.append(overview, history);
    const screen = element('div', 'ledger-screen');
    screen.append(header);
    if (snapshot.pendingCount) screen.append(element('p', 'small text-secondary',
      `서버에 올라가지 않은 지출 ${snapshot.pendingCount}건`));
    screen.append(columns);
    container.replaceChildren(screen);
    if (openNew && !shortcutOpened) {
      shortcutOpened = true;
      openEntry(store);
    }
  }

  return { render, closeDialog };
}

