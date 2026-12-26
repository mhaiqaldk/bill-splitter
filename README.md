# Patungan

Split a bill by what each person actually had. Scan the receipt, tap who had what, and get the fewest transfers, with tax and service split fairly, in rupiah.

**Live:** https://splitbilz.vercel.app

![Patungan](app/opengraph-image.png)

## What it does

- **Scan a receipt.** A photo is shrunk in the browser and sent to `/api/scan`, which asks a vision model on OpenRouter to read the line items (three named free models first, then `openrouter/free`, which picks any free one that reads images). The app says so next to the scan button, and keeps no copy. You can always type items in by hand instead.
- **Itemised split.** Pick a name, then tap the items they had. Shared items split evenly, or by portions ("2 of 3 sate").
- **Fair extras.** Discount, service charge and tax (PB1 10%, PPN 11%, or the amount printed on the receipt) are split in proportion to each person's subtotal. A largest-remainder step keeps every share in whole rupiah while still adding up exactly to the receipt total.
- **Settle up.** Choose who paid (one or several people) and get the fewest transfers. Mark each one paid to stamp it *LUNAS*.
- **Live link.** "Share with friends" makes a live link (`/s#live=<token>`). Friends pick their name, see what they owe, and tap *I've paid*. The *LUNAS* stamp shows up for everyone, and the person being paid can get a notification ("Sari paid you Rp59.483", plus "Everyone's paid 🎉" at the end), even with the app closed. On iPhone this needs iOS 16.4+ and Patungan added to the Home Screen.
- **Simple link fallback.** Offline, or with live links not set up, the whole bill is compressed into the URL hash (`/s#…`) and never touches a server. Old links keep working.
- **History.** Bills are saved in `localStorage` on the device (latest 30).

## Run it

```bash
npm install
cp .env.example .env.local   # OPENROUTER_API_KEY for scanning; Supabase + VAPID for live links
npm run dev                  # http://localhost:3000
npm run lint && npx tsc --noEmit
npm run build
```

Without a key everything works except scanning, which shows a friendly "type the items in" message. Without the Supabase keys, sharing makes a simple link.

### Live links setup

Patungan's tables live in cuaca's Supabase project (the free plan allows two active projects), behind their own limited database user.

1. In that project's SQL Editor, run `supabase/migrations/0001_live_bills.sql`, then `0002_patungan_login.sql`. The second one shows a new password for `patungan_app` once. Running it again rotates the password.
2. **Connect** → **Transaction pooler** (port 6543). Copy that string, change the user to `patungan_app.<project-ref>`, and use the password from step 1. That is `DATABASE_URL` (server-only, never `NEXT_PUBLIC_`).
3. `npx web-push generate-vapid-keys` → `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (public) and `VAPID_PRIVATE_KEY` (server-only).
4. Push and offline need the service worker, which only runs in the built app: `npm run build && npm start`. Whether live links are on is decided at build time from `DATABASE_URL`, so set it in Vercel before deploying.

The browser never talks to the database. `patungan_app` can only touch Patungan's three tables: no grants on cuaca's, and no secret Supabase key. RLS is on, and the only policies are for `patungan_app`. The public Supabase roles get no grants. Supabase stores only SHA-256 hashes of the link and owner tokens, so a copy of the database holds no working links. Live bills expire after 90 days.

## API

### Scan

`POST /api/scan` takes a multipart form field `image` (JPEG/PNG/WebP, max 4 MB).

Success: `{ success: true, place, items: [{ name, qty, unit }], subtotal, discount, service, tax, taxLabel, total, model }`

Errors always look like `{ success: false, error, code }`:

| Status | Code | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` / `FILE_MISSING` | no form or no image |
| 403 | `WRONG_SITE` | another website sent the request |
| 413 | `FILE_TOO_LARGE` | over 4 MB |
| 415 | `NOT_AN_IMAGE` | not a real JPEG/PNG/WebP (checked by its first bytes) |
| 422 | `NOT_A_RECEIPT` / `NO_ITEMS` | the model found nothing to split |
| 429 | `RATE_LIMITED` / `DAILY_LIMIT` | too many scans (8 per 10 minutes and 30 a day per person, 300 a day in all) |
| 502 | `LLM_FAILED` / `LLM_BAD_RESPONSE` | the models failed or returned bad JSON |
| 502 | `LLM_DAILY_LIMIT` | OpenRouter's free daily cap is used up (resets 00:00 UTC); same busy message, and no other model is tried |
| 503 | `SCAN_NOT_CONFIGURED` | `OPENROUTER_API_KEY` is not set |

