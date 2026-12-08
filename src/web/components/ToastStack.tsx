import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export default function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2.5 px-2 sm:px-0">
      <AnimatePresence mode="popLayout">
        {toasts.map((t) => {
          const Icon =
            t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;
          const borderClass =
            t.type === 'success'
              ? 'border-emerald-300 bg-emerald-50/95 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/90 dark:text-emerald-100'
              : t.type === 'error'
                ? 'border-rose-300 bg-rose-50/95 text-rose-950 dark:border-rose-500/40 dark:bg-rose-950/90 dark:text-rose-100'
                : 'border-sky-300 bg-white/95 text-slate-900 dark:border-sky-500/40 dark:bg-slate-900/95 dark:text-slate-100';
          const iconClass =
            t.type === 'success'
              ? 'text-emerald-600 dark:text-emerald-400'
              : t.type === 'error'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-sky-600 dark:text-sky-400';

          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 24, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className={`pointer-events-auto relative overflow-hidden rounded-2xl border p-3.5 shadow-2xl backdrop-blur-xl ${borderClass}`}
            >
              <div className="flex items-start gap-3">
                <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconClass}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-snug">{t.title}</p>
                  {t.description && (
                    <p className="mt-0.5 text-xs opacity-80 leading-relaxed">{t.description}</p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Cerrar notificación"
                  onClick={() => onDismiss(t.id)}
                  className="rounded-lg p-1 opacity-60 transition hover:bg-slate-900/10 hover:opacity-100 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
