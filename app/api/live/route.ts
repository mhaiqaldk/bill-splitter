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
} from "@/lib/live-server";
import { carryPaid, movedPeople, transfersOf } from "@/lib/live";
import { sql } from "@/lib/db";

/**
 * Create a live bill. Returns the link token and the owner token (kept on the creator's phone).
 * `paid` carries marks already stamped LUNAS on that phone, saved together with the bill
 * so they can't get lost between two requests.
 */
export async function POST(req: Request) {
  try {
    limit("live-create", clientIp(req), 20);
    const body = await readJson(req);
    const transfers = transfersOf(parseBill(body.data));
    const paid = [...new Set(Array.isArray(body.paid) ? body.paid : [])].filter(
      (k): k is string => typeof k === "string" && transfers.has(k),
    );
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

/**
 * The creator updates the bill. A paid mark stays only if the same two people
 * still owe exactly that amount; notifications follow the person, not the position.
 */
export async function PUT(req: Request) {
  try {
    const token = bearer(req);
    limit("live-update", clientIp(req), 120);
    const body = await readJson(req);
    const paid = await sql().begin(async (tx) => {
      const row = await loadBill(token, tx);
      checkOwner(row, body.owner);
      const before = parseBill(row.data);
      const after = parseBill(body.data);
      const keep = carryPaid(before, after, await paidKeys(row.id, tx));
      const allPaid = keep.length > 0 && keep.length === transfersOf(after).size;

      await tx`update live_bills set data = ${body.data as string}, updated_at = now(),
        all_paid_notified = ${row.all_paid_notified && allPaid} where id = ${row.id}`;
      await tx`delete from live_payments where bill_id = ${row.id}`;
      if (keep.length) {
        await tx`insert into live_payments ${tx(keep.map((k) => ({ bill_id: row.id, transfer_key: k })))}`;
      }

      const moved = movedPeople(before, after);
      if (before.people.some((_, i) => moved.get(i) !== i)) {
        const subs = await tx<{ person_index: number; endpoint: string; p256dh: string; auth: string }[]>`
          delete from push_subscriptions where bill_id = ${row.id} returning person_index, endpoint, p256dh, auth`;
        const next = subs.flatMap((s) => {
          const i = moved.get(s.person_index);
          return i === undefined
            ? []
            : [{ bill_id: row.id, person_index: i, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }];
        });
        if (next.length) await tx`insert into push_subscriptions ${tx(next)}`;
      }
      return keep;
    });
    return Response.json({ success: true, paid }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:update");
  }
}

/** The creator takes the bill offline for good. Payments and subscriptions go with it. */
export async function DELETE(req: Request) {
  try {
    const token = bearer(req);
    limit("live-update", clientIp(req), 120);
    const body = await readJson(req, 2_000);
    const row = await loadBill(token);
    checkOwner(row, body.owner);
    await sql()`delete from live_bills where id = ${row.id}`;
    return Response.json({ success: true }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:delete");
  }
}
