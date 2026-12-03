"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from "react";
import { cx } from "./kit";

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">;

/** Digits typed as text, stored as a whole number in the smallest unit (paise, thousandths, basis points). */
export function NumInput({ value, onChange, scale = 1, dp, unit, className, ...rest }: InputProps & { value: number | undefined; onChange: (v: number | undefined) => void; scale?: number; dp?: number; unit?: string }) {
  const show = (v: number | undefined) => (v === undefined || v === null || Number.isNaN(v) ? "" : String(+(v / scale).toFixed(dp ?? (scale === 1 ? 6 : 3))));
  const [text, setText] = useState(show(value));
  const sent = useRef(value);
  useEffect(() => {
    // Only when the value changed from outside: never rewrite what is being typed.
    if (value !== sent.current) {
      sent.current = value;
      setText(show(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <span className="relative block">
      <input
        {...rest}
        className={cx("input tnum", unit && "pr-14", className)}
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          const t = e.target.value.replace(/,/g, "").trim();
          if (!/^-?\d*\.?\d*$/.test(t)) return;
          setText(e.target.value);
          const n = t === "" || t === "-" || t === "." ? undefined : Number(t);
          const out = n === undefined ? undefined : scale === 1 ? n : Math.round(n * scale);
          sent.current = out;
          onChange(out);
        }}
      />
      {unit && <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[13px] text-muted">{unit}</span>}
    </span>
  );
}

/** Enter goes to the next field, Ctrl+S saves. */
export function formKeys(save: () => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      save();
      return;
    }
    const el = e.target as HTMLElement;
    if (e.key !== "Enter" || !(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("input:not(:disabled),select:not(:disabled),textarea:not(:disabled)")].filter((x) => x.offsetParent !== null);
    const next = all[all.indexOf(el) + 1];
    if (next) next.focus();
    else save();
  };
}

export function Choices({ value, options, onChange, disabled, id }: { value: string[]; options: { value: string; label: string }[]; onChange: (v: string[]) => void; disabled?: boolean; id?: string }) {
  return (
    <div id={id} role="group" className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button key={o.value} type="button" aria-pressed={on} disabled={disabled} onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])} className={cx("h-9 rounded-full border px-3.5 text-[13.5px] disabled:opacity-60", on ? "border-deep bg-deep text-white" : "border-line-2 bg-white hover:border-mid")}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
