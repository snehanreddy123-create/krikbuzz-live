import { useState } from 'react';
import { Award, CheckCircle2, Clock, Lock, Target, Trophy } from 'lucide-react';
import type { LeaderboardEntry, PredictionBucket, PredictionRecord, Scorecard, User } from '../types';

interface PredictionsPanelProps {
  user: User | null;
  scorecard: Scorecard;
  leaderboard: LeaderboardEntry[];
  myPredictions: PredictionRecord[];
  onSubmitPrediction: (payload: { innings: number; over: number; bucket: PredictionBucket }) => Promise<void>;
  onOpenAuth: () => void;
}

const BUCKET_OPTIONS: { value: PredictionBucket; label: string; hint: string }[] = [
  { value: '0-5', label: '0 – 5', hint: 'Tight over' },
  { value: '6-10', label: '6 – 10', hint: 'Steady flow' },
  { value: '11+', label: '11+', hint: 'Big hitting' }
];

export function PredictionsPanel({
  user,
  scorecard,
  leaderboard,
  myPredictions,
  onSubmitPrediction,
  onOpenAuth
}: PredictionsPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const target = scorecard.nextPredictable;
  const existingForTarget = target
    ? myPredictions.find(
        (p) => p.cycle === scorecard.cycle && p.innings === target.innings && p.over === target.over
      )
    : undefined;

  async function handlePick(bucket: PredictionBucket) {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!target) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await onSubmitPrediction({ innings: target.innings, over: target.over, bucket });
      setFeedback({
        kind: 'ok',
        text: `Locked in "${bucket}" runs for Innings ${target.innings}, Over ${target.over}.`
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not submit prediction.'
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Next Over Predictor Card */}
      <section className="rounded-2xl border border-slate-800 bg-pitch-900/90 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-white sm:text-base">
              <Target className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              Predict Next Over Runs
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              <strong className="text-emerald-300">10 pts</strong> exact bucket ·{' '}
              <strong className="text-amber-300">3 pts</strong> adjacent bucket · One pick per over
            </p>
          </div>
          {target ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Inn {target.innings} · Over {target.over}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-300">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Locked
            </span>
          )}
        </div>

        {!target ? (
          <div className="mt-4 rounded-xl border border-slate-800 bg-pitch-950/60 px-4 py-4 text-center text-xs text-slate-400">
            All overs in this cycle are underway or finished. Next cycle opens shortly!
          </div>
        ) : existingForTarget ? (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3">
            <div className="flex items-center gap-2.5 text-xs text-emerald-100">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
              <div>
                <div className="font-bold">Prediction locked: {existingForTarget.bucket} runs</div>
                <div className="text-[11px] text-emerald-300/80">
                  For Innings {target.innings}, Over {target.over}. Points score automatically when the over ends.
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <div className="grid grid-cols-3 gap-2.5">
              {BUCKET_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={submitting}
                  onClick={() => handlePick(opt.value)}
                  className="group flex flex-col items-center justify-center rounded-xl border border-slate-700/80 bg-pitch-950/80 px-2 py-3.5 text-center transition hover:border-emerald-400/70 hover:bg-emerald-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="font-mono text-base font-extrabold text-white group-hover:text-emerald-300 sm:text-lg">
                    {opt.label}
                  </span>
                  <span className="mt-0.5 text-[11px] font-medium text-slate-400">{opt.hint}</span>
                </button>
              ))}
            </div>
            {!user && (
              <p className="mt-2.5 text-center text-xs text-slate-400">
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="font-semibold text-emerald-400 underline underline-offset-2 hover:text-emerald-300"
                >
                  Sign in
                </button>{' '}
                to lock in your prediction and climb the leaderboard.
              </p>
            )}
          </div>
        )}

        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.kind === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      {/* Live Leaderboard */}
      <section className="rounded-2xl border border-slate-800 bg-pitch-900/90 p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-white sm:text-base">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
            Live Leaderboard
          </h2>
          <span className="text-[11px] font-medium text-slate-400">{leaderboard.length} players</span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center text-xs text-slate-500">
            No predictions yet — be the first to predict an over and claim #1!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="pb-2 pr-2">#</th>
                  <th className="pb-2 pr-2">Fan</th>
                  <th className="pb-2 text-right">Exact</th>
                  <th className="pb-2 text-right">Close</th>
                  <th className="pb-2 text-right">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {leaderboard.map((row) => {
                  const isMe = user?.id === row.userId;
                  return (
                    <tr key={row.userId} className={isMe ? 'bg-emerald-500/5' : ''}>
                      <td className="py-2.5 pr-2 font-mono font-bold tabular-nums">
                        {row.rank === 1 ? (
                          <span className="text-amber-400">1</span>
                        ) : row.rank === 2 ? (
                          <span className="text-slate-200">2</span>
                        ) : row.rank === 3 ? (
                          <span className="text-amber-600">3</span>
                        ) : (
                          <span className="text-slate-500">{row.rank}</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-2 font-semibold text-slate-100">
                        {row.name}
                        {isMe && (
                          <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            You
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right font-mono text-emerald-300 tabular-nums">{row.exactHits}</td>
                      <td className="py-2.5 text-right font-mono text-amber-300 tabular-nums">{row.closeHits}</td>
                      <td className="py-2.5 text-right font-mono text-sm font-extrabold text-white tabular-nums">
                        {row.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Personal History */}
      {user && myPredictions.length > 0 && (
        <section className="rounded-2xl border border-slate-800 bg-pitch-900/90 p-4 sm:p-5">
          <h3 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Award className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            Your Recent Picks
          </h3>
          <div className="space-y-2">
            {myPredictions.slice(0, 6).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-pitch-950/60 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-200">
                    C{p.cycle} · Inn {p.innings} Ov {p.over}
                  </span>
                  <span className="ml-2 text-slate-400">
                    Picked <strong className="text-white">{p.bucket}</strong>
                  </span>
                </div>
                {p.status === 'pending' ? (
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                    Pending
                  </span>
                ) : (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                      p.points === 10
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : p.points === 3
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    Actual {p.actualRuns} ({p.actualBucket}) · +{p.points} pts
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
