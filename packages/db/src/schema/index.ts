// Drizzle table definitions (docs/PROJECT_SPEC.md section 7).
// Better Auth and profile tables (M4), saved games and stats (docs/PERSISTENCE_PLAN.md), and the
// rules assistant's index (M6).
export { accounts, rateLimits, sessions, users, verifications } from './auth.js';
export { gameEvents, gamePlayers, games } from './games.js';
export { profiles } from './profiles.js';
export { EMBEDDING_DIMENSIONS, ruleChunks } from './rules.js';
export { userStats } from './stats.js';
