export { createDb, type Db, type DbOptions } from './client.js';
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
