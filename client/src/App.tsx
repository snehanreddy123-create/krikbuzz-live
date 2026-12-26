import { useCallback, useEffect, useState } from 'react';
import { Bot, MessageSquare, Radio, Target, AlertTriangle } from 'lucide-react';
import {
  api,
  clearAuth,
  getStoredToken,
  getStoredUser,
  loadOfflineSnapshot,
  saveOfflineSnapshot
} from './api';
import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchInfo,
  PredictionBucket,
  PredictionRecord,
  Scorecard,
  User
} from './types';
import { useMatchSocket } from './hooks/useMatchSocket';
import { Header } from './components/Header';
import { Scoreboard } from './components/Scoreboard';
import { BallFeed } from './components/BallFeed';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ChatPanel } from './components/ChatPanel';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { AdminPanel } from './components/AdminPanel';

const MATCH_ID = 'demo';

type MainTab = 'feed' | 'predict' | 'chat' | 'ask';
type SideTab = 'chat' | 'ask';

export default function App() {
  const [user, setUser] = useState<User | null>(() => getStoredUser());
  const [authOpen, setAuthOpen] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);

  const [match, setMatch] = useState<MatchInfo | null>(null);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOfflineCached, setIsOfflineCached] = useState(false);
  const [cachedAt, setCachedAt] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<MainTab>('feed');
  const [sideTab, setSideTab] = useState<SideTab>('chat');
  const [wicketFlash, setWicketFlash] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);

  const mergeBall = useCallback((incoming: BallEvent) => {
    setBalls((prev) => {
      const idx = prev.findIndex((b) => b.seq === incoming.seq);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...prev[idx], ...incoming, commentary: incoming.commentary ?? prev[idx].commentary };
        return next;
      }
      return [incoming, ...prev].sort((a, b) => b.seq - a.seq).slice(0, 120);
    });
  }, []);

  const triggerWicketNotification = useCallback(
    (ball: BallEvent, sc?: Scorecard) => {
      setWicketFlash(true);
      window.setTimeout(() => setWicketFlash(false), 1100);

      if (!alertsEnabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
        return;
      }
      const title = `WICKET! ${ball.dismissedBatter || ball.batter} OUT`;
      const body = `${ball.ballLabel}: ${ball.bowler} strikes (${ball.wicketType}). ${
        sc ? `Score: ${sc.battingCode} ${sc.runs}/${sc.wickets} (${sc.overs})` : ''
      }`;
      try {
        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
          navigator.serviceWorker.ready.then((reg) => {
            reg.showNotification(title, { body, icon: '/icon.svg', tag: `wicket-${ball.seq}` });
          });
        } else {
          new Notification(title, { body, icon: '/icon.svg' });
        }
      } catch {
        // ignore notification errors
      }
    },
    [alertsEnabled]
  );

  // Restore auth session on mount
  useEffect(() => {
    if (!getStoredToken()) return;
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => {
        clearAuth();
        setUser(null);
      });
  }, []);

  // Load initial match state (with offline PWA cache fallback)
  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [matchRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.getMatch(MATCH_ID),
        api.getBalls(MATCH_ID, 0),
        api.getLeaderboard(MATCH_ID),
        api.getChat(MATCH_ID)
      ]);
      const sortedBalls = [...ballsRes.balls].sort((a, b) => b.seq - a.seq).slice(0, 120);
      setMatch(matchRes.match);
      setScorecard(matchRes.scorecard);
      setSummaries(matchRes.summaries);
      setBalls(sortedBalls);
      setLeaderboard(lbRes.leaderboard);
      setMessages(chatRes.messages);
      setIsOfflineCached(false);
      setCachedAt(null);
      saveOfflineSnapshot(MATCH_ID, {
        match: matchRes.match,
        scorecard: matchRes.scorecard,
        summaries: matchRes.summaries,
        balls: sortedBalls.slice(0, 30)
      });
    } catch (err) {
      const cached = loadOfflineSnapshot(MATCH_ID);
      if (cached) {
        setMatch(cached.match);
        setScorecard(cached.scorecard);
        setSummaries(cached.summaries);
        setBalls(cached.balls);
        setIsOfflineCached(true);
        setCachedAt(cached.cachedAt);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to Krikbuzz Live server.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Fetch current user's predictions when signed in
  const refreshMyPredictions = useCallback(async () => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    try {
      const res = await api.getMyPredictions(MATCH_ID);
      setMyPredictions(res.predictions);
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    refreshMyPredictions();
  }, [refreshMyPredictions]);

  // Persist offline scorecard snapshot whenever scorecard updates
  useEffect(() => {
    if (!match || !scorecard || isOfflineCached) return;
    saveOfflineSnapshot(MATCH_ID, {
      match,
      scorecard,
      summaries,
      balls: balls.slice(0, 30)
    });
  }, [match, scorecard, summaries, balls, isOfflineCached]);

  // Real-time WebSocket hub with ordered replay on reconnect
  const { connectionState, lastReplayedCount } = useMatchSocket(MATCH_ID, scorecard?.lastSeq || 0, {
    onScorecard: (sc) => {
      setScorecard(sc);
      setIsOfflineCached(false);
    },
    onBall: (ball, sc, isReplay) => {
      mergeBall(ball);
      if (sc) {
        setScorecard(sc);
        setIsOfflineCached(false);
      }
      if (ball.isWicket && !isReplay) {
        triggerWicketNotification(ball, sc);
      }
    },
    onCommentary: ({ seq, commentary, commentarySource }) => {
      setBalls((prev) =>
        prev.map((b) =>
          b.seq === seq ? { ...b, commentary, commentarySource, commentaryStatus: 'ready' } : b
        )
      );
    },
    onChat: (msg) => {
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg].slice(-120)));
    },
    onLeaderboard: (lb) => {
      setLeaderboard(lb);
      refreshMyPredictions();
    },
    onSummary: (summary) => {
      setSummaries((prev) => {
        const filtered = prev.filter((s) => !(s.cycle === summary.cycle && s.innings === summary.innings));
        return [...filtered, summary].sort((a, b) => a.innings - b.innings);
      });
    },
    onCycleStart: ({ cycle, scorecard: sc }) => {
      setScorecard(sc);
      setSummaries([]);
      setMatch((prev) => (prev ? { ...prev, currentCycle: cycle } : prev));
      refreshMyPredictions();
    },
    onSimulatorState: (paused) => {
      setMatch((prev) => (prev ? { ...prev, simulatorPaused: paused } : prev));
    },
    onSyncComplete: ({ scorecard: sc, summaries: sums }) => {
      if (sc) setScorecard(sc);
      if (sums) setSummaries(sums);
      setIsOfflineCached(false);
    }
  });

  async function handleToggleAlerts() {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      return;
    }
    if (Notification.permission === 'granted') {
      setAlertsEnabled(true);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setAlertsEnabled(true);
    }
  }

  async function handleSubmitPrediction(payload: { innings: number; over: number; bucket: PredictionBucket }) {
    const res = await api.submitPrediction(MATCH_ID, payload);
    setMyPredictions((prev) => [res.prediction, ...prev]);
    const lb = await api.getLeaderboard(MATCH_ID);
    setLeaderboard(lb.leaderboard);
  }

  async function handleSendChat(text: string) {
    const res = await api.sendChat(MATCH_ID, text);
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message].slice(-120)));
  }

  async function handleAsk(question: string) {
    return api.askMatch(MATCH_ID, question);
  }

  async function handleSimulate(payload: Parameters<typeof api.simulate>[1]) {
    const res = await api.simulate(MATCH_ID, payload);
    if (res.scorecard) setScorecard(res.scorecard);
    if (res.match) setMatch(res.match);
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
    setShowAdmin(false);
    setMyPredictions([]);
  }

  const lastSeq = scorecard?.lastSeq ?? balls[0]?.seq ?? 0;

  return (
    <div className="stadium-bg min-h-screen pb-20 lg:pb-10">
      <Header
        user={user}
        connectionState={isOfflineCached ? 'offline' : connectionState}
        lastSeq={lastSeq}
        alertsEnabled={alertsEnabled}
        onToggleAlerts={handleToggleAlerts}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        onOpenAdmin={() => setShowAdmin((v) => !v)}
        showAdminActive={showAdmin}
      />

      <main className="mx-auto max-w-7xl px-3 pt-4 sm:px-6 sm:pt-6">
        {loading ? (
          <div className="space-y-4" role="status" aria-label="Loading live match">
            <div className="h-52 animate-pulse rounded-2xl border border-slate-800 bg-pitch-900/70" />
            <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
              <div className="h-80 animate-pulse rounded-2xl border border-slate-800 bg-pitch-900/70" />
              <div className="hidden h-80 animate-pulse rounded-2xl border border-slate-800 bg-pitch-900/70 lg:block" />
            </div>
          </div>
        ) : loadError || !match || !scorecard ? (
          <div className="mx-auto mt-16 max-w-md rounded-2xl border border-rose-500/30 bg-rose-950/20 p-6 text-center">
            <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-rose-400" />
            <h1 className="text-base font-bold text-white">Couldn&apos;t load live match</h1>
            <p className="mt-1 text-xs text-rose-200/90">{loadError || 'Server unreachable.'}</p>
            <button
              type="button"
              onClick={loadInitialData}
              className="mt-4 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Admin Controls Drawer */}
            {showAdmin && user?.role === 'admin' && (
              <AdminPanel match={match} onSimulate={handleSimulate} />
            )}

            {/* Main Broadcast Grid */}
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_390px] lg:items-start">
              {/* Left Primary Column */}
              <div className="space-y-4">
                <Scoreboard
                  match={match}
                  scorecard={scorecard}
                  wicketFlash={wicketFlash}
                  isOfflineCached={isOfflineCached}
                  cachedAt={cachedAt}
                />

                {/* Desktop Tabs (Feed / Predict) */}
                <div
                  role="tablist"
                  aria-label="Match centre sections"
                  className="hidden items-center gap-1 rounded-xl border border-slate-800 bg-pitch-900/80 p-1 lg:inline-flex"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'feed'}
                    onClick={() => setActiveTab('feed')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
                      activeTab === 'feed'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:bg-pitch-800 hover:text-white'
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    Ball-by-Ball Feed
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'predict'}
                    onClick={() => setActiveTab('predict')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition ${
                      activeTab === 'predict'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:bg-pitch-800 hover:text-white'
                    }`}
                  >
                    <Target className="h-3.5 w-3.5" aria-hidden="true" />
                    Predictions &amp; Leaderboard
                  </button>
                </div>

                {/* Primary Panel Content */}
                <div className="lg:block">
                  {activeTab === 'feed' && (
                    <BallFeed
                      balls={balls}
                      summaries={summaries}
                      lastReplayedCount={lastReplayedCount}
                    />
                  )}
                  {activeTab === 'predict' && (
                    <PredictionsPanel
                      user={user}
                      scorecard={scorecard}
                      leaderboard={leaderboard}
                      myPredictions={myPredictions}
                      onSubmitPrediction={handleSubmitPrediction}
                      onOpenAuth={() => setAuthOpen(true)}
                    />
                  )}
                  {/* Mobile-only Chat & Ask panels */}
                  <div className="lg:hidden">
                    {activeTab === 'chat' && (
                      <ChatPanel
                        user={user}
                        messages={messages}
                        onSendMessage={handleSendChat}
                        onOpenAuth={() => setAuthOpen(true)}
                      />
                    )}
                    {activeTab === 'ask' && <AskPanel onAsk={handleAsk} />}
                  </div>
                </div>
              </div>

              {/* Right Persistent Side Rail (Desktop) */}
              <aside className="hidden space-y-3 lg:sticky lg:top-20 lg:block">
                <div
                  role="tablist"
                  aria-label="Live interaction tools"
                  className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-pitch-900/90 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sideTab === 'chat'}
                    onClick={() => setSideTab('chat')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
                      sideTab === 'chat'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:bg-pitch-800 hover:text-white'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    Fan Chat
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sideTab === 'ask'}
                    onClick={() => setSideTab('ask')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
                      sideTab === 'ask'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-300 hover:bg-pitch-800 hover:text-white'
                    }`}
                  >
                    <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                    Ask AI
                  </button>
                </div>

                {sideTab === 'chat' ? (
                  <ChatPanel
                    user={user}
                    messages={messages}
                    onSendMessage={handleSendChat}
                    onOpenAuth={() => setAuthOpen(true)}
                  />
                ) : (
                  <AskPanel onAsk={handleAsk} />
                )}
              </aside>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile match centre navigation"
        className="safe-pb fixed inset-x-0 bottom-0 z-30 border-t border-slate-800/90 bg-pitch-950/95 px-2 pt-1.5 backdrop-blur-xl lg:hidden"
      >
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { id: 'feed', label: 'Live', icon: Radio },
              { id: 'predict', label: 'Predict', icon: Target },
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'ask', label: 'Ask AI', icon: Bot }
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold transition ${
                  active ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={(u) => setUser(u)}
      />
    </div>
  );
}
