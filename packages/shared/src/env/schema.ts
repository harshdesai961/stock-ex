import { z } from 'zod';

// Every app validates its own slice of the root .env at start-up (spec 11.1, OWASP A02).
// Error messages name the variable and the problem, never the value.

/** Values copied from .env.example that were never replaced. */
const PLACEHOLDER = /CHANGE-ME/i;

/** Optional variables are written as `KEY=` in .env; treat the empty string as "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

/** ≥ 32 random bytes, i.e. ≥ 43 characters of base64url (spec 12.1 A04). */
export const secret = z
  .string()
  .min(43, 'must be at least 32 random bytes (43+ base64url characters)')
  .refine((v) => !PLACEHOLDER.test(v), 'still has the CHANGE-ME placeholder from .env.example');

/** Strict "true" / "false"; anything else is an error rather than silently false. */
export const booleanFlag = z.enum(['true', 'false']).transform((v) => v === 'true');

const url = z.url();

const postgresUrl = z
  .url()
  .refine(
    (v) => v.startsWith('postgres://') || v.startsWith('postgresql://'),
    'must be a postgres:// URL',
  )
  .refine((v) => !PLACEHOLDER.test(v), 'still has the CHANGE-ME placeholder from .env.example');

const redisUrl = z
  .url()
  .refine((v) => v.startsWith('redis://') || v.startsWith('rediss://'), 'must be a redis:// URL')
  .refine((v) => !PLACEHOLDER.test(v), 'still has the CHANGE-ME placeholder from .env.example');

const port = z.coerce.number().int().min(1).max(65535);

export const commonEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export const dbEnvSchema = z.object({
  DATABASE_URL: postgresUrl,
  DATABASE_MIGRATION_URL: postgresUrl,
  APP_DB_USER: z
    .string()
    .regex(/^[a-z_][a-z0-9_]{0,62}$/, 'must be a lowercase Postgres role name'),
  APP_DB_PASSWORD: z
    .string()
    .min(16, 'must be at least 16 characters')
    .refine((v) => !PLACEHOLDER.test(v), 'still has the CHANGE-ME placeholder from .env.example'),
});

/**
 * Outgoing email (docs/EMAIL.md), read by the web app (verification, password reset, account
 * deletion) and the game server (inactivity notices). Without SMTP_HOST, development prints each
 * email to the terminal and production refuses to send.
 */
const mailFields = {
  SMTP_HOST: optional(z.string()),
  SMTP_PORT: port.default(587),
  /** true = TLS from the first byte (port 465); false = STARTTLS upgrade (port 587). */
  SMTP_SECURE: booleanFlag.default(false),
  SMTP_USER: optional(z.string()),
  SMTP_PASSWORD: optional(z.string()),
  /** The From header, e.g. `stock-ex <no-reply@your-domain.com>`. */
  EMAIL_FROM: z.string().min(3).default('stock-ex <no-reply@localhost>'),
};

export const serverEnvSchema = commonEnvSchema.extend({
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl,
  WEB_URL: url,
  SERVER_HOST: z.string().min(1).default('127.0.0.1'),
  SERVER_PORT: port.default(4000),
  SOCKET_TOKEN_SECRET: secret,
  TRUST_PROXY: booleanFlag.default(false),
  ROOM_TTL_SECONDS: z.coerce.number().int().min(60).default(21600),
  SENTRY_DSN: optional(url),
  FEATURE_AI: booleanFlag.default(false),
  /** `fast` shortens every game timer for end-to-end tests; refused in production. */
  GAME_CLOCK: z.enum(['normal', 'fast']).default('normal'),
  ...mailFields,
});

export const webEnvSchema = commonEnvSchema
  .extend({
    DATABASE_URL: postgresUrl,
    WEB_URL: url,
    SERVER_URL: url,
    NEXT_PUBLIC_SERVER_URL: url,
    BETTER_AUTH_SECRET: secret,
    SOCKET_TOKEN_SECRET: secret,
    // Social sign-in: each button appears only when both its id and secret are set.
    GOOGLE_CLIENT_ID: optional(z.string()),
    GOOGLE_CLIENT_SECRET: optional(z.string()),
    DISCORD_CLIENT_ID: optional(z.string()),
    DISCORD_CLIENT_SECRET: optional(z.string()),
    FACEBOOK_CLIENT_ID: optional(z.string()),
    FACEBOOK_CLIENT_SECRET: optional(z.string()),
    TWITTER_CLIENT_ID: optional(z.string()),
    TWITTER_CLIENT_SECRET: optional(z.string()),
    ...mailFields,
    TURNSTILE_SITE_KEY: z.string().min(1),
    TURNSTILE_SECRET_KEY: z.string().min(1),
    SENTRY_DSN: optional(url),
    /** The published grievance mailbox (spec 12.3, docs/PERSISTENCE_PLAN.md P4). */
    GRIEVANCE_EMAIL: optional(z.email()),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.GRIEVANCE_EMAIL) {
      ctx.addIssue({
        code: 'custom',
        path: ['GRIEVANCE_EMAIL'],
        message: 'is required in production: the grievance page must show a real mailbox',
      });
    }
  });

export const workerEnvSchema = commonEnvSchema.extend({
  REDIS_URL: redisUrl,
  /** The app role: reads and writes rule_chunks (docs/AI_PLAN.md A7). */
  DATABASE_URL: postgresUrl,
  FEATURE_AI: booleanFlag.default(false),
  // The model provider: any OpenAI-compatible API (docs/AI_PLAN.md A4). Without AI_API_KEY,
  // AI_CHAT_MODEL and AI_EMBEDDING_MODEL the worker runs and answers with every fallback.
  AI_BASE_URL: url.default('https://api.openai.com/v1'),
  AI_API_KEY: optional(z.string().min(1)),
  AI_CHAT_MODEL: optional(z.string().min(1).max(100)),
  AI_EMBEDDING_MODEL: optional(z.string().min(1).max(100)),
  /** Embeddings from another provider; each falls back to the AI_ value above. */
  AI_EMBEDDING_BASE_URL: optional(url),
  AI_EMBEDDING_API_KEY: optional(z.string().min(1)),
  /** Spending guards (A12): model calls per day and per minute, across every worker. */
  AI_DAILY_CALL_BUDGET: z.coerce.number().int().min(0).default(2000),
  AI_CALLS_PER_MINUTE: z.coerce.number().int().min(0).default(60),
});

/** Variables docker-compose.yml reads; checked by `pnpm healthcheck`. */
export const composeEnvSchema = z.object({
  POSTGRES_USER: z.string().min(1),
  POSTGRES_PASSWORD: z
    .string()
    .min(16, 'must be at least 16 characters')
    .refine((v) => !PLACEHOLDER.test(v), 'still has the CHANGE-ME placeholder from .env.example'),
  POSTGRES_DB: z.string().min(1),
  REDIS_PASSWORD: z
    .string()
    .min(16, 'must be at least 16 characters')
    .refine((v) => !PLACEHOLDER.test(v), 'still has the CHANGE-ME placeholder from .env.example'),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type WebEnv = z.infer<typeof webEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;
export type DbEnv = z.infer<typeof dbEnvSchema>;
