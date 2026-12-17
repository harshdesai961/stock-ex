import { base, node } from '@stock-ex/config/eslint';

export default [
  ...base(import.meta.dirname),
  ...node(),
  {
    // The developer CLIs (ai:ingest, ai:eval, ai:sim) print their reports.
    files: ['src/cli/**'],
    rules: { 'no-console': 'off' },
  },
];
