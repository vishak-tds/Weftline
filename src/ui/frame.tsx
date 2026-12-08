"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Command } from "cmdk";
import { Dialog as RDialog } from "radix-ui";
import { CalendarPlus, Search, UserRound } from "lucide-react";
import { AREAS, SCREENS, parentArea, type AreaId, type Screen } from "@/config/screens";
import { BUILT_MILESTONE, MODULES } from "@/config/modules";
import { advanceDay } from "@/seed/generate";
import { fmtDay } from "@/engine/dates";
import { resetDb } from "@/engine/persist";
import { Avatar, Button, Drawer, Modal, Popover } from "./kit";
import type { Tab } from "./page";
import { searchAll } from "@/domain/lookup";
import { Icon } from "./icon";
import { AssistantPanel, ChatProvider } from "./assistant";
import { useCan, useDb, useMaybeUser, useMe, useQuery, useSession, useToast } from "./provider";
import { BRAND } from "@/config/brand";

interface Ui {
  openPalette: () => void;
  openAssistant: () => void;
  confirmReset: () => void;
  advance: () => void;
}
const UiContext = createContext<Ui | null>(null);
export function useUi(): Ui {
  const u = useContext(UiContext);
  if (!u) throw new Error("Frame is missing");
  return u;
}

const BUILT = new Set(MODULES.filter((m) => m.milestone <= BUILT_MILESTONE).map((m) => m.id as string));

