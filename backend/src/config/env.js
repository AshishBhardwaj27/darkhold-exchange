import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  // Authentication
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('1h'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  // Comma-separated list of browser origins allowed to call the API
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  // Backpressure: reject new orders for a market once this many are already waiting.
  ORDER_QUEUE_MAX_DEPTH: z.coerce.number().int().positive().default(5000),

  // Exposes resource metrics for load tests. Never enable on a public server.
  BENCH_METRICS: z.string().default('false').transform((value) => value === 'true' || value === '1'),
  // Per-stage timings, MongoDB command counts and per-route handler times. Slows the server a little, so it is
  // separate from BENCH_METRICS and only switched on for diagnostic runs.
  BENCH_TRACE: z.string().default('false').transform((value) => value === 'true' || value === '1'),
  // Rate limits (per IP). NOTE: load tests must raise RATE_LIMIT_MAX, otherwise
  // the limiter itself will show up as "failed requests" in the results.
  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  console.error('Invalid environment configuration:');
  console.error(result.error.flatten().fieldErrors);
  process.exit(1);
}

if (result.data.NODE_ENV === 'production' && result.data.JWT_SECRET.includes('replace-me')) {
  console.error('Refusing to start in production with the placeholder JWT_SECRET.');
  process.exit(1);
}

export const env = Object.freeze(result.data);