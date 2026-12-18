'use client';

import { DISPLAY_NAME_MAX, displayNameSchema } from '@stock-ex/shared';
import { LogOut, MonitorSmartphone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, type SyntheticEvent } from 'react';
import { authClient } from '@/lib/auth-client';
import { Field, inputClass } from './form-field';
import { PasswordInput } from './password-input';

const OFFLINE = 'We couldn’t reach the server. Check your connection and try again.';

/** Change the display name other players see. The server checks the same rules. */
export function DisplayNameForm({ current }: { current: string }) {
  const id = useId();
  const router = useRouter();
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | undefined>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setStatus('');
    const result = displayNameSchema.safeParse(name);
    if (!result.success) {
      setError(result.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    if (result.data === current) {
      setStatus('That’s already your name.');
      return;
    }
    setBusy(true);
    try {
      const { error: apiError } = await authClient.updateUser({ name: result.data });
      if (apiError) {
        if (apiError.status === 400 && apiError.message) setError(apiError.message);
        else setStatus('Couldn’t save just now. Please try again.');
        return;
      }
      setStatus('Saved.');
      router.refresh();
    } catch {
      setStatus(OFFLINE);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form noValidate onSubmit={(event) => void save(event)} className="space-y-3">
      <Field
        id={`${id}-name`}
        label="Display name"
        error={error}
        hint="Letters, numbers, spaces, dots, dashes or underscores."
      >
        <input
          id={`${id}-name`}
          value={name}
          maxLength={DISPLAY_NAME_MAX}
          autoComplete="nickname"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-name-error` : `${id}-name-hint`}
          onChange={(event) => {
            setName(event.target.value);
          }}
          className={inputClass(error)}
        />
      </Field>
      <div className="flex items-center gap-3">
        <button type="submit" aria-disabled={busy} className="btn-game btn-primary px-4 py-2">
          {busy ? 'Saving…' : 'Save name'}
        </button>
        <p role="status" className="text-sm text-accent-400">
          {status}
        </p>
      </div>
    </form>
  );
}

/** Sign out here, or end every session on every device (e.g. after using a shared computer). */
export function SignOutButtons() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const run = async (everywhere: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (everywhere) await authClient.revokeSessions();
      await authClient.signOut();
      router.push('/login?notice=signed_out');
      router.refresh();
    } catch {
      setBusy(false);
      setStatus(OFFLINE);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-disabled={busy}
          onClick={() => void run(false)}
          className="btn-game btn-ghost px-4 py-2"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Sign out
        </button>
        <button
          type="button"
          aria-disabled={busy}
          onClick={() => void run(true)}
          className="btn-game btn-dark px-4 py-2"
        >
          <MonitorSmartphone className="h-4 w-4" aria-hidden="true" />
          Sign out on every device
        </button>
      </div>
      <p role="status" className="mt-2 min-h-5 text-sm text-accent-400">
        {status}
      </p>
    </div>
  );
}

/**
 * "Delete my account" (spec 8, docs/PERSISTENCE_PLAN.md P11). Email accounts re-enter their
 * password; then everyone confirms through a link we email, valid for an hour, so a borrowed
 * session alone can't delete an account. The deletion itself happens when the link is opened.
 */
export function DeleteAccountForm({ needsPassword }: { needsPassword: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    setStatus('');
    if (needsPassword && password === '') {
      setError('Enter your password to continue.');
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      const { error: apiError } = await authClient.deleteUser({
        ...(needsPassword ? { password } : {}),
        callbackURL: '/goodbye',
      });
      setPassword('');
      if (apiError) {
        if (apiError.status === 400 || apiError.status === 401)
          setError('That password isn’t right.');
        else if (apiError.status === 429)
          setStatus('Too many tries. Wait a few minutes and try again.');
        else setStatus('Couldn’t start that just now. Please try again.');
        return;
      }
      setSent(true);
    } catch {
      setStatus(OFFLINE);
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <p role="status" className="text-sm text-accent-400">
        Check your inbox: we sent a link that deletes your account. It works for one hour, in this
        browser while you are signed in. Ignore it to keep your account.
      </p>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        className="btn-game btn-bear px-4 py-2"
        onClick={() => {
          setOpen(true);
        }}
      >
        Delete my account…
      </button>
    );
  }
  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="space-y-3">
      <p className="text-sm">
        This deletes your email, sign-in details, profile, stats and avatar for good, and signs you
        out everywhere. Your seats in other players’ saved games stay, as “Deleted player”. It can’t
        be undone.
      </p>
      {needsPassword ? (
        <Field id={`${id}-password`} label="Your password" error={error}>
          <PasswordInput
            id={`${id}-password`}
            value={password}
            onChange={setPassword}
            error={error}
            describedBy={error ? `${id}-password-error` : undefined}
            autoComplete="current-password"
          />
        </Field>
      ) : error ? (
        <p className="text-sm text-bear-400">{error}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" aria-disabled={busy} className="btn-game btn-bear px-4 py-2">
          {busy ? 'Sending…' : 'Email me the delete link'}
        </button>
        <button
          type="button"
          className="btn-game btn-ghost px-4 py-2"
          onClick={() => {
            setOpen(false);
            setPassword('');
            setError(undefined);
          }}
        >
          Keep my account
        </button>
      </div>
      <p role="status" className="min-h-5 text-sm text-accent-400">
        {status}
      </p>
    </form>
  );
}
