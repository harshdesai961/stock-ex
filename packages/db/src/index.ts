export {
  accountsDueDeletion,
  accountsDueNotice,
  acceptPolicy,
  consumeRateLimit,
  hasPassword,
  deleteAccount,
  deleteExpiredRows,
  deleteGamesWithoutAccounts,
  exportAccount,
  markNoticeSent,
  setAvatar,
  type AccountExport,
  type InactiveAccount,
} from './accounts.js';
export { createDb, type Db, type DbOptions } from './client.js';
export {
  allTimeWins,
  getGameForUser,
  getGameLog,
  getUserStats,
  listGamesForUser,
  publicProfiles,
  saveFinishedGame,
  winsSince,
  type GameSummary,
  type SavedGame,
  type SaveResult,
  type SeatSummary,
  type UserStats,
} from './games.js';
export { confirmAge, createProfile, getProfile, touchProfile, type Profile } from './profiles.js';
export {
  deleteRuleChunksExcept,
  getRuleChunks,
  ruleChunkState,
  searchRulesByText,
  searchRulesByVector,
  upsertRuleChunk,
  type RuleChunkHit,
  type RuleChunkInput,
} from './rules.js';
export { isLocalDatabaseUrl } from './safety.js';
export { EMBEDDING_DIMENSIONS } from './schema/rules.js';
export * as schema from './schema/index.js';
