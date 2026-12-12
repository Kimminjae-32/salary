onRecordUpdateRequest(e => {
  const body = e.requestInfo().body;
  const app = e.app;
  // The request record was loaded before this hook. Read and save inside the same transaction.
  app.runInTransaction(txApp => {
    const current = txApp.findRecordById('payroll', e.record.original().id);
    const nextVersion = current.getInt('version') + 1;
    if (body.force !== true && body.version !== nextVersion) {
      throw new ApiError(409, 'Payroll version conflict.');
    }
    e.record.set('version', nextVersion);
    e.record.set('updated_by', e.auth.email());
    e.app = txApp;
    try {
      e.next();
    } finally {
      e.app = app;
    }
  });
}, 'payroll');
