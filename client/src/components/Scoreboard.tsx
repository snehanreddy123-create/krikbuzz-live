import { useState } from 'react';
import { ChevronDown, ChevronUp, MapPin, Pause, Trophy, Zap } from 'lucide-react';
import type { MatchInfo, Scorecard } from '../types';

interface ScoreboardProps {
  match: MatchInfo;
  scorecard: Scorecard;
  wicketFlash: boolean;
  isOfflineCached: boolean;
  cachedAt: string | null;
}

export function chipClasses(label: string, isWicket: boolean, extraType: string | null) {
  if (isWicket) return 'border-rose-500/60 bg-rose-500/20 text-rose-200 font-bold';
  if (label === '6') return 'border-amber-400/60 bg-amber-500/20 text-amber-200 font-bold';
  if (label === '4') return 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 font-bold';
  if (extraType === 'wide' || extraType === 'noball')
    return 'border-sky-500/50 bg-sky-500/15 text-sky-200 font-semibold';
  if (label === '•') return 'border-slate-700 bg-slate-800/70 text-slate-400';
  return 'border-slate-700 bg-pitch-800 text-slate-100 font-semibold';
}

export function Scoreboard({ match, scorecard, wicketFlash, isOfflineCached, cachedAt }: ScoreboardProps) {
  const [showFullCard, setShowFullCard] = useState(false);
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(scorecard.activeInnings === 2 ? 2 : 1);

  const activeInn = scorecard.activeInnings === 1 ? scorecard.innings1 : scorecard.innings2;
  const striker = activeInn.batters.find((b) => b.isStriker);
  const nonStriker = activeInn.batters.find((b) => b.isNonStriker);
  const bowler = activeInn.bowlers.find((b) => b.isCurrent) || activeInn.bowlers[activeInn.bowlers.length - 1];

  const cardInn = selectedInnings === 1 ? scorecard.innings1 : scorecard.innings2;

  return (
    <section
      aria-label="Live Match Scoreboard"
      className={`overflow-hidden rounded-2xl border bg-gradient-to-br from-pitch-850 via-pitch-900 to-pitch-950 shadow-card transition-colors ${
        wicketFlash ? 'animate-wicket-flash border-rose-500/70' : 'border-slate-800/90'
      }`}
    >
      {/* Top Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 px-4 py-2.5 text-[11px] sm:px-5">
        <div className="flex flex-wrap items-center gap-2 text-slate-300">
          <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-bold uppercase tracking-wider text-emerald-300">
            {match.format}
          </span>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <MapPin className="h-3 w-3" aria-hidden="true" />
            {match.venue}
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
          {match.simulatorPaused && (
            <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
              <Pause className="h-3 w-3" aria-hidden="true" /> Paused
            </span>
          )}
          <span>Cycle {scorecard.cycle}</span>
          <span>·</span>
          <span>Inn {scorecard.activeInnings}/2</span>
        </div>
      </div>

      {/* Offline Cached Banner */}
      {isOfflineCached && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200 sm:px-5"
        >
          <span>Offline mode — showing cached scorecard</span>
          {cachedAt && <span className="font-mono text-[11px] opacity-80">{new Date(cachedAt).toLocaleTimeString()}</span>}
        </div>
      )}

      {/* Main Live Score Hero */}
      <div className="px-4 py-4 sm:px-5 sm:py-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              {/* Team Badge */}
              <div
                className="flex h-10 w-10 items-center justify-center rounded-xl text-xs font-extrabold tracking-tight text-white shadow-inner sm:h-11 sm:w-11 sm:text-sm"
                style={{
                  backgroundColor: scorecard.activeInnings === 1 ? match.teamAColor : match.teamBColor
                }}
              >
                {scorecard.battingCode}
              </div>

              <div className="min-w-0">
                <div className="flex items-baseline gap-2.5">
                  <span className="text-sm font-bold uppercase tracking-wider text-slate-400">
                    {scorecard.battingTeam}
                  </span>
                  {scorecard.activeInnings === 2 && (
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      vs {match.teamACode} {scorecard.innings1.runs}/{scorecard.innings1.wickets} ({scorecard.innings1.overs})
                    </span>
                  )}
                </div>

                {/* Live Score Value */}
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5" aria-live="polite" aria-atomic="true">
                  <span className="font-mono text-4xl font-bold tracking-tight text-white tabular-nums sm:text-5xl">
                    {scorecard.runs}/{scorecard.wickets}
                  </span>
                  <span className="font-mono text-base font-medium text-slate-300 tabular-nums sm:text-lg">
                    ({scorecard.overs} / {scorecard.oversPerInnings}.0 ov)
                  </span>
                </div>
              </div>
            </div>

            {/* Equation / Result Pill */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {scorecard.isCycleComplete && scorecard.resultText ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-200">
                  <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                  {scorecard.resultText}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-200">
                  <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                  {scorecard.equationText}
                </span>
              )}
            </div>
          </div>

          {/* Right Key Rates */}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-1 sm:gap-2 sm:text-right">
            <div className="rounded-xl border border-slate-800/80 bg-pitch-950/60 px-3 py-2 sm:min-w-[110px]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">CRR</div>
              <div className="font-mono text-base font-bold text-white tabular-nums sm:text-lg">
                {scorecard.runRate.toFixed(2)}
              </div>
            </div>
            {scorecard.target !== null ? (
              <>
                <div className="rounded-xl border border-slate-800/80 bg-pitch-950/60 px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Target</div>
                  <div className="font-mono text-base font-bold text-amber-300 tabular-nums sm:text-lg">
                    {scorecard.target}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800/80 bg-pitch-950/60 px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">RRR</div>
                  <div className="font-mono text-base font-bold text-sky-300 tabular-nums sm:text-lg">
                    {scorecard.requiredRunRate !== null ? scorecard.requiredRunRate.toFixed(2) : '—'}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl border border-slate-800/80 bg-pitch-950/60 px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">4s / 6s</div>
                  <div className="font-mono text-base font-bold text-emerald-300 tabular-nums sm:text-lg">
                    {activeInn.fours}/{activeInn.sixes}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800/80 bg-pitch-950/60 px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">P&apos;ship</div>
                  <div className="font-mono text-base font-bold text-slate-100 tabular-nums sm:text-lg">
                    {activeInn.partnership.runs}
                    <span className="text-xs font-normal text-slate-400">({activeInn.partnership.balls})</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* This Over Strip */}
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-800/80 bg-pitch-950/70 px-3 py-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Over {scorecard.currentOver}
          </span>
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Deliveries in current over">
            {scorecard.currentOverBalls.length === 0 ? (
              <span className="text-xs text-slate-500">Waiting for first ball…</span>
            ) : (
              scorecard.currentOverBalls.map((b) => (
                <span
                  key={b.seq}
                  className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-lg border px-1.5 font-mono text-xs tabular-nums ${chipClasses(
                    b.label,
                    b.isWicket,
                    b.extraType
                  )}`}
                >
                  {b.label}
                </span>
              ))
            )}
          </div>
        </div>

        {/* Crease Strip */}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800/70 bg-pitch-950/50 px-3 py-2.5 text-xs">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">At the Crease</div>
            <div className="space-y-1">
              {striker ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    {striker.name} <span className="text-emerald-400" aria-label="on strike">★</span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-200">
                    <strong>{striker.runs}</strong>
                    <span className="text-slate-400">({striker.balls})</span>
                    <span className="ml-2 text-[11px] text-slate-400">SR {striker.strikeRate}</span>
                  </span>
                </div>
              ) : (
                <div className="text-slate-500">Innings break</div>
              )}
              {nonStriker && (
                <div className="flex items-center justify-between gap-2 text-slate-300">
                  <span>{nonStriker.name}</span>
                  <span className="font-mono tabular-nums">
                    {nonStriker.runs}
                    <span className="text-slate-400">({nonStriker.balls})</span>
                    <span className="ml-2 text-[11px] text-slate-500">SR {nonStriker.strikeRate}</span>
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/70 bg-pitch-950/50 px-3 py-2.5 text-xs">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Current Bowler</div>
            {bowler ? (
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{bowler.name}</span>
                <span className="font-mono tabular-nums text-slate-200">
                  <strong>
                    {bowler.wickets}/{bowler.runs}
                  </strong>
                  <span className="text-slate-400"> ({bowler.overs})</span>
                  <span className="ml-2 text-[11px] text-slate-400">Eco {bowler.economy}</span>
                </span>
              </div>
            ) : (
              <div className="text-slate-500">Waiting for delivery…</div>
            )}
            <div className="mt-1.5 flex items-center gap-3 text-[11px] text-slate-400 tabular-nums">
              <span>Extras: {activeInn.extras.total}</span>
              <span>
                (W {activeInn.extras.wides}, NB {activeInn.extras.noballs}, LB {activeInn.extras.legbyes})
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Expandable Full Scorecard Toggle */}
      <button
        type="button"
        onClick={() => {
          setSelectedInnings(scorecard.activeInnings === 2 ? 2 : 1);
          setShowFullCard((v) => !v);
        }}
        aria-expanded={showFullCard}
        className="flex w-full items-center justify-center gap-1.5 border-t border-slate-800/80 bg-pitch-950/40 py-2 text-xs font-semibold text-slate-300 transition hover:bg-pitch-800/60 hover:text-white"
      >
        <span>{showFullCard ? 'Hide Full Scorecard' : 'View Full Scorecard'}</span>
        {showFullCard ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>

      {showFullCard && (
        <div className="border-t border-slate-800/80 bg-pitch-950/60 p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            {[1, 2].map((num) => {
              const inn = num === 1 ? scorecard.innings1 : scorecard.innings2;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => setSelectedInnings(num as 1 | 2)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                    selectedInnings === num
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-800 bg-pitch-900 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {inn.battingCode} {inn.runs}/{inn.wickets} ({inn.overs})
                </button>
              );
            })}
          </div>

          {cardInn.batters.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-500">Innings hasn&apos;t started yet.</p>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="pb-2 pr-3">Batter</th>
                      <th className="pb-2 text-right">R</th>
                      <th className="pb-2 text-right">B</th>
                      <th className="pb-2 text-right">4s</th>
                      <th className="pb-2 text-right">6s</th>
                      <th className="pb-2 text-right">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {cardInn.batters.map((b) => (
                      <tr key={b.name}>
                        <td className="py-2 pr-3">
                          <div className={`font-semibold ${b.out ? 'text-slate-300' : 'text-white'}`}>
                            {b.name} {b.isStriker && <span className="text-emerald-400">★</span>}
                          </div>
                          <div className="text-[11px] text-slate-500">{b.dismissal}</div>
                        </td>
                        <td className="py-2 text-right font-mono font-bold text-white tabular-nums">{b.runs}</td>
                        <td className="py-2 text-right font-mono text-slate-300 tabular-nums">{b.balls}</td>
                        <td className="py-2 text-right font-mono text-slate-400 tabular-nums">{b.fours}</td>
                        <td className="py-2 text-right font-mono text-slate-400 tabular-nums">{b.sixes}</td>
                        <td className="py-2 text-right font-mono text-slate-300 tabular-nums">{b.strikeRate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="pb-2 pr-3">Bowler</th>
                      <th className="pb-2 text-right">O</th>
                      <th className="pb-2 text-right">R</th>
                      <th className="pb-2 text-right">W</th>
                      <th className="pb-2 text-right">Eco</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {cardInn.bowlers.map((bw) => (
                      <tr key={bw.name}>
                        <td className="py-2 pr-3 font-semibold text-slate-200">{bw.name}</td>
                        <td className="py-2 text-right font-mono text-slate-300 tabular-nums">{bw.overs}</td>
                        <td className="py-2 text-right font-mono text-slate-300 tabular-nums">{bw.runs}</td>
                        <td className="py-2 text-right font-mono font-bold text-rose-300 tabular-nums">{bw.wickets}</td>
                        <td className="py-2 text-right font-mono text-slate-300 tabular-nums">{bw.economy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
