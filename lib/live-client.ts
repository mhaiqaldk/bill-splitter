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

async function call<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/live${path}`, {
      method,
      cache: "no-store",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new LiveError(0, "OFFLINE", "You're offline.");
  }
  const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; code?: string } | null;
  if (!res.ok || !json?.success) {
    throw new LiveError(res.status, json?.code ?? "INTERNAL", json?.error ?? "Something went wrong. Try again.");
  }
  return json as T;
}

export const createLive = (data: string) => call<LiveCreated>("POST", "", null, { data });
export const getLive = (token: string) => call<LiveGet>("GET", "", token);
export const updateLive = (token: string, owner: string, data: string) =>
  call<{ paid: string[] }>("PUT", "", token, { owner, data });
export const setPaid = (token: string, key: string, paid: boolean) =>
  call<{ paid: string[] }>("POST", "/paid", token, { key, paid });
export const subscribePush = (token: string, personIndex: number, subscription: PushSubscriptionJSON) =>
  call<object>("POST", "/push", token, { personIndex, subscription });
export const unsubscribePush = (token: string, endpoint: string) =>
  call<object>("DELETE", "/push", token, { endpoint });

export type LiveStatus = "loading" | "ok" | "offline" | "gone";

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
    async function load() {
      if (document.visibilityState !== "visible") return;
      const started = Date.now();
      try {
        const r = await getLive(token!);
        if (stopped || started < lastWrite.current) return;
        cb.current(r);
        setStatus("ok");
      } catch (e) {
        if (stopped) return;
        const isGone = e instanceof LiveError && e.status === 404;
        setStatus(isGone ? "gone" : "offline");
        if (isGone) gone.current?.();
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
