"use client";

import { useState } from "react";
import { LiveError, subscribePush, unsubscribePush } from "@/lib/live-client";
import { BellIcon } from "./icons";
import { Btn } from "./ui";

type State = "off" | "on" | "busy" | "ios" | "denied" | "unsupported" | "dev";

const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const flagKey = (token: string, person: number) => `patungan_push:${token.slice(0, 10)}:${person}`;

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function initialState(token: string, person: number): State {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (isIOS && !standalone && !("PushManager" in window)) return "ios";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window) || !VAPID) {
    return "unsupported";
  }
  // The service worker only runs in the built app.
  if (process.env.NODE_ENV !== "production") return "dev";
  if (Notification.permission === "denied") return "denied";
  return localStorage.getItem(flagKey(token, person)) && Notification.permission === "granted" ? "on" : "off";
}

/**
 * "Notify me when friends pay": a web-push subscription for one person on one
 * live bill, on this device. On iPhone this only works in the Home Screen app.
 */
export function NotifyButton({
  token,
  personIndex,
  notify,
}: {
  token: string;
  personIndex: number;
  notify: (m: string) => void;
}) {
  // Parents pass a key per token+person, so this resets when either changes.
  const [state, setState] = useState<State>(() => initialState(token, personIndex));

  async function turnOn() {
    setState("busy");
    try {
      // Ask first, straight from the tap, or browsers ignore the request.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToBytes(VAPID) }));
      await subscribePush(token, personIndex, sub.toJSON());
      localStorage.setItem(flagKey(token, personIndex), "1");
      setState("on");
      notify("Done. You'll get a ping when friends pay.");
    } catch (e) {
      setState("off");
      notify(e instanceof LiveError ? e.message : "Couldn't turn notifications on here");
    }
  }

  async function turnOff() {
    setState("busy");
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) await unsubscribePush(token, sub.endpoint);
      localStorage.removeItem(flagKey(token, personIndex));
      setState("off");
      notify("Notifications off for this bill");
    } catch (e) {
      setState("on");
      notify(e instanceof LiveError ? e.message : "Couldn't turn them off. Try again.");
    }
  }

  if (state === "on") {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-sm">
        <BellIcon />
        <span>You&apos;ll get a ping when friends pay.</span>
        <Btn kind="ghost" className="!h-8 !px-0" onClick={turnOff}>
          Turn off
        </Btn>
      </p>
    );
  }
  if (state === "ios") {
    return (
      <p className="text-sm opacity-80">
        Want a ping when friends pay? On iPhone, add Patungan to your Home Screen (Share → Add to Home Screen) and make
        your bills from there.
      </p>
    );
  }
  if (state === "denied") {
    return <p className="text-sm opacity-80">Notifications are blocked for Patungan. You can allow them in your browser settings.</p>;
  }
  if (state === "unsupported") {
    return <p className="text-sm opacity-80">This browser can&apos;t send notifications. The paid marks still update here.</p>;
  }
  return (
    <div>
      <Btn kind="outline" className="!h-10 !text-sm" onClick={turnOn} disabled={state === "busy" || state === "dev"}>
        <BellIcon /> {state === "busy" ? "Turning on…" : "Notify me when friends pay"}
      </Btn>
      {state === "dev" && <p className="mt-1 text-xs opacity-70">Notifications work in the built app.</p>}
    </div>
  );
}
