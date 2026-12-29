/**
 * middleware.ts
 * Edge middleware — runs on every request BEFORE page render.
 * Responsibilities:
 *  1. Capture fbclid → write _fbc cookie (Meta standard format)
 *  1b. Seed _fbp server-side so Safari's ITP cannot truncate it to 7 days
 *  2. Capture UTM params → persist as cookies (30-day)
 *  3. Generate/refresh session_id (30-min rolling)
 *  4. Generate/persist visitor_id (180-day first-party identity)
 * On /premium-plans and every page under it, none of these: no cookie is set.
 *
 * WHY MIDDLEWARE NOT useEffect:
 *  - Middleware runs on the Edge before hydration, so cookies are set
 *    before ANY JS executes. This means fbclid is captured even if
 *    the user has JS disabled or leaves immediately.
 *  - server-side rendering can read these cookies for CAPI enrichment.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isPlansPath, isTrackingHost } from '@/lib/tracking-host'
import { fbcCookieStep } from '@/lib/fbc'

const COOKIE_OPTS_SESSION = {
  path: '/',
  sameSite: 'lax' as const,
  maxAge: 30 * 60,          // 30-min rolling session
}
const COOKIE_OPTS_MEDIUM = {
  path: '/',
  sameSite: 'lax' as const,
  maxAge: 30 * 24 * 60 * 60, // 30 days
}
const COOKIE_OPTS_LONG = {
  path: '/',
  sameSite: 'lax' as const,
  maxAge: 180 * 24 * 60 * 60, // 180 days
}

function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10)
  return `${prefix}_${Date.now()}_${rand}`
}

export function middleware(req: NextRequest) {
  const res = NextResponse.next()

  // Every cookie below is a tracking identifier, and this file used to mint
  // them on any hostname the app was served from. A Vercel preview therefore
  // handed out a real first-party _fbp and _visitor_id, which then travelled to
  // Meta as match keys against the live dataset — part of why three
  // *.vercel.app domains appeared in Events Manager on 19-Sep-2026.
  //
  // Off the production host we set nothing at all. There is no partial mode
  // here: an identity minted on a preview is not useful to anything, and the
  // absence of these cookies is exactly what keeps the tracking code inert.
  if (!isTrackingHost(req.headers.get('host') ?? req.nextUrl.hostname)) {
    return res
  }
  if (isPlansPath(req.nextUrl.pathname)) return res

  const { searchParams } = req.nextUrl

  // ── 1. fbclid → _fbc (Meta standard: fb.{version}.{ts}.{fbclid})
  //
  // One click id, one cookie, stamped the first time it is seen (lib/fbc.ts,
  // TRK-07). A request that carries the click id the cookie already holds
  // leaves the cookie alone: a reload or a second tap on the same ad must not
  // restamp it, because every server event reads this value back. A new click
  // id gets a new cookie. One that cannot be made into a real value writes
  // nothing, and removes a cookie left by an earlier click.
  const fbclid = searchParams.get('fbclid')
  if (fbclid) {
    const step = fbcCookieStep({ existing: req.cookies.get('_fbc')?.value, fbclid, nowMs: Date.now() })
    if (step.action === 'set') res.cookies.set('_fbc', step.value, COOKIE_OPTS_LONG)
    else if (step.action === 'clear') res.cookies.delete('_fbc')
    // Also store raw fbclid for URL appending on CTA redirects
    res.cookies.set('_fbclid_raw', fbclid, COOKIE_OPTS_LONG)
  }

  // ── 2. UTM params
  const utms = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id']
  utms.forEach(k => {
    const v = searchParams.get(k)
    if (v) res.cookies.set(k, v, COOKIE_OPTS_MEDIUM)
  })

  // ── 3. gclid (Google — store for GA4 enrichment)
  const gclid = searchParams.get('gclid')
  if (gclid) res.cookies.set('_gclid', gclid, COOKIE_OPTS_LONG)

  // ── 4. session_id — rolling 30-min
  const existingSession = req.cookies.get('_session_id')?.value
  const sessionId = existingSession || genId('s')
  res.cookies.set('_session_id', sessionId, COOKIE_OPTS_SESSION)

  // ── 4b. _fbp — first-party browser id, seeded server-side
  //
  // The Meta pixel writes _fbp itself, but it writes it with JavaScript, and a
  // JS-written cookie is exactly what Safari's ITP truncates to seven days.
  // A woman who clicks an ad, thinks about it, and books nine days later
  // arrives with no _fbp, so her Schedule loses a match key.
  //
  // Setting it here instead makes it a genuine first-party cookie from our own
  // origin, which ITP does not cap the same way. The pixel reads an existing
  // _fbp rather than minting a new one, so this seeds it rather than fighting
  // it — the value must therefore be Meta's exact format or fbevents discards
  // it: fb.{subdomainIndex}.{creationTimeMs}.{random}.
  //
  // Only ever written when absent. Overwriting a live _fbp would orphan every
  // event already attributed to the old value.
  if (!req.cookies.get('_fbp')?.value) {
    const rand = Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000
    res.cookies.set('_fbp', `fb.1.${Date.now()}.${rand}`, COOKIE_OPTS_LONG)
  }

  // ── 5. visitor_id — 180-day first-party identity anchor
  const existingVisitor = req.cookies.get('_visitor_id')?.value
  if (!existingVisitor) {
    res.cookies.set('_visitor_id', genId('v'), COOKIE_OPTS_LONG)
  }

  // ── 6. landing_url — capture once per session for attribution
  if (!existingSession) {
    const landingUrl = req.nextUrl.pathname + req.nextUrl.search
    res.cookies.set('_landing_url', encodeURIComponent(landingUrl), COOKIE_OPTS_MEDIUM)
  }

  return res
}

export const config = {
  matcher: [
    // Run on all routes except Next.js internals and static assets
    '/((?!_next/static|_next/image|favicon.ico|api/).*)',
  ],
}
