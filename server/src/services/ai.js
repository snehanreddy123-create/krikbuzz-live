import { config } from '../config.js';
import { formatOvers } from '../domain/cricket.js';

// Fast deterministic moderation ruleset covering clear abuse, slurs, threats, and spam.
const ABUSE_PATTERNS = [
  /\b(idiot|moron|stupid\s+bitch|bitch|bastard|asshole|dickhead|motherfucker|fucker|fucking\s+idiot|fuck\s+you|shut\s+the\s+fuck|slut|whore|cunt|retard|retarded|nigger|nigga|faggot|kike|chink|paki)\b/i,
  /\b(kill\s+yourself|kys|i\s+will\s+kill|go\s+die|murder\s+you|rape\s+you|bomb\s+the\s+stadium)\b/i,
  /\b(hate\s+all\s+\w+|die\s+you\s+\w+|scum\s+of\s+the\s+earth)\b/i
];

const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|forecast|pitch\s+report|stadium\s+capacity|ticket\s+price|umpire|referee|commentator\s+salary|net\s+worth|age|wife|girlfriend|birthday|height|instagram|twitter|career\s+runs|test\s+matches|world\s+cup\s+history|ipl\s+salary|next\s+match\s+date|who\s+will\s+win|predict\s+the\s+winner|betting\s+odds|stock\s+price|capital\s+of|president|prime\s+minister|recipe|movie)\b/i
];

/**
 * Extracts standalone numeric tokens (integers and decimals) from text.
 */
export function extractNumbers(text) {
  if (!text) return [];
  const matches = String(text).match(/\b\d+(?:\.\d+)?\b/g) || [];
  return matches.map((m) => Number(m));
}

/**
 * Builds the exhaustive set of allowed numeric values grounded in stored match facts.
 */
export function collectAllowedNumbers(value, target = new Set([0, 1, 2, 3, 4, 5, 6, 10])) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    target.add(value);
    target.add(Math.round(value));
    target.add(Number(value.toFixed(1)));
    target.add(Number(value.toFixed(2)));
    return target;
  }
  if (typeof value === 'string') {
    for (const n of extractNumbers(value)) {
      target.add(n);
    }
    return target;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAllowedNumbers(item, target);
    return target;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectAllowedNumbers(v, target);
  }
  return target;
}

/**
 * Anti-hallucination guardrail: returns false if the text cites any number
 * not present in the grounded facts snapshot.
 */
export function verifyNumbersGrounded(answer, facts) {
  const allowed = collectAllowedNumbers(facts);
  const cited = extractNumbers(answer);
  for (const num of cited) {
    if (!allowed.has(num)) {
      return { valid: false, ungroundedNumber: num };
    }
  }
  return { valid: true };
}

/**
 * Calls the configured LLM provider (Gemini, Groq, OpenRouter, or OpenAI).
 * Returns null if unconfigured, timed out, or failed so callers can safely fall back.
 */
async function callLLM({ system, prompt, maxTokens = 160, temperature = 0.1 }) {
  const provider = config.llmProvider;
  if (!provider || provider === 'none') return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5500);

  try {
    if (provider === 'gemini' && config.geminiApiKey) {
      const model = config.llmModel || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens }
        })
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const endpointMap = {
      groq: {
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: config.groqApiKey,
        model: config.llmModel || 'llama-3.1-8b-instant'
      },
      openrouter: {
        url: 'https://openrouter.ai/api/v1/chat/completions',
        key: config.openrouterApiKey,
        model: config.llmModel || 'meta-llama/llama-3.1-8b-instruct:free'
      },
      openai: {
        url: 'https://api.openai.com/v1/chat/completions',
        key: config.openaiApiKey,
        model: config.llmModel || 'gpt-4o-mini'
      }
    };

    const target = endpointMap[provider];
    if (!target || !target.key) return null;

    const res = await fetch(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${target.key}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: target.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt }
        ]
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Moderates fan chat messages. Returns { allowed: false, reason } for abusive content.
 */
