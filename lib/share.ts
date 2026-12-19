import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from "lz-string";
import { PERSON_COLORS, uid, type Bill, type Charge } from "./types";

/**
 * The whole bill travels inside the URL hash (/s#...), so it never reaches a
 * server. Compact positional arrays keep links short enough for WhatsApp.
 */
type Packed = [
  1,
  string, // title
  number, // createdAt
  [string, number][], // people: name, color
  [string, number, number, [number, number][]][], // items: name, qty, unit, claims [personIndex, portions]
  [0 | 1, number], // discount [isPct, value]
  [0 | 1, number], // service
  [0 | 1, number, string], // tax + label
  0 | 1, // service taxed
  [number, number][], // payers [personIndex, amount or -1 for "the rest"]
  string, // note
];

const packCharge = (c: Charge): [0 | 1, number] => [c.mode === "pct" ? 1 : 0, c.value];

export function encodeBill(bill: Bill): string {
  const index = new Map(bill.people.map((p, i) => [p.id, i]));
  const packed: Packed = [
    1,
    bill.title,
    bill.createdAt,
    bill.people.map((p) => [p.name, p.color]),
    bill.items.map((it) => [
      it.name,
      it.qty,
      it.unit,
      Object.entries(it.claims)
        .filter(([id, n]) => n > 0 && index.has(id))
        .map(([id, n]) => [index.get(id)!, n]),
    ]),
    packCharge(bill.discount),
    packCharge(bill.service),
    [...packCharge(bill.tax), bill.tax.label],
    bill.serviceTaxed ? 1 : 0,
    bill.payers
      .filter((p) => index.has(p.personId))
      .map((p) => [index.get(p.personId)!, p.amount ?? -1]),
    bill.note,
  ];
  return compressToEncodedURIComponent(JSON.stringify(packed));
}

// ---- decoding: the link is untrusted input, so check every field ----

/** Far more than 30 people and 200 items need. */
const MAX_UNPACKED = 200_000;
const URI_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$";

/**
 * A tiny packed text can unpack to 100 MB. lz-string has no size limit, so this
 * walks the packed text first and adds up only the lengths, without building anything.
 */
export function unpacksWithin(packed: string, max = MAX_UNPACKED): boolean {
  let pos = 0;
  let bit = 0;
  const read = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const c = pos < packed.length ? URI_CHARS.indexOf(packed[pos] === " " ? "+" : packed[pos]) : 0;
      if ((c >> (5 - bit)) & 1) v += 2 ** i;
      if (++bit === 6) {
        bit = 0;
        pos++;
      }
    }
    return v;
  };
  const first = read(2);
  if (first === 2) return true;
  if (first === 3) return false; // not a real start code, and lz-string would read on regardless
  read(first === 1 ? 16 : 8);
  const lengths = [0, 0, 0, 1]; // the first three codes are instructions, not text
  let bits = 3;
  let room = 4;
  let last = 1;
  let total = 1;
  const grow = () => {
    if (--room === 0) room = 2 ** bits++;
  };
  while (pos < packed.length) {
    let code = read(bits);
    if (code === 2) return true;
    if (code < 2) {
      read(code === 1 ? 16 : 8);
      code = lengths.push(1) - 1;
      grow();
    }
    if (code > lengths.length) return true; // broken text: lz-string gives up here too
    const len = code === lengths.length ? last + 1 : lengths[code];
    total += len;
    if (total > max) return false;
    lengths.push(last + 1);
    grow();
    last = len;
  }
  return true;
}


const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const MAX_RP = 999_999_999;

function unpackCharge(v: unknown): Charge {
  const a = arr(v, 2);
  const mode = a[0] === 1 ? "pct" : "amount";
  return { mode, value: num(a[1], 0, mode === "pct" ? 100 : MAX_RP) };
}

export function decodeBill(hash: string): Bill | null {
  try {
    const packed = hash.replace(/^#/, "");
    if (!unpacksWithin(packed)) return null;
    const json = decompressFromEncodedURIComponent(packed);
    if (!json) return null;
    const p = JSON.parse(json) as unknown[];
    if (!Array.isArray(p) || p[0] !== 1) return null;

    // Stable ids (p0, p1…) so a transfer key like "p0>p2" means the same on every phone.
    const people = arr(p[3], 30).map((raw, i) => {
      const a = arr(raw, 2);
      return { id: `p${i}`, name: str(a[0], 40) || "Friend", color: Math.floor(num(a[1], 0, PERSON_COLORS.length - 1)) };
    });
    const items = arr(p[4], 200).map((raw, i) => {
      const a = arr(raw, 4);
      const claims: Record<string, number> = {};
      for (const c of arr(a[3], 30)) {
        const [pi, n] = arr(c, 2);
        const person = people[Math.floor(num(pi, 0, people.length))];
        if (person) claims[person.id] = Math.floor(num(n, 0, 99));
      }
      return {
        id: `i${i}`,
        name: str(a[0], 80) || "Item",
        qty: Math.floor(num(a[1], 1, 999)),
        unit: Math.round(num(a[2], 0, MAX_RP)),
        claims,
      };
    });
    const taxRaw = arr(p[7], 3);
    const payers = arr(p[9], 30)
      .map((raw) => {
        const [pi, amt] = arr(raw, 2);
        const person = people[Math.floor(num(pi, 0, people.length))];
        if (!person) return null;
        return { personId: person.id, amount: amt === -1 ? null : Math.round(num(amt, 0, MAX_RP)) };
      })
      .filter((x) => x !== null);

    const createdAt = num(p[2], 0, 4102444800000) || Date.now();
    return {
      id: uid(),
      title: str(p[1], 80),
      createdAt,
      updatedAt: createdAt,
      people,
      items,
      discount: unpackCharge(p[5]),
      service: unpackCharge(p[6]),
      tax: { ...unpackCharge(taxRaw), label: str(taxRaw[2], 20) || "Tax" },
      serviceTaxed: p[8] !== 0,
      payers,
      note: str(p[10], 300),
      settled: [],
    };
  } catch {
    return null;
  }
}

export function shareUrl(bill: Bill): string {
  return `${window.location.origin}/s#${encodeBill(bill)}`;
}

/** Live links carry only a random token: /s#live=<token>. The bill itself is on the server. */
export const LIVE_TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function liveUrl(token: string): string {
  return `${window.location.origin}/s#live=${token}`;
}

/** The link token of the bill's live copy, or the plain link when it isn't live. */
export function linkFor(bill: Bill): string {
  return bill.live ? liveUrl(bill.live.token) : shareUrl(bill);
}

export function liveTokenFromHash(hash: string): string | null {
  const m = hash.replace(/^#/, "").match(/^live=(.+)$/);
  return m && LIVE_TOKEN.test(m[1]) ? m[1] : null;
}
