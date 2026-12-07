import Database from "better-sqlite3";

type SqlValue = ArrayBuffer | string | number | null;
type Row = Record<string, SqlValue>;

/** Converts what Durable Object SQLite accepts into what better-sqlite3 binds. */
function toSqliteValue(value: unknown): unknown {
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (value instanceof ArrayBuffer) {
    return Buffer.from(value);
  }
  return value;
}

function fromSqliteRow(row: Record<string, unknown>): Row {
  const converted: Row = {};
  for (const [column, value] of Object.entries(row)) {
    converted[column] =
      value instanceof Uint8Array ? new Uint8Array(value).buffer : (value as SqlValue);
  }
  return converted;
}

/** The part of a Durable Object SQLite cursor Bookkeeping and Fragno's dialect read. */
class FakeSqlCursor<T extends Row> {
  readonly #rows: T[];
  readonly columnNames: string[];
  readonly rowsRead: number;
  readonly rowsWritten: number;

  constructor(rows: T[], columnNames: string[], rowsWritten: number) {
    this.#rows = rows;
    this.columnNames = columnNames;
    this.rowsRead = rows.length;
    this.rowsWritten = rowsWritten;
  }

  toArray(): T[] {
    return [...this.#rows];
  }

  one(): T {
    if (this.#rows.length !== 1) {
      throw new Error(`Expected exactly one row, got ${this.#rows.length}.`);
    }
    return this.#rows[0];
  }

  *raw<U extends SqlValue[]>(): IterableIterator<U> {
    for (const row of this.#rows) {
      yield this.columnNames.map((column) => row[column]) as U;
    }
  }

  [Symbol.iterator](): IterableIterator<T> {
    return this.#rows[Symbol.iterator]();
  }
}

/**
 * A Durable Object's state on in-memory SQLite: `storage.sql`, synchronous KV, transactions,
 * alarms, and `blockConcurrencyWhile`. Objects run their Cloudflare code unchanged.
 */
export class FakeDurableObjectState {
  readonly id: { name: string; toString(): string; equals(other: { name?: string }): boolean };
  readonly database = new Database(":memory:");
  readonly #kv = new Map<string, unknown>();
  #alarm: number | null = null;
  #savepoints = 0;
  // Asynchronous transactions run one at a time, as Durable Object storage runs them.
  #transactions: Promise<unknown> = Promise.resolve();
  readonly #pending = new Set<Promise<unknown>>();
  ready: Promise<void> = Promise.resolve();

  constructor(name: string) {
    // Fragno computes "now" in SQL; it must read the scenario's clock, as the code around it does.
    this.database.function("julianday", { deterministic: false }, (value: unknown) => {
      if (value !== "now") {
        throw new Error(
          `The fake Durable Object only supports julianday('now'), not ${String(value)}.`,
        );
      }
      // Half a millisecond keeps Fragno's cast back to milliseconds from truncating a float error.
      return (Date.now() + 0.5) / 86_400_000 + 2_440_587.5;
    });
    this.id = {
      name,
      toString: () => name,
      equals: (other) => other.name === name,
    };
  }

  readonly storage = {
    sql: {
      exec: <T extends Row>(query: string, ...bindings: unknown[]): FakeSqlCursor<T> =>
        this.#exec<T>(query, bindings),
    },
    kv: {
      get: (key: string): unknown => this.#kv.get(key),
      put: (key: string, value: unknown): void => {
        this.#kv.set(key, structuredClone(value));
      },
      delete: (key: string): boolean => this.#kv.delete(key),
    },
    transactionSync: <T>(closure: () => T): T => this.#savepoint(closure),
    transaction: <T>(closure: (transaction: { rollback(): void }) => Promise<T>): Promise<T> => {
      const running = this.#transactions.then(() => this.#transaction(closure));
      this.#transactions = running.catch(() => undefined);
      return running;
    },
    getAlarm: async (): Promise<number | null> => this.#alarm,
    setAlarm: async (scheduledTime: number | Date): Promise<void> => {
      const time = typeof scheduledTime === "number" ? scheduledTime : scheduledTime.getTime();
      // As Cloudflare refuses it.
      if (time <= 0) {
        throw new TypeError("setAlarm() cannot be called with an alarm time <= 0");
      }
      this.#alarm = time;
    },
    deleteAlarm: async (): Promise<void> => {
      this.#alarm = null;
    },
  };

  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    const running = callback();
    this.ready = running.then(() => undefined);
    return running;
  }

