import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ApiError } from "./api";
import { LIVE_TOKEN, decodeBill } from "./share";
import type postgres from "postgres";
import { sql } from "./db";
import type { Bill } from "./types";

export const MAX_DATA = 30_000;

/** 128 random bits, URL-safe: 22 characters. */
export const newToken = () => randomBytes(16).toString("base64url");

/** Only hashes are stored, so a copy of the database holds no working links. */
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

const notFound = () => new ApiError(404, "BILL_NOT_FOUND", "This bill isn't here any more. Ask for the link again.");

/** The link token travels in the Authorization header, never in the URL. */
export function bearer(req: Request): string {
  const m = req.headers.get("authorization")?.match(/^Bearer (\S+)$/);
  if (!m || !LIVE_TOKEN.test(m[1])) throw notFound();
  return m[1];
}

export type LiveRow = { id: string; owner_hash: string; data: string; all_paid_notified: boolean };

/** Inside a transaction (`tx`) the bill is locked, so an edit and an "I've paid" tap can't cross. */
export async function loadBill(token: string, tx?: postgres.TransactionSql): Promise<LiveRow> {
  const id = hashToken(token);
  const [row] = tx
    ? await tx<LiveRow[]>`
        select id, owner_hash, data, all_paid_notified from live_bills
        where id = ${id} and expires_at > now() for update`
    : await sql()<LiveRow[]>`
        select id, owner_hash, data, all_paid_notified from live_bills
        where id = ${id} and expires_at > now()`;
  if (!row) throw notFound();
  return row;
}

export function checkOwner(row: LiveRow, owner: unknown): void {
  const ok =
    typeof owner === "string" &&
    LIVE_TOKEN.test(owner) &&
    timingSafeEqual(Buffer.from(hashToken(owner), "hex"), Buffer.from(row.owner_hash, "hex"));
  if (!ok) throw new ApiError(403, "NOT_OWNER", "Only the phone that shared this bill can change it.");
}

/** The packed bill is untrusted: size-check it and run it through the same validator as share links. */
export function parseBill(data: unknown): Bill {
  if (typeof data !== "string" || !data) throw new ApiError(400, "BAD_BILL", "That doesn't look like a bill.");
  if (data.length > MAX_DATA) throw new ApiError(413, "BILL_TOO_LARGE", "That bill is too big to share live.");
  const bill = decodeBill(data);
  if (!bill || !bill.items.length || !bill.people.length) {
    throw new ApiError(400, "BAD_BILL", "Add items and people before sharing.");
  }
  return bill;
}

export async function paidKeys(billId: string, db: postgres.Sql | postgres.TransactionSql = sql()): Promise<string[]> {
  const rows = await db<{ transfer_key: string }[]>`select transfer_key from live_payments where bill_id = ${billId}`;
  return rows.map((r) => r.transfer_key);
}

export const noStore = { "Cache-Control": "no-store" };
