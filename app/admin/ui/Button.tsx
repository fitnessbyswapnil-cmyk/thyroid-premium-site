"use client";

/**
 * Button — every press on the operations desk.
 *
 * Four variants and one rule: a card has ONE primary, the /decode red pill on
 * a soft shadow, and it is the thing to do next. Secondary is a white pill with
 * an outline, quiet is a wine text link, and danger is clay, rationed (like
 * clay everywhere) to destructive actions and to "missing". Raised buttons
 * lift on hover and press down on tap; a "Sent" tick draws itself.
 *
 * States, in the order they win: disabled > busy > status > rest.
 *  - busy: a spinner beside the label, aria-busy, and presses dropped. It
 *    stays focusable (aria-disabled rather than the disabled attribute), so a
 *    keyboard user keeps their place while a send is in flight.
 *  - status "sent": a tick and "Sent" in won, outlined in won. Presses are
 *    dropped, so a second tap can never send the same WhatsApp twice; clear
 *    `status` to re-arm the button.
 *  - status "failed": "Failed · Retry" in clay on its tint. It stays pressable,
 *    because pressing it again IS the retry.
 *  Each result is also said once, politely, by a live region beside it.
 *
 * `busy` only blocks a press once the parent has re-rendered with it, and a
 * quick double tap lands before that. Anything that sends a message should
 * still drop a second call while the first is in flight (RowTools' useOnce
 * does exactly this), or she gets the WhatsApp twice.
 *
 * Inline styles cannot reach :hover, :active or :focus-visible, so a small
 * stylesheet does, and it holds no colours of its own: every button hands it
 * its tokens (and its shadow) as custom properties. React hoists the <style> into <head> once,
 * however many buttons render. Hover exists only where a real pointer does
 * (on a phone it would stay stuck on after a tap). Under
 * prefers-reduced-motion the press nudge stops and the spinner becomes a
 * still, dotted ring.
 *
 * Label colour and underline are set inline even on <a>: globals.css resets
 * every link to `color: inherit; text-decoration: none`, unlayered, and that
 * reset beats any class.
 *
 * Contrast for every state, light and dark: the table in the PR that added
 * this file (all text 4.5:1 or more, outlines and fills 3:1 or more).
 */
import type { JSX } from "react";
import { FONT, FS, RADIUS, type Tokens } from "../tokens";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

type Props = {
  t: Tokens;
  /** Default "secondary". */
  variant?: ButtonVariant;
  /** Default "md": at least 46px tall, a thumb target. "sm" is at least 36px. */
  size?: "sm" | "md";
  /** In flight: spinner, aria-busy, presses dropped. */
  busy?: boolean;
  disabled?: boolean;
  /** The result of the last press, shown for as long as it is passed. */
  status?: "sent" | "failed";
  onClick?: () => void;
  /** Renders an <a> instead of a <button>. */
  href?: string;
  target?: string;
  title?: string;
  ariaLabel?: string;
  /** For a button that opens and shuts something: said as expanded or collapsed. */
  ariaExpanded?: boolean;
  fullWidth?: boolean;
  children: React.ReactNode;
};

const CSS =
  ".akb{background-color:var(--akb-bg);border-color:var(--akb-bd);box-shadow:var(--akb-sh);transition:background-color .18s ease,border-color .18s ease,box-shadow .25s cubic-bezier(.23,1,.32,1),transform .25s cubic-bezier(.23,1,.32,1)}" +
  ".akb:focus-visible{outline:2px solid var(--akb-ring);outline-offset:3px}" +
  "@media (hover:hover){.akb:not([aria-disabled=true]):hover{background-color:var(--akb-bg-hover);border-color:var(--akb-bd-hover);box-shadow:var(--akb-sh-hover);transform:translateY(var(--akb-lift));text-decoration-thickness:2px}}" +
  ".akb:not([aria-disabled=true]):active{background-color:var(--akb-bg-press);border-color:var(--akb-bd-press);box-shadow:var(--akb-sh);transform:translateY(1px) scale(.98);transition-duration:.08s}" +
  ".akb-spin{width:1em;height:1em;flex:none;box-sizing:border-box;border:2px solid;border-color:currentColor currentColor currentColor transparent;border-radius:50%;animation:akb-spin .7s linear infinite}" +
  "@keyframes akb-spin{to{transform:rotate(1turn)}}" +
  ".akb-tick path{stroke-dasharray:12;stroke-dashoffset:12;animation:akb-draw .45s .05s cubic-bezier(.23,1,.32,1) forwards}" +
  "@keyframes akb-draw{to{stroke-dashoffset:0}}" +
  "@media (prefers-reduced-motion:reduce){.akb{transition:none}.akb:hover,.akb:active{transform:none}.akb-spin{animation:none;border-style:dotted;border-color:currentColor}.akb-tick path{animation:none;stroke-dashoffset:0}}";

