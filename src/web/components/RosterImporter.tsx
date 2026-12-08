import { useRef, useState } from 'react';
import {
  Camera,
  FileSpreadsheet,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { ParsedRosterResponse } from '../../shared/types';

interface RosterImporterProps {
  teams: string[];
  pinHeader?: string;
  onChangeTeams: (teams: string[]) => void;
  onSuggestions?: (name: string | null, game: string | null) => void;
  compact?: boolean;
}

export default function RosterImporter({
  teams,
  pinHeader,
  onChangeTeams,
  onSuggestions,
  compact = false,
}: RosterImporterProps) {
  const [mode, setMode] = useState<'file' | 'text'>('file');
  const [pasteText, setPasteText] = useState('');
  const [manualItem, setManualItem] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sendToParser = async (formData: FormData) => {
    setBusy(true);
    setError(null);
    setStatusNote(null);
    try {
      const headers: Record<string, string> = {};
      if (pinHeader) headers['X-Referee-Pin'] = pinHeader;
      const res = await fetch('/api/ai/parse-roster', {
        method: 'POST',
        headers,
        body: formData,
      });
      const data = (await res.json()) as ParsedRosterResponse & { error?: string };
      if (!res.ok) {
        setError(data.error || 'No se pudo transcribir la lista.');
        return;
      }
      if (!data.teams || data.teams.length === 0) {
        setError('No se detectaron nombres de equipos válidos en ese archivo o imagen.');
        return;
      }
      onChangeTeams(data.teams);
      if (onSuggestions && (data.suggestedTournamentName || data.suggestedGame)) {
        onSuggestions(data.suggestedTournamentName, data.suggestedGame);
      }
      setStatusNote(
        `Se transcribieron ${data.teams.length} equipos. Revisa o edita la lista antes de guardar.`,
      );
    } catch {
      setError('Error leyendo el archivo. Intenta de nuevo.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    setError(null);

    if (file.type.startsWith('image/')) {
      const fd = new FormData();
      fd.append('image', file);
      await sendToParser(fd);
      return;
    }

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      try {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheet = workbook.SheetNames[0];
        if (!firstSheet) {
          setError('El archivo Excel no tiene hojas.');
          return;
        }
        const csvText = XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheet]);
        const fd = new FormData();
        fd.append('text', csvText);
        await sendToParser(fd);
      } catch {
        setError('No se pudo leer el archivo Excel.');
      }
      return;
    }

    if (lower.endsWith('.csv') || lower.endsWith('.txt') || file.type.startsWith('text/')) {
      const text = await file.text();
      const fd = new FormData();
      fd.append('text', text);
      await sendToParser(fd);
      return;
    }

    setError('Formato no soportado. Usa Excel (.xlsx, .xls, .csv) o una foto (PNG/JPG/WebP).');
  };

  const handleParseText = async () => {
    if (!pasteText.trim()) return;
    const fd = new FormData();
    fd.append('text', pasteText);
    await sendToParser(fd);
  };

  const updateTeam = (idx: number, nextVal: string) => {
    const copy = [...teams];
    copy[idx] = nextVal;
    onChangeTeams(copy);
  };

  const removeTeam = (idx: number) => {
    onChangeTeams(teams.filter((_, i) => i !== idx));
  };

  const addManualTeam = () => {
    const val = manualItem.trim();
    if (val.length < 2) return;
    onChangeTeams([...teams, val]);
    setManualItem('');
  };

  return (
    <div
      className={`rounded-2xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/70 ${compact ? 'p-4' : 'p-5'} space-y-4`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-500 dark:text-amber-400" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Importar equipos con IA (Excel, Foto o Texto)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Sube una hoja de Excel (.xlsx/.csv) o una foto de tu lista; podrás editar todo antes
              de confirmar.
            </p>
          </div>
        </div>

        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 text-[11px] dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setMode('file')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
              mode === 'file'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <Upload className="h-3 w-3" />
            Archivo / Foto
          </button>
          <button
            type="button"
            onClick={() => setMode('text')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
              mode === 'text'
                ? 'bg-orange-500 text-slate-950'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <Type className="h-3 w-3" />
            Pegar lista
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,.txt,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {mode === 'file' ? (
        <div
          onClick={() => !busy && fileInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy) handleFile(e.dataTransfer.files?.[0]);
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-white p-5 text-center transition hover:border-orange-500/60 hover:bg-orange-50/40 dark:border-slate-700/80 dark:bg-slate-900/50 dark:hover:border-orange-500/50 dark:hover:bg-slate-900"
        >
          <div className="flex items-center gap-3 text-orange-500 dark:text-orange-400">
            <FileSpreadsheet className="h-6 w-6" />
            <Camera className="h-6 w-6 text-sky-600 dark:text-sky-400" />
          </div>
          <p className="mt-2 text-xs font-semibold text-slate-900 dark:text-white">
            {busy
              ? 'Analizando y transcribiendo equipos...'
              : 'Haz clic o arrastra un Excel (.xlsx, .csv) o una foto de la lista'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Ignora teléfonos, correos y columnas extra automáticamente
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Pega aquí la lista de WhatsApp o filas copiadas de Excel..."
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500"
          />
          <button
            type="button"
            disabled={busy || !pasteText.trim()}
            onClick={handleParseText}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-800 dark:hover:bg-slate-700"
          >
            {busy ? 'Transcribiendo...' : 'Extraer equipos'}
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
          {error}
        </div>
      )}
      {statusNote && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
          {statusNote}
        </div>
      )}

      {teams.length > 0 && (
        <div className="space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900 dark:text-white">
              Vista previa editable ({teams.length} equipos listos)
            </span>
            <button
              type="button"
              onClick={() => onChangeTeams([])}
              className="text-[11px] font-medium text-rose-600 hover:underline dark:text-rose-300"
            >
              Limpiar lista
            </button>
          </div>

          <div className="grid max-h-52 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {teams.map((team, idx) => (
              <div
                key={idx}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900/90"
              >
                <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                  #{idx + 1}
                </span>
                <input
                  type="text"
                  value={team}
                  maxLength={40}
                  onChange={(e) => updateTeam(idx, e.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 focus:outline-none dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => removeTeam(idx)}
                  className="rounded p-1 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={manualItem}
              onChange={(e) => setManualItem(e.target.value)}
              placeholder="Agregar otro equipo..."
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500"
            />
            <button
              type="button"
              onClick={addManualTeam}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-300 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Añadir
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
