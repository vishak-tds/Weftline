import type { Machine } from "../schema";

export interface MachineSpec {
  rpm: number;
  widthCm: number;
  spindles: number;
  dia: number;
  gauge: number;
  feeders: number;
}
const read = (text: string, unit: RegExp): number => {
  const m = text.match(new RegExp(`([\\d,.]+)\\s*(?:${unit.source})`, "i"));
  return m ? Number(m[1]!.replace(/,/g, "")) : 0;
};
/** Figures in a machine's capacity line, such as "850 rpm, 190 cm". Zero when it is not given. */
export const machineSpec = (m: Pick<Machine, "capacity">): MachineSpec => ({
  rpm: read(m.capacity, /rpm/),
  widthCm: read(m.capacity, /cm\b/),
  spindles: read(m.capacity, /spindles|drums/),
  dia: read(m.capacity, /in\b/),
  gauge: read(m.capacity, /gauge/),
  feeders: read(m.capacity, /feeders/),
});
