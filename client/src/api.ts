import type {
  AskResponse,
  BallEvent,
  ChatMessage,
  HealthInfo,
  InningsSummary,
  LeaderboardEntry,
  MatchInfo,
  PredictionBucket,
  PredictionRecord,
  Scorecard,
  User
} from './types';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const CACHE_PREFIX = 'krikbuzz_cache_';

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function storeAuth(token: string, user: User) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
}

export function clearAuth() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
}

export function saveOfflineSnapshot(matchId: string, payload: { match: MatchInfo; scorecard: Scorecard; summaries: InningsSummary[]; balls: BallEvent[] }) {
  try {
    localStorage.setItem(
      `${CACHE_PREFIX}${matchId}`,
      JSON.stringify({ ...payload, cachedAt: new Date().toISOString() })
    );
  } catch {
    // quota full
  }
}

export function loadOfflineSnapshot(matchId: string): {
  match: MatchInfo;
  scorecard: Scorecard;
  summaries: InningsSummary[];
  balls: BallEvent[];
  cachedAt: string;
} | null {
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${matchId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...options, headers });
  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    // ignore empty body
  }

  if (!res.ok) {
    const msg = typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, body);
  }
  return body as T;
}

export const api = {
  health: () => request<HealthInfo>('/api/health'),

  signup: (payload: { name: string; email: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  me: () => request<{ user: User }>('/api/auth/me'),

  getMatches: () => request<{ matches: MatchInfo[] }>('/api/matches'),

  getMatch: (matchId: string) =>
    request<{ match: MatchInfo; scorecard: Scorecard; summaries: InningsSummary[]; wsClients: number }>(
      `/api/matches/${encodeURIComponent(matchId)}`
    ),

  getBalls: (matchId: string, since = 0) =>
    request<{ balls: BallEvent[]; since: number; lastSeq: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    ),

  submitPrediction: (matchId: string, payload: { innings: number; over: number; bucket: PredictionBucket }) =>
    request<{ prediction: PredictionRecord }>(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  getMyPredictions: (matchId: string) =>
    request<{ predictions: PredictionRecord[] }>(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`),

  getLeaderboard: (matchId: string) =>
    request<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),

  getChat: (matchId: string) =>
    request<{ messages: ChatMessage[] }>(`/api/matches/${encodeURIComponent(matchId)}/chat`),

  sendChat: (matchId: string, text: string) =>
    request<{ message: ChatMessage }>(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text })
    }),

  askMatch: (matchId: string, question: string) =>
    request<AskResponse>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question })
    }),

  simulate: (
    matchId: string,
    payload: {
      action?: 'step' | 'pause' | 'resume' | 'next_cycle';
      count?: number;
      runs?: number;
      extraType?: 'wide' | 'noball' | 'bye' | 'legbye' | null;
      isWicket?: boolean;
      wicketType?: string;
    }
  ) =>
    request<{ ball?: BallEvent; balls?: BallEvent[]; match?: MatchInfo; scorecard: Scorecard }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    )
};
