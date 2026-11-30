/**
 * app/api/events/route.ts
 *
 * The server leg of the browser PageView, and nothing else.
 *
 * POST /api/events
 * Body: { event_name: "PageView", event_id: "pv_<ms>_<rand>", source_url }
 *
 * The browser pixel and this route send the same event_id, so Meta keeps one.
 * What is accepted, and why it is this narrow, is in lib/pageview-relay.ts.
 * Any user_data or custom_data in the body is ignored: match keys come only
 * from this request's own cookies (_fbc, _fbp, _visitor_id), IP and user agent.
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

export async function POST(req: NextRequest) {
  try {
    let body: { event_name?: unknown; event_id?: unknown; source_url?: unknown }
    try {
      body = (await req.json()) as typeof body
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }

    const verdict = checkPageViewRelay({
      eventName: body?.event_name,
      eventId: body?.event_id,
      sourceUrl: body?.source_url,
      host: req.headers.get('host'),
      origin: req.headers.get('origin'),
      secFetchSite: req.headers.get('sec-fetch-site'),
    })
    if (!verdict.ok) {
      if (verdict.status !== 400) console.warn(`[api/events] ${verdict.status} — ${verdict.reason}`)
      return NextResponse.json({ error: verdict.error }, { status: verdict.status })
    }

    const userData = buildUserData({
      externalId: getCookieFromReq(req, '_visitor_id'),
      clientIp: getClientIp(req),
      userAgent: getUserAgent(req),
      fbc: getCookieFromReq(req, '_fbc'),
      fbp: getCookieFromReq(req, '_fbp'),
      country: 'in',
    })

    // No Test Events code, ever. A test code is for the owner's own test only
    // (lib/owner-filter metaRoutingFor: a real visitor is never sent under
    // META_TEST_EVENT_CODE, even when it is set). This route ignores user_data,
    // so a PageView carries no identity that could be his, and it is always
    // sent as a real event. It used to pass META_TEST_EVENT_CODE on every
    // request, so setting it for one test would have moved every real PageView
    // into Test Events for as long as it stayed set.
    const result = await sendCAPIEvent('PageView', {
      eventId: verdict.eventId,
      sourceUrl: verdict.sourceUrl,
      userData,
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
