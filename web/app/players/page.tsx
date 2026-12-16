"use client";

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Navbar from '@/components/Navbar';
import PageHeader from '@/components/PageHeader';
import ConfirmModal from '@/components/ConfirmModal';
import AlertDialog from '@/components/AlertDialog';
import { 
  Users, UserPlus, Upload, Search, Filter, MoveRight, 
  Trash2, Edit3, Shield, Star, Calendar, ArrowUpDown, Check, FileSpreadsheet, Eye, Gift, Printer, Download, MoreVertical, RotateCcw
} from 'lucide-react';
import { getPlayers, createPlayer, updatePlayer, deletePlayer, transferPlayerTeam, importDfbCsv, getTeams, getMyTeams, syncBirthdaysToOrganizer, getMediaUrl, getCalendarEvents, getSystemSettings } from '@/services/api';
import PrintableConsentModal from '@/components/PrintableConsentModal';
import ResetAttendanceModal from '@/components/ResetAttendanceModal';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/AuthContext';

export default function PlayersPage() {
  const { user } = useAuth();
  const { toast, confirm: confirmModal } = useToast();

  const userRole = user?.role?.toUpperCase() || '';
  const isAdmin = userRole === 'ADMIN';

  const [players, setPlayers] = useState<any[]>([]);
  const [teams, setTeams] = useState<any[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [isConsentModalOpen, setIsConsentModalOpen] = useState(false);

  // Attendance Type, Period & Auto-Slide State
  const [displayEventType, setDisplayEventType] = useState<'TRAINING' | 'INDOOR_TRAINING' | 'MATCH' | 'TOURNAMENT' | 'ALL'>('TRAINING');
  const [isAutoSlide, setIsAutoSlide] = useState(false);
  const [slideInterval, setSlideInterval] = useState(2);
  const [slideIndex, setSlideIndex] = useState(0);
  const [selectedPeriod, setSelectedPeriod] = useState<string>('ALL');
  const [teamEvents, setTeamEvents] = useState<any[]>([]);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);

  const slideTypes: ('TRAINING' | 'INDOOR_TRAINING' | 'MATCH' | 'TOURNAMENT' | 'ALL')[] = [
    'TRAINING', 'INDOOR_TRAINING', 'MATCH', 'TOURNAMENT', 'ALL'
  ];

  // Auto-Slide Ticker: switches badge stat every N seconds
  useEffect(() => {
    if (!isAutoSlide) return;
    const timer = setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slideTypes.length);
    }, Math.max(1, slideInterval) * 1000);
    return () => clearInterval(timer);
  }, [isAutoSlide, slideInterval, slideTypes.length]);

  // Load system settings default display mode & interval
  useEffect(() => {
    const loadDefaultSettings = async () => {
      try {
        const s = await getSystemSettings();
        if (s) {
          if (s.attendance_default_type === 'SLIDE') {
            setIsAutoSlide(true);
          } else if (s.attendance_default_type) {
            setDisplayEventType(s.attendance_default_type as any);
          }
          if (s.attendance_slide_interval) {
            setSlideInterval(s.attendance_slide_interval);
          }
        }
      } catch (err) {
        // Fallback to local default
      }
    };
    loadDefaultSettings();
  }, []);

  // Check if current user has edit permission for the selected team
  const canEditCurrentTeam = (() => {
    if (isAdmin) return true;
    if (!user || !user.teams) return false;
    if (selectedTeamId === 'ALL') {
      // If ALL is selected, check if user has edit rights on ANY team
      return user.teams.some((t: any) => t.can_edit !== false);
    }
    const t = user.teams.find((item: any) => item.id === selectedTeamId);
    return t ? t.can_edit !== false : false;
  })();

  // Sorting State
  const [sortColumn, setSortColumn] = useState<string>('name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  // Modal States
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isMoreActionsMenuOpen, setIsMoreActionsMenuOpen] = useState(false);
  const moreActionsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isMoreActionsMenuOpen) return;

    const handleClickOutside = (e: MouseEvent | TouchEvent | PointerEvent) => {
      const target = e.target as Node;
      if (isMoreActionsMenuOpen && moreActionsMenuRef.current && !moreActionsMenuRef.current.contains(target)) {
        setIsMoreActionsMenuOpen(false);
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMoreActionsMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleClickOutside, true);
    document.addEventListener('click', handleClickOutside, true);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside, true);
      document.removeEventListener('click', handleClickOutside, true);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isMoreActionsMenuOpen]);

  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [selectedPlayerForTransfer, setSelectedPlayerForTransfer] = useState<any>(null);
  const [targetTeamId, setTargetTeamId] = useState<string>('');

  // Delete Confirm Modal
  const [deletePlayerId, setDeletePlayerId] = useState<string | null>(null);

  // Alert State
  const [alertConfig, setAlertConfig] = useState<{ isOpen: boolean; message: string; type: 'success' | 'error' | 'info' }>({
    isOpen: false,
    message: '',
    type: 'info',
  });

  // New Player Form State
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newDob, setNewDob] = useState('');
  const [newNat, setNewNat] = useState('D');
  const [newDfbId, setNewDfbId] = useState('');
  const [newJerseyNumber, setNewJerseyNumber] = useState('');
  const [newPosition, setNewPosition] = useState('Feldspieler');
  const [newTeamId, setNewTeamId] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // DFB CSV Import State
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [importTeamId, setImportTeamId] = useState<string>('');
  const [isImporting, setIsImporting] = useState(false);

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    fetchPlayers();
  }, [selectedTeamId, searchQuery, selectedPeriod, displayEventType]);

  // Load calendar events for the attendance reference basis (nur Training, Hallen-Training, Spiele, Turniere)
  useEffect(() => {
    const loadEvents = async () => {
      try {
        const events = await getCalendarEvents({
          team_id: selectedTeamId !== 'ALL' ? selectedTeamId : undefined,
          event_type: displayEventType !== 'ALL' ? displayEventType : undefined,
        });
        const SPORT_TYPES = ['TRAINING', 'INDOOR_TRAINING', 'MATCH', 'TOURNAMENT'];
        const validSportEvents = (events || []).filter((e: any) => {
          const t = (e.event_type || '').toUpperCase();
          if (displayEventType !== 'ALL') {
            return t === displayEventType;
          }
          return SPORT_TYPES.includes(t);
        });
        const sorted = validSportEvents.sort(
          (a: any, b: any) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
        );
        setTeamEvents(sorted);
        // If an event ID was selected but isn't in the new list, reset to ALL
        if (selectedPeriod.startsWith('EVENT_')) {
          const evId = parseInt(selectedPeriod.replace('EVENT_', ''), 10);
          if (!sorted.some((e: any) => e.id === evId)) {
            setSelectedPeriod('ALL');
          }
        }
      } catch (err) {
        console.error("Failed to load events for attendance basis:", err);
        setTeamEvents([]);
      }
    };
    loadEvents();
  }, [selectedTeamId, displayEventType]);

  const fetchInitialData = async () => {
    setLoading(true);
    let defaultTeamId = 'ALL';
    try {
      const fetchedTeams = await getMyTeams();
      setTeams(fetchedTeams || []);
      if (fetchedTeams && fetchedTeams.length > 0) {
        // Find first team with write permissions for trainer
        const firstEditableTeam = fetchedTeams.find((t: any) => Boolean(t.can_edit));
        if (firstEditableTeam) {
          defaultTeamId = firstEditableTeam.id;
        } else {
          defaultTeamId = fetchedTeams[0].id;
        }

        if (firstEditableTeam) {
          setSelectedTeamId(defaultTeamId);
        }

        setNewTeamId(defaultTeamId);
        setImportTeamId(defaultTeamId);
      }
    } catch (err) {
      console.error("Failed to fetch teams:", err);
    }
    await fetchPlayers(defaultTeamId);
    setLoading(false);
  };

  const fetchPlayers = async (teamIdOverride?: string) => {
    try {
      const effectiveTeamId = teamIdOverride !== undefined ? teamIdOverride : selectedTeamId;
      let sinceEventId: number | undefined = undefined;
      let sinceDate: string | undefined = undefined;

      if (selectedPeriod.startsWith('EVENT_')) {
        const parsed = parseInt(selectedPeriod.replace('EVENT_', ''), 10);
        if (!isNaN(parsed)) sinceEventId = parsed;
      } else if (selectedPeriod === 'DAYS_30') {
        sinceDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      } else if (selectedPeriod === 'DAYS_60') {
        sinceDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
      } else if (selectedPeriod === 'DAYS_90') {
        sinceDate = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
      }

      const data = await getPlayers({
        team_id: effectiveTeamId === 'ALL' ? undefined : effectiveTeamId,
        search: searchQuery || undefined,
        since_event_id: sinceEventId,
        since_date: sinceDate,
      });
      setPlayers(data || []);
    } catch (err) {
      console.error("Failed to fetch players:", err);
    }
  };

  const renderAttendanceBadge = (player: any) => {
    const currentType = isAutoSlide ? slideTypes[slideIndex] : displayEventType;
    const stat = player.attendance_stats?.[currentType] || {
      attended: 0,
      total: 0,
      percentage: player.attendance_rate !== undefined ? player.attendance_rate : 100,
    };

    const typeConfig: Record<string, { label: string; badgeColor: string }> = {
      TRAINING: {
        label: 'Training',
        badgeColor: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25',
      },
      INDOOR_TRAINING: {
        label: 'Hallen-Training',
        badgeColor: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/25',
      },
      MATCH: {
        label: 'Spiele',
        badgeColor: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25',
      },
      TOURNAMENT: {
        label: 'Turniere',
        badgeColor: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25',
      },
      ALL: {
        label: 'Gesamt',
        badgeColor: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25',
      },
    };

    const conf = typeConfig[currentType] || typeConfig.TRAINING;

    return (
      <span
        key={isAutoSlide ? currentType : undefined}
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border transition-all duration-300 shrink-0 shadow-2xs ${conf.badgeColor}`}
        title={`${conf.label}: ${stat.attended} von ${stat.total} Einheiten anwesend (${stat.percentage}%)${isAutoSlide ? ` • Auto-Slide aktiv (wechselt alle ${slideInterval}s)` : ''}`}
      >
        <span>{conf.label}</span>
        <span className="font-mono">{stat.attended}/{stat.total}</span>
      </span>
    );
  };
  const handleSort = (column: string) => {
    if (sortColumn === column) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
  };

  const sortedPlayers = [...players].sort((a, b) => {
    let valA: any = '';
    let valB: any = '';
    if (sortColumn === 'name') {
      valA = `${a.first_name || ''} ${a.last_name || ''}`.toLowerCase();
      valB = `${b.first_name || ''} ${b.last_name || ''}`.toLowerCase();
    } else if (sortColumn === 'number') {
      valA = a.jersey_number !== undefined && a.jersey_number !== null ? Number(a.jersey_number) : 999;
      valB = b.jersey_number !== undefined && b.jersey_number !== null ? Number(b.jersey_number) : 999;
    } else if (sortColumn === 'team') {
      valA = (a.team_name || '').toLowerCase();
      valB = (b.team_name || '').toLowerCase();
    } else if (sortColumn === 'position') {
      valA = (a.position || '').toLowerCase();
      valB = (b.position || '').toLowerCase();
    } else if (sortColumn === 'dfb_id') {
      valA = (a.dfb_id || '').toLowerCase();
      valB = (b.dfb_id || '').toLowerCase();
    } else if (sortColumn === 'attendance') {
      valA = a.attendance_rate !== undefined ? a.attendance_rate : 100;
      valB = b.attendance_rate !== undefined ? b.attendance_rate : 100;
    } else if (sortColumn === 'rating') {
      valA = a.latest_rating ? Number(a.latest_rating) : 0;
      valB = b.latest_rating ? Number(b.latest_rating) : 0;
    } else if (sortColumn === 'eval_date') {
      valA = a.latest_eval_date || '';
      valB = b.latest_eval_date || '';
    }
    if (valA < valB) return sortDirection === 'asc' ? -1 : 1;
    if (valA > valB) return sortDirection === 'asc' ? 1 : -1;
    return 0;
  });

  const exportToExcel = () => {
    if (sortedPlayers.length === 0) {
      toast.info('Keine Spieler zum Exportieren vorhanden.');
      return;
    }

    const headers = ['Rückennummer', 'Vorname', 'Nachname', 'Mannschaft', 'Position', 'DFB Passnummer', 'Geburtsdatum', 'Anwesenheit %', 'Letzte Note', 'Nationalität'];
    const csvRows = [headers.join(';')];

    sortedPlayers.forEach(p => {
      const row = [
        p.jersey_number || '',
        `"${p.first_name || ''}"`,
        `"${p.last_name || ''}"`,
        `"${p.team_name || ''}"`,
        `"${p.position || ''}"`,
        `"${p.dfb_id || ''}"`,
        `"${p.date_of_birth || ''}"`,
        `${p.attendance_rate !== undefined ? p.attendance_rate : 100}%`,
        p.latest_rating || '',
        `"${p.nationality || ''}"`
      ];
      csvRows.push(row.join(';'));
    });

    const csvContent = '\uFEFF' + csvRows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Spielerkader_Export_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Excel/CSV Export erfolgreich heruntergeladen!');
  };

  const handlePrintRoster = () => {
    window.print();
  };

  const handleCreatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFirstName || !newLastName) {
      setAlertConfig({ isOpen: true, message: "Bitte Vorname und Nachname eingeben.", type: 'error' });
      return;
    }

    setIsSaving(true);
    try {
      await createPlayer({
        first_name: newFirstName,
        last_name: newLastName,
        date_of_birth: newDob || null,
        nationality: newNat || 'D',
        dfb_id: newDfbId || null,
        jersey_number: newJerseyNumber ? parseInt(newJerseyNumber) : null,
        position: newPosition,
        team_id: newTeamId || null,
        notes: newNotes || null
      });

      setAlertConfig({ isOpen: true, message: `Spieler ${newFirstName} ${newLastName} erfolgreich angelegt!`, type: 'success' });
      setIsCreateModalOpen(false);
      resetCreateForm();
      fetchPlayers();
    } catch (err) {
      console.error("Error creating player:", err);
      setAlertConfig({ isOpen: true, message: "Fehler beim Anlegen des Spielers.", type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const resetCreateForm = () => {
    setNewFirstName('');
    setNewLastName('');
    setNewDob('');
    setNewNat('D');
    setNewDfbId('');
    setNewJerseyNumber('');
    setNewPosition('Feldspieler');
    setNewNotes('');
  };

  const openEditPlayerModal = (player: any) => {
    setEditingPlayerId(player.id);
    setNewFirstName(player.first_name || '');
    setNewLastName(player.last_name || '');
    setNewDob(player.date_of_birth || '');
    setNewNat(player.nationality || 'D');
    setNewDfbId(player.dfb_id || '');
    setNewJerseyNumber(player.jersey_number ? String(player.jersey_number) : '');
    setNewPosition(player.position || 'Feldspieler');
    setNewTeamId(player.team_id || (teams[0]?.id || ''));
    setNewNotes(player.notes || '');
    setIsEditModalOpen(true);
  };

  const handleUpdatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlayerId || !newFirstName || !newLastName) return;

    setIsSaving(true);
    try {
      await updatePlayer(editingPlayerId, {
        first_name: newFirstName,
        last_name: newLastName,
        date_of_birth: newDob || null,
        nationality: newNat || 'D',
        dfb_id: newDfbId || null,
        jersey_number: newJerseyNumber ? parseInt(newJerseyNumber) : null,
        position: newPosition,
        team_id: newTeamId || null,
        notes: newNotes || null
      });

      setAlertConfig({ isOpen: true, message: `Spieler ${newFirstName} ${newLastName} erfolgreich aktualisiert!`, type: 'success' });
      setIsEditModalOpen(false);
      setEditingPlayerId(null);
      resetCreateForm();
      fetchPlayers();
    } catch (err) {
      console.error("Error updating player:", err);
      setAlertConfig({ isOpen: true, message: "Fehler beim Aktualisieren des Spielers.", type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTransfer = async () => {
    if (!selectedPlayerForTransfer || !targetTeamId) return;

    try {
      await transferPlayerTeam(selectedPlayerForTransfer.id, targetTeamId);
      const targetTeam = teams.find(t => t.id === targetTeamId);
      setAlertConfig({
        isOpen: true,
        message: `${selectedPlayerForTransfer.first_name} ${selectedPlayerForTransfer.last_name} wurde erfolgreich in die Mannschaft '${targetTeam?.name || targetTeamId}' verschoben.`,
        type: 'success'
      });
      setIsTransferModalOpen(false);
      setSelectedPlayerForTransfer(null);
      fetchPlayers();
    } catch (err) {
      console.error("Failed to transfer player:", err);
      setAlertConfig({ isOpen: true, message: "Fehler beim Verschieben des Spielers.", type: 'error' });
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deletePlayerId) return;

    try {
      await deletePlayer(deletePlayerId);
      setAlertConfig({ isOpen: true, message: "Spieler erfolgreich gelöscht.", type: 'success' });
      setDeletePlayerId(null);
      fetchPlayers();
    } catch (err) {
      console.error("Failed to delete player:", err);
      setAlertConfig({ isOpen: true, message: "Fehler beim Löschen des Spielers.", type: 'error' });
    }
  };

  const handleDfbCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvFile || !importTeamId) {
      setAlertConfig({ isOpen: true, message: "Bitte wähle eine CSV-Datei und eine Ziel-Mannschaft aus.", type: 'error' });
      return;
    }

    setIsImporting(true);
    try {
      const res = await importDfbCsv(importTeamId, csvFile);
      setAlertConfig({
        isOpen: true,
        message: res.message || "DFB.net CSV Import erfolgreich abgeschlossen!",
        type: 'success'
      });
      setIsImportModalOpen(false);
      setCsvFile(null);
      fetchPlayers();
    } catch (err: any) {
      console.error("Failed to import CSV:", err);
      setAlertConfig({
        isOpen: true,
        message: err.response?.data?.detail || "Fehler beim Importieren der DFB.net CSV-Datei.",
        type: 'error'
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleSyncBirthdays = async () => {
    try {
      const res = await syncBirthdaysToOrganizer();
      setAlertConfig({
        isOpen: true,
        message: res.message || "Geburtstage erfolgreich in den Organizer übertragen!",
        type: 'success'
      });
    } catch (err) {
      console.error("Failed to sync birthdays:", err);
      setAlertConfig({ isOpen: true, message: "Fehler beim Synchronisieren der Geburtstage.", type: 'error' });
    }
  };

  const renderEvaluationTrafficLight = (evalDateStr?: string) => {
    if (!evalDateStr) {
      return (
        <span className="inline-flex items-center gap-1.5 text-red-400 font-bold bg-red-500/10 border border-red-500/20 px-2.5 py-1 rounded-lg text-xs">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></span>
          Keine Einschätzung
        </span>
      );
    }

    const evalDate = new Date(evalDateStr);
    const now = new Date();
    const diffTime = Math.abs(now.getTime() - evalDate.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    const formattedDate = evalDate.toLocaleDateString('de-DE');

    if (diffDays <= 30) {
      // <= 1 month (30 days): Green text
      return (
        <span className="inline-flex items-center gap-1.5 text-emerald-400 font-bold bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-lg text-xs" title={`Eingeschätzt am ${formattedDate} (${diffDays} Tage her)`}>
          <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
          {formattedDate}
        </span>
      );
    } else if (diffDays <= 90) {
      // > 1 month & <= 3 months (90 days): Orange text
      return (
        <span className="inline-flex items-center gap-1.5 text-amber-400 font-bold bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-lg text-xs" title={`Eingeschätzt am ${formattedDate} (${diffDays} Tage her)`}>
          <span className="w-2 h-2 rounded-full bg-amber-500"></span>
          {formattedDate}
        </span>
      );
    } else {
      // > 3 months (90 days): Red text
      return (
        <span className="inline-flex items-center gap-1.5 text-red-400 font-bold bg-red-500/10 border border-red-500/20 px-2.5 py-1 rounded-lg text-xs" title={`Eingeschätzt am ${formattedDate} (${diffDays} Tage her - älter als 3 Monate)`}>
          <span className="w-2 h-2 rounded-full bg-red-500"></span>
          {formattedDate}
        </span>
      );
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-zinc-950 text-gray-900 dark:text-white selection:bg-primary selection:text-white">
      <Navbar />

      <main className="w-full px-4 sm:px-6 lg:px-8 py-8">
        <PageHeader
          title="Kader & Spielerliste"
          subtitle="KADER VERWALTEN, DFB.NET CSV IMPORTIEREN & BEWERTUNGEN FÜHREN"
          rightElement={
            <div className="flex items-center gap-3">
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-white px-4 py-2 sm:px-5 sm:py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all shadow-md shadow-primary/20"
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>Neuer Spieler</span>
              </button>

              {/* 3-Dots Dropdown für weitere Aktionen */}
              <div className="relative" ref={moreActionsMenuRef}>
                <button
                  onClick={() => setIsMoreActionsMenuOpen(!isMoreActionsMenuOpen)}
                  className="p-2 sm:p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-gray-700 dark:text-zinc-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-zinc-800 transition-all flex items-center justify-center shadow-xs"
                  title="Optionen & Aktionen"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {isMoreActionsMenuOpen && (
                  <div className="absolute right-0 top-full mt-2 w-64 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-700 shadow-2xl p-1.5 z-[110] space-y-1 text-xs font-semibold">
                    <button
                      onClick={() => {
                        setIsMoreActionsMenuOpen(false);
                        setIsImportModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-gray-700 dark:text-zinc-200 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-all text-left"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
                      <span>DFB.net CSV Import</span>
                    </button>

                    <div className="my-1 border-t border-gray-200 dark:border-zinc-800" />

                    <button
                      onClick={() => {
                        setIsMoreActionsMenuOpen(false);
                        handleSyncBirthdays();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-amber-600 dark:text-amber-300 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-all text-left"
                    >
                      <Gift className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                      <span>🎂 Geburtstage in Organizer</span>
                    </button>

                    <button
                      onClick={() => {
                        setIsMoreActionsMenuOpen(false);
                        exportToExcel();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-all text-left"
                    >
                      <Download className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
                      <span>Excel Export</span>
                    </button>

                    <button
                      onClick={() => {
                        setIsMoreActionsMenuOpen(false);
                        handlePrintRoster();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-all text-left"
                    >
                      <Printer className="w-4 h-4 text-blue-500 dark:text-blue-400 shrink-0" />
                      <span>PDF Drucken</span>
                    </button>

                    <button
                      onClick={() => {
                        setIsMoreActionsMenuOpen(false);
                        setIsConsentModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-all text-left"
                    >
                      <Shield className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
                      <span>Muster-Einwilligung (PDF)</span>
                    </button>

                    {(isAdmin || canEditCurrentTeam) && (
                      <>
                        <div className="my-1 border-t border-gray-200 dark:border-zinc-800" />
                        <button
                          onClick={() => {
                            setIsMoreActionsMenuOpen(false);
                            setIsResetModalOpen(true);
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-all text-left font-medium"
                        >
                          <RotateCcw className="w-4 h-4 text-red-500 shrink-0" />
                          <span>Beteiligungen zurücksetzen</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          }
        />

        {/* Filters & Search Toolbar */}
        <div className="bg-white/80 dark:bg-zinc-900/60 border border-gray-200 dark:border-zinc-800/80 backdrop-blur-xl rounded-2xl p-4 mb-4 flex flex-col md:flex-row items-center justify-between gap-4 shadow-xs dark:shadow-md">
          {/* Team Filter Pills (Flex-Wrap on Mobile so no horizontal scroll needed) */}
          <div className="flex flex-wrap items-center gap-1.5 w-full md:w-auto">
            <button
              onClick={() => setSelectedTeamId('ALL')}
              className={`px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-bold transition-all ${
                selectedTeamId === 'ALL'
                  ? 'bg-primary text-white shadow-md shadow-primary/20'
                  : 'bg-gray-100 dark:bg-zinc-800/50 text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-zinc-800 border border-gray-200 dark:border-zinc-800'
              }`}
            >
              Alle Mannschaften ({players.length})
            </button>

            {teams.map((t) => {
              const ut = user?.teams?.find((item: any) => item.id === t.id);
              const isEditableTeam = ut ? Boolean(ut.can_edit) : Boolean(t.can_edit);
              return (
                <button
                  key={t.id}
                  onClick={() => setSelectedTeamId(t.id)}
                  className={`px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1 border ${
                    selectedTeamId === t.id
                      ? 'bg-primary border-primary text-white shadow-md shadow-primary/20'
                      : 'bg-gray-100 dark:bg-zinc-800/50 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-zinc-800'
                  }`}
                >
                  <span>{t.name}</span>
                  {isEditableTeam && <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0 inline-block ml-0.5" />}
                </button>
              );
            })}
          </div>

          {/* Search Input */}
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name oder DFB-Passnummer suchen..."
              className="w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl text-xs text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-zinc-500 focus:outline-none focus:border-primary transition-all"
            />
          </div>
        </div>

        {/* Attendance Type & Reference Event Toolbar */}
        <div className="bg-white/80 dark:bg-zinc-900/60 border border-gray-200 dark:border-zinc-800/80 backdrop-blur-xl rounded-2xl p-3 mb-8 flex flex-wrap items-center justify-between gap-3 shadow-xs dark:shadow-md">
          {/* Left: Type Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-gray-500 dark:text-zinc-400 uppercase tracking-wider flex items-center gap-1.5 mr-1">
              <Filter className="w-3.5 h-3.5" />
              <span>Einheiten:</span>
            </span>

            <div className="inline-flex flex-wrap rounded-xl p-1 bg-gray-100 dark:bg-zinc-800/60 border border-gray-200/80 dark:border-zinc-800 gap-0.5">
              {[
                { id: 'TRAINING', label: '🟢 Training', activeClass: 'bg-white dark:bg-zinc-700 text-emerald-600 dark:text-emerald-400 shadow-xs' },
                { id: 'INDOOR_TRAINING', label: '🏟️ Hallen-Training', activeClass: 'bg-white dark:bg-zinc-700 text-cyan-600 dark:text-cyan-400 shadow-xs' },
                { id: 'MATCH', label: '🔴 Spiele', activeClass: 'bg-white dark:bg-zinc-700 text-red-600 dark:text-red-400 shadow-xs' },
                { id: 'TOURNAMENT', label: '🏆 Turniere', activeClass: 'bg-white dark:bg-zinc-700 text-amber-600 dark:text-amber-400 shadow-xs' },
                { id: 'ALL', label: '🔵 Alle', activeClass: 'bg-white dark:bg-zinc-700 text-blue-600 dark:text-blue-400 shadow-xs' },
              ].map((item) => {
                const active = !isAutoSlide && displayEventType === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setIsAutoSlide(false);
                      setDisplayEventType(item.id as any);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      active
                        ? `${item.activeClass} font-extrabold`
                        : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}

              {/* Auto-Slide (Ticker) Toggle Button */}
              <button
                type="button"
                onClick={() => setIsAutoSlide(!isAutoSlide)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  isAutoSlide
                    ? 'bg-purple-600 text-white font-extrabold shadow-xs shadow-purple-500/30'
                    : 'text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/40'
                }`}
                title={isAutoSlide ? "Klicken um Auto-Slide anzuhalten" : `Alle ${slideInterval} Sekunden nächsten Statistik-Typ am Spielernamen durchwechseln`}
              >
                <RotateCcw className={`w-3.5 h-3.5 ${isAutoSlide ? 'animate-spin' : ''}`} style={isAutoSlide ? { animationDuration: `${Math.max(1, slideInterval)}s` } : undefined} />
                <span>Auto-Slide ({slideInterval}s)</span>
              </button>
            </div>
          </div>

          {/* Right: Zeitraum / Reference Event Dropdown & Quick Reset Button */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Zeitraum Selector */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500 dark:text-zinc-400 font-medium hidden sm:inline">Zeitraum:</span>
              <select
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="rounded-xl border border-gray-300 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs text-gray-900 dark:text-white focus:border-primary focus:outline-none shadow-xs max-w-[260px] sm:max-w-xs truncate"
                title="Wähle den Zeitraum oder einen Starttermin, ab dem alle Folgetermine gezählt werden"
              >
                <option value="ALL">
                  📅 Gesamte Saison ({teamEvents.length} {displayEventType === 'MATCH' ? 'Spiele' : displayEventType === 'TOURNAMENT' ? 'Turniere' : displayEventType === 'INDOOR_TRAINING' ? 'Hallen-Trainings' : displayEventType === 'ALL' ? 'Einheiten' : 'Trainings'})
                </option>
                <optgroup label="Schnellauswahl">
                  <option value="DAYS_30">⏱️ Letzte 30 Tage</option>
                  <option value="DAYS_60">⏱️ Letzte 60 Tage</option>
                  <option value="DAYS_90">⏱️ Letzte 90 Tage</option>
                </optgroup>
                {teamEvents.length > 0 && (
                  <optgroup label="Ab Starttermin (inkl. Folgetermine)">
                    {teamEvents.map((ev, idx) => {
                      const remaining = teamEvents.length - idx;
                      const dateStr = new Date(ev.start_time).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
                      const typeLabel = ev.event_type === 'TRAINING' ? '🟢 Training' :
                                        ev.event_type === 'INDOOR_TRAINING' ? '🏟️ Training-Halle' :
                                        ev.event_type === 'MATCH' ? '🔴 Spiel' : '🏆 Turnier';
                      return (
                        <option key={ev.id} value={`EVENT_${ev.id}`}>
                          Ab {dateStr} ({typeLabel}): {ev.title} (Folge: {remaining})
                        </option>
                      );
                    })}
                  </optgroup>
                )}
              </select>
            </div>

            {/* Quick Reset Attendance Button */}
            {(isAdmin || canEditCurrentTeam) && (
              <button
                onClick={() => setIsResetModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50/60 dark:bg-red-950/20 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/40 text-xs font-bold transition-all shadow-xs"
                title="Beteiligungen zurücksetzen"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Beteiligungen zurücksetzen</span>
              </button>
            )}
          </div>
        </div>

        {/* Players List View (Listen- & Tabellenansicht) */}
        {loading ? (
          <div className="py-20 text-center">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-2 border-primary border-t-transparent"></div>
            <p className="text-gray-500 dark:text-zinc-500 text-sm mt-3">Lade Spielerliste...</p>
          </div>
        ) : players.length === 0 ? (
          <div className="bg-white dark:bg-zinc-900/40 border border-gray-200 dark:border-zinc-800 rounded-2xl p-12 text-center shadow-xs dark:shadow-md">
            <Users className="w-12 h-12 text-gray-400 dark:text-zinc-600 mx-auto mb-3" />
            <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-1">Keine Spieler gefunden</h3>
            <p className="text-gray-500 dark:text-zinc-400 text-xs max-w-md mx-auto mb-6">
              Es wurden noch keine Spieler für diesen Filter angelegt. Du kannst neue Spieler manuell erstellen oder direkt aus DFB.net per CSV importieren.
            </p>
            <div className="flex justify-center gap-3">
              <button
                onClick={() => setIsImportModalOpen(true)}
                className="bg-gray-100 hover:bg-gray-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-gray-800 dark:text-white px-4 py-2 rounded-xl text-xs font-bold transition-all border border-gray-200 dark:border-transparent"
              >
                DFB.net CSV Import
              </button>
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="bg-primary text-white px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-md shadow-primary/20"
              >
                Neuer Spieler
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Mobile Cards Grid View (< md / 768px, optimized for Pixel 6a & smartphones) */}
            <div className="grid grid-cols-1 gap-3.5 md:hidden">
              {sortedPlayers.map((player) => (
                <div
                  key={`card_${player.id}`}
                  className="bg-white dark:bg-zinc-900/90 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 shadow-sm dark:shadow-xl space-y-3.5 backdrop-blur-md"
                >
                  {/* Card Header: Avatar/Jersey, Name, Team & Direct Actions */}
                  {(() => {
                    const canEditThisPlayer = (() => {
                      if (!player.team_id) return true;
                      const tLoaded = teams.find((item: any) => item.id === player.team_id);
                      if (tLoaded) return Boolean(tLoaded.can_edit);
                      const tUser = user?.teams?.find((item: any) => item.id === player.team_id);
                      if (tUser) return Boolean(tUser.can_edit);
                      return isAdmin;
                    })();

                    return (
                      <>
                        <div className="flex items-start justify-between gap-3">
                          <Link href={`/players/${player.id}`} className="flex items-center gap-3 min-w-0 flex-1">
                            <div className="w-11 h-11 rounded-2xl bg-gray-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 flex items-center justify-center font-bold text-primary shrink-0 relative overflow-hidden">
                              {player.profile_image_url ? (
                                <img
                                  src={getMediaUrl(player.profile_image_url)}
                                  alt={player.first_name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span className="text-base font-extrabold">
                                  {player.jersey_number ? `#${player.jersey_number}` : player.first_name[0]}
                                </span>
                              )}
                            </div>

                            <div className="min-w-0">
                              <h3 className="font-bold text-sm text-gray-900 dark:text-white truncate hover:text-primary transition-colors flex items-center gap-1.5 flex-wrap">
                                <span>{player.first_name} {player.last_name}</span>
                                {renderAttendanceBadge(player)}
                              </h3>
                              <div className="flex items-center gap-2 text-[10px] text-gray-500 dark:text-zinc-400 font-semibold mt-0.5">
                                <span className="bg-gray-100 dark:bg-zinc-800 px-2 py-0.5 rounded text-gray-700 dark:text-zinc-300 inline-flex items-center gap-1 border border-gray-200 dark:border-transparent">
                                  <span>{player.team_name || 'Kein Team'}</span>
                                  {canEditThisPlayer && <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400 shrink-0 inline-block ml-0.5" />}
                                </span>
                                <span>• {player.position || 'Feldspieler'}</span>
                              </div>
                            </div>
                          </Link>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <Link
                              href={`/players/${player.id}`}
                              className="p-2 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 rounded-xl font-bold text-xs"
                              title="Profil öffnen"
                            >
                              <Eye className="w-4 h-4" />
                            </Link>
                            {canEditThisPlayer && (
                              <button
                                onClick={() => openEditPlayerModal(player)}
                                className="p-2 bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-amber-500 dark:hover:text-amber-400 rounded-xl border border-gray-200 dark:border-transparent"
                                title="Bearbeiten"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      </>
                    );
                  })()}

                  {/* Mini Stats Footer: Attendance Rate, Latest Rating & Rating Date */}
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-gray-100 dark:border-zinc-800/60">
                        <div className="flex items-center gap-2">
                          <span className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded-lg text-[11px] font-bold">
                            {player.attendance_rate !== undefined ? `${player.attendance_rate}%` : '100%'} Quote
                          </span>

                          {player.latest_rating ? (
                            <span className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 px-2 py-0.5 rounded-lg text-[11px] font-bold flex items-center gap-1">
                              <Star className="w-3 h-3 fill-amber-400" /> {player.latest_rating}/10
                            </span>
                          ) : null}
                        </div>

                        <div>
                          {renderEvaluationTrafficLight(player.latest_eval_date)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

            {/* Desktop Table View (>= md / 768px) */}
            <div className="hidden md:block bg-white dark:bg-zinc-900/80 border border-gray-200 dark:border-zinc-800/80 rounded-2xl overflow-hidden backdrop-blur-xl shadow-xs dark:shadow-xl">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50 dark:bg-zinc-950/80 border-b border-gray-200 dark:border-zinc-800 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 select-none">
                      <th onClick={() => handleSort('number')} className="py-4 px-4 text-center w-12 cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center justify-center gap-1">
                          <span>#</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th onClick={() => handleSort('name')} className="py-4 px-4 cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center gap-1.5">
                          <span>Spieler / Name</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th onClick={() => handleSort('team')} className="py-4 px-4 cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center gap-1.5">
                          <span>Mannschaft</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th onClick={() => handleSort('position')} className="py-4 px-4 cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center gap-1.5">
                          <span>Position</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th onClick={() => handleSort('dfb_id')} className="py-4 px-4 cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center gap-1.5">
                          <span>DFB-Passnummer</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th onClick={() => handleSort('attendance')} className="py-4 px-4 text-center cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center justify-center gap-1.5">
                          <span>Gesamt %</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th onClick={() => handleSort('rating')} className="py-4 px-4 text-center cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center justify-center gap-1.5">
                          <span>Letzte Note</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th onClick={() => handleSort('eval_date')} className="py-4 px-4 text-center cursor-pointer hover:text-gray-900 dark:hover:text-white transition-colors">
                        <div className="flex items-center justify-center gap-1.5">
                          <span>Zuletzt eingeschätzt</span>
                          <ArrowUpDown className="w-3 h-3 text-gray-400 dark:text-zinc-500" />
                        </div>
                      </th>
                      <th className="py-4 px-4 text-right pr-6">Aktionen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-zinc-800/60 text-xs">
                    {sortedPlayers.map((player) => (
                      <tr
                        key={player.id}
                        className="group hover:bg-gray-50 dark:hover:bg-zinc-800/40 transition-colors"
                      >
                        {/* Jersey / Number */}
                        <td className="py-3.5 px-4 text-center">
                          <span className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 inline-flex items-center justify-center font-bold text-xs text-primary">
                            {player.jersey_number ? `#${player.jersey_number}` : player.first_name[0]}
                          </span>
                        </td>

                        {/* Name & Avatar */}
                        <td className="py-3.5 px-4">
                          <Link href={`/players/${player.id}`} className="flex items-center gap-3 group-hover:text-primary transition-colors">
                            <div>
                              <div className="font-bold text-sm text-gray-900 dark:text-white group-hover:text-primary transition-colors flex items-center gap-2 flex-wrap">
                                <span>{player.first_name} {player.last_name}</span>
                                {renderAttendanceBadge(player)}
                              </div>
                              {player.nationality && (
                                <div className="text-[10px] text-gray-500 dark:text-zinc-500 font-semibold">Nat: {player.nationality}</div>
                              )}
                            </div>
                          </Link>
                        </td>

                        {/* Team */}
                        <td className="py-3.5 px-4">
                          {(() => {
                            const ut = user?.teams?.find((item: any) => item.id === player.team_id);
                            const tMatch = teams.find((item: any) => item.id === player.team_id);
                            const isEditableTeam = ut ? Boolean(ut.can_edit) : (tMatch ? Boolean(tMatch.can_edit) : false);
                            return (
                              <span className="text-xs font-bold text-gray-700 dark:text-zinc-300 bg-gray-100 dark:bg-zinc-800/80 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-zinc-700/50 inline-flex items-center gap-1">
                                <span>{player.team_name || 'Keine Mannschaft'}</span>
                                {isEditableTeam && <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0 inline-block ml-0.5" />}
                              </span>
                            );
                          })()}
                        </td>

                        {/* Position */}
                        <td className="py-3.5 px-4 font-semibold text-gray-600 dark:text-zinc-400">
                          {player.position || 'Feldspieler'}
                        </td>

                        {/* DFB Passnummer */}
                        <td className="py-3.5 px-4 font-mono font-semibold text-gray-700 dark:text-zinc-300">
                          {player.dfb_id || '—'}
                        </td>

                      {/* Anwesenheit Rate */}
                      <td className="py-3.5 px-4 text-center">
                        {(() => {
                          const currentType = isAutoSlide ? slideTypes[slideIndex] : displayEventType;
                          const stat = player.attendance_stats?.[currentType];
                          return (
                            <span className="inline-flex flex-col items-center justify-center gap-0.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-2.5 py-1 rounded-lg text-xs font-bold transition-all duration-300">
                              <span className="flex items-center gap-1">
                                <Check className="w-3 h-3" />
                                {stat ? `${stat.percentage}%` : (player.attendance_rate !== undefined ? `${player.attendance_rate}%` : '100%')}
                              </span>
                              {stat && (
                                <span className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80 font-mono">
                                  {stat.attended}/{stat.total}
                                </span>
                              )}
                            </span>
                          );
                        })()}
                      </td>

                      {/* Letzte Quartalsnote */}
                      <td className="py-3.5 px-4 text-center">
                        {player.latest_rating ? (
                          <span className="inline-flex items-center gap-1 bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 px-2.5 py-1 rounded-lg text-xs font-bold">
                            <Star className="w-3 h-3 fill-amber-400" />
                            {player.latest_rating} / 10
                          </span>
                        ) : (
                          <span className="text-gray-400 dark:text-zinc-600 font-medium">—</span>
                        )}
                      </td>

                      {/* Traffic Light: Zuletzt eingeschätzt */}
                      <td className="py-3.5 px-4 text-center">
                        {renderEvaluationTrafficLight(player.latest_eval_date)}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right pr-6">
                        {(() => {
                          const canEditThisPlayer = (() => {
                            if (!player.team_id) return true;
                            const tLoaded = teams.find((item: any) => item.id === player.team_id);
                            if (tLoaded) return Boolean(tLoaded.can_edit);
                            const tUser = user?.teams?.find((item: any) => item.id === player.team_id);
                            if (tUser) return Boolean(tUser.can_edit);
                            return isAdmin;
                          })();

                          return (
                            <div className="flex items-center justify-end gap-1.5">
                              {canEditThisPlayer && (
                                <button
                                  onClick={() => {
                                    setSelectedPlayerForTransfer(player);
                                    setTargetTeamId(player.team_id || (teams[0]?.id || ''));
                                    setIsTransferModalOpen(true);
                                  }}
                                  className="p-1.5 bg-gray-100 dark:bg-zinc-800/60 hover:bg-gray-200 dark:hover:bg-zinc-700 text-gray-600 dark:text-zinc-300 rounded-lg transition-all border border-gray-200 dark:border-zinc-700/50"
                                  title="In andere Mannschaft verschieben (z.B. E3 -> E2)"
                                >
                                  <MoveRight className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
                                </button>
                              )}

                              {canEditThisPlayer && (
                                <button
                                  onClick={() => openEditPlayerModal(player)}
                                  className="p-1.5 bg-gray-100 dark:bg-zinc-800/60 hover:bg-amber-100 dark:hover:bg-amber-600/20 hover:text-amber-600 dark:hover:text-amber-400 text-gray-500 dark:text-zinc-400 rounded-lg transition-all border border-gray-200 dark:border-zinc-700/50"
                                  title="Spielerdaten bearbeiten"
                                >
                                  <Edit3 className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                                </button>
                              )}

                              <Link
                                href={`/players/${player.id}`}
                                className="p-1.5 bg-gray-100 dark:bg-zinc-800/60 hover:bg-primary/15 hover:text-primary text-gray-500 dark:text-zinc-400 rounded-lg transition-all border border-gray-200 dark:border-zinc-700/50"
                                title="Profil & Bewertung öffnen"
                              >
                                <Eye className="w-4 h-4 text-primary" />
                              </Link>

                              {canEditThisPlayer && (
                                <button
                                  onClick={() => setDeletePlayerId(player.id)}
                                  className="p-1.5 bg-gray-100 dark:bg-zinc-800/60 hover:bg-red-100 dark:hover:bg-red-600/20 hover:text-red-600 dark:hover:text-red-400 text-gray-500 dark:text-zinc-400 rounded-lg transition-all border border-gray-200 dark:border-zinc-700/50"
                                  title="Spieler löschen"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        )}
      </main>

      {/* --- Modal: Neuer Spieler anlegen --- */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 shadow-2xl space-y-5 text-gray-900 dark:text-white">
            <div className="flex items-center justify-between border-b border-gray-200 dark:border-zinc-800 pb-3">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-primary" />
                Neuen Spieler anlegen
              </h2>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="flex items-center justify-center min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-gray-400 hover:text-gray-600 dark:text-zinc-400 dark:hover:text-white text-2xl font-bold"
                aria-label="Schließen"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleCreatePlayer} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Vorname *</label>
                  <input
                    type="text"
                    required
                    value={newFirstName}
                    onChange={(e) => setNewFirstName(e.target.value)}
                    placeholder="z.B. Theo"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Nachname *</label>
                  <input
                    type="text"
                    required
                    value={newLastName}
                    onChange={(e) => setNewLastName(e.target.value)}
                    placeholder="z.B. Al Hamud"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Geburtsdatum</label>
                  <input
                    type="text"
                    value={newDob}
                    onChange={(e) => setNewDob(e.target.value)}
                    placeholder="z.B. 26.07.2017"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">DFB Passnummer</label>
                  <input
                    type="text"
                    value={newDfbId}
                    onChange={(e) => setNewDfbId(e.target.value)}
                    placeholder="z.B. 0727-4836"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Mannschaft</label>
                  <select
                    value={newTeamId}
                    onChange={(e) => setNewTeamId(e.target.value)}
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  >
                    {teams
                      .filter((t) => Boolean(t.can_edit))
                      .map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Position</label>
                  <select
                    value={newPosition}
                    onChange={(e) => setNewPosition(e.target.value)}
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  >
                    <option value="Torwart">Torwart</option>
                    <option value="Abwehr">Abwehr</option>
                    <option value="Mittelfeld">Mittelfeld</option>
                    <option value="Angriff">Angriff</option>
                    <option value="Feldspieler">Feldspieler</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-gray-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-gray-700 dark:text-zinc-300 rounded-xl text-xs font-bold border border-gray-200 dark:border-transparent transition-all"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-primary hover:bg-primary/90 text-white rounded-xl text-xs font-bold shadow-md shadow-primary/20 transition-all"
                >
                  {isSaving ? 'Speichere...' : 'Spieler Speichern'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- Modal: Spieler bearbeiten --- */}
      {isEditModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 shadow-2xl space-y-5 text-gray-900 dark:text-white">
            <div className="flex items-center justify-between border-b border-gray-200 dark:border-zinc-800 pb-3">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-amber-500 dark:text-amber-400" />
                Spieler bearbeiten
              </h2>
              <button
                onClick={() => { setIsEditModalOpen(false); setEditingPlayerId(null); }}
                className="flex items-center justify-center min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-gray-400 hover:text-gray-600 dark:text-zinc-400 dark:hover:text-white text-2xl font-bold"
                aria-label="Schließen"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleUpdatePlayer} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Vorname *</label>
                  <input
                    type="text"
                    required
                    value={newFirstName}
                    onChange={(e) => setNewFirstName(e.target.value)}
                    placeholder="z.B. Theo"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Nachname *</label>
                  <input
                    type="text"
                    required
                    value={newLastName}
                    onChange={(e) => setNewLastName(e.target.value)}
                    placeholder="z.B. Al Hamud"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Geburtsdatum</label>
                  <input
                    type="text"
                    value={newDob}
                    onChange={(e) => setNewDob(e.target.value)}
                    placeholder="z.B. 26.07.2017"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">DFB Passnummer</label>
                  <input
                    type="text"
                    value={newDfbId}
                    onChange={(e) => setNewDfbId(e.target.value)}
                    placeholder="z.B. 0727-4836"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Trikotnr.</label>
                  <input
                    type="number"
                    value={newJerseyNumber}
                    onChange={(e) => setNewJerseyNumber(e.target.value)}
                    placeholder="z.B. 10"
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Mannschaft</label>
                  <select
                    value={newTeamId}
                    onChange={(e) => setNewTeamId(e.target.value)}
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  >
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Position</label>
                  <select
                    value={newPosition}
                    onChange={(e) => setNewPosition(e.target.value)}
                    className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                  >
                    <option value="Torwart">Torwart</option>
                    <option value="Abwehr">Abwehr</option>
                    <option value="Mittelfeld">Mittelfeld</option>
                    <option value="Angriff">Angriff</option>
                    <option value="Feldspieler">Feldspieler</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-gray-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => { setIsEditModalOpen(false); setEditingPlayerId(null); }}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-gray-700 dark:text-zinc-300 rounded-xl text-xs font-bold border border-gray-200 dark:border-transparent transition-all"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-bold shadow-md shadow-amber-600/20 transition-all"
                >
                  {isSaving ? 'Speichere...' : 'Änderungen Speichern'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- Modal: DFB.net CSV Import --- */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-6 shadow-2xl space-y-5 text-gray-900 dark:text-white">
            <div className="flex items-center justify-between border-b border-gray-200 dark:border-zinc-800 pb-3">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
                DFB.net CSV Import
              </h2>
              <button
                onClick={() => setIsImportModalOpen(false)}
                className="flex items-center justify-center min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-gray-400 hover:text-gray-600 dark:text-zinc-400 dark:hover:text-white text-2xl font-bold"
                aria-label="Schließen"
              >
                &times;
              </button>
            </div>

            <p className="text-xs text-gray-600 dark:text-zinc-400 leading-relaxed">
              Importiere eine aus <strong>DFB.net</strong> exportierte CSV-Spielerliste. Die Felder <em>Name</em>, <em>Vorname</em>, <em>Geburtsdatum</em>, <em>Nationalität</em> und <em>Passnummer</em> werden automatisch zugewiesen.
            </p>

            {/* Help Hint: Wo exportiere ich die CSV in DFB.net? */}
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-950/90 border border-gray-200 dark:border-zinc-800 space-y-2">
              <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-bold text-[11px]">
                <span>💡 Wo finde ich den CSV-Export in DFB.net?</span>
              </div>
              <p className="text-[11px] text-gray-600 dark:text-zinc-400 leading-normal">
                Öffne in <strong className="text-gray-800 dark:text-zinc-200">DFB.net</strong> die <strong className="text-gray-800 dark:text-zinc-200">Spielberechtigungsliste</strong> deiner Mannschaft und klicke unten auf den Button <strong className="text-amber-600 dark:text-amber-300">EXPORT</strong>, um die CSV-Datei herunterzuladen.
              </p>
              <div className="rounded-lg border border-gray-200 dark:border-zinc-800 bg-gray-100 dark:bg-black/60 p-1.5 overflow-hidden">
                <img
                  src="/dfb_net_export_help.png"
                  alt="DFB.net Spielberechtigungsliste – EXPORT Button"
                  className="w-full rounded border border-gray-300 dark:border-zinc-700/60 object-cover"
                />
              </div>
            </div>

            <form onSubmit={handleDfbCsvImport} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Ziel-Mannschaft auswählen *</label>
                <select
                  value={importTeamId}
                  onChange={(e) => setImportTeamId(e.target.value)}
                  className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
                >
                  {teams
                    .filter((t) => Boolean(t.can_edit))
                    .map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">DFB.net CSV-Datei wählen *</label>
                <input
                  type="file"
                  accept=".csv, .txt"
                  required
                  onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                  className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-700 dark:text-zinc-300 file:mr-4 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-gray-200 dark:file:bg-zinc-800 file:text-gray-800 dark:file:text-white hover:file:bg-gray-300 dark:hover:file:bg-zinc-700"
                />
              </div>

              {csvFile && (
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 text-xs text-gray-700 dark:text-zinc-300 space-y-1">
                  <div className="font-bold text-emerald-600 dark:text-emerald-400">Ausgewählte Datei: {csvFile.name}</div>
                  <div className="text-[11px] text-gray-500 dark:text-zinc-500">Größe: {(csvFile.size / 1024).toFixed(1)} KB</div>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-3 border-t border-gray-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-gray-700 dark:text-zinc-300 rounded-xl text-xs font-bold border border-gray-200 dark:border-transparent transition-all"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={isImporting || !csvFile}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md shadow-emerald-600/20 transition-all"
                >
                  {isImporting ? 'Importiere...' : 'CSV Jetzt Importieren'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- Modal: Mannschaft verschieben --- */}
      {isTransferModalOpen && selectedPlayerForTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-5 text-gray-900 dark:text-white">
            <div className="flex items-center justify-between border-b border-gray-200 dark:border-zinc-800 pb-3">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <MoveRight className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
                Spieler in andere Mannschaft verschieben
              </h2>
              <button
                onClick={() => setIsTransferModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:text-zinc-400 dark:hover:text-white text-xl font-bold"
              >
                &times;
              </button>
            </div>

            <p className="text-xs text-gray-600 dark:text-zinc-300">
              Verschiebe <strong className="text-gray-900 dark:text-white">{selectedPlayerForTransfer.first_name} {selectedPlayerForTransfer.last_name}</strong> in eine andere Mannschaft (z.&nbsp;B. von E3 zu E2).
            </p>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-400 mb-1">Neue Ziel-Mannschaft</label>
              <select
                value={targetTeamId}
                onChange={(e) => setTargetTeamId(e.target.value)}
                className="w-full bg-gray-50 dark:bg-zinc-950 border border-gray-300 dark:border-zinc-800 rounded-xl p-2.5 text-xs text-gray-900 dark:text-white focus:outline-none focus:border-primary"
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-gray-200 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setIsTransferModalOpen(false)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-gray-700 dark:text-zinc-300 rounded-xl text-xs font-bold border border-gray-200 dark:border-transparent transition-all"
              >
                Abbrechen
              </button>
              <button
                type="button"
                onClick={handleTransfer}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md shadow-emerald-600/20 transition-all"
              >
                Verschieben Bestätigen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      <ConfirmModal
        isOpen={deletePlayerId !== null}
        title="Spieler löschen"
        message="Bist du sicher, dass du diesen Spieler unwiderruflich löschen möchtest? Alle Anwesenheiten und Quartals-Bewertungen gehen dabei verloren."
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeletePlayerId(null)}
      />

      {/* Custom Alert */}
      <AlertDialog
        isOpen={alertConfig.isOpen}
        message={alertConfig.message}
        type={alertConfig.type}
        onClose={() => setAlertConfig({ ...alertConfig, isOpen: false })}
      />

      {/* Printable Consent Sheet Modal */}
      <PrintableConsentModal
        isOpen={isConsentModalOpen}
        onClose={() => setIsConsentModalOpen(false)}
        prefilledTeamName={teams.find(t => t.id === selectedTeamId)?.name || ''}
      />

      {/* Reset Attendance Modal */}
      <ResetAttendanceModal
        isOpen={isResetModalOpen}
        onClose={() => setIsResetModalOpen(false)}
        onSuccess={() => {
          fetchPlayers();
        }}
        teams={teams}
        selectedTeamId={selectedTeamId}
        isAdmin={isAdmin}
      />
    </div>
  );
}
