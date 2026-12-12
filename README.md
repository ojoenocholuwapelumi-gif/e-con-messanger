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

## Brevo SMTP setup

Set these variables in Vercel (never expose them in frontend JavaScript):
`BREVO_SMTP_HOST=smtp-relay.brevo.com`, `BREVO_SMTP_PORT=587`,
`BREVO_SMTP_USER`, `BREVO_SMTP_PASSWORD`, `BREVO_FROM_EMAIL`,
`BREVO_FROM_NAME`, and `EMAIL_SECRET`.

The Brevo sender address or domain must be verified in Brevo first. Deploy, then call `POST /api/send-email` only from a trusted server or backend workflow:

```text
Authorization: Bearer <EMAIL_SECRET>
Content-Type: application/json

{"to":"recipient@example.com","subject":"E-CON notification","text":"Your message"}
```

## Still requires external configuration / real-device testing

- **Message and friend-request push triggers**: included in the SQL (section 9) — inserts post to `/api/send-push` via pg_net. One-time setup: Supabase Dashboard → Project Settings → Vault → add `push_webhook_url` (https://YOUR-DOMAIN/api/send-push) and `push_webhook_secret` (same value as `PUSH_SECRET`). Until those secrets exist, these triggers are a silent no-op.
- **Call push alerts**: `/api/call-notify` sends a Web Push alert when a direct or group call starts. It uses the existing Supabase service-role and VAPID server environment variables; no database schema change is required. Each recipient must enable phone notifications in the app on their device. Tapping the alert opens the app; the browser must resume for the actual WebRTC call.
- **TURN for calls**: ICE config ships several public STUN servers and accepts a `window.ECON_ICE_SERVERS` override; restrictive NATs still need TURN credentials for guaranteed connectivity.
- **Real-device tests**: WebRTC calls, push on Android Chrome/iOS Safari, PWA install, realtime under poor networks were not testable from the dev machine.
- **Live Supabase run**: the SQL was grammar-validated locally but not executed against the live project — run it in the SQL Editor and smoke-test sign-up, messaging, reactions, and file uploads afterwards.
- **Re-run required**: run the updated `supabase_complete_schema.sql` once in the SQL Editor (adds `conversations.avatar_path` for group photos and the push trigger; idempotent, deletes nothing).

## Chat flows (December 2026)

- Reactions: tap React on a message → emoji popover (❤️ 👍 😂 😮 😢 🙏) anchored to the bubble; tap the same emoji again to remove it.
- Forward: tap Forward → picker modal listing your chats and friends (searchable); choose a friend with no chat yet and a DM opens automatically.
- Groups: WhatsApp-style create/edit modals (photo, name, description, friend checklist). The group info panel shows members with roles; admins can edit, add, and remove members. Full group page at `#/group/<id>`.
- Notifications: prompted once after sign-in (re-asks after 7 days if dismissed); foreground messages show a rich toast, background tabs get a system notification, closed apps get Web Push.
- Calls: voice/video with screen sharing (Share screen button), tuned senders (2.5 Mbps/30fps, VP8-first), multi-STUN ICE with optional `window.ECON_ICE_SERVERS` TURN override.
- Responsive: single-column full-width layout on phone/tablet (≤860px), two columns on small laptops, three columns on desktop; info panel becomes an overlay drawer ≤1180px.