  waitUntil(promise: Promise<unknown>): void {
    const tracked = promise.finally(() => {
      this.#pending.delete(tracked);
    });
    this.#pending.add(tracked);
  }

  /** The alarm's time, if it is due at `now`; firing it is the runtime's job. */
  dueAlarm(now: number): number | null {
    return this.#alarm !== null && this.#alarm <= now ? this.#alarm : null;
  }

  clearAlarm(): void {
    this.#alarm = null;
  }

  async settle(): Promise<void> {
    await Promise.all(this.#pending);
  }

  #exec<T extends Row>(query: string, bindings: unknown[]): FakeSqlCursor<T> {
    let statement: Database.Statement;
    try {
      statement = this.database.prepare(query);
    } catch (error) {
      // Durable Object SQLite runs a script of several statements when it has no bindings.
      if (
        bindings.length === 0 &&
        error instanceof Error &&
        error.message.includes("more than one statement")
      ) {
        this.database.exec(query);
        return new FakeSqlCursor<T>([], [], 0);
      }
      throw error;
    }
    const values = bindings.map(toSqliteValue);
    if (!statement.reader) {
      const { changes } = statement.run(...values);
      return new FakeSqlCursor<T>([], [], changes);
    }
    const rows = (statement.all(...values) as Record<string, unknown>[]).map(fromSqliteRow) as T[];
    const changes = statement.readonly
      ? 0
      : (this.database.prepare("SELECT changes() AS changes").get() as { changes: number }).changes;
    return new FakeSqlCursor<T>(
      rows,
      statement.columns().map(({ name }) => name),
      changes,
    );
  }

  async #transaction<T>(closure: (transaction: { rollback(): void }) => Promise<T>): Promise<T> {
    const name = this.#beginSavepoint();
    let rolledBack = false;
    try {
      const result = await closure({
        rollback: () => {
          rolledBack = true;
        },
      });
      if (rolledBack) {
        this.#rollbackSavepoint(name);
      } else {
        this.database.exec(`RELEASE ${name}`);
      }
      return result;
    } catch (error) {
      this.#rollbackSavepoint(name);
      throw error;
    }
  }

  #beginSavepoint(): string {
    const name = `fake_do_${++this.#savepoints}`;
    this.database.exec(`SAVEPOINT ${name}`);
    return name;
  }

  #rollbackSavepoint(name: string): void {
    this.database.exec(`ROLLBACK TO ${name}`);
    this.database.exec(`RELEASE ${name}`);
  }

  #savepoint<T>(closure: () => T): T {
    const name = this.#beginSavepoint();
    try {
      const result = closure();
      this.database.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      this.#rollbackSavepoint(name);
      throw error;
    }
  }
}

/** What crosses Durable Object RPC: a thrown error keeps only its name and message. */
function rpcError(error: unknown): Error {
  if (!(error instanceof Error)) {
    return new Error(String(error));
  }
  const crossed = new Error(error.message);
  crossed.name = error.name;
  return crossed;
}

type DurableObjectClass<TObject, TEnv> = new (state: never, env: TEnv) => TObject;

/**
 * One binding's objects, each created on first use by name. Calls wait for the object's
 * `blockConcurrencyWhile`, and arguments and results are copied as RPC copies them, so code that
 * relies on sharing objects or on error classes fails here as it would in Cloudflare.
 */
export class FakeDurableObjectNamespace<TObject extends object, TEnv> {
  readonly #objectClass: DurableObjectClass<TObject, TEnv>;
  readonly #env: TEnv;
  readonly #objects = new Map<string, { state: FakeDurableObjectState; object: TObject }>();
  readonly #failing = new Set<string>();
  readonly #beforeNextCall = new Map<string, () => Promise<void>>();
  /** What happens once `remaining` more calls reached the binding's objects, before the next. */
  #afterCalls: { remaining: number; happen: () => Promise<void> } | null = null;
  /** Whether an object's alarm due once a call to it ends fires before the call returns. */
  readonly #runDueAlarmsAfterCalls: boolean;

  constructor(
    objectClass: DurableObjectClass<TObject, TEnv>,
    env: TEnv,
    options: { runDueAlarmsAfterCalls: boolean } = { runDueAlarmsAfterCalls: false },
  ) {
    this.#objectClass = objectClass;
    this.#env = env;
    this.#runDueAlarmsAfterCalls = options.runDueAlarmsAfterCalls;
  }

