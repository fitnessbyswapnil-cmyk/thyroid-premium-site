"use client";

/**
 * "Send ThyroWell invite": its own button on the card of a woman whose
 * programme sale is recorded. It is never part of "Did she pay?", and marking
 * a sale never queues an invite.
 *
 * One tap reads her row; then a small form with her email; then the invite
 * waits 15 minutes, with Cancel beside it, before anything leaves this desk.
 * The rules are the server's (lib/thyrowell-invite, /api/admin/thyrowell-invite);
 * the words are lib/thyrowell-invite-words.
 *
 * NOTHING SHOWS UNTIL IT IS SWITCHED ON. The switch (THYROWELL_INVITE) is read
 * once per page load, and only when a card that could carry the button is on
 * screen. Off: nothing renders. "on": the button, on her card. "owner": only
 * the small test box under Settings, because his own test rows are left off
 * the desk and so have no card. Switched on but not set up: the button shows,
 * and a tap says so and does nothing else.
 *
 * Her number goes in the request body, never in an address.
 */
import { useEffect, useId, useRef, useState } from "react";
import { FONT, FS, RADIUS, type Tokens } from "./tokens";
import { Button } from "./ui/Button";
import { useOnce } from "./RowTools";
import { PLACEHOLDER_EMAIL } from "@/lib/owner-filter";
import {
  INVITE_WORDS,
  inviteErrorText,
  inviteLine,
  isLiveInvite,
  looksLikeEmail,
  type InviteMode,
  type InviteView,
} from "@/lib/thyrowell-invite-words";

const API = "/api/admin/thyrowell-invite";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Flag = { mode: InviteMode; ready: boolean };

/** One read per page load and key, shared by every card. */
let flagOnce: { key: string; promise: Promise<Flag | null> } | null = null;

function readFlag(adminKey: string): Promise<Flag | null> {
  if (flagOnce?.key === adminKey) return flagOnce.promise;
  const promise = fetch(API, { headers: { "x-admin-key": adminKey }, cache: "no-store" })
    .then(async (r): Promise<Flag | null> => {
      // 404 is the switch being off: the normal state until he turns it on.
      if (!r.ok) return null;
      const j = (await r.json().catch(() => ({}))) as { mode?: string; ready?: boolean };
      return j.mode === "owner" || j.mode === "on" ? { mode: j.mode, ready: j.ready === true } : null;
    })
    .catch(() => {
      // Could not ask: nothing shows, and the next card to mount asks again.
      flagOnce = null;
      return null;
    });
  flagOnce = { key: adminKey, promise };
  return promise;
}

function useInviteFlag(adminKey: string): Flag | null {
  const [flag, setFlag] = useState<Flag | null>(null);
  useEffect(() => {
    if (!adminKey) return;
    let live = true;
    void readFlag(adminKey).then((f) => {
      if (live) setFlag(f);
    });
    return () => {
      live = false;
    };
  }, [adminKey]);
  return flag;
}

function Line({ t, children, tone = "dim" }: { t: Tokens; children: React.ReactNode; tone?: "dim" | "bad" }) {
  return <div style={{ marginTop: 8, fontFamily: FONT.sans, fontSize: FS.base, lineHeight: 1.5, color: tone === "bad" ? t.clay : t.ink2 }}>{children}</div>;
}

type Found = { row: number; leadId: string; last4: string };
type Answer = { error?: string; row?: number; leadId?: string; last4?: string; email?: string; invite?: InviteView | null };

