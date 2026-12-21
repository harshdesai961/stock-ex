'use server';

import { acceptPolicy, confirmAge, setAvatar } from '@stock-ex/db';
import { avatarSchema, POLICY_VERSION } from '@stock-ex/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/lib/db';
import { getSession } from '@/lib/session';

// The user always comes from the session cookie, never from the form (architecture rule:
// identity comes only from the verified session).
// Server actions are POSTs that Next.js checks against the page's origin.

/** Records the 18+ confirmation for an account made through Google and friends. */
export async function confirmAgeAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect('/login');
  if (formData.get('ageConfirmed') !== 'yes') return;
  await confirmAge(getDb(), session.user.id);
  revalidatePath('/account');
}

/**
 * Records that the account accepted the current Privacy Policy and Terms: social sign-ups, and
 * everyone again whenever POLICY_VERSION changes (docs/PERSISTENCE_PLAN.md P14).
 */
export async function acceptPolicyAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect('/login');
  if (formData.get('policyAccepted') !== 'yes') return;
  await acceptPolicy(getDb(), session.user.id, POLICY_VERSION);
  revalidatePath('/account');
}

/** Saves the avatar picked from the fixed set; anything else is refused by the schema. */
export async function setAvatarAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect('/login');
  const parsed = avatarSchema.safeParse({
    icon: formData.get('icon'),
    color: formData.get('color'),
  });
  if (!parsed.success) return;
  await setAvatar(getDb(), session.user.id, parsed.data.icon, parsed.data.color);
  revalidatePath('/account');
  revalidatePath('/leaderboards');
}
