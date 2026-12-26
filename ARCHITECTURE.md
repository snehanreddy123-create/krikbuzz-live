# Krikbuzz Live — Architecture

## 1. System Overview

```mermaid
flowchart LR
  subgraph Client["Mobile-First React PWA (Vite + TypeScript + Tailwind)"]
    UI["Scoreboard · Live Feed · Predictions · Chat · Ask AI"]
    WSClient["useMatchSocket (auto-reconnect + since=lastSeq)"]
    SW["Service Worker (offline scorecard cache + wicket alerts)"]
  end

  subgraph Edge["Load Balancer (Nginx in G1 Docker setup)"]
    LB["HTTP + WebSocket Upgrade Proxy"]
  end

  subgraph API["Node.js + Express + ws Gateway (api-1 / api-2)"]
    REST["REST API (/api/*)"]
    WSHub["WebSocket Hub (/ws?matchId&since)"]
    Sim["Ball Simulator (match: demo, every 2.5s)"]
    MatchSvc["Match Service & Cricket Scoring Engine"]
    RL["Sliding-Window Rate Limiter (5 msg / 10s)"]
    AI["AI Service (Commentary · Ask AI · Moderation · Summary)"]
  end

  subgraph Data["Persistence & Pub/Sub"]
    DB[("SQLite (node:sqlite WAL)")]
    Redis[("Redis Pub/Sub (optional G1 scaling)")]
    LLM["Optional LLM API (Gemini / Groq / OpenRouter / OpenAI)"]
  end

  UI -->|HTTPS REST + Bearer JWT| LB
  WSClient <-->|WSS /ws| LB
  LB --> REST
  LB --> WSHub
  REST --> MatchSvc
  REST --> RL
  REST --> AI
  Sim --> MatchSvc
  MatchSvc --> DB
  MatchSvc -->|Immediate fan-out| Redis
  MatchSvc -.->|Async non-blocking| AI
  AI -.->|Optional + numeric check| LLM
  Redis --> WSHub
  WSHub -->|Ordered JSON frames| WSClient
```

---

## 2. Data Model (SQLite `node:sqlite`)

```mermaid
erDiagram
  users {
    TEXT id PK
    TEXT email UK
    TEXT password_hash
    TEXT name
    TEXT role "fan | admin"
    TEXT created_at
  }

  matches {
    TEXT id PK "demo"
    TEXT title
    TEXT short_title
    TEXT format
    TEXT venue
    TEXT team_a
    TEXT team_b
    INTEGER overs_per_innings
    TEXT status
    INTEGER current_cycle
    INTEGER current_innings
    INTEGER last_seq
    TEXT winner
    TEXT result_text
    INTEGER simulator_paused
  }

  balls {
    INTEGER id PK
    TEXT match_id FK
    INTEGER seq UK "strictly monotonic per match"
    INTEGER cycle
    INTEGER innings
    INTEGER over
    INTEGER ball_in_over
    INTEGER legal_ball_number
    TEXT ball_label
    TEXT batter
    TEXT non_striker
    TEXT bowler
    INTEGER runs_batter
    INTEGER runs_extras
    INTEGER total_runs
    TEXT extra_type "wide | noball | bye | legbye | null"
    INTEGER is_legal "0 or 1"
    INTEGER is_wicket "0 or 1"
    TEXT wicket_type
    TEXT dismissed_batter
    TEXT commentary
    TEXT commentary_source
    TEXT commentary_status "pending | ready"
    TEXT created_at
  }

  predictions {
    TEXT id PK
    TEXT match_id FK
    INTEGER cycle
    TEXT user_id FK
    INTEGER innings
    INTEGER over "UNIQUE(match_id, cycle, user_id, innings, over)"
    TEXT bucket "0-5 | 6-10 | 11+"
    TEXT status "pending | scored"
    INTEGER actual_runs
    TEXT actual_bucket
    INTEGER points "10 exact | 3 adjacent | 0 miss"
    TEXT created_at
    TEXT scored_at
  }

  chat_messages {
    TEXT id PK
    TEXT match_id FK
    TEXT user_id FK
    TEXT user_name
    TEXT user_role
    TEXT text
    TEXT created_at
  }

  innings_summaries {
    TEXT id PK
    TEXT match_id FK
    INTEGER cycle
    INTEGER innings
    TEXT batting_team
    INTEGER runs
    INTEGER wickets
    TEXT overs
    REAL run_rate
    TEXT highlights_json "3 grounded highlights"
    TEXT source
  }

  matches ||--o{ balls : records
  matches ||--o{ predictions : tracks
  users ||--o{ predictions : submits
  matches ||--o{ chat_messages : hosts
  users ||--o{ chat_messages : writes
  matches ||--o{ innings_summaries : summarizes
```

### Key Indexing & Integrity Constraints
- `UNIQUE (match_id, seq)` on `balls` guarantees strictly monotonic ordering and gap-free replay.
- `UNIQUE (match_id, cycle, user_id, innings, over)` on `predictions` enforces one prediction per fan per over at the database layer (in addition to app-layer `409 Conflict` checks).
- `CHECK (role IN ('fan', 'admin'))` on `users` and public signup always forces `role = 'fan'`.
- `CHECK (bucket IN ('0-5', '6-10', '11+'))` on `predictions`.
- `idx_balls_match_seq` and `idx_balls_match_cycle` keep replay (`WHERE seq > ?`) and scorecard queries fast.

---

