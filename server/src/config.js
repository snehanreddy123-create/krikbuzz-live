import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(serverRoot, '..');

dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config({ path: path.join(serverRoot, '.env') });

const rawProvider = (process.env.LLM_PROVIDER || '').trim().toLowerCase();

function detectProvider() {
  if (rawProvider) return rawProvider;
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return 'none';
}

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-me-in-production-32bytes',
  tokenTtl: process.env.TOKEN_TTL || '7d',
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'Admin@1234',
  adminName: process.env.ADMIN_NAME || 'Match Admin',
  dbPath: path.resolve(serverRoot, process.env.DB_PATH || './data/krikbuzz.db'),
  enableSimulator: (process.env.ENABLE_SIMULATOR ?? 'true').toLowerCase() !== 'false',
  ballIntervalMs: Math.max(250, Math.min(3000, Number(process.env.BALL_INTERVAL_MS || 2500))),
  demoOversPerInnings: Math.max(2, Math.min(20, Number(process.env.DEMO_OVERS_PER_INNINGS || 5))),
  redisUrl: process.env.REDIS_URL || '',
  instanceId: process.env.INSTANCE_ID || `api-${process.pid}`,
  llmProvider: detectProvider(),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  llmModel: process.env.LLM_MODEL || '',
  serverRoot,
  repoRoot,
  clientDist: path.join(repoRoot, 'client', 'dist')
};
