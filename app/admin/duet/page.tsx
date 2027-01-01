"use client";

/**
 * /admin/duet — Today's to-do list as plain text, one woman per block, for
 * Claude Duet working the desk in its own browser with the Duet key
 * (DUET_DESK_KEY, lib/admin-key.ts).
 *
 * It reads the same cards as Today (GET /api/admin/today) and her chat
 * (GET /api/admin/messages), and offers only what the Duet key may do
 * (lib/duet-desk.ts): a business-number send of the card's message or
 * template, the Meet-link nudge, the thank-you, a reply inside her 24-hour
 * window, and Done / Skip. Every other step shows as Swapnil's, with no button.
 *
 * Below the to-do list, "Calls in the next 7 days" shows each booked woman's
 * Lead score, her quiz answers and her whole WhatsApp chat, so Duet can
 * prepare the call from the complete conversation.
 *
 * The key is kept in this browser under its own name, apart from the owner
 * key. On the owner's own browser, with no Duet key saved, the owner key is
 * used and the page works the same.
 */
import { useCallback, useEffect, useState } from "react";
import type { ClientCard } from "@/lib/next-action";
import { answerLinesOf, duetCallsOf, duetListOf, duetMoveOf, type DuetMove } from "@/lib/duet-desk";
import { readAdminKey } from "../adminKey";
import { StartWithQuestion } from "../StartWithQuestion";
import { LIGHT, FONT, FS, RADIUS, type Tokens } from "../tokens";

const STORE = "duet_desk_key";
const t = LIGHT as unknown as Tokens;

type Msg = { ts: string; direction: "in" | "out"; text: string; mediaType?: string };
type Thread = { phone: string; messages: Msg[]; windowMinutesLeft: number; optedOut: boolean };
type Result = { ok: boolean; text: string };

const d10 = (s: string) => String(s ?? "").replace(/\D/g, "").slice(-10);

function readKey(): string {
  try {
    return localStorage.getItem(STORE) || readAdminKey();
  } catch {
    return readAdminKey();
  }
}

