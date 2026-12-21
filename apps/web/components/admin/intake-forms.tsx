'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import hi from '../../i18n/hi.json';
import { ApiError, type AdminPage, type AdminSource } from '../../lib/admin-api';
import { useAuth } from './auth-provider';

const t = hi.admin.intake;
const errors: Record<string, string> = hi.admin.errors;

const messageFor = (error: unknown): string =>
  errors[error instanceof ApiError ? error.code : 'UNKNOWN'] ?? hi.admin.errors.UNKNOWN;

const field = 'mt-1 block w-full rounded-ctl border border-line bg-surface px-3 py-1 text-ink';
const button = 'rounded-ctl border border-line px-3 py-1 text-ink disabled:opacity-60';

type Notice = { text: string; error: boolean } | null;
interface Result {
  duplicate: boolean;
}

/** `/admin/intake` (Feature005 §10): paste a link, or upload notice photos and press notes. */
export function IntakeForms() {
  const { authedCall } = useAuth();
  const [sources, setSources] = useState<AdminSource[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = await authedCall<AdminPage<AdminSource>>('/admin/sources?page=1&limit=100');
      setSources(page.items);
    } catch (error) {
      setNotice({ text: messageFor(error), error: true });
    }
  }, [authedCall]);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(event: FormEvent<HTMLFormElement>, path: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    // An empty file input still sends a nameless, empty part.
    const screenshot = data.get('screenshot');
    if (screenshot instanceof File && screenshot.size === 0) data.delete('screenshot');
    setBusy(true);
    setNotice(null);
    try {
      const result = await authedCall<Result | { items: Result[] }>(path, {
        method: 'POST',
        body: data,
      });
      const all = 'items' in result ? result.items : [result];
      setNotice({ text: all.every((r) => r.duplicate) ? t.duplicate : t.saved, error: false });
      form.reset();
    } catch (error) {
      setNotice({ text: messageFor(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  const sourceSelect = (
    <label className="block">
      {t.source}
      <select name="sourceKey" required defaultValue="" className={field}>
        <option value="" disabled>
          {t.chooseSource}
        </option>
        {sources.map((source) => (
          <option key={source.key} value={source.key}>
            {source.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="max-w-xl space-y-8 text-ink">
      <h1 className="font-head text-[20px]">{t.title}</h1>
      {notice && (
        <p role={notice.error ? 'alert' : 'status'} className="text-ink">
          {notice.text}
        </p>
      )}
      <form
        aria-label={t.linkTitle}
        className="space-y-3"
        onSubmit={(event) => void send(event, '/admin/intake/link')}
      >
        <h2 className="font-head">{t.linkTitle}</h2>
        <label className="block">
          {t.url}
          <input name="url" type="url" required className={field} />
        </label>
        {sourceSelect}
        <label className="block">
          {t.screenshot}
          <input
            name="screenshot"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className={field}
          />
        </label>
        <label className="block">
          {t.note}
          <textarea name="note" maxLength={1000} className={field} />
        </label>
        <button type="submit" disabled={busy} className={button}>
          {t.submitLink}
        </button>
      </form>
      <form
        aria-label={t.uploadTitle}
        className="space-y-3"
        onSubmit={(event) => void send(event, '/admin/intake/upload')}
      >
        <h2 className="font-head">{t.uploadTitle}</h2>
        <label className="block">
          {t.kind}
          <select name="kind" required className={field}>
            <option value="photo_upload">{t.photo}</option>
            <option value="press_note">{t.pressNote}</option>
          </select>
        </label>
        {sourceSelect}
        <label className="block">
          {t.dateSeen}
          <input name="dateSeen" type="date" required className={field} />
        </label>
        <label className="block">
          {t.location}
          <input name="location" maxLength={200} className={field} />
        </label>
        <label className="block">
          {t.files}
          <input
            name="files"
            type="file"
            multiple
            required
            accept="application/pdf,image/png,image/jpeg,image/webp"
            className={field}
          />
        </label>
        <button type="submit" disabled={busy} className={button}>
          {t.submitUpload}
        </button>
      </form>
    </div>
  );
}
