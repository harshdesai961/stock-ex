import { z } from 'zod';

// Account profile choices (spec 8) and the legal-policy version (docs/PERSISTENCE_PLAN.md P14).

/** Avatars are a fixed set of icons × colours; the server rejects anything else (never URLs). */
export const AVATAR_ICONS = [
  'bull',
  'bear',
  'coins',
  'rocket',
  'crown',
  'briefcase',
  'gem',
  'landmark',
] as const;
export const AVATAR_COLORS = ['mint', 'coral', 'gold', 'sky', 'orange', 'sand'] as const;

export const avatarSchema = z
  .object({ icon: z.enum(AVATAR_ICONS), color: z.enum(AVATAR_COLORS) })
  .strict();
export type Avatar = z.infer<typeof avatarSchema>;
export const DEFAULT_AVATAR: Avatar = { icon: 'bull', color: 'mint' };

/** A stored avatar, or the default when it is missing or no longer in the set. */
export function avatarOf(icon: string | null | undefined, color: string | null | undefined) {
  const parsed = avatarSchema.safeParse({ icon, color });
  return parsed.success ? parsed.data : DEFAULT_AVATAR;
}

/**
 * The version of the Privacy Policy and Terms. Bump it when either changes in a way people
 * should agree to again; anyone who accepted an older version is asked at their next visit.
 */
export const POLICY_VERSION = '2026-12-18';

/** Accounts inactive this long are deleted (spec 12.3), after one notice this many days before. */
export const INACTIVE_ACCOUNT_YEARS = 3;
export const INACTIVITY_NOTICE_DAYS = 30;
