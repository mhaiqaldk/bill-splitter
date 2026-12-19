"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { saveBill, setCurrentId } from "@/lib/history";
import { billTitle, shortDate, whatsappText } from "@/lib/message";
import { rp } from "@/lib/money";
import { localKeys, serverKey } from "@/lib/live";
import { LiveError, setPaid, useLivePoll } from "@/lib/live-client";
import { settle, transferKey, type Transfer } from "@/lib/settle";
import { decodeBill, liveTokenFromHash } from "@/lib/share";
import type { Bill } from "@/lib/types";
import { NotifyButton } from "./NotifyButton";
import { computeBill, lineTotal } from "@/lib/split";
import { Slip } from "./ReceiptStep";
import { Breakdown } from "./SettleStep";
import { Badge, BrandCard, Btn, Dot, Wordmark, buzz, colorOf, copyText, useToast } from "./ui";

type Live = {
  token: string;
  /** this bill's transfer keys that are marked paid */
  paid: string[];
  toggle: (t: Transfer, paid: boolean) => void;
};

export default function SharedView() {
  const [token] = useState(() => liveTokenFromHash(window.location.hash));
  // A different bill opened in this same tab (e.g. from a notification): start fresh.
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);
    return () => window.removeEventListener("hashchange", reload);
  }, []);
  return token ? <LiveShared token={token} /> : <PlainShared />;
}

function PlainShared() {
  const [bill] = useState(() => decodeBill(window.location.hash));
  if (!bill) {
    return <Problem title="This link looks incomplete" text="It may have been cut off when it was pasted. Ask for the link again." />;
  }
  return <SharedBill bill={bill} />;
}

/** A live link: the bill and its paid marks come from the server and refresh on their own. */
function LiveShared({ token }: { token: string }) {
  const [state, setState] = useState<{ data: string; bill: Bill; paid: string[] } | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const { status, markChanged } = useLivePoll(token, (r) =>
    setState((s) => {
      // Re-decode only when the bill itself changed, so ids and the picked name stay put.
      const bill = s && s.data === r.data ? s.bill : decodeBill(r.data);
      return bill ? { data: r.data, bill, paid: localKeys(bill, r.paid) } : s;
    }),
  );

  const toggle = useCallback(
    (t: Transfer, paid: boolean) => {
      if (!state) return;
      const key = serverKey(state.bill, t);
      if (!key) return;
      const local = transferKey(t);
      markChanged();
      setState((s) => s && { ...s, paid: paid ? [...s.paid, local] : s.paid.filter((k) => k !== local) });
      setPaid(token, key, paid, t.amount)
        .then((r) => {
          markChanged();
          setState((s) => s && { ...s, paid: localKeys(s.bill, r.paid) });
          setWriteError(null);
        })
        .catch((e) => {
          markChanged();
          setState((s) => s && { ...s, paid: paid ? s.paid.filter((k) => k !== local) : [...s.paid, local] });
          setWriteError(e instanceof LiveError ? e.message : "Couldn't save that. Try again.");
        });
    },
    [state, token, markChanged],
  );

  if (!state) {
    if (status === "gone") {
      return <Problem title="This bill isn't here any more" text="It was deleted, or it's older than 90 days. Ask whoever shared it." />;
    }
    if (status === "offline") {
      return <Problem title="You're offline" text="This bill lives online. Open the link again when you're connected." />;
    }
    if (status === "error") {
      return <Problem title="Can't open the bill right now" text="The server isn't answering. This page keeps trying on its own." />;
    }
    return (
      <Shell>
        <p className="fade-in pt-10 text-center text-ink-2" role="status">
          Opening the bill…
        </p>
      </Shell>
    );
  }
  return (
    <SharedBill
      bill={state.bill}
      live={{ token, paid: state.paid, toggle }}
      liveNote={
        status === "offline"
          ? "You're offline. Paid marks will update when you're back."
          : status === "error"
            ? "Can't reach the server right now. Paid marks will update when it's back."
            : writeError
      }
    />
  );
}

function Problem({ title, text }: { title: string; text: string }) {
  const router = useRouter();
  return (
    <Shell>
      <BrandCard>
        <div className="py-10 text-center">
          <h1 className="font-display text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-on-brand-2">{text}</p>
          <Btn className="mt-6" onClick={() => router.push("/")}>
            Split a bill yourself
          </Btn>
        </div>
      </BrandCard>
    </Shell>
  );
}

const meKey = (token: string) => `patungan_me:${token.slice(0, 10)}`;