### Live bills

The link token goes in `Authorization: Bearer <token>`, never in the URL. Bodies are JSON.

| Method | Route | Body | Returns |
| --- | --- | --- | --- |
| `POST` | `/api/live` | `{ data, paid? }` (packed bill, as in a simple link; `paid` = keys already marked on the phone) | `{ token, owner }` (201) |
| `GET` | `/api/live` | | `{ data, paid: ["0>2", …] }` |
| `PUT` | `/api/live` | `{ owner, data }` | `{ paid }`; keeps a paid mark only if the same two people still owe the same amount |
| `DELETE` | `/api/live` | `{ owner }` | `{ success: true }`; the bill, its marks and its subscriptions are gone |
| `POST` | `/api/live/paid` | `{ key: "0>2", paid: true, amount? }` (`amount` = what the phone shows) | `{ paid }`; sends the push messages |
| `POST` | `/api/live/push` | `{ personIndex, subscription }` | 201 |
| `DELETE` | `/api/live/push` | `{ endpoint }` | `{ success: true }` |
| `GET` | `/api/live/cleanup` | | `{ success: true }`; erases expired bills (Vercel cron, daily) |

Transfer keys are person positions (`from>to`). The server always recomputes the transfers from the stored bill, so a link holder can only mark paid or not paid, never change amounts.

| Status | Code | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | not JSON, or a missing field |
| 400 | `BAD_BILL` | the packed bill doesn't decode, unpacks to over 200k characters, or has no items or people |
| 400 | `BAD_SUBSCRIPTION` | push details are malformed or not from a known push service |
| 403 | `WRONG_SITE` | another website tried to create a bill |
| 403 | `NOT_OWNER` | `PUT` or `DELETE` without the right owner token |
| 404 | `BILL_NOT_FOUND` | wrong token, or the bill was deleted or expired (90 days) |
| 409 | `UNKNOWN_TRANSFER` | that transfer isn't in the current bill, or its amount changed |
| 413 | `BILL_TOO_LARGE` | packed bill over 30k characters |
| 429 | `RATE_LIMITED` | too many requests, or too many devices on one bill |
| 429 | `LIVE_FULL` | 200 new live bills in a day, or 3,000 stored (everyone together) |
| 503 | `LIVE_NOT_CONFIGURED` | `DATABASE_URL` not set |
| 503 | `PUSH_NOT_CONFIGURED` | VAPID keys not set |

## Code map

- `lib/money.ts`: Rupiah formatting and `allocate()` (largest remainder)
- `lib/split.ts`: per-person shares with extras
- `lib/settle.ts`: who paid, and the fewest transfers
- `lib/share.ts`: encodes and decodes the share link (decoding validates everything, and gives stable ids `p0, p1…`)
- `lib/live.ts`: transfer keys by person position, shared by browser and server
- `lib/live-client.ts`: browser calls to `/api/live` and the 15-second refresh
- `lib/live-server.ts`, `lib/db.ts`, `lib/push.ts`: server-only tokens, Postgres (as `patungan_app`) and web push
- `lib/scan.ts`, `lib/api.ts`: server-only scanning, error shape and rate limits
- `public/sw.js`: offline cache and push notifications
- `supabase/migrations/`: database tables (run in the Supabase SQL Editor)
- `components/`: Editor (three steps), SharedView, History, NotifyButton

Stack: Next.js 16 (App Router, Cache Components), React 19, Tailwind CSS 4, TypeScript.
