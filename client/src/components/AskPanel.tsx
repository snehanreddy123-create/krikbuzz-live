import { useRef, useState } from 'react';
import { Bot, CheckCircle2, Mic, MicOff, Send, ShieldCheck, AlertCircle } from 'lucide-react';
import type { AskResponse } from '../types';

interface AskPanelProps {
  onAsk: (question: string) => Promise<AskResponse>;
}

interface QaItem {
  id: string;
  question: string;
  response: AskResponse;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who is the best bowler?',
  'What is the current run rate?',
  'How many sixes so far?',
  'What is the weather forecast?'
];

type SpeechRecognitionCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

export function AskPanel({ onAsk }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);

  async function ask(qText: string) {
    const clean = qText.trim();
    if (!clean || loading) return;
    setLoading(true);
    setError(null);
    setVoiceNote(null);
    try {
      const response = await onAsk(clean);
      setHistory((prev) => [{ id: crypto.randomUUID(), question: clean, response }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to answer right now.');
    } finally {
      setLoading(false);
    }
  }

  function toggleVoice() {
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceNote('Voice input is not supported in this browser. Please type your question.');
      return;
    }

    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      recRef.current = rec;
      setVoiceNote('Listening… ask about the score, top scorer, or bowlers.');
      setListening(true);

      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        setListening(false);
        if (transcript.trim()) {
          setQuestion(transcript);
          setVoiceNote(`Heard: "${transcript}"`);
          ask(transcript);
        }
      };
      rec.onerror = () => {
        setListening(false);
        setVoiceNote('Could not capture voice audio. Check mic permission.');
      };
      rec.onend = () => {
        setListening(false);
      };
      rec.start();
    } catch {
      setListening(false);
      setVoiceNote('Microphone could not start.');
    }
  }

  return (
    <section
      aria-label="Ask the Match AI"
      className="flex h-[540px] flex-col overflow-hidden rounded-2xl border border-slate-800 bg-pitch-900/90"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-white">Ask the Match</h2>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          Fact-Grounded
        </span>
      </div>

      {/* Answer History */}
      <div className="thin-scroll flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {history.length === 0 ? (
          <div className="space-y-3 py-4">
            <p className="text-center text-xs leading-relaxed text-slate-400">
              Ask any question about this live match. Every number is computed from stored ball data — I never invent stats, and I refuse what the data can&apos;t answer.
            </p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => ask(s)}
                  className="rounded-full border border-slate-700/80 bg-pitch-950 px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-400/50 hover:bg-sky-500/10 hover:text-sky-200"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          history.map((item) => (
            <article
              key={item.id}
              className="space-y-2 rounded-xl border border-slate-800/90 bg-pitch-950/70 p-3 text-xs"
            >
              <div className="font-semibold text-slate-300">“{item.question}”</div>
              <div
                className={`rounded-lg border px-3 py-2 leading-relaxed ${
                  item.response.refused
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
                    : 'border-sky-500/25 bg-sky-500/10 text-slate-100'
                }`}
              >
                <p>{item.response.answer}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] opacity-80">
                  {item.response.refused ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                      <AlertCircle className="h-3 w-3" aria-hidden="true" />
                      Refused · Out of stored data
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Grounded in DB
                    </span>
                  )}
                  <span className="font-mono text-slate-400">{item.response.sources.join(', ')}</span>
                </div>
              </div>
            </article>
          ))
        )}
      </div>

      {/* Voice / Error Status */}
      {(voiceNote || error) && (
        <div
          role="status"
          aria-live="polite"
          className={`mx-3 mb-2 rounded-lg border px-3 py-1.5 text-[11px] ${
            error
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              : 'border-sky-500/30 bg-sky-500/10 text-sky-200'
          }`}
        >
          {error || voiceNote}
        </div>
      )}

      {/* Input Row with Voice Mic Button */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="border-t border-slate-800/80 bg-pitch-950/70 p-2.5"
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleVoice}
            aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
            aria-pressed={listening}
            title="Voice Ask the match"
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
              listening
                ? 'animate-pulse border-rose-400 bg-rose-500/20 text-rose-200'
                : 'border-slate-700/80 bg-pitch-900 text-slate-300 hover:border-sky-400/50 hover:text-sky-200'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
          </button>

          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-match-input"
            type="text"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Who is the top scorer?"
            className="h-10 flex-1 rounded-xl border border-slate-700/80 bg-pitch-900 px-3 text-xs text-white placeholder-slate-500 focus:border-sky-500"
          />

          <button
            type="submit"
            disabled={loading || !question.trim()}
            aria-label="Ask question"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500 text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </section>
  );
}
