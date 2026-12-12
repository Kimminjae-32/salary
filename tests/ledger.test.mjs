import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNCATEGORIZED, DEFAULT_CATEGORIES, newId, parseAmount, formatAmountInput,
  validEntry, validCategoryName, makeCategory, categoryById, monthSummary,
  queueOp, mergePending, serializeLedger, parseLedger, importOps,
} from '../js/ledger.js';

const groceries = 'catgroceries000';
const transport = 'cattransport000';
const dining = 'catdining000000';

function entry(number, date, amount, category = groceries) {
  return { id: String(number).padStart(15, '0'), date, amount, category, memo: '' };
}

test('generates a 15-character record id with injectable randomness', () => {
  assert.match(newId(), /^[a-z0-9]{15}$/);
  const fill = bytes => bytes.fill(42);
  assert.match(newId(fill), /^[a-z0-9]{15}$/);
  assert.equal(newId(fill), newId(fill));
});

test('parses whole won within the allowed range', () => {
  assert.equal(parseAmount('12,000'), 12000);
  assert.equal(parseAmount(' 5000 '), 5000);
  assert.equal(parseAmount('100,000,000'), 100000000);
  for (const value of ['0', '', '-1', '1.5', '100000001']) {
    assert.equal(parseAmount(value), null);
  }
});

test('formats amount input with up to nine digits', () => {
  assert.equal(formatAmountInput('0012a345'), '12,345');
  assert.equal(formatAmountInput(''), '');
  assert.equal(formatAmountInput('1234567890'), '123,456,789');
});

test('validates ledger entries and calendar dates', () => {
  const valid = entry(1, '2026-02-28', 5000);
  assert.equal(validEntry(valid), true);
  assert.equal(validEntry({ ...valid, date: '2024-02-29' }), true);
  for (const patch of [
    { id: valid.id + '\n' }, { date: '2026-02-30' }, { date: valid.date + '\n' },
    { amount: 0 }, { amount: 1.5 }, { amount: '5000' },
    { category: '' }, { memo: '가'.repeat(101) },
  ]) {
    assert.equal(validEntry({ ...valid, ...patch }), false);
  }
});

test('validates category names, appends categories and falls back to uncategorized', () => {
  assert.equal(validCategoryName('  간식 '), '간식');
  assert.equal(validCategoryName(''), null);
  assert.equal(validCategoryName('가'.repeat(21)), null);
  const id = 'snacks000000000';
  assert.deepEqual(makeCategory(DEFAULT_CATEGORIES, '  간식 ', id), {
    id, name: '간식', icon: 'tag', hidden: false, sort: 13,
  });
  assert.equal(categoryById(DEFAULT_CATEGORIES, 'nope').id, UNCATEGORIZED);
});

test('summarizes the month and filters only the daily details', () => {
  const options = {
    categories: DEFAULT_CATEGORIES, month: '2026-12', today: '2026-12-12',
    entries: [
      entry(1, '2026-12-12', 54300),
      entry(2, '2026-12-12', 38000, transport),
      entry(3, '2026-12-11', 23500, dining),
      entry(4, '2026-11-01', 10000),
      entry(5, '2026-11-12', 20000),
      entry(6, '2026-11-13', 99999),
    ],
  };
  const summary = monthSummary(options);
  assert.equal(summary.total, 115800);
  assert.deepEqual(summary.comparison, {
    basis: 'same-period', previousTotal: 30000, diff: 85800, hasBasis: true,
  });
  assert.deepEqual(summary.categories[0], {
    id: groceries, name: '장보기·식재료', icon: 'shopping-cart',
    amount: 54300, percent: 47, ratio: 54300 / 115800,
  });
  assert.deepEqual(summary.days.map(({ date, total }) => [date, total]), [
    ['2026-12-12', 92300], ['2026-12-11', 23500],
  ]);
  const filtered = monthSummary({ ...options, filter: transport });
  assert.equal(filtered.total, 115800);
  assert.deepEqual(filtered.categories, summary.categories);
  assert.deepEqual(filtered.days, [
    { date: '2026-12-12', total: 38000, entries: [options.entries[1]] },
  ]);
});

test('sorts unsynced entries first and groups unknown categories as uncategorized', () => {
  const date = '2026-12-12';
  const older = { ...entry(1, date, 100), created: '2026-12-12 01:00:00.000Z' };
  const newer = { ...entry(2, date, 200), created: '2026-12-12 02:00:00.000Z' };
  const unsynced = entry(3, date, 300, 'unknown');
  const options = {
    entries: [older, newer, unsynced], categories: DEFAULT_CATEGORIES,
    month: '2026-12', today: date,
  };
  const { days, categories } = monthSummary(options);
  assert.deepEqual(days[0].entries, [unsynced, newer, older]);
  assert.equal(categories.find(category => category.id === UNCATEGORIZED).amount, 300);
  assert.deepEqual(monthSummary({ ...options, filter: UNCATEGORIZED }).days[0].entries, [unsynced]);
});

