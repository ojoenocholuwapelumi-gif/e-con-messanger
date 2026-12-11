'use strict';
/**
 * POST /api/send-push — server-only Web Push sender for E-CON.
 *
 * This is the missing half of notifications: push.js only *subscribes*
 * browsers (rows in push_subscriptions); this endpoint delivers to them.
 *
 * Auth (server-to-server only, never call from the browser):
 *   Authorization: Bearer <PUSH_SECRET>            (preferred), or
 *   Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>
 *
 * Body (JSON):
 *   { "user_id": "<uuid>" }
 *   { "user_ids": ["<uuid>", ...],                  // max 50
 *     "title": "E-CON",                             // max 100 chars
 *     "body": "You have a new message.",            // max 220 chars
 *     "url": "/link",                               // same-origin path only
 *     "tag": "optional-collapse-tag" }
 *
 * Env (Vercel → Settings → Environment Variables; server-only):
 *   SUPABASE_URL (or VITE_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY,
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:…),
 *   PUSH_SECRET (recommended)
 */

const crypto = require('crypto');

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isAuthorized(req) {
  const header = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!presented) return false;
  if (process.env.PUSH_SECRET) return timingSafeEqualStr(presented, process.env.PUSH_SECRET);
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return timingSafeEqualStr(presented, process.env.SUPABASE_SERVICE_ROLE_KEY);
  }
  return false;
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try { return JSON.parse(req.body); } catch (_) { return null; }
  }
  return {};
}

module.exports = async function handler(req, res) {
  const send = (code, obj) => {
    if (typeof res.status === 'function') return res.status(code).json(obj);
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(obj));
  };

  if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const vapidPublic = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:admin@e-con.example';

  if (!process.env.PUSH_SECRET && !serviceKey) {
    return send(503, { error: 'Server push credentials are not configured (set PUSH_SECRET or SUPABASE_SERVICE_ROLE_KEY)' });
  }
  if (!isAuthorized(req)) return send(401, { error: 'Unauthorized' });
  if (!supabaseUrl || !serviceKey || !vapidPublic || !vapidPrivate) {
    return send(503, { error: 'Push service not configured (missing Supabase/VAPID env)' });
  }

  const body = readBody(req);
  if (body === null) return send(400, { error: 'Invalid JSON body' });

  let userIds = [];
  if (Array.isArray(body.user_ids)) userIds = body.user_ids;
  else if (body.user_id) userIds = [body.user_id];
  userIds = [...new Set(userIds.filter((id) => typeof id === 'string' && UUID_RE.test(id)))];
  if (!userIds.length) return send(400, { error: 'user_id or user_ids (uuid) is required' });
  if (userIds.length > 50) return send(400, { error: 'At most 50 recipients per request' });

  const title = String(body.title || 'E-CON').slice(0, 100);
  const text = String(body.body || 'You have a new notification.').slice(0, 220);
  const url = typeof body.url === 'string' && body.url.startsWith('/') && !body.url.startsWith('//')
    ? body.url.slice(0, 300)
    : '/';
  const tag = body.tag ? String(body.tag).slice(0, 100) : 'econ-notification';

  let supabase;
  let webpush;
  try {
    supabase = require('@supabase/supabase-js').createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    webpush = require('web-push');
    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);
  } catch (e) {
    console.error('send-push: dependency/config error', e.message);
    return send(503, { error: 'Push service unavailable' });
  }

  const { data: subs, error } = await supabase
    .from('push_subscriptions')
    .select('endpoint, subscription')
    .in('user_id', userIds);
  if (error) {
    console.error('send-push: subscription lookup failed', error.message);
    return send(502, { error: 'Could not load subscriptions' });
  }
  if (!subs || !subs.length) return send(200, { sent: 0, failed: 0, removed: 0, recipients: 0 });

  const deadEndpoints = [];
  let sent = 0;
  let failed = 0;
  await Promise.all(subs.map(async (row) => {
    try {
      await webpush.sendNotification(
        row.subscription,
        JSON.stringify({ title, body: text, url, tag }),
        { TTL: 86400, urgency: 'normal' },
      );
      sent += 1;
    } catch (e) {
      failed += 1;
      if (e && (e.statusCode === 404 || e.statusCode === 410)) deadEndpoints.push(row.endpoint);
      else console.warn('send-push: delivery failed', e && e.statusCode, e && e.message);
    }
  }));

  if (deadEndpoints.length) {
    await supabase.from('push_subscriptions').delete().in('endpoint', deadEndpoints);
  }

  return send(200, { sent, failed, removed: deadEndpoints.length, recipients: subs.length });
};
