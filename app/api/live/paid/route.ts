import { after } from "next/server";
import { ApiError, allow, clientIp, errorResponse, limit, readJson } from "@/lib/api";
import { fingerprint, transfersOf } from "@/lib/live";
import { bearer, loadBill, noStore, paidKeys, parseBill } from "@/lib/live-server";
import { billTitle } from "@/lib/message";
import { rp } from "@/lib/money";
import { notifyPeople } from "@/lib/push";
import { sql } from "@/lib/db";

/**
 * Anyone with the link can mark a transfer paid or not paid. That is the only
 * thing this route changes: amounts and names come from the stored bill.
 */
export async function POST(req: Request) {
  try {
    const token = bearer(req);
    const body = await readJson(req, 2_000);
    limit("live-paid", clientIp(req), 60);
    const key = typeof body.key === "string" ? body.key : "";
    const setPaid = body.paid;
    if (typeof setPaid !== "boolean") throw new ApiError(400, "BAD_REQUEST", "Say whether it's paid.");

    const { row, bill, transfer, paid, isNew, sendAllPaid } = await sql().begin(async (tx) => {
      const row = await loadBill(token, tx);
      const bill = parseBill(row.data);
      const transfers = transfersOf(bill);
      const transfer = transfers.get(key);
      // `amount` is what the phone was showing. If the bill changed since, the tap means a different payment.
      if (!transfer || (body.amount !== undefined && body.amount !== transfer.amount)) {
        throw new ApiError(409, "UNKNOWN_TRANSFER", "This bill just changed. Check the new amount and try again.");
      }
      let isNew = false;
      if (setPaid) {
        const inserted = await tx`
          insert into live_payments (bill_id, transfer_key) values (${row.id}, ${key})
          on conflict do nothing returning transfer_key`;
        isNew = inserted.length > 0;
      } else {
        await tx`delete from live_payments where bill_id = ${row.id} and transfer_key = ${key}`;
      }
      const paid = await paidKeys(row.id, tx);
      const allPaid = [...transfers.keys()].every((k) => paid.includes(k));
      // The bill is locked here, so only one request can claim the "everyone's paid" message.
      const sendAllPaid = isNew && allPaid && !row.all_paid_notified;
      if (sendAllPaid || (!allPaid && row.all_paid_notified)) {
        await tx`update live_bills set all_paid_notified = ${allPaid} where id = ${row.id}`;
      }
      return { row, bill, transfer, paid, isNew, sendAllPaid };
    });

    // Marking, undoing and marking again is one payment: one message per amount per hour, and 40 per bill.
    const HOUR = 60 * 60_000;
    const ping = (what: string) => allow("push-once", `${row.id}:${what}`, 1, HOUR) && allow("push-bill", row.id, 40, HOUR);
    if (isNew) {
      const url = `/s#live=${token}`;
      const title = billTitle(bill);
      const index = (id: string) => bill.people.findIndex((p) => p.id === id);
      const name = (id: string) => bill.people.find((p) => p.id === id)?.name ?? "Someone";
      const payers = [...new Set(bill.payers.map((p) => index(p.personId)).filter((i) => i >= 0))];
      after(async () => {
        try {
          if (ping(`${name(transfer.from)}>${name(transfer.to)}:${transfer.amount}`)) {
            await notifyPeople(row.id, [index(transfer.to)], {
              title,
              body: `${name(transfer.from)} paid you ${rp(transfer.amount)}`,
              url,
              tag: `${row.id.slice(0, 12)}:${key}`,
            });
          }
          if (sendAllPaid && ping(`all:${fingerprint(row.data)}`)) {
            await notifyPeople(row.id, payers, {
              title,
              body: "Everyone's paid 🎉 This bill is all LUNAS.",
              url,
              tag: `${row.id.slice(0, 12)}:all`,
            });
          }
        } catch (e) {
          console.error("[live:paid push]", e);
        }
      });
    }
    return Response.json({ success: true, paid }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:paid");
  }
}
