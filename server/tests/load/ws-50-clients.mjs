import http from 'node:http';
import WebSocket from 'ws';
import { createDatabase, seedInitialData } from '../../src/db.js';
import { createPubSub } from '../../src/realtime/pubsub.js';
import { createMatchService } from '../../src/services/matchService.js';
import { createWsHub } from '../../src/realtime/wsHub.js';
import { createApp } from '../../src/app.js';

/**
 * Load test verifying the evaluation checklist requirement:
 * "50 clients on your live link, every ball to every client within 1 s"
 */
const CLIENT_COUNT = 50;
const BALLS_TO_BROADCAST = 5;

async function main() {
  const db = createDatabase(':memory:');
  seedInitialData(db, { oversPerInnings: 10 });
  const pubsub = createPubSub({ instanceId: 'load-test' });
  const matchService = createMatchService({ db, pubsub });
  matchService.ensureSeedBalls('demo', 2);

  const wsHubRef = { current: null };
  const app = createApp({ db, pubsub, matchService, wsHubRef });
  const server = http.createServer(app);
  const wsHub = createWsHub({ server, pubsub, matchService });
  wsHubRef.current = wsHub;

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=2`;

  const clients = [];
  const receivedByClient = new Map();
  const emitTimes = new Map();
  const latenciesMs = [];

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, i) => {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        receivedByClient.set(i, new Set());
        ws.on('open', () => {
          clients.push(ws);
          resolve();
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'ball') {
            receivedByClient.get(i).add(msg.seq);
            const emittedAt = emitTimes.get(msg.seq);
            if (emittedAt) {
              latenciesMs.push(Date.now() - emittedAt);
            }
          }
        });
        ws.on('error', reject);
      });
    })
  );

  // Allow sync_complete frames to settle
  await new Promise((r) => setTimeout(r, 150));

  const targetSeqs = [];
  for (let b = 0; b < BALLS_TO_BROADCAST; b++) {
    const start = Date.now();
    const { ball } = matchService.recordBall('demo');
    emitTimes.set(ball.seq, start);
    targetSeqs.push(ball.seq);
    await new Promise((r) => setTimeout(r, 120));
  }

  // Wait up to 1s for final deliveries
  await new Promise((r) => setTimeout(r, 300));

  let missing = 0;
  for (let i = 0; i < CLIENT_COUNT; i++) {
    const got = receivedByClient.get(i);
    for (const seq of targetSeqs) {
      if (!got.has(seq)) missing += 1;
    }
  }

  const maxLatency = latenciesMs.length ? Math.max(...latenciesMs) : 0;
  const avgLatency = latenciesMs.length
    ? Number((latenciesMs.reduce((a, b) => a + b, 0) / latenciesMs.length).toFixed(2))
    : 0;

  console.log(
    JSON.stringify(
      {
        clients: CLIENT_COUNT,
        ballsBroadcast: BALLS_TO_BROADCAST,
        totalDeliveriesExpected: CLIENT_COUNT * BALLS_TO_BROADCAST,
        missingDeliveries: missing,
        avgLatencyMs: avgLatency,
        maxLatencyMs: maxLatency,
        passedUnder1000ms: missing === 0 && maxLatency < 1000
      },
      null,
      2
    )
  );

  for (const ws of clients) ws.close();
  wsHub.close();
  await pubsub.close();
  await new Promise((r) => server.close(r));
  db.close();

  if (missing > 0 || maxLatency >= 1000) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
