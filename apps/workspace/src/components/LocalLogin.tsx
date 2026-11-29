import { useState, type FormEvent } from 'react';
import { ArrowRight, Moon, Shield, Sun } from 'lucide-react';
import type { Language } from '../types/privacy';

interface LocalLoginProps {
  lang: Language;
  theme: 'dark' | 'light';
  onChangeLang: (language: Language) => void;
  onToggleTheme: () => void;
  onLogin: (sessionToken: string) => void;
}

export function LocalLogin({ lang, theme, onChangeLang, onToggleTheme, onLogin }: LocalLoginProps) {
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<'invalid' | 'unavailable' | null>(null);
  const german = lang === 'de';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !code.trim()) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch('/login', {
        method: 'POST',
        credentials: 'omit',
        mode: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: code.trim() }),
      });
      if (response.status === 401) {
        setError('invalid');
        return;
      }
      if (!response.ok) throw new Error('Login unavailable');
      const payload = await response.json();
      const token: unknown = payload?.result?.token;
      if (payload?.ok !== true || typeof token !== 'string' || token.length === 0) {
        throw new Error('Unexpected login response');
      }
      onLogin(token);
    } catch {
      setError('unavailable');
    } finally {
      setCode('');
      setPending(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col px-4 sm:px-6 bg-[var(--bc-bg)]">
      <header className="flex items-center justify-between gap-3 mx-auto w-full max-w-7xl py-4 border-b border-[var(--bc-border)]">
        <div className="inline-flex items-center gap-2 text-sm font-mono font-semibold text-[var(--bc-accent)]">
          <Shield className="w-4 h-4" /> PrivacyGuard
        </div>
        <div className="flex items-center gap-2">
          {(['de', 'en'] as const).map((language) => (
            <button key={language} type="button" aria-pressed={language === lang} onClick={() => onChangeLang(language)} className="px-2 py-1.5 min-w-9 text-xs font-mono uppercase aria-pressed:text-[var(--bc-accent)] text-[var(--bc-muted)]">
              {language}
            </button>
          ))}
          <button type="button" onClick={onToggleTheme} aria-label={theme === 'dark' ? (german ? 'Helles Design' : 'Light theme') : (german ? 'Dunkles Design' : 'Dark theme')} className="p-2 border border-[var(--bc-border)] rounded-[2px] text-[var(--bc-ink)]">
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>
      <main className="flex flex-1 items-center w-full max-w-7xl mx-auto py-10 sm:pl-[10%]">
        <section className="w-full max-w-md space-y-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--bc-ink)]">
              {german ? 'Lokal anmelden' : 'Sign in locally'}
            </h1>
            <p id="login-hint" className="mt-2 text-sm text-[var(--bc-muted)]">
              {german ? 'Gib den Startcode des lokalen PrivacyGuard-Dienstes ein.' : 'Enter the launch code from the local PrivacyGuard service.'}
            </p>
          </div>
          <form onSubmit={submit} autoComplete="off" className="p-5 border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px] space-y-3">
            <label htmlFor="local-code" className="block text-xs font-mono text-[var(--bc-ink)]">{german ? 'Startcode' : 'Launch code'}</label>
            <input id="local-code" type="password" autoComplete="off" spellCheck={false} autoCapitalize="off" maxLength={128} value={code} onChange={(event) => setCode(event.target.value)} aria-describedby="login-hint" className="w-full min-h-10 p-2 text-sm font-mono border border-[var(--bc-border)] bg-[var(--bc-bg)] rounded-[2px]" />
            {error && (
              <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">
                {error === 'invalid'
                  ? (german ? 'Der Startcode ist ungültig.' : 'The launch code is invalid.')
                  : (german ? 'Der lokale Dienst ist nicht erreichbar.' : 'The local service is unavailable.')}
              </p>
            )}
            <button type="submit" disabled={!code.trim() || pending} className="min-h-10 px-3 flex items-center gap-2 text-xs font-mono font-semibold rounded-[2px] bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-50">
              {pending ? (german ? 'Wird angemeldet …' : 'Signing in …') : (german ? 'Anmelden' : 'Sign in')} <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
