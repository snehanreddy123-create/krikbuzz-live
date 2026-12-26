import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { config } from './config.js';

export const TEAMS = {
  demo: {
    id: 'demo',
    title: 'India vs Australia',
    shortTitle: 'IND vs AUS',
    format: 'T5 Live Thriller',
    venue: 'M. Chinnaswamy Stadium, Bengaluru',
    teamA: 'India',
    teamACode: 'IND',
    teamAColor: '#3B82F6',
    teamB: 'Australia',
    teamBCode: 'AUS',
    teamBColor: '#F59E0B',
    battersA: [
      'R. Sharma',
      'V. Kohli',
      'S. Yadav',
      'H. Pandya',
      'R. Pant',
      'R. Jadeja',
      'A. Patel',
      'J. Bumrah',
      'M. Siraj',
      'K. Yadav',
      'A. Singh'
    ],
    bowlersA: ['J. Bumrah', 'M. Siraj', 'A. Singh', 'H. Pandya', 'K. Yadav'],
    battersB: [
      'T. Head',
      'M. Marsh',
      'G. Maxwell',
      'M. Stoinis',
      'J. Inglis',
      'T. David',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
      'S. Abbott'
    ],
    bowlersB: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell']
  }
};

export function createDatabase(dbPath = config.dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      short_title TEXT NOT NULL,
      format TEXT NOT NULL,
      venue TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_a_code TEXT NOT NULL,
      team_a_color TEXT NOT NULL,
      team_b TEXT NOT NULL,
      team_b_code TEXT NOT NULL,
      team_b_color TEXT NOT NULL,
      overs_per_innings INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'live',
      current_cycle INTEGER NOT NULL DEFAULT 1,
      current_innings INTEGER NOT NULL DEFAULT 1,
      last_seq INTEGER NOT NULL DEFAULT 0,
      winner TEXT,
      result_text TEXT,
      simulator_paused INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      legal_ball_number INTEGER NOT NULL,
      ball_label TEXT NOT NULL,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_batter INTEGER NOT NULL DEFAULT 0,
      runs_extras INTEGER NOT NULL DEFAULT 0,
      total_runs INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_legal INTEGER NOT NULL DEFAULT 1,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_batter TEXT,
      shot_zone TEXT,
      commentary TEXT,
      commentary_source TEXT,
      commentary_status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      UNIQUE (match_id, seq),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls (match_id, cycle, innings, over);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'scored')) DEFAULT 'pending',
      actual_runs INTEGER,
      actual_bucket TEXT,
      points INTEGER,
      created_at TEXT NOT NULL,
      scored_at TEXT,
      UNIQUE (match_id, cycle, user_id, innings, over),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions (match_id, cycle, innings, over);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_time ON chat_messages (match_id, created_at);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      batting_team TEXT NOT NULL,
      runs INTEGER NOT NULL,
      wickets INTEGER NOT NULL,
      overs TEXT NOT NULL,
      run_rate REAL NOT NULL,
      highlights_json TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (match_id, cycle, innings),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
  `);

  return db;
}

export function seedInitialData(db, options = {}) {
  const now = new Date().toISOString();
  const adminEmail = (options.adminEmail || config.adminEmail).toLowerCase();
  const adminPassword = options.adminPassword || config.adminPassword;
  const adminName = options.adminName || config.adminName;
  const oversPerInnings = options.oversPerInnings || config.demoOversPerInnings;

  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!existingAdmin) {
    const hash = bcrypt.hashSync(adminPassword, 10);
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, role, created_at)
      VALUES (?, ?, ?, ?, 'admin', ?)
    `).run(crypto.randomUUID(), adminEmail, hash, adminName, now);
  }

  const t = TEAMS.demo;
  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    db.prepare(`
      INSERT INTO matches (
        id, title, short_title, format, venue,
        team_a, team_a_code, team_a_color,
        team_b, team_b_code, team_b_color,
        overs_per_innings, status, current_cycle, current_innings, last_seq,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', 1, 1, 0, ?, ?)
    `).run(
      t.id,
      t.title,
      t.shortTitle,
      t.format,
      t.venue,
      t.teamA,
      t.teamACode,
      t.teamAColor,
      t.teamB,
      t.teamBCode,
      t.teamBColor,
      oversPerInnings,
      now,
      now
    );
  }

  // Seed friendly welcome chat messages once if empty
  const chatCount = db.prepare('SELECT COUNT(*) as c FROM chat_messages WHERE match_id = ?').get('demo').c;
  if (chatCount === 0) {
    const admin = db.prepare('SELECT id, name, role FROM users WHERE email = ?').get(adminEmail);
    if (admin) {
      db.prepare(`
        INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
        VALUES (?, 'demo', ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        admin.id,
        admin.name,
        admin.role,
        'Welcome to Krikbuzz Live! Predict the next over runs bucket and cheer responsibly.',
        now
      );
    }
  }
}

export function mapBallRow(row) {
  if (!row) return null;
  return {
    seq: row.seq,
    matchId: row.match_id,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ball_in_over,
    legalBallNumber: row.legal_ball_number,
    ballLabel: row.ball_label,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    runsBatter: row.runs_batter,
    runsExtras: row.runs_extras,
    totalRuns: row.total_runs,
    extraType: row.extra_type || null,
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type || null,
    dismissedBatter: row.dismissed_batter || null,
    shotZone: row.shot_zone || null,
    commentary: row.commentary || null,
    commentarySource: row.commentary_source || null,
    commentaryStatus: row.commentary_status || 'pending',
    createdAt: row.created_at
  };
}

export function mapMatchRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    shortTitle: row.short_title,
    format: row.format,
    venue: row.venue,
    teamA: row.team_a,
    teamACode: row.team_a_code,
    teamAColor: row.team_a_color,
    teamB: row.team_b,
    teamBCode: row.team_b_code,
    teamBColor: row.team_b_color,
    oversPerInnings: row.overs_per_innings,
    status: row.status,
    currentCycle: row.current_cycle,
    currentInnings: row.current_innings,
    lastSeq: row.last_seq,
    winner: row.winner || null,
    resultText: row.result_text || null,
    simulatorPaused: Boolean(row.simulator_paused),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
