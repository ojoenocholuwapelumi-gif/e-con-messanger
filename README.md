# E-CON recovered source snapshot

Recovered from the live Vercel deployment https://e-con-kappa.vercel.app on 11 December 2026.

Included files: src/index.html (decoded Brotli HTML), src/social.js (decoded Brotli JavaScript), src/app-install.js, src/push.js, src/sw.js, src/icon.svg, src/manifest.webmanifest, and src/vercel.json.

This is a recovery snapshot of deployed files, not a Git repository export. It does not include Git history, Vercel project settings, environment variables, Supabase secrets, or files not included in the deployment. The original deployment used Brotli-compressed HTML and JavaScript with explicit Content-Encoding headers; this archive stores the decoded, editable source and removes those compression headers.

Keep secrets in environment variables. Never put Supabase service-role keys in client-side files.

---

# Upgrade — 11 December 2026

The app in `src/` was upgraded in place (original preserved in `backup-before-upgrade-20261211/`).

## Layout

- `src/index.html` — markup **and** the main app logic inline in `<script type="module">` (kept inline deliberately: the app must also open by double-clicking the file, where external module scripts are blocked by CORS). There is intentionally no separate `script.module.js` — an earlier external copy was removed to avoid the stale-duplicate problem.
- `src/ui.js` — premium UI layer (hash routing, presence UI, offline, bottom nav, emoji, compression).
- `src/social.js` — people discovery overlays (profile/stories/notifications helpers).
- `src/api/send-push.js` — Vercel serverless Web Push sender (server-only secrets).
- `src/api/health.js` — `GET /api/health` liveness probe.
- `src/package.json` — backend deps (`@supabase/supabase-js`, `web-push`); `npm run check` syntax-checks all JS.
- `supabase_complete_schema.sql` (project root) — **the single database file**: tables, indexes, RPCs (`create_direct_conversation`, `create_group_conversation`, alias `start_direct_conversation`), RLS, storage buckets/policies, Realtime publication.

## Supabase setup

1. Dashboard → SQL Editor → paste **all** of `supabase_complete_schema.sql` → Run (idempotent; safe on the existing project; no data deleted).
2. Authentication → email templates/SMTP: configure confirmation + password-reset emails.
3. Optional for legacy groups: review/run the commented `created_by`/`role` backfill at the end of the SQL file.

## Vercel setup

Project root = `src/`. Set server environment variables (see `src/.env.example`):
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (secret), `PUSH_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secret), `VAPID_SUBJECT`.
The public VAPID key in `src/push.js` must match `VAPID_PUBLIC_KEY`. Generate a pair with `npx web-push generate-vapid-keys`.
Deploy: `vercel --prod` from `src/` (or push to the connected Git repo).

Calling `POST /api/send-push` (server-to-server only): `Authorization: Bearer <PUSH_SECRET>`, JSON body `{user_id|user_ids, title, body, url, tag}`.

## Still requires external configuration / real-device testing

- **Push delivery trigger**: nothing calls `/api/send-push` automatically yet — wire it from a Supabase Database Webhook (on `messages` INSERT) or an Edge Function; templates are a follow-up.
- **TURN for calls**: ICE config is STUN-only; restrictive NATs need TURN credentials injected into `rtcConfig` in the inline module in `src/index.html`.
- **Real-device tests**: WebRTC calls, push on Android Chrome/iOS Safari, PWA install, realtime under poor networks were not testable from the dev machine.
- **Live Supabase run**: the SQL was grammar-validated locally but not executed against the live project — run it in the SQL Editor and smoke-test sign-up, messaging, reactions, and file uploads afterwards.
