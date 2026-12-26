import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { createDatabase, seedInitialData } from '../../src/db.js';
import { createPubSub } from '../../src/realtime/pubsub.js';
import { createMatchService } from '../../src/services/matchService.js';
import { createWsHub } from '../../src/realtime/wsHub.js';
import { createApp } from '../../src/app.js';

let server;
let baseUrl;
let wsBaseUrl;
let db;
let pubsub;
let wsHub;
let matchService;

async function jsonReq(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

before(async () => {
  db = createDatabase(':memory:');
  seedInitialData(db, {
    adminEmail: 'admin@test.live',
    adminPassword: 'TestAdminPassword!',
    adminName: 'Admin',
    oversPerInnings: 4
  });
  pubsub = createPubSub({ instanceId: 'test-1' });
  matchService = createMatchService({ db, pubsub });
  matchService.ensureSeedBalls('demo', 3);

  const wsHubRef = { current: null };
  const app = createApp({ db, pubsub, matchService, wsHubRef });
  server = http.createServer(app);
  wsHub = createWsHub({ server, pubsub, matchService });
  wsHubRef.current = wsHub;

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
});

after(async () => {
  wsHub.close();
  await pubsub.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('Krikbuzz Live required contract', () => {
  let fanToken;
  let adminToken;

  it('GET /api/health returns status ok', async () => {
    const res = await jsonReq('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
  });

  it('auth signup/login forces fan role and issues working bearer token', async () => {
    const signup = await jsonReq('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.live', password: 'password123', name: 'Virat Fan', role: 'admin' }
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.data.token);
    assert.equal(signup.data.user.role, 'fan'); // privilege escalation blocked!
    fanToken = signup.data.token;

    const login = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { email: 'fan1@test.live', password: 'password123' }
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);

    const adminLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@test.live', password: 'TestAdminPassword!' }
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;
  });

  it('POST /api/matches/demo/simulate enforces admin-only RBAC', async () => {
    const unauth = await jsonReq('/api/matches/demo/simulate', { method: 'POST', body: {} });
    assert.equal(unauth.status, 401);

    const asFan = await jsonReq('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken,
      body: {}
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await jsonReq('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runs: 2 }
    });
    assert.equal(asAdmin.status, 201);
    assert.equal(asAdmin.data.ball.runsBatter, 2);
  });

  it('GET /api/matches and /balls?since=<seq> return strictly subsequent balls', async () => {
    const list = await jsonReq('/api/matches');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.data.matches));
    assert.ok(list.data.matches.some((m) => m.id === 'demo'));

    const all = await jsonReq('/api/matches/demo/balls?since=0');
    assert.equal(all.status, 200);
    assert.ok(all.data.balls.length >= 4);

    const after2 = await jsonReq('/api/matches/demo/balls?since=2');
    assert.equal(after2.status, 200);
    assert.ok(after2.data.balls.every((b) => b.seq > 2));
    assert.deepEqual(
      after2.data.balls.map((b) => b.seq),
      [...after2.data.balls.map((b) => b.seq)].sort((a, b) => a - b)
    );
  });

  it('WebSocket /ws?matchId=demo&since=1 replays missed balls in order before live ones', async () => {
    const received = [];
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=1`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('WS replay timed out'));
      }, 4000);

      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') received.push(msg);
        if (msg.type === 'sync_complete') {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      });
      ws.on('error', reject);
    });

    assert.ok(received.length >= 3);
    assert.ok(received.every((m) => m.type === 'ball' && m.seq > 1));
    for (let i = 1; i < received.length; i++) {
      assert.ok(received[i].seq > received[i - 1].seq, 'seqs must strictly increase');
    }
  });

  it('predictions enforce locking, no duplicates, scoring (10/3/0), and leaderboard update', async () => {
    // Over 1 already started -> locked (409)
    const locked = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' }
    });
    assert.equal(locked.status, 409);

    // Invalid bucket -> 400
    const badBucket = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '99+' }
    });
    assert.equal(badBucket.status, 400);

    // Predict Over 2 bucket "6-10" -> 201
    const ok = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '6-10' }
    });
    assert.equal(ok.status, 201);

    // Duplicate prediction for same over -> 409
    const dup = await jsonReq('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '11+' }
    });
    assert.equal(dup.status, 409);

    // Finish over 1 (2 more legal balls: currently 4 legal balls)
    await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { runs: 1 } });
    await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { runs: 0 } });

    // Bowl over 2 with exactly 6 singles + 1 dot? No: 4 runs + 4 runs = 8 runs (bucket 6-10 -> 10 pts!)
    const over2Runs = [2, 2, 1, 1, 1, 1]; // total = 8 -> "6-10" exact match!
    for (const r of over2Runs) {
      await jsonReq('/api/matches/demo/simulate', { method: 'POST', token: adminToken, body: { runs: r } });
    }

    const lb = await jsonReq('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.leaderboard.length, 1);
    assert.equal(lb.data.leaderboard[0].points, 10);
    assert.equal(lb.data.leaderboard[0].exactHits, 1);
  });

  it('fan chat blocks abuse (422) and enforces 5 msgs / 10s rate limit (429)', async () => {
    const abused = await jsonReq('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are an idiot bastard!' }
    });
    assert.equal(abused.status, 422);

    // Use fresh fan so prior message count is clean
    const signup2 = await jsonReq('/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan2@test.live', password: 'password123', name: 'Chat Fan' }
    });
    const tok2 = signup2.data.token;

    for (let i = 1; i <= 5; i++) {
      const res = await jsonReq('/api/matches/demo/chat', {
        method: 'POST',
        token: tok2,
        body: { text: `Great shot number ${i}!` }
      });
      assert.equal(res.status, 201);
    }

    const sixth = await jsonReq('/api/matches/demo/chat', {
      method: 'POST',
      token: tok2,
      body: { text: 'This should hit rate limit' }
    });
    assert.equal(sixth.status, 429);
  });

  it('POST /api/matches/demo/ask returns grounded answers and refuses out-of-scope questions', async () => {
    const top = await jsonReq('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' }
    });
    assert.equal(top.status, 200);
    assert.equal(top.data.grounded, true);
    assert.equal(top.data.refused, false);
    assert.ok(top.data.answer.length > 5);

    const refused = await jsonReq('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What is the weather forecast tomorrow?' }
    });
    assert.equal(refused.status, 200);
    assert.equal(refused.data.refused, true);
  });
});
