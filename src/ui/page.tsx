"use client";

import { useEffect, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, CalendarPlus, CheckCheck, ChevronDown, LogOut, RotateCcw, Search, Sparkles } from "lucide-react";
import type { Action, ModuleId, Tint } from "@/config/modules";
import { AREA_TINT, type AreaId } from "@/config/screens";
import { BRAND } from "@/config/brand";
import { fmtDay, fmtMoment, fmtWeekday } from "@/engine/dates";
import { readNotices } from "@/domain/org/commands";
import { noticesFor } from "@/domain/overview";
import { MoreAreas, PersonRow, splitAreas, useAreas, useAreaTabs, useHere, useUi } from "./frame";
import { Avatar, Button, Empty, Popover, Segmented, cx } from "./kit";
import { Icon } from "./icon";
import { Logo } from "./logo";
import { useCan, useMe, useQuery, useRun, useSession } from "./provider";

export interface Tab {
  href: string;
  label: string;
  icon?: string;
  /** Short live figure under the label, hub tabs only. */
  note?: string;
  count?: number;
}

/**
 * Every screen. A hub has a tall header with artwork; a work screen keeps it short so data gets
 * the space. The active tab is part of the sheet below it.
 */
export function Page({
  tint,
  hub,
  art,
  eyebrow,
  title,
  sub,
  tabs,
  tabsLabel = "Sections",
  tallTabs = hub,
  activeTab,
  tools,
  aside,
  access,
  children,
}: {
  tint: Tint;
  hub?: boolean;
  /** File name of the header picture. */
  art?: string;
  eyebrow?: ReactNode;
  title: string;
  sub?: ReactNode;
  tabs?: Tab[];
  tabsLabel?: string;
  /** Tabs with an icon and a live figure, as on the department hubs. */
  tallTabs?: boolean;
  activeTab?: string;
  tools?: ReactNode;
  aside?: ReactNode;
  access?: { module: ModuleId; action?: Action };
  children: ReactNode;
}) {
  const path = usePathname();
  const can = useCan();
  const { today, tenant } = useMe();
  useEffect(() => {
    // On the root too, so drawers and menus rendered outside the page carry the same colour.
    document.documentElement.dataset.dept = tint;
  }, [tint]);
  const off = !!access && !tenant.modules.includes(access.module);
  const allowed = !off && (!access || can(access.module, access.action ?? "view"));
  const current = activeTab ?? tabs?.find((t) => t.href === path)?.href;

  return (
    <div data-dept={tint} className="min-h-dvh" style={{ background: "var(--sheet)" }}>
      <title>{`${title} · ${BRAND.product}`}</title>
      <header className="sky">
        {hub && art && (
          <div className="pointer-events-none absolute top-[62px] right-[4%] bottom-[34px] -z-10 hidden w-[48%] md:block xl:w-[58%]" aria-hidden>
            <Image src={`/art/${art}.webp`} alt="" fill priority sizes="900px" className="object-contain object-[30%_50%] drop-shadow-[0_30px_40px_rgb(16_27_45/0.22)]" />
          </div>
        )}
        <TopBar />
        <div className={cx("relative mx-auto flex w-full max-w-[1760px] flex-wrap items-end justify-between gap-x-8 gap-y-4 px-5 md:px-8", hub ? "pt-5 pb-7 md:min-h-[226px] md:pt-9" : "pt-5 pb-5 md:pt-6 md:pb-6")}>
          <div className={cx("min-w-0", hub ? "max-w-[520px] self-center" : "max-w-[760px]")}>
            <p className="text-[13.5px] text-white/95">{eyebrow ?? `${fmtWeekday(today)}, ${fmtDay(today)} · ${tenant.name}`}</p>
            <h1 className={cx("mt-1 leading-[1.1] font-light tracking-[-0.02em]", hub ? "text-[34px] md:text-[50px]" : "text-[28px] md:text-[34px]")}>{title}</h1>
            {sub && <p className={cx("mt-2 text-white", hub ? "max-w-[440px] text-[15px] md:max-lg:max-w-[310px]" : "text-[14px]")}>{sub}</p>}
          </div>
          {tools && allowed && <div className="flex flex-wrap items-center gap-2">{tools}</div>}
        </div>
        {tabs && tabs.length > 0 && (
          <nav aria-label={tabsLabel} className={cx("ftabs mx-auto max-w-[1760px]", tallTabs ? "ftabs-hub" : "ftabs-work")}>
            {tabs.map((t) => (
              <FolderTab key={t.href} tab={t} on={t.href === current} hub={tallTabs} />
            ))}
          </nav>
        )}
      </header>
      <main id="main" className={cx("sheet", tabs?.length && "sheet-tabs")}>
        <div className={cx("mx-auto w-full max-w-[1760px] px-4 pt-6 pb-12 md:px-8", aside && "xl:grid xl:grid-cols-[minmax(0,1fr)_350px] xl:items-start xl:gap-5")}>
          {allowed ? (
            <>
              <div className="min-w-0">{children}</div>
              {aside && <aside className="hidden xl:sticky xl:top-5 xl:block">{aside}</aside>}
            </>
          ) : (
            <div className="card">
              {off ? (
                <Empty title="This part is switched off for the company">The administrator can switch it on in Settings, Company.</Empty>
              ) : (
                <Empty title="Your role does not include this screen">Ask the system administrator, or switch person from the menu at the top right.</Empty>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

/** A screen that belongs to an area, with the area's tabs. */
export function AreaPage({ area, tab, counts, ...rest }: Omit<Parameters<typeof Page>[0], "tint" | "tabs" | "activeTab"> & { area: AreaId; /** Path of the tab this screen sits under. */ tab?: string; counts?: Record<string, number> }) {
  const path = usePathname();
  const tabs = useAreaTabs(area);
  return <Page {...rest} tallTabs={false} tint={AREA_TINT[area]} tabs={counts ? tabs.map((t) => ({ ...t, count: counts[t.href] })) : tabs} activeTab={tab ?? path} />;
}

function FolderTab({ tab, on, hub }: { tab: Tab; on: boolean; hub?: boolean }) {
  return (
    <Link
      href={tab.href}
      className="ftab"
      aria-current={on ? "page" : undefined}
      ref={(el) => {
        if (on && el?.parentElement) el.parentElement.scrollLeft = el.offsetLeft - el.parentElement.clientWidth / 2 + el.clientWidth / 2;
      }}
    >
      {tab.icon && hub && (
        <span className={cx("icon-tile", on ? "size-11" : "size-9")}>
          <Icon name={tab.icon} size={on ? 21 : 17} />
        </span>
      )}
      <span className="min-w-0">
        <span className={cx("block truncate leading-tight", hub ? (on ? "font-display text-[19px]" : "text-[14.5px] font-medium") : "text-[14px]")}>{tab.label}</span>
        {hub && tab.note && <span className="block truncate text-[12.5px] opacity-95">{tab.note}</span>}
      </span>
      {tab.count !== undefined && tab.count > 0 && <span className="ml-1 grid h-5 min-w-5 place-items-center rounded-full bg-deep px-1.5 text-[11.5px] font-semibold text-white">{tab.count}</span>}
    </Link>
  );
}

function TopBar() {
  const areas = useAreas();
  const ui = useUi();
  const here = useHere(areas);
  const { role } = useMe();
  const { shown, more } = splitAreas(areas, 7);
  const home = role.home;
  return (
    <div className="relative mx-auto flex w-full max-w-[1760px] items-center justify-between gap-4 px-5 pt-4 md:px-8">
      <Link href={home} className="flex items-center gap-2.5 rounded-xl text-white">
        <Logo />
        <span className="font-display text-[20px] font-medium tracking-[-0.01em]">{BRAND.product}</span>
      </Link>
      <nav aria-label="Main" className="glass absolute left-1/2 hidden -translate-x-1/2 gap-0.5 rounded-full p-1 xl:flex min-[92rem]:gap-1">
        {shown.map((a) => (
          <Link key={a.id} href={a.href} aria-current={here === a.id ? "page" : undefined} className="flex h-9 items-center gap-2 rounded-full px-3 text-[14px] font-medium hover:bg-white/50 aria-[current=page]:bg-white aria-[current=page]:shadow-sm min-[92rem]:px-3.5">
            <Icon name={a.icon} size={16} className="hidden min-[92rem]:block" />
            {a.name}
          </Link>
        ))}
        {more.length > 0 && (
          <MoreAreas areas={more} here={here}>
            <button type="button" aria-label="More areas" aria-current={more.some((a) => a.id === here) ? "page" : undefined} className="flex h-9 items-center gap-1.5 rounded-full px-3 text-[14px] font-medium hover:bg-white/50 aria-[current=page]:bg-white aria-[current=page]:shadow-sm">
              {more.find((a) => a.id === here)?.name ?? "More"}
              <ChevronDown size={15} aria-hidden />
            </button>
          </MoreAreas>
        )}
      </nav>
      <div className="flex items-center gap-2">
        <button type="button" onClick={ui.openPalette} aria-label="Search" title="Search (Ctrl+K)" className="glass grid size-10 place-items-center rounded-full hover:bg-white/80">
          <Search size={18} aria-hidden />
        </button>
        <Notices />
        <button type="button" onClick={ui.openAssistant} aria-label="Ask the assistant" className="glass flex h-10 items-center gap-2 rounded-full px-3 text-[14px] font-medium hover:bg-white/80 xl:px-4">
          <Sparkles size={17} aria-hidden />
          <span className="hidden xl:inline">Ask</span>
        </button>
        <Account />
      </div>
    </div>
  );
}

export function Notices() {
  const { user } = useMe();
  const run = useRun();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const list = useQuery((r) => noticesFor(r, user), [user]);
  const unread = list.filter((n) => !n.readBy.includes(user.id));
  const markAll = () => run(readNotices, { ids: unread.map((n) => n.id) });
  return (
    <Popover
      label="Notices"
      open={open}
      onOpenChange={setOpen}
      width={380}
      trigger={
        <button type="button" aria-label={unread.length ? `Notices, ${unread.length} unread` : "Notices"} title="Notices" className="glass relative grid size-10 place-items-center rounded-full hover:bg-white/80">
          <Bell size={18} aria-hidden />
          {unread.length > 0 && <span className="absolute -top-0.5 -right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-bad-ink px-1 text-[11px] font-semibold text-white">{unread.length > 99 ? "99+" : unread.length}</span>}
        </button>
      }
    >
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 className="text-[16px] font-medium">Notices</h2>
        {unread.length > 0 && (
          <Button small variant="ghost" onClick={markAll}>
            <CheckCheck size={15} aria-hidden /> Mark all read
          </Button>
        )}
      </div>
      <ul className="max-h-[60dvh] overflow-y-auto px-2 pb-3">
        {list.length === 0 && <li className="px-3 py-8 text-center text-muted">Nothing yet.</li>}
        {list.slice(0, 40).map((n) => {
          const isNew = !n.readBy.includes(user.id);
          return (
            <li key={n.id}>
              <button
                type="button"
                className="flex w-full gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-well"
                onClick={() => {
                  if (isNew) run(readNotices, { ids: [n.id] });
                  setOpen(false);
                  router.push(n.href);
                }}
              >
                <span className={cx("mt-1.5 size-2 flex-none rounded-full", isNew ? "bg-deep" : "bg-line-2")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cx("block", isNew && "font-medium")}>
                    {n.title}
                    {isNew && <span className="sr-only"> (unread)</span>}
                  </span>
                  <span className="block text-[13px] text-muted">{n.body}</span>
                </span>
                <span className="flex-none text-[12.5px] text-muted">{fmtMoment(n.at)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Popover>
  );
}

export function Account() {
  const { user, role, tenant } = useMe();
  const { signIn, signOut, density, setDensity } = useSession();
  const ui = useUi();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const people = useQuery((r) => r.all("users").filter((u) => u.active && u.tenantId === tenant.id && u.id !== user.id), [tenant.id, user.id]);
  const homes = useQuery((r) => Object.fromEntries(r.all("roles").map((x) => [x.id, x.home])), []);
  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <Popover
      label="Account"
      open={open}
      onOpenChange={setOpen}
      width={332}
      trigger={
        <button type="button" aria-label={`Account: ${user.name}, ${role.name}`} className="flex items-center gap-2 rounded-full ring-2 ring-white/70">
          <Avatar name={user.name} size={40} />
        </button>
      }
    >
      <div className="border-b border-line p-5">
        <PersonRow name={user.name} title={user.title.toLowerCase() === role.name.toLowerCase() ? user.title : `${user.title} · ${role.name}`} size={44} />
      </div>
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <span className="text-[13.5px]">Table rows</span>
        <Segmented
          label="Table rows"
          value={density}
          onChange={setDensity}
          options={[
            { value: "comfortable", label: "Roomy" },
            { value: "compact", label: "Compact" },
          ]}
        />
      </div>
      <p className="px-5 pt-3 pb-1 text-[12.5px] text-muted">Switch person</p>
      <ul className="max-h-[230px] overflow-y-auto px-2">
        {people.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              className="w-full rounded-2xl px-3 py-2 hover:bg-well"
              onClick={act(() => {
                signIn(p.id);
                router.push(homes[p.roleId] ?? "/");
              })}
            >
              <PersonRow name={p.name} title={p.title} size={32} />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 grid gap-0.5 border-t border-line p-2">
        {[
          { label: "Advance a day", icon: <CalendarPlus size={16} aria-hidden />, on: act(ui.advance) },
          { label: "Reset the demo", icon: <RotateCcw size={16} aria-hidden />, on: act(ui.confirmReset) },
          { label: "Sign out", icon: <LogOut size={16} aria-hidden />, on: act(() => (signOut(), router.push("/sign-in"))) },
        ].map((x) => (
          <button key={x.label} type="button" onClick={x.on} className="flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-well">
            <span className="text-muted">{x.icon}</span>
            {x.label}
          </button>
        ))}
      </div>
    </Popover>
  );
}

/** A filter chip for the sky header. */
export function Chip({ on, onClick, children }: { on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cx("h-9 rounded-full px-4 text-[13.5px] font-medium transition-colors", on ? "bg-[#101b2d] text-white" : "glass hover:bg-white/80")}>
      {children}
    </button>
  );
}
