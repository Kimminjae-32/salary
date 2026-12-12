migrate(app => {
  const signedIn = '@request.auth.id != ""';
  const payroll = new Collection({
    type: 'base',
    name: 'payroll',
    listRule: signedIn,
    viewRule: signedIn,
    updateRule: signedIn,
    createRule: null,
    deleteRule: null,
    fields: [
      { name: 'state', type: 'json', required: true },
      { name: 'version', type: 'number', onlyInt: true, min: 0 },
      { name: 'updated_by', type: 'text' },
    ],
  });
  app.save(payroll);
  const record = new Record(payroll);
  record.id = 'main0000000000a';
  record.set('state', { version: 1, employees: [], drafts: {}, months: {} });
  record.set('version', 0);
  record.set('updated_by', '');
  app.save(record);

  const users = app.findCollectionByNameOrId('users');
  users.createRule = null;
  users.fields.add(new TextField({ name: 'username', required: true }));
  users.addIndex('idx_users_username', true, 'username', '');
  users.passwordAuth = { enabled: true, identityFields: ['username', 'email'] };
  app.save(users);

  const settings = app.settings();
  settings.backups.cron = '0 4 * * *';
  settings.backups.cronMaxKeep = 7;
  app.save(settings);
});