## 3. Core Realtime Replay Flow (Zero Gaps, Zero Duplicates)

```mermaid
sequenceDiagram
  participant C as Reconnecting Fan
  participant WS as WS Hub (/ws)
  participant DB as SQLite
  participant Pub as Pub/Sub (Local / Redis)

  C->>WS: Connect /ws?matchId=demo&since=14
  WS->>WS: Set client.replaying = true, buffer = []
  Pub-->>WS: Live ball seq=17 arrives during replay
  WS->>WS: Push seq=17 to client.buffer (do not emit yet)
  WS->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 14 ORDER BY seq ASC
  DB-->>WS: Returns balls seq=15, 16, 17
  WS-->>C: Send ball seq=15 (replay: true)
  WS-->>C: Send ball seq=16 (replay: true)
  WS-->>C: Send ball seq=17 (replay: true)
  WS->>WS: Flush buffer (drop seq <= 17 as duplicate)
  WS->>WS: Set client.replaying = false
  WS-->>C: Send sync_complete (replayedCount, lastSeq=17, scorecard)
  Pub-->>WS: Live ball seq=18 arrives
  WS-->>C: Send ball seq=18
```

Why this matters:
- If the demo match finishes cycle 1 and loops into cycle 2, `current_cycle` increments while **`seq` continues strictly increasing forever** so reconnecting clients never get confused by sequence resets.
- The frontend mirrors `lastSeq` in `localStorage` and reconnects immediately on browser `online` events with exponential backoff.

---

## 4. AI Grounding & Non-Blocking Pipeline

1. **Non-blocking ball commentary (`M6a`):**
   - On every delivery, `recordBall()` writes to SQLite and publishes the `ball` frame to WebSocket clients **immediately** (`commentaryStatus: "pending"`).
   - `setImmediate()` runs `generateBallCommentary()` strictly from that single delivery's JSON attributes, verifies all numbers are grounded, saves the commentary, and broadcasts a separate `commentary` patch event. Even slow LLM latency cannot delay live scores.
2. **"Ask the match" anti-hallucination (`M6b`):**
   - Aggregates a canonical JSON facts snapshot directly from persisted balls (`computeScorecard`).
   - Checks out-of-scope / unknowable patterns (weather, umpire, career stats, future predictions) and refuses deterministically before calling any LLM.
   - If an LLM provider is configured (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`), runs post-generation **`verifyNumbersGrounded()`**: extracts every integer/decimal from the LLM output and checks it exists in the facts snapshot. Any ungrounded number triggers fallback to the deterministic grounded answer engine.
3. **Chat moderation (`M5`):**
   - Runs before persistence or WebSocket broadcast. Abusive content returns HTTP `422 Unprocessable Entity`.
   - Rate limit (`5 messages / 10s` per user per match) runs via a sliding-window limiter returning HTTP `429` + `Retry-After`.

---

## 5. Key Trade-Offs & Decisions

| Decision | Chosen Approach | Trade-Off & Rationale |
| --- | --- | --- |
| **Database** | Built-in `node:sqlite` (WAL mode) | Zero external DB setup or C++ build failures on Windows; single-writer bottleneck at huge scale (swappable to PostgreSQL). |
| **WebSocket transport** | Native `ws` | Lower overhead and exact contract control (`/ws?matchId=...&since=...`) compared to Socket.IO protocol wrapping. Pre-serializes JSON once per broadcast fan-out. |
| **Horizontal scaling (G1)** | `pubsub.js` abstraction (Local EventEmitter → Redis Pub/Sub) | Single-node dev/free-tier deploy works without Redis, while `docker-compose.yml` demonstrates 2 instances (`api-1`, `api-2`) synced through Redis behind Nginx. |
| **AI fallback** | LLM optional + deterministic grounded engine | Works reliably with zero API keys during automated evaluation, with strict numeric verification whenever a live LLM key is configured. |
| **Demo match length** | 5 overs/innings, looping forever, monotonic `seq` | Short enough (~2.5 min per cycle) that evaluators can watch over completion, prediction scoring, innings summaries (G2), and cycle rollover live. |
| **Single-port deployment** | Express serves REST, `/ws`, and built `client/dist` | Simplifies CORS, HTTPS/WSS upgrades, Docker builds, and free-tier hosting. |

---

## 6. What Breaks First at 100,000 Concurrent Fans

1. **Single-node SQLite write lock & local file storage** — cannot safely scale writes across multiple container instances.
   - *Fix:* Move to PostgreSQL (partitioned `balls` table by `match_id`, read replicas for `/balls` catch-up queries).
2. **Single Node.js event loop & OS socket limits** — 100k concurrent open WebSockets saturate memory, CPU for per-frame writes, and `ulimit -n` on one container.
   - *Fix:* Horizontal cluster of stateless WS gateway pods behind L4/L7 LB with Redis Pub/Sub (or Kafka/NATS) fan-out.
3. **Reconnect storms ("thundering herd")** — when a mobile network blips for 100k fans, simultaneous `/balls?since=...` and `/ws` reconnects spike origin load.
   - *Fix:* Jittered exponential client backoff + CDN edge caching for match/balls reads + Redis cache for recent ball ring buffer.
4. **In-memory rate limiting & single-process AI queue** — per-instance `Map` drifts across pods.
   - *Fix:* Move sliding-window limiter to Redis (atomic Lua script) and decouple AI commentary/summary jobs onto a dedicated worker queue.
