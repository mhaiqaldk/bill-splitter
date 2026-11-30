import type { Transfer } from "./settle";
import type { Bill } from "./types";

/**
 * Shared by the browser and the server. On the server a transfer is keyed by
 * person position ("0>2"), so it means the same thing on every phone no matter
 * which local ids each phone uses.
 */
export function serverKey(bill: Bill, t: Pick<Transfer, "from" | "to">): string | null {
  const i = bill.people.findIndex((p) => p.id === t.from);
  const j = bill.people.findIndex((p) => p.id === t.to);
  return i < 0 || j < 0 ? null : `${i}>${j}`;
}

/** Server keys ("0>2") back to this bill's own transfer keys ("abc>xyz"). */
export function localKeys(bill: Bill, keys: string[]): string[] {
  const out: string[] = [];
  for (const k of keys) {
    const m = k.match(/^(\d+)>(\d+)$/);
    const a = m && bill.people[Number(m[1])];
    const b = m && bill.people[Number(m[2])];
    if (a && b) out.push(`${a.id}>${b.id}`);
  }
  return out;
}

/** Short fingerprint of an encoded bill, to know whether the server copy is up to date. */
export function fingerprint(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${s.length.toString(36)}.${(h >>> 0).toString(36)}`;
}

export type LiveGet = { success: true; data: string; paid: string[] };
export type LiveCreated = { success: true; token: string; owner: string };
