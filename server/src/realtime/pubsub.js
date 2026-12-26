import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

const CHANNEL_PREFIX = 'krikbuzz:match:';

/**
 * Pub/Sub abstraction supporting single-node EventEmitter (default)
 * and Redis pub/sub (G1) when REDIS_URL is configured.
 */
export function createPubSub({ redisUrl = '', instanceId = 'api-1', logger = console } = {}) {
  const localBus = new EventEmitter();
  localBus.setMaxListeners(0);

  let pub = null;
  let sub = null;
  let mode = 'local';
  let ready = true;

  if (redisUrl) {
    mode = 'redis';
    ready = false;
    pub = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: true
    });
    sub = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: true
    });

    pub.on('error', (err) => logger.warn(`[pubsub] redis pub error: ${err.message}`));
    sub.on('error', (err) => logger.warn(`[pubsub] redis sub error: ${err.message}`));

    Promise.all([pub.connect(), sub.connect()])
      .then(async () => {
        await sub.psubscribe(`${CHANNEL_PREFIX}*`);
        sub.on('pmessage', (_pattern, channel, message) => {
          try {
            const matchId = channel.slice(CHANNEL_PREFIX.length);
            const parsed = JSON.parse(message);
            if (parsed._origin === instanceId) return; // already dispatched locally
            const { _origin, ...payload } = parsed;
            localBus.emit(matchId, payload);
          } catch (err) {
            logger.warn(`[pubsub] failed to parse redis message: ${err.message}`);
          }
        });
        ready = true;
        logger.info(`[pubsub] connected to Redis at ${redisUrl} (instance=${instanceId})`);
      })
      .catch((err) => {
        logger.warn(`[pubsub] Redis unavailable (${err.message}); continuing in local mode`);
        mode = 'local';
        ready = true;
      });
  }

  return {
    getMode: () => mode,
    isReady: () => ready,
    instanceId,
    subscribe(matchId, handler) {
      localBus.on(matchId, handler);
      return () => localBus.off(matchId, handler);
    },
    publish(matchId, payload) {
      // Deliver locally immediately for sub-10ms fan-out on this instance
      localBus.emit(matchId, payload);
      // Replicate to peer instances via Redis when enabled
      if (pub && mode === 'redis' && ready) {
        const envelope = JSON.stringify({ ...payload, _origin: instanceId });
        pub.publish(`${CHANNEL_PREFIX}${matchId}`, envelope).catch((err) => {
          logger.warn(`[pubsub] redis publish error: ${err.message}`);
        });
      }
    },
    async close() {
      localBus.removeAllListeners();
      if (sub) {
        try {
          await sub.quit();
        } catch {
          sub.disconnect();
        }
      }
      if (pub) {
        try {
          await pub.quit();
        } catch {
          pub.disconnect();
        }
      }
    }
  };
}
