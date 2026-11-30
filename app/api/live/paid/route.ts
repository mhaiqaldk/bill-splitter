import { after } from "next/server";
import { ApiError, clientIp, errorResponse, limit, readJson } from "@/lib/api";
import { bearer, loadBill, noStore, paidKeys, parseBill, transfersOf } from "@/lib/live-server";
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
    const row = await loadBill(token);
    const bill = parseBill(row.data);
    const transfers = transfersOf(bill);
    const key = typeof body.key === "string" ? body.key : "";
    const transfer = transfers.get(key);
    if (!transfer) throw new ApiError(409, "UNKNOWN_TRANSFER", "This bill just changed. Refresh and try again.");
    if (typeof body.paid !== "boolean") throw new ApiError(400, "BAD_REQUEST", "Say whether it's paid.");

    const url = `/s#live=${token}`;
    const title = billTitle(bill);
    const index = (id: string) => bill.people.findIndex((p) => p.id === id);
    const name = (id: string) => bill.people.find((p) => p.id === id)?.name ?? "Someone";

    if (body.paid) {
      const inserted = await sql()`
        insert into live_payments (bill_id, transfer_key) values (${row.id}, ${key})
        on conflict do nothing returning transfer_key`;
      const paid = await paidKeys(row.id);

      if (inserted.length) {
        const allPaid = [...transfers.keys()].every((k) => paid.includes(k));
        // Only one request may claim the "everyone's paid" message.
        let sendAllPaid = false;
        if (allPaid && !row.all_paid_notified) {
          const claimed = await sql()`
            update live_bills set all_paid_notified = true
            where id = ${row.id} and all_paid_notified = false returning id`;
          sendAllPaid = claimed.length > 0;
        }
        const payers = [...new Set(bill.payers.map((p) => index(p.personId)).filter((i) => i >= 0))];
        after(async () => {
          try {
            await notifyPeople(row.id, [index(transfer.to)], {
              title,
              body: `${name(transfer.from)} paid you ${rp(transfer.amount)}`,
              url,
              tag: `${row.id.slice(0, 12)}:${key}`,
            });
            if (sendAllPaid) {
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
    }

    await sql()`delete from live_payments where bill_id = ${row.id} and transfer_key = ${key}`;
    if (row.all_paid_notified) await sql()`update live_bills set all_paid_notified = false where id = ${row.id}`;
    return Response.json({ success: true, paid: await paidKeys(row.id) }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:paid");
  }
}
