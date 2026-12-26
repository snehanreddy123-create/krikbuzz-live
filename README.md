# Krikbuzz Live

A real-time, mobile-first cricket match centre built with **React + Vite + Tailwind CSS + TypeScript**, **Node.js + Express + native WebSockets (`ws`)**, **persistent SQLite (`node:sqlite`)**, optional **Redis Pub/Sub** horizontal scaling, and **fact-grounded AI** (commentary, Q&A, innings highlights, and chat moderation).

---

## Features Implemented

### Mandatory (M1–M7)
- **M1 Auth & Roles:** Email/password signup & login (`POST /api/auth/signup`, `POST /api/auth/login`) with `bcryptjs` password hashing and JWT Bearer tokens. Public signups always receive the `fan` role (client-supplied roles are ignored). Server-enforced RBAC guards `POST /api/matches/:id/simulate` (`401` unauthenticated, `403` fan, `201` admin).
- **M2 Live Feed & Scorecard:** Every delivery is stored with a strictly monotonically increasing integer `seq`. Scoreboard computes runs, wickets, overs (legal balls only — wides and no-balls do **not** advance legal balls), CRR, target, RRR, partnership, fall of wickets, and batter/bowler figures directly from stored ball rows.
- **M3 Realtime & Replay:** Native `ws` WebSocket hub at `/ws?matchId=<id>&since=<seq>` fans out every ball in milliseconds (`< 1s` across 50 concurrent clients — verified by load test). Reconnecting clients send their last received `seq`; the server buffers live broadcasts during catch-up, replays every missed ball in ascending `seq` order, flushes buffered balls deduplicated by `seq`, then switches back to live fan-out.
- **M4 Predictions & Leaderboard:** Fans predict the next over's runs bucket (`0-5`, `6-10`, or `11+`). Locked as soon as the over's first delivery is bowled (`409`). One prediction per fan per over enforced at both app and DB `UNIQUE` constraint levels (`409`). Automatically scored when the over ends (**10 pts** exact, **3 pts** adjacent bucket, **0 pts** otherwise) with real-time WebSocket leaderboard updates.
- **M5 Fan Chat:** Realtime per-match chat with sliding-window rate limiting (**5 messages / 10 seconds → HTTP `429`**) and AI/rule-based abuse moderation (**HTTP `422`** before persistence or broadcast).
- **M6 AI Features (with anti-hallucination guardrails):**
  - **(a) Async Ball Commentary:** One-line commentary generated strictly from each delivery's data on a non-blocking async task (`setImmediate`) so the live ball feed is never delayed.
  - **(b) "Ask the match":** Answers questions strictly from a canonical JSON facts snapshot computed from the DB. Supports **Gemini, Groq, OpenRouter, and OpenAI** when an API key is configured, runs **post-generation numeric verification** to block invented stats, refuses out-of-scope questions honestly, and includes a zero-key deterministic grounded fallback so everything works out-of-the-box.
- **M7 Product Quality:** Mobile-first broadcast UI (bottom nav on mobile, 2-column live rail on desktop), tabular numerals, loading/empty/error states, WCAG contrast, `aria-live` score & status updates, keyboard focus rings, Escape-to-close modal, and `prefers-reduced-motion` support.

### Good to Have (G1–G2) & Bonuses
- **G1 Multi-Instance Redis Pub/Sub:** `server/src/realtime/pubsub.js` seamlessly switches from local EventEmitter to Redis Pub/Sub when `REDIS_URL` is set. Ready-to-run 2-instance setup included in [`docker-compose.yml`](./docker-compose.yml) + [`infra/nginx.conf`](./infra/nginx.conf).
- **G2 AI Innings Summary (3 Highlights):** Automatically generated and broadcast when each innings ends.
- **Bonus — Wicket Push Notifications:** Opt-in Web Notification / Service Worker alert fired on every live wicket.
- **Bonus — Offline PWA Scorecard:** `manifest.webmanifest`, custom icon, Service Worker (`sw.js`), and `localStorage` snapshot cache allow viewing the last known scorecard offline with automatic reconnect + replay when back online.
- **Bonus — Voice "Ask the match":** One-tap Web Speech API microphone button directly in the Ask AI composer.

