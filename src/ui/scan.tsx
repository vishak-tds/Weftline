"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, ImageUp, Search } from "lucide-react";
import { Button } from "./kit";
import { FileButton } from "./parts";

/** Reads a code by typing, a hand scanner, the camera or a picture, and hands it on. */
export function ScanBox({ onCode, placeholder = "Package, lot or document number" }: { onCode: (code: string) => void; placeholder?: string }) {
  const [text, setText] = useState("");
  const [camera, setCamera] = useState(false);
  const [note, setNote] = useState("");
  const look = (raw: string) => {
    const t = raw.trim();
    if (!t) return setNote("Type the code first.");
    setNote("");
    onCode(t);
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
  return (
    <div>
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
          <input className="input tnum !pl-10" autoComplete="off" placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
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
        <FileButton
          accept="image/*"
          onFile={(f) => void picture(f)}
          label={
            <>
              <ImageUp size={15} aria-hidden /> Read a picture
            </>
          }
        />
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
    </div>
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
