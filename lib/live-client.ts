"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveCreated, LiveGet } from "./live";

/** Talks to /api/live. The link token goes in a header, never in a URL. */
export class LiveError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Give up on a request after this long, so a stuck server shows an error instead of hanging. */
const TIMEOUT_MS = 10_000;

async function call<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let res: Response;
  let json: { success?: boolean; error?: string; code?: string } | null;
  try {
    res = await fetch(`/api/live${path}`, {
      method,
      cache: "no-store",
      signal,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    json = await res.json().catch((e) => {
      if (signal.aborted) throw e;
      return null;
    });
  } catch {
    if (signal.aborted) throw new LiveError(0, "TIMEOUT", "The server is taking too long. Try again in a minute.");
    throw new LiveError(0, "OFFLINE", "You're offline.");
  }
  if (!res.ok || !json?.success) {
    throw new LiveError(res.status, json?.code ?? "INTERNAL", json?.error ?? "Something went wrong. Try again.");
  }
  return json as T;
}

export const createLive = (data: string, paid: string[] = []) => call<LiveCreated>("POST", "", null, { data, paid });
export const getLive = (token: string) => call<LiveGet>("GET", "", token);
export const updateLive = (token: string, owner: string, data: string) =>
  call<{ paid: string[] }>("PUT", "", token, { owner, data });
/** Takes the bill offline for everyone. */
export const deleteLive = (token: string, owner: string) => call<object>("DELETE", "", token, { owner });
/** `amount` is what this phone shows, so the server can refuse if the bill just changed. */
export const setPaid = (token: string, key: string, paid: boolean, amount: number) =>
  call<{ paid: string[] }>("POST", "/paid", token, { key, paid, amount });
export const subscribePush = (token: string, personIndex: number, subscription: PushSubscriptionJSON) =>
  call<object>("POST", "/push", token, { personIndex, subscription });
export const unsubscribePush = (token: string, endpoint: string) =>
  call<object>("DELETE", "/push", token, { endpoint });

/** offline = no network; error = the server failed or took too long (polling keeps retrying). */
export type LiveStatus = "loading" | "ok" | "offline" | "error" | "gone";

/**
 * Keeps a live bill fresh: loads now, every 15 s while the page is visible, and
 * whenever the page comes back into view. `markChanged()` after you write, so an
 * older poll answer can't undo what you just did.
 */
export function useLivePoll(token: string | null | undefined, onData: (r: LiveGet) => void, onGone?: () => void) {
  const [status, setStatus] = useState<LiveStatus>("loading");
  const cb = useRef(onData);
  const gone = useRef(onGone);
  const lastWrite = useRef(0);
  useEffect(() => {
    cb.current = onData;
    gone.current = onGone;
  });
  const markChanged = useCallback(() => {
    lastWrite.current = Date.now();
  }, []);

  useEffect(() => {
    if (!token) return;
    let stopped = false;
    let busy = false;
    async function load() {
      // One request at a time: a slow server shouldn't pile up more requests.
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      const started = Date.now();
      try {
        const r = await getLive(token!);
        if (stopped || started < lastWrite.current) return;
        cb.current(r);
        setStatus("ok");
      } catch (e) {
        if (stopped) return;
        const isGone = e instanceof LiveError && e.status === 404;
        const offline = !navigator.onLine || (e instanceof LiveError && e.code === "OFFLINE");
        setStatus(isGone ? "gone" : offline ? "offline" : "error");
        if (isGone) gone.current?.();
      } finally {
        busy = false;
      }
    }
    load();
    const timer = setInterval(load, 15_000);
    const onShow = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", load);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", load);
    };
  }, [token]);

  return { status: token ? status : ("ok" as LiveStatus), markChanged };
}