export async function moderateChatMessage(text) {
  const normalized = String(text || '').trim();
  if (!normalized) {
    return { allowed: false, reason: 'Message cannot be empty.', source: 'rules' };
  }

  for (const pattern of ABUSE_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message blocked by moderation: abusive, hateful, or threatening language is not allowed.',
        source: 'rules'
      };
    }
  }

  // Excessive shouting/spam repetition check
  if (/(.)\1{11,}/.test(normalized)) {
    return {
      allowed: false,
      reason: 'Message blocked by moderation: repetitive spam detected.',
      source: 'rules'
    };
  }

  if (config.llmProvider !== 'none') {
    const verdict = await callLLM({
      system:
        'You are a strict live sports chat moderator. Reply ONLY with "ALLOW" or "BLOCK: <short reason>". Block insults, slurs, harassment, threats, hate speech, sexual abuse, or severe toxicity. Allow friendly sports banter and excitement.',
      prompt: `Moderate this fan message: ${JSON.stringify(normalized)}`,
      maxTokens: 25,
      temperature: 0
    });
    if (verdict && /^BLOCK\b/i.test(verdict)) {
      const reason = verdict.replace(/^BLOCK\s*:?\s*/i, '').trim() || 'Abusive or inappropriate language detected.';
      return { allowed: false, reason: `Message blocked by AI moderation: ${reason}`, source: 'llm' };
    }
    if (verdict && /^ALLOW\b/i.test(verdict)) {
      return { allowed: true, source: 'llm' };
    }
  }

  return { allowed: true, source: 'rules' };
}

