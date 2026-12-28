"use client";

/**
 * Numbers — the weekly look. One request, GET /api/admin/numbers, made the
 * first time the tab is opened and again after he saves a date.
 *
 *   Main figure   ad spend per fit woman who came, 7 or 30 days, shown once
 *                 enough calls are marked.
 *   Funnel        Finished → Fit → Booked → Confirmed → Came → Paid, 7 or 30
 *                 days, with the calls that are not marked yet.
 *   Since change  the same counts from a date he sets, beside the same number
 *                 of women before it. Saving the date is the tab's one write.
 *   Ideal clients how many of the women who finished the quiz can pay, start now
 *                 and decide: the last 7 days and the 7 before.
 *   Money         ad spend, cost per booked call, cost per client, and the
 *                 creatives ranked by the clients they brought (not leads).
 *   Who pays      city, age band, profession, decides alone or with family,
 *                 and days from first lead to payment.
 *   Score check   booked, came and paid by Lead-score band, 7 or 30 days, with
 *                 the cutoffs the bands were read against.
 *   Health        WhatsApp delivered / capped / failed, Meta events sent /
 *                 failed, Fathom's last recording, the five-minute job.
 *   Export        the paying clients as a CSV for a Custom Audience: phone,
 *                 email and value only, fetched with the key in a header and
 *                 saved under a neutral name.
 *
 * A block the reply lacks is left out; a reply that is missing altogether
 * (the route not deployed yet) says so and offers a retry.
 */
import { useCallback, useEffect, useState } from "react";
import { DARK, FONT, FS, LIGHT, RADIUS, type Tokens } from "./tokens";
import { Button } from "./ui/Button";
import { StageFunnel } from "./charts/StageFunnel";
import { markOwnerDevice } from "./adminKey";
import { deskPost } from "./desk-post";
import {
  CLIENTS_EXPORT_URL, FIT_MEANS, NUMBERS_URL, beforeTitle, cameLine, changeDateLine, clientsFileName, cutoffsLine, fitCameCost, funnelStages,
  idealClientsLine, numbersReplyFrom, paidOfCame, saveDateError, sinceRows, sinceTitle, spendFromLine, todayIst, tooFewToJudge,
  type NumbersReply, type Share, type WindowNumbers,
} from "./numbers-types";
import type { NumbersResponse, SinceChange } from "@/lib/numbers";
import { rupees } from "./aaj-model";

type Win = "d7" | "d30";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

let whenFmt: Intl.DateTimeFormat | null = null;
const when = (iso: string | null | undefined) => {
  const t = Date.parse(String(iso ?? ""));
  if (!Number.isFinite(t)) return "never";
  return (whenFmt ??= new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })).format(t);
};

