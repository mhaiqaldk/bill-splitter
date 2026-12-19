import "server-only";

/** Every error response is { success: false, error, code }. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function errorResponse(error: unknown, context: string): Response {
  if (error instanceof ApiError) {
    return Response.json({ success: false, error: error.message, code: error.code }, { status: error.status });
  }
  // Details stay in the server log; the client gets a generic message.
  console.error(`[${context}]`, error);
  return Response.json(
    { success: false, error: "Something went wrong on our side. Try again.", code: "INTERNAL" },
    { status: 500 },
  );
}

/**
 * Best-effort in-memory rate limit (per server instance). Enough to stop a
 * casual visitor from burning OpenRouter credits; set a hard cap in the
 * OpenRouter dashboard as the real safety net.
 */
const hits = new Map<string, number[]>();
let dayStart = Date.now();
let dayCount = 0;

export function rateLimit(ip: string, { perWindow = 8, windowMs = 10 * 60_000, perPersonDay = 30, perDay = 300 } = {}): void {
  const now = Date.now();
  if (now - dayStart > 86_400_000) {
    dayStart = now;
    dayCount = 0;
  }
  if (dayCount >= perDay) {
    throw new ApiError(429, "DAILY_LIMIT", "Scanning is resting for today. You can still type the items in.");
  }
  const today = (hits.get(ip) ?? []).filter((t) => now - t < 86_400_000);
  // One person can't use up the day for everyone else.
  if (today.length >= perPersonDay) {
    throw new ApiError(429, "DAILY_LIMIT", "That's enough scans for today. You can still type the items in.");
  }
  if (today.filter((t) => now - t < windowMs).length >= perWindow) {
    throw new ApiError(429, "RATE_LIMITED", "That's a lot of scans. Wait a few minutes, or type the items in.");
  }
  today.push(now);
  hits.set(ip, today);
  dayCount++;
  if (hits.size > 5000) hits.clear();
}

export function clientIp(req: Request): string {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
  // One IPv6 home or phone owns billions of addresses, so count the first half (its network) as one.
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...gap, ...right].slice(0, 4).join(":");
}

/** Refuses requests another website makes through a visitor's browser. */
export function sameSite(req: Request): void {
  const site = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  let cross = site === "cross-site";
  if (!site && origin) {
    try {
      cross = new URL(origin).host !== req.headers.get("host");
    } catch {
      cross = true;
    }
  }
  if (cross) throw new ApiError(403, "WRONG_SITE", "Open Patungan itself to do this.");
}

/** A separate best-effort limit per purpose ("live-create", "live-paid"…), so it never eats the scan quota. */
const buckets = new Map<string, number[]>();

export function limit(bucket: string, ip: string, perWindow: number, windowMs?: number): void {
  if (!allow(bucket, ip, perWindow, windowMs)) {
    throw new ApiError(429, "RATE_LIMITED", "That's a lot of taps. Wait a few minutes and try again.");
  }
}

/** The same count, as a yes or no. */
export function allow(bucket: string, ip: string, perWindow: number, windowMs = 10 * 60_000): boolean {
  const now = Date.now();
  const key = `${bucket}:${ip}`;
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= perWindow) return false;
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 10_000) buckets.clear();
  return true;
}

/** Reads a small JSON body, refusing anything large or malformed. */
export async function readJson(req: Request, maxBytes = 40_000): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) {
    throw new ApiError(413, "BILL_TOO_LARGE", "That bill is too big to share live.");
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    throw new ApiError(400, "BAD_REQUEST", "Couldn't read the request.");
  }
  if (text.length > maxBytes) throw new ApiError(413, "BILL_TOO_LARGE", "That bill is too big to share live.");
  try {
    const body = JSON.parse(text) as unknown;
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new ApiError(400, "BAD_REQUEST", "Send a JSON object.");
}