function SharedBill({ bill, live, liveNote }: { bill: Bill; live?: Live; liveNote?: string | null }) {
  const router = useRouter();
  // On a live bill, remember who you are on this phone so coming back is one step shorter.
  // Kept by name: ids are positions, and those shift when someone is removed from the bill.
  const [myName, setMyName] = useState<string | null>(() => (live ? localStorage.getItem(meKey(live.token)) : null));
  const me = bill.people.find((p) => p.name === myName)?.id ?? null;
  const setMe = (id: string | null) => {
    const name = bill.people.find((p) => p.id === id)?.name ?? null;
    setMyName(name);
    if (!live) return;
    if (name) localStorage.setItem(meKey(live.token), name);
    else localStorage.removeItem(meKey(live.token));
  };
  const toast = useToast();
  const math = useMemo(() => computeBill(bill), [bill]);
  const settlement = useMemo(() => settle(bill, math), [bill, math]);
  const isPaid = (t: Transfer) => Boolean(live?.paid.includes(transferKey(t)));

  const person = (id: string) => bill.people.find((p) => p.id === id);
  const mine = me ? math.people.find((s) => s.personId === me) : null;
  const myOut = settlement.transfers.filter((t) => t.from === me);
  const myIn = settlement.transfers.filter((t) => t.to === me);
  // One yellow button per screen: only the first unpaid transfer gets it.
  const firstUnpaid = myOut.find((t) => !isPaid(t));
  const paidCount = settlement.transfers.filter(isPaid).length;

  return (
    <Shell>
      <p className="num text-xs tracking-wide text-ink-2 uppercase">
        Shared bill · {shortDate(bill.createdAt)}
      </p>
      <h1 className="font-display mt-1 text-[34px] leading-tight font-extrabold tracking-[-0.035em]">{billTitle(bill)}</h1>
      <p className="num mt-1 text-ink-2">Total {rp(math.total)}</p>
      {live && (
        <p className="mt-1 text-sm text-ink-2" role="status">
          {liveNote ?? "Live: payments show up here as people mark them."}
        </p>
      )}

      <Slip>
        <h2 className="font-display text-xl font-semibold tracking-tight">Which one are you?</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {bill.people.map((p) => {
            const on = me === p.id;
            return (
              <button
                key={p.id}
                aria-pressed={on}
                onClick={() => setMe(on ? null : p.id)}
                className={`flex h-11 items-center gap-2 rounded-full border-2 pr-3.5 pl-2.5 text-[15px] font-medium ${on ? "" : "border-line bg-slip"}`}
                style={on ? { borderColor: colorOf(p), background: `${colorOf(p)}14` } : undefined}
              >
                <Dot person={p} size={12} />
                {p.name}
              </button>
            );
          })}
        </div>
      </Slip>

      {mine && (
        <BrandCard className="fade-in">
          {myOut.length > 0 ? (
            myOut.map((t) => {
              const done = isPaid(t);
              return (
                <div key={t.to} className="mb-1">
                  <p className="text-lg">
                    You pay <span className="font-semibold">{person(t.to)?.name}</span>
                    <span
                      className={`num mt-1 block text-[38px] leading-tight font-bold ${done ? "text-on-brand-2 line-through decoration-2" : ""}`}
                    >
                      {rp(t.amount)}
                    </span>
                  </p>
                  {live &&
                    (done ? (
                      <div className="mt-3 flex items-center gap-3">
                        <PaidStamp />
                        <span className="text-sm text-on-brand-2">{person(t.to)?.name} can see it.</span>
                        <Btn kind="ghost" className="ml-auto !px-0" onClick={() => live.toggle(t, false)}>
                          Undo
                        </Btn>
                      </div>
                    ) : (
                      <Btn
                        kind={t === firstUnpaid ? "solid" : "outline"}
                        className="mt-3 w-full"
                        onClick={() => {
                          buzz();
                          live.toggle(t, true);
                          toast.show(`Marked as paid. ${person(t.to)?.name} will see it.`);
                        }}
                      >
                        I&apos;ve paid {person(t.to)?.name}
                      </Btn>
                    ))}
                </div>
              );
            })
          ) : myIn.length > 0 ? (
            <>
              <p className="text-lg">
                You get back
                <span className="num mt-1 block text-[38px] leading-tight font-bold">
                  {rp(myIn.reduce((a, t) => a + t.amount, 0))}
                </span>
              </p>
              {live && (
                <>
                  <ul className="mt-3 space-y-2 border-t border-on-brand/15 pt-3">
                    {myIn.map((t) => (
                      <li key={t.from} className="flex items-center gap-2">
                        <span className="truncate">{person(t.from)?.name}</span>
                        <span className="num text-on-brand-2">{rp(t.amount)}</span>
                        <span className="ml-auto">{isPaid(t) ? <PaidStamp /> : <span className="text-sm text-on-brand-2">not yet</span>}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4">
                    <NotifyButton
                      key={`${live.token}:${me}`}
                      token={live.token}
                      personIndex={bill.people.findIndex((p) => p.id === me)}
                      notify={toast.show}
                    />
                  </div>
                </>
              )}
            </>
          ) : (
            <p className="text-lg">
              Your share
              <span className="num mt-1 block text-[38px] leading-tight font-bold">{rp(mine.total)}</span>
            </p>
          )}
          {myOut.length > 0 && bill.note.trim() && (
            <>
              <p className="mt-4 text-sm text-on-brand-2">Pay to</p>
              <p className="break-words whitespace-pre-wrap">{bill.note}</p>
              <Btn
                kind={live ? "outline" : "solid"}
                className="mt-4 w-full"
                onClick={async () => toast.show((await copyText(bill.note)) ? "Payment details copied" : "Couldn't copy")}
              >
                Copy payment details
              </Btn>
            </>
          )}
        </BrandCard>
      )}

      {/* After "You pay", so the amount and the button sit on the first screen. */}
      {mine && (
        <Slip>
          <h2 className="font-display text-xl font-semibold tracking-tight">What you had</h2>
          <div className="mt-3 -ml-6">
            <Breakdown share={mine} taxLabel={bill.tax.label} />
          </div>
        </Slip>
      )}

      {!mine && bill.note.trim() && (
        <Slip>
          <h2 className="font-display text-xl font-semibold tracking-tight">Where to pay</h2>
          <p className="mt-2 break-words whitespace-pre-wrap">{bill.note}</p>
          <Btn
            kind="outline"
            className="mt-3"
            onClick={async () => toast.show((await copyText(bill.note)) ? "Copied" : "Couldn't copy")}
          >
            Copy
          </Btn>
        </Slip>
      )}

      {settlement.transfers.length > 0 && (
        <Slip>
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-semibold tracking-tight">Who pays whom</h2>
            {live && (
              <span className="num text-xs text-ink-2">
                {paidCount}/{settlement.transfers.length} paid
              </span>
            )}
          </div>
          <ul className="mt-2">
            {settlement.transfers.map((t) => {
              const done = isPaid(t);
              return (
                <li key={transferKey(t)} className="flex items-center border-b border-line/60 py-2.5 last:border-0">
                  <span className={`truncate ${done ? "text-ink-2" : ""}`}>
                    {person(t.from)?.name} → {person(t.to)?.name}
                  </span>
                  <span className="leader !translate-y-0" />
                  <span className={`num font-semibold ${done ? "text-ink-2 line-through decoration-1" : ""}`}>{rp(t.amount)}</span>
                  {live && <span className="ml-3 w-[52px] shrink-0 text-right">{done && <span className="stamp">LUNAS</span>}</span>}
                </li>
              );
            })}
          </ul>
          {live && paidCount === settlement.transfers.length && <p className="mt-3 font-medium">Everyone&apos;s square. 🎉</p>}
        </Slip>
      )}

      <Slip receipt>
        <h2 className="font-display text-xl font-semibold tracking-tight">The receipt</h2>
        <ul className="mt-2">
          {bill.items.map((it) => (
            <li key={it.id} className="border-b border-line/60 py-2.5 last:border-0">
              <div className="flex items-baseline">
                <span className="truncate">{it.name}</span>
                {it.qty > 1 && <span className="num ml-1.5 shrink-0 text-xs text-ink-2">×{it.qty}</span>}
                <span className="leader" />
                <span className="num">{rp(lineTotal(it))}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {bill.people
                  .filter((p) => (it.claims[p.id] ?? 0) > 0)
                  .map((p) => (
                    <Badge key={p.id} person={p} portions={it.claims[p.id]} />
                  ))}
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-1 border-t-[1.5px] border-dashed border-line pt-3 text-[15px] text-ink-2">
          <Row label="Subtotal" value={rp(math.subtotal)} />
          {math.discount > 0 && <Row label="Discount" value={`−${rp(math.discount)}`} />}
          {math.service > 0 && <Row label="Service" value={rp(math.service)} />}
          {math.tax > 0 && <Row label={bill.tax.label || "Tax"} value={rp(math.tax)} />}
          <div className="flex items-baseline pt-1 text-base font-semibold text-ink">
            <span>Total</span>
            <span className="leader" />
            <span className="num">{rp(math.total)}</span>
          </div>
        </div>
      </Slip>

      <div className="flex flex-col items-center gap-2 pt-2">
        <Btn
          kind="outline"
          className="w-full max-w-[320px]"
          onClick={async () => {
            const ok = await copyText(whatsappText(bill, math, settlement, window.location.href));
            toast.show(ok ? "Message copied" : "Couldn't copy");
          }}
        >
          Copy WhatsApp message
        </Btn>
        <Btn
          kind="ghost"
          onClick={() => {
            saveBill({ ...bill, updatedAt: Date.now() });
            setCurrentId(bill.id);
            router.push("/");
          }}
        >
          Save a copy to my bills
        </Btn>
      </div>
      {toast.node}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[560px] px-5 pb-16">
      <header className="flex h-16 items-center justify-between">
        <Wordmark />
        <span className="text-sm text-ink-2">Split by what you had</span>
      </header>
      <div className="mt-3 space-y-5">{children}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline">
      <span>{label}</span>
      <span className="leader" />
      <span className="num">{value}</span>
    </div>
  );
}

/** LUNAS on the green card: the red stamp sits on a paper chip so it stays readable. */
function PaidStamp() {
  return (
    <span className="inline-flex rounded-md bg-slip px-1.5 py-1">
      <span className="stamp">LUNAS</span>
    </span>
  );
}
