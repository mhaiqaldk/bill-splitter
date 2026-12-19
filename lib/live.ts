import { settle, type Transfer } from "./settle";
import { computeBill } from "./split";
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

/** Current transfers keyed the server way ("0>2"), always computed from the bill itself. */
export function transfersOf(bill: Bill): Map<string, Transfer> {
  const out = new Map<string, Transfer>();
  for (const t of settle(bill, computeBill(bill)).transfers) {
    const key = serverKey(bill, t);
    if (key) out.set(key, t);
  }
  return out;
}

/**
 * Where each person of the old bill sits in the new one, matched by name
 * (names are unique in the app). Someone who was removed, or whose name
 * appears twice, is left out.
 */
export function movedPeople(before: Bill, after: Bill): Map<number, number> {
  const out = new Map<number, number>();
  before.people.forEach((p, i) => {
    const same = (x: { name: string }) => x.name === p.name;
    if (before.people.filter(same).length === 1 && after.people.filter(same).length === 1) {
      out.set(i, after.people.findIndex(same));
    }
  });
  return out;
}

/**
 * Paid marks (server keys) that still hold after a bill changed: the same two
 * people and exactly the same amount. "Paid Rp30.000" says nothing about Rp930.000.
 */
export function carryPaid(before: Bill, after: Bill, keys: string[]): string[] {
  const old = transfersOf(before);
  const now = transfersOf(after);
  const moved = movedPeople(before, after);
  const out: string[] = [];
  for (const k of keys) {
    const t = old.get(k);
    if (!t) continue;
    const [from, to] = k.split(">").map((i) => moved.get(Number(i)));
    const key = `${from}>${to}`;
    if (now.get(key)?.amount === t.amount) out.push(key);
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