---

## Quick Start

### 1. Install dependencies
```bash
npm run install:all
```

### 2. Optional environment configuration
Copy `.env.example` to `.env` if you want to customize secrets or add an LLM key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`). **Works out-of-the-box with zero external services or API keys!**

Default seeded admin credentials (for testing `POST /api/matches/demo/simulate`):
- Email: `admin@krikbuzz.live`
- Password: `Admin@1234`

### 3. Run in development
```bash
npm run dev
```
- Frontend (Vite HMR): `http://localhost:5173`
- Backend API & WebSocket: `http://localhost:3000`

### 4. Build & run single-port production server
```bash
npm run build
npm start
```
Serves the built PWA, `/api/*`, and `/ws` together on `http://localhost:3000`.

### 5. Run tests & 50-client WS load test
```bash
npm test              # Unit tests (domain scoring, guardrails, moderation, rate limiter)
npm run test:contract # Full HTTP + WebSocket contract test suite
npm run test:load     # 50 concurrent WS clients latency & zero-gap verification
```

### 6. Run 2-Instance Scaled Setup with Redis (G1)
```bash
docker compose up --build
```
Serves load-balanced `api-1` + `api-2` behind Nginx at `http://localhost:8080`, synchronized via Redis Pub/Sub.

---

## Required API & WebSocket Contract

| Method / Path | Auth | Description |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/matches` | Public | Lists matches including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` strictly after `seq`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | JSON frames with `"type": "ball"` & increasing integer `"seq"` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5` \| `6-10` \| `11+`), `409` if locked/dup |
| `GET /api/matches/:id/leaderboard` | Public | Live ranked prediction leaderboard |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — rate limit `5/10s` (`429`), AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `{ answer, grounded, refused, sources }` |
| `POST /api/matches/:id/simulate` | Admin | Triggers delivery/control (`401`/`403` otherwise) |

---

## Walkthrough Talking Points

### 1. How a reconnecting fan gets missed balls (zero gaps, zero duplicates)
- Every ball gets a **strictly monotonically increasing integer `seq`** stored in SQLite (preserved even across demo match cycles).
- The client tracks its highest seen `seq` in memory and `localStorage`. On reconnect (or browser `online` event), it opens `/ws?matchId=demo&since=<lastSeq>`.
- The server enters `replaying` state for that socket, **buffers** any live broadcasts arriving during the DB read, sends all persisted balls with `seq > since` in ascending order, flushes buffered balls deduplicated by `seq > lastSentSeq`, emits `sync_complete`, and transitions the socket to live fan-out.

### 2. How we stop the AI from inventing stats
- We **never** ask the LLM to compute stats or recall match history from memory. Our server deterministically aggregates the authoritative facts JSON directly from stored balls (`computeScorecard`).
- Obvious out-of-scope questions (weather, umpire, career records, predictions) are refused before hitting the LLM.
- When an LLM generates an answer or commentary, **post-generation numeric verification** (`verifyNumbersGrounded`) extracts every number in the output and verifies it exists in the facts snapshot. If even one number is ungrounded, the draft is rejected and we fall back to the deterministic grounded template engine.

### 3. What breaks first at 100,000 concurrent fans
1. **Single-node SQLite write lock & single Node.js event loop / socket limit** — a single server hits file descriptor (`ulimit`), CPU JSON-serialization cost per fan-out, and event-loop tail latency (`p99 > 1s`).
2. **Fix path:**
   - Replace SQLite with **PostgreSQL** (partitioned `balls` table + read replicas) for writes/queries.
   - Run **stateless WebSocket gateway pods** horizontally behind a Layer-4/L7 LB with **Redis Pub/Sub / Kafka** fan-out (already abstracted in `server/src/realtime/pubsub.js`).
   - Pre-serialize each ball JSON string **once per gateway pod** (already done in `fanOut()`) instead of per socket, and add **CDN edge caching** for `GET /api/matches/:id` and `GET /balls?since=...` bursts during reconnect storms (plus jittered client backoff so 100k fans don't thundering-herd at the same millisecond).
   - Move rate limiting from in-memory `Map` to **Redis atomic sliding window / Lua script**, and isolate AI commentary/summary workers on a separate queue.
