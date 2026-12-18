'use client';
import { useState } from 'react';
import { Spinner } from '@/components/Status';

export default function Login() {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(b.error ?? 'Gagal masuk'); return; }
      const rawNext = new URLSearchParams(window.location.search).get('next');
      let dest = '/';
      if (rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') && !rawNext.includes('\\')) {
        try {
          const parsed = new URL(rawNext, window.location.origin);
          if (parsed.origin === window.location.origin) dest = parsed.pathname + parsed.search + parsed.hash;
        } catch { /* fallback to '/' */ }
      }
      window.location.href = dest;
    } catch {
      setErr('Jaringan gagal, coba lagi');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="login">
      <form onSubmit={submit} className="panel stack appear">
        <div className="stack tight">
          <span className="login-brand" aria-hidden="true">Au</span>
          <h1>XAUUSD Research</h1>
          <p className="mute small">Masuk sebagai admin untuk membuka dashboard.</p>
        </div>
        <label className="field">Password admin
          <input type="password" name="password" autoComplete="current-password" spellCheck={false} value={pw} onChange={(e) => setPw(e.target.value)} required />
        </label>
        {err ? <div className="error small" role="alert" aria-live="polite">{err}</div> : null}
        <button type="submit" className="btn primary block" disabled={busy || !pw}>{busy ? <><Spinner />Memeriksa…</> : 'Masuk'}</button>
      </form>
    </main>
  );
}
