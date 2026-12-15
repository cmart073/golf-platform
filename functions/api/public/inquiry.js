// POST /api/public/inquiry — "Request a demo / book an event" form on the
// marketing site. Stores the request in D1 (migration 0012) so it shows up
// in the admin under Demo requests. Light abuse protection: a hidden
// honeypot field, length limits, and at most 5 requests per IP per hour.

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

const LIMITS = { name: 120, email: 200, phone: 40, organization: 160, event_date: 40, message: 2000 };

function clean(v, max) {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

async function hashIp(ip) {
  const data = new TextEncoder().encode(`fl-inquiry:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Invalid request' }, 400);

  // Honeypot: real people never see or fill this field.
  if (body.website) return json({ ok: true });

  const name = clean(body.name, LIMITS.name);
  const email = clean(body.email, LIMITS.email);
  if (!name) return json({ error: 'Please add your name.' }, 400);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: 'Please add a valid email address.' }, 400);
  }
  const players = Number.parseInt(body.expected_players, 10);

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await hashIp(ip);
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  try {
    const recent = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM inquiries WHERE source_ip_hash = ? AND created_at > ?',
    ).bind(ipHash, since).first();
    if (recent && recent.n >= 5) {
      return json({ error: 'Thanks, we already have your request. We will be in touch soon.' }, 429);
    }

    await env.DB.prepare(
      `INSERT INTO inquiries (id, name, email, phone, organization, event_date, expected_players, message, status, source_ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
    ).bind(
      'inq_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20),
      name,
      email,
      clean(body.phone, LIMITS.phone),
      clean(body.organization, LIMITS.organization),
      clean(body.event_date, LIMITS.event_date),
      Number.isFinite(players) && players > 0 && players < 10000 ? players : null,
      clean(body.message, LIMITS.message),
      ipHash,
      new Date().toISOString(),
    ).run();
  } catch (e) {
    console.error('inquiry insert failed', e);
    return json({ error: 'Something went wrong. Please try again in a minute.' }, 500);
  }

  return json({ ok: true }, 201);
}
