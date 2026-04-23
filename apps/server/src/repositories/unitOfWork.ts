import type { Db } from './sqlite/db';

export interface UnitOfWork {
  run<T>(fn: (tx: Db) => T): T;
}

export class SqliteUnitOfWork implements UnitOfWork {
  constructor(private readonly db: Db) {}

  run<T>(fn: (tx: Db) => T): T {
    const txn = this.db.transaction(fn);
    return txn(this.db);
  }
}
