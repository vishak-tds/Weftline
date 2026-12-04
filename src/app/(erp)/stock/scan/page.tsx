"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Camera, CameraOff, ImageUp, ScanLine, Search } from "lucide-react";
import { findCode, type Found } from "@/domain/lookup";
import { Button, Card, CardHead, Empty } from "@/ui/kit";
import { AreaPage } from "@/ui/page";
import { FileButton } from "@/ui/parts";
import { useCan, useDb, useMe } from "@/ui/provider";

interface Seen {
  text: string;
  found?: Found;
}

export default function ScanPage() {
  const db = useDb();
  const can = useCan();
  const { tenant } = useMe();
  const [text, setText] = useState("");
  const [seen, setSeen] = useState<Seen[]>([]);
  const [camera, setCamera] = useState(false);
  const [note, setNote] = useState("");
  const look = (raw: string) => {
    const t = raw.trim();
    if (!t) return setNote("Type the code first.");
    setNote("");
    const hit = findCode(db, tenant.id, t);
    setSeen((s) => (s[0]?.text === t ? s : [{ text: t, found: hit && can(hit.module) ? hit : undefined }, ...s.filter((x) => x.text !== t)].slice(0, 12)));
  };
  const picture = async (file: File) => {
    const url = URL.createObjectURL(file);
    try {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      look((await new BrowserMultiFormatReader().decodeFromImageUrl(url)).getText());
    } catch {
      setNote("No barcode or QR code was found in that picture. Try a closer, sharper one.");
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  const [last, ...before] = seen;
  return (
    <AreaPage area="stock" title="Scan" sub="Read a barcode or QR code by camera, from a picture, with a hand scanner, or type the code." access={{ module: "inventory" }}>
      <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-2">
        <Card>
          <CardHead icon={<ScanLine />} title="Look up a code" />
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              look(text);
              setText("");
            }}
          >
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Code</span>
              <Search size={16} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted" aria-hidden />
              <input className="input tnum !pl-10" autoComplete="off" placeholder="Package, lot or document number" value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <Button variant="dark" type="submit">
              Look up
            </Button>
          </form>
          <p className="mt-2 text-[13px] text-muted">A hand scanner types here by itself.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => (setNote(""), setCamera(!camera))}>
              {camera ? <CameraOff size={15} aria-hidden /> : <Camera size={15} aria-hidden />} {camera ? "Stop the camera" : "Use the camera"}
            </Button>
            <FileButton accept="image/*" onFile={(f) => void picture(f)} label={<><ImageUp size={15} aria-hidden /> Read a picture</>} />
          </div>
          {camera && (
            <Viewer
              onCode={look}
              onFail={(m) => {
                setCamera(false);
                setNote(m);
              }}
            />
          )}
          {note && (
            <p role="alert" className="mt-4 rounded-[18px] bg-warn-bg px-4 py-3 text-warn-ink">
              {note}
            </p>
          )}
        </Card>
        <Card>
          <CardHead title={last ? "Result" : "Nothing looked up yet"} />
          <div aria-live="polite">{last ? last.found ? <Hit s={last} big /> : <Empty title={`Nothing has the code ${last.text}`}>Check the letters and numbers, or try another label.</Empty> : <p className="text-muted">A package opens its trace. A document number opens the document.</p>}</div>
          {before.length > 0 && (
            <>
              <h3 className="mt-6 mb-2 text-[13px] text-muted">Looked up before</h3>
              <ul className="divide-y divide-line">
                {before.map((s) => (
                  <li key={s.text} className="py-2">
                    {s.found ? <Hit s={s} /> : <span className="text-muted">{s.text}: not found</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </AreaPage>
  );
}

function Hit({ s, big }: { s: Seen; big?: boolean }) {
  const f = s.found!;
  return (
    <Link href={f.href} className={big ? "flex items-center justify-between gap-3 rounded-[20px] bg-well p-5 hover:bg-info-bg" : "flex items-center justify-between gap-3 hover:underline"}>
      <span className="min-w-0">
        <span className="block text-[13px] text-muted">{f.kind}</span>
        <span className={big ? "block text-[20px] font-medium break-words" : "block truncate"}>{f.title}</span>
        {big && <span className="block text-muted">{f.note}</span>}
      </span>
      <ArrowRight size={18} aria-hidden className="shrink-0" />
    </Link>
  );
}

function Viewer({ onCode, onFail }: { onCode: (t: string) => void; onFail: (m: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const on = useRef({ onCode, onFail });
  useEffect(() => {
    on.current = { onCode, onFail };
  });
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) return on.current.onFail("The camera works only on this computer or over a secure (https) address. Type the code instead.");
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const c = await new BrowserMultiFormatReader().decodeFromVideoDevice(undefined, video.current!, (res) => res && on.current.onCode(res.getText()));
        if (gone) c.stop();
        else stop = () => c.stop();
      } catch {
        if (!gone) on.current.onFail("The camera could not be opened. Allow it in the browser, or type the code.");
      }
    })();
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
  return <video ref={video} className="mt-4 aspect-video w-full rounded-[20px] bg-ink object-cover" muted playsInline aria-label="Camera picture" />;
}
