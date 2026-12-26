import { Sparkles, Trophy, Radio } from 'lucide-react';
import type { BallEvent, InningsSummary } from '../types';
import { chipClasses } from './Scoreboard';

interface BallFeedProps {
  balls: BallEvent[];
  summaries: InningsSummary[];
  lastReplayedCount: number;
}

function ballChipText(ball: BallEvent) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.runsExtras > 1 ? `${ball.runsExtras}wd` : 'WD';
  if (ball.extraType === 'noball') return ball.totalRuns > 1 ? `${ball.totalRuns}nb` : 'NB';
  if (ball.extraType === 'bye') return `${ball.runsExtras}b`;
  if (ball.extraType === 'legbye') return `${ball.runsExtras}lb`;
  if (ball.totalRuns === 0) return '•';
  return String(ball.totalRuns);
}

export function BallFeed({ balls, summaries, lastReplayedCount }: BallFeedProps) {
  return (
    <div className="space-y-3">
      {/* Reconnect catch-up confirmation */}
      {lastReplayedCount > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs font-medium text-sky-200"
        >
          <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Caught up {lastReplayedCount} missed ball{lastReplayedCount === 1 ? '' : 's'} in sequence with zero gaps.
          </span>
        </div>
      )}

      {/* G2: Innings Summaries (3 Grounded Highlights) */}
      {summaries.map((sum) => (
        <article
          key={sum.id}
          className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-500/10 via-pitch-900 to-pitch-900 p-4"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h3 className="text-sm font-bold text-amber-100">
                Innings {sum.innings} Summary · {sum.battingTeam} {sum.runs}/{sum.wickets} ({sum.overs})
              </h3>
            </div>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
              3 Highlights
            </span>
          </div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-slate-200">
            {sum.highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
                <span>{h}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}

      {/* Ball-by-ball Stream */}
      {balls.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-pitch-900/70 px-4 py-12 text-center">
          <div className="mx-auto mb-2 h-8 w-8 animate-pulse rounded-full bg-slate-800" />
          <p className="text-sm font-semibold text-slate-300">Waiting for the next delivery…</p>
          <p className="mt-1 text-xs text-slate-500">Live balls appear here within 1 second via WebSocket.</p>
        </div>
      ) : (
        <div className="space-y-2" role="feed" aria-label="Ball by ball commentary feed">
          {balls.map((ball, index) => {
            const label = ballChipText(ball);
            const isNewest = index === 0;
            const prev = balls[index - 1];
            const showCycleBanner = prev && prev.cycle !== ball.cycle;

            return (
              <div key={`${ball.matchId}-${ball.seq}`}>
                {showCycleBanner && (
                  <div className="my-3 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <span className="h-px flex-1 bg-slate-800" />
                    <span>Previous Cycle #{ball.cycle}</span>
                    <span className="h-px flex-1 bg-slate-800" />
                  </div>
                )}

                <article
                  className={`rounded-xl border p-3 transition sm:p-3.5 ${
                    isNewest ? 'animate-ball-pop' : ''
                  } ${
                    ball.isWicket
                      ? 'border-rose-500/40 bg-rose-950/20'
                      : ball.runsBatter === 6
                        ? 'border-amber-500/35 bg-amber-950/15'
                        : ball.runsBatter === 4
                          ? 'border-emerald-500/30 bg-emerald-950/15'
                          : 'border-slate-800/80 bg-pitch-900/80'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Outcome Badge */}
                    <div className="flex flex-col items-center gap-1">
                      <span
                        className={`inline-flex h-9 min-w-[38px] items-center justify-center rounded-xl border px-1.5 font-mono text-sm tabular-nums ${chipClasses(
                          label,
                          ball.isWicket,
                          ball.extraType
                        )}`}
                      >
                        {label}
                      </span>
                      <span className="font-mono text-[10px] font-semibold text-slate-400 tabular-nums">
                        {ball.ballLabel}
                      </span>
                    </div>

                    {/* Details + Non-blocking AI Commentary */}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold text-slate-100">
                          {ball.bowler} <span className="font-normal text-slate-400">to</span> {ball.batter}
                          {ball.isWicket && (
                            <span className="ml-2 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-rose-300">
                              Out · {ball.wicketType}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                          seq #{ball.seq} · Inn {ball.innings}
                        </span>
                      </div>

                      {ball.commentary ? (
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-300 sm:text-[13px]">
                          {ball.commentary}
                        </p>
                      ) : (
                        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
                          <Sparkles className="h-3 w-3 animate-pulse text-emerald-400" aria-hidden="true" />
                          <span>Generating grounded commentary…</span>
                        </div>
                      )}

                      {ball.commentary && (
                        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-500">
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-400/80">
                            <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                            {ball.commentarySource?.startsWith('llm:') ? 'AI commentary' : 'Grounded commentary'}
                          </span>
                          {ball.shotZone && <span>· {ball.shotZone}</span>}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