function deterministicCommentary(ball) {
  const zone = ball.shotZone ? ` to ${ball.shotZone}` : '';
  const overTag = `${ball.ballLabel}`;

  if (ball.isWicket) {
    const kind = ball.wicketType || 'caught';
    const templates = {
      bowled: [
        `${overTag} WICKET! ${ball.bowler} shatters the stumps — ${ball.dismissedBatter || ball.batter} is bowled!`,
        `${overTag} Timber! ${ball.bowler} beats ${ball.dismissedBatter || ball.batter} through the gate.`
      ],
      lbw: [
        `${overTag} WICKET! Plumb in front — ${ball.bowler} traps ${ball.dismissedBatter || ball.batter} LBW.`,
        `${overTag} Dead straight from ${ball.bowler}! ${ball.dismissedBatter || ball.batter} has to walk LBW.`
      ],
      stumped: [
        `${overTag} WICKET! Lightning glovework! ${ball.dismissedBatter || ball.batter} is stumped off ${ball.bowler}.`
      ],
      'run out': [
        `${overTag} WICKET! Direct hit energy — ${ball.dismissedBatter || ball.batter} is run out!`
      ],
      caught: [
        `${overTag} WICKET! ${ball.batter} holes out${zone} — ${ball.bowler} strikes!`,
        `${overTag} Big breakthrough! ${ball.bowler} removes ${ball.dismissedBatter || ball.batter}, caught${zone}.`
      ]
    };
    const pool = templates[kind] || templates.caught;
    return pool[ball.seq % pool.length];
  }

  if (ball.extraType === 'wide') {
    return `${overTag} Wide from ${ball.bowler} — ${ball.runsExtras} extra${ball.runsExtras === 1 ? '' : 's'} added to ${ball.battingTeam}.`;
  }
  if (ball.extraType === 'noball') {
    return ball.runsBatter >= 4
      ? `${overTag} No-ball hammered by ${ball.batter}${zone} for ${ball.runsBatter} (${ball.totalRuns} total)!`
      : `${overTag} No-ball by ${ball.bowler}! ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} added, free delivery coming.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    const label = ball.extraType === 'bye' ? 'bye' : 'leg bye';
    return `${overTag} ${ball.runsExtras} ${label}${ball.runsExtras === 1 ? '' : 's'} sneaked through as ${ball.battingTeam} keep the board ticking.`;
  }

  if (ball.runsBatter === 6) {
    const sixLines = [
      `${overTag} SIX! ${ball.batter} launches ${ball.bowler}${zone} into the stands!`,
      `${overTag} Massive hit! ${ball.batter} smokes ${ball.bowler} for 6${zone}.`,
      `${overTag} Clean strike from ${ball.batter}! All the way for SIX${zone}.`
    ];
    return sixLines[ball.seq % sixLines.length];
  }
  if (ball.runsBatter === 4) {
    const fourLines = [
      `${overTag} FOUR! Crisp timing from ${ball.batter}${zone} off ${ball.bowler}.`,
      `${overTag} Pierced the gap! ${ball.batter} sends ${ball.bowler} racing for 4${zone}.`,
      `${overTag} Glorious shot by ${ball.batter}${zone} — boundary!`
    ];
    return fourLines[ball.seq % fourLines.length];
  }
  if (ball.runsBatter === 3) {
    return `${overTag} Hard running between the wickets! ${ball.batter} collects 3${zone} off ${ball.bowler}.`;
  }
  if (ball.runsBatter === 2) {
    return `${overTag} Placed into the gap${zone} — ${ball.batter} picks up a sharp couple off ${ball.bowler}.`;
  }
  if (ball.runsBatter === 1) {
    return `${overTag} ${ball.batter} taps ${ball.bowler}${zone} for a tidy single.`;
  }
  const dotLines = [
    `${overTag} Dot ball. ${ball.bowler} keeps it tight against ${ball.batter}.`,
    `${overTag} No run — solid defence from ${ball.batter} to ${ball.bowler}.`,
    `${overTag} Beaten! Sharp delivery by ${ball.bowler} past ${ball.batter}.`
  ];
  return dotLines[ball.seq % dotLines.length];
}

/**
 * Generates one concise line of commentary strictly from the ball's stored data.
 */
export async function generateBallCommentary(ball) {
  const facts = {
    ballLabel: ball.ballLabel,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBatter: ball.runsBatter,
    runsExtras: ball.runsExtras,
    totalRuns: ball.totalRuns,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    shotZone: ball.shotZone,
    battingTeam: ball.battingTeam
  };

  if (config.llmProvider !== 'none') {
    const draft = await callLLM({
      system:
        'You are a crisp T20 cricket ball-by-ball commentator. Write EXACTLY ONE energetic sentence (max 22 words) using ONLY the JSON ball facts provided. Never invent scores, partnerships, player records, or numbers not in the JSON.',
      prompt: `Ball facts: ${JSON.stringify(facts)}`,
      maxTokens: 55,
      temperature: 0.3
    });
    if (draft) {
      const oneLine = draft.replace(/\s+/g, ' ').trim();
      const check = verifyNumbersGrounded(oneLine, facts);
      if (check.valid && oneLine.length <= 220) {
        return { commentary: oneLine, source: `llm:${config.llmProvider}` };
      }
    }
  }

  return { commentary: deterministicCommentary(ball), source: 'grounded-engine' };
}

/**
 * Builds the canonical grounded facts snapshot for "Ask the match".
 */
function buildMatchFacts(scorecard, match, summaries) {
  const allBatters = [
    ...scorecard.innings1.batters.map((b) => ({ ...b, innings: 1, team: match.teamACode })),
    ...scorecard.innings2.batters.map((b) => ({ ...b, innings: 2, team: match.teamBCode }))
  ];
  const allBowlers = [
    ...scorecard.innings1.bowlers.map((b) => ({ ...b, innings: 1, team: match.teamBCode })),
    ...scorecard.innings2.bowlers.map((b) => ({ ...b, innings: 2, team: match.teamACode }))
  ];

  const topScorer = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const bestBowler =
    [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;

  return {
    match: {
      title: match.title,
      shortTitle: match.shortTitle,
      format: match.format,
      teamA: match.teamA,
      teamACode: match.teamACode,
      teamB: match.teamB,
      teamBCode: match.teamBCode,
      oversPerInnings: match.oversPerInnings,
      cycle: scorecard.cycle
    },
    current: {
      innings: scorecard.activeInnings,
      battingTeam: scorecard.battingTeam,
      bowlingTeam: scorecard.bowlingTeam,
      runs: scorecard.runs,
      wickets: scorecard.wickets,
      overs: scorecard.overs,
      runRate: scorecard.runRate,
      target: scorecard.target,
      runsNeeded: scorecard.runsNeeded,
      ballsRemaining: scorecard.ballsRemaining,
      requiredRunRate: scorecard.requiredRunRate,
      equationText: scorecard.equationText
    },
    innings1: {
      team: scorecard.innings1.battingTeam,
      code: scorecard.innings1.battingCode,
      runs: scorecard.innings1.runs,
      wickets: scorecard.innings1.wickets,
      overs: scorecard.innings1.overs,
      runRate: scorecard.innings1.runRate,
      fours: scorecard.innings1.fours,
      sixes: scorecard.innings1.sixes,
      dots: scorecard.innings1.dots,
      extras: scorecard.innings1.extras,
      batters: scorecard.innings1.batters,
      bowlers: scorecard.innings1.bowlers,
      fallOfWickets: scorecard.innings1.fallOfWickets,
      overSummaries: scorecard.innings1.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bowler: o.bowler,
        isComplete: o.isComplete
      })),
      partnership: scorecard.innings1.partnership
    },
    innings2: {
      team: scorecard.innings2.battingTeam,
      code: scorecard.innings2.battingCode,
      runs: scorecard.innings2.runs,
      wickets: scorecard.innings2.wickets,
      overs: scorecard.innings2.overs,
      runRate: scorecard.innings2.runRate,
      fours: scorecard.innings2.fours,
      sixes: scorecard.innings2.sixes,
      dots: scorecard.innings2.dots,
      extras: scorecard.innings2.extras,
      batters: scorecard.innings2.batters,
      bowlers: scorecard.innings2.bowlers,
      fallOfWickets: scorecard.innings2.fallOfWickets,
      overSummaries: scorecard.innings2.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bowler: o.bowler,
        isComplete: o.isComplete
      })),
      partnership: scorecard.innings2.partnership
    },
    topScorer,
    bestBowler,
    totalFours: scorecard.innings1.fours + scorecard.innings2.fours,
    totalSixes: scorecard.innings1.sixes + scorecard.innings2.sixes,
    totalExtras: scorecard.innings1.extras.total + scorecard.innings2.extras.total,
    latestBall: scorecard.latestBall
      ? {
          seq: scorecard.latestBall.seq,
          ballLabel: scorecard.latestBall.ballLabel,
          batter: scorecard.latestBall.batter,
          bowler: scorecard.latestBall.bowler,
          totalRuns: scorecard.latestBall.totalRuns,
          extraType: scorecard.latestBall.extraType,
          isWicket: scorecard.latestBall.isWicket,
          wicketType: scorecard.latestBall.wicketType
        }
      : null,
    summaries
  };
}

function deterministicAnswer(question, facts, scorecard) {
  const q = question.toLowerCase().trim();

  // Explicit refusal for out-of-scope / unknowable questions
  for (const pat of OUT_OF_SCOPE_PATTERNS) {
    if (pat.test(q)) {
      return {
        answer:
          "I can only answer questions using the stored ball-by-ball data for this match. I don't have data for that question.",
        grounded: true,
        refused: true,
        sources: ['guardrail:out-of-scope'],
        source: 'grounded-engine'
      };
    }
  }

  const allBatters = [...facts.innings1.batters, ...facts.innings2.batters];
  const allBowlers = [...facts.innings1.bowlers, ...facts.innings2.bowlers];
  const activeInn = scorecard.activeInnings === 1 ? facts.innings1 : facts.innings2;

  if (allBatters.length === 0 && !scorecard.latestBall) {
    return {
      answer: 'No deliveries have been recorded in this match cycle yet, so there are no stats to report.',
      grounded: true,
      refused: false,
      sources: ['match_state:empty'],
      source: 'grounded-engine'
    };
  }

  // Specific player lookup
  for (const b of allBatters) {
    const tokens = b.name.toLowerCase().replace('.', '').split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (last && last.length >= 3 && q.includes(last)) {
      return {
        answer: `${b.name} has scored ${b.runs} run${b.runs === 1 ? '' : 's'} off ${b.balls} ball${b.balls === 1 ? '' : 's'} (${b.fours} four${b.fours === 1 ? '' : 's'}, ${b.sixes} six${b.sixes === 1 ? '' : 'es'}, SR ${b.strikeRate}) — ${b.dismissal}.`,
        grounded: true,
        refused: false,
        sources: [`batter:${b.name}`],
        source: 'grounded-engine'
      };
    }
  }
  for (const bw of allBowlers) {
    const tokens = bw.name.toLowerCase().replace('.', '').split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (last && last.length >= 3 && q.includes(last)) {
      return {
        answer: `${bw.name} has bowling figures of ${bw.wickets}/${bw.runs} in ${bw.overs} overs (economy ${bw.economy}, ${bw.dots} dot ball${bw.dots === 1 ? '' : 's'}, ${bw.wides} wide${bw.wides === 1 ? '' : 's'}, ${bw.noballs} no-ball${bw.noballs === 1 ? '' : 's'}).`,
        grounded: true,
        refused: false,
        sources: [`bowler:${bw.name}`],
        source: 'grounded-engine'
      };
    }
  }

  // Top scorer / most runs
  if (/(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer|best\s*batter|best\s*batsman)/.test(q)) {
    const top = facts.topScorer;
    if (!top) {
      return {
        answer: 'No batting figures are recorded yet.',
        grounded: true,
        refused: false,
        sources: ['batters'],
        source: 'grounded-engine'
      };
    }
    return {
      answer: `${top.name} (${top.team}) is the top scorer with ${top.runs} run${top.runs === 1 ? '' : 's'} off ${top.balls} ball${top.balls === 1 ? '' : 's'} (${top.fours} four${top.fours === 1 ? '' : 's'}, ${top.sixes} six${top.sixes === 1 ? '' : 'es'}, SR ${top.strikeRate}).`,
      grounded: true,
      refused: false,
      sources: [`batter:${top.name}`, `innings:${top.innings}`],
      source: 'grounded-engine'
    };
  }

  // Best bowler / most wickets
  if (/(best\s*bowler|top\s*bowler|most\s*wickets|leading\s*wicket|wicket\s*taker)/.test(q)) {
    const best = facts.bestBowler;
    if (!best) {
      return {
        answer: 'No bowling figures are recorded yet.',
        grounded: true,
        refused: false,
        sources: ['bowlers'],
        source: 'grounded-engine'
      };
    }
    return {
      answer: `${best.name} (${best.team}) is the leading bowler with ${best.wickets}/${best.runs} in ${best.overs} overs (economy ${best.economy}).`,
      grounded: true,
      refused: false,
      sources: [`bowler:${best.name}`, `innings:${best.innings}`],
      source: 'grounded-engine'
    };
  }

  // Highest strike rate
  if (/(strike\s*rate|fastest\s*batter|fastest\s*runs)/.test(q)) {
    const qualified = [...allBatters].filter((b) => b.balls > 0).sort((a, b) => b.strikeRate - a.strikeRate);
    const best = qualified[0];
    if (best) {
      return {
        answer: `${best.name} has the highest strike rate at ${best.strikeRate} (${best.runs} off ${best.balls} balls).`,
        grounded: true,
        refused: false,
        sources: [`batter:${best.name}`],
        source: 'grounded-engine'
      };
    }
  }

  // Economy
  if (/(economy|most\s*economical|tightest\s*bowler)/.test(q)) {
    const qualified = [...allBowlers].filter((b) => b.legalBalls > 0).sort((a, b) => a.economy - b.economy);
    const best = qualified[0];
    if (best) {
      return {
        answer: `${best.name} has the best economy rate at ${best.economy} (${best.wickets}/${best.runs} in ${best.overs} overs).`,
        grounded: true,
        refused: false,
        sources: [`bowler:${best.name}`],
        source: 'grounded-engine'
      };
    }
  }

  // Specific over lookup e.g. "over 2"
  const overMatch = q.match(/\bover\s*(\d+)\b/);
  if (overMatch) {
    const ovNum = Number(overMatch[1]);
    const ov =
      activeInn.overSummaries.find((o) => o.over === ovNum) ||
      facts.innings1.overSummaries.find((o) => o.over === ovNum);
    if (ov) {
      return {
        answer: `In over ${ov.over}, ${ov.bowler} conceded ${ov.runs} run${ov.runs === 1 ? '' : 's'} and took ${ov.wickets} wicket${ov.wickets === 1 ? '' : 's'}.`,
        grounded: true,
        refused: false,
        sources: [`over:${ov.over}`],
        source: 'grounded-engine'
      };
    }
    return {
      answer: `Over ${ovNum} has not been bowled yet in the stored data for this match cycle.`,
      grounded: true,
      refused: true,
      sources: ['guardrail:unbowled-over'],
      source: 'grounded-engine'
    };
  }

  // Boundaries / sixes / fours
  if (/(six|sixes|6s)/.test(q) && !/(four|fours|4s|boundar)/.test(q)) {
    return {
      answer: `There have been ${facts.totalSixes} six${facts.totalSixes === 1 ? '' : 'es'} in this match (${facts.innings1.sixes} by ${facts.innings1.code}, ${facts.innings2.sixes} by ${facts.innings2.code}).`,
      grounded: true,
      refused: false,
      sources: ['scorecard:sixes'],
      source: 'grounded-engine'
    };
  }
  if (/(four|fours|4s)/.test(q) && !/(six|sixes|6s|boundar)/.test(q)) {
    return {
      answer: `There have been ${facts.totalFours} four${facts.totalFours === 1 ? '' : 's'} in this match (${facts.innings1.fours} by ${facts.innings1.code}, ${facts.innings2.fours} by ${facts.innings2.code}).`,
      grounded: true,
      refused: false,
      sources: ['scorecard:fours'],
      source: 'grounded-engine'
    };
  }
  if (/(boundar)/.test(q)) {
    return {
      answer: `Total boundaries so far: ${facts.totalFours} fours and ${facts.totalSixes} sixes (${facts.innings1.code}: ${facts.innings1.fours}x4, ${facts.innings1.sixes}x6; ${facts.innings2.code}: ${facts.innings2.fours}x4, ${facts.innings2.sixes}x6).`,
      grounded: true,
      refused: false,
      sources: ['scorecard:boundaries'],
      source: 'grounded-engine'
    };
  }

  // Extras
  if (/(extra|wide|no-?ball|bye)/.test(q)) {
    const e = activeInn.extras;
    return {
      answer: `${activeInn.team} have received ${e.total} extra${e.total === 1 ? '' : 's'} in innings ${scorecard.activeInnings} (${e.wides} wides, ${e.noballs} no-balls, ${e.byes} byes, ${e.legbyes} leg byes). Match total extras: ${facts.totalExtras}.`,
      grounded: true,
      refused: false,
      sources: ['scorecard:extras'],
      source: 'grounded-engine'
    };
  }

  // Fall of wickets / wickets
  if (/(wicket|out|dismiss|fall)/.test(q)) {
    const fow = activeInn.fallOfWickets;
    if (fow.length === 0) {
      return {
        answer: `${activeInn.team} have not lost any wickets yet in innings ${scorecard.activeInnings} (${activeInn.runs}/0 in ${activeInn.overs} overs).`,
        grounded: true,
        refused: false,
        sources: ['scorecard:fow'],
        source: 'grounded-engine'
      };
    }
    const last = fow[fow.length - 1];
    return {
      answer: `${activeInn.team} are ${activeInn.runs}/${activeInn.wickets}. Most recent wicket: ${last.batter} (${last.wicketType} by ${last.bowler}) at ${last.score}/${last.wicket} on ball ${last.ballLabel}.`,
      grounded: true,
      refused: false,
      sources: ['scorecard:fow'],
      source: 'grounded-engine'
    };
  }

  // Partnership
  if (/partnership/.test(q)) {
    const p = activeInn.partnership;
    return {
      answer: `The current partnership for ${activeInn.team} is ${p.runs} run${p.runs === 1 ? '' : 's'} off ${p.balls} ball${p.balls === 1 ? '' : 's'}${p.batters.length === 2 ? ` between ${p.batters[0]} and ${p.batters[1]}` : ''}.`,
      grounded: true,
      refused: false,
      sources: ['scorecard:partnership'],
      source: 'grounded-engine'
    };
  }

  // Last ball
  if (/(last\s*ball|latest\s*ball|previous\s*ball|what\s*just\s*happened)/.test(q)) {
    const lb = facts.latestBall;
    if (!lb) {
      return {
        answer: 'No deliveries recorded yet.',
        grounded: true,
        refused: false,
        sources: ['latest_ball'],
        source: 'grounded-engine'
      };
    }
    const desc = lb.isWicket
      ? `a WICKET (${lb.wicketType})`
      : lb.extraType
        ? `${lb.totalRuns} run${lb.totalRuns === 1 ? '' : 's'} (${lb.extraType})`
        : `${lb.totalRuns} run${lb.totalRuns === 1 ? '' : 's'}`;
    return {
      answer: `Ball #${lb.seq} (${lb.ballLabel}): ${lb.bowler} to ${lb.batter} — ${desc}.`,
      grounded: true,
      refused: false,
      sources: [`ball:seq:${lb.seq}`],
      source: 'grounded-engine'
    };
  }

  // Target / required rate / chase / equation
  if (/(target|need|required|rrr|chase|equation)/.test(q)) {
    if (scorecard.target === null) {
      return {
        answer: `Innings 1 is still underway (${facts.innings1.team} are ${facts.innings1.runs}/${facts.innings1.wickets} in ${facts.innings1.overs} overs), so no target has been set yet.`,
        grounded: true,
        refused: false,
        sources: ['scorecard:current'],
        source: 'grounded-engine'
      };
    }
    return {
      answer: `The target is ${scorecard.target}. ${scorecard.equationText}${scorecard.requiredRunRate !== null ? ` (required run rate ${scorecard.requiredRunRate}).` : '.'}`,
      grounded: true,
      refused: false,
      sources: ['scorecard:chase'],
      source: 'grounded-engine'
    };
  }

  // Run rate / score / overs / status
  if (/(score|run\s*rate|crr|overs|status|summary|how\s+is\s+the\s+match|who\s+is\s+batting)/.test(q)) {
    const chasePart = scorecard.target !== null ? ` Chasing ${scorecard.target} (${scorecard.equationText}).` : '';
    return {
      answer: `${scorecard.battingTeam} are ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs (CRR ${scorecard.runRate}) during innings ${scorecard.activeInnings}.${chasePart}`,
      grounded: true,
      refused: false,
      sources: [`scorecard:innings:${scorecard.activeInnings}`],
      source: 'grounded-engine'
    };
  }

  // Anything else outside our stored stats -> honest refusal (never invent!)
  return {
    answer:
      "I don't have enough stored match data to answer that reliably. Try asking about the score, run rate, top scorer, best bowler, boundaries, extras, wickets, partnership, target, or a specific over.",
    grounded: true,
    refused: true,
    sources: ['guardrail:unmatched'],
    source: 'grounded-engine'
  };
}

