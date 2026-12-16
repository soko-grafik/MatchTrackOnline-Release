"use client";

import React from 'react';
import { Radio, Clock, MapPin, Trophy } from 'lucide-react';

export interface TournamentMatch {
  id: string;
  display_id: string;
  phase: 'group' | 'final';
  group_index: number | null;
  group_name: string;
  court: string | null;
  time: string;
  date_and_time: string;
  home_team: string;
  away_team: string;
  home_score: string | null;
  away_score: string | null;
  is_active: boolean;
  with_extra_time: boolean;
  with_penalty_shootout: boolean;
  status: 'live' | 'finished' | 'upcoming';
}

interface LiveScoreboardBarProps {
  match: TournamentMatch;
  tournamentName?: string;
  highlightTeam?: string | null;
}

export default function LiveScoreboardBar({
  match,
  tournamentName,
  highlightTeam,
}: LiveScoreboardBarProps) {
  const normHighlight = (highlightTeam || '').trim().toLowerCase();
  const isHomeHighlighted = Boolean(normHighlight && match.home_team.toLowerCase().includes(normHighlight));
  const isAwayHighlighted = Boolean(normHighlight && match.away_team.toLowerCase().includes(normHighlight));

  const hasScore = match.home_score !== null && match.away_score !== null;

  return (
    <div className="rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm overflow-hidden">
      {/* Top Meta Bar */}
      <div className="px-4 py-2 bg-gray-50 dark:bg-zinc-950/80 border-b border-gray-100 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          {match.status === 'live' ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-red-600 text-white font-bold uppercase tracking-wider text-[10px]">
              <Radio className="h-3 w-3 animate-pulse" />
              Aktuelles Spiel
            </span>
          ) : match.status === 'upcoming' ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/20 font-bold uppercase tracking-wider text-[10px]">
              <Clock className="h-3 w-3" />
              Nächstes Spiel
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-bold uppercase tracking-wider text-[10px]">
              <Trophy className="h-3 w-3" />
              Letztes Ergebnis
            </span>
          )}

          <span className="font-semibold text-gray-700 dark:text-zinc-300 truncate">
            {match.group_name}
          </span>
          {match.display_id && (
            <span className="text-gray-400 dark:text-zinc-500 font-mono text-[10px]">
              #{match.display_id}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-gray-500 dark:text-zinc-400 font-medium">
          {match.time && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {match.time} Uhr
            </span>
          )}
          {match.court && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3" />
              {match.court}
            </span>
          )}
          {tournamentName && (
            <span className="hidden sm:inline text-gray-400 dark:text-zinc-500 truncate max-w-[200px]">
              {tournamentName}
            </span>
          )}
        </div>
      </div>

      {/* Main Broadcast Score Row */}
      <div className="px-4 py-3.5 sm:px-6 flex items-center justify-between gap-3">
        {/* Heimteam */}
        <div className="flex-1 min-w-0 text-right">
          <span
            className={`text-sm sm:text-base md:text-lg font-black tracking-tight block truncate ${
              isHomeHighlighted
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-gray-900 dark:text-white'
            }`}
          >
            {match.home_team}
          </span>
        </div>

        {/* Score Box */}
        <div className="shrink-0 flex flex-col items-center">
          <div className="px-4 py-1.5 rounded-xl bg-gray-900 dark:bg-zinc-950 border border-gray-800 dark:border-zinc-700 text-white font-black text-lg sm:text-2xl tracking-wider tabular-nums shadow-inner min-w-[84px] text-center">
            {hasScore ? `${match.home_score} : ${match.away_score}` : '– : –'}
          </div>
          {(match.with_extra_time || match.with_penalty_shootout) && (
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-500 mt-1">
              {match.with_penalty_shootout ? 'n. E.' : 'n. V.'}
            </span>
          )}
        </div>

        {/* Auswärtsteam */}
        <div className="flex-1 min-w-0 text-left">
          <span
            className={`text-sm sm:text-base md:text-lg font-black tracking-tight block truncate ${
              isAwayHighlighted
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-gray-900 dark:text-white'
            }`}
          >
            {match.away_team}
          </span>
        </div>
      </div>
    </div>
  );
}
