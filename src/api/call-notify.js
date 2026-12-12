'use strict';
/** POST /api/call-notify - send Web Push alerts for authenticated call invites. */

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CALL_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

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

  const header = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const accessToken = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!accessToken) return send(401, { error: 'Unauthorized' });

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const vapidPublic = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
  if (!supabaseUrl || !serviceKey || !vapidPublic || !vapidPrivate) {
    return send(503, { error: 'Call notifications are not configured' });
  }

  const body = readBody(req);
  if (body === null) return send(400, { error: 'Invalid JSON body' });

  const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : '';
  const callId = typeof body.call_id === 'string' ? body.call_id : '';
  const kind = body.kind === 'video' ? 'video' : body.kind === 'voice' ? 'voice' : '';
  if (!UUID_RE.test(conversationId) || !CALL_ID_RE.test(callId) || !kind) {
    return send(400, { error: 'Valid conversation_id, call_id, and kind are required' });
  }

  const rawUserIds = Array.isArray(body.user_ids) ? body.user_ids : [];
  if (!rawUserIds.length || rawUserIds.length > 50
    || rawUserIds.some((id) => typeof id !== 'string' || !UUID_RE.test(id))) {
    return send(400, { error: 'user_ids must contain 1 to 50 valid user IDs' });
  }

  let supabase;
  let webpush;
  try {
    supabase = require('@supabase/supabase-js').createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    webpush = require('web-push');
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:admin@e-con.example',
      vapidPublic,
      vapidPrivate,
    );
  } catch (error) {
    console.error('call-notify: dependency/config error', error.message);
    return send(503, { error: 'Call notifications are unavailable' });
  }

  const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !authData?.user?.id) return send(401, { error: 'Unauthorized' });
  const callerId = authData.user.id;
  const userIds = [...new Set(rawUserIds)].filter((id) => id !== callerId);
  if (!userIds.length) return send(400, { error: 'At least one other call recipient is required' });

  const memberIds = [callerId, ...userIds];
  const { data: members, error: memberError } = await supabase
    .from('conversation_members')
    .select('user_id')
    .eq('conversation_id', conversationId)
    .in('user_id', memberIds);
  if (memberError) {
    console.error('call-notify: membership lookup failed', memberError.message);
    return send(502, { error: 'Could not verify call participants' });
  }
  const authorizedIds = new Set((members || []).map((row) => row.user_id));
  if (memberIds.some((id) => !authorizedIds.has(id))) {
    return send(403, { error: 'Call recipients must be members of the conversation' });
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('display_name, username')
    .eq('id', callerId)
    .maybeSingle();
  if (profileError) console.warn('call-notify: caller profile lookup failed', profileError.message);
  const callerName = String(profile?.display_name || profile?.username || 'An E-CON user').slice(0, 80);

  const { data: subscriptions, error: subscriptionError } = await supabase
    .from('push_subscriptions')
    .select('endpoint, subscription')
    .in('user_id', userIds);
  if (subscriptionError) {
    console.error('call-notify: subscription lookup failed', subscriptionError.message);
    return send(502, { error: 'Could not load call notification subscriptions' });
  }
  if (!subscriptions || !subscriptions.length) {
    return send(200, { sent: 0, failed: 0, devices: 0 });
  }

  const groupCall = body.group === true;
  const title = groupCall
    ? `Group ${kind} call`
    : `Incoming ${kind} call`;
  const text = groupCall
    ? `${callerName} started a group call.`
    : `${callerName} is calling you.`;
  const payload = JSON.stringify({
    type: 'incoming_call',
    title,
    body: text,
    url: '/',
    tag: `econ-call-${callId}`,
    callId,
  });

  const deadEndpoints = [];
  let sent = 0;
  let failed = 0;
  await Promise.all(subscriptions.map(async (row) => {
    try {
      await webpush.sendNotification(row.subscription, payload, { TTL: 45, urgency: 'high' });
      sent += 1;
    } catch (error) {
      failed += 1;
      if (error && (error.statusCode === 404 || error.statusCode === 410)) {
        deadEndpoints.push(row.endpoint);
      } else {
        console.warn('call-notify: delivery failed', error && error.statusCode, error && error.message);
      }
    }
  }));

  if (deadEndpoints.length) {
    const { error } = await supabase.from('push_subscriptions').delete().in('endpoint', deadEndpoints);
    if (error) console.warn('call-notify: stale subscription cleanup failed', error.message);
  }

  if (failed && !sent) return send(502, { error: 'Could not deliver call notifications', sent, failed });
  return send(200, { sent, failed, devices: subscriptions.length });
};
