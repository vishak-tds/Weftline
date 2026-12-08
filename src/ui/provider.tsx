"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Reader } from "@/engine/db";
import { loadDb, resetDb } from "@/engine/persist";
import { TABLES, type Role, type Schema, type Tenant, type User } from "@/domain/schema";
import { DomainError, can, execute, type AppDb, type Command, type Ctx, type R } from "@/domain/core";
import type { Action, ModuleId } from "@/config/modules";
import { SEED_VERSION } from "@/seed/version";
import { BRAND } from "@/config/brand";
import { Logo } from "./logo";

/* ---------- database ---------- */
const DbContext = createContext<AppDb | null>(null);

type Load = { state: "loading" } | { state: "ready"; db: AppDb } | { state: "stale"; changed: number } | { state: "error"; message: string };

export function AppProvider({ children }: { children: ReactNode }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    loadDb<Schema>(TABLES, SEED_VERSION, `/seed/${SEED_VERSION}.json`)
      .then((res) => {
        if (res.kind === "stale") {
          if (!gone) setLoad({ state: "stale", changed: res.changed });
        } else if (gone) res.stop();
        else {
          stop = res.stop;
          setLoad({ state: "ready", db: res.db });
        }
      })
      .catch((e: unknown) => !gone && setLoad({ state: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      gone = true;
      stop?.();
    };
  }, []);

  if (load.state === "ready") {
    return (
      <DbContext.Provider value={load.db}>
        <SessionProvider>
          <ToastProvider>{children}</ToastProvider>
        </SessionProvider>
      </DbContext.Provider>
    );
  }
  return (
    <div className="sky grid min-h-dvh place-items-center px-6" role="status">
      <title>{BRAND.product}</title>
      <div className="max-w-sm text-center">
        <Logo className="mx-auto mb-5" size={44} />
        {load.state === "loading" && <p className="font-display text-2xl font-light">Opening {BRAND.product}</p>}
        {load.state === "error" && (
          <>
            <p className="font-display text-2xl font-light">The demo could not open</p>
            <p className="mt-2">{load.message}</p>
            <button className="btn btn-line mt-5" onClick={() => window.location.reload()}>
              Try again
            </button>
          </>
        )}
        {load.state === "stale" && (
          <>
            <p className="font-display text-2xl font-light">The demo data has been updated</p>
            <p className="mt-2">
              {load.changed} saved {load.changed === 1 ? "change" : "changes"} in this browser belong to the earlier version and cannot be carried over.
            </p>
            <button className="btn btn-line mt-5" onClick={() => void resetDb()}>
              Start with the new data
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function useDb(): AppDb {
  const db = useContext(DbContext);
  if (!db) throw new Error("AppProvider is missing");
  return db;
}

/** Records which tables a query reads, so it re-runs only when one of those changes. */
function tracked(db: AppDb, seen: Set<string>): Reader<Schema> {
  return {
    get: (t, id) => (seen.add(t), db.get(t, id)),
    all: (t) => (seen.add(t), db.all(t)),
    by: (t, i, k) => (seen.add(t), db.by(t, i, k)),
  };
}

/** Runs a read against the live database. `deps` are the values the query closes over. */
export function useQuery<X>(query: (r: R) => X, deps: unknown[] = []): X {
  const db = useDb();
  const cache = useRef<{ deps: unknown[]; stamp: string; tables: string[]; value: X } | null>(null);
  const read = (): X => {
    const c = cache.current;
    if (c && c.deps.length === deps.length && c.deps.every((d, i) => Object.is(d, deps[i])) && c.stamp === stampOf(db, c.tables)) return c.value;
    const seen = new Set<string>();
    const value = query(tracked(db, seen));
    const tables = [...seen];
    cache.current = { deps, stamp: stampOf(db, tables), tables, value };
    return value;
  };
  const subscribe = useCallback((fn: () => void) => db.subscribe(fn), [db]);
  return useSyncExternalStore(subscribe, read, read);
}
const stampOf = (db: AppDb, tables: string[]): string => tables.map((t) => db.versionOf(t)).join();

/* ---------- session ---------- */
interface Session {
  userId: string;
  signIn: (userId: string) => void;
  signOut: () => void;
  density: "comfortable" | "compact";
  setDensity: (d: "comfortable" | "compact") => void;
}
const SessionContext = createContext<Session | null>(null);
const KEY = "weftline.session";

function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ userId: string; density: "comfortable" | "compact" }>(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) return { userId: "", density: "comfortable", ...(JSON.parse(raw) as object) };
    } catch {
      // A blocked or damaged store just means signing in again.
    }
    return { userId: "", density: "comfortable" };
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // Nothing to do: the session lasts until the tab closes.
    }
    document.documentElement.dataset.density = state.density;
  }, [state]);
  const value = useMemo<Session>(
    () => ({
      ...state,
      signIn: (userId) => setState((s) => ({ ...s, userId })),
      signOut: () => setState((s) => ({ ...s, userId: "" })),
      setDensity: (density) => setState((s) => ({ ...s, density })),
    }),
    [state],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("AppProvider is missing");
  return s;
}

