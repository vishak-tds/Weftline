"use client";

import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { Dialog as RDialog, Popover as RPopover, Switch as RSwitch } from "radix-ui";
import type { Tone } from "./tone";
export type { Tone } from "./tone";

export const cx = (...parts: unknown[]): string => parts.filter((p) => typeof p === "string" && p !== "").join(" ");

/* ---------- buttons ---------- */
type Variant = "dark" | "tint" | "line" | "ghost" | "bad";
export function Button({ variant = "line", small, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  return <button type="button" className={cx("btn", `btn-${variant}`, small && "btn-sm", className)} {...rest} />;
}
export function ButtonLink({ variant = "line", small, className, ...rest }: ComponentProps<typeof Link> & { variant?: Variant; small?: boolean }) {
  return <Link className={cx("btn", `btn-${variant}`, small && "btn-sm", className)} {...rest} />;
}
export function Round({ label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={cx("round", className)} {...rest} />;
}
export function RoundLink({ label, href, className, children }: { label: string; href: string; className?: string; children?: ReactNode }) {
  return (
    <Link href={href} aria-label={label} title={label} className={cx("round", className)}>
      {children ?? <ArrowUpRight size={16} />}
    </Link>
  );
}

/* ---------- surfaces ---------- */
export function Card({ className, children, ...rest }: ComponentProps<"section">) {
  return (
    <section className={cx("card p-5", className)} {...rest}>
      {children}
    </section>
  );
}
export function CardHead({ icon, title, sub, action }: { icon?: ReactNode; title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2.5">
      <div className="min-w-[min(100%,190px)] flex-1">
        <h2 className="flex items-center gap-2 text-[16px] font-medium">
          {icon && <span className="text-ink/70 [&>svg]:size-[17px]">{icon}</span>}
          {title}
        </h2>
        {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
      </div>
      {action && <div className="flex max-w-full min-w-0 flex-none items-center gap-2 [&>*]:max-w-full [&>*]:min-w-0">{action}</div>}
    </div>
  );
}

/* ---------- status ---------- */
const TONE_CLASS: Record<Tone, string> = {
  good: "bg-good-bg text-good-ink",
  warn: "bg-warn-bg text-warn-ink",
  bad: "bg-bad-bg text-bad-ink",
  info: "bg-info-bg text-info-ink",
  plain: "bg-well text-muted",
};
const TONE_ICON: Record<Tone, ReactNode> = {
  good: <CircleCheck size={13} aria-hidden />,
  warn: <TriangleAlert size={13} aria-hidden />,
  bad: <CircleAlert size={13} aria-hidden />,
  info: <Info size={13} aria-hidden />,
  plain: null,
};
export function Pill({ tone = "plain", children, icon = true, className }: { tone?: Tone; children: ReactNode; icon?: boolean; className?: string }) {
  return (
    <span className={cx("pill", TONE_CLASS[tone], className)}>
      {icon && TONE_ICON[tone]}
      {children}
    </span>
  );
}
/** The small round mark Mediora puts after a figure. Always paired with words nearby. */
export function Mark({ tone, label, size = 18 }: { tone: "good" | "warn" | "bad"; label: string; size?: number }) {
  const bg = { good: "var(--color-good)", warn: "var(--color-warn)", bad: "var(--color-bad)" }[tone];
  return (
    <span role="img" aria-label={label} title={label} className="inline-grid flex-none place-items-center rounded-full text-white" style={{ width: size, height: size, background: bg }}>
      {tone === "good" ? <Check size={size * 0.62} strokeWidth={3} /> : tone === "bad" ? <X size={size * 0.62} strokeWidth={3} /> : <span className="text-[0.68em] leading-none font-bold">!</span>}
    </span>
  );
}

const AVATAR = ["#3a6fd0", "#8a4fc0", "#14786a", "#a05a14", "#a1405f", "#4d6178"];
export function Avatar({ name, size = 34 }: { name: string; size?: number }) {
  const initials = name
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("");
  const h = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return (
    <span className="inline-grid flex-none place-items-center rounded-full font-semibold text-white" style={{ width: size, height: size, fontSize: size * 0.36, background: AVATAR[h % AVATAR.length] }} aria-hidden>
      {initials}
    </span>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="font-display text-lg">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ---------- form controls ---------- */
export function Field({ label, hint, error, required, wide, children }: { label: string; hint?: string; error?: string; required?: boolean; wide?: boolean; children: (p: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={cx("min-w-0", wide && "sm:col-span-2")}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">
        {label}
        {required && (
          <span className="text-bad-ink" aria-hidden>
            {" "}
            *
          </span>
        )}
      </label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": note ? `${id}-n` : undefined })}
      {note && (
        <p id={`${id}-n`} className={cx("mt-1 text-[12.5px]", error ? "text-bad-ink" : "text-muted")}>
          {note}
        </p>
      )}
    </div>
  );
}
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <RSwitch.Root checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} className="relative h-6 w-10 flex-none rounded-full bg-line-2 transition-colors data-[disabled]:opacity-50 data-[state=checked]:bg-deep">
      <RSwitch.Thumb className="block size-[18px] translate-x-[3px] rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[19px]" />
    </RSwitch.Root>
  );
}
export function Segmented<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: { value: V; label: string }[]; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // On a narrow screen the group scrolls sideways; keep the chosen option in view.
  useEffect(() => {
    const s = ref.current;
    const b = s?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!s || !b || s.scrollWidth <= s.clientWidth) return;
    if (b.offsetLeft + b.offsetWidth > s.scrollLeft + s.clientWidth) s.scrollLeft = b.offsetLeft + b.offsetWidth - s.clientWidth + 3;
    else if (b.offsetLeft < s.scrollLeft) s.scrollLeft = b.offsetLeft - 3;
  }, [value]);
  return (
    <div ref={ref} className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- overlays ---------- */
export function Drawer({ open, onClose, title, sub, children, footer, width = 560 }: { open: boolean; onClose: () => void; title: string; sub?: ReactNode; children: ReactNode; footer?: ReactNode; width?: number }) {
  return (
    <RDialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className="overlay" />
        <RDialog.Content aria-describedby={undefined} className="slide-in fixed inset-y-0 right-0 z-[70] flex w-full flex-col bg-white shadow-pop sm:inset-y-3 sm:right-3 sm:rounded-[28px]" style={{ maxWidth: width }}>
          <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-4">
            <div className="min-w-0">
              <RDialog.Title className="text-[22px] leading-tight font-light">{title}</RDialog.Title>
              {sub && <div className="mt-1 text-muted">{sub}</div>}
            </div>
            <RDialog.Close asChild>
              <Round label="Close">
                <X size={16} />
              </Round>
            </RDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
export function Modal({ open, onClose, title, children, footer, width = 460 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  return (
    <RDialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className="overlay" />
        <RDialog.Content aria-describedby={undefined} className="rise pop fixed top-1/2 left-1/2 z-[70] max-h-[90dvh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto p-6" style={{ maxWidth: width }}>
          <RDialog.Title className="text-[20px] font-light">{title}</RDialog.Title>
          <div className="mt-3">{children}</div>
          {footer && <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
export function Popover({ trigger, children, align = "end", width = 320, open, onOpenChange, label }: { trigger: ReactNode; children: ReactNode; align?: "start" | "center" | "end"; width?: number; open?: boolean; onOpenChange?: (o: boolean) => void; label: string }) {
  return (
    <RPopover.Root open={open} onOpenChange={onOpenChange}>
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content aria-label={label} align={align} sideOffset={10} collisionPadding={12} className="pop rise z-[80] max-w-[calc(100vw-24px)]" style={{ width }}>
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}
export const PopoverClose = RPopover.Close;
