import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Bot, CheckCircle2, ImagePlus, Shield, Sparkles, Trash2, Upload } from 'lucide-react';
import type { Tournament } from '../../shared/types';
import TeamAvatar from './TeamAvatar';
import type { ToastItem } from './ToastStack';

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
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
}

export default function RegisterForm({
  tournament,
  siteKey,
  onRegistered,
  onNotify,
}: RegisterFormProps) {
  const [name, setName] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const widgetContainerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!logoFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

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
      <div className="glass-panel rounded-3xl border border-slate-800/80 p-10 text-center text-slate-400">
        Selecciona o crea un torneo primero.
      </div>
    );
  }

  if (tournament.status !== 'OPEN') {
    return (
      <div className="glass-panel mx-auto max-w-2xl rounded-3xl border border-amber-500/40 bg-amber-500/10 p-6 text-sm text-amber-200">
        Las inscripciones para <strong>{tournament.name}</strong> ya están cerradas (estado:{' '}
        {tournament.status}).
      </div>
    );
  }

  const pickFile = (file: File | undefined | null) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFeedback({ type: 'err', text: 'Solo se admiten imágenes PNG, JPEG o WebP.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'El logo no debe superar 2 MB.' });
      return;
    }
    setFeedback(null);
    setLogoFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!token) {
      setFeedback({ type: 'err', text: 'Completa primero la verificación antibots Turnstile.' });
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
      const data = (await res.json()) as { error?: string; moderationSource?: string };

      if (!res.ok) {
        const errText = data.error || 'No se pudo completar la inscripción.';
        setFeedback({ type: 'err', text: errText });
        onNotify({ type: 'error', title: 'Inscripción rechazada', description: errText });
      } else {
        onNotify({
          type: 'success',
          title: '¡Equipo inscrito!',
          description: `Aprobado por moderación (${data.moderationSource ?? 'IA'}) y guardado en D1/R2.`,
        });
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
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1.2fr_0.8fr]">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel rounded-3xl border border-slate-800/80 p-6 sm:p-8"
      >
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-400">
          <Shield className="h-4 w-4" />
          Inscripción Protegida en el Edge
        </div>
        <h2 className="mt-1.5 text-2xl font-bold text-white">
          Inscribirse en {tournament.name}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          Protegido con <strong>Cloudflare Turnstile</strong> (control de bots),{' '}
          <strong>Workers AI</strong> (moderación automática de nombres) y <strong>R2</strong>{' '}
          (logos versionados con caché inmutable).
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="team-name" className="block text-sm font-medium text-slate-200">
                Nombre del equipo o jugador
              </label>
              <span className="font-mono text-xs text-slate-500">{name.length}/40</span>
            </div>
            <input
              id="team-name"
              type="text"
              required
              minLength={2}
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Cóndores Ayacucho"
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950/90 px-4 py-3 text-sm text-white placeholder:text-slate-600 focus:border-orange-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-200">
              Escudo / Logo del equipo (opcional · PNG, JPG o WebP · máx. 2 MB)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => pickFile(e.target.files?.[0])}
              className="hidden"
            />

            {!logoFile ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  pickFile(e.dataTransfer.files?.[0]);
                }}
                className={`mt-1.5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition ${
                  dragging
                    ? 'border-orange-400 bg-orange-500/10'
                    : 'border-slate-700/80 bg-slate-950/50 hover:border-slate-600 hover:bg-slate-900/60'
                }`}
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800 text-orange-400">
                  <Upload className="h-5 w-5" />
                </div>
                <p className="mt-2.5 text-sm font-medium text-slate-200">
                  Arrastra tu logo aquí o haz clic para elegir
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Se almacenará en R2 con URL versionada inmutable
                </p>
              </div>
            ) : (
              <div className="mt-1.5 flex items-center justify-between rounded-2xl border border-slate-700 bg-slate-950/80 p-3">
                <div className="flex items-center gap-3">
                  {previewUrl && (
                    <img
                      src={previewUrl}
                      alt="Vista previa"
                      className="h-12 w-12 rounded-xl border border-slate-700 object-cover"
                    />
                  )}
                  <div>
                    <p className="text-sm font-medium text-white">{logoFile.name}</p>
                    <p className="font-mono text-xs text-slate-400">
                      {(logoFile.size / 1024).toFixed(1)} KB · Listo para R2
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLogoFile(null)}
                  className="rounded-xl p-2 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-400">
              <Bot className="h-3.5 w-3.5 text-sky-400" />
              Control antibots Cloudflare Turnstile
            </div>
            <div ref={widgetContainerRef} className="min-h-[65px]" />
          </div>

          {feedback && (
            <div
              className={`flex items-center gap-2.5 rounded-2xl border p-3.5 text-sm ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.type === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
              <span>{feedback.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-orange-500/20 transition hover:brightness-110 disabled:opacity-50"
          >
            {submitting ? 'Validando Turnstile, IA y R2...' : 'Registrar Equipo Oficialmente'}
          </button>
        </form>
      </motion.div>

      {/* Live Preview Panel */}
      <motion.aside
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08 }}
        className="space-y-4"
      >
        <div className="glass-panel rounded-3xl border border-slate-800/80 p-6">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-400">
            <ImagePlus className="h-4 w-4" />
            Vista Previa en Llave
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Así aparecerá tu equipo en el bracket público en tiempo real.
          </p>

          <div className="mt-5 rounded-2xl border border-slate-800 bg-slate-950 p-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-2 text-[11px] text-slate-500">
              <span>Ronda 1 · Vista previa</span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                APPROVED
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="Preview"
                    className="h-9 w-9 rounded-xl border border-slate-700 object-cover"
                  />
                ) : (
                  <TeamAvatar participant={{ name: name.trim() || 'Tu Equipo', logo_key: null }} size="md" />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">
                    {name.trim() || 'Nombre de tu Equipo'}
                  </p>
                  <p className="text-[11px] text-slate-400">{tournament.game}</p>
                </div>
              </div>
              <span className="font-mono text-sm font-bold text-slate-400">-</span>
            </div>
          </div>
        </div>

        <div className="glass-panel rounded-3xl border border-slate-800/80 p-6 space-y-3 text-xs text-slate-300">
          <div className="flex items-center gap-2 font-bold text-white">
            <Sparkles className="h-4 w-4 text-amber-400" />
            Flujo de Validación en 4 Pasos
          </div>
          <ol className="space-y-2 text-slate-400 list-decimal list-inside">
            <li>Turnstile verifica en el servidor que no eres un bot.</li>
            <li>Llama 3.1 8B (Workers AI) modera el nombre al instante.</li>
            <li>Si adjuntas logo, se sube a R2 con clave UUID inmutable.</li>
            <li>El registro se inserta en D1 y aparece en el bracket en vivo.</li>
          </ol>
        </div>
      </motion.aside>
    </div>
  );
}