export default function Numbers({ adminKey, dark = false }: { adminKey: string; dark?: boolean }) {
  const t = (dark ? DARK : LIGHT) as unknown as Tokens;
  const [d, setD] = useState<NumbersReply | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(true);
  const [win, setWin] = useState<Win>("d7");

  const load = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await fetch(NUMBERS_URL, { headers: { "x-admin-key": adminKey }, cache: "no-store" });
      if (r.status === 404) throw new Error("The numbers are not switched on yet. They appear here once the numbers feed is live.");
      if (!r.ok) throw new Error(`The numbers could not load (HTTP ${r.status}).`);
      markOwnerDevice();
      setD(numbersReplyFrom((await r.json()) as NumbersResponse));
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  }, [adminKey]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  const w: WindowNumbers | null = d?.windows?.[win] ?? null;

  return (
    <div style={{ display: "grid", gap: 36, fontFamily: FONT.sans, color: t.ink1 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontFamily: FONT.serif, fontSize: FS.x2, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.15 }}>Numbers</h1>
        <div role="group" aria-label="Period" style={{ display: "inline-flex", gap: 4, padding: 4, borderRadius: RADIUS.chip, background: t.sunk, border: `1px solid ${t.hairline}` }}>
          {([["d7", "7 days"], ["d30", "30 days"]] as const).map(([k, label]) => {
            const on = win === k;
            return (
              <button key={k} type="button" aria-pressed={on} className="desk-tab" onClick={() => setWin(k)}
                style={{ border: 0, borderRadius: RADIUS.chip, padding: "8px 18px", minHeight: 44, cursor: "pointer", fontFamily: FONT.sans, fontSize: FS.sm,
                  fontWeight: on ? 700 : 500, color: on ? t.ink1 : t.ink2, background: on ? t.card : "transparent",
                  boxShadow: on ? `0 1px 2px ${t.shadowSoft}, 0 6px 14px -8px ${t.shadow}` : "none" }}>
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {err ? (
        <div style={{ display: "grid", gap: 12, justifyItems: "start", padding: "18px 20px", borderRadius: RADIUS.card, background: t.sunk }}>
          <p role="alert" style={{ margin: 0, fontSize: FS.base, lineHeight: 1.5, color: t.ink1 }}>{err}</p>
          <Button t={t} variant="secondary" size="sm" busy={busy} onClick={() => void load()}>Try again</Button>
        </div>
      ) : !d ? (
        <p style={{ margin: 0, fontSize: FS.base, color: t.ink2 }}>Loading the numbers…</p>
      ) : (
        <>
          {w?.counts ? (
            <>
              <Block t={t} title="Ad spend per fit woman who came" note={`Fit means ${FIT_MEANS}`}>
                <Card t={t}>
                  <FitCameCost cost={fitCameCost(w.counts, w.spend, w.costPerFitCame)} t={t} main />
                </Card>
              </Block>

              <Block t={t} title="Funnel" note={win === "d7" ? "Women whose first quiz is in the last 7 days." : "Women whose first quiz is in the last 30 days."}>
                <Card t={t}>
                  <StageFunnel t={t} ariaLabel="Finished to paid" stages={funnelStages(w.counts)} />
                  <p style={{ margin: "14px 0 0", padding: "14px 8px 0", borderTop: `1px solid ${t.hairline}`, fontSize: FS.base, fontWeight: 600, lineHeight: 1.5, fontVariantNumeric: "tabular-nums" }}>{cameLine(w.counts)}</p>
                </Card>
              </Block>
            </>
          ) : null}

          {d.sinceChange !== undefined ? (
            <Since t={t} dark={dark} adminKey={adminKey} s={d.sinceChange} today={todayIst(d.generatedAt)} onSaved={load} />
          ) : null}

          {d.weeklyFit ? (
            <Block t={t} title="Ideal clients" note={FIT_MEANS.replace(/^w/, "W")}>
              <Card t={t}>
                <p style={{ margin: 0, fontSize: FS.base, lineHeight: 1.5, fontVariantNumeric: "tabular-nums" }}>{idealClientsLine(d.weeklyFit)}</p>
              </Card>
            </Block>
          ) : null}

          {w ? (
            <Block t={t} title="Money">
              <Card t={t}>
                <dl className="num-figs" style={{ margin: 0 }}>
                  <Fig t={t} label="Ad spend" value={rupees(w.spend)} />
                  <Fig t={t} label="Cost per booked call" value={rupees(w.costPerBookedCall)} />
                  <Fig t={t} label="Cost per client" value={rupees(w.costPerClient)} />
                </dl>
              </Card>
              <Creatives t={t} rows={w.creatives ?? []} />
            </Block>
          ) : null}

          {d.whoPays ? (
            <Block t={t} title="Who pays" note={`${d.whoPays.clients} paying ${d.whoPays.clients === 1 ? "client" : "clients"}${d.whoPays.since ? ` since ${when(d.whoPays.since).replace(/,.*$/, "")}` : ""}. Days are counted from her first lead to her payment.`}>
              <div className="num-pays">
                <Shares t={t} title="City" rows={d.whoPays.city} />
                <Shares t={t} title="Age" rows={d.whoPays.ageBand} />
                <Shares t={t} title="Work" rows={d.whoPays.profession} />
                <Shares t={t} title="Decides" rows={d.whoPays.decides} />
              </div>
              <Card t={t}>
                <dl className="num-figs" style={{ margin: 0 }}>
                  <Fig t={t} label="Usual days to pay" value={d.whoPays.daysToPay?.median ?? null} />
                  <Fig t={t} label="Fastest" value={d.whoPays.daysToPay?.min ?? null} />
                  <Fig t={t} label="Slowest" value={d.whoPays.daysToPay?.max ?? null} />
                </dl>
              </Card>
            </Block>
          ) : null}

          {w?.byBand ? (
            <Block t={t} title="Does the score work?" note={`Women who booked in the last ${win === "d7" ? 7 : 30} days, by Lead score. Calls you have not marked are missing from Came.`}>
              <Bands t={t} b={w.byBand} />
            </Block>
          ) : null}

          {d.health ? <Health t={t} h={d.health} /> : null}
        </>
      )}

      <Export t={t} adminKey={adminKey} />
    </div>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function Block({ t, title, note, children }: { t: Tokens; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <div>
        <h2 style={{ margin: 0, fontFamily: FONT.serif, fontSize: FS.xl, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2 }}>{title}</h2>
        {note ? <p style={{ margin: "4px 0 0", fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Card({ t, children }: { t: Tokens; children: React.ReactNode }) {
  return (
    <div style={{ padding: "18px 20px", background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, boxShadow: `0 1px 2px ${t.shadowSoft}, 0 12px 32px -16px ${t.shadow}`, minWidth: 0 }}>
      {children}
    </div>
  );
}

/** A label over its figure, and an optional line under it. `small` for a date, which would wrap at the figure size. */
function Fig({ t, label, value, bad = false, small = false, note }: { t: Tokens; label: string; value: string | number | null; bad?: boolean; small?: boolean; note?: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <dt style={{ fontSize: FS.sm, lineHeight: 1.4, color: t.ink2 }}>{label}</dt>
      <dd style={{ margin: "2px 0 0", fontFamily: small ? FONT.sans : FONT.serif, fontSize: small ? FS.md : FS.xl, fontWeight: small ? 600 : 700, lineHeight: 1.3,
        color: bad ? t.clay : t.ink1, fontVariantNumeric: "tabular-nums" }}>
        {value === null || value === "" ? "—" : value}
      </dd>
      {note ? <dd style={{ margin: "2px 0 0", fontSize: FS.sm, lineHeight: 1.4, color: t.ink2 }}>{note}</dd> : null}
    </div>
  );
}

/** Ad spend per fit woman who came: the figure, or in its place the words that say why there is none. `main` is the one at the top of the tab. */
function FitCameCost({ t, cost, main = false }: { t: Tokens; cost: ReturnType<typeof fitCameCost>; main?: boolean }) {
  return (
    <>
      <p style={{ margin: 0, fontFamily: FONT.serif, fontSize: main && cost.known ? FS.x3 : main || cost.known ? FS.xl : FS.md, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.25, fontVariantNumeric: "tabular-nums" }}>{cost.value}</p>
      <p style={{ margin: "4px 0 0", fontSize: FS.base, lineHeight: 1.5, color: t.ink2, fontVariantNumeric: "tabular-nums" }}>{cost.line}</p>
    </>
  );
}

/** The date he sets, and the women since then beside the same number before it. */
function Since({ t, dark, adminKey, s, today, onSaved }: { t: Tokens; dark: boolean; adminKey: string; s: SinceChange | null; today: string; onSaved: () => Promise<void> }) {
  const [date, setDate] = useState(s?.date ?? "");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);
  const save = async () => {
    if (busy) return;
    if (!date) return setSaid({ ok: false, words: "Pick a date first." });
    setBusy(true);
    setSaid(null);
    const status = await deskPost(adminKey, NUMBERS_URL, { changeDate: date }).then((r) => (r.ok ? 200 : r.status), () => null);
    if (status === 200) await onSaved();
    setSaid(status === 200 ? { ok: true, words: "Saved." } : { ok: false, words: saveDateError(status) });
    setBusy(false);
  };
  const head: React.CSSProperties = { ...th(t, true), paddingLeft: 8, verticalAlign: "bottom", lineHeight: 1.35 };
  return (
    <Block t={t} title="Since last change" note={changeDateLine(s)}>
      <Card t={t}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
          <label htmlFor="num-change-date" style={{ fontSize: FS.sm, fontWeight: 600, lineHeight: 1.4, color: t.ink2 }}>Date of the change</label>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input id="num-change-date" type="date" value={date} max={today} onChange={(e) => { setDate(e.target.value); setSaid(null); }}
              aria-invalid={said?.ok === false || undefined} aria-describedby="num-change-said"
              style={{ flex: "1 1 0", minWidth: 0, maxWidth: 240, boxSizing: "border-box", minHeight: 46, padding: "10px 14px", background: t.card, color: t.ink1, colorScheme: dark ? "dark" : "light",
                border: `1px solid ${t.ink3}`, borderRadius: RADIUS.cell, fontFamily: FONT.sans, fontSize: FS.md, lineHeight: 1.4 }} />
            <Button t={t} variant="secondary" busy={busy} onClick={() => void save()}>Save</Button>
          </div>
          <p id="num-change-said" role="status" style={{ margin: 0, fontSize: FS.sm, fontWeight: 600, lineHeight: 1.5, color: said?.ok ? t.won : t.clay }}>{said?.words}</p>
        </div>
        {s ? (
          <>
            <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 12 }}>
              <thead>
                <tr>
                  <td style={th(t)} />
                  <th scope="col" style={{ ...head, whiteSpace: "nowrap" }}>{sinceTitle(s.date)}</th>
                  <th scope="col" style={head}>{beforeTitle(s.before.women)}</th>
                </tr>
              </thead>
              <tbody>
                {sinceRows(s).map(([label, since, before]) => (
                  <tr key={label}>
                    <th scope="row" style={{ ...td(t), fontWeight: 500, whiteSpace: "nowrap" }}>{label}</th>
                    <td style={{ ...td(t, true), fontWeight: 700 }}>{since}</td>
                    <td style={td(t, true)}>{before}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h3 style={{ margin: "18px 0 4px", fontSize: FS.sm, fontWeight: 500, lineHeight: 1.4, color: t.ink2 }}>Ad spend per fit woman who came, {sinceTitle(s.date).replace(/^S/, "s")}</h3>
            <FitCameCost t={t} cost={fitCameCost(s.counts, s.spend, s.costPerFitCame)} />
            {s.spendFrom ? <p style={{ margin: "4px 0 0", fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 }}>{spendFromLine(s.spendFrom)}</p> : null}
          </>
        ) : null}
      </Card>
    </Block>
  );
}

const th = (t: Tokens, right = false): React.CSSProperties => ({ textAlign: right ? "right" : "left", padding: "0 0 8px", fontSize: FS.sm, fontWeight: 500, color: t.ink2, borderBottom: `1px solid ${t.hairline}` });
const td = (t: Tokens, right = false): React.CSSProperties => ({ textAlign: right ? "right" : "left", padding: "10px 0", fontSize: FS.base, lineHeight: 1.4, borderBottom: `1px solid ${t.hairline}`, fontVariantNumeric: "tabular-nums", color: t.ink1 });

function Creatives({ t, rows }: { t: Tokens; rows: WindowNumbers["creatives"] }) {
  const shown = [...rows].sort((a, b) => b.clients - a.clients || b.leads - a.leads).slice(0, 5);
  return (
    <Card t={t}>
      <h3 style={{ margin: "0 0 10px", fontSize: FS.md, fontWeight: 600 }}>Creatives, by clients</h3>
      {shown.length === 0 ? (
        <p style={{ margin: 0, fontSize: FS.base, color: t.ink2 }}>No creative brought a lead in this period.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 300 }}>
            <thead>
              <tr>
                <th scope="col" style={th(t)}>Creative</th>
                <th scope="col" style={{ ...th(t, true), paddingLeft: 12 }}>Clients</th>
                <th scope="col" style={{ ...th(t, true), paddingLeft: 12 }}>Leads</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.name}>
                  <th scope="row" style={{ ...td(t), fontWeight: 500, overflowWrap: "anywhere" }}>{c.name || "Unnamed"}</th>
                  <td style={{ ...td(t, true), paddingLeft: 12, fontWeight: 700 }}>{c.clients}</td>
                  <td style={{ ...td(t, true), paddingLeft: 12 }}>{c.leads}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Booked, came and paid for each Lead-score band, then the cutoffs in use. The headers may wrap on a phone, the figures never do. */
function Bands({ t, b }: { t: Tokens; b: NonNullable<WindowNumbers["byBand"]> }) {
  const head: React.CSSProperties = { ...th(t, true), paddingLeft: 12, verticalAlign: "bottom" };
  const cell: React.CSSProperties = { ...td(t, true), paddingLeft: 12, whiteSpace: "nowrap" };
  const line: React.CSSProperties = { margin: "12px 0 0", fontSize: FS.sm, lineHeight: 1.5, color: t.ink2 };
  return (
    <Card t={t}>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...th(t), verticalAlign: "bottom" }}>Band</th>
              <th scope="col" style={head}>Booked</th>
              <th scope="col" style={head}>Came</th>
              <th scope="col" style={head}>Paid</th>
              <th scope="col" style={head}>Paid of came</th>
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r) => (
              <tr key={r.band}>
                <th scope="row" style={{ ...td(t), fontWeight: 500, whiteSpace: "nowrap" }}>{r.band}</th>
                <td style={cell}>{r.booked}</td>
                <td style={cell}>{r.showed}</td>
                <td style={cell}>{r.paid}</td>
                <td style={{ ...cell, fontWeight: 700 }}>{paidOfCame(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={line}>{cutoffsLine(b.cutoffs)}</p>
      {tooFewToJudge(b.rows) ? <p style={{ ...line, marginTop: 4, fontWeight: 600, color: t.ink1 }}>Too few calls to judge yet.</p> : null}
    </Card>
  );
}

/** One answer per line: the words, a bar against the largest, the count. */
function Shares({ t, title, rows }: { t: Tokens; title: string; rows: Share[] | undefined }) {
  const list = [...(rows ?? [])].sort((a, b) => b.count - a.count).slice(0, 5);
  const top = Math.max(1, ...list.map((r) => r.count));
  return (
    <Card t={t}>
      <h3 style={{ margin: "0 0 10px", fontSize: FS.md, fontWeight: 600 }}>{title}</h3>
      {list.length === 0 ? (
        <p style={{ margin: 0, fontSize: FS.base, color: t.ink2 }}>Not known yet.</p>
      ) : (
        <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
          {list.map((r) => (
            <li key={r.label} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: "4px 12px", alignItems: "baseline" }}>
              <span style={{ fontSize: FS.base, lineHeight: 1.35, overflowWrap: "anywhere" }}>{r.label}</span>
              <span style={{ fontSize: FS.base, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{r.count}</span>
              <span aria-hidden="true" style={{ gridColumn: "1 / -1", height: 6, borderRadius: RADIUS.chip, background: t.sunk, overflow: "hidden" }}>
                <span style={{ display: "block", height: "100%", width: `${Math.round((r.count / top) * 100)}%`, borderRadius: RADIUS.chip, background: t.teal }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const CHECK_LABELS: [string, string][] = [
  ["ads", "Ads spent yesterday"],
  ["whatsapp", "WhatsApp delivery, 24 hours"],
  ["fathom", "Fathom recordings"],
  ["meta", "Meta events, 24 hours"],
  ["cron", "Five-minute job"],
];
const STATE_WORDS = { ok: "Fine", alert: "Needs a look", unknown: "Not known" } as const;

function Health({ t, h }: { t: Tokens; h: NumbersReply["health"] }) {
  return (
    <Block t={t} title="System health" note={h.dot === "green" ? "Every check is fine." : undefined}>
      <Card t={t}>
        <div style={{ display: "grid", gap: 18 }}>
          {h.reasons.length ? (
            <ul role="list" style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 6 }}>
              {h.reasons.map((r) => (
                <li key={r} style={{ fontSize: FS.base, lineHeight: 1.45, color: t.clay, fontWeight: 600 }}>{r}</li>
              ))}
            </ul>
          ) : null}
          <dl className="num-figs" style={{ margin: 0 }}>
            {CHECK_LABELS.map(([key, label]) => {
              const state = h.checks?.[key] ?? "unknown";
              const since = state === "alert" ? h.since?.[key] : undefined;
              return <Fig key={key} t={t} label={label} value={STATE_WORDS[state]} bad={state === "alert"} small note={since ? `since ${when(since)} IST` : undefined} />;
            })}
          </dl>
        </div>
      </Card>
    </Block>
  );
}

/**
 * The paying clients' CSV. Fetched with the key in a header, never in the
 * address, then saved from memory under a neutral name.
 */
function Export({ t, adminKey }: { t: Tokens; adminKey: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const r = await fetch(CLIENTS_EXPORT_URL, { headers: { "x-admin-key": adminKey }, cache: "no-store" });
      if (r.status === 404) throw new Error("The export is not switched on yet.");
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "Only the owner key can export clients." : `The export failed (HTTP ${r.status}).`);
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = clientsFileName(new Date());
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Export" style={{ display: "grid", gap: 10, justifyItems: "start", paddingTop: 20, borderTop: `1px solid ${t.hairline}` }}>
      <Button t={t} variant="secondary" busy={busy} onClick={() => void run()}>Export paying clients</Button>
      <p style={{ margin: 0, fontSize: FS.sm, lineHeight: 1.5, color: err ? t.clay : t.ink2 }} role={err ? "alert" : undefined}>
        {err || "A CSV of phone, email and value for a Custom Audience. Nothing else is in it."}
      </p>
    </section>
  );
}
