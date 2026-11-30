# Tazam — AI Entertainment & Creator Monetization Platform

A full-stack implementation of the *AI-Generated Entertainment & Streaming Platform* PRD (v1.0, MVP scope).
Discovery Mode (TikTok-style vertical feed), Cinema Mode (Netflix-style catalogue), Creator Studio, user-centric revenue sharing,
wallet & payouts, moderation and a super-admin console. The web app is mobile-first, works down to 320px and installs as a PWA.

```
tazam/
├── server/            Node.js API, workers, revenue engine (Express 5 + PostgreSQL)
│   ├── src/db/        schema.sql (PRD §29), migrate.js, seed.js, demo catalogue
│   ├── src/lib/       core (auth, config, audit), finance (ledger, entitlements), revenue engine, payments, media pipeline
│   ├── src/modules/   auth, content, engagement, playback, billing, creator, wallet, admin
│   ├── src/jobs.js    Top 10, scheduled publishing, subscription lifecycle, allocation, settlement, fraud scan
│   ├── scripts/       demo artwork generator
│   └── test/          unit + end-to-end acceptance tests
├── web/               React + Vite + Tailwind SPA (hls.js player)
├── Dockerfile         single image: API + workers + web
└── railway.json
```

## Quick start (local)

Requirements: Node 20+, PostgreSQL 14+, ffmpeg. For the demo seed, also Python 3 with Pillow.

```bash
createdb tazam   # or: CREATE USER tazam WITH PASSWORD 'tazam'; CREATE DATABASE tazam OWNER tazam;
cd server && npm install && cp ../.env.example .env   # set DATABASE_URL, NODE_ENV=development
npm run seed          # demo catalogue: 6 creators, 16 films, 4 series, 16 clips, real HLS video (~5–10 min first run)
cd ../web && npm install && npm run build
cd ../server && npm start                              # http://localhost:4000
```

Frontend dev with hot reload: `cd web && npm run dev` (proxies `/api` and `/media` to :4000).

**Demo accounts** (password `Tazam@2026`): `viewer@tazam.app` (Premium) · `free@tazam.app` · `novaokafor@tazam.app` (creator/studio) ·
`admin@tazam.app` · `moderator@tazam.app` · `finance@tazam.app`.

Tests (server running and seeded): `cd server && npm test` — 16 tests covering PRD §35 acceptance criteria.

## Deploy (Railway or any Docker host)

