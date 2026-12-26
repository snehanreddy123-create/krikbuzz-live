import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bucketForRuns,
  scorePrediction,
  formatOvers,
  calcRunRate,
  computeScorecard,
  checkPredictionOpen
} from '../../src/domain/cricket.js';
import { verifyNumbersGrounded, moderateChatMessage } from '../../src/services/ai.js';
import { SlidingWindowRateLimiter } from '../../src/services/rateLimit.js';

describe('cricket domain scoring', () => {
  it('maps runs to buckets accurately', () => {
    assert.equal(bucketForRuns(0), '0-5');
    assert.equal(bucketForRuns(5), '0-5');
    assert.equal(bucketForRuns(6), '6-10');
    assert.equal(bucketForRuns(10), '6-10');
    assert.equal(bucketForRuns(11), '11+');
    assert.equal(bucketForRuns(24), '11+');
  });

  it('scores predictions: 10 exact, 3 adjacent, 0 far', () => {
    assert.deepEqual(scorePrediction('0-5', 3), { actualBucket: '0-5', points: 10 });
    assert.deepEqual(scorePrediction('0-5', 7), { actualBucket: '6-10', points: 3 });
    assert.deepEqual(scorePrediction('6-10', 4), { actualBucket: '0-5', points: 3 });
    assert.deepEqual(scorePrediction('6-10', 14), { actualBucket: '11+', points: 3 });
    assert.deepEqual(scorePrediction('0-5', 16), { actualBucket: '11+', points: 0 });
    assert.deepEqual(scorePrediction('11+', 2), { actualBucket: '0-5', points: 0 });
  });

  it('formats overs using legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(10), '1.4');
    assert.equal(calcRunRate(18, 12), 9);
  });

  it('computes scorecard accurately across wides, no-balls, boundaries, and wickets', () => {
    const match = {
      id: 'demo',
      teamA: 'India',
      teamACode: 'IND',
      teamB: 'Australia',
      teamBCode: 'AUS',
      oversPerInnings: 2,
      currentCycle: 1,
      lastSeq: 4
    };
    const balls = [
      {
        seq: 1,
        innings: 1,
        over: 1,
        ballLabel: '0.1',
        batter: 'R. Sharma',
        nonStriker: 'V. Kohli',
        bowler: 'M. Starc',
        runsBatter: 4,
        runsExtras: 0,
        totalRuns: 4,
        extraType: null,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedBatter: null
      },
      {
        seq: 2,
        innings: 1,
        over: 1,
        ballLabel: '0.1',
        batter: 'R. Sharma',
        nonStriker: 'V. Kohli',
        bowler: 'M. Starc',
        runsBatter: 0,
        runsExtras: 1,
        totalRuns: 1,
        extraType: 'wide',
        isLegal: false,
        isWicket: false,
        wicketType: null,
        dismissedBatter: null
      },
      {
        seq: 3,
        innings: 1,
        over: 1,
        ballLabel: '0.2',
        batter: 'R. Sharma',
        nonStriker: 'V. Kohli',
        bowler: 'M. Starc',
        runsBatter: 6,
        runsExtras: 1,
        totalRuns: 7,
        extraType: 'noball',
        isLegal: false,
        isWicket: false,
        wicketType: null,
        dismissedBatter: null
      },
      {
        seq: 4,
        innings: 1,
        over: 1,
        ballLabel: '0.2',
        batter: 'R. Sharma',
        nonStriker: 'V. Kohli',
        bowler: 'M. Starc',
        runsBatter: 0,
        runsExtras: 0,
        totalRuns: 0,
        extraType: null,
        isLegal: true,
        isWicket: true,
        wicketType: 'bowled',
        dismissedBatter: 'R. Sharma'
      }
    ];

    const sc = computeScorecard(balls, match);
    assert.equal(sc.runs, 12);
    assert.equal(sc.wickets, 1);
    assert.equal(sc.legalBalls, 2); // wide + noball excluded!
    assert.equal(sc.overs, '0.2');
    assert.equal(sc.runRate, 36);
    assert.equal(sc.innings1.extras.wides, 1);
    assert.equal(sc.innings1.extras.noballs, 1);
    assert.equal(sc.innings1.fours, 1);
    assert.equal(sc.innings1.sixes, 1);

    // Over 1 has started -> locked! Over 2 not started -> open!
    assert.equal(checkPredictionOpen(sc, 1, 1).open, false);
    assert.equal(checkPredictionOpen(sc, 1, 2).open, true);
  });
});

describe('AI anti-hallucination guardrail & moderation', () => {
  it('accepts grounded numbers and rejects invented stats', () => {
    const facts = { runs: 42, wickets: 2, batter: 'V. Kohli', overs: '3.2', runRate: 12.6 };
    assert.equal(verifyNumbersGrounded('V. Kohli scored 42 runs at 12.6 run rate.', facts).valid, true);
    const bad = verifyNumbersGrounded('V. Kohli scored 89 runs in 3.2 overs.', facts);
    assert.equal(bad.valid, false);
    assert.equal(bad.ungroundedNumber, 89);
  });

  it('blocks abusive chat messages and allows normal banter', async () => {
    const blocked = await moderateChatMessage('You are such an idiot go die');
    assert.equal(blocked.allowed, false);
    const allowed = await moderateChatMessage('What a cracking cover drive by Kohli!');
    assert.equal(allowed.allowed, true);
  });
});

describe('sliding-window chat rate limiter', () => {
  it('allows 5 messages in 10s and rejects the 6th', () => {
    const limiter = new SlidingWindowRateLimiter({ maxRequests: 5, windowMs: 10_000 });
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      assert.equal(limiter.check('user1', t0 + i * 500).allowed, true);
    }
    const sixth = limiter.check('user1', t0 + 3000);
    assert.equal(sixth.allowed, false);
    assert.ok(sixth.retryAfterSec >= 1);

    // After window passes, messages are allowed again
    assert.equal(limiter.check('user1', t0 + 10_500).allowed, true);
  });
});
