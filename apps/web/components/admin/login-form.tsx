'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import hi from '../../i18n/hi.json';
import { ApiError } from '../../lib/admin-api';
import { useAuth } from './auth-provider';

const PASSWORD_MIN = 12;
const t = hi.admin;
const errors: Record<string, string> = t.errors;

const messageFor = (error: unknown): string =>
  errors[error instanceof ApiError ? error.code : 'UNKNOWN'] ?? t.errors.UNKNOWN;

const inputClass = 'mt-1 block w-full rounded-ctl border border-line bg-surface px-3 py-2 text-ink';
const buttonClass =
  'mt-4 w-full rounded-ctl bg-primary px-4 py-2 font-head text-primary-ink disabled:opacity-60';

function Field(props: {
  id: string;
  label: string;
  type?: string;
  value: string;
  onChange(value: string): void;
  autoComplete: string;
  inputMode?: 'numeric';
}) {
  return (
    <div className="mt-3">
      <label htmlFor={props.id} className="block text-ink-2">
        {props.label}
      </label>
      <input
        id={props.id}
        name={props.id}
        type={props.type ?? 'text'}
        inputMode={props.inputMode}
        autoComplete={props.autoComplete}
        required
        className={inputClass}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  );
}

function ErrorLine({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="mt-3 rounded-ctl bg-alert-bg px-3 py-2 text-alert">
      {message}
    </p>
  ) : null;
}

function CredentialsStep({ onDone }: { onDone(mustChange: boolean): void }) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await signIn(email.trim(), password, needTotp ? totp.trim() : undefined);
      onDone(user.mustChangePassword);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'AUTH_TOTP_REQUIRED') setNeedTotp(true);
      else setError(messageFor(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby="login-title">
      <h1 id="login-title" className="font-head text-[28px] text-ink">
        {t.login.title}
      </h1>
      <Field
        id="email"
        label={t.login.email}
        type="email"
        autoComplete="username"
        value={email}
        onChange={setEmail}
      />
      <Field
        id="password"
        label={t.login.password}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
      />
      {needTotp ? (
        <>
          <p className="mt-3 text-ink-2">{t.login.totpHelp}</p>
          <Field
            id="totp"
            label={t.login.totp}
            autoComplete="one-time-code"
            inputMode="numeric"
            value={totp}
            onChange={setTotp}
          />
        </>
      ) : null}
      <ErrorLine message={error} />
      <button type="submit" disabled={busy} className={buttonClass}>
        {busy ? t.login.busy : t.login.submit}
      </button>
    </form>
  );
}

function ChangePasswordStep({ onDone }: { onDone(): void }) {
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (next.length < PASSWORD_MIN) return setError(t.change.tooShort);
    if (next !== again) return setError(t.change.mismatch);
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      onDone();
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby="change-title">
      <h1 id="change-title" className="font-head text-[28px] text-ink">
        {t.change.title}
      </h1>
      <p className="mt-2 text-ink-2">{t.change.intro}</p>
      <Field
        id="current-password"
        label={t.change.current}
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={setCurrent}
      />
      <Field
        id="new-password"
        label={t.change.new}
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={setNext}
      />
      <Field
        id="confirm-password"
        label={t.change.confirm}
        type="password"
        autoComplete="new-password"
        value={again}
        onChange={setAgain}
      />
      <ErrorLine message={error} />
      <button type="submit" disabled={busy} className={buttonClass}>
        {busy ? t.login.busy : t.change.submit}
      </button>
    </form>
  );
}

/** Sign in (with a TOTP step when the account has one), then the forced password change. */
export function LoginForm() {
  const router = useRouter();
  const { status, user } = useAuth();
  const mustChange = status === 'signedIn' && Boolean(user?.mustChangePassword);

  useEffect(() => {
    if (status === 'signedIn' && user && !user.mustChangePassword) router.replace('/admin');
  }, [status, user, router]);

  if (status === 'loading') return <p className="text-ink-2">{t.loading}</p>;
  if (mustChange) return <ChangePasswordStep onDone={() => router.replace('/admin')} />;
  return <CredentialsStep onDone={(must) => (must ? undefined : router.replace('/admin'))} />;
}