/** The signed-in person, or undefined when nobody is. */
export function useMaybeUser(): { user: User; role: Role } | undefined {
  const { userId } = useSession();
  return useQuery(
    (r) => {
      const user = userId ? r.get("users", userId) : undefined;
      const role = user?.active ? r.get("roles", user.roleId) : undefined;
      return user && role ? { user, role } : undefined;
    },
    [userId],
  );
}

export function useMe(): { user: User; role: Role; tenant: Tenant; today: string } {
  const me = useMaybeUser();
  const rest = useQuery((r) => ({ tenant: me ? r.get("tenants", me.user.tenantId) : undefined, today: r.get("settings", "demo.today")!.value }), [me]);
  if (!me || !rest.tenant) throw new Error("No one is signed in");
  return { ...me, tenant: rest.tenant, today: rest.today };
}

export function useCan(): (module: ModuleId, action?: Action) => boolean {
  const { userId } = useSession();
  return useQuery(
    (r) => {
      r.get("roles", r.get("users", userId)?.roleId ?? ""); // subscribe to role changes
      return (module: ModuleId, action: Action = "view") => can(r, userId, module, action);
    },
    [userId],
  );
}

/* ---------- commands ---------- */
export type RunResult<O> = { ok: true; out: O } | { ok: false; message: string; fields: Record<string, string> };

export function useRun(): <I, O>(c: Command<I, O>, input: NoInfer<I>, done?: string) => RunResult<O> {
  const db = useDb();
  const { userId } = useSession();
  const toast = useToast();
  return useCallback(
    (c, input, done) => {
      try {
        const { out } = execute(db, c, input, makeCtx(db, userId));
        if (done) toast("good", done);
        return { ok: true, out };
      } catch (e) {
        if (e instanceof DomainError) {
          toast("bad", e.message);
          return { ok: false, message: e.message, fields: e.fields };
        }
        console.error(e);
        const message = "Something went wrong. Nothing was changed.";
        toast("bad", message);
        return { ok: false, message, fields: {} };
      }
    },
    [db, userId, toast],
  );
}

function makeCtx(db: AppDb, userId: string): Ctx {
  const today = db.get("settings", "demo.today")!.value;
  return { tenantId: db.get("users", userId)?.tenantId ?? "", userId, today, now: nowIn(db) };
}
/** The demo day with this computer's clock, but never earlier than the moment the demo data stops. */
function nowIn(r: R): string {
  const t = new Date();
  const at = `${r.get("settings", "demo.today")!.value}T${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  const least = r.get("settings", "demo.now")?.value ?? "";
  return at < least ? least : at;
}
/** The demo moment, kept up to date while the screen is open. */
export function useNow(): string {
  const db = useDb();
  const [now, setNow] = useState(() => nowIn(db));
  useEffect(() => {
    const tick = () => setNow(nowIn(db));
    const t = setInterval(tick, 20_000);
    const off = db.subscribe(tick);
    return () => {
      clearInterval(t);
      off();
    };
  }, [db]);
  return now;
}

/* ---------- toasts ---------- */
type Tone = "good" | "bad" | "info";
interface Toast {
  id: number;
  tone: Tone;
  text: string;
}
const ToastContext = createContext<(tone: Tone, text: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(1);
  const push = useCallback((tone: Tone, text: string) => {
    const id = next.current++;
    setList((l) => [...l.slice(-2), { id, tone, text }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), tone === "bad" ? 6500 : 3600);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[90] flex flex-col items-center gap-2 px-4 xl:bottom-6" role="status" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className="rise pointer-events-auto flex max-w-md items-center gap-3 rounded-full bg-[#101b2d] py-2.5 pr-5 pl-3 text-sm text-white shadow-pop">
            <span className="grid size-6 flex-none place-items-center rounded-full text-[13px] font-semibold" style={{ background: t.tone === "good" ? "var(--color-good)" : t.tone === "bad" ? "var(--color-bad)" : "var(--color-info)" }} aria-hidden>
              {t.tone === "good" ? "✓" : t.tone === "bad" ? "!" : "i"}
            </span>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
