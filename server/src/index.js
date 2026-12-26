import http from 'node:http';
import { config } from './config.js';
import { createDatabase, seedInitialData } from './db.js';
import { createPubSub } from './realtime/pubsub.js';
import { createMatchService } from './services/matchService.js';
import { createWsHub } from './realtime/wsHub.js';
import { createBallSimulator } from './services/simulator.js';
import { createApp } from './app.js';

const db = createDatabase(config.dbPath);
seedInitialData(db);

const pubsub = createPubSub({
  redisUrl: config.redisUrl,
  instanceId: config.instanceId
});

const matchService = createMatchService({ db, pubsub });
matchService.ensureSeedBalls('demo', 8);

const wsHubRef = { current: null };
const app = createApp({ db, pubsub, matchService, wsHubRef });
const server = http.createServer(app);

const wsHub = createWsHub({ server, pubsub, matchService });
wsHubRef.current = wsHub;

const simulator = createBallSimulator({
  matchService,
  matchId: 'demo',
  intervalMs: config.ballIntervalMs
});

server.listen(config.port, () => {
  console.log(
    `[krikbuzz-live] listening on http://localhost:${config.port} (instance=${config.instanceId}, pubsub=${pubsub.getMode()}, llm=${config.llmProvider})`
  );
  if (config.enableSimulator) {
    simulator.start();
  }
});

async function shutdown(signal) {
  console.log(`\n[krikbuzz-live] ${signal} received, shutting down gracefully...`);
  simulator.stop();
  wsHub.close();
  await pubsub.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
