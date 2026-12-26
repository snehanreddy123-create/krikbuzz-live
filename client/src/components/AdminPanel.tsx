import { useState } from 'react';
import { FastForward, Pause, Play, RotateCcw, ShieldCheck } from 'lucide-react';
import type { MatchInfo } from '../types';

interface AdminPanelProps {
  match: MatchInfo;
  onSimulate: (payload: {
    action?: 'step' | 'pause' | 'resume' | 'next_cycle';
    runs?: number;
    extraType?: 'wide' | 'noball' | 'bye' | 'legbye' | null;
    isWicket?: boolean;
    wicketType?: string;
  }) => Promise<void>;
}

export function AdminPanel({ match, onSimulate }: AdminPanelProps) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function run(label: string, payload: Parameters<AdminPanelProps['onSimulate']>[0]) {
    setBusy(true);
    setStatus(null);
    try {
      await onSimulate(payload);
      setStatus(`Executed: ${label}`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Admin action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Admin Simulator Controls"
      className="rounded-2xl border border-sky-500/35 bg-sky-950/20 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-sky-100">Admin Ball Simulator Controls</h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(match.simulatorPaused ? 'Resumed simulator' : 'Paused simulator', {
                action: match.simulatorPaused ? 'resume' : 'pause'
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
          >
            {match.simulatorPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            <span>{match.simulatorPaused ? 'Resume' : 'Pause'}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => run('Started next match cycle', { action: 'next_cycle' })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-pitch-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>New Cycle</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => run('Random delivery', { action: 'step' })}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          <FastForward className="h-3.5 w-3.5" /> Random Ball
        </button>
        {[0, 1, 2, 4, 6].map((r) => (
          <button
            key={r}
            type="button"
            disabled={busy}
            onClick={() => run(`${r} run(s)`, { runs: r })}
            className="rounded-lg border border-slate-700 bg-pitch-950 px-3 py-1.5 font-mono text-xs font-bold text-white transition hover:border-emerald-400/60 disabled:opacity-50"
          >
            {r}
          </button>
        ))}
        <button
          type="button"
          disabled={busy}
          onClick={() => run('Wide ball', { extraType: 'wide', runs: 1 })}
          className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
        >
          WD
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => run('No-ball', { extraType: 'noball', runs: 1 })}
          className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
        >
          NB
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => run('Wicket!', { isWicket: true, wicketType: 'bowled' })}
          className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
        >
          WICKET
        </button>
      </div>

      {status && <p className="mt-2.5 text-[11px] font-medium text-sky-300">{status}</p>}
    </section>
  );
}
