"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Command } from "cmdk";
import { Check, ChevronDown, Download, FileText, X } from "lucide-react";
import { fmtMoment } from "@/engine/dates";
import type { R } from "@/domain/core";
import type { PdfDoc } from "@/outputs/pdf";
import { Button, Empty, Field, Modal, Popover, cx } from "./kit";
import { useDb, useQuery, useToast, type RunResult } from "./provider";

/* ---------- searchable choice ---------- */
export interface Opt {
  value: string;
  label: string;
  note?: string;
}
export function Picker({ value, onChange, options, placeholder = "Choose", disabled, clearable, label, ...field }: { value: string; onChange: (v: string) => void; options: Opt[]; placeholder?: string; disabled?: boolean; clearable?: boolean; /** Needed when the picker has no field label. */ label?: string; id?: string; "aria-invalid"?: true; "aria-describedby"?: string }) {
  const [open, setOpen] = useState(false);
  const now = options.find((o) => o.value === value);
  return (
    <div className="relative">
      <Popover
        label={label ?? placeholder}
        open={open}
        onOpenChange={setOpen}
        align="start"
        width={360}
        trigger={
          <button type="button" {...field} disabled={disabled} aria-label={label ? `${label}: ${now?.label ?? "not chosen"}` : undefined} className={cx("input flex items-center gap-2 text-left", !now && "text-muted", clearable && now && "!pr-11")}>
            <span className="min-w-0 grow truncate">{now ? now.label : placeholder}</span>
            {now?.note && <span className="hidden min-w-0 shrink-[1000] truncate text-[12.5px] text-muted lg:block">{now.note}</span>}
            <ChevronDown size={16} className="flex-none text-muted" aria-hidden />
          </button>
        }
      >
        <Command label={label ?? placeholder}>
          <Command.Input autoFocus placeholder="Type to search" className="h-11 w-full rounded-t-[20px] border-b border-line bg-transparent px-4 outline-none placeholder:text-muted" />
          <Command.List className="max-h-[300px] overflow-y-auto p-1.5">
            <Command.Empty className="px-4 py-6 text-center text-muted">Nothing matches.</Command.Empty>
            {options.map((o) => (
              <Command.Item
                key={o.value}
                value={`${o.label} ${o.note ?? ""} ${o.value}`}
                onSelect={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 data-[selected=true]:bg-well"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.note && <span className="block truncate text-[12.5px] text-muted">{o.note}</span>}
                </span>
                {o.value === value && <Check size={15} className="flex-none" aria-hidden />}
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      </Popover>
      {clearable && now && !disabled && (
        <button type="button" aria-label={`Clear ${label ?? now.label}`} onClick={() => onChange("")} className="absolute top-1/2 right-3 grid size-6 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-well hover:text-ink">
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

/* ---------- reading ---------- */
export function Facts({ rows, cols = 2 }: { rows: [string, ReactNode][]; cols?: 2 | 3 | 4 }) {
  return (
    <dl className={cx("grid grid-cols-2 gap-2.5", cols === 3 && "md:grid-cols-3", cols === 4 && "md:grid-cols-4")}>
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0 rounded-[18px] bg-well px-4 py-3">
          <dt className="text-[13px] text-muted">{k}</dt>
          <dd className="font-medium break-words">{v === "" || v === undefined || v === null ? "–" : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A plain table inside a document. */
export function Lines({ label, head, rows, foot, right = [], onRow }: { label: string; head: string[]; rows: { key: string; cells: ReactNode[]; note?: ReactNode }[]; foot?: ReactNode[]; right?: number[]; onRow?: (key: string) => void }) {
  return (
    <div className="-mx-1 overflow-x-auto px-1" tabIndex={0} role="region" aria-label={label}>
      <table className="tbl" aria-label={label}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} className={right.includes(i) ? "r" : ""} scope="col">
                {h || <span className="sr-only">Action</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} data-click={onRow ? "" : undefined} onClick={onRow && (() => onRow(r.key))}>
              {r.cells.map((c, i) => (
                <td key={i} className={right.includes(i) ? "r whitespace-nowrap" : i === 0 ? "py-2 max-md:min-w-[8.5rem]" : "py-2 max-md:min-w-[5.75rem]"}>
                  {c}
                  {i === 0 && r.note && <span className="block text-[12.5px] text-muted">{r.note}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr>
              {foot.map((c, i) => (
                <td key={i} className={cx("font-semibold", right.includes(i) && "r whitespace-nowrap")}>
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

export interface Step {
  label: string;
  note?: string;
  state: "done" | "now" | "todo" | "bad";
}
const STEP_WORD = { done: "Done", now: "Now", todo: "To do", bad: "Stopped" } as const;
/** Where a document stands. The word under each dot says what its colour says. */
export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex gap-0 overflow-x-auto pb-1" tabIndex={0} role="list" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s.label} className="relative min-w-[112px] flex-1 pr-3" aria-current={s.state === "now" ? "step" : undefined}>
          {i < steps.length - 1 && <span className={cx("absolute top-[11px] right-0 left-6 h-[2px]", s.state === "done" ? "bg-deep" : "bg-line-2")} aria-hidden />}
          <span className={cx("relative z-[1] grid size-6 place-items-center rounded-full border-2 text-[12px] font-semibold", s.state === "done" && "border-deep bg-deep text-white", s.state === "now" && "border-deep bg-white text-deep", s.state === "todo" && "border-line-2 bg-white text-muted", s.state === "bad" && "border-bad bg-bad-bg text-bad-ink")} aria-hidden>
            {s.state === "done" ? <Check size={13} strokeWidth={3} /> : s.state === "bad" ? <X size={13} strokeWidth={3} /> : i + 1}
          </span>
          <span className="mt-1.5 block text-[13.5px] font-medium">{s.label}</span>
          <span className="block text-[12.5px] text-muted">{s.note || STEP_WORD[s.state]}</span>
        </li>
      ))}
    </ol>
  );
}

export function History({ id }: { id: string }) {
  const rows = useQuery((r) => [...r.by("audit", "ref", id)].sort((a, b) => b.seq - a.seq).map((a) => ({ a, by: r.get("users", a.userId)?.name ?? "System" })), [id]);
  if (rows.length === 0) return <Empty title="No changes yet" />;
  return (
    <ol className="space-y-4 border-l border-line-2 pl-5">
      {rows.map(({ a, by }) => (
        <li key={a.id} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2 rounded-full bg-deep ring-4 ring-white" aria-hidden />
          <p>{a.summary}</p>
          <p className="text-[13px] text-muted">
            {by} · {fmtMoment(a.at)}
          </p>
        </li>
      ))}
    </ol>
  );
}

/** A coloured chip beside a shade's code and name. */
export function Swatch({ hex, size = 16 }: { hex?: string; size?: number }) {
  return <span className="inline-block flex-none rounded-md border border-black/10 align-[-3px]" style={{ width: size, height: size, background: hex || "repeating-linear-gradient(45deg,#e9eef5 0 4px,#fff 4px 8px)" }} aria-hidden />;
}

/** One message for a form that failed, with the fields under it. */
export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-2xl bg-bad-bg px-4 py-3 text-bad-ink">
      {message}
    </p>
  );
}

/* ---------- asking ---------- */
/** A button that needs a reason before it acts. */
export function ReasonButton({ label, title, text, hint, confirm, done, variant = "line", small, optional, onRun }: { label: ReactNode; title: string; text?: string; hint?: string; confirm: string; done?: string; variant?: "line" | "bad" | "ghost" | "dark"; small?: boolean; optional?: boolean; onRun: (reason: string) => RunResult<unknown> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const toast = useToast();
  const go = () => {
    const res = onRun(reason.trim());
    if (res.ok) {
      setOpen(false);
      setReason("");
      if (done) toast("good", done);
    } else setError(res.fields.reason ?? res.message);
  };
  return (
    <>
      <Button variant={variant} small={small} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Go back</Button>
            <Button variant={variant === "bad" ? "bad" : "dark"} onClick={go}>
              {confirm}
            </Button>
          </>
        }
      >
        {text && <p className="mb-4">{text}</p>}
        <Field label="Reason" hint={hint} required={!optional} error={error}>
          {(p) => <textarea {...p} className="input" rows={3} value={reason} onChange={(e) => (setReason(e.target.value), setError(undefined))} />}
        </Field>
      </Modal>
    </>
  );
}

/* ---------- files ---------- */
/** Makes a PDF from live data, shows it, and downloads it. */
export function PdfButton({ make, label = "PDF", small, variant = "line" }: { make: (r: R) => PdfDoc; label?: string; small?: boolean; variant?: "line" | "dark" | "ghost" }) {
  const db = useDb();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ url: string; file: string; title: string } | null>(null);
  useEffect(() => () => (shown ? URL.revokeObjectURL(shown.url) : undefined), [shown]);
  const open = async () => {
    setBusy(true);
    try {
      const { loadFonts, renderPdf } = await import("@/outputs/pdf");
      const spec = make(db);
      const doc = renderPdf(spec, await loadFonts());
      setShown({ url: URL.createObjectURL(doc.output("blob")), file: `${spec.file}.pdf`, title: `${spec.title} ${spec.number}` });
    } catch (e) {
      console.error(e);
      toast("bad", "The PDF could not be made.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button small={small} variant={variant} onClick={() => void open()} disabled={busy}>
        <FileText size={15} aria-hidden /> {label}
      </Button>
      <Modal
        open={!!shown}
        onClose={() => setShown(null)}
        title={shown?.title ?? ""}
        width={860}
        footer={
          shown && (
            <a className="btn btn-dark" href={shown.url} download={shown.file}>
              <Download size={15} aria-hidden /> Download PDF
            </a>
          )
        }
      >
        {shown && <iframe src={`${shown.url}#toolbar=0&navpanes=0`} title={shown.title} className="hidden h-[68dvh] w-full rounded-2xl border border-line md:block" />}
        <p className="text-muted md:hidden">The document is ready. Download it to read or share it.</p>
      </Modal>
    </>
  );
}

/** Opens the file chooser and hands over one file. */
export function FileButton({ label, accept, onFile, small }: { label: ReactNode; accept: string; onFile: (f: File) => void; small?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <>
      <label htmlFor={id} className={cx("btn btn-line cursor-pointer focus-within:outline-2 focus-within:outline-deep", small && "btn-sm")}>
        {label}
        <input
          ref={ref}
          id={id}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = "";
          }}
        />
      </label>
    </>
  );
}

/* ---------- address bar ---------- */
/** A record being read and a record being made are never open together. */
const APART: Record<string, string[]> = { id: ["new", "item"], new: ["id", "item"] };
/** Changes several address values in one step: an empty value removes it. */
export function useSetParams(): (changes: Record<string, string>) => void {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  return (changes) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const q = next.toString();
    router.push(q ? `${path}?${q}` : path, { scroll: false });
  };
}
/** One value kept in the address bar, so a link can open it and Back closes it. */
export function useParam(name: string): [string, (v: string) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  return [
    params.get(name) ?? "",
    (v) => {
      const next = new URLSearchParams(params.toString());
      if (v) next.set(name, v);
      else next.delete(name);
      for (const other of APART[name] ?? []) next.delete(other);
      const q = next.toString();
      router.push(q ? `${path}?${q}` : path, { scroll: false });
    },
  ];
}
