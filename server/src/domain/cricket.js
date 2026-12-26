export const BUCKETS = ['0-5', '6-10', '11+'];

export function isValidBucket(bucket) {
  return BUCKETS.includes(bucket);
}

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Scores a prediction against the actual runs in an over.
 * Exact bucket = 10 pts, adjacent ("next") bucket = 3 pts, otherwise 0 pts.
 */
export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = bucketForRuns(actualRuns);
  const predIdx = BUCKETS.indexOf(predictedBucket);
  const actIdx = BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actIdx === -1) {
    return { actualBucket, points: 0 };
  }
  const diff = Math.abs(predIdx - actIdx);
  if (diff === 0) return { actualBucket, points: 10 };
  if (diff === 1) return { actualBucket, points: 3 };
  return { actualBucket, points: 0 };
}

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function calcRunRate(runs, legalBalls) {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function calcStrikeRate(runs, ballsFaced) {
  if (ballsFaced <= 0) return 0;
  return Number(((runs * 100) / ballsFaced).toFixed(1));
}

export function calcEconomy(runsConceded, legalBalls) {
  if (legalBalls <= 0) return 0;
  return Number(((runsConceded * 6) / legalBalls).toFixed(2));
}

function createEmptyInnings(number, battingTeam, battingCode, bowlingTeam, bowlingCode, oversPerInnings) {
  return {
    innings: number,
    battingTeam,
    battingCode,
    bowlingTeam,
    bowlingCode,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    maxLegalBalls: oversPerInnings * 6,
    overs: '0.0',
    runRate: 0,
    fours: 0,
    sixes: 0,
    dots: 0,
    extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 },
    isComplete: false,
    batters: [],
    bowlers: [],
    fallOfWickets: [],
    overSummaries: [],
    partnership: { runs: 0, balls: 0, batters: [] }
  };
}

