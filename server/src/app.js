import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { attachAuthUser, requireAdmin, signToken } from './middleware/auth.js';
import { SlidingWindowRateLimiter } from './services/rateLimit.js';
import { moderateChatMessage, answerMatchQuestion } from './services/ai.js';

export function createApp({ db, pubsub, matchService, wsHubRef = { current: null }, chatRateLimiter = null }) {
  const app = express();
  const requireAuth = attachAuthUser(db);
  const limiter = chatRateLimiter || new SlidingWindowRateLimiter({ maxRequests: 5, windowMs: 10_000 });
  const startedAt = Date.now();

  app.use(
    cors({
      origin: (origin, cb) => cb(null, true),
      credentials: true
    })
  );
  app.use(express.json({ limit: '256kb' }));

  // --- Health check (Required contract) ---
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: pubsub.instanceId,
      pubsubMode: pubsub.getMode(),
      llmProvider: config.llmProvider,
      wsClients: wsHubRef.current ? wsHubRef.current.getClientCount() : 0,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000)
    });
  });

  // --- Auth (Required contract: signup & login -> { token, user }) ---
  app.post('/api/auth/signup', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (!name || name.length < 2 || name.length > 60) {
      return res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = bcrypt.hashSync(password, 10);

    // Role is ALWAYS forced to 'fan' on public signup (never trust client-provided role)
    db.prepare(
      `INSERT INTO users (id, email, password_hash, name, role, created_at)
       VALUES (?, ?, ?, ?, 'fan', ?)`
    ).run(id, email, passwordHash, name, now);

    const user = { id, email, name, role: 'fan' };
    const token = signToken(user);
    return res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const row = db.prepare('SELECT id, email, password_hash, name, role FROM users WHERE email = ?').get(email);
    if (!row || !bcrypt.compareSync(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = { id: row.id, email: row.email, name: row.name, role: row.role };
    const token = signToken(user);
    return res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({
      user: {
        id: req.user.id,
        email: req.user.email,
        name: req.user.name,
        role: req.user.role
      }
    });
  });

  // --- Matches & Ball feed ---
  app.get('/api/matches', (_req, res) => {
    res.json({ matches: matchService.listMatches() });
  });

  app.get('/api/matches/:id', (req, res) => {
    const match = matchService.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const scorecard = matchService.getScorecard(match.id);
    const summaries = matchService.getInningsSummaries(match.id);
    return res.json({
      match,
      scorecard,
      summaries,
      wsClients: wsHubRef.current ? wsHubRef.current.getClientCount(match.id) : 0
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = matchService.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const rawSince = req.query.since;
    let since = 0;
    if (rawSince !== undefined && rawSince !== '') {
      const parsed = Number(rawSince);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer.' });
      }
      since = Math.floor(parsed);
    }

    const balls = matchService.getBallsSince(match.id, since);
    return res.json({
      balls,
      since,
      lastSeq: match.lastSeq
    });
  });

  // --- Predictions & Leaderboard ---
  app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
    const { innings, over, bucket } = req.body || {};
    const result = matchService.submitPrediction({
      matchId: req.params.id,
      userId: req.user.id,
      innings,
      over,
      bucket
    });

    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.status(201).json({ prediction: result.prediction });
  });

  app.get('/api/matches/:id/predictions/me', requireAuth, (req, res) => {
    if (!matchService.matchExists(req.params.id)) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    return res.json({ predictions: matchService.getUserPredictions(req.params.id, req.user.id) });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    if (!matchService.matchExists(req.params.id)) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    return res.json({ leaderboard: matchService.getLeaderboard(req.params.id) });
  });

  // --- Fan Chat (Realtime, Rate-limited 5 msgs / 10s, AI Moderated -> HTTP 422) ---
  app.get('/api/matches/:id/chat', (req, res) => {
    if (!matchService.matchExists(req.params.id)) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const messages = matchService.getChatMessages(req.params.id, req.query.limit || 60);
    return res.json({ messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
    const matchId = req.params.id;
    if (!matchService.matchExists(matchId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const text = String(req.body?.text ?? '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Chat message text is required.' });
    }
    if (text.length > 400) {
      return res.status(400).json({ error: 'Chat message must be 400 characters or fewer.' });
    }

    // 5 messages per 10 seconds rate limit per user per match
    const rlKey = `${matchId}:${req.user.id}`;
    const rl = limiter.check(rlKey);
    res.setHeader('X-RateLimit-Limit', String(rl.limit));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded: max 5 messages per 10 seconds. Try again in ${rl.retryAfterSec}s.`,
        retryAfterSec: rl.retryAfterSec
      });
    }

    // AI moderation check (HTTP 422 on abusive content)
    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      return res.status(422).json({
        error: moderation.reason || 'Message rejected by moderation.',
        flagged: true,
        source: moderation.source
      });
    }

    const message = matchService.addChatMessage({
      matchId,
      user: req.user,
      text
    });
    return res.status(201).json({ message });
  });

  // --- AI "Ask the match" (Strictly grounded with anti-hallucination verification) ---
  app.post('/api/matches/:id/ask', async (req, res) => {
    const match = matchService.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const question = String(req.body?.question ?? '').trim();
    if (!question) {
      return res.status(400).json({ error: 'Question is required.' });
    }
    if (question.length > 300) {
      return res.status(400).json({ error: 'Question must be 300 characters or fewer.' });
    }

    const scorecard = matchService.getScorecard(match.id);
    const summaries = matchService.getInningsSummaries(match.id);
    const result = await answerMatchQuestion({ question, scorecard, match, summaries });

    return res.json(result);
  });

  // --- Admin Simulation Control ---
  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
    const matchId = req.params.id;
    const match = matchService.getMatch(matchId);
    if (!match) return res.status(404).json({ error: 'Match not found.' });

    const body = req.body || {};
    const action = body.action || 'step';

    if (action === 'pause') {
      const updated = matchService.setSimulatorPaused(matchId, true);
      return res.json({ match: updated, scorecard: matchService.getScorecard(matchId) });
    }
    if (action === 'resume') {
      const updated = matchService.setSimulatorPaused(matchId, false);
      return res.json({ match: updated, scorecard: matchService.getScorecard(matchId) });
    }
    if (action === 'next_cycle' || action === 'reset') {
      const updated = matchService.startNextCycle(matchId);
      return res.json({ match: updated, scorecard: matchService.getScorecard(matchId) });
    }

    const count = Math.max(1, Math.min(30, Number(body.count || 1)));
    const createdBalls = [];
    let latestScorecard = null;

    for (let i = 0; i < count; i++) {
      const overrides = i === 0 ? body : {};
      const out = matchService.recordBall(matchId, overrides);
      if (out) {
        createdBalls.push(out.ball);
        latestScorecard = out.scorecard;
      }
    }

    return res.status(201).json({
      ball: createdBalls[createdBalls.length - 1] || null,
      balls: createdBalls,
      scorecard: latestScorecard
    });
  });

  // --- Serve built React PWA in production ---
  if (fs.existsSync(config.clientDist)) {
    app.use(express.static(config.clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') return next();
      res.sendFile(path.join(config.clientDist, 'index.html'));
    });
  }

  // Fallback error handler
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    console.error('[server] unhandled error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
