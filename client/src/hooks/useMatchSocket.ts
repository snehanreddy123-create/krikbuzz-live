import { useEffect, useRef, useState, useCallback } from 'react';
import type {
  BallEvent,
  ChatMessage,
  ConnectionState,
  InningsSummary,
  LeaderboardEntry,
  Scorecard
} from '../types';

interface WsCallbacks {
  onScorecard?: (scorecard: Scorecard) => void;
  onBall?: (ball: BallEvent, scorecard?: Scorecard, isReplay?: boolean) => void;
  onCommentary?: (patch: { seq: number; commentary: string; commentarySource: string }) => void;
  onChat?: (message: ChatMessage) => void;
  onLeaderboard?: (leaderboard: LeaderboardEntry[]) => void;
  onSummary?: (summary: InningsSummary) => void;
  onCycleStart?: (data: { cycle: number; lastSeq: number; scorecard: Scorecard }) => void;
  onSimulatorState?: (paused: boolean) => void;
  onSyncComplete?: (data: { replayedCount: number; lastSeq: number; scorecard: Scorecard; summaries: InningsSummary[] }) => void;
}

const LAST_SEQ_PREFIX = 'krikbuzz_last_seq_';

export function useMatchSocket(matchId: string, initialLastSeq: number, callbacks: WsCallbacks) {
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connecting'
  );
  const [lastReplayedCount, setLastReplayedCount] = useState(0);
  const [instanceId, setInstanceId] = useState<string>('');

  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;

  const lastSeqRef = useRef<number>(initialLastSeq);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const disposedRef = useRef(false);

  const updateLastSeq = useCallback(
    (seq: number) => {
      if (seq > lastSeqRef.current) {
        lastSeqRef.current = seq;
        try {
          localStorage.setItem(`${LAST_SEQ_PREFIX}${matchId}`, String(seq));
        } catch {
          // ignore
        }
      }
    },
    [matchId]
  );

  useEffect(() => {
    if (initialLastSeq > lastSeqRef.current) {
      updateLastSeq(initialLastSeq);
    }
  }, [initialLastSeq, updateLastSeq]);

  useEffect(() => {
    disposedRef.current = false;

    function buildWsUrl() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;
      // Always send our latest known seq so the server replays any missed balls in order
      const since = Math.max(0, lastSeqRef.current);
      return `${protocol}//${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
    }

    function clearReconnect() {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    }

    function scheduleReconnect() {
      if (disposedRef.current) return;
      clearReconnect();
      if (!navigator.onLine) {
        setConnectionState('offline');
        return;
      }
      attemptRef.current += 1;
      const delay = Math.min(8000, 700 * Math.pow(1.6, Math.min(attemptRef.current - 1, 5)));
      setConnectionState('reconnecting');
      reconnectTimerRef.current = window.setTimeout(() => {
        connect();
      }, delay);
    }

    function connect() {
      if (disposedRef.current) return;
      clearReconnect();

      if (!navigator.onLine) {
        setConnectionState('offline');
        return;
      }

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }

      const ws = new WebSocket(buildWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposedRef.current) return;
        attemptRef.current = 0;
        setConnectionState('live');
      };

      ws.onmessage = (event) => {
        if (disposedRef.current) return;
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }

        const type = data.type as string;
        if (typeof data.instanceId === 'string') {
          setInstanceId(data.instanceId);
        }

        switch (type) {
          case 'snapshot': {
            const sc = data.scorecard as Scorecard;
            if (sc) {
              updateLastSeq(sc.lastSeq);
              cbRef.current.onScorecard?.(sc);
            }
            break;
          }
          case 'ball': {
            const ball = data as unknown as BallEvent;
            updateLastSeq(ball.seq);
            cbRef.current.onBall?.(ball, data.scorecard as Scorecard | undefined, Boolean(data.replay));
            break;
          }
          case 'commentary': {
            cbRef.current.onCommentary?.({
              seq: Number(data.seq),
              commentary: String(data.commentary || ''),
              commentarySource: String(data.commentarySource || 'grounded-engine')
            });
            break;
          }
          case 'chat': {
            if (data.message) {
              cbRef.current.onChat?.(data.message as ChatMessage);
            }
            break;
          }
          case 'leaderboard': {
            if (Array.isArray(data.leaderboard)) {
              cbRef.current.onLeaderboard?.(data.leaderboard as LeaderboardEntry[]);
            }
            break;
          }
          case 'innings_summary': {
            if (data.summary) {
              cbRef.current.onSummary?.(data.summary as InningsSummary);
            }
            break;
          }
          case 'cycle_start': {
            const sc = data.scorecard as Scorecard;
            if (sc) {
              cbRef.current.onCycleStart?.({
                cycle: Number(data.cycle),
                lastSeq: Number(data.lastSeq || lastSeqRef.current),
                scorecard: sc
              });
            }
            break;
          }
          case 'simulator_state': {
            cbRef.current.onSimulatorState?.(Boolean(data.paused));
            break;
          }
          case 'sync_complete': {
            const replayed = Number(data.replayedCount || 0);
            if (replayed > 0) setLastReplayedCount(replayed);
            const sc = data.scorecard as Scorecard;
            if (sc) {
              updateLastSeq(Number(data.lastSeq || sc.lastSeq || 0));
            }
            cbRef.current.onSyncComplete?.({
              replayedCount: replayed,
              lastSeq: Number(data.lastSeq || 0),
              scorecard: sc,
              summaries: (data.summaries as InningsSummary[]) || []
            });
            break;
          }
        }
      };

      ws.onclose = () => {
        if (disposedRef.current) return;
        scheduleReconnect();
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    }

    const handleOnline = () => {
      attemptRef.current = 0;
      setConnectionState('reconnecting');
      connect();
    };
    const handleOffline = () => {
      clearReconnect();
      setConnectionState('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    connect();

    return () => {
      disposedRef.current = true;
      clearReconnect();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [matchId, updateLastSeq]);

  return {
    connectionState,
    lastSeqRef,
    lastReplayedCount,
    instanceId
  };
}