function when(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

const btn = (kind: "primary" | "quiet"): React.CSSProperties => ({
  fontFamily: FONT.sans,
  fontSize: FS.base,
  fontWeight: 600,
  padding: "10px 16px",
  borderRadius: RADIUS.chip,
  border: `1px solid ${kind === "primary" ? t.clay : t.hairline}`,
  background: kind === "primary" ? t.action : t.card,
  color: kind === "primary" ? "#fff" : t.ink1,
  cursor: "pointer",
});

export default function DuetDesk() {
  const [key, setKey] = useState("");
  const [typed, setTyped] = useState("");
  const [all, setAll] = useState<ClientCard[] | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [threads, setThreads] = useState<Map<string, Thread>>(new Map());
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string>("");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [replies, setReplies] = useState<Record<string, string>>({});

  // The key is in this browser's storage, which the server render cannot see.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setKey(readKey()), []);

  const post = useCallback(
    async (url: string, body: unknown) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-admin-key": key }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      return { r, j };
    },
    [key],
  );

  const load = useCallback(async () => {
    if (!key) return;
    setLoading(true);
    setErr("");
    try {
      const [a, b] = await Promise.all([
        fetch("/api/admin/today?days=30", { headers: { "x-admin-key": key }, cache: "no-store" }),
        fetch("/api/admin/messages", { headers: { "x-admin-key": key }, cache: "no-store" }),
      ]);
      if (a.status === 401) {
        try { localStorage.removeItem(STORE); } catch { /* storage blocked */ }
        setKey("");
        setErr("That key was refused. Type the Duet key again.");
        return;
      }
      if (!a.ok) throw new Error(`The list did not load (HTTP ${a.status}).`);
      const today = (await a.json()) as { cards?: ClientCard[] };
      const msgs = b.ok ? ((await b.json()) as { threads?: Thread[] }) : { threads: [] };
      setAll(today.cards ?? []);
      setLoadedAt(Date.now());
      setThreads(new Map((msgs.threads ?? []).map((th) => [d10(th.phone), th])));
      setResults({});
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [key]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  const say = (k: string, ok: boolean, text: string) => setResults((m) => ({ ...m, [k]: { ok, text } }));

  const mark = (c: ClientCard, how: "done" | "skip") =>
    post("/api/admin/journey-mark", { phone: c.phone, kind: how === "done" ? "desk_done" : "desk_skip", item: c.itemKey }).catch(() => null);

  const afterSend = async (c: ClientCard, text: string) => {
    if (c.primary?.mark) await post("/api/admin/journey-mark", { phone: c.phone, kind: c.primary.mark }).catch(() => null);
    await mark(c, "done");
    say(c.key, true, text);
  };

  const run = async (c: ClientCard, m: DuetMove) => {
    if (busy) return;
    setBusy(c.key);
    try {
      if (m.kind === "send") {
        const { r, j } =
          m.path === "session"
            ? await post("/api/admin/messages", { phone: c.phone, text: m.text })
            : await post("/api/admin/send-template", { phone: c.phone, template: m.template, params: m.params, bookingUid: c.bookingUid });
        if (!r.ok) return say(c.key, false, `Not sent: ${String(j.hint || j.error || `HTTP ${r.status}`)}. Leave this one for Swapnil.`);
        return await afterSend(c, m.path === "session" ? "Sent from the business number. Marked done." : `Template ${m.template} sent. Marked done.`);
      }
      if (m.kind === "waiting_nudge") {
        const { r, j } = await post("/api/admin/waiting-nudge", { bookingUid: c.bookingUid });
        if (j.ok || j.reason === "already_sent") return await afterSend(c, "Meet link sent. Marked done.");
        return say(c.key, false, `Not sent: ${String(j.hint || j.error || `HTTP ${r.status}`)}.`);
      }
      if (m.kind === "thanks") {
        const { r, j } = await post("/api/admin/thank-you", { name: c.name, phone: c.phone, bookingUid: c.bookingUid });
        if (r.status === 409 && j.error === "window_closed") return say(c.key, false, "Her 24-hour window is shut. Swapnil sends this one from his phone.");
        if (!r.ok) return say(c.key, false, `Not sent: ${String(j.hint || j.error || `HTTP ${r.status}`)}.`);
        return await afterSend(c, "Thank-you sent. Marked done.");
      }
    } catch (e) {
      say(c.key, false, `Not sent: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const reply = async (c: ClientCard, slot: string) => {
    const text = (replies[slot] ?? "").trim();
    if (!text || busy) return;
    setBusy(c.key);
    try {
      const { r, j } = await post("/api/admin/messages", { phone: c.phone, text });
      if (!r.ok) return say(`${slot}:reply`, false, `Reply not sent: ${String(j.hint || j.error || `HTTP ${r.status}`)}.`);
      setReplies((m) => ({ ...m, [slot]: "" }));
      // A reply clears the item only when the item is "reply in the inbox"; any other item stays.
      if (duetMoveOf(c.primary).kind === "reply") {
        await mark(c, "done");
        say(c.key, true, "Reply sent from the business number. Marked done.");
      } else {
        say(`${slot}:reply`, true, "Reply sent from the business number.");
      }
    } finally {
      setBusy("");
    }
  };

  const clear = async (c: ClientCard, how: "done" | "skip") => {
    if (busy) return;
    setBusy(c.key);
    try {
      const res = await mark(c, how);
      if (!res || !res.r.ok) return say(c.key, false, `Not recorded (HTTP ${res?.r.status ?? "?"}).`);
      say(c.key, true, how === "done" ? "Marked done." : "Skipped for today.");
    } finally {
      setBusy("");
    }
  };

  const cards = all ? duetListOf(all) : [];
  const calls = all ? duetCallsOf(all, loadedAt) : [];

  const callLine = (iso: string) => {
    const at = when(iso);
    return at ? `Call ${at}` : "";
  };

  /** One woman: in "todo" her item and its one button; in "call" her call. Both: score, quiz answers, whole chat, reply box. */
  const woman = (c: ClientCard, i: number, mode: "todo" | "call") => {
    const slot = `${mode}:${c.key}`;
    const m = duetMoveOf(c.primary);
    const th = threads.get(d10(c.phone));
    const open = (th?.windowMinutesLeft ?? 0) > 0;
    const res = results[c.key];
    const msgs = th?.messages ?? [];
    const answers = answerLinesOf(c.answers);
    return (
      <li key={slot} style={{ background: t.card, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.card, padding: 20 }}>
        <h3 style={{ fontFamily: FONT.serif, fontSize: FS.lg, margin: "0 0 4px" }}>{i + 1}. {c.name || "(no name)"}</h3>
        <p style={{ margin: "0 0 8px", color: t.ink2 }}>
          {mode === "call" ? callLine(c.callAt) : c.context}
          {c.status?.label ? ` · ${c.status.label}` : ""}
        </p>
        {mode === "call" ? <StartWithQuestion stored={c.answers?.pattern} /> : null}
        <p style={{ margin: "0 0 8px" }}>
          <strong>Lead score:</strong>{" "}
          {c.score !== null && c.lead ? `${c.score}/100 · ${c.lead.band}` : "none (fewer than 3 quiz answers)"}
          {c.thyroidScore !== null ? ` · thyroid signs ${c.thyroidScore}/100` : ""}
          {c.report ? " · blood report received" : c.reportPending ? " · blood report sent, not saved yet" : " · no blood report yet"}
        </p>

        {mode === "todo" ? (
          <>
            <p style={{ margin: "0 0 8px" }}>
              <strong>To do:</strong> {c.primary?.label}{/[.?!]$/.test(c.primary?.label ?? "") ? "" : "."} {c.primary?.reason}
            </p>
            {m.kind === "send" && m.path === "session" ? (
              <>
                <p style={{ margin: "0 0 4px" }}>Message that will be sent:</p>
                <blockquote style={{ margin: "0 0 12px", padding: "8px 12px", borderLeft: `3px solid ${t.hairline}`, whiteSpace: "pre-wrap" }}>{m.text}</blockquote>
              </>
            ) : null}
            {m.kind === "send" && m.path === "template" ? (
              <p style={{ margin: "0 0 12px" }}>Her 24-hour window is shut, so this sends the approved template <code>{m.template}</code>.</p>
            ) : null}
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              {m.kind === "owner" ? (
                <p style={{ margin: 0 }}><strong>Swapnil&apos;s:</strong> {m.why}</p>
              ) : m.kind === "reply" ? null : (
                <button type="button" style={btn("primary")} disabled={!!busy || !!res?.ok} onClick={() => void run(c, m)}>
                  {busy === c.key ? "Sending…" : m.kind === "send" ? (m.path === "session" ? "Send this message" : "Send the template") : m.kind === "waiting_nudge" ? "Send the Meet link" : "Send the thank-you"}
                </button>
              )}
              {m.kind === "owner" ? null : (
                <>
                  <button type="button" style={btn("quiet")} disabled={!!busy || !!res?.ok} onClick={() => void clear(c, "done")}>Done</button>
                  <button type="button" style={btn("quiet")} disabled={!!busy || !!res?.ok} onClick={() => void clear(c, "skip")}>Skip</button>
                </>
              )}
            </div>
            {res ? <p role="status" style={{ margin: "8px 0 0", color: res.ok ? t.won : t.clay }}>{res.text}</p> : null}
          </>
        ) : null}

        <details style={{ marginTop: 12 }} open={mode === "call"}>
          <summary style={{ cursor: "pointer" }}>Her quiz answers{answers.length ? ` (${answers.length})` : " · none on file"}</summary>
          {answers.length ? (
            <dl style={{ margin: "8px 0 0", display: "grid", gridTemplateColumns: "max-content 1fr", gap: "4px 16px" }}>
              {answers.map((a) => (
                <div key={a.label} style={{ display: "contents" }}>
                  <dt style={{ color: t.ink2 }}>{a.label}</dt>
                  <dd style={{ margin: 0 }}>{a.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {c.lead?.parts?.length ? (
            <p style={{ margin: "8px 0 0", color: t.ink2 }}>
              Score parts: {c.lead.parts.map((p) => `${p.label} ${p.got}/${p.max}`).join(" · ")}
            </p>
          ) : null}
        </details>

        <details style={{ marginTop: 12 }} open={mode === "call" || m.kind === "reply"}>
          <summary style={{ cursor: "pointer" }}>
            Her whole chat{th ? ` (${msgs.length} ${msgs.length === 1 ? "message" : "messages"})` : ""}
            {th ? (open ? ` · window open, ${Math.floor(th.windowMinutesLeft / 60)} h ${th.windowMinutesLeft % 60} min left` : " · window shut") : " · no messages yet"}
            {th?.optedOut ? " · she replied STOP" : ""}
          </summary>
          {msgs.length ? (
            <ol style={{ listStyle: "none", padding: 0, margin: "8px 0" }}>
              {msgs.map((x, k) => (
                <li key={k} style={{ margin: "0 0 6px", whiteSpace: "pre-wrap" }}>
                  <strong>{x.direction === "in" ? "She" : "Us"}</strong> ({when(x.ts)}): {x.text || (x.mediaType ? `[${x.mediaType}]` : "")}
                </li>
              ))}
            </ol>
          ) : null}
          {open ? (
            <div>
              <label htmlFor={`reply-${slot}`} style={{ display: "block", margin: "8px 0 4px" }}>Reply to {c.name.split(" ")[0] || "her"}</label>
              <textarea
                id={`reply-${slot}`}
                rows={3}
                value={replies[slot] ?? ""}
                onChange={(e) => setReplies((r) => ({ ...r, [slot]: e.target.value }))}
                style={{ width: "100%", padding: 10, fontFamily: FONT.sans, fontSize: FS.base, borderRadius: RADIUS.cell, border: `1px solid ${t.hairline}` }}
              />
              <button type="button" style={{ ...btn("primary"), marginTop: 8 }} disabled={!!busy || !(replies[slot] ?? "").trim()} onClick={() => void reply(c, slot)}>
                Send reply
              </button>
              {results[`${slot}:reply`] ? (
                <p role="status" style={{ margin: "8px 0 0", color: results[`${slot}:reply`].ok ? t.won : t.clay }}>{results[`${slot}:reply`].text}</p>
              ) : null}
            </div>
          ) : th ? (
            <p style={{ margin: "8px 0 0" }}>Her window is shut, so a written reply cannot go from the business number.</p>
          ) : null}
        </details>
      </li>
    );
  };

  const page: React.CSSProperties = { maxWidth: 760, margin: "0 auto", padding: "32px 20px 80px", fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.6, color: t.ink1, background: t.paper, minHeight: "100vh" };

  if (!key) {
    return (
      <main style={page}>
        <h1 style={{ fontFamily: FONT.serif, fontSize: FS.x2, margin: "0 0 12px" }}>To-do for Duet</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const k = typed.trim();
            if (!k) return;
            try { localStorage.setItem(STORE, k); } catch { /* storage blocked: the key still works for this visit */ }
            setTyped("");
            setKey(k);
          }}
        >
          <label htmlFor="duet-key" style={{ display: "block", marginBottom: 8 }}>Duet key</label>
          <input id="duet-key" type="password" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ width: "100%", padding: 12, fontSize: FS.base, borderRadius: RADIUS.cell, border: `1px solid ${t.hairline}` }} />
          <button type="submit" style={{ ...btn("primary"), marginTop: 12 }}>Open the list</button>
        </form>
        {err ? <p role="alert" style={{ color: t.clay }}>{err}</p> : null}
      </main>
    );
  }

  return (
    <main style={page}>
      <h1 style={{ fontFamily: FONT.serif, fontSize: FS.x2, margin: "0 0 8px" }}>To-do for Duet</h1>
      <p style={{ margin: "0 0 8px" }}>
        Work from the top. Under each woman, press the one button shown, or write a reply when her window is open. Each send marks the item done.
        A step marked <strong>Swapnil&apos;s</strong> has no buttons: leave it for him.
      </p>
      <p style={{ margin: "0 0 20px", display: "flex", gap: 12, flexWrap: "wrap" }}>
        <button type="button" onClick={() => void load()} style={btn("quiet")} disabled={loading}>{loading ? "Loading…" : "Refresh the list"}</button>
        <button
          type="button"
          style={btn("quiet")}
          onClick={() => {
            try { localStorage.removeItem(STORE); } catch { /* storage blocked */ }
            setKey("");
            setAll(null);
          }}
        >
          Sign out
        </button>
      </p>
      {err ? <p role="alert" style={{ color: t.clay }}>{err}</p> : null}
      {all === null ? (loading ? <p>Loading the list…</p> : null) : (
        <>
          <h2 style={{ fontFamily: FONT.serif, fontSize: FS.xl, margin: "0 0 8px" }}>To do now</h2>
          {cards.length === 0 ? (
            <p>Nothing to do right now.</p>
          ) : (
            <>
              <p style={{ margin: "0 0 16px" }}><strong>{cards.length}</strong> {cards.length === 1 ? "item" : "items"} to do.</p>
              <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 16 }}>
                {cards.map((c, i) => woman(c, i, "todo"))}
              </ol>
            </>
          )}

          <h2 style={{ fontFamily: FONT.serif, fontSize: FS.xl, margin: "40px 0 8px" }}>Calls in the next 7 days</h2>
          <p style={{ margin: "0 0 16px" }}>
            Her quiz answers, her Lead score and her whole WhatsApp chat, to prepare each call. Read the complete chat before deciding what to send her.
          </p>
          {calls.length === 0 ? (
            <p>No calls in the next 7 days.</p>
          ) : (
            <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 16 }}>
              {calls.map((c, i) => woman(c, i, "call"))}
            </ol>
          )}
        </>
      )}
    </main>
  );
}
