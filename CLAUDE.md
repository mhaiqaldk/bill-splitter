@AGENTS.md

# Patungan (bill-splitter)

See README.md for features, commands and the API error table. Keep that table in sync when adding error codes.

## Notes
- Next.js 16 with Cache Components on: route files can't export `runtime` (Node is the default).
- Editor, SharedView and History read localStorage / the URL hash on first render, so they load through `components/client.tsx` with `ssr: false`.
- Money is whole rupiah everywhere. Use `allocate()` from `lib/money.ts` whenever an amount is divided, so the parts always add up.
- Design (60-30-10): cool thermal-white neutrals; one brand colour, deep green `brand`, used only for surfaces where the next action lives (phone bottom bar, desktop total panel, first-screen card, the friend's "You pay" card); sun-yellow `accent` only on the main button, which always sits on a `BrandCard`/brand surface. One accent button per screen.
- Person colours mean "who" only. The stamp red is only for LUNAS and destructive actions. Keep every text/background pair at WCAG AA or better.

## Security
- Secrets: `OPENROUTER_API_KEY` (`lib/scan.ts`), `DATABASE_URL` (`lib/db.ts`, the limited `patungan_app` role on cuaca's Supabase project) and `VAPID_PRIVATE_KEY` (`lib/push.ts`), all server-only. Never use a `NEXT_PUBLIC_` name for them. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is public by design.
- Live links: the browser never talks to the database. Tables sit in cuaca's Supabase project; RLS policies exist only for `patungan_app`, which has grants on Patungan's three tables only (never use cuaca's secret key here). anon/authenticated get nothing; only `/api/live*` touches them. Store only SHA-256 hashes of tokens. Link holders may only add or remove paid marks; amounts change only with the owner token, and the server recomputes transfers itself. Push endpoints are limited to known push services (no SSRF).
- The database's certificate is checked against `lib/supabase-ca.ts` (Supabase's public root, valid until Apr 2031). Security headers and the CSP are in `next.config.ts`: a new outside script, image or API host must be added there.
- `/api/scan` checks size and magic bytes and has a best-effort in-memory rate limit. A hard spending cap in the OpenRouter dashboard is the real safety net.
- Simple links put the bill in the URL hash, so names and amounts never reach the server. Live links store the packed bill in Supabase for 90 days. The QRIS image stays in localStorage and is never put in either.
- Transfer keys on the server are person positions (`"0>2"`); `lib/live.ts` maps them to local ids. Keep `decodeBill` ids stable (`p0`, `i0`). Positions shift when someone is removed, so anything kept across an edit (paid marks, push subscriptions, "which one are you") is matched by name, and a paid mark also needs the same amount (`carryPaid`).
- `public/sw.js` holds both offline caching and push handlers; bump `VERSION` when changing it.

## How to verify (before saying a change is done)

Report what you checked, and also what you could not check.

1. **Checks:** `npm run lint` and `npm run build` (the build type-checks).
2. **Start:** the `patungan` entry in `../.claude/launch.json` (port 3300).
3. **A whole bill** at 375px and at desktop width: add 3 people and a few items (one shared, one split by portions like "2 of 3 sate"), add tax and service, pick who paid. Every share is whole rupiah and the shares add up **exactly** to the total.
4. **Settle up:** the transfer list is short and correct; marking one paid stamps it *LUNAS*.
5. **Simple link:** share without live links (or offline). Open the `/s#…` link in a fresh tab: the same bill shows, and nothing was sent to the server.
6. **History:** the bill appears in History after a reload.
7. **Needs keys or a phone (say "not checked" if you didn't):** receipt scan (`OPENROUTER_API_KEY`), live links with *I've paid* across two browsers (Supabase), and push notifications (two phones, iPhone added to the Home Screen).
8. **Design rules:** one sun-yellow button per screen, sitting on a green brand surface; stamp red only for LUNAS and deleting; no sideways scroll at 375px.
9. **Proof:** screenshots at both widths, the lint and build output, and the list of what wasn't checked. For bigger changes, offer a fresh read-only reviewer with only the diff and this checklist.
