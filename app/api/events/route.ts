/**
 * app/api/events/route.ts
 *
 * The server leg of the browser PageView and of QuizStart, and nothing else.
 *
 * POST /api/events
 * Body: { event_name: "PageView", event_id: "pv_<ms>_<rand>", source_url, owner_device? }
 *    or { event_name: "QuizStart", event_id: "qs_<ms>_<rand>", source_url, owner_device? }
 *
 * PageView: called by the site itself (lib/pageview-beacon.ts): once per full page load
 * with the browser pixel's own id, so Meta keeps one of the two, and once per
 * client-side route change with a fresh id (no browser leg exists for those).
 * QuizStart: called once when the quiz starts, with the id the browser event
 * carries. It is sent only while the switch quiz_start_server is on
 * (lib/automation-flags; off by default, and off when it cannot be read).
 * What is accepted, and why it is this narrow, is in lib/pageview-relay.ts.
 * Any user_data or custom_data in the body is ignored: match keys come only
 * from this request's own cookies (_fbc, _fbp, _visitor_id), IP and user agent.
 *
 * Not ledgered (sendCAPIEvent ledger: false): a D1 row and three writes per
 * page view would buy nothing for an event Meta deduplicates by event_id and
 * that is not worth retrying. QuizStart is the same. One CAPI request per call, awaited inside it.
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  sendCAPIEvent,
  buildUserData,
  getClientIp,
  getUserAgent,
  getCookieFromReq,
} from '@/lib/server-tracking'
import { checkPageViewRelay } from '@/lib/pageview-relay'
import { routeMetaDevice } from '@/lib/meta-test-code'
import { readFlags } from '@/lib/automation-flags'

export async function POST(req: NextRequest) {
  try {
    let body: { event_name?: unknown; event_id?: unknown; source_url?: unknown; owner_device?: unknown }
    try {
      body = (await req.json()) as typeof body
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }

    const verdict = checkPageViewRelay({
      eventName: body?.event_name,
      eventId: body?.event_id,
      sourceUrl: body?.source_url,
      ownerDevice: body?.owner_device,
      host: req.headers.get('host'),
      origin: req.headers.get('origin'),
      secFetchSite: req.headers.get('sec-fetch-site'),
    })
    if (!verdict.ok) {
      if (verdict.status !== 400) console.warn(`[api/events] ${verdict.status} — ${verdict.reason}`)
      return NextResponse.json({ error: verdict.error }, { status: verdict.status })
    }

    // Read for a QuizStart only: a PageView asks the database nothing here.
    if (verdict.eventName === 'QuizStart' && !(await readFlags()).quiz_start_server) {
      return NextResponse.json({ success: true, skipped: 'switch_off' })
    }

    // The owner, routed the way every server sender routes him
    // (lib/meta-test-code). Neither event carries an identity, so his one signal
    // is owner_device: the browser says it is one of his. With it, the event
    // carries the test code saved on the desk, or is not sent when none is
    // active. Without it, it is a real visitor's: no test code, and no read.
    const routing = await routeMetaDevice(verdict.ownerDevice)
    if (!routing.send) {
      return NextResponse.json({ success: true, skipped: routing.reason })
    }

    const userData = buildUserData({
      externalId: getCookieFromReq(req, '_visitor_id'),
      clientIp: getClientIp(req),
      userAgent: getUserAgent(req),
      fbc: getCookieFromReq(req, '_fbc'),
      fbp: getCookieFromReq(req, '_fbp'),
      country: 'in',
    })

    const result = await sendCAPIEvent(verdict.eventName, {
      eventId: verdict.eventId,
      sourceUrl: verdict.sourceUrl,
      userData,
      ...(routing.testCode ? { testCode: routing.testCode } : {}),
      ledger: false,
    })

    return NextResponse.json(result)
  } catch (err) {
    console.error('/api/events error:', err instanceof Error ? err.message : String(err))
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

// Simple GET health check
export async function GET() {
  return NextResponse.json({ ok: true })
}