function InviteControl({ t, adminKey, phone, fallbackEmail, nowMs, ready }: {
  t: Tokens; adminKey: string; phone: string; fallbackEmail: string; nowMs: number; ready: boolean;
}) {
  const once = useOnce();
  const emailId = useId();
  const [found, setFound] = useState<Found | null>(null);
  const [invite, setInvite] = useState<InviteView | null>(null);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<"" | "find" | "queue" | "cancel">("");
  const [note, setNote] = useState("");
  const checkedAt = useRef(0);

  const call = async (method: "POST" | "DELETE", body: unknown): Promise<{ ok: boolean; status: number; j: Answer }> => {
    const r = await fetch(API, {
      method,
      headers: { "content-type": "application/json", "x-admin-key": adminKey },
      body: JSON.stringify(body),
    });
    return { ok: r.ok, status: r.status, j: (await r.json().catch(() => ({}))) as Answer };
  };

  const run = (what: "find" | "queue" | "cancel", work: () => Promise<void>) =>
    once("invite", async () => {
      setNote("");
      setBusy(what);
      try {
        await work();
      } catch (e) {
        setNote(message(e));
      } finally {
        setBusy("");
      }
    });

  /** The button: read her row, then show her invite if she has one, else the form. */
  const press = () => {
    // Switched on, not set up: say so, and ask the server nothing.
    if (!ready) {
      setNote(INVITE_WORDS.notSetUp);
      return;
    }
    void run("find", async () => {
      const { ok, status, j } = await call("POST", { find: { phone } });
      if (!ok || !j.row || !j.leadId || !j.last4) {
        setNote(inviteErrorText(j.error, status));
        return;
      }
      setFound({ row: j.row, leadId: j.leadId, last4: j.last4 });
      setInvite(j.invite ?? null);
      if (isLiveInvite(j.invite)) return;
      // Prefilled from her row; her card's address when the row holds none.
      const other = fallbackEmail.trim().toLowerCase();
      setEmail(j.email || (other !== PLACEHOLDER_EMAIL && looksLikeEmail(other) ? other : ""));
      setOpen(true);
    });
  };

  const queue = () => {
    if (!found) return;
    if (!looksLikeEmail(email)) {
      setNote(INVITE_WORDS.noEmail);
      return;
    }
    void run("queue", async () => {
      const { ok, status, j } = await call("POST", { ...found, email: email.trim() });
      if (!ok || !j.invite) {
        setNote(inviteErrorText(j.error, status));
        return;
      }
      setInvite(j.invite);
      setOpen(false);
    });
  };

  const cancel = () => {
    if (!invite) return;
    void run("cancel", async () => {
      const { ok, status, j } = await call("DELETE", { id: invite.id });
      if (!ok || !j.invite) {
        setNote(inviteErrorText(j.error, status));
        return;
      }
      setInvite(j.invite);
    });
  };

  // A pending invite whose time has passed: ask what became of it, at most
  // once every five minutes, so the line does not keep promising a time gone by.
  useEffect(() => {
    if (invite?.status !== "pending" || nowMs < invite.sendAfter + 60_000 || nowMs - checkedAt.current < 5 * 60_000) return;
    checkedAt.current = nowMs;
    let live = true;
    void fetch(`${API}?leadId=${encodeURIComponent(invite.leadId)}`, { headers: { "x-admin-key": adminKey }, cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Answer>) : null))
      .then((j) => {
        if (live && j?.invite && j.invite.id === invite.id) setInvite(j.invite);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [invite, nowMs, adminKey]);

  const live = isLiveInvite(invite);
  return (
    <div style={{ marginTop: 12, fontFamily: FONT.sans }}>
      {!open && !live ? (
        <Button t={t} variant="secondary" size="sm" busy={busy === "find"} onClick={press}>
          {INVITE_WORDS.button}
        </Button>
      ) : null}

      {invite && !open ? (
        <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: "4px 10px" }}>
          <Line t={t}>{inviteLine(invite)}</Line>
          {invite.status === "pending" ? (
            <Button t={t} variant="quiet" size="sm" busy={busy === "cancel"} onClick={cancel}>
              {INVITE_WORDS.cancel}
            </Button>
          ) : null}
        </div>
      ) : null}

      {open ? (
        <div style={{ maxWidth: 480, background: t.sunk, borderRadius: RADIUS.cell, padding: 16 }}>
          <label htmlFor={emailId} style={{ display: "block", fontSize: FS.sm, fontWeight: 500, lineHeight: 1.5, color: t.ink2, marginBottom: 6 }}>
            {INVITE_WORDS.emailLabel}
          </label>
          <input
            id={emailId}
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{ width: "100%", boxSizing: "border-box", minHeight: 44, background: t.card, color: t.ink1, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.cell, padding: "10px 12px", fontSize: FS.md, lineHeight: 1.3, fontFamily: FONT.sans }}
          />
          <Line t={t}>{INVITE_WORDS.formLine}</Line>
          <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
            <Button t={t} variant="primary" size="sm" busy={busy === "queue"} onClick={queue}>
              {INVITE_WORDS.queue}
            </Button>
            <Button t={t} variant="quiet" size="sm" disabled={busy === "queue"} onClick={() => { setOpen(false); setNote(""); }}>
              {INVITE_WORDS.close}
            </Button>
          </div>
        </div>
      ) : null}

      {note ? <Line t={t} tone="bad">{note}</Line> : null}
    </div>
  );
}

/** On her card. Renders nothing unless the switch is "on". */
export function ThyroWellInvite({ t, adminKey, phone, email, nowMs }: { t: Tokens; adminKey: string; phone: string; email: string; nowMs: number }) {
  const flag = useInviteFlag(adminKey);
  if (flag?.mode !== "on" || phone.length !== 10) return null;
  return <InviteControl t={t} adminKey={adminKey} phone={phone} fallbackEmail={email} nowMs={nowMs} ready={flag.ready} />;
}

/**
 * Under Settings. Renders nothing unless the switch is "owner": his own test
 * rows have no card, so this is where he tries the whole path on one. The
 * server accepts only a row that is his own.
 */
export function ThyroWellInviteTest({ t, adminKey, nowMs, box }: { t: Tokens; adminKey: string; nowMs: number; box: React.CSSProperties }) {
  const flag = useInviteFlag(adminKey);
  const phoneId = useId();
  const [typed, setTyped] = useState("");
  if (flag?.mode !== "owner") return null;
  const phone = typed.replace(/\D/g, "").slice(-10);
  return (
    <div style={box}>
      <div style={{ fontFamily: FONT.sans, fontSize: FS.md, fontWeight: 600, lineHeight: 1.2, color: t.ink1 }}>{INVITE_WORDS.testTitle}</div>
      <Line t={t}>{INVITE_WORDS.testLine}</Line>
      <label htmlFor={phoneId} style={{ display: "block", fontFamily: FONT.sans, fontSize: FS.sm, fontWeight: 500, lineHeight: 1.5, color: t.ink2, margin: "12px 0 6px" }}>
        {INVITE_WORDS.testPhoneLabel}
      </label>
      <input
        id={phoneId}
        type="tel"
        inputMode="numeric"
        autoComplete="off"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        style={{ width: "100%", boxSizing: "border-box", minHeight: 44, background: t.sunk, color: t.ink1, border: `1px solid ${t.hairline}`, borderRadius: RADIUS.cell, padding: "10px 12px", fontSize: FS.md, lineHeight: 1.3, fontFamily: FONT.sans }}
      />
      {/* Keyed by the number: a different number starts from a clean control. */}
      {phone.length === 10 ? <InviteControl key={phone} t={t} adminKey={adminKey} phone={phone} fallbackEmail="" nowMs={nowMs} ready={flag.ready} /> : null}
    </div>
  );
}
