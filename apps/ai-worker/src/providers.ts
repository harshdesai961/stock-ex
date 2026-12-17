import type { WorkerEnv } from '@stock-ex/shared/env';
import { localEmbedder } from './model/local.js';
import { OpenAiCompatibleChat, OpenAiCompatibleEmbedder } from './model/openai-compatible.js';
import { NO_MODEL, type ChatModel, type Embedder } from './model/types.js';

// Which model and embedder this worker uses (docs/AI_PLAN.md A4). Without a key or a model name
// there is no chat model (every feature uses its fallback) and embeddings come from the local
// hashing embedder, so retrieval still works offline.

export function chatModelFrom(env: WorkerEnv): ChatModel {
  return env.AI_API_KEY && env.AI_CHAT_MODEL
    ? new OpenAiCompatibleChat(env.AI_BASE_URL, env.AI_API_KEY, env.AI_CHAT_MODEL)
    : NO_MODEL;
}

export function embedderFrom(env: WorkerEnv): Embedder {
  const key = env.AI_EMBEDDING_API_KEY ?? env.AI_API_KEY;
  return key && env.AI_EMBEDDING_MODEL
    ? new OpenAiCompatibleEmbedder(
        env.AI_EMBEDDING_BASE_URL ?? env.AI_BASE_URL,
        key,
        env.AI_EMBEDDING_MODEL,
      )
    : localEmbedder;
}
