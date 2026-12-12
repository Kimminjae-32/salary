export const UNCATEGORIZED = 'uncategorized00';

export const DEFAULT_CATEGORIES = [
  ['catgroceries000', '장보기·식재료', 'shopping-cart'],
  ['catdining000000', '외식·배달·카페', 'tools-kitchen-2'],
  ['cathousehold000', '생활용품', 'basket'],
  ['cathousing00000', '주거·관리비·공과금', 'home'],
  ['cattransport000', '교통·차량', 'car'],
  ['catphone0000000', '통신·구독', 'device-mobile'],
  ['cathealth000000', '의료·건강', 'pill'],
  ['cateducation000', '교육·육아', 'school'],
  ['catclothing0000', '의류·미용', 'shirt'],
  ['catleisure00000', '여가·여행', 'plane'],
  ['catgift00000000', '경조사·선물', 'gift'],
  ['catetc000000000', '기타', 'dots'],
  [UNCATEGORIZED, '미분류', 'tag'],
].map(([id, name, icon], sort) => ({ id, name, icon, hidden: false, sort }));

const idCharacters = 'abcdefghijklmnopqrstuvwxyz0123456789';
const uncategorized = DEFAULT_CATEGORIES.at(-1);

export function newId(fill = bytes => crypto.getRandomValues(bytes)) {
  const bytes = new Uint8Array(15);
  fill(bytes);
  return Array.from(bytes, byte => idCharacters[byte % idCharacters.length]).join('');
}

function validAmount(amount) {
  return Number.isInteger(amount) && amount >= 1 && amount <= 100000000;
}

export function parseAmount(text) {
  const digits = text.replace(/[,\s]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const amount = Number(digits);
  return validAmount(amount) ? amount : null;
}

export function formatAmountInput(text) {
  const digits = text.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 9);
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function validId(id) {
  return typeof id === 'string' && id.length === 15 && !/[^a-z0-9]/.test(id);
}

function lastDayOfMonth(year, month) {
  // A 400-year shift preserves leap years and avoids Date.UTC's 1900 offset.
  const utcYear = year < 100 ? year + 400 : year;
  return new Date(Date.UTC(utcYear, month, 0)).getUTCDate();
}

function validDate(date) {
  if (typeof date !== 'string' || date.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }
  const [year, month, day] = date.split('-').map(Number);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= lastDayOfMonth(year, month);
}

export function validEntry(entry) {
  return Boolean(entry && validId(entry.id) && validDate(entry.date) && validAmount(entry.amount)
    && typeof entry.category === 'string' && entry.category.length > 0
    && typeof entry.memo === 'string' && entry.memo.length <= 100);
}

export function validCategoryName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  return trimmed.length >= 1 && trimmed.length <= 20 ? trimmed : null;
}

export function makeCategory(categories, name, id = newId()) {
  const lastSort = categories.length ? Math.max(...categories.map(category => category.sort)) : -1;
  return { id, name: validCategoryName(name), icon: 'tag', hidden: false, sort: lastSort + 1 };
}

export function categoryById(categories, id) {
  return categories.find(category => category.id === id) ?? uncategorized;
}

