import { WebSocketServer, WebSocket } from 'ws';

/**
 * Attaches the /ws WebSocket hub to an HTTP server.
 * Guarantees ordered, gap-free replay of missed balls via ?matchId=<id>&since=<seq>
 * by buffering live broadcasts until DB catch-up completes, then deduplicating by seq.
 */
export function createWsHub({ server, pubsub, matchService, logger = console }) {
  const wss = new WebSocketServer({ noServer: true });
  const clientsByMatch = new Map();
  const unsubscribers = new Map();

  function ensureSubscribed(matchId) {
    if (unsubscribers.has(matchId)) return;
    const unsub = pubsub.subscribe(matchId, (payload) => {
      fanOut(matchId, payload);
    });
    unsubscribers.set(matchId, unsub);
  }

  function safeSend(client, dataStr) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(dataStr);
    }
  }

  function fanOut(matchId, payload) {
    const clients = clientsByMatch.get(matchId);
    if (!clients || clients.size === 0) return;
    const encoded = JSON.stringify(payload);

    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.replaying) {
        // Buffer live events emitted during replay so none are lost or out of order
        client.buffer.push(payload);
        continue;
      }

      if (payload.type === 'ball' && typeof payload.seq === 'number') {
        if (payload.seq <= client.lastSentSeq) {
          continue; // deduplicate already-replayed seq
        }
        client.lastSentSeq = payload.seq;
      }
      safeSend(client, encoded);
    }
  }

  function handleConnection(ws, req) {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const matchId = url.searchParams.get('matchId') || 'demo';
    const rawSince = url.searchParams.get('since');
    const sinceProvided = rawSince !== null && rawSince !== '';
    const parsedSince = sinceProvided ? Number(rawSince) : NaN;
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : null;

    if (!matchService.matchExists(matchId)) {
      ws.send(JSON.stringify({ type: 'error', message: `Match "${matchId}" not found.` }));
      ws.close(1008, 'Match not found');
      return;
    }

    ensureSubscribed(matchId);

    const client = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      buffer: [],
      lastSentSeq: since !== null ? since : 0
    };

    if (!clientsByMatch.has(matchId)) {
      clientsByMatch.set(matchId, new Set());
    }
    clientsByMatch.get(matchId).add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ping') {
          safeSend(client, JSON.stringify({ type: 'pong', ts: Date.now() }));
        } else if (msg.type === 'resync' && Number.isFinite(Number(msg.since))) {
          replayFromSeq(client, Math.max(0, Math.floor(Number(msg.since))));
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      const set = clientsByMatch.get(matchId);
      if (set) {
        set.delete(client);
        if (set.size === 0) {
          clientsByMatch.delete(matchId);
        }
      }
    });

    ws.on('error', () => {
      // Handled by close event
    });

    // If caller supplied ?since=<seq>, replay every missed ball strictly after <seq>.
    // If caller omitted since, send current scorecard snapshot + recent live events from latest seq.
    try {
      const scorecard = matchService.getScorecard(matchId);
      if (since !== null) {
        replayFromSeq(client, since, scorecard);
      } else {
        // Still flush buffer cleanly after sending initial state
        client.lastSentSeq = scorecard.lastSeq;
        safeSend(
          client,
          JSON.stringify({
            type: 'snapshot',
            matchId,
            lastSeq: scorecard.lastSeq,
            scorecard,
            summaries: matchService.getInningsSummaries(matchId),
            instanceId: pubsub.instanceId
          })
        );
        flushBuffer(client);
      }
    } catch (err) {
      logger.error(`[ws] initial sync error for ${matchId}: ${err.message}`);
      client.replaying = false;
      client.buffer = [];
    }
  }

  function replayFromSeq(client, sinceSeq, precomputedScorecard = null) {
    client.replaying = true;
    client.lastSentSeq = sinceSeq;

    const missedBalls = matchService.getBallsSince(client.matchId, sinceSeq);
    const scorecard = precomputedScorecard || matchService.getScorecard(client.matchId);

    for (const ball of missedBalls) {
      if (ball.seq > client.lastSentSeq) {
        client.lastSentSeq = ball.seq;
        safeSend(
          client,
          JSON.stringify({
            type: 'ball',
            seq: ball.seq,
            matchId: ball.matchId,
            replay: true,
            ...ball
          })
        );
      }
    }

    flushBuffer(client);

    safeSend(
      client,
      JSON.stringify({
        type: 'sync_complete',
        matchId: client.matchId,
        since: sinceSeq,
        replayedCount: missedBalls.length,
        lastSeq: client.lastSentSeq,
        scorecard,
        summaries: matchService.getInningsSummaries(client.matchId),
        instanceId: pubsub.instanceId
      })
    );
  }

  function flushBuffer(client) {
    const pending = client.buffer.splice(0, client.buffer.length);
    // Sort buffered ball events by seq while preserving relative order for non-ball events
    const bufferedBalls = pending
      .filter((e) => e.type === 'ball' && typeof e.seq === 'number')
      .sort((a, b) => a.seq - b.seq);
    const otherEvents = pending.filter((e) => e.type !== 'ball');

    for (const ballEvt of bufferedBalls) {
      if (ballEvt.seq > client.lastSentSeq) {
        client.lastSentSeq = ballEvt.seq;
        safeSend(client, JSON.stringify(ballEvt));
      }
    }
    for (const evt of otherEvents) {
      safeSend(client, JSON.stringify(evt));
    }
    client.replaying = false;
  }

  // Handle HTTP upgrade requests specifically for /ws
  const upgradeHandler = (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  server.on('upgrade', upgradeHandler);
  wss.on('connection', handleConnection);

  // Heartbeat keepalive to cull dead connections
  const heartbeat = setInterval(() => {
    for (const set of clientsByMatch.values()) {
      for (const client of set) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  return {
    getClientCount(matchId) {
      if (matchId) return clientsByMatch.get(matchId)?.size || 0;
      let total = 0;
      for (const set of clientsByMatch.values()) total += set.size;
      return total;
    },
    close() {
      clearInterval(heartbeat);
      server.off('upgrade', upgradeHandler);
      for (const unsub of unsubscribers.values()) unsub();
      unsubscribers.clear();
      for (const set of clientsByMatch.values()) {
        for (const client of set) {
          client.ws.close(1001, 'Server shutting down');
        }
      }
      clientsByMatch.clear();
      wss.close();
    }
  };
}