/** Screens this person may open: built, switched on for the company, and allowed by the role. */
export function useScreens(): Screen[] {
  const can = useCan();
  const { tenant } = useMe();
  return useMemo(() => SCREENS.filter((s) => BUILT.has(s.module) && tenant.modules.includes(s.module) && can(s.module, s.action ?? "view")), [can, tenant.modules]);
}
export function useAreas(): { id: AreaId; name: string; icon: string; href: string }[] {
  const screens = useScreens();
  const { role, user } = useMe();
  const depts = useQuery((r) => user.unitIds.map((id) => r.get("units", id)?.dept as string), [user]);
  const all = AREAS.flatMap((a) => {
    const first = screens.find((s) => s.area === a.id && !s.quiet);
    // A department stands on its own only for those who work in it; others reach it through Production.
    if (!first || ("under" in a && !depts.includes(a.id))) return [];
    const href = a.id === "overview" && role.home.startsWith("/hub/") ? role.home : first.path;
    return [{ id: a.id as AreaId, name: a.name as string, icon: a.icon as string, href }];
  });
  // Their own department comes straight after the overview.
  const own = all.filter((a) => parentArea(a.id));
  const rest = all.filter((a) => !parentArea(a.id));
  const lead = rest[0]?.id === "overview" ? 1 : 0;
  return [...rest.slice(0, lead), ...own, ...rest.slice(lead)];
}
/** The area to mark in the navigation for a path. */
export function useHere(areas: { id: AreaId }[]): AreaId | undefined {
  const here = areaOf(usePathname());
  return here && !areas.some((a) => a.id === here) ? parentArea(here) : here;
}
/** Tabs of one area: its screens this person may open. */
export function useAreaTabs(area: AreaId): Tab[] {
  const screens = useScreens();
  return useMemo(() => screens.filter((s) => s.area === area && !s.quiet).map((s) => ({ href: s.path, label: s.tab ?? s.title })), [screens, area]);
}
export function areaOf(path: string): AreaId | undefined {
  const hit = SCREENS.filter((s) => path === s.path || path.startsWith(`${s.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
  return hit?.area;
}

/** The shell for every signed-in screen. The floor app keeps its own phone bar, so it leaves out the area bar. */
export function Frame({ children, floor }: { children: ReactNode; floor?: boolean }) {
  const me = useMaybeUser();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (!me) router.replace(`/sign-in?next=${encodeURIComponent(path)}`);
  }, [me, router, path]);
  if (!me) return <div className="sky min-h-dvh" />;
  return (
    <ChatProvider>
      <Inner floor={floor}>{children}</Inner>
    </ChatProvider>
  );
}

function Inner({ children, floor }: { children: ReactNode; floor?: boolean }) {
  const db = useDb();
  const toast = useToast();
  const path = usePathname();
  const [palette, setPalette] = useState(false);
  // Remembers where it was opened, so following a link from an answer shows the place and not the panel over it.
  const [assistantAt, setAssistantAt] = useState<string | null>(null);
  const [reset, setReset] = useState(false);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const ui = useMemo<Ui>(
    () => ({
      openPalette: () => setPalette(true),
      openAssistant: () => setAssistantAt(path),
      confirmReset: () => setReset(true),
      advance: () => {
        const d = advanceDay(db);
        toast("good", `It is now ${fmtDay(d.to)}. ${d.posted} reports were added for ${fmtDay(d.from)}.`);
      },
    }),
    [db, toast, path],
  );

  return (
    <UiContext.Provider value={ui}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-full focus:bg-white focus:px-4 focus:py-2">
        Skip to content
      </a>
      {floor ? children : <div className="pb-24 xl:pb-0">{children}</div>}
      {!floor && <PhoneNav />}
      <Palette open={palette} onClose={() => setPalette(false)} />
      <Drawer open={assistantAt === path} onClose={() => setAssistantAt(null)} title="Assistant" width={440}>
        <AssistantPanel bare className="h-full" />
      </Drawer>
      <Modal
        open={reset}
        onClose={() => setReset(false)}
        title="Reset the demo?"
        footer={
          <>
            <Button onClick={() => setReset(false)}>Keep my changes</Button>
            <Button variant="bad" onClick={() => void resetDb()}>
              Reset everything
            </Button>
          </>
        }
      >
        <p>Every change made in this browser is removed and {BRAND.group} goes back to its starting data. Other open windows reload. This cannot be undone.</p>
      </Modal>
    </UiContext.Provider>
  );
}

type Area = ReturnType<typeof useAreas>[number];
/** Areas that do not fit go under More. One area is never hidden alone: More would take its place. */
export function splitAreas(areas: Area[], room: number): { shown: Area[]; more: Area[] } {
  return areas.length <= room ? { shown: areas, more: [] } : { shown: areas.slice(0, room - 1), more: areas.slice(room - 1) };
}

/** The areas under More, as a menu. */
export function MoreAreas({ areas, here, children, align = "end" }: { areas: Area[]; here?: AreaId; children: ReactNode; align?: "start" | "center" | "end" }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover label="More" open={open} onOpenChange={setOpen} width={220} align={align} trigger={children}>
      <nav aria-label="More areas" className="grid gap-0.5 p-2">
        {areas.map((a) => (
          <Link key={a.id} href={a.href} onClick={() => setOpen(false)} aria-current={here === a.id ? "page" : undefined} className="flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-well aria-[current=page]:bg-well aria-[current=page]:font-medium">
            <Icon name={a.icon} size={17} className="text-muted" />
            {a.name}
          </Link>
        ))}
      </nav>
    </Popover>
  );
}

function PhoneNav() {
  const areas = useAreas();
  const { shown, more } = splitAreas(areas, 5);
  const here = useHere(areas);
  const cell = "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-[20px] px-1 py-2 text-[12px] text-muted aria-[current=page]:bg-deep aria-[current=page]:text-white";
  return (
    <nav aria-label="Main" className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-[720px] justify-around rounded-[26px] border border-line bg-white/95 p-1.5 shadow-pop backdrop-blur xl:hidden">
      {shown.map((a) => (
        <Link key={a.id} href={a.href} aria-current={here === a.id ? "page" : undefined} className={cell}>
          <Icon name={a.icon} size={19} />
          <span className="max-w-full truncate">{a.name}</span>
        </Link>
      ))}
      {more.length > 0 && (
        <MoreAreas areas={more} here={here}>
          <button type="button" aria-label="More areas" aria-current={more.some((a) => a.id === here) ? "page" : undefined} className={cell}>
            <Icon name="ellipsis" size={19} />
            <span>More</span>
          </button>
        </MoreAreas>
      )}
    </nav>
  );
}

function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const screens = useScreens();
  const can = useCan();
  const ui = useUi();
  const { tenant } = useMe();
  const { signIn, userId } = useSession();
  const [q, setQ] = useState("");
  const records = useQuery((r) => (q.trim().length < 2 ? [] : searchAll(r, tenant.id, q, 4).filter((x) => can(x.module)).slice(0, 24)), [q, tenant.id, can]);
  const people = useQuery((r) => r.all("users").filter((u) => u.active && u.tenantId === tenant.id && u.id !== userId), [tenant.id, userId]);
  const go = (fn: () => void) => {
    onClose();
    setQ("");
    fn();
  };
  const item = "flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 text-[14px] data-[selected=true]:bg-well";
  const group = "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[12.5px] [&_[cmdk-group-heading]]:text-muted";
  return (
    <RDialog.Root open={open} onOpenChange={(o) => !o && go(() => {})}>
      <RDialog.Portal>
        <RDialog.Overlay className="overlay" />
        <RDialog.Content aria-describedby={undefined} className="pop rise fixed top-[12dvh] left-1/2 z-[70] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden">
          <RDialog.Title className="sr-only">Search and go</RDialog.Title>
          <Command label="Search and go">
            <div className="flex items-center gap-3 border-b border-line px-5">
              <Search size={18} className="text-muted" aria-hidden />
              <Command.Input value={q} onValueChange={setQ} placeholder="Search screens, orders, purchase orders, lots, items and parties" className="h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted" />
            </div>
            <Command.List className="max-h-[56dvh] overflow-y-auto p-2">
              <Command.Empty className="px-4 py-8 text-center text-muted">Nothing matches.</Command.Empty>
              {records.length > 0 && (
                <Command.Group heading="Records" className={group}>
                  {records.map((x) => (
                    <Command.Item key={x.id} value={`${q} ${x.title} ${x.id}`} className={item} onSelect={() => go(() => router.push(x.href))}>
                      <span className="min-w-0 flex-1 truncate">
                        {x.title}
                        {x.note && <span className="ml-2 text-[12.5px] text-muted">{x.note}</span>}
                      </span>
                      <span className="flex-none text-[12.5px] text-muted">{x.kind}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="Screens" className={group}>
                {screens.map((s) => (
                  <Command.Item key={s.id} value={`${s.title} ${s.keywords ?? ""} ${s.id}`} className={item} onSelect={() => go(() => router.push(s.path))}>
                    <Icon name={s.icon} size={17} className="text-muted" />
                    <span className="flex-1">{s.title}</span>
                    <span className="hidden max-w-[220px] truncate text-[12.5px] text-muted sm:block">{s.about}</span>
                  </Command.Item>
                ))}
              </Command.Group>
              <Command.Group heading="Demo" className={group}>
                <Command.Item value="advance a day demo clock" className={item} onSelect={() => go(ui.advance)}>
                  <CalendarPlus size={17} className="text-muted" aria-hidden />
                  Advance a day
                </Command.Item>
                {people.map((p) => (
                  <Command.Item key={p.id} value={`switch person ${p.name} ${p.title}`} className={item} onSelect={() => go(() => signIn(p.id))}>
                    <UserRound size={17} className="text-muted" aria-hidden />
                    <span className="flex-1">Switch to {p.name}</span>
                    <span className="text-[12.5px] text-muted">{p.title}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
          </Command>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export function PersonRow({ name, title, size = 38 }: { name: string; title: string; size?: number }) {
  return (
    <span className="flex min-w-0 items-center gap-3 text-left">
      <Avatar name={name} size={size} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{name}</span>
        <span className="block truncate text-[12.5px] text-muted">{title}</span>
      </span>
    </span>
  );
}
