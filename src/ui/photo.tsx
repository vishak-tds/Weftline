"use client";

import { useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { MAX_PHOTO } from "@/domain/floor/commands";
import { Button, Round } from "./kit";

/** Shrinks a picture until it fits inside a record. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error("bad image"));
      i.src = url;
    });
    for (const [side, q] of [
      [720, 0.62],
      [560, 0.55],
      [420, 0.5],
      [320, 0.45],
    ] as const) {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL("image/jpeg", q);
      if (data.length <= MAX_PHOTO) return data;
    }
    throw new Error("too large");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Takes a photo with the phone camera, or picks one on a computer. */
export function PhotoInput({ value, onChange, label = "Photo" }: { value: string; onChange: (v: string) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-medium">{label}</p>
      {value ? (
        <div className="relative inline-block">
          {/* A data address, so the image component has nothing to optimise. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt="The photo taken" className="max-h-56 rounded-[18px] border border-line" />
          <Round label="Remove the photo" className="absolute top-2 right-2 bg-white" onClick={() => onChange("")}>
            <X size={15} />
          </Round>
        </div>
      ) : (
        <Button onClick={() => input.current?.click()}>
          <Camera size={16} aria-hidden /> Take a photo
        </Button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            setError("");
            onChange(await shrink(f));
          } catch {
            setError("That picture could not be used. Take it again.");
          }
        }}
      />
      {error && <p className="mt-2 text-[13px] text-bad-ink">{error}</p>}
      <p className="mt-1.5 text-[12.5px] text-muted">The photo is made small and kept with the record.</p>
    </div>
  );
}
