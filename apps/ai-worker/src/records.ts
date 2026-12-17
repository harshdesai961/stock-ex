import type { CompanyId } from '@stock-ex/engine';

// Typed lookups into the engine's per-company and per-player records, in one place so the
// object-injection lint stays on everywhere else (the engine does the same in core/state.ts).

/* eslint-disable security/detect-object-injection -- keys are CompanyIds from COMPANIES or player ids from engine state, never request input */
export function byCompany<V>(record: Readonly<Record<CompanyId, V>>, id: CompanyId): V {
  return record[id];
}

export function byPlayer<V>(record: Readonly<Record<string, V>>, id: string): V | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}
/* eslint-enable security/detect-object-injection */
