import { Bell, BellOff, LogOut, ShieldCheck, User as UserIcon, Wifi, WifiOff, RefreshCw } from 'lucide-react';
import type { ConnectionState, User } from '../types';

interface HeaderProps {
  user: User | null;
  connectionState: ConnectionState;
  lastSeq: number;
  alertsEnabled: boolean;
  onToggleAlerts: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
  onOpenAdmin: () => void;
  showAdminActive: boolean;
}

export function Header({
  user,
  connectionState,
  lastSeq,
  alertsEnabled,
  onToggleAlerts,
  onOpenAuth,
  onLogout,
  onOpenAdmin,
  showAdminActive
}: HeaderProps) {
  const statusConfig = {
    live: {
      dot: 'bg-emerald-400 animate-live-dot',
      pill: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      label: `LIVE · #${lastSeq}`,
      icon: <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
    },
    connecting: {
      dot: 'bg-amber-400 animate-pulse',
      pill: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      label: 'Connecting',
      icon: <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
    },
    reconnecting: {
      dot: 'bg-amber-400 animate-pulse',
      pill: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      label: 'Syncing…',
      icon: <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
    },
    offline: {
      dot: 'bg-rose-400',
      pill: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
      label: 'Offline',
      icon: <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
    }
  }[connectionState];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-pitch-950/85 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:px-6">
        {/* Brand */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/20 to-pitch-850 shadow-glow">
            <img src="/icon.svg" alt="" className="h-7 w-7" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-extrabold tracking-tight text-white sm:text-base">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </span>
            </div>
            <p className="hidden text-[11px] font-medium text-slate-400 sm:block">
              Real-Time Match Centre · AI Grounded
            </p>
          </div>
        </div>

        {/* Status & Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2.5">
          <div
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums sm:text-xs ${statusConfig.pill}`}
          >
            <span className={`h-2 w-2 rounded-full ${statusConfig.dot}`} aria-hidden="true" />
            <span className="hidden sm:inline">{statusConfig.icon}</span>
            <span>{statusConfig.label}</span>
          </div>

          <button
            type="button"
            onClick={onToggleAlerts}
            aria-pressed={alertsEnabled}
            title={alertsEnabled ? 'Wicket push alerts enabled' : 'Enable wicket push alerts'}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full border transition sm:h-9 sm:w-auto sm:gap-1.5 sm:px-3 ${
              alertsEnabled
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-slate-700/80 bg-pitch-850 text-slate-400 hover:border-slate-600 hover:text-slate-200'
            }`}
          >
            {alertsEnabled ? (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="sr-only sm:not-sr-only sm:text-xs sm:font-semibold">Alerts</span>
          </button>

          {user?.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              aria-pressed={showAdminActive}
              className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition sm:h-9 sm:px-3 ${
                showAdminActive
                  ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                  : 'border-sky-500/30 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Admin</span>
            </button>
          )}

          {user ? (
            <div className="flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-pitch-850 py-1 pl-2.5 pr-1">
              <span className="hidden max-w-[110px] truncate text-xs font-semibold text-slate-200 sm:inline">
                {user.name}
              </span>
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/20 text-[11px] font-bold uppercase text-emerald-300 sm:hidden">
                {user.name.slice(0, 1)}
              </span>
              <button
                type="button"
                onClick={onLogout}
                title="Log out"
                aria-label="Log out"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-500 px-3 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 sm:h-9 sm:px-4"
            >
              <UserIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign in</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
