migrate(app => {
  const signedIn = '@request.auth.id != ""';
  const rules = {
    type: 'base',
    listRule: signedIn,
    viewRule: signedIn,
    createRule: signedIn,
    updateRule: signedIn,
  };
  const entries = new Collection({
    ...rules,
    name: 'ledger_entries',
    deleteRule: signedIn,
    fields: [
      { name: 'date', type: 'text', required: true, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      { name: 'amount', type: 'number', required: true, onlyInt: true, min: 1, max: 100000000 },
      { name: 'category', type: 'text', required: true },
      { name: 'memo', type: 'text', max: 100 },
      { name: 'created', type: 'autodate', onCreate: true },
      { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
    ],
  });
  const categories = new Collection({
    ...rules,
    name: 'ledger_categories',
    deleteRule: null,
    fields: [
      { name: 'name', type: 'text', required: true, max: 20 },
      { name: 'icon', type: 'text', required: true },
      { name: 'hidden', type: 'bool' },
      { name: 'sort', type: 'number' },
    ],
  });
  app.save(entries);
  app.save(categories);

  const defaults = [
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
    ['uncategorized00', '미분류', 'tag'],
  ];
  defaults.forEach(([id, name, icon], sort) => {
    const record = new Record(categories);
    record.id = id;
    record.set('name', name);
    record.set('icon', icon);
    record.set('hidden', false);
    record.set('sort', sort);
    app.save(record);
  });
}, app => {
  app.delete(app.findCollectionByNameOrId('ledger_entries'));
  app.delete(app.findCollectionByNameOrId('ledger_categories'));
});
