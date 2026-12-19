import "server-only";
import postgres from "postgres";
import { ApiError } from "./api";
import { SUPABASE_CA } from "./supabase-ca";

/**
 * Server-only Postgres connection as `patungan_app`, a role that can only touch
 * Patungan's three tables (see supabase/migrations). Every route that calls this
 * must check the bill's token itself. The browser never gets database access.
 */
let client: postgres.Sql | null = null;

export function sql(): postgres.Sql {
  if (client) return client;
  const url = process.env.DATABASE_URL;
  if (!url) throw new ApiError(503, "LIVE_NOT_CONFIGURED", "Live links aren't set up yet. A simple link still works.");
  // A cut-off or blank-ish URL makes the driver quietly fall back to localhost:5432. Say so instead.
  let host = "";
  try {
    host = new URL(url.trim()).hostname;
  } catch {
    /* not a URL at all */
  }
  if (!host) {
    console.error("[db] DATABASE_URL has no server name in it. Re-enter the full postgresql://… value.");
    throw new ApiError(503, "LIVE_NOT_CONFIGURED", "Live links aren't set up yet. A simple link still works.");
  }
  // Supabase's transaction pooler (port 6543) doesn't support prepared statements.
  // A slow query can't wedge the pool: the patungan_app role has statement_timeout = 8s
  // (supabase/migrations/0001), which works through the pooler.
  client = postgres(url, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 8, ssl: { ca: SUPABASE_CA } });
  return client;
}
