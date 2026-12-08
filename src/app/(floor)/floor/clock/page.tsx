"use client";

import { useState } from "react";
import { LocateFixed, LogIn, LogOut, MapPin } from "lucide-react";
import { fmtTime } from "@/engine/dates";
import { GRACE_M, punch } from "@/domain/floor/commands";
import { checkSite, formatDistance } from "@/domain/floor/geo";
import type { Unit } from "@/domain/schema";
import { Button, Card, Pill, cx } from "@/ui/kit";
import { FArea } from "@/ui/fields";
import { FloorPage, NoFloor, useFloorUnit, useShiftHere } from "@/ui/floor";
import { FormError } from "@/ui/parts";
import { recentPunches } from "@/domain/floor/queries";
import { useMe, useNow, useQuery, useRun } from "@/ui/provider";

export default function ClockPage() {
  const unit = useFloorUnit();
  return (
    <FloorPage title="Clock in or out" sub="At the gate, with your location." access="clock">
      {unit ? <Clock unit={unit} /> : <NoFloor />}
    </FloorPage>
  );
}
interface Place {
  how: "location" | "demo";
  lat: number;
  lng: number;
  accuracy: number;
}
function Clock({ unit }: { unit: Unit }) {
  const { user } = useMe();
  const now = useNow();
  const run = useRun();
  const at = useShiftHere(unit)!;
  const [place, setPlace] = useState<Place>();
  const [finding, setFinding] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [field, setField] = useState<string>();
  const today = useQuery((r) => recentPunches(r, user.id, now), [user.id, now]);
  const inNow = today[0]?.kind === "in";
  const site = unit.site;
  const check = place && site ? checkSite(place, place.accuracy, site, GRACE_M) : undefined;
  const locate = () => {
    setError(undefined);
    if (!navigator.geolocation) return setError("This phone or browser cannot share its place. Use the demo place, or say why below.");
    setFinding(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setFinding(false);
        setPlace({ how: "location", lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) });
      },
      () => {
        setFinding(false);
        setError("Your place could not be found. Allow location for this site, use the demo place, or say why below.");
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  };
  const save = () => {
    const res = run(punch, { unitId: unit.id, kind: inNow ? "out" : "in", at: now, how: place?.how ?? "none", lat: place?.lat ?? 0, lng: place?.lng ?? 0, accuracy: place?.accuracy ?? 0, note }, inNow ? "Clocked out." : "Clocked in.");
    if (res.ok) {
      setPlace(undefined);
      setNote("");
      setError(undefined);
      setField(undefined);
    } else {
      setError(res.message);
      setField(res.fields.note);
    }
  };
  return (
    <div className="space-y-5">
      <Card>
        <p className="text-[13px] text-muted">Now</p>
        <p className="num tnum text-[44px] leading-tight font-light">{fmtTime(now)}</p>
        <p className="mt-1 flex flex-wrap items-center gap-2">
          <Pill tone={inNow ? "good" : "plain"}>{inNow ? "Clocked in" : "Not clocked in"}</Pill>
          <span className="text-[13.5px] text-muted">{inNow ? `since ${fmtTime(today[0]!.at)}` : `Shift ${at.shift}`}</span>
        </p>
      </Card>
      <Card>
        <h2 className="text-[15px] font-medium">Where you are</h2>
        {site ? <p className="mt-1 text-[13.5px] text-muted">The gate counts anyone within {site.radiusM} m, plus up to {GRACE_M} m for the phone&apos;s own error.</p> : <p className="mt-1 text-[13.5px] text-muted">This unit has no gate location set, so say where you are below.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={locate} disabled={finding}>
            <LocateFixed size={16} aria-hidden /> {finding ? "Finding you…" : "Use my location"}
          </Button>
          {site && (
            <Button onClick={() => (setError(undefined), setPlace({ how: "demo", lat: site.lat, lng: site.lng, accuracy: 12 }))}>
              <MapPin size={16} aria-hidden /> At the gate, demo
            </Button>
          )}
        </div>
        {place && (
          <div className={cx("mt-4 rounded-[18px] px-4 py-3", !site ? "bg-well" : check?.inZone ? "bg-good-bg text-good-ink" : "bg-bad-bg text-bad-ink")}>
            <p className="font-medium">{!site ? "Place found" : check?.inZone ? "Inside the gate" : "Outside the gate"}</p>
            <p className="text-[13.5px]">
              {check ? `${formatDistance(check.distanceM)} from the gate, accurate to ${place.accuracy} m.` : `Accurate to ${place.accuracy} m.`}
              {place.how === "demo" && " Simulated: the demo puts you at the gate."}
            </p>
          </div>
        )}
      </Card>
      <FArea label={place && check?.inZone ? "Note" : "Note, needed when outside the gate or without a place"} value={note} onChange={(v) => (setNote(v), setField(undefined))} error={field} />
      <FormError message={field ? undefined : error} />
      <Button variant="dark" className="h-14 w-full justify-center text-[16px]" onClick={save}>
        {inNow ? <LogOut size={18} aria-hidden /> : <LogIn size={18} aria-hidden />} {inNow ? "Clock out" : "Clock in"}
      </Button>
      {today.length > 0 && (
        <section>
          <h2 className="mb-2 text-[15px] font-medium">Today</h2>
          <ul className="divide-y divide-line rounded-[20px] bg-white px-4 shadow-card">
            {today.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-3">
                <span>
                  <span className="font-medium">{p.kind === "in" ? "In" : "Out"}</span> <span className="tnum">{fmtTime(p.at)}</span>
                </span>
                <span className="text-right text-[13px] text-muted">{p.distance >= 0 ? `${p.inside ? "Inside" : "Outside"}, ${formatDistance(p.distance)}${p.how === "demo" ? ", demo" : ""}` : `No place: ${p.note}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
