import { rule, type R } from "../core";
import type { Location, LocationUse } from "../schema";

export const USE_NAME: Record<LocationUse, string> = {
  bale: "Bales and fibre",
  yarn: "Yarn",
  beam: "Beams and warp sets",
  grey: "Grey goods",
  finished: "Finished fabric",
  stores: "Stores and spares",
  floor: "Production floor",
  qc: "Inspection",
  waste: "Waste",
  goods: "Packed goods",
  dyes: "Dyes and chemicals",
  trims: "Trims and packing",
  hold: "Goods on hold",
};
/** The unit's first open place for a purpose, or undefined. */
export const findPlace = (r: R, unitId: string, use: LocationUse): Location | undefined => r.by("locations", "unit", unitId).find((l) => l.active && l.use === use);
/** The unit's place for a purpose. Settings, Units and locations, is where it is set. */
export function placeFor(r: R, unitId: string, use: LocationUse): Location {
  const l = findPlace(r, unitId, use);
  rule(l, `${r.get("units", unitId)?.name ?? "This unit"} has no location used for ${USE_NAME[use].toLowerCase()}. Set one in Units and locations.`);
  return l;
}
