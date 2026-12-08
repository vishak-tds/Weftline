/**
 * Browser storage. The seed is a read-only file; only rows that differ from it are kept in
 * IndexedDB, and every open window is told about each change as it happens.
 */
import { clear, createStore, entries, get, set, setMany } from "idb-keyval";
import { Db, type Change, type BaseRow, type TableDefs } from "./db";
import { unpack, type Packed } from "./pack";

const CHANNEL = "weftline";
/** Tells this window's own messages from those of others. */
const ME = Math.random().toString(36).slice(2);
/** Set on reset, so nothing still waiting to be saved can bring old changes back. */
let resetting = false;
const META = "__seed";

export type LoadResult<S> = { kind: "ready"; db: Db<S>; stop: () => void } | { kind: "stale"; changed: number };

interface Message {
  from: string;
  changes?: Change[];
  reset?: boolean;
}

/** Created on first use, because the server has no IndexedDB. */
let cached: ReturnType<typeof createStore> | null = null;
function store(): ReturnType<typeof createStore> {
  cached ??= createStore("weftline", "rows");
  return cached;
}

export async function loadDb<S>(defs: TableDefs<S>, seedVersion: string, seedUrl: string): Promise<LoadResult<S>> {
  const savedVersion = await get<string>(META, store());
  if (savedVersion && savedVersion !== seedVersion) {
    const n = (await entries(store())).length - 1;
    if (n > 0) return { kind: "stale", changed: n };
  }
  const res = await fetch(seedUrl);
  if (!res.ok) throw new Error(`The demo data could not be loaded (${res.status}).`);
  const db = new Db<S>(defs);
  db.load(unpack((await res.json()) as Record<string, Packed>));

  const saved: Change[] = [];
  for (const [key, row] of await entries<string, BaseRow | null>(store())) {
    if (key === META) continue;
    const cut = key.indexOf("/");
    saved.push({ table: key.slice(0, cut), id: key.slice(cut + 1), row });
  }
  db.apply(saved, false);
  await set(META, seedVersion, store());
  return { kind: "ready", db, stop: connect(db) };
}

function connect<S>(db: Db<S>): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  let queue = new Map<string, BaseRow | null>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = 0;
  // While changes are waiting or being written, the page says so, so a reload can wait for them.
  const mark = () => document.documentElement.toggleAttribute("data-saving", queue.size > 0 || writing > 0);

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (queue.size === 0 || resetting) return;
    const batch = [...queue.entries()];
    queue = new Map();
    writing++;
    void setMany(batch, store()).finally(() => {
      writing--;
      mark();
    });
  };
  const off = db.subscribe((changes, local) => {
    if (!local) return;
    for (const c of changes) queue.set(`${c.table}/${c.id}`, c.row);
    channel.postMessage({ from: ME, changes } satisfies Message);
    mark();
    timer ??= setTimeout(flush, 40);
  });
  channel.onmessage = (e: MessageEvent<Message>) => {
    if (e.data.from === ME) return;
    if (e.data.reset) {
      resetting = true;
      window.location.reload();
    }
    else if (e.data.changes) db.apply(e.data.changes, false);
  };
  const onHide = () => {
    if (document.visibilityState === "hidden") flush();
  };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", flush);
  return () => {
    flush();
    off();
    channel.close();
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", flush);
  };
}

/** Throws away every change made in this browser and starts again from the seed. */
export async function resetDb(): Promise<void> {
  resetting = true;
  await clear(store());
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ from: ME, reset: true } satisfies Message);
  channel.close();
  // A full load, not a route change: the database in memory must be rebuilt from the seed.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/");
}
