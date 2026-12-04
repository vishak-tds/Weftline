"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Download, Search, X } from "lucide-react";
import { Button, Empty, Popover, PopoverClose, cx } from "./kit";
import { downloadCsv } from "@/outputs/csv";
import { downloadXlsx } from "@/outputs/excel";
import { useSession } from "./provider";

export interface Column<T> {
  key: string;
  label: string;
  /** Used for search, sorting and export. */
  value: (row: T) => string | number;
  cell?: (row: T) => ReactNode;
  right?: boolean;
  /** Left out of the phone card. */
  wideOnly?: boolean;
  /** Left out of the table on screens narrower than 1392 px; still searched, exported and on the record. */
  roomy?: boolean;
}
export interface Filter<T> {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  test: (row: T, value: string) => boolean;
}

export function List<T>({
  rows,
  columns,
  rowKey,
  rowLabel,
  onOpen,
  filters = [],
  searchHint = "Search",
  exportName,
  empty,
  actions,
  initialSort,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  rowLabel: (row: T) => string;
  onOpen?: (row: T) => void;
  filters?: Filter<T>[];
  searchHint?: string;
  /** Leave out when the role may not export. */
  exportName?: string;
  empty?: ReactNode;
  actions?: ReactNode;
  initialSort?: { key: string; dir: 1 | -1 };
}) {
  const { density } = useSession();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [sort, setSort] = useState(initialSort);
  const [phone, setPhone] = useState(40);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let out = rows.filter((r) => {
      for (const f of filters) {
        const v = picked[f.key];
        if (v && !f.test(r, v)) return false;
      }
      if (words.length === 0) return true;
      const hay = columns.map((c) => String(c.value(r))).join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const col = sort && columns.find((c) => c.key === sort.key);
    if (sort && col) {
      out = [...out].sort((a, b) => {
        const x = col.value(a);
        const y = col.value(b);
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en-IN", { numeric: true })) * sort.dir;
      });
    }
    return out;
  }, [rows, columns, filters, picked, q, sort]);

  const box = useRef<HTMLDivElement>(null);
  const rowH = density === "compact" ? 34 : 46;
  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualiser holds its own state, so this component is simply not memoised
  const v = useVirtualizer({ count: shown.length, getScrollElement: () => box.current, estimateSize: () => rowH, overscan: 12 });
  const items = v.getVirtualItems();
  const padTop = items[0]?.start ?? 0;
  const padBottom = v.getTotalSize() - (items[items.length - 1]?.end ?? 0);
  const head = columns.map((c) => c.label);
  const cells = () => shown.map((r) => columns.map((c) => c.value(r)));
  const filtered = q !== "" || Object.values(picked).some(Boolean);

  return (
    <section className="card overflow-hidden" aria-label="List">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3 md:p-4">
        <label className="relative basis-full sm:max-w-[340px] sm:min-w-[180px] sm:flex-1 sm:basis-auto">
          <span className="sr-only">{searchHint}</span>
          <Search size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" aria-hidden />
          <input className="input !rounded-full !pl-10" type="search" placeholder={searchHint} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {filters.map((f) => (
          <label key={f.key}>
            <span className="sr-only">{f.label}</span>
            <select className="input !w-auto !rounded-full" value={picked[f.key] ?? ""} onChange={(e) => setPicked({ ...picked, [f.key]: e.target.value })}>
              <option value="">{f.label}: all</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ))}
        {filtered && (
          <Button
            variant="ghost"
            small
            onClick={() => {
              setQ("");
              setPicked({});
            }}
          >
            <X size={14} aria-hidden /> Clear
          </Button>
        )}
        <span className="ml-auto text-[13px] text-muted" aria-live="polite">
          {shown.length === rows.length ? `${rows.length.toLocaleString("en-IN")}` : `${shown.length.toLocaleString("en-IN")} of ${rows.length.toLocaleString("en-IN")}`}
        </span>
        {exportName && shown.length > 0 && (
          <Popover
            label="Export"
            width={200}
            trigger={
              <Button small>
                <Download size={14} aria-hidden /> Export
              </Button>
            }
          >
            <div className="grid gap-0.5 p-2">
              {[
                { label: "Excel", on: () => void downloadXlsx(exportName, [{ name: exportName, head, rows: cells() }]) },
                { label: "CSV", on: () => downloadCsv(exportName, head, cells()) },
              ].map((x) => (
                <PopoverClose asChild key={x.label}>
                  <button type="button" onClick={x.on} className="rounded-2xl px-3 py-2.5 text-left hover:bg-well">
                    {x.label}
                    <span className="ml-2 text-[12.5px] text-muted">{shown.length.toLocaleString("en-IN")} rows</span>
                  </button>
                </PopoverClose>
              ))}
            </div>
          </Popover>
        )}
        {actions}
      </div>

      {shown.length === 0 ? (
        filtered ? (
          <Empty title="Nothing matches">Change the search or clear the filters.</Empty>
        ) : (
          (empty ?? <Empty title="Nothing here yet" />)
        )
      ) : (
        <>
          <div ref={box} className="hidden max-h-[max(420px,calc(100dvh-230px))] overflow-auto md:block">
            <table className="tbl">
              <thead>
                <tr>
                  {columns.map((c) => {
                    const on = sort?.key === c.key;
                    return (
                      <th key={c.key} className={cx(c.right && "r", c.roomy && "max-[87rem]:hidden")} aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                        <button type="button" className={cx("inline-flex items-center gap-1 hover:text-ink", on && "text-ink")} onClick={() => setSort(on ? (sort.dir === 1 ? { key: c.key, dir: -1 } : undefined) : { key: c.key, dir: 1 })}>
                          {c.label}
                          {on && (sort.dir === 1 ? <ArrowUp size={13} aria-hidden /> : <ArrowDown size={13} aria-hidden />)}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {padTop > 0 && (
                  <tr aria-hidden>
                    <td colSpan={columns.length} style={{ height: padTop, padding: 0, border: 0 }} />
                  </tr>
                )}
                {items.map((it) => {
                  const r = shown[it.index]!;
                  return (
                    <tr key={rowKey(r)} data-click={onOpen ? "" : undefined} onClick={onOpen && (() => onOpen(r))}>
                      {columns.map((c, i) => (
                        <td key={c.key} className={cx(c.right && "r", "max-w-[320px] truncate", c.roomy && "max-[87rem]:hidden")}>
                          {i === 0 && onOpen ? (
                            <button
                              type="button"
                              className="font-medium underline-offset-2 hover:underline"
                              aria-label={`Open ${rowLabel(r)}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpen(r);
                              }}
                            >
                              {c.cell ? c.cell(r) : c.value(r)}
                            </button>
                          ) : c.cell ? (
                            c.cell(r)
                          ) : (
                            c.value(r)
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {padBottom > 0 && (
                  <tr aria-hidden>
                    <td colSpan={columns.length} style={{ height: padBottom, padding: 0, border: 0 }} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-line md:hidden">
            {shown.slice(0, phone).map((r) => {
              const body = (
                <>
                  <span className="mb-1 block font-medium">{columns[0]!.cell ? columns[0]!.cell(r) : columns[0]!.value(r)}</span>
                  <span className="grid grid-cols-2 gap-x-4 gap-y-1">
                    {columns.slice(1).map((c) =>
                      c.wideOnly ? null : (
                        <span key={c.key} className="min-w-0 text-[13px]">
                          <span className="block text-[12px] text-muted">{c.label}</span>
                          <span className="block break-words">{c.cell ? c.cell(r) : c.value(r)}</span>
                        </span>
                      ),
                    )}
                  </span>
                </>
              );
              return (
                <li key={rowKey(r)}>
                  {onOpen ? (
                    <button type="button" className="block w-full px-4 py-3.5 text-left" onClick={() => onOpen(r)}>
                      {body}
                    </button>
                  ) : (
                    <div className="px-4 py-3.5">{body}</div>
                  )}
                </li>
              );
            })}
            {shown.length > phone && (
              <li className="p-4 text-center">
                <Button onClick={() => setPhone(phone + 60)}>Show more ({(shown.length - phone).toLocaleString("en-IN")})</Button>
              </li>
            )}
          </ul>
        </>
      )}
    </section>
  );
}
