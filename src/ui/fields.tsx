"use client";

import { useState } from "react";
import { fmtDay, isDay } from "@/engine/dates";
import { Field } from "./kit";
import { NumInput } from "./form";
import { Picker, type Opt } from "./parts";

interface Base<V> {
  label: string;
  value: V;
  onChange: (v: V) => void;
  error?: string;
  hint?: string;
  required?: boolean;
  wide?: boolean;
  disabled?: boolean;
}
const shell = <V,>({ label, error, hint, required, wide }: Base<V>) => ({ label, error, hint, required, wide });

export function FText(p: Base<string> & { placeholder?: string }) {
  return <Field {...shell(p)}>{(f) => <input {...f} className="input" disabled={p.disabled} placeholder={p.placeholder} value={p.value} onChange={(e) => p.onChange(e.target.value)} />}</Field>;
}
export function FArea(p: Base<string> & { rows?: number }) {
  return <Field {...shell(p)}>{(f) => <textarea {...f} className="input" rows={p.rows ?? 2} disabled={p.disabled} value={p.value} onChange={(e) => p.onChange(e.target.value)} />}</Field>;
}
export function FDate(p: Base<string> & { min?: string; max?: string }) {
  return (
    <Field {...shell(p)} hint={p.hint ?? (isDay(p.value) ? fmtDay(p.value) : undefined)}>
      {(f) => <input {...f} type="date" className="input" min={p.min} max={p.max} disabled={p.disabled} value={p.value} onChange={(e) => p.onChange(e.target.value)} />}
    </Field>
  );
}
/** A date and a time of day, as the floor writes them. */
export function FMoment(p: Base<string> & { min?: string; max?: string }) {
  return <Field {...shell(p)}>{(f) => <input {...f} type="datetime-local" className="input" min={p.min} max={p.max} disabled={p.disabled} value={p.value} onChange={(e) => p.onChange(e.target.value)} />}</Field>;
}
export function FNum(p: Base<number | undefined> & { scale?: number; dp?: number; unit?: string }) {
  return <Field {...shell(p)}>{(f) => <NumInput {...f} value={p.value} onChange={p.onChange} scale={p.scale} dp={p.dp} unit={p.unit} disabled={p.disabled} />}</Field>;
}
export function FSelect(p: Base<string> & { options: Opt[]; empty?: string }) {
  return (
    <Field {...shell(p)}>
      {(f) => (
        <select {...f} className="input" disabled={p.disabled} value={p.value} onChange={(e) => p.onChange(e.target.value)}>
          {p.empty !== undefined && <option value="">{p.empty}</option>}
          {p.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
export function FPick(p: Base<string> & { options: Opt[]; placeholder?: string; clearable?: boolean }) {
  return <Field {...shell(p)}>{(f) => <Picker {...f} value={p.value} onChange={p.onChange} options={p.options} placeholder={p.placeholder} disabled={p.disabled} clearable={p.clearable} />}</Field>;
}

/** Form state with errors that clear as soon as their field is touched. */
export function useForm<S extends object>(start: S | (() => S)) {
  const [v, setV] = useState<S>(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  return {
    v,
    errors,
    setErrors,
    set: (patch: Partial<S>) => {
      setV((s) => ({ ...s, ...patch }));
      const keys = Object.keys(patch);
      setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !keys.some((x) => k === x || k.startsWith(`${x}.`)))));
    },
    reset: setV,
    /** Props for a field: its value, what to do on change, and its error. */
    f: <K extends keyof S & string>(k: K) => ({
      value: v[k],
      onChange: (x: S[K]) => {
        setV((s) => ({ ...s, [k]: x }));
        setErrors((e) => Object.fromEntries(Object.entries(e).filter(([n]) => n !== k)));
      },
      error: errors[k],
    }),
  };
}