test('comparison crosses year and clamps to month end', () => {
  const options = {
    categories: DEFAULT_CATEGORIES,
    entries: [
      entry(1, '2026-12-01', 100), entry(2, '2026-12-05', 200),
      entry(3, '2026-12-06', 400), entry(4, '2026-02-28', 800),
      entry(5, '2026-10-31', 1600),
    ],
  };
  for (const [month, today, basis, previousTotal] of [
    ['2027-01', '2027-01-05', 'same-period', 300],
    ['2026-03', '2026-03-31', 'same-period', 800],
    ['2026-11', '2026-12-12', 'month', 1600],
  ]) {
    const result = monthSummary({ ...options, month, today });
    assert.equal(result.comparison.basis, basis);
    assert.equal(result.comparison.previousTotal, previousTotal);
  }
  const result = monthSummary({ ...options, month: '2026-02', today: '2026-12-12' });
  assert.equal(result.comparison.hasBasis, false);
});

test('queues the last operation per record and merges only the requested collection', () => {
  const collection = 'ledger_entries';
  const saved = entry(1, '2026-12-12', 100);
  const edited = { ...saved, amount: 200 };
  const added = entry(2, saved.date, 300);
  const upsert = data => ({ collection, id: data.id, op: 'upsert', data });
  const first = queueOp({}, upsert(saved));
  const second = queueOp(first, upsert(edited));
  assert.deepEqual(first, { [`${collection}:${saved.id}`]: upsert(saved) });
  assert.deepEqual(mergePending([saved], second, collection), [edited]);
  let pending = queueOp(second, { collection, id: saved.id, op: 'delete' });
  pending = queueOp(pending, upsert(added));
  pending = queueOp(pending, { collection: 'ledger_categories', id: added.id, op: 'delete' });
  assert.deepEqual(mergePending([saved], pending, collection), [added]);
});

test('round-trips ledger backups and omits entry metadata', () => {
  const saved = entry(1, '2026-12-12', 100);
  const backup = { categories: DEFAULT_CATEGORIES, entries: [saved] };
  const exportedAt = '2026-12-12T00:00:00.000Z';
  const text = serializeLedger({
    ...backup, entries: [{ ...saved, created: exportedAt, updated: exportedAt }],
  }, exportedAt);
  assert.deepEqual(JSON.parse(text), { kind: 'ledger', version: 1, exportedAt, ...backup });
  assert.deepEqual(parseLedger(text), backup);
});

test('backups keep only ledger fields of server records', () => {
  const meta = { collectionId: 'x', collectionName: 'ledger_categories', created: 'c', updated: 'u' };
  const saved = entry(1, '2026-12-12', 100);
  const text = serializeLedger({ categories: [{ ...DEFAULT_CATEGORIES[0], ...meta }], entries: [saved] }, 'now');
  assert.deepEqual(JSON.parse(text).categories, [DEFAULT_CATEGORIES[0]]);
  const handEdited = JSON.stringify({
    kind: 'ledger', version: 1,
    categories: [{ ...DEFAULT_CATEGORIES[0], ...meta }], entries: [{ ...saved, ...meta }],
  });
  assert.deepEqual(parseLedger(handEdited), { categories: [DEFAULT_CATEGORIES[0]], entries: [saved] });
});

test('rejects malformed, invalid and duplicate backup records', () => {
  const saved = entry(1, '2026-12-12', 100);
  const category = DEFAULT_CATEGORIES[0];
  const backup = { kind: 'ledger', version: 1, categories: [category], entries: [saved] };
  const error = { message: '잘못된 가계부 백업 파일입니다' };
  assert.throws(() => parseLedger('{'), error);
  for (const patch of [
    { kind: 'payroll' }, { version: 2 }, { entries: [saved, saved] },
    { entries: [{ ...saved, amount: 0 }] }, { categories: [category, category] },
    { categories: [{ ...category, name: ' ' }] },
    { categories: [{ ...DEFAULT_CATEGORIES.at(-1), hidden: true }] },
  ]) {
    assert.throws(() => parseLedger(JSON.stringify({ ...backup, ...patch })), error);
  }
});

test('imports all incoming records and deletes only missing entries', () => {
  const kept = entry(1, '2026-12-12', 100);
  const removed = entry(2, kept.date, 200);
  const added = entry(3, kept.date, 300);
  const category = { ...DEFAULT_CATEGORIES[0], name: '장보기' };
  const ops = importOps(
    { categories: DEFAULT_CATEGORIES, entries: [kept, removed] },
    { categories: [category], entries: [kept, added] },
  );
  assert.deepEqual(ops, [
    { collection: 'ledger_categories', id: category.id, op: 'upsert', data: category },
    { collection: 'ledger_entries', id: kept.id, op: 'upsert', data: kept },
    { collection: 'ledger_entries', id: added.id, op: 'upsert', data: added },
    { collection: 'ledger_entries', id: removed.id, op: 'delete' },
  ]);
});