function summarizeInnings(balls, number, battingTeam, battingCode, bowlingTeam, bowlingCode, oversPerInnings) {
  const inn = createEmptyInnings(number, battingTeam, battingCode, bowlingTeam, bowlingCode, oversPerInnings);
  const batterMap = new Map();
  const bowlerMap = new Map();
  const overMap = new Map();

  let partnershipRuns = 0;
  let partnershipBalls = 0;
  let lastStriker = null;
  let lastNonStriker = null;
  let lastBowler = null;

  const ensureBatter = (name) => {
    if (!batterMap.has(name)) {
      batterMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: 'not out',
        order: batterMap.size
      });
    }
    return batterMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!bowlerMap.has(name)) {
      bowlerMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noballs: 0,
        dots: 0,
        maidens: 0
      });
    }
    return bowlerMap.get(name);
  };

  for (const b of balls) {
    inn.runs += b.totalRuns;
    if (b.isLegal) inn.legalBalls += 1;

    const batter = ensureBatter(b.batter);
    ensureBatter(b.nonStriker);
    const bowler = ensureBowler(b.bowler);

    lastStriker = b.batter;
    lastNonStriker = b.nonStriker;
    lastBowler = b.bowler;

    // Batter stats (wides do not count as balls faced)
    batter.runs += b.runsBatter;
    if (b.extraType !== 'wide') {
      batter.balls += 1;
    }
    if (b.runsBatter === 4) {
      batter.fours += 1;
      inn.fours += 1;
    }
    if (b.runsBatter === 6) {
      batter.sixes += 1;
      inn.sixes += 1;
    }
    if (b.isLegal && b.totalRuns === 0 && !b.isWicket) {
      inn.dots += 1;
      bowler.dots += 1;
    }

    // Extras breakdown
    if (b.extraType === 'wide') {
      inn.extras.wides += b.runsExtras;
      bowler.wides += 1;
    } else if (b.extraType === 'noball') {
      inn.extras.noballs += b.runsExtras;
      bowler.noballs += 1;
    } else if (b.extraType === 'bye') {
      inn.extras.byes += b.runsExtras;
    } else if (b.extraType === 'legbye') {
      inn.extras.legbyes += b.runsExtras;
    }
    inn.extras.total += b.runsExtras;

    // Bowler runs conceded (byes & legbyes don't count against bowler)
    if (b.extraType === 'bye' || b.extraType === 'legbye') {
      bowler.runs += b.runsBatter;
    } else {
      bowler.runs += b.totalRuns;
    }
    if (b.isLegal) bowler.legalBalls += 1;

    // Partnership
    partnershipRuns += b.totalRuns;
    if (b.isLegal) partnershipBalls += 1;

    // Wicket handling
    if (b.isWicket) {
      inn.wickets += 1;
      const outName = b.dismissedBatter || b.batter;
      const outBatter = ensureBatter(outName);
      outBatter.out = true;
      outBatter.dismissal =
        b.wicketType === 'run out'
          ? 'run out'
          : b.wicketType === 'bowled'
            ? `b ${b.bowler}`
            : b.wicketType === 'lbw'
              ? `lbw b ${b.bowler}`
              : b.wicketType === 'stumped'
                ? `st b ${b.bowler}`
                : `c & b ${b.bowler}`;
      if (b.wicketType !== 'run out') {
        bowler.wickets += 1;
      }
      inn.fallOfWickets.push({
        wicket: inn.wickets,
        score: inn.runs,
        batter: outName,
        ballLabel: b.ballLabel,
        bowler: b.bowler,
        wicketType: b.wicketType || 'caught'
      });
      partnershipRuns = 0;
      partnershipBalls = 0;
    }

    // Over grouping
    if (!overMap.has(b.over)) {
      overMap.set(b.over, {
        innings: number,
        over: b.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        bowler: b.bowler,
        balls: [],
        isComplete: false
      });
    }
    const ov = overMap.get(b.over);
    ov.runs += b.totalRuns;
    if (b.isWicket) ov.wickets += 1;
    if (b.isLegal) ov.legalBalls += 1;
    ov.bowler = b.bowler;
    ov.balls.push({
      seq: b.seq,
      ballLabel: b.ballLabel,
      runs: b.totalRuns,
      runsBatter: b.runsBatter,
      extraType: b.extraType,
      isWicket: b.isWicket,
      isLegal: b.isLegal,
      label: formatBallChip(b)
    });
  }

  inn.overs = formatOvers(inn.legalBalls);
  inn.runRate = calcRunRate(inn.runs, inn.legalBalls);
  inn.isComplete = inn.wickets >= 10 || inn.legalBalls >= oversPerInnings * 6;

  // Maiden overs
  for (const ov of overMap.values()) {
    ov.isComplete = ov.legalBalls >= 6 || (inn.isComplete && ov.over === Math.max(...overMap.keys()));
    if (ov.isComplete && ov.legalBalls === 6 && ov.runs === 0) {
      const bw = bowlerMap.get(ov.bowler);
      if (bw) bw.maidens += 1;
    }
  }

  inn.batters = Array.from(batterMap.values())
    .sort((a, b) => a.order - b.order)
    .map((b) => ({
      ...b,
      strikeRate: calcStrikeRate(b.runs, b.balls),
      isStriker: b.name === lastStriker && !b.out && !inn.isComplete,
      isNonStriker: b.name === lastNonStriker && !b.out && !inn.isComplete
    }));

  inn.bowlers = Array.from(bowlerMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: calcEconomy(bw.runs, bw.legalBalls),
    isCurrent: bw.name === lastBowler && !inn.isComplete
  }));

  inn.overSummaries = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  if (lastStriker && lastNonStriker) {
    inn.partnership = {
      runs: partnershipRuns,
      balls: partnershipBalls,
      batters: [lastStriker, lastNonStriker]
    };
  }

  return inn;
}

export function formatBallChip(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.runsExtras > 1 ? `${ball.runsExtras}wd` : 'WD';
  if (ball.extraType === 'noball') return ball.totalRuns > 1 ? `${ball.totalRuns}nb` : 'NB';
  if (ball.extraType === 'bye') return `${ball.runsExtras}b`;
  if (ball.extraType === 'legbye') return `${ball.runsExtras}lb`;
  if (ball.totalRuns === 0) return '•';
  return String(ball.totalRuns);
}

/**
 * Computes the complete, authoritative scorecard strictly from persisted balls of the active cycle.
 */
