'use strict';
/** GET /api/health — tiny liveness probe for the E-CON serverless backend. */
module.exports = function handler(req, res) {
  const payload = { ok: true, service: 'e-con', time: new Date().toISOString() };
  if (typeof res.status === 'function') return res.status(200).json(payload);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  return res.end(JSON.stringify(payload));
};