1. Create a PostgreSQL database and set `DATABASE_URL`.
2. Attach a **persistent volume** at `/data` (videos, HLS renditions, images live in `STORAGE_DIR=/data/storage`).
3. Set `JWT_SECRET`, `MEDIA_SECRET`, `PUBLIC_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (see `.env.example`). Optionally `SEED_DEMO=true` once.
4. Deploy with the included `Dockerfile` / `railway.json`. Migrations run automatically on boot. Health check: `/health`.

In production: the sandbox checkout is disabled unless `ALLOW_SANDBOX_PAYMENTS=true`, and finance/admin staff must enable 2FA
(Admin → 2FA) before refunds, payouts, holds, adjustments or revenue-rule changes.

## What's implemented (by PRD section)

| PRD | Implementation |
|---|---|
| §5 Monetization | Free/Premium plans, regional local-currency pricing & promos; exclusive premieres (purchase/rental, ≤ $5, scheduled transition to premium/free); fan clubs (≤ $5/mo); tips. Versioned revenue rules 75/25, 90/10, 70/30. |
| §6 Roles | viewer, creator, studio (owner / content manager / editor / analytics viewer), moderator, finance, super admin — enforced server-side. |
| §7 Auth | Registration with all PRD fields, min-age 13, email verification, password reset, refresh-token rotation with reuse detection, session management, onboarding preferences, Become-a-Creator with statuses Pending → Approved/Rejected/Suspended/Restricted. |
| §8–9 Home | Top 10 Most Streamed carousel (auto-slide 5s configurable, swipe, arrows, dots, looping, pause on interaction, lazy images, reduced-motion) + all 14 configurable homepage sections. |
| §9.1 Top 10 | Organic ranking: unique qualified streams (≥ 20% or 5 min) → watch time → completions; 7-day window; hourly refresh; excludes fraud, unpublished and suspended titles; sponsored items labelled separately. |
| §10 Discovery | Full-screen vertical feed (For You / Following), autoplay, tap-pause, double-tap like, mute, comments, share, save, follow, creator profile, Watch Full Movie/Series → access check → paywall → redirect back after payment, not interested, report, captions, data saver (limited prefetch). |
| §11 Cinema | Filters (genre, year, language, duration, format, creator, access, age rating) and sorts; movie detail with AI disclosure, stats, related; HLS adaptive player (240p–1080p, no upscaling), quality/speed/subtitles, PiP, fullscreen + landscape lock, resume, keyboard shortcuts, error recovery. |
| §12 Series | Series → seasons → episodes, independent scheduling, free intro episodes, early-access paid episodes, series follows + notifications, next-episode end card that never auto-charges. |
| §13–14 Creator Studio | Dashboard, content & series management, discovery clips, upload centre (chunked + resumable uploads, validation, ffprobe checks, malware-scan hook, HLS transcoding, thumbnails, retry), analytics with CSV, earnings, wallet, withdrawals, audience, comments moderation, fan club, team. Full content lifecycle incl. Changes Required / Processing Failed with reasons, re-moderation on sensitive edits. |
| §15 AI standards | Mandatory AI disclosure + rights declaration, likeness consent, dramatization labels, automated screening, reporting categories incl. "not AI-generated". |
| §16 Subscriptions | Pending/Active/Past Due/Grace/Cancelled/Expired/Refunded lifecycle, renewal job, cancel keeps access to period end, backend entitlement checks on every authorize **and** heartbeat (playback stops if a subscription expires mid-stream). |
| §17 Revenue engine | User-centric allocation `E(u,c) = (N_u × 75%) × W(u,c)/W_u`, zero-watch reserve distributed at monthly settlement (carried forward if no viewing), deterministic largest-remainder rounding, double-entry append-only ledger (DB trigger blocks edits), refund/chargeback reversals after settlement, 14-day hold, statements, reconciliation report. |
| §18 Anti-fraud | Server computes qualified time from wall-clock heartbeats (no credit for seeks, pauses, buffering, background tabs, >2× speed), excludes self-streams, concurrent duplicates, looping caps and daily caps; concurrent-stream limit; account-cluster and unusual-earnings detection; holds never auto-confiscate; appeals. |
| §19–21 | Weighted recommendations (configurable 30/25/15/15/10/5), diversity cap, Not Interested, reset/disable personalisation; full-text + trigram search with autocomplete, recent & trending; likes, threaded comments, ratings, watchlist, share links, reports with case IDs, blocks, rate limits. |
| §22–24 | Wallet (available / pending / reserved / held / paid), $20 minimum, atomic reservation, second-approver rule over $1,000, payout webhooks; creator analytics with privacy thresholds; in-app notifications for every PRD trigger. |
| §26–27 Admin | Overview, users, creators, moderation queue with inline preview, reports & appeals, content, plans & regional pricing, finance (ledger, payments/refunds, withdrawals, holds, revenue rules, allocation/settlement runs), homepage & Top 10 config, recommendation weights, operational limits, genres (add/rename/deactivate/merge), fraud, audit log, support, TOTP 2FA. |
| §30–31 | 153 versioned REST endpoints, OpenAPI at `/api/v1/openapi.json`, idempotency keys on payments & withdrawals, signed webhooks (Paystack HMAC-SHA512, Stripe, Flutterwave, sandbox), short-lived signed media URLs, Helmet CSP, data export & account deletion (NDPA/GDPR). |

## Deliberate deviations from the PRD's recommended stack

The PRD allows equivalent alternatives (§28.1). To ship a complete, single-deployable MVP:

- **Express 5 modular monolith** instead of NestJS — same module boundaries (§28.3).
- **React SPA (Vite)** instead of Next.js — served by the API; responsive PWA covers mobile web. **Native iOS/Android (React Native/Expo) apps are not included.**
- **In-process job scheduler & transcoding queue** instead of Redis/BullMQ — run one instance with `RUN_JOBS=true`; swap in BullMQ workers to scale out.
- **Local-disk storage** behind a storage interface instead of S3/CDN — mount a volume; for scale, move uploads to S3 pre-signed multipart URLs and serve HLS via a CDN (or evaluate Mux / Cloudflare Stream, as the PRD suggests).

## Needs your credentials / decisions before launch

- Real payment keys (Paystack / Flutterwave / Stripe) and payout provider — adapters are written but untested against live APIs.
- Transactional email & push (FCM/APNs) — currently in-app notifications plus a logged email hook.
- Google / Apple sign-in client IDs; KYC/identity-verification provider (creator IDs are stored masked; approval is manual).
- Legal: terms, creator agreement, privacy notices and age-assurance policy per jurisdiction (§31.5).
- Phase 2 (per PRD): advertising module & advertiser dashboard; ad-revenue rule (70/30) is already in the rules table.
