/**
 * In-memory tables with indexes and all-or-nothing transactions.
 * Rows are treated as immutable: an update replaces the row object.
 */
export interface BaseRow {
  id: string;
}

export type AnySchema = { [table: string]: BaseRow };
export type IndexFn<R> = (row: R) => string | undefined;
export type TableDefs<S> = { [K in keyof S]: { indexes?: Record<string, IndexFn<S[K]>> } };

/** One changed row. `row: null` means deleted. */
export interface Change {
  table: string;
  id: string;
  row: BaseRow | null;
}

export interface Reader<S> {
  get<K extends keyof S & string>(table: K, id: string): S[K] | undefined;
  all<K extends keyof S & string>(table: K): S[K][];
  by<K extends keyof S & string>(table: K, index: string, key: string): S[K][];
}

interface TableState {
  rows: Map<string, BaseRow>;
  indexes: Map<string, Map<string, Set<string>>>;
  defs: Record<string, IndexFn<BaseRow>>;
  version: number;
  cache: BaseRow[] | null;
}

export class MissingRow extends Error {}

export function must<S, K extends keyof S & string>(r: Reader<S>, table: K, id: string): S[K] {
  const row = r.get(table, id);
  if (!row) throw new MissingRow(`${table} ${id} was not found`);
  return row;
}

export class Db<S> implements Reader<S> {
  private tables = new Map<string, TableState>();
  private listeners = new Set<(changes: Change[], local: boolean) => void>();
  private open = false;
  version = 0;

  constructor(defs: TableDefs<S>) {
    for (const name of Object.keys(defs)) {
      const indexes = (defs as Record<string, { indexes?: Record<string, IndexFn<BaseRow>> }>)[name]!.indexes ?? {};
      this.tables.set(name, {
        rows: new Map(),
        indexes: new Map(Object.keys(indexes).map((k) => [k, new Map()])),
        defs: indexes,
        version: 0,
        cache: null,
      });
    }
  }

  tableNames(): string[] {
    return [...this.tables.keys()];
  }

  versionOf(table: string): number {
    return this.state(table).version;
  }

  private state(table: string): TableState {
    const t = this.tables.get(table);
    if (!t) throw new Error(`Unknown table ${table}`);
    return t;
  }

  get<K extends keyof S & string>(table: K, id: string): S[K] | undefined {
    return this.state(table).rows.get(id) as S[K] | undefined;
  }

  all<K extends keyof S & string>(table: K): S[K][] {
    const t = this.state(table);
    t.cache ??= [...t.rows.values()];
    return t.cache as S[K][];
  }

  by<K extends keyof S & string>(table: K, index: string, key: string): S[K][] {
    const t = this.state(table);
    const idx = t.indexes.get(index);
    if (!idx) throw new Error(`No index ${index} on ${table}`);
    const ids = idx.get(key);
    if (!ids) return [];
    return [...ids].map((id) => t.rows.get(id)!) as S[K][];
  }

  indexFn(table: string, index: string): IndexFn<BaseRow> {
    const fn = this.state(table).defs[index];
    if (!fn) throw new Error(`No index ${index} on ${table}`);
    return fn;
  }

  subscribe(fn: (changes: Change[], local: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Runs `fn` against a private overlay and applies it only if nothing throws. */
  tx<T>(fn: (tx: Tx<S>) => T): { result: T; changes: Change[] } {
    if (this.open) throw new Error("Transactions cannot be nested");
    this.open = true;
    try {
      const tx = new Tx<S>(this);
      const result = fn(tx);
      const changes = tx.changes();
      this.apply(changes, true);
      return { result, changes };
    } finally {
      this.open = false;
    }
  }

  apply(changes: Change[], local: boolean): void {
    if (changes.length === 0) return;
    for (const c of changes) {
      const t = this.state(c.table);
      const old = t.rows.get(c.id);
      for (const [name, fn] of Object.entries(t.defs)) {
        const idx = t.indexes.get(name)!;
        const was = old ? fn(old) : undefined;
        const now = c.row ? fn(c.row) : undefined;
        if (was === now) continue;
        if (was !== undefined) {
          const set = idx.get(was);
          set?.delete(c.id);
          if (set?.size === 0) idx.delete(was);
        }
        if (now !== undefined) {
          let set = idx.get(now);
          if (!set) idx.set(now, (set = new Set()));
          set.add(c.id);
        }
      }
      if (c.row) t.rows.set(c.id, c.row);
      else t.rows.delete(c.id);
      t.version++;
      t.cache = null;
    }
    this.version++;
    for (const fn of this.listeners) fn(changes, local);
  }

  /** Bulk load with no listeners, used for the seed. */
  load(data: Record<string, BaseRow[]>): void {
    const changes: Change[] = [];
    for (const [table, rows] of Object.entries(data)) {
      if (!this.tables.has(table)) continue;
      for (const row of rows) changes.push({ table, id: row.id, row });
    }
    const keep = this.listeners;
    this.listeners = new Set();
    this.apply(changes, false);
    this.listeners = keep;
  }

  dump(): Record<string, BaseRow[]> {
    const out: Record<string, BaseRow[]> = {};
    for (const [name, t] of this.tables) out[name] = [...t.rows.values()];
    return out;
  }
}

export class Tx<S> implements Reader<S> {
  private overlay = new Map<string, Map<string, BaseRow | null>>();

  constructor(private base: Db<S>) {}

  private layer(table: string): Map<string, BaseRow | null> {
    let l = this.overlay.get(table);
    if (!l) this.overlay.set(table, (l = new Map()));
    return l;
  }

  get<K extends keyof S & string>(table: K, id: string): S[K] | undefined {
    const l = this.overlay.get(table);
    if (l?.has(id)) return (l.get(id) ?? undefined) as S[K] | undefined;
    return this.base.get(table, id);
  }

  all<K extends keyof S & string>(table: K): S[K][] {
    const l = this.overlay.get(table);
    const rows = this.base.all(table);
    if (!l || l.size === 0) return rows;
    const out = rows.filter((r) => !l.has((r as BaseRow).id));
    for (const row of l.values()) if (row) out.push(row as S[K]);
    return out;
  }

  by<K extends keyof S & string>(table: K, index: string, key: string): S[K][] {
    const l = this.overlay.get(table);
    const rows = this.base.by(table, index, key);
    if (!l || l.size === 0) return rows;
    const out = rows.filter((r) => !l.has((r as BaseRow).id));
    const fn = this.base.indexFn(table, index);
    for (const row of l.values()) if (row && fn(row) === key) out.push(row as S[K]);
    return out;
  }

  insert<K extends keyof S & string>(table: K, row: S[K]): S[K] {
    const id = (row as BaseRow).id;
    if (this.get(table, id)) throw new Error(`${table} ${id} already exists`);
    this.layer(table).set(id, row as BaseRow);
    return row;
  }

  put<K extends keyof S & string>(table: K, row: S[K]): S[K] {
    this.layer(table).set((row as BaseRow).id, row as BaseRow);
    return row;
  }

  update<K extends keyof S & string>(table: K, id: string, patch: Partial<S[K]>): S[K] {
    const row = must(this as Reader<S>, table, id);
    return this.put(table, { ...row, ...patch, id } as S[K]);
  }

  remove<K extends keyof S & string>(table: K, id: string): void {
    must(this as Reader<S>, table, id);
    this.layer(table).set(id, null);
  }

  changes(): Change[] {
    const out: Change[] = [];
    for (const [table, rows] of this.overlay) for (const [id, row] of rows) out.push({ table, id, row });
    return out;
  }
}
