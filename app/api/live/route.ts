import { clientIp, errorResponse, limit, readJson } from "@/lib/api";
import {
  bearer,
  checkOwner,
  hashToken,
  loadBill,
  newToken,
  noStore,
  paidKeys,
  parseBill,
  transfersOf,
} from "@/lib/live-server";
import { sql } from "@/lib/db";

/**
 * Create a live bill. Returns the link token and the owner token (kept on the creator's phone).
 * `paid` carries marks already stamped LUNAS on that phone, saved together with the bill
 * so they can't get lost between two requests.
 */
export async function POST(req: Request) {
  try {
    const body = await readJson(req);
    const transfers = transfersOf(parseBill(body.data));
    const paid = [...new Set(Array.isArray(body.paid) ? body.paid : [])].filter(
      (k): k is string => typeof k === "string" && transfers.has(k),
    );
    limit("live-create", clientIp(req), 20);
    const token = newToken();
    const owner = newToken();
    const id = hashToken(token);
    // Tidy up expired bills now and then; their payments and subscriptions go with them.
    await sql()`delete from live_bills where expires_at < now()`;
    await sql().begin(async (tx) => {
      const allPaid = paid.length > 0 && paid.length === transfers.size;
      await tx`insert into live_bills (id, owner_hash, data, all_paid_notified)
        values (${id}, ${hashToken(owner)}, ${body.data as string}, ${allPaid})`;
      if (paid.length) await tx`insert into live_payments ${tx(paid.map((k) => ({ bill_id: id, transfer_key: k })))}`;
    });
    return Response.json({ success: true, token, owner }, { status: 201, headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:create");
  }
}

/** Read a live bill and which transfers are paid. */
export async function GET(req: Request) {
  try {
    const token = bearer(req);
    limit("live-read", clientIp(req), 300);
    const row = await loadBill(token);
    return Response.json({ success: true, data: row.data, paid: await paidKeys(row.id) }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:get");
  }
}

/** The creator updates the bill. Paid marks for transfers that no longer exist are dropped. */
export async function PUT(req: Request) {
  try {
    const token = bearer(req);
    const body = await readJson(req);
    limit("live-update", clientIp(req), 120);
    const row = await loadBill(token);
    checkOwner(row, body.owner);
    const bill = parseBill(body.data);
    await sql()`update live_bills set data = ${body.data as string}, updated_at = now() where id = ${row.id}`;

    const current = transfersOf(bill);
    const stale = (await paidKeys(row.id)).filter((k) => !current.has(k));
    if (stale.length) await sql()`delete from live_payments where bill_id = ${row.id} and transfer_key in ${sql()(stale)}`;
    return Response.json({ success: true, paid: await paidKeys(row.id) }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:update");
  }
}