/**
 * Answers a fan's question strictly from stored match data with numeric anti-hallucination verification.
 */
export async function answerMatchQuestion({ question, scorecard, match, summaries = [] }) {
  const cleanQ = String(question || '').trim();
  const facts = buildMatchFacts(scorecard, match, summaries);

  // Immediately refuse obviously out-of-scope questions before hitting any LLM
  for (const pat of OUT_OF_SCOPE_PATTERNS) {
    if (pat.test(cleanQ)) {
      return deterministicAnswer(cleanQ, facts, scorecard);
    }
  }

  if (config.llmProvider !== 'none') {
    const draft = await callLLM({
      system:
        'You are "Ask the match" for Krikbuzz Live. Answer the question in 1-2 crisp sentences using ONLY the provided match JSON facts. NEVER invent, estimate, or extrapolate any number, name, or fact. If the JSON does not contain the answer, respond: "I do not have stored match data to answer that."',
      prompt: `Match Facts JSON:\n${JSON.stringify(facts)}\n\nQuestion: ${cleanQ}`,
      maxTokens: 120,
      temperature: 0
    });

    if (draft) {
      const cleaned = draft.replace(/\s+/g, ' ').trim();
      const check = verifyNumbersGrounded(cleaned, facts);
      if (check.valid) {
        const refused = /do not have|don't have|not available|cannot answer/i.test(cleaned);
        return {
          answer: cleaned,
          grounded: true,
          refused,
          sources: refused ? ['guardrail:llm-refusal'] : [`llm:${config.llmProvider}`, 'scorecard:db'],
          source: `llm:${config.llmProvider}`
        };
      }
      // Anti-hallucination fallback triggered!
    }
  }

  return deterministicAnswer(cleanQ, facts, scorecard);
}

