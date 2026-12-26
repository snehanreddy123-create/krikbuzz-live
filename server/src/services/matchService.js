import crypto from 'node:crypto';
import { TEAMS, mapBallRow, mapMatchRow } from '../db.js';
import {
  computeScorecard,
  scorePrediction,
  checkPredictionOpen,
  isValidBucket
} from '../domain/cricket.js';
import {
  generateBallCommentary,
  generateInningsSummaryHighlights
} from './ai.js';

const SHOT_ZONES = [
  'deep mid-wicket',
  'long-on',
  'extra cover',
  'backward point',
  'fine leg',
  'long-off',
  'square leg',
  'straight down the ground',
  'third man'
];

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught', 'caught', 'run out', 'stumped'];

function weightedPick(items) {
  const total = items.reduce((sum, i) => sum + i.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

export function createMatchService({ db, pubsub, logger = console }) {
  function getMatchRow(matchId) {
    return db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  }

  function matchExists(matchId) {
    return Boolean(getMatchRow(matchId));
  }

  function getMatch(matchId) {
    const row = getMatchRow(matchId);
    return row ? mapMatchRow(row) : null;
  }

  function getCycleBalls(matchId, cycle) {
    const rows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(matchId, cycle);
    return rows.map(mapBallRow);
  }

  function getBallsSince(matchId, sinceSeq = 0) {
    const rows = db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, Number(sinceSeq) || 0);
    return rows.map(mapBallRow);
  }

  function getScorecard(matchId) {
    const match = getMatch(matchId);
    if (!match) return null;
    const cycleBalls = getCycleBalls(matchId, match.currentCycle);
    return computeScorecard(cycleBalls, match);
  }

  function listMatches() {
    const rows = db.prepare('SELECT * FROM matches ORDER BY id ASC').all();
    return rows.map((row) => {
      const m = mapMatchRow(row);
      const scorecard = getScorecard(m.id);
      return {
        ...m,
        scorecard: {
          activeInnings: scorecard.activeInnings,
          battingTeam: scorecard.battingTeam,
          battingCode: scorecard.battingCode,
          bowlingTeam: scorecard.bowlingTeam,
          bowlingCode: scorecard.bowlingCode,
          runs: scorecard.runs,
          wickets: scorecard.wickets,
          overs: scorecard.overs,
          runRate: scorecard.runRate,
          target: scorecard.target,
          equationText: scorecard.equationText,
          lastSeq: scorecard.lastSeq,
          cycle: scorecard.cycle
        }
      };
    });
  }

  function getInningsSummaries(matchId, cycle = null) {
    const match = getMatch(matchId);
    if (!match) return [];
    const targetCycle = cycle ?? match.currentCycle;
    const rows = db
      .prepare(
        'SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC'
      )
      .all(matchId, targetCycle);
    return rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      cycle: r.cycle,
      innings: r.innings,
      battingTeam: r.batting_team,
      runs: r.runs,
      wickets: r.wickets,
      overs: r.overs,
      runRate: r.run_rate,
      highlights: JSON.parse(r.highlights_json),
      source: r.source,
      createdAt: r.created_at
    }));
  }

  function getLeaderboard(matchId) {
    const rows = db
      .prepare(
        `SELECT
           u.id AS user_id,
           u.name AS name,
           COALESCE(SUM(CASE WHEN p.status = 'scored' THEN p.points ELSE 0 END), 0) AS points,
           COALESCE(SUM(CASE WHEN p.status = 'scored' AND p.points = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
           COALESCE(SUM(CASE WHEN p.status = 'scored' AND p.points = 3 THEN 1 ELSE 0 END), 0) AS close_hits,
           COUNT(p.id) AS predictions_count,
           COALESCE(SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END), 0) AS scored_count
         FROM predictions p
         JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ?
         GROUP BY u.id, u.name
         ORDER BY points DESC, exact_hits DESC, close_hits DESC, u.name ASC`
      )
      .all(matchId);

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.user_id,
      name: r.name,
      points: Number(r.points),
      exactHits: Number(r.exact_hits),
      closeHits: Number(r.close_hits),
      predictionsCount: Number(r.predictions_count),
      scoredCount: Number(r.scored_count)
    }));
  }

  function getUserPredictions(matchId, userId) {
    const match = getMatch(matchId);
    if (!match) return [];
    const rows = db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND user_id = ?
         ORDER BY cycle DESC, innings DESC, over DESC
         LIMIT 30`
      )
      .all(matchId, userId);

    return rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      cycle: r.cycle,
      innings: r.innings,
      over: r.over,
      bucket: r.bucket,
      status: r.status,
      actualRuns: r.actual_runs,
      actualBucket: r.actual_bucket,
      points: r.points,
      createdAt: r.created_at,
      scoredAt: r.scored_at
    }));
  }

  function submitPrediction({ matchId, userId, innings, over, bucket }) {
    if (!isValidBucket(bucket)) {
      return { ok: false, status: 400, error: 'Bucket must be one of: "0-5", "6-10", "11+".' };
    }
    const match = getMatch(matchId);
    if (!match) return { ok: false, status: 404, error: 'Match not found.' };

    const inningsNum = Number(innings);
    const overNum = Number(over);
    const scorecard = getScorecard(matchId);
    const check = checkPredictionOpen(scorecard, inningsNum, overNum);
    if (!check.open) {
      return { ok: false, status: check.status, error: check.reason };
    }

    const existing = db
      .prepare(
        'SELECT id FROM predictions WHERE match_id = ? AND cycle = ? AND user_id = ? AND innings = ? AND over = ?'
      )
      .get(matchId, match.currentCycle, userId, inningsNum, overNum);
    if (existing) {
      return {
        ok: false,
        status: 409,
        error: `You have already predicted for Innings ${inningsNum}, Over ${overNum}.`
      };
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    try {
      db.prepare(
        `INSERT INTO predictions (id, match_id, cycle, user_id, innings, over, bucket, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).run(id, matchId, match.currentCycle, userId, inningsNum, overNum, bucket, now);
    } catch {
      return {
        ok: false,
        status: 409,
        error: `You have already predicted for Innings ${inningsNum}, Over ${overNum}.`
      };
    }

    return {
      ok: true,
      status: 201,
      prediction: {
        id,
        matchId,
        cycle: match.currentCycle,
        userId,
        innings: inningsNum,
        over: overNum,
        bucket,
        status: 'pending',
        createdAt: now
      }
    };
  }

  function scoreCompletedOver(matchId, cycle, innings, over, actualRuns) {
    const pending = db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND cycle = ? AND innings = ? AND over = ? AND status = 'pending'`
      )
      .all(matchId, cycle, innings, over);

    if (pending.length === 0) return 0;

    const now = new Date().toISOString();
    const update = db.prepare(
      `UPDATE predictions
       SET status = 'scored', actual_runs = ?, actual_bucket = ?, points = ?, scored_at = ?
       WHERE id = ?`
    );
    for (const p of pending) {
      const { actualBucket, points } = scorePrediction(p.bucket, actualRuns);
      update.run(actualRuns, actualBucket, points, now, p.id);
    }

    const leaderboard = getLeaderboard(matchId);
    pubsub.publish(matchId, {
      type: 'leaderboard',
      matchId,
      innings,
      over,
      actualRuns,
      leaderboard
    });

    return pending.length;
  }

  function maybeGenerateInningsSummary(match, inningsData) {
    const existing = db
      .prepare('SELECT id FROM innings_summaries WHERE match_id = ? AND cycle = ? AND innings = ?')
      .get(match.id, match.currentCycle, inningsData.innings);
    if (existing) return;

    // Async non-blocking summary creation (G2)
    generateInningsSummaryHighlights(inningsData, match)
      .then(({ highlights, source }) => {
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        try {
          db.prepare(
            `INSERT INTO innings_summaries (
              id, match_id, cycle, innings, batting_team, runs, wickets, overs, run_rate, highlights_json, source, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            id,
            match.id,
            match.currentCycle,
            inningsData.innings,
            inningsData.battingTeam,
            inningsData.runs,
            inningsData.wickets,
            inningsData.overs,
            inningsData.runRate,
            JSON.stringify(highlights),
            source,
            now
          );
          pubsub.publish(match.id, {
            type: 'innings_summary',
            matchId: match.id,
            summary: {
              id,
              matchId: match.id,
              cycle: match.currentCycle,
              innings: inningsData.innings,
              battingTeam: inningsData.battingTeam,
              runs: inningsData.runs,
              wickets: inningsData.wickets,
              overs: inningsData.overs,
              runRate: inningsData.runRate,
              highlights,
              source,
              createdAt: now
            }
          });
        } catch {
          // ignore duplicate race
        }
      })
      .catch((err) => logger.warn(`[summary] error: ${err.message}`));
  }

  function getCreaseState(cycleBalls, match, innings) {
    const teamConfig = TEAMS[match.id] || TEAMS.demo;
    const battingOrder = innings === 1 ? teamConfig.battersA : teamConfig.battersB;
    const bowlingAttack = innings === 1 ? teamConfig.bowlersB : teamConfig.bowlersA;

    const innBalls = cycleBalls.filter((b) => b.innings === innings);
    if (innBalls.length === 0) {
      return {
        striker: battingOrder[0],
        nonStriker: battingOrder[1],
        bowler: bowlingAttack[0],
        nextBatterIdx: 2,
        legalBalls: 0
      };
    }

    let striker = battingOrder[0];
    let nonStriker = battingOrder[1];
    const outSet = new Set();
    let nextIdx = 2;
    let legalBalls = 0;

    for (const b of innBalls) {
      striker = b.batter;
      nonStriker = b.nonStriker;
      if (b.isLegal) legalBalls += 1;

      if (b.isWicket) {
        const dismissed = b.dismissedBatter || b.batter;
        outSet.add(dismissed);
        const replacement = battingOrder.find((n, i) => i >= nextIdx && !outSet.has(n)) || battingOrder[Math.min(nextIdx, battingOrder.length - 1)];
        nextIdx = Math.min(nextIdx + 1, battingOrder.length - 1);
        if (dismissed === striker) striker = replacement;
        else nonStriker = replacement;
      } else {
        // Rotate strike on odd batter runs (or odd bye/legbye)
        const swapRuns =
          b.extraType === 'bye' || b.extraType === 'legbye' ? b.runsExtras : b.runsBatter;
        if (swapRuns % 2 === 1) {
          [striker, nonStriker] = [nonStriker, striker];
        }
      }

      // End of over strike swap
      if (b.isLegal && legalBalls % 6 === 0) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }

    const overIndex = Math.floor(legalBalls / 6);
    const bowler = bowlingAttack[overIndex % bowlingAttack.length];
    return { striker, nonStriker, bowler, nextBatterIdx: nextIdx, legalBalls };
  }

  function recordBall(matchId, overrides = {}, { skipAsyncCommentary = false } = {}) {
    const match = getMatch(matchId);
    if (!match) return null;

    const cycleBalls = getCycleBalls(matchId, match.currentCycle);
    const prevScorecard = computeScorecard(cycleBalls, match);

    // If current cycle is already complete, roll to the next cycle seamlessly keeping seq monotonic!
    let activeMatch = match;
    let workingBalls = cycleBalls;
    if (prevScorecard.isCycleComplete) {
      activeMatch = startNextCycle(matchId);
      workingBalls = [];
    }

    const currentScorecard = workingBalls === cycleBalls ? prevScorecard : computeScorecard(workingBalls, activeMatch);
    const innings = currentScorecard.activeInnings;
    const battingTeam = innings === 1 ? activeMatch.teamA : activeMatch.teamB;
    const bowlingTeam = innings === 1 ? activeMatch.teamB : activeMatch.teamA;

    const crease = getCreaseState(workingBalls, activeMatch, innings);
    const over = Math.floor(crease.legalBalls / 6) + 1;

    // Pick realistic delivery outcome unless overridden by admin simulate endpoint
    let runsBatter = 0;
    let runsExtras = 0;
    let extraType = null;
    let isWicket = false;
    let wicketType = null;
    let shotZone = SHOT_ZONES[Math.floor(Math.random() * SHOT_ZONES.length)];

    const hasOverride =
      overrides.runs !== undefined ||
      overrides.runsBatter !== undefined ||
      overrides.extraType !== undefined ||
      overrides.isWicket !== undefined;

    if (hasOverride) {
      extraType = overrides.extraType || null;
      isWicket = Boolean(overrides.isWicket);
      if (extraType === 'wide') {
        runsExtras = Math.max(1, Number(overrides.runsExtras ?? overrides.runs ?? 1));
        runsBatter = 0;
      } else if (extraType === 'noball') {
        runsExtras = 1;
        runsBatter = Math.max(0, Number(overrides.runsBatter ?? overrides.runs ?? 0));
      } else if (extraType === 'bye' || extraType === 'legbye') {
        runsExtras = Math.max(1, Number(overrides.runsExtras ?? overrides.runs ?? 1));
        runsBatter = 0;
      } else {
        runsBatter = Math.max(0, Math.min(6, Number(overrides.runsBatter ?? overrides.runs ?? 0)));
        runsExtras = 0;
      }
      if (isWicket) {
        wicketType = overrides.wicketType || 'caught';
        if (extraType !== 'wide' && extraType !== 'noball' && overrides.runs === undefined && overrides.runsBatter === undefined) {
          runsBatter = 0;
        }
      }
      if (overrides.shotZone) shotZone = overrides.shotZone;
    } else {
      const outcome = weightedPick([
        { kind: 'dot', weight: 28 },
        { kind: 'single', weight: 29 },
        { kind: 'double', weight: 12 },
        { kind: 'three', weight: 2 },
        { kind: 'four', weight: 12 },
        { kind: 'six', weight: 6 },
        { kind: 'wide', weight: 4 },
        { kind: 'noball', weight: 1.5 },
        { kind: 'legbye', weight: 1.5 },
        { kind: 'wicket', weight: 4 }
      ]);

      switch (outcome.kind) {
        case 'dot':
          runsBatter = 0;
          break;
        case 'single':
          runsBatter = 1;
          break;
        case 'double':
          runsBatter = 2;
          break;
        case 'three':
          runsBatter = 3;
          break;
        case 'four':
          runsBatter = 4;
          break;
        case 'six':
          runsBatter = 6;
          break;
        case 'wide':
          extraType = 'wide';
          runsExtras = 1;
          shotZone = null;
          break;
        case 'noball':
          extraType = 'noball';
          runsExtras = 1;
          runsBatter = Math.random() < 0.35 ? 4 : Math.random() < 0.5 ? 1 : 0;
          break;
        case 'legbye':
          extraType = 'legbye';
          runsExtras = 1;
          shotZone = 'fine leg';
          break;
        case 'wicket':
          isWicket = true;
          wicketType = WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
          runsBatter = 0;
          break;
      }
    }

    const isLegal = extraType !== 'wide' && extraType !== 'noball';
    const totalRuns = runsBatter + runsExtras;
    const legalBallNumber = crease.legalBalls + (isLegal ? 1 : 0);
    const ballInOver = isLegal ? ((crease.legalBalls % 6) + 1) : (crease.legalBalls % 6);
    const ballLabel = `${over - 1}.${isLegal ? ballInOver : Math.max(1, ballInOver)}`;

    const batter = overrides.batter || crease.striker;
    const nonStriker = overrides.nonStriker || crease.nonStriker;
    const bowler = overrides.bowler || crease.bowler;
    const dismissedBatter = isWicket ? overrides.dismissedBatter || batter : null;

    const seq = activeMatch.lastSeq + 1;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO balls (
        match_id, seq, cycle, innings, over, ball_in_over, legal_ball_number, ball_label,
        batting_team, bowling_team, batter, non_striker, bowler,
        runs_batter, runs_extras, total_runs, extra_type, is_legal,
        is_wicket, wicket_type, dismissed_batter, shot_zone,
        commentary, commentary_source, commentary_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'pending', ?)`
    ).run(
      matchId,
      seq,
      activeMatch.currentCycle,
      innings,
      over,
      ballInOver,
      legalBallNumber,
      ballLabel,
      battingTeam,
      bowlingTeam,
      batter,
      nonStriker,
      bowler,
      runsBatter,
      runsExtras,
      totalRuns,
      extraType,
      isLegal ? 1 : 0,
      isWicket ? 1 : 0,
      wicketType,
      dismissedBatter,
      shotZone,
      now
    );

    const ballRow = db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?').get(matchId, seq);
    const ball = mapBallRow(ballRow);

    const updatedBalls = [...workingBalls, ball];
    const scorecard = computeScorecard(updatedBalls, { ...activeMatch, lastSeq: seq });

    db.prepare(
      `UPDATE matches
       SET last_seq = ?, current_innings = ?, winner = ?, result_text = ?, updated_at = ?
       WHERE id = ?`
    ).run(seq, scorecard.activeInnings, scorecard.winner, scorecard.resultText, now, matchId);

    // 1. IMMEDIATE live fan-out (NEVER blocked by AI commentary!)
    pubsub.publish(matchId, {
      type: 'ball',
      seq: ball.seq,
      matchId: ball.matchId,
      ...ball,
      scorecard
    });

    // 2. If this delivery finished an over (6 legal balls) or ended the innings, score predictions for that over!
    const innData = innings === 1 ? scorecard.innings1 : scorecard.innings2;
    const overObj = innData.overSummaries.find((o) => o.over === over);
    if (overObj && (overObj.legalBalls >= 6 || innData.isComplete)) {
      scoreCompletedOver(matchId, activeMatch.currentCycle, innings, over, overObj.runs);
    }

    // 3. G2: If an innings just finished, generate and broadcast 3-highlight summary
    if (innData.isComplete) {
      maybeGenerateInningsSummary(activeMatch, innData);
    }

    // 4. Async non-blocking AI commentary generation
    if (!skipAsyncCommentary) {
      setImmediate(() => {
        generateBallCommentary(ball)
          .then(({ commentary, source }) => {
            db.prepare(
              `UPDATE balls SET commentary = ?, commentary_source = ?, commentary_status = 'ready'
               WHERE match_id = ? AND seq = ?`
            ).run(commentary, source, matchId, seq);
            pubsub.publish(matchId, {
              type: 'commentary',
              matchId,
              seq,
              commentary,
              commentarySource: source,
              commentaryStatus: 'ready'
            });
          })
          .catch((err) => logger.warn(`[commentary] async error seq=${seq}: ${err.message}`));
      });
    }

    return { ball, scorecard };
  }

  function startNextCycle(matchId) {
    const match = getMatch(matchId);
    if (!match) return null;
    const nextCycle = match.currentCycle + 1;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE matches
       SET current_cycle = ?, current_innings = 1, winner = NULL, result_text = NULL, status = 'live', updated_at = ?
       WHERE id = ?`
    ).run(nextCycle, now, matchId);

    const updated = getMatch(matchId);
    const scorecard = computeScorecard([], updated);

    pubsub.publish(matchId, {
      type: 'cycle_start',
      matchId,
      cycle: nextCycle,
      lastSeq: updated.lastSeq,
      scorecard
    });

    return updated;
  }

  function setSimulatorPaused(matchId, paused) {
    const now = new Date().toISOString();
    db.prepare('UPDATE matches SET simulator_paused = ?, updated_at = ? WHERE id = ?').run(
      paused ? 1 : 0,
      now,
      matchId
    );
    const match = getMatch(matchId);
    pubsub.publish(matchId, {
      type: 'simulator_state',
      matchId,
      paused: Boolean(paused)
    });
    return match;
  }

  function getChatMessages(matchId, limit = 60) {
    const rows = db
      .prepare(
        `SELECT * FROM chat_messages
         WHERE match_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(matchId, Math.max(1, Math.min(200, Number(limit) || 60)));
    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      userRole: r.user_role,
      text: r.text,
      createdAt: r.created_at
    }));
  }

  function addChatMessage({ matchId, user, text }) {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, matchId, user.id, user.name, user.role, text, createdAt);

    const message = {
      id,
      matchId,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      text,
      createdAt
    };

    pubsub.publish(matchId, {
      type: 'chat',
      matchId,
      message
    });

    return message;
  }

  function ensureSeedBalls(matchId = 'demo', count = 8) {
    const match = getMatch(matchId);
    if (!match) return;
    if (match.lastSeq > 0) return;

    // Seed 8 crisp opening balls so the scoreboard & AI Q&A feel alive on first load
    const openerPlan = [
      { runs: 1, shotZone: 'mid-wicket' },
      { runs: 4, shotZone: 'extra cover' },
      { runs: 0, shotZone: 'backward point' },
      { runs: 6, shotZone: 'deep mid-wicket' },
      { extraType: 'wide', runs: 1 },
      { runs: 2, shotZone: 'long-on' },
      { isWicket: true, wicketType: 'caught', shotZone: 'long-off' },
      { runs: 4, shotZone: 'fine leg' }
    ].slice(0, count);

    for (const spec of openerPlan) {
      recordBall(matchId, spec, { skipAsyncCommentary: true });
    }
    // Synchronously fill deterministic commentary on seeded balls
    const seeded = getBallsSince(matchId, 0);
    for (const ball of seeded) {
      generateBallCommentary(ball).then(({ commentary, source }) => {
        db.prepare(
          `UPDATE balls SET commentary = ?, commentary_source = ?, commentary_status = 'ready'
           WHERE match_id = ? AND seq = ?`
        ).run(commentary, source, matchId, ball.seq);
      });
    }
  }

  return {
    matchExists,
    getMatch,
    listMatches,
    getCycleBalls,
    getBallsSince,
    getScorecard,
    getInningsSummaries,
    getLeaderboard,
    getUserPredictions,
    submitPrediction,
    recordBall,
    startNextCycle,
    setSimulatorPaused,
    getChatMessages,
    addChatMessage,
    ensureSeedBalls
  };
}
