import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, MessageSquare, Send, ShieldAlert } from 'lucide-react';
import type { ChatMessage, User } from '../types';
import { ApiError } from '../api';

interface ChatPanelProps {
  user: User | null;
  messages: ChatMessage[];
  onSendMessage: (text: string) => Promise<void>;
  onOpenAuth: () => void;
}

const QUICK_CHEERS = ['What a shot! 🔥', 'Come on bowlers!', 'Massive over incoming', 'Wicket time!'];

export function ChatPanel({ user, messages, onSendMessage, onOpenAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ status?: number; message: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  async function submit(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (!user) {
      onOpenAuth();
      return;
    }
    setSending(true);
    setErrorBanner(null);
    try {
      await onSendMessage(trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorBanner({ status: err.status, message: err.message });
      } else {
        setErrorBanner({ message: 'Failed to send message.' });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-label="Live Fan Chat"
      className="flex h-[540px] flex-col overflow-hidden rounded-2xl border border-slate-800 bg-pitch-900/90"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-white">Fan Chat</h2>
        </div>
        <span className="rounded-full border border-slate-700/80 bg-pitch-950 px-2 py-0.5 text-[10px] font-semibold text-slate-400">
          AI Moderated · 5/10s
        </span>
      </div>

      {/* Messages */}
      <div className="thin-scroll flex-1 space-y-2.5 overflow-y-auto px-3 py-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500">
            Quiet stadium so far. Drop the first cheer!
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user?.id === m.userId;
            return (
              <div
                key={m.id}
                className={`rounded-xl border px-3 py-2 text-xs ${
                  m.userRole === 'admin'
                    ? 'border-sky-500/30 bg-sky-500/10'
                    : isMine
                      ? 'border-emerald-500/25 bg-emerald-500/10'
                      : 'border-slate-800/80 bg-pitch-950/70'
                }`}
              >
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-bold ${
                        m.userRole === 'admin'
                          ? 'text-sky-300'
                          : isMine
                            ? 'text-emerald-300'
                            : 'text-slate-200'
                      }`}
                    >
                      {m.userName}
                    </span>
                    {m.userRole === 'admin' && (
                      <span className="rounded bg-sky-500/20 px-1 py-0.2 text-[9px] font-bold uppercase text-sky-300">
                        Admin
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="break-words leading-relaxed text-slate-200">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Moderation / Rate Limit Alert */}
      {errorBanner && (
        <div
          role="alert"
          className={`mx-3 mb-2 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
            errorBanner.status === 422
              ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
              : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          }`}
        >
          {errorBanner.status === 422 ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          )}
          <span>{errorBanner.message}</span>
        </div>
      )}

      {/* Quick Reactions */}
      {user && (
        <div className="flex gap-1.5 overflow-x-auto px-3 pb-2 thin-scroll">
          {QUICK_CHEERS.map((cheer) => (
            <button
              key={cheer}
              type="button"
              disabled={sending}
              onClick={() => submit(cheer)}
              className="shrink-0 rounded-full border border-slate-700/80 bg-pitch-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-200 disabled:opacity-50"
            >
              {cheer}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
        className="border-t border-slate-800/80 bg-pitch-950/70 p-2.5"
      >
        {user ? (
          <div className="flex items-center gap-2">
            <label htmlFor="fan-chat-input" className="sr-only">
              Send a fan chat message
            </label>
            <input
              id="fan-chat-input"
              type="text"
              maxLength={400}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="React to the match…"
              className="h-10 flex-1 rounded-xl border border-slate-700/80 bg-pitch-900 px-3 text-xs text-white placeholder-slate-500 focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send message"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 py-2.5 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/20"
          >
            Sign in to join the fan chat
          </button>
        )}
      </form>
    </section>
  );
}