export function computeScorecard(cycleBalls, match) {
  const oversPerInnings = match.oversPerInnings || 5;
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const innings1 = summarizeInnings(
    inn1Balls,
    1,
    match.teamA,
    match.teamACode,
    match.teamB,
    match.teamBCode,
    oversPerInnings
  );

  const target = innings1.isComplete ? innings1.runs + 1 : null;

  const innings2 = summarizeInnings(
    inn2Balls,
    2,
    match.teamB,
    match.teamBCode,
    match.teamA,
    match.teamACode,
    oversPerInnings
  );

  if (target !== null && innings2.runs >= target) {
    innings2.isComplete = true;
  }

  const activeInningsNum = innings1.isComplete ? 2 : 1;
  const active = activeInningsNum === 1 ? innings1 : innings2;
  const latestBall = cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1] : null;

  const isCycleComplete = innings1.isComplete && innings2.isComplete;
  let winner = null;
  let resultText = null;
  let equationText = null;

  if (activeInningsNum === 2 && target !== null) {
    const runsNeeded = Math.max(0, target - innings2.runs);
    const ballsRemaining = Math.max(0, oversPerInnings * 6 - innings2.legalBalls);
    if (innings2.runs >= target) {
      winner = match.teamB;
      resultText = `${match.teamB} won by ${10 - innings2.wickets} wicket${10 - innings2.wickets === 1 ? '' : 's'}`;
      equationText = resultText;
    } else if (isCycleComplete) {
      if (innings2.runs === innings1.runs) {
        winner = 'Tie';
        resultText = 'Match Tied!';
      } else {
        const margin = innings1.runs - innings2.runs;
        winner = match.teamA;
        resultText = `${match.teamA} won by ${margin} run${margin === 1 ? '' : 's'}`;
      }
      equationText = resultText;
    } else {
      equationText = `${match.teamBCode} need ${runsNeeded} run${runsNeeded === 1 ? '' : 's'} in ${ballsRemaining} ball${ballsRemaining === 1 ? '' : 's'}`;
    }
  } else {
    equationText = `${match.teamACode} batting · ${oversPerInnings}-over innings`;
  }

  const runsNeeded = activeInningsNum === 2 && target !== null ? Math.max(0, target - innings2.runs) : null;
  const ballsRemaining =
    activeInningsNum === 2 && target !== null ? Math.max(0, oversPerInnings * 6 - innings2.legalBalls) : null;
  const requiredRunRate =
    activeInningsNum === 2 && target !== null && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : null;

  // Next predictable over: strictly an over that has NOT started yet in the active innings
  const startedOversInActive = active.overSummaries.length;
  const completedOversInActive = Math.floor(active.legalBalls / 6);
  // If over N has started (even 1 delivery, including wide/no-ball), it's locked!
  const currentOver = active.legalBalls >= oversPerInnings * 6
    ? oversPerInnings
    : Math.floor(active.legalBalls / 6) + 1;

  // An over is started if any ball exists for it
  const hasStarted = (innNum, overNum) => {
    const inn = innNum === 1 ? innings1 : innings2;
    return inn.overSummaries.some((o) => o.over === overNum);
  };

  let nextPredictable = null;
  if (!isCycleComplete) {
    // Check active innings for next unstarted over
    for (let ov = 1; ov <= oversPerInnings; ov++) {
      if (!hasStarted(activeInningsNum, ov)) {
        nextPredictable = { innings: activeInningsNum, over: ov };
        break;
      }
    }
    // If all overs of innings 1 have started, allow predicting innings 2 over 1
    if (!nextPredictable && activeInningsNum === 1) {
      nextPredictable = { innings: 2, over: 1 };
    }
  }

  const currentOverSummary =
    active.overSummaries.find((o) => o.over === currentOver) ||
    active.overSummaries[active.overSummaries.length - 1] ||
    null;

  return {
    matchId: match.id,
    cycle: match.currentCycle,
    oversPerInnings,
    lastSeq: latestBall ? latestBall.seq : match.lastSeq || 0,
    activeInnings: activeInningsNum,
    battingTeam: active.battingTeam,
    battingCode: active.battingCode,
    bowlingTeam: active.bowlingTeam,
    bowlingCode: active.bowlingCode,
    runs: active.runs,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    equationText,
    isCycleComplete,
    winner,
    resultText,
    currentOver,
    startedOversInActive,
    completedOversInActive,
    nextPredictable,
    currentOverBalls: currentOverSummary ? currentOverSummary.balls : [],
    innings1,
    innings2,
    latestBall
  };
}

/**
 * Checks whether a fan can submit a prediction for (innings, over).
 */
export function checkPredictionOpen(scorecard, innings, over) {
  const maxOvers = scorecard.oversPerInnings;
  if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
    return { open: false, status: 400, reason: 'Innings must be 1 or 2.' };
  }
  if (!Number.isInteger(over) || over < 1 || over > maxOvers) {
    return { open: false, status: 400, reason: `Over must be an integer between 1 and ${maxOvers}.` };
  }
  if (scorecard.isCycleComplete) {
    return { open: false, status: 409, reason: 'This match cycle has ended. Wait for the next cycle.' };
  }
  if (innings < scorecard.activeInnings) {
    return { open: false, status: 409, reason: `Innings ${innings} is already complete.` };
  }
  const inn = innings === 1 ? scorecard.innings1 : scorecard.innings2;
  const overObj = inn.overSummaries.find((o) => o.over === over);
  if (overObj && overObj.balls.length > 0) {
    return {
      open: false,
      status: 409,
      reason: `Predictions for Innings ${innings}, Over ${over} are locked because the over has already started.`
    };
  }
  if (innings === scorecard.activeInnings && over <= scorecard.completedOversInActive) {
    return {
      open: false,
      status: 409,
      reason: `Innings ${innings}, Over ${over} is already finished.`
    };
  }
  return { open: true };
}