/** Present for screen readers, absent for everyone else. */
const SR_ONLY: React.CSSProperties = {
  position: "absolute", width: 1, height: 1, padding: 0, margin: -1,
  overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
};

const CLEAR = "transparent";

/** `a` at `pct`% over `b`. Every derived colour is a mix of two tokens, so it moves with the theme. */
const mix = (a: string, b: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;

type Paint = { fg: string; bg: string; bgHover: string; bgPress: string; bd: string; bdHover: string; bdPress: string; underline: boolean; raised?: boolean };

function paint(t: Tokens, variant: ButtonVariant, look: "rest" | "disabled" | "sent" | "failed"): Paint {
  if (look === "disabled") {
    // Exempt from contrast minimums, and still kept legible: ink3 is 3.2:1 or more on every surface here.
    const bg = variant === "primary" ? t.sunk : CLEAR;
    const bd = variant === "quiet" ? CLEAR : t.hairline;
    return { fg: t.ink3, bg, bgHover: bg, bgPress: bg, bd, bdHover: bd, bdPress: bd, underline: variant === "quiet" };
  }
  if (look === "sent") {
    // Won is the system's one coloured outcome; on a transparent ground it reads on card and paper alike.
    return { fg: t.won, bg: CLEAR, bgHover: CLEAR, bgPress: CLEAR, bd: t.won, bdHover: t.won, bdPress: t.won, underline: false };
  }
  if (look === "failed") {
    return { fg: t.clay, bg: t.clayTint, bgHover: mix(t.clayTint, t.clay, 92), bgPress: mix(t.clayTint, t.clay, 88), bd: t.clay, bdHover: t.clay, bdPress: t.clay, underline: false };
  }
  switch (variant) {
    case "primary":
      // The /decode red: the thing to do now. It sits raised on a soft shadow
      // and lifts further under the pointer.
      return { fg: t.onAction, bg: t.action, bgHover: t.actionHover, bgPress: t.actionPress, bd: t.action, bdHover: t.actionHover, bdPress: t.actionPress, underline: false, raised: true };
    case "quiet":
      return { fg: t.teal, bg: CLEAR, bgHover: CLEAR, bgPress: t.sunk, bd: CLEAR, bdHover: CLEAR, bdPress: CLEAR, underline: true };
    case "danger":
      return { fg: t.clay, bg: CLEAR, bgHover: t.clayTint, bgPress: mix(t.clayTint, t.clay, 92), bd: t.clay, bdHover: t.clay, bdPress: t.clay, underline: false };
    default:
      // ink3, not hairline: an outline that IS the button's edge has to clear 3:1.
      return { fg: t.ink1, bg: t.card, bgHover: t.sunk, bgPress: t.hairline, bd: t.ink3, bdHover: t.ink1, bdPress: t.ink1, underline: false, raised: true };
  }
}

function Tick() {
  return (
    <svg className="akb-tick" viewBox="0 0 12 12" width="1em" height="1em" aria-hidden="true" style={{ flex: "none" }}>
      <path d="M2.4 6.3l2.4 2.4 4.8-5.1" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Button({
  t,
  variant = "secondary",
  size = "md",
  busy = false,
  disabled = false,
  status,
  onClick,
  href,
  target,
  title,
  ariaLabel,
  ariaExpanded,
  fullWidth = false,
  children,
}: Props): JSX.Element {
  const look = disabled ? "disabled" : busy ? "rest" : status ?? "rest";
  const p = paint(t, variant, look);
  const showSent = !disabled && !busy && status === "sent";
  const showFailed = !disabled && !busy && status === "failed";
  // Presses are dropped while busy and after a send, not just while disabled.
  const blocked = disabled || busy || showSent;
  const md = size === "md";

  // What this button is called, for the live region and for the label once the
  // visible words have been replaced by the result.
  const name = ariaLabel ?? (typeof children === "string" || typeof children === "number" ? String(children) : "");
  const said = showSent ? (name ? `${name}: sent` : "Sent") : showFailed ? (name ? `${name}: failed. Press again to retry.` : "Failed. Press again to retry.") : "";
  const label = ariaLabel && (showSent || showFailed) ? `${ariaLabel}, ${showSent ? "sent" : "failed, press to retry"}` : ariaLabel;

  const style = {
    "--akb-bg": p.bg,
    "--akb-bg-hover": p.bgHover,
    "--akb-bg-press": p.bgPress,
    "--akb-bd": p.bd,
    "--akb-bd-hover": p.bdHover,
    "--akb-bd-press": p.bdPress,
    "--akb-ring": t.teal,
    "--akb-sh": p.raised ? `0 1px 2px ${t.shadowSoft}, 0 6px 16px -8px ${t.shadow}` : "none",
    "--akb-sh-hover": p.raised ? `0 2px 4px ${t.shadowSoft}, 0 14px 28px -12px ${t.shadow}` : "none",
    "--akb-lift": p.raised ? "-2px" : "0px",
    boxSizing: "border-box",
    display: fullWidth ? "flex" : "inline-flex",
    width: fullWidth ? "100%" : undefined,
    alignItems: "center",
    justifyContent: "center",
    gap: md ? 8 : 6,
    minHeight: md ? 46 : 36,
    margin: 0,
    padding: variant === "quiet" ? (md ? "0 10px" : "0 6px") : md ? "0 22px" : "0 14px",
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: RADIUS.chip,
    color: p.fg,
    fontFamily: FONT.sans,
    fontSize: md ? FS.base : FS.sm,
    fontWeight: 600,
    lineHeight: 1.2,
    letterSpacing: "normal",
    textAlign: "center",
    whiteSpace: fullWidth ? "normal" : "nowrap",
    textDecorationLine: p.underline ? "underline" : "none",
    textUnderlineOffset: 3,
    verticalAlign: "middle",
    cursor: disabled ? "not-allowed" : busy ? "progress" : showSent ? "default" : "pointer",
    userSelect: "none",
    touchAction: "manipulation",
    WebkitTapHighlightColor: CLEAR,
  } as React.CSSProperties;

  const content = showSent ? (
    <>
      <Tick />
      <span>Sent</span>
    </>
  ) : showFailed ? (
    <>
      <span>Failed</span>
      <span style={SR_ONLY}>,</span>
      <span aria-hidden="true">·</span>
      <span>Retry</span>
    </>
  ) : (
    <>
      {busy ? <span className="akb-spin" aria-hidden="true" /> : null}
      {children}
    </>
  );

  const press = (e: React.MouseEvent) => {
    if (blocked) {
      e.preventDefault();
      return;
    }
    onClick?.();
  };

  // Rendered empty from the first paint: a live region that appears together
  // with its message is not reliably announced.
  const live = (
    <span aria-live="polite" style={SR_ONLY}>
      {said}
    </span>
  );
  const sheet = (
    <style href="admin-kit-button" precedence="admin-kit">
      {CSS}
    </style>
  );

  if (href) {
    return (
      <>
        {sheet}
        <a
          className="akb"
          // A disabled link has no href, so it cannot be followed or focused.
          href={disabled ? undefined : href}
          role={disabled ? "link" : undefined}
          target={target}
          rel={target === "_blank" ? "noopener noreferrer" : undefined}
          aria-disabled={blocked || undefined}
          aria-busy={busy || undefined}
          aria-label={label}
          title={title}
          onClick={press}
          style={style}
        >
          {content}
        </a>
        {live}
      </>
    );
  }

  return (
    <>
      {sheet}
      <button
        type="button"
        className="akb"
        disabled={disabled}
        aria-disabled={blocked || undefined}
        aria-busy={busy || undefined}
        aria-expanded={ariaExpanded}
        aria-label={label}
        title={title}
        onClick={press}
        style={style}
      >
        {content}
      </button>
      {live}
    </>
  );
}
