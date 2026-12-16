// GET /api/admin/settings/course-data  → { configured, from, last4 }
// PUT /api/admin/settings/course-data  { api_key } → saves the GolfCourseAPI
//     key (empty string removes it). The key is never sent back.
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

async function state(env) {
  if (env.GOLF_COURSE_API_KEY) return { configured: true, from: 'env', last4: String(env.GOLF_COURSE_API_KEY).slice(-4) };
  try {
    const row = await env.DB.prepare("SELECT value, updated_at FROM app_settings WHERE key = 'golfcourseapi_key'").first();
    if (row?.value) return { configured: true, from: 'admin', last4: row.value.slice(-4), updated_at: row.updated_at };
  } catch { /* table missing → not configured */ }
  return { configured: false };
}

export async function onRequestGet(context) {
  return json(await state(context.env));
}

export async function onRequestPut(context) {
  const body = await context.request.json().catch(() => ({}));
  const key = String(body.api_key ?? '').trim();
  if (key && !/^[A-Za-z0-9_\-]{12,128}$/.test(key)) return json({ error: 'That does not look like an API key.' }, 400);
  const db = context.env.DB;
  if (!key) await db.prepare("DELETE FROM app_settings WHERE key = 'golfcourseapi_key'").run();
  else {
    await db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('golfcourseapi_key', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).bind(key).run();
    // Forget cached "not found" answers made without a key.
    await db.prepare("DELETE FROM course_data_cache WHERE key LIKE 'gca:%' AND body = '[]'").run();
  }
  return json(await state(context.env));
}
