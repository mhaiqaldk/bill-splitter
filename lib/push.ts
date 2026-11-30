import "server-only";
import * as webpush from "web-push";
import { sql } from "./db";

/**
 * Web push. The VAPID private key is server-only; the public key is shared
 * with browsers (NEXT_PUBLIC_VAPID_PUBLIC_KEY) so they can subscribe.
 */
let ready: boolean | null = null;

export function pushConfigured(): boolean {
  if (ready !== null) return ready;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "https://bill-splitter-kappa-three.vercel.app";
  ready = Boolean(pub && priv);
  if (ready) webpush.setVapidDetails(subject, pub!, priv!);
  return ready;
}

/**
 * Only real browser push services, so nobody can register a URL that makes
 * this server send requests to some other site.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Android, Edge on Android
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^(web\.)?push\.apple\.com$/, // Safari, iPhone home-screen apps
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/, // Edge on Windows
];

export function allowedEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

type Sub = { id: number; endpoint: string; p256dh: string; auth: string };

export type PushMessage = { title: string; body: string; url: string; tag: string };

/** Sends to everyone on the bill who turned notifications on as one of these people. */
export async function notifyPeople(billId: string, personIndexes: number[], msg: PushMessage): Promise<void> {
  if (!personIndexes.length || !pushConfigured()) return;
  const subs = await sql()<Sub[]>`
    select id, endpoint, p256dh, auth from push_subscriptions
    where bill_id = ${billId} and person_index in ${sql()(personIndexes)}`;
  const gone: number[] = [];
  await Promise.all(
    subs.map(async (s) => {
      if (!allowedEndpoint(s.endpoint)) return void gone.push(s.id);
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(msg),
          { TTL: 60 * 60 * 24, urgency: "normal", timeout: 8000 },
        );
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // 404/410: the browser dropped this subscription, so forget it.
        if (status === 404 || status === 410) gone.push(s.id);
        else console.error("[push]", status ?? e);
      }
    }),
  );
  if (gone.length) await sql()`delete from push_subscriptions where id in ${sql()(gone)}`;
}