  getByName(name: string): TObject {
    let entry = this.#objects.get(name);
    if (!entry) {
      const state = new FakeDurableObjectState(name);
      entry = { state, object: new this.#objectClass(state as never, this.#env) };
      this.#objects.set(name, entry);
    }
    return this.#stub(entry);
  }

  /**
   * Starts every object again on its storage, as a deploy does: what it kept in memory is gone, and
   * its constructor runs again.
   */
  restart(): void {
    for (const entry of this.#objects.values()) {
      entry.object = new this.#objectClass(entry.state as never, this.#env);
    }
  }

  /** Every object created so far, for the runtime to fire alarms and await background work. */
  entries(): { state: FakeDurableObjectState; object: TObject }[] {
    return [...this.#objects.values()];
  }

  /**
   * Calls to `method`, on any of the binding's objects, fail before reaching it, until the returned
   * function is called.
   */
  failCalls(method: string): () => void {
    this.#failing.add(method);
    return () => {
      this.#failing.delete(method);
    };
  }

  /** `happen` runs before the next call to `method`, on any of the binding's objects, reaches it. */
  beforeNextCall(method: string, happen: () => Promise<void>): void {
    this.#beforeNextCall.set(method, happen);
  }

  /**
   * `happen` runs once `count` more calls, to any method of the binding's objects, reached them,
   * before the next one does; its own calls do not count. Returns what cancels it.
   */
  afterCalls(count: number, happen: () => Promise<void>): () => void {
    const pending = { remaining: count, happen };
    this.#afterCalls = pending;
    return () => {
      if (this.#afterCalls === pending) {
        this.#afterCalls = null;
      }
    };
  }

  /** The call `afterCalls` waits for to happen before, if this is it. */
  #takeAfterCalls(): (() => Promise<void>) | null {
    const pending = this.#afterCalls;
    if (pending === null) {
      return null;
    }
    if (pending.remaining > 0) {
      pending.remaining -= 1;
      return null;
    }
    this.#afterCalls = null;
    return pending.happen;
  }

  /** Fires the alarms due at `now`, each cleared first, as the runtime does. */
  async runDueAlarms(now: number): Promise<void> {
    for (const { state, object } of this.#objects.values()) {
      if (state.dueAlarm(now) === null) {
        continue;
      }
      state.clearAlarm();
      await state.ready;
      // One at a time, so a scenario reads the same order each run.
      // oxlint-disable-next-line no-await-in-loop
      await (object as { alarm(): Promise<void> }).alarm();
    }
  }

  close(): void {
    for (const { state } of this.#objects.values()) {
      state.database.close();
    }
  }

  /** Fires the object's alarm if it is due, as the runtime does once it is. */
  async #runDueAlarm(entry: { state: FakeDurableObjectState; object: TObject }): Promise<void> {
    if (entry.state.dueAlarm(Date.now()) === null) {
      return;
    }
    entry.state.clearAlarm();
    await (entry.object as { alarm(): Promise<void> }).alarm();
  }

  #stub(entry: { state: FakeDurableObjectState; object: TObject }): TObject {
    const { state, object } = entry;
    const failing = this.#failing;
    const beforeNextCall = this.#beforeNextCall;
    const takeAfterCalls = () => this.#takeAfterCalls();
    const runDueAlarm = this.#runDueAlarmsAfterCalls ? () => this.#runDueAlarm(entry) : null;
    return new Proxy(object, {
      get(target, property) {
        // RPC reaches an object's methods by name, whatever its class declares.
        const value = (target as Record<PropertyKey, unknown>)[property];
        if (typeof value !== "function") {
          return value;
        }
        return async (...args: unknown[]) => {
          if (typeof property === "string" && failing.has(property)) {
            throw new Error("Network connection lost.");
          }
          const happened = takeAfterCalls();
          if (happened) {
            await happened();
          }
          const happen = typeof property === "string" ? beforeNextCall.get(property) : undefined;
          if (happen) {
            beforeNextCall.delete(property as string);
            await happen();
          }
          await state.ready;
          // Requests and responses stream across RPC; everything else is copied.
          const isFetch = property === "fetch";
          try {
            const result: unknown = await value.apply(
              target,
              isFetch ? args : args.map((arg) => structuredClone(arg)),
            );
            await runDueAlarm?.();
            return isFetch ? result : structuredClone(result);
          } catch (error) {
            throw rpcError(error);
          }
        };
      },
    });
  }
}