export function monthSummary({ entries, categories, month, today, filter = null }) {
  const [year, monthNumber] = month.split('-').map(Number);
  const previousYear = monthNumber === 1 ? year - 1 : year;
  const previousMonth = monthNumber === 1 ? 12 : monthNumber - 1;
  const samePeriod = today.slice(0, 7) === month;
  const lastDay = lastDayOfMonth(previousYear, previousMonth);
  const cutoff = samePeriod ? Math.min(Number(today.slice(8)), lastDay) : lastDay;
  const previousPrefix = String(previousYear).padStart(4, '0') + '-' + String(previousMonth).padStart(2, '0');
  const categoryTotals = new Map();
  const dailyEntries = new Map();
  let total = 0;
  let previousTotal = 0;

  for (const entry of entries) {
    const entryMonth = entry.date.slice(0, 7);
    if (entryMonth === previousPrefix && Number(entry.date.slice(8)) <= cutoff) {
      previousTotal += entry.amount;
    }
    if (entryMonth !== month) continue;

    total += entry.amount;
    const { id, name, icon } = categoryById(categories, entry.category);
    if (!categoryTotals.has(id)) categoryTotals.set(id, { id, name, icon, amount: 0 });
    categoryTotals.get(id).amount += entry.amount;

    if (filter !== null && filter !== id) continue;
    if (!dailyEntries.has(entry.date)) {
      dailyEntries.set(entry.date, { date: entry.date, total: 0, entries: [] });
    }
    const day = dailyEntries.get(entry.date);
    day.total += entry.amount;
    day.entries.push(entry);
  }

  const days = [...dailyEntries.values()].sort((a, b) => b.date.localeCompare(a.date));
  for (const day of days) {
    day.entries.sort((a, b) => {
      if (!a.created || !b.created) return Number(Boolean(a.created)) - Number(Boolean(b.created));
      return b.created.localeCompare(a.created);
    });
  }
  return {
    total,
    comparison: {
      basis: samePeriod ? 'same-period' : 'month',
      previousTotal,
      diff: total - previousTotal,
      hasBasis: previousTotal > 0,
    },
    categories: [...categoryTotals.values()]
      .sort((a, b) => b.amount - a.amount)
      .map(category => ({
        ...category,
        percent: Math.round(category.amount / total * 100),
        ratio: category.amount / total,
      })),
    days,
  };
}

export function queueOp(pending, op) {
  return { ...pending, [op.collection + ':' + op.id]: op };
}

export function mergePending(items, pending, collection) {
  const merged = new Map(items.map(item => [item.id, item]));
  for (const operation of Object.values(pending)) {
    if (operation.collection !== collection) continue;
    if (operation.op === 'delete') merged.delete(operation.id);
    else if (operation.op === 'upsert') merged.set(operation.id, operation.data);
  }
  return [...merged.values()];
}

// Server records carry PocketBase metadata; backups and imports keep only ledger fields.
const entryFields = ({ id, date, amount, category, memo }) => ({ id, date, amount, category, memo });
const categoryFields = ({ id, name, icon, hidden, sort }) => ({ id, name, icon, hidden, sort });

export function serializeLedger({ categories, entries }, now = new Date().toISOString()) {
  return JSON.stringify({
    kind: 'ledger',
    version: 1,
    exportedAt: now,
    categories: categories.map(categoryFields),
    entries: entries.map(entryFields),
  });
}

function validCategory(category) {
  return Boolean(category && validId(category.id) && validCategoryName(category.name) !== null
    && typeof category.icon === 'string' && category.icon.trim().length > 0
    && typeof category.hidden === 'boolean' && Number.isFinite(category.sort)
    && (category.id !== UNCATEGORIZED || !category.hidden));
}

function validRecords(records, validate) {
  return Array.isArray(records) && records.every(validate)
    && new Set(records.map(record => record.id)).size === records.length;
}

export function parseLedger(text) {
  const error = '잘못된 가계부 백업 파일입니다';
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error(error);
  }
  if (backup?.kind !== 'ledger' || backup.version !== 1
    || !validRecords(backup.categories, validCategory) || !validRecords(backup.entries, validEntry)) {
    throw new Error(error);
  }
  return { categories: backup.categories.map(categoryFields), entries: backup.entries.map(entryFields) };
}

export function importOps(current, incoming) {
  const incomingIds = new Set(incoming.entries.map(entry => entry.id));
  return [
    ...incoming.categories.map(data => ({ collection: 'ledger_categories', id: data.id, op: 'upsert', data })),
    ...incoming.entries.map(data => ({ collection: 'ledger_entries', id: data.id, op: 'upsert', data })),
    ...current.entries.filter(entry => !incomingIds.has(entry.id))
      .map(({ id }) => ({ collection: 'ledger_entries', id, op: 'delete' })),
  ];
}
