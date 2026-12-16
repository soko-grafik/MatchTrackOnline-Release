"use client";

import React, { useState, useEffect } from 'react';
import {
  X, Trophy, Check, RefreshCw, Sparkles,
  ExternalLink, LayoutGrid, Globe, Eye
} from 'lucide-react';
import { api } from '@/services/api';
import { buildStyledMeinTurnierplanUrl } from './LiveTournamentWidget';

interface LiveTournamentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

function extractClientTournamentId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[A-Za-z0-9_-]{4,32}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/[?&]id=([A-Za-z0-9_-]{4,32})/);
  return match ? match[1] : null;
}

export default function LiveTournamentModal({
  isOpen,
  onClose,
  onUpdated,
}: LiveTournamentModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [enabled, setEnabled] = useState(false);
  const [tournamentUrl, setTournamentUrl] = useState('');
  const [mode, setMode] = useState<'native' | 'iframe'>('iframe');
  const [highlightTeam, setHighlightTeam] = useState('');
  const [showScoreboard, setShowScoreboard] = useState(true);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [isDark, setIsDark] = useState(true);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      setIsDark(document.documentElement.classList.contains('dark'));
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    setSaveSuccess(false);
    setSaveError(null);

    api
      .get('/admin/livestream')
      .then((res) => {
        const d = res.data || {};
        setEnabled(Boolean(d.tournament_enabled));
        const url = d.tournament_url || '';
        setTournamentUrl(url);
        setPreviewId(extractClientTournamentId(url));
        setMode(d.tournament_mode === 'native' ? 'native' : 'iframe');
        setHighlightTeam(d.tournament_highlight_team || '');
        setShowScoreboard(d.tournament_show_scoreboard !== false);
      })
      .catch((err) => {
        console.error('Fehler beim Laden der Turnier-Einstellungen:', err);
      })
      .finally(() => setLoading(false));
  }, [isOpen]);

  const handlePreview = () => {
    const extracted = extractClientTournamentId(tournamentUrl);
    if (!extracted) {
      setSaveError('Bitte eine gültige MeinTurnierplan.de URL oder Turnier-ID (z.B. 1762507055) eingeben.');
      return;
    }
    setSaveError(null);
    setPreviewId(extracted);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveSuccess(false);
    setSaveError(null);
    try {
      const currentRes = await api.get('/admin/livestream');
      const current = currentRes.data || {};
      await api.put('/admin/livestream', {
        ...current,
        tournament_enabled: enabled,
        tournament_url: tournamentUrl.trim(),
        tournament_mode: mode,
        tournament_highlight_team: highlightTeam.trim(),
        tournament_show_scoreboard: showScoreboard,
      });
      setSaveSuccess(true);
      if (onUpdated) onUpdated();
      setTimeout(() => {
        setSaveSuccess(false);
        onClose();
      }, 600);
    } catch (err: any) {
      setSaveError(err?.response?.data?.detail || 'Fehler beim Speichern.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Turnierplan & Live-Tabelle
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                Live-Daten von MeinTurnierplan.de im Livestream einblenden
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        {loading ? (
          <div className="p-10 flex items-center justify-center">
            <RefreshCw className="h-6 w-6 animate-spin text-emerald-500" />
          </div>
        ) : (
          <form onSubmit={handleSave} className="p-6 space-y-5 overflow-y-auto">
            {/* Aktivieren Toggle */}
            <label className="flex items-center justify-between gap-4 p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 cursor-pointer">
              <div>
                <span className="text-sm font-bold text-gray-900 dark:text-white block">
                  Turnier-Ansicht im Livestream aktivieren
                </span>
                <span className="text-xs text-gray-500 dark:text-zinc-400">
                  Zeigt Zuschauern rechts neben dem Stream die Live-Tabelle & den Spielplan
                </span>
              </div>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-5 w-5 rounded accent-emerald-600 cursor-pointer"
              />
            </label>

            {/* Turnier-URL / ID */}
            <div className="space-y-2.5">
              <label className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 block">
                MeinTurnierplan.de Link oder Turnier-ID
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={tournamentUrl}
                  onChange={(e) => setTournamentUrl(e.target.value)}
                  placeholder="z.B. 1762507055 oder https://www.meinturnierplan.de/showit.php?id=..."
                  className="flex-1 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 px-3.5 py-2.5 text-xs text-gray-900 dark:text-white focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handlePreview}
                  disabled={!tournamentUrl.trim()}
                  className="px-4 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-gray-100 dark:hover:bg-zinc-700 text-xs font-semibold text-gray-800 dark:text-zinc-100 flex items-center gap-1.5 transition-colors disabled:opacity-50 shrink-0"
                >
                  <Eye className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Vorschau</span>
                </button>
              </div>

              {/* Direkte Browser-Vorschau (funktioniert immer ohne CloudFront-Block!) */}
              {previewId && (
                <div className="rounded-xl border border-emerald-500/30 bg-gray-50 dark:bg-zinc-950 overflow-hidden">
                  <div className="px-3 py-2 border-b border-gray-200/80 dark:border-zinc-800 flex items-center justify-between text-[11px]">
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" />
                      Live-Vorschau (ID: {previewId})
                    </span>
                    <a
                      href={`https://www.meinturnierplan.de/showit.php?id=${previewId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-gray-500 dark:text-zinc-400 hover:text-emerald-500 inline-flex items-center gap-1"
                    >
                      Auf MeinTurnierplan öffnen <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <iframe
                    key={`${previewId}-${isDark}`}
                    src={buildStyledMeinTurnierplanUrl(
                      `https://www.meinturnierplan.de/displayTable.php?id=${previewId}`,
                      isDark,
                      1
                    )}
                    title="Turnier-Vorschau"
                    className="w-full h-56 border-0 bg-white dark:bg-zinc-900"
                  />
                </div>
              )}
            </div>

            {/* Anzeige-Modus */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 block">
                Darstellungs-Modus
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setMode('iframe')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    mode === 'iframe'
                      ? 'bg-emerald-50 dark:bg-emerald-950/25 border-emerald-500/40 ring-1 ring-emerald-500/30'
                      : 'bg-gray-50 dark:bg-zinc-950 border-gray-200 dark:border-zinc-800'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-xs text-gray-900 dark:text-white">
                    <Globe className="h-4 w-4 text-emerald-500" />
                    <span>MeinTurnierplan Widget (Empfohlen)</span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-zinc-400 mt-1">
                    Lädt direkt im Browser im MatchTrack Dark/Light-Design (100% zuverlässig)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('native')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    mode === 'native'
                      ? 'bg-blue-50 dark:bg-blue-950/25 border-blue-500/40 ring-1 ring-blue-500/30'
                      : 'bg-gray-50 dark:bg-zinc-950 border-gray-200 dark:border-zinc-800'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-xs text-gray-900 dark:text-white">
                    <LayoutGrid className="h-4 w-4 text-blue-500" />
                    <span>Server JSON-API (Optional)</span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-zinc-400 mt-1">
                    Mit Live-Scoreboard-Leiste (fällt bei Server-Sperre automatisch auf Widget zurück)
                  </p>
                </button>
              </div>
            </div>

            {mode === 'native' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 block">
                    Eigenes Team hervorheben (Optional)
                  </label>
                  <input
                    type="text"
                    value={highlightTeam}
                    onChange={(e) => setHighlightTeam(e.target.value)}
                    placeholder="z.B. Unstrut Eagles"
                    className="w-full rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 px-3.5 py-2.5 text-xs text-gray-900 dark:text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 cursor-pointer">
                  <div>
                    <span className="text-xs font-bold text-gray-900 dark:text-white block">
                      Live-Spielstand-Leiste unter dem Video anzeigen
                    </span>
                    <span className="text-[11px] text-gray-500 dark:text-zinc-400">
                      Blendet das aktuell laufende (oder nächste) Spiel im Broadcast-Stil ein
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={showScoreboard}
                    onChange={(e) => setShowScoreboard(e.target.checked)}
                    className="h-4 w-4 rounded accent-emerald-600 cursor-pointer"
                  />
                </label>
              </>
            )}

            {saveError && (
              <p className="text-xs font-medium text-red-500">{saveError}</p>
            )}
            {saveSuccess && (
              <p className="text-xs font-medium text-emerald-500 flex items-center gap-1.5">
                <Check className="h-4 w-4" /> Einstellungen gespeichert!
              </p>
            )}

            {/* Footer Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-gray-100 dark:border-zinc-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-xs font-semibold text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-50 transition-colors"
              >
                {saving ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                <span>Speichern</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
