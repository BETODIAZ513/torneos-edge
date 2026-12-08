import { useEffect, useRef, useState } from 'react';
import type { Tournament } from '../../shared/types';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
          theme?: 'light' | 'dark' | 'auto';
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

interface RegisterFormProps {
  tournament: Tournament | null;
  siteKey: string;
  onRegistered: () => Promise<void>;
}

export default function RegisterForm({
  tournament,
  siteKey,
  onRegistered,
}: RegisterFormProps) {
  const [name, setName] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const widgetContainerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !widgetContainerRef.current || !window.turnstile) return false;
      if (widgetIdRef.current) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
      widgetIdRef.current = window.turnstile.render(widgetContainerRef.current, {
        sitekey: siteKey,
        action: 'register_team',
        theme: 'dark',
        callback: (t) => setToken(t),
        'expired-callback': () => setToken(''),
        'error-callback': () => setToken(''),
      });
      return true;
    };

    if (!mountWidget()) {
      const interval = window.setInterval(() => {
        if (mountWidget()) window.clearInterval(interval);
      }, 250);
      return () => {
        cancelled = true;
        window.clearInterval(interval);
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  if (!tournament) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center text-slate-400">
        Selecciona o crea un torneo primero.
      </div>
    );
  }

  if (tournament.status !== 'OPEN') {
    return (
      <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-6 text-sm text-amber-200">
        Las inscripciones para <strong>{tournament.name}</strong> ya están cerradas (estado:{' '}
        {tournament.status}).
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!token) {
      setFeedback({ type: 'err', text: 'Completa primero la verificación Turnstile.' });
      return;
    }

    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('name', name.trim());
      form.append('cf-turnstile-response', token);
      if (logoFile) {
        form.append('logo', logoFile);
      }

      const res = await fetch(
        `/api/tournaments/${encodeURIComponent(tournament.slug)}/participants`,
        {
          method: 'POST',
          body: form,
        },
      );
      const data = (await res.json()) as { error?: string };

      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'No se pudo completar la inscripción.' });
      } else {
        setFeedback({ type: 'ok', text: '¡Equipo inscrito y aprobado por moderación IA!' });
        setName('');
        setLogoFile(null);
        await onRegistered();
      }
    } catch {
      setFeedback({ type: 'err', text: 'Error de red enviando la inscripción.' });
    } finally {
      setSubmitting(false);
      setToken('');
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
      }
    }
  };

  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-slate-800 bg-slate-900 p-6">
      <h2 className="text-xl font-bold text-white">Inscribirse en {tournament.name}</h2>
      <p className="mt-1 text-sm text-slate-400">
        Validado con Cloudflare Turnstile (antibots), Workers AI (moderación de nombres) y R2
        (almacenamiento de logo).
      </p>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="team-name" className="block text-sm font-medium text-slate-200">
            Nombre del equipo o jugador
          </label>
          <input
            id="team-name"
            type="text"
            required
            minLength={2}
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej. Cóndores Ayacucho"
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-orange-500 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="team-logo" className="block text-sm font-medium text-slate-200">
            Logo del equipo (opcional · PNG, JPG o WebP · máx. 2 MB)
          </label>
          <input
            id="team-logo"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => setLogoFile(e.target.files?.[0] ?? null)}
            className="mt-1.5 block w-full text-sm text-slate-300 file:mr-4 file:rounded-lg file:border-0 file:bg-slate-800 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-slate-700"
          />
        </div>

        <div>
          <div ref={widgetContainerRef} className="min-h-[65px]" />
        </div>

        {feedback && (
          <div
            className={`rounded-xl border p-3 text-sm ${
              feedback.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-orange-400 disabled:opacity-50"
        >
          {submitting ? 'Verificando con Turnstile e IA...' : 'Registrar Equipo'}
        </button>
      </form>
    </div>
  );
}
