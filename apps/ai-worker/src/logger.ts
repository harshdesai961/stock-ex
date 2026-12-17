import { pino } from 'pino';

// The worker's logger (repo rule: logs go through pino with redaction). Job logs carry kinds,
// counts and timings only; these paths are a second line of defence if a field slips in.
export const REDACT_PATHS = [
  'question',
  'prompt',
  'system',
  'user',
  'answer',
  'thought',
  'apiKey',
  'authorization',
  '*.question',
  '*.prompt',
  '*.answer',
  '*.thought',
  '*.apiKey',
  '*.authorization',
];

export const logger = pino({
  name: 'ai-worker',
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
});