/**
 * G2: Generates 3 crisp grounded highlights when an innings concludes.
 */
export async function generateInningsSummaryHighlights(inningsData, match) {
  const topBatter = [...inningsData.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const bestBowler =
    [...inningsData.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;
  const biggestOver =
    [...inningsData.overSummaries].sort((a, b) => b.runs - a.runs || a.over - b.over)[0] || null;

  const fallbackHighlights = [
    `${inningsData.battingTeam} posted ${inningsData.runs}/${inningsData.wickets} in ${inningsData.overs} overs at a run rate of ${inningsData.runRate} (${inningsData.fours} fours, ${inningsData.sixes} sixes).`,
    topBatter
      ? `Top batter: ${topBatter.name} made ${topBatter.runs} off ${topBatter.balls} balls (SR ${topBatter.strikeRate}).`
      : `Extras contributed ${inningsData.extras.total} runs to the innings total.`,
    bestBowler
      ? `Standout bowler: ${bestBowler.name} returned ${bestBowler.wickets}/${bestBowler.runs} in ${bestBowler.overs} overs${biggestOver ? `; biggest over was over ${biggestOver.over} (${biggestOver.runs} runs)` : ''}.`
      : biggestOver
        ? `Biggest over: Over ${biggestOver.over} yielded ${biggestOver.runs} runs.`
        : `Bowling unit conceded ${inningsData.extras.total} extras across ${formatOvers(inningsData.legalBalls)} overs.`
  ];

  const facts = {
    team: inningsData.battingTeam,
    runs: inningsData.runs,
    wickets: inningsData.wickets,
    overs: inningsData.overs,
    runRate: inningsData.runRate,
    fours: inningsData.fours,
    sixes: inningsData.sixes,
    extras: inningsData.extras.total,
    topBatter,
    bestBowler,
    biggestOver,
    matchTitle: match.title
  };

  if (config.llmProvider !== 'none') {
    const draft = await callLLM({
      system:
        'Summarize this completed cricket innings into EXACTLY 3 short bullet highlights (one line each, no markdown symbols, separated by newlines) using ONLY the JSON facts. Never invent any number.',
      prompt: JSON.stringify(facts),
      maxTokens: 160,
      temperature: 0.2
    });
    if (draft) {
      const lines = draft
        .split('\n')
        .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter(Boolean)
        .slice(0, 3);
      if (lines.length === 3 && verifyNumbersGrounded(lines.join(' '), facts).valid) {
        return { highlights: lines, source: `llm:${config.llmProvider}` };
      }
    }
  }

  return { highlights: fallbackHighlights, source: 'grounded-engine' };
}
