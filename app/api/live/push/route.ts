import { ApiError, clientIp, errorResponse, limit, readJson } from "@/lib/api";
import { bearer, loadBill, noStore, parseBill } from "@/lib/live-server";
import { allowedEndpoint, pushConfigured } from "@/lib/push";
import { sql } from "@/lib/db";

const MAX_SUBS_PER_BILL = 60;

function readSubscription(v: unknown): { endpoint: string; p256dh: string; auth: string } {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = s?.endpoint;
  const p256dh = s?.keys?.p256dh;
  const auth = s?.keys?.auth;
  const b64 = /^[A-Za-z0-9_=-]+$/;
  if (
    typeof endpoint !== "string" ||
    endpoint.length > 1000 ||
    !allowedEndpoint(endpoint) ||
    typeof p256dh !== "string" ||
    p256dh.length > 200 ||
    !b64.test(p256dh) ||
    typeof auth !== "string" ||
    auth.length > 100 ||
    !b64.test(auth)
  ) {
    throw new ApiError(400, "BAD_SUBSCRIPTION", "This browser's notification details didn't look right.");
  }
  // A real browser key is a 65-byte point (it starts with 4) and a 16-byte secret.
  const point = Buffer.from(p256dh, "base64url");
  if (point.length !== 65 || point[0] !== 4 || Buffer.from(auth, "base64url").length !== 16) {
    throw new ApiError(400, "BAD_SUBSCRIPTION", "This browser's notification details didn't look right.");
  }
  return { endpoint, p256dh, auth };
}

/** Turn notifications on for one person on this bill, on this device. */
export async function POST(req: Request) {
  try {
    if (!pushConfigured()) throw new ApiError(503, "PUSH_NOT_CONFIGURED", "Notifications aren't set up yet.");
    const token = bearer(req);
    const body = await readJson(req, 4_000);
    limit("live-push", clientIp(req), 30);
    const row = await loadBill(token);
    const bill = parseBill(row.data);
    const personIndex = body.personIndex;
    if (typeof personIndex !== "number" || !Number.isInteger(personIndex) || !bill.people[personIndex]) {
      throw new ApiError(400, "BAD_REQUEST", "Pick who you are first.");
    }
    const sub = readSubscription(body.subscription);
    // One person can't fill a bill's 60 places in one go.
    limit("live-push-bill", `${row.id}:${clientIp(req)}`, 10);

    const [{ count }] = await sql()<{ count: number }[]>`
      select count(*)::int as count from push_subscriptions where bill_id = ${row.id}`;
    if (count >= MAX_SUBS_PER_BILL) {
      throw new ApiError(429, "RATE_LIMITED", "Too many devices are following this bill.");
    }

    await sql()`
      insert into push_subscriptions (bill_id, person_index, endpoint, p256dh, auth)
      values (${row.id}, ${personIndex}, ${sub.endpoint}, ${sub.p256dh}, ${sub.auth})
      on conflict (bill_id, person_index, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth`;
    return Response.json({ success: true }, { status: 201, headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:push");
  }
}

/** Turn notifications off for this device on this bill. */
export async function DELETE(req: Request) {
  try {
    const token = bearer(req);
    const body = await readJson(req, 4_000);
    limit("live-push", clientIp(req), 30);
    const row = await loadBill(token);
    if (typeof body.endpoint !== "string") throw new ApiError(400, "BAD_SUBSCRIPTION", "Missing the device address.");
    await sql()`delete from push_subscriptions where bill_id = ${row.id} and endpoint = ${body.endpoint}`;
    return Response.json({ success: true }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:push-off");
  }
}
