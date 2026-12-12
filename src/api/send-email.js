'use strict';
/** POST /api/send-email - server-only transactional email sender. */

const crypto = require('crypto');

function timingSafeEqualStr(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length > 0 && left.length === right.length
    && crypto.timingSafeEqual(left, right);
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

  const secret = process.env.EMAIL_SECRET;
  const auth = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
  const presented = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || !timingSafeEqualStr(presented, secret)) {
    return send(401, { error: 'Unauthorized' });
  }

  const required = [
    'BREVO_SMTP_HOST',
    'BREVO_SMTP_USER',
    'BREVO_SMTP_PASSWORD',
    'BREVO_FROM_EMAIL',
  ];
  if (required.some((name) => !process.env[name])) {
    return send(503, { error: 'Brevo SMTP is not configured' });
  }

  const body = readBody(req);
  if (body === null) return send(400, { error: 'Invalid JSON body' });

  const to = String(body.to || '').trim();
  const subject = String(body.subject || '').trim();
  const text = String(body.text || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return send(400, { error: 'Valid recipient email is required' });
  }
  if (!subject || subject.length > 200) {
    return send(400, { error: 'Subject is required and must be at most 200 characters' });
  }
  if (!text || text.length > 10000) {
    return send(400, { error: 'Text is required and must be at most 10000 characters' });
  }

  let nodemailer;
  try {
    nodemailer = require('nodemailer');
  } catch (error) {
    console.error('send-email: nodemailer unavailable', error.message);
    return send(503, { error: 'Email service unavailable' });
  }

  const transporter = nodemailer.createTransport({
    host: process.env.BREVO_SMTP_HOST,
    port: Number(process.env.BREVO_SMTP_PORT || 587),
    secure: false,
    auth: {
      user: process.env.BREVO_SMTP_USER,
      pass: process.env.BREVO_SMTP_PASSWORD,
    },
  });

  try {
    await transporter.sendMail({
      from: `"${process.env.BREVO_FROM_NAME || 'E-CON Messenger'}" <${process.env.BREVO_FROM_EMAIL}>`,
      to,
      subject,
      text,
    });
    return send(200, { success: true });
  } catch (error) {
    console.error('send-email: delivery failed', error.message);
    return send(502, { error: 'Could not send email' });
  }
};
