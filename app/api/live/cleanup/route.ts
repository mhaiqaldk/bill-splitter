import { connection } from "next/server";
import { clientIp, errorResponse, limit } from "@/lib/api";
import { noStore } from "@/lib/live-server";
import { sql } from "@/lib/db";

/**
 * Erases expired bills. Vercel calls this once a day (vercel.json), so a bill
 * is really gone after 90 days even when nobody is using the app. It can only
 * remove what has already expired, so it needs no password.
 */
export async function GET(req: Request) {
  await connection(); // run on each call, never at build time
  try {
    limit("live-cleanup", clientIp(req), 5);
    await sql()`delete from live_bills where expires_at < now()`;
    return Response.json({ success: true }, { headers: noStore });
  } catch (e) {
    return errorResponse(e, "live:cleanup");
  }
}
