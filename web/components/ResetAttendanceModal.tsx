"use client";

import React, { useState, useEffect } from 'react';
import { AlertTriangle, RotateCcw, Loader2, CheckCircle2 } from 'lucide-react';
import { Modal, ModalHeader, ModalTitle, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { getAttendanceResetPreview, resetPlayerAttendance, AttendanceResetPreviewResponse } from '@/services/api';
import { useToast } from '@/contexts/ToastContext';

export interface ResetAttendanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  teams: any[];
  selectedTeamId: string;
  isAdmin: boolean;
}

export default function ResetAttendanceModal({
  isOpen,
  onClose,
  onSuccess,
  teams,
  selectedTeamId,
  isAdmin,
}: ResetAttendanceModalProps) {
  const { toast } = useToast();

  const [eventType, setEventType] = useState<string>('TRAINING');
  const [scope, setScope] = useState<'SELECTED_TEAM' | 'ALL_TEAMS'>('SELECTED_TEAM');
  const [timeRange, setTimeRange] = useState<'ALL' | 'BEFORE_DATE'>('ALL');
  const [beforeDate, setBeforeDate] = useState<string>(() => new Date().toISOString().split('T')[0]);

  const [preview, setPreview] = useState<AttendanceResetPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);
  const [isResetting, setIsResetting] = useState<boolean>(false);

  // Sync initial scope with selectedTeamId
  useEffect(() => {
    if (selectedTeamId === 'ALL') {
      setScope('ALL_TEAMS');
    } else {
      setScope('SELECTED_TEAM');
    }
  }, [selectedTeamId, isOpen]);

  const currentTeamObj = teams.find((t) => t.id === selectedTeamId);
  const effectiveTeamId = scope === 'SELECTED_TEAM' && selectedTeamId !== 'ALL' ? selectedTeamId : null;

  // Fetch preview when parameters change
  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    const fetchPreview = async () => {
      setLoadingPreview(true);
      try {
        const res = await getAttendanceResetPreview({
          team_id: effectiveTeamId,
          event_type: eventType,
          before_date: timeRange === 'BEFORE_DATE' && beforeDate ? beforeDate : null,
        });
        if (isMounted) {
          setPreview(res);
        }
      } catch (err: any) {
        if (isMounted) {
          setPreview(null);
        }
      } finally {
        if (isMounted) {
          setLoadingPreview(false);
        }
      }
    };

    fetchPreview();

    return () => {
      isMounted = false;
    };
  }, [isOpen, eventType, effectiveTeamId, timeRange, beforeDate]);

  const handleReset = async () => {
    if (!preview || preview.count === 0) return;

    setIsResetting(true);
    try {
      const res = await resetPlayerAttendance({
        team_id: effectiveTeamId,
        event_type: eventType,
        before_date: timeRange === 'BEFORE_DATE' && beforeDate ? beforeDate : null,
      });

      if (res.success) {
        toast.success(res.message || 'Beteiligungen erfolgreich zurückgesetzt.');
        onSuccess();
        onClose();
      } else {
        toast.error('Fehler beim Zurücksetzen der Beteiligungen.');
      }
    } catch (err: any) {
      console.error('Fehler beim Reset:', err);
      const msg = err.response?.data?.detail || err.message || 'Fehler beim Zurücksetzen.';
      toast.error(msg);
    } finally {
      setIsResetting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="md">
      <ModalHeader onClose={onClose}>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-400 border border-red-200 dark:border-red-900/50">
            <RotateCcw className="h-5 w-5" />
          </div>
          <div>
            <ModalTitle className="text-red-600 dark:text-red-400">
              Beteiligungen zurücksetzen
            </ModalTitle>
            <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
              Setzt Anwesenheiten und Quoten unwiderruflich zurück.
            </p>
          </div>
        </div>
      </ModalHeader>

      <ModalBody className="space-y-4">
        {/* Step 1: Einheitstyp */}
        <div>
          <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 uppercase tracking-wider mb-2">
            1. Einheitstyp auswählen
          </label>
          <div className="grid grid-cols-2 gap-2">
            {[
              { id: 'TRAINING', label: '🟢 Feld-Training', desc: 'Nur reguläre Trainingsdaten' },
              { id: 'INDOOR_TRAINING', label: '🏟️ Hallen-Training', desc: 'Nur Hallentrainings' },
              { id: 'MATCH', label: '🔴 Spiele', desc: 'Nur Spielteilnahmen' },
              { id: 'TOURNAMENT', label: '🏆 Turniere', desc: 'Nur Turnierteilnahmen' },
              { id: 'ALL', label: '🔵 Alle Typen', desc: 'Komplette Anwesenheit' },
            ].map((item) => {
              const active = eventType === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setEventType(item.id)}
                  className={`flex flex-col text-left p-3 rounded-xl border transition-all ${
                    active
                      ? 'border-primary bg-primary/10 text-primary dark:border-primary/80 dark:bg-primary/15'
                      : 'border-gray-200 dark:border-zinc-800 bg-gray-50/50 dark:bg-zinc-900/50 hover:bg-gray-100 dark:hover:bg-zinc-800/60 text-gray-700 dark:text-zinc-300'
                  }`}
                >
                  <span className="font-bold text-xs">{item.label}</span>
                  <span className="text-[10px] text-gray-500 dark:text-zinc-400 mt-0.5">{item.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Geltungsbereich (falls Admin oder wenn Team gewählt ist) */}
        {isAdmin && (
          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 uppercase tracking-wider mb-2">
              2. Geltungsbereich
            </label>
            <div className="space-y-2">
              {currentTeamObj && selectedTeamId !== 'ALL' && (
                <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-semibold text-gray-800 dark:text-zinc-200 cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800/40">
                  <input
                    type="radio"
                    name="reset_scope"
                    checked={scope === 'SELECTED_TEAM'}
                    onChange={() => setScope('SELECTED_TEAM')}
                    className="text-primary focus:ring-primary"
                  />
                  <span>
                    Nur für ausgewähltes Team: <strong className="text-primary">{currentTeamObj.name}</strong>
                  </span>
                </label>
              )}
              <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-semibold text-gray-800 dark:text-zinc-200 cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800/40">
                <input
                  type="radio"
                  name="reset_scope"
                  checked={scope === 'ALL_TEAMS'}
                  onChange={() => setScope('ALL_TEAMS')}
                  className="text-primary focus:ring-primary"
                />
                <span>
                  Vereinsweit: <strong>Alle Mannschaften & Spieler</strong>
                </span>
              </label>
            </div>
          </div>
        )}

        {/* Step 3: Zeitraum */}
        <div>
          <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 uppercase tracking-wider mb-2">
            3. Zeitraum
          </label>
          <div className="space-y-2">
            <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-semibold text-gray-800 dark:text-zinc-200 cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800/40">
              <input
                type="radio"
                name="reset_timerange"
                checked={timeRange === 'ALL'}
                onChange={() => setTimeRange('ALL')}
                className="text-primary focus:ring-primary"
              />
              <span>Alle historischen Einträge unwiderruflich löschen</span>
            </label>

            <label className="flex flex-col gap-2 p-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-semibold text-gray-800 dark:text-zinc-200 cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800/40">
              <div className="flex items-center gap-2.5">
                <input
                  type="radio"
                  name="reset_timerange"
                  checked={timeRange === 'BEFORE_DATE'}
                  onChange={() => setTimeRange('BEFORE_DATE')}
                  className="text-primary focus:ring-primary"
                />
                <span>Nur Einträge vor einem Stichtag löschen</span>
              </div>
              {timeRange === 'BEFORE_DATE' && (
                <div className="pl-6 pt-1">
                  <input
                    type="date"
                    value={beforeDate}
                    onChange={(e) => setBeforeDate(e.target.value)}
                    className="w-full sm:w-auto rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-1.5 text-xs text-gray-900 dark:text-white focus:border-primary focus:outline-none"
                  />
                  <p className="text-[11px] text-gray-500 dark:text-zinc-400 mt-1">
                    Ideal zum Saisonwechsel: Alle alten Termine vor dem Stichtag werden gelöscht.
                  </p>
                </div>
              )}
            </label>
          </div>
        </div>

        {/* Live-Vorschau Box */}
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 space-y-1.5">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold text-xs">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Auswirkung des Zurücksetzens:</span>
          </div>

          {loadingPreview ? (
            <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-zinc-400 py-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
              <span>Berechne betroffene Einträge...</span>
            </div>
          ) : preview ? (
            <div className="text-xs text-gray-700 dark:text-zinc-300 space-y-1">
              {preview.count > 0 ? (
                <>
                  <p>
                    Es werden <strong className="text-red-600 dark:text-red-400">{preview.count} Anwesenheitseinträge</strong> von{' '}
                    <strong>{preview.player_count} Spielern</strong> gelöscht.
                  </p>
                  <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                    Zielgruppe: {preview.team_name ? `Mannschaft „${preview.team_name}“` : 'Alle Mannschaften vereinsweit'}.
                  </p>
                </>
              ) : (
                <p className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Keine passenden Anwesenheitseinträge vorhanden (bereits zurückgesetzt).
                </p>
              )}
            </div>
          ) : null}
        </div>
      </ModalBody>

      <ModalFooter>
        <Button variant="secondary" size="md" onClick={onClose} disabled={isResetting}>
          Abbrechen
        </Button>
        <Button
          variant="destructive"
          size="md"
          onClick={handleReset}
          disabled={isResetting || loadingPreview || !preview || preview.count === 0}
          className="flex items-center gap-2"
        >
          {isResetting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Wird zurückgesetzt...</span>
            </>
          ) : (
            <>
              <RotateCcw className="h-4 w-4" />
              <span>Endgültig zurücksetzen ({preview ? preview.count : 0})</span>
            </>
          )}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
