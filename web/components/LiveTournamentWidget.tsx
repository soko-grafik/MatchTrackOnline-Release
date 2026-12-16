"use client";

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Trophy, Calendar, RefreshCw, ExternalLink, Radio,
  AlertCircle, Award, MapPin, Play, Pause
} from 'lucide-react';
import { TournamentMatch } from './LiveScoreboardBar';

export function buildStyledMeinTurnierplanUrl(
  baseUrl: string,
  _isDark: boolean,
  groupNum?: number,
  isMatches?: boolean
): string {
  const params = new URLSearchParams();
  if (groupNum && groupNum > 0) {
    params.set('gr', String(groupNum));
  }

  // Helles Broadcast-Tafel-Design für maximalen Kontrast (auch für MeinTurnierplans festes #333 bei Final-Platzhaltern)
  // s[maincolor]=ffffff blendet den "Ganzes Turnier anzeigen"-Link auf beiden Tabs sauber aus
  params.set('s[color]', '09090b');
  params.set('s[maincolor]', 'ffffff');
  params.set('s[bgcolor]', 'ffffffff');
  params.set('s[bghead]', 'f1f5f9ff');
  params.set('s[bgeven]', 'ffffffff');
  params.set('s[bgodd]', 'f8fafcff');
  params.set('s[bgover]', 'e2e8f0ff');
  params.set('s[bcolor]', 'e2e8f0');
  params.set('s[bbcolor]', 'cbd5e1');

  // Offizielle WP-Plugin-Parameter: Beamer-Typografie, Responsive Wrap & optimales Padding
  params.set('s[size]', '13');
  params.set('s[sizeheader]', '12');
  params.set('s[padding]', '6');
  params.set('s[innerpadding]', '10');
  params.set('s[logosize]', '22');
  params.set('s[wrap]', 'true');

  // Offizielle Boolean-Flags von MeinTurnierplan (ohne Wert):
  // bm = Beamer/TV-Modus (fette, klare Schrift), se/sp = leere n.V. & n.E. Spalten ausblenden
  const flags = isMatches ? ['bm', 'se', 'sp'] : ['bm'];

  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}${params.toString()}&${flags.join('&')}`;
}

export interface TournamentStandingRow {
  rank: number;
  team_id: string;
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goal_diff: number;
  points: number | string;
}

export interface TournamentGroup {
  index: number;
  display_id: string;
  name: string;
  standings: TournamentStandingRow[];
}

export interface TournamentFinalRank {
  rank: number;
  team: string;
}

export interface TournamentData {
  tournament_id: string;
  name: string;
  location: string;
  presenter: string;
  polling_seconds: number;
  show_courts: boolean;
  groups: TournamentGroup[];
  matches: TournamentMatch[];
  final_ranking: TournamentFinalRank[];
  current_match: TournamentMatch | null;
  fetched_at: string;
  stale: boolean;
  iframe_urls: {
    table: string;
    matches: string;
    overview: string;
  };
}

interface LiveTournamentWidgetProps {
  data: TournamentData | null;
  mode: 'native' | 'iframe';
  highlightTeam?: string | null;
  loading?: boolean;
  error?: string | null;
  iframeFallbackUrls?: { table: string; matches: string; overview: string } | null;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export default function LiveTournamentWidget({
  data,
  mode,
  highlightTeam,
  loading,
  error,
  iframeFallbackUrls,
  onRefresh,
  isRefreshing,
}: LiveTournamentWidgetProps) {
  const [activeTab, setActiveTab] = useState<'table' | 'matches'>('table');
  const [selectedGroupIdx, setSelectedGroupIdx] = useState<number>(0);
  const [iframeReloadKey, setIframeReloadKey] = useState<number>(0);
  const [matchPhaseFilter, setMatchPhaseFilter] = useState<'all' | 'group' | 'final'>('all');
  const [isDark, setIsDark] = useState<boolean>(true);
  const [autoSlide, setAutoSlide] = useState<boolean>(true);
  const [isHovered, setIsHovered] = useState<boolean>(false);
  const activeMatchRef = useRef<HTMLDivElement | null>(null);

  // Dynamische Gruppenerkennung & exakte Tabellenhöhe via MeinTurnierplan postMessage (iframeSizeMtpTable)
  const MAX_PROBE_GROUPS = 6;
  const tableIframeRefs = useRef<Record<number, HTMLIFrameElement | null>>({});
  const [groupHeights, setGroupHeights] = useState<Record<number, number>>({});
  const [validGroups, setValidGroups] = useState<Record<number, boolean>>({ 1: true });

  // Reset bei Turnier-Wechsel oder Reload
  useEffect(() => {
    setGroupHeights({});
    setValidGroups({ 1: true });
  }, [iframeFallbackUrls?.table, data?.iframe_urls?.table, iframeReloadKey]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!event.data || event.data.type !== 'iframeSizeMtpTable') return;
      const reportedHeight = Number(event.data.height || 0);
      if (!reportedHeight) return;

      for (let gNum = 1; gNum <= MAX_PROBE_GROUPS; gNum++) {
        const frame = tableIframeRefs.current[gNum];
        if (frame && frame.contentWindow === event.source) {
          // Eine echte Tabelle (Header + mind. 2 Teams) ist immer >= 130px hoch;
          // nicht existierende Gruppen zeigen nur einen kurzen 1-Zeilen-Hinweis (< 115px).
          const isValid = reportedHeight >= 130;
          setValidGroups((prev) => (prev[gNum] === isValid ? prev : { ...prev, [gNum]: isValid }));
          if (isValid) {
            // ~22px für den unsichtbaren "Ganzes Turnier anzeigen"-Link unten abziehen
            const exactHeight = Math.max(120, Math.ceil(reportedHeight) - 22);
            setGroupHeights((prev) =>
              prev[gNum] === exactHeight ? prev : { ...prev, [gNum]: exactHeight }
            );
          }
          break;
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  // Automatisches Scrollen zum aktuellen Spiel beim Öffnen des Spielplan-Tabs
  useEffect(() => {
    if (activeTab === 'matches' && activeMatchRef.current) {
      const timer = setTimeout(() => {
        activeMatchRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [activeTab, data?.current_match?.id, matchPhaseFilter]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const checkDark = () => setIsDark(document.documentElement.classList.contains('dark'));
    checkDark();
    const observer = new MutationObserver(checkDark);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const hasIframeUrls = Boolean(data?.iframe_urls || iframeFallbackUrls);
  const isIframeActive = Boolean((mode === 'iframe' || !data) && hasIframeUrls);

  // Automatisches Wechseln (Auto-Slide) zwischen Tabellen (alle Gruppen sichtbar) & Spielplan alle 5 Sekunden
  useEffect(() => {
    if (!autoSlide || isHovered) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      setActiveTab((prev) => (prev === 'table' ? 'matches' : 'table'));
    }, 5000);

    return () => clearInterval(interval);
  }, [autoSlide, isHovered]);

  const normHighlight = (highlightTeam || '').trim().toLowerCase();
  const isHighlighted = (teamName: string) =>
    Boolean(normHighlight && teamName.toLowerCase().includes(normHighlight));

  const groups = data?.groups || [];
  const safeGroupIdx = selectedGroupIdx < groups.length ? selectedGroupIdx : 0;
  const currentGroup = groups[safeGroupIdx] || null;

  const hasFinalMatches = useMemo(
    () => (data?.matches || []).some((m) => m.phase === 'final'),
    [data?.matches]
  );

  const filteredMatches = useMemo(() => {
    const all = data?.matches || [];
    if (matchPhaseFilter === 'all') return all;
    return all.filter((m) => m.phase === matchPhaseFilter);
  }, [data?.matches, matchPhaseFilter]);

  const iframeUrls = data?.iframe_urls || iframeFallbackUrls;

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 shadow-sm flex flex-col items-center justify-center gap-3 text-center">
        <RefreshCw className="h-6 w-6 animate-spin text-emerald-500" />
        <p className="text-xs font-medium text-gray-500 dark:text-zinc-400">
          Lade Live-Turnierdaten von MeinTurnierplan.de…
        </p>
      </div>
    );
  }

  return (
    <div
      className="h-full flex-1 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm overflow-hidden flex flex-col"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Header */}
      <div className="p-4 sm:p-5 border-b border-gray-100 dark:border-zinc-800 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 shrink-0 mt-0.5">
              <Trophy className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black uppercase italic tracking-tight text-gray-900 dark:text-white leading-tight truncate pr-2">
                {data?.name || 'Live-Turnierplan'}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-gray-500 dark:text-zinc-400 mt-0.5">
                {data?.location && (
                  <span className="inline-flex items-center gap-1 truncate">
                    <MapPin className="h-3 w-3 shrink-0" />
                    {data.location}
                  </span>
                )}
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  • Live-Sync
                </span>
                {autoSlide && (
                  <span className="text-amber-500 dark:text-amber-400 font-semibold">
                    • {isHovered ? 'Auto-Wechsel pausiert' : 'Auto-Wechsel aktiv'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setAutoSlide((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                autoSlide
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  : 'border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
              }`}
              title={autoSlide ? 'Automatisches Wechseln pausieren' : 'Automatisches Wechseln starten'}
            >
              {autoSlide ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span className="hidden sm:inline">{autoSlide ? 'Auto' : 'Manuell'}</span>
            </button>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={isRefreshing}
                className="p-2 rounded-lg border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 hover:bg-gray-100 dark:hover:bg-zinc-800 text-gray-600 dark:text-zinc-300 transition-colors"
                title="Turnierdaten jetzt aktualisieren"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-emerald-500' : ''}`} />
              </button>
            )}
            {iframeUrls?.overview && (
              <a
                href={iframeUrls.overview}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 rounded-lg border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 hover:bg-gray-100 dark:hover:bg-zinc-800 text-gray-600 dark:text-zinc-300 transition-colors"
                title="Auf MeinTurnierplan.de öffnen"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>

        {/* Haupt-Tabs: Tabelle vs. Spielplan */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-gray-100 dark:bg-zinc-950 border border-gray-200/70 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setActiveTab('table')}
            className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'table'
                ? 'bg-white dark:bg-zinc-800 text-gray-900 dark:text-white shadow-xs'
                : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <Trophy className="h-3.5 w-3.5 text-amber-500" />
            <span>Tabelle</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('matches')}
            className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'matches'
                ? 'bg-white dark:bg-zinc-800 text-gray-900 dark:text-white shadow-xs'
                : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <Calendar className="h-3.5 w-3.5 text-blue-500" />
            <span>Spielplan & Ergebnisse</span>
          </button>
        </div>
      </div>

      {/* Fehler-Hinweis nur wenn weder JSON-Daten noch iFrame-Fallback verfügbar sind */}
      {error && !data && !iframeUrls && (
        <div className="p-5 text-center space-y-2">
          <AlertCircle className="h-6 w-6 text-amber-500 mx-auto" />
          <p className="text-xs font-semibold text-gray-800 dark:text-zinc-200">
            Turnierdaten konnten vorübergehend nicht geladen werden
          </p>
          <p className="text-[11px] text-gray-500 dark:text-zinc-400">{error}</p>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODUS 1: IFRAME WIDGET (MatchTrack Dark/Light-Mode gestylt)       */}
      {/* ================================================================= */}
      {(mode === 'iframe' || (!data && iframeUrls)) && iframeUrls ? (
        <div className="bg-white dark:bg-zinc-900 w-full flex-1 min-h-0 flex flex-col">
          {activeTab === 'table' ? (
            <div className="relative p-3 flex-1 min-h-0 overflow-y-auto flex flex-col gap-3">
              {Array.from({ length: MAX_PROBE_GROUPS }, (_, i) => i + 1).map((gNum) => {
                const isVisible = Boolean(validGroups[gNum]);
                const exactHeight = groupHeights[gNum];

                return (
                  <div
                    key={gNum}
                    className={
                      isVisible
                        ? 'flex flex-col gap-1 shrink-0'
                        : 'absolute top-0 left-0 w-full h-px opacity-0 pointer-events-none overflow-hidden'
                    }
                    aria-hidden={!isVisible}
                  >
                    {isVisible && (
                      <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-black uppercase tracking-wider text-emerald-500">
                          Gruppe {String.fromCharCode(64 + gNum)}
                        </span>
                        {gNum === 1 && (
                          <button
                            type="button"
                            onClick={() => setIframeReloadKey((k) => k + 1)}
                            className="text-[11px] text-gray-500 dark:text-zinc-400 hover:text-emerald-500 inline-flex items-center gap-1 font-medium"
                            title="Ansicht neu laden"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>Neu laden</span>
                          </button>
                        )}
                      </div>
                    )}
                    <iframe
                      ref={(el) => {
                        tableIframeRefs.current[gNum] = el;
                      }}
                      key={`table-${gNum}-${isDark}-${iframeReloadKey}`}
                      src={buildStyledMeinTurnierplanUrl(iframeUrls.table, isDark, gNum, false)}
                      title={`Tabelle Gruppe ${String.fromCharCode(64 + gNum)}`}
                      scrolling="no"
                      style={{ height: exactHeight ? `${exactHeight}px` : '220px' }}
                      className="w-full border border-gray-200 dark:border-zinc-700/80 rounded-xl bg-white overflow-hidden shadow-xs"
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-2.5 sm:p-3 flex-1 min-h-0 flex flex-col">
              <iframe
                key={`matches-${isDark}-${iframeReloadKey}`}
                src={buildStyledMeinTurnierplanUrl(iframeUrls.matches, isDark, undefined, true)}
                title="Spielplan"
                className="w-full flex-1 min-h-[460px] lg:min-h-0 border border-gray-200 dark:border-zinc-700/80 rounded-xl bg-white shadow-xs"
              />
            </div>
          )}
          <div className="px-4 py-2 bg-gray-50 dark:bg-zinc-950/60 border-t border-gray-100 dark:border-zinc-800 flex items-center justify-between text-[10px] text-gray-400 dark:text-zinc-500 shrink-0">
            <span>Live-Daten von MeinTurnierplan.de</span>
            <a
              href={iframeUrls.overview}
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 font-semibold"
            >
              Vollansicht <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
        </div>
      ) : data ? (
        /* ================================================================= */
        /* MODUS 2: NATIVES MATCHTRACK-DESIGN (Empfohlen)                    */
        /* ================================================================= */
        <div className="flex-1 flex flex-col">
          {activeTab === 'table' ? (
            <div className="p-4 space-y-4">
              {/* Gruppen-Umschalter (falls >1 Gruppe) */}
              {groups.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {groups.map((g, idx) => (
                    <button
                      key={g.index}
                      type="button"
                      onClick={() => setSelectedGroupIdx(idx)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                        safeGroupIdx === idx
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-gray-50 dark:bg-zinc-950 text-gray-600 dark:text-zinc-400 border-gray-200 dark:border-zinc-800 hover:border-gray-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Gruppentabelle */}
              {currentGroup && currentGroup.standings.length > 0 ? (
                <div className="overflow-x-auto -mx-1 px-1">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-zinc-800 text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                        <th className="py-2 pl-2 pr-1.5 text-left w-8">#</th>
                        <th className="py-2 px-1.5 text-left">Team</th>
                        <th className="py-2 px-1.5 text-center w-9" title="Spiele">Sp</th>
                        <th className="py-2 px-1.5 text-center hidden sm:table-cell w-14" title="Tore">Tore</th>
                        <th className="py-2 px-1.5 text-center w-10" title="Tordifferenz">TD</th>
                        <th className="py-2 pl-1.5 pr-2 text-right w-11" title="Punkte">Pkt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-zinc-800/70">
                      {currentGroup.standings.map((row) => {
                        const hl = isHighlighted(row.team);
                        return (
                          <tr
                            key={`${currentGroup.index}-${row.team_id}`}
                            className={`transition-colors ${
                              hl
                                ? 'bg-emerald-500/10 dark:bg-emerald-500/15 font-bold'
                                : 'hover:bg-gray-50 dark:hover:bg-zinc-800/40'
                            }`}
                          >
                            <td className="py-2.5 pl-2 pr-1.5 font-mono text-gray-500 dark:text-zinc-400 font-bold">
                              <span
                                className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[11px] ${
                                  row.rank === 1
                                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                                    : row.rank === 2
                                    ? 'bg-zinc-500/20 text-zinc-600 dark:text-zinc-300'
                                    : ''
                                }`}
                              >
                                {row.rank}
                              </span>
                            </td>
                            <td className="py-2.5 px-1.5 max-w-[160px] sm:max-w-[200px]">
                              <span
                                className={`block truncate ${
                                  hl
                                    ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                                    : 'text-gray-900 dark:text-zinc-100 font-semibold'
                                }`}
                                title={row.team}
                              >
                                {row.team}
                              </span>
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono text-gray-600 dark:text-zinc-400">
                              {row.played}
                            </td>
                            <td className="py-2.5 px-1.5 text-center font-mono text-gray-600 dark:text-zinc-400 hidden sm:table-cell">
                              {row.goals_for}:{row.goals_against}
                            </td>
                            <td
                              className={`py-2.5 px-1.5 text-center font-mono font-semibold ${
                                row.goal_diff > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : row.goal_diff < 0
                                  ? 'text-red-500 dark:text-red-400'
                                  : 'text-gray-500 dark:text-zinc-400'
                              }`}
                            >
                              {row.goal_diff > 0 ? `+${row.goal_diff}` : row.goal_diff}
                            </td>
                            <td className="py-2.5 pl-1.5 pr-2 text-right font-mono font-black text-gray-900 dark:text-white">
                              {row.points}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-gray-500 dark:text-zinc-400 text-center py-6">
                  Noch keine Tabellendaten vorhanden.
                </p>
              )}

              {/* Endplatzierungen (falls vorhanden, z.B. nach Finalrunde) */}
              {data.final_ranking && data.final_ranking.length > 0 && (
                <div className="pt-3 border-t border-gray-100 dark:border-zinc-800 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-500">
                    <Award className="h-3.5 w-3.5" />
                    <span>Endplatzierungen</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {data.final_ranking.map((r) => (
                      <div
                        key={`final-${r.rank}`}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                          isHighlighted(r.team)
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-bold'
                            : 'bg-gray-50 dark:bg-zinc-950/60 border-gray-200/70 dark:border-zinc-800 text-gray-800 dark:text-zinc-200'
                        }`}
                      >
                        <span className="font-mono font-black text-amber-500 w-5">{r.rank}.</span>
                        <span className="truncate font-semibold">{r.team}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* TAB 2: SPIELPLAN & ERGEBNISSE */
            <div className="p-4 space-y-3">
              {hasFinalMatches && (
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'all', label: 'Alle Spiele' },
                    { id: 'group', label: 'Vorrunde' },
                    { id: 'final', label: 'Finalrunde' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMatchPhaseFilter(f.id as 'all' | 'group' | 'final')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all border ${
                        matchPhaseFilter === f.id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-gray-50 dark:bg-zinc-950 text-gray-600 dark:text-zinc-400 border-gray-200 dark:border-zinc-800'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex-1 min-h-[540px] max-h-[720px] overflow-y-auto space-y-1.5 pr-1">
                {filteredMatches.map((m) => {
                  const hasScore = m.home_score !== null && m.away_score !== null;
                  const hlHome = isHighlighted(m.home_team);
                  const hlAway = isHighlighted(m.away_team);
                  const isCurrentFocus =
                    m.status === 'live' || data.current_match?.id === m.id;

                  return (
                    <div
                      key={m.id}
                      ref={isCurrentFocus ? activeMatchRef : undefined}
                      className={`p-3 rounded-xl border transition-all text-xs ${
                        isCurrentFocus
                          ? 'bg-emerald-500/10 dark:bg-emerald-950/35 border-emerald-500 ring-1 ring-emerald-500/40 shadow-sm'
                          : hlHome || hlAway
                          ? 'bg-emerald-500/5 dark:bg-emerald-950/15 border-emerald-500/25'
                          : 'bg-gray-50/70 dark:bg-zinc-950/60 border-gray-200/70 dark:border-zinc-800/80'
                      }`}
                    >
                      {/* Meta Zeile */}
                      <div className="flex items-center justify-between text-[10px] text-gray-500 dark:text-zinc-400 mb-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold">{m.time || `#${m.display_id}`}</span>
                          <span>•</span>
                          <span className={`font-semibold ${m.phase === 'final' ? 'text-amber-500' : ''}`}>
                            {m.group_name}
                          </span>
                          {m.court && <span>• {m.court}</span>}
                        </div>
                        {isCurrentFocus && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold uppercase text-[9px]">
                            <Radio className="h-2.5 w-2.5 animate-pulse" />
                            {m.status === 'live' ? 'Aktuell' : 'Nächstes'}
                          </span>
                        )}
                      </div>

                      {/* Teams & Ergebnis */}
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`flex-1 truncate text-right ${
                            hlHome
                              ? 'font-bold text-emerald-600 dark:text-emerald-400'
                              : 'font-semibold text-gray-900 dark:text-zinc-100'
                          }`}
                          title={m.home_team}
                        >
                          {m.home_team}
                        </span>

                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-md font-mono font-black text-xs min-w-[48px] text-center ${
                            hasScore
                              ? 'bg-gray-900 dark:bg-zinc-800 text-white'
                              : 'bg-gray-200/70 dark:bg-zinc-900 text-gray-500 dark:text-zinc-500'
                          }`}
                        >
                          {hasScore ? `${m.home_score}:${m.away_score}` : '-:-'}
                        </span>

                        <span
                          className={`flex-1 truncate text-left ${
                            hlAway
                              ? 'font-bold text-emerald-600 dark:text-emerald-400'
                              : 'font-semibold text-gray-900 dark:text-zinc-100'
                          }`}
                          title={m.away_team}
                        >
                          {m.away_team}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Footer-Hinweis */}
          <div className="px-4 py-2 bg-gray-50 dark:bg-zinc-950/60 border-t border-gray-100 dark:border-zinc-800 flex items-center justify-between text-[10px] text-gray-400 dark:text-zinc-500">
            <span>Datenquelle: MeinTurnierplan.de</span>
            {data.stale && (
              <span className="text-amber-500 font-semibold">Zwischengespeicherter Stand</span>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
