"use client";

import React, { useState, useEffect, useRef } from 'react';
import Hls from 'hls.js';
import { 
  Radio, Lock, Eye, EyeOff, AlertCircle, Share2, Check, 
  Copy, ArrowRight, ShieldCheck, Video, Sliders, Film, Play, 
  Pause, RefreshCw, Sparkles, Gauge, Youtube, ExternalLink,
  StopCircle, Trash2, Handshake, Edit3, MessageCircle, Info, Trophy
} from 'lucide-react';
import { api, getMediaUrl } from '@/services/api';
import { useAuth } from '@/contexts/AuthContext';
import Navbar from '@/components/Navbar';
import PageHeader from '@/components/PageHeader';
import LiveStreamShareModal from '@/components/LiveStreamShareModal';
import LiveRecordingsModal from '@/components/LiveRecordingsModal';
import LiveSponsorsModal, { SponsorItem } from '@/components/LiveSponsorsModal';
import LiveScoreboardBar from '@/components/LiveScoreboardBar';
import LiveTournamentWidget, { TournamentData } from '@/components/LiveTournamentWidget';
import LiveTournamentModal from '@/components/LiveTournamentModal';

interface StreamDetail {
  is_live: boolean;
  name: string;
  url: string;
}

function extractYouTubeVideoId(url: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  const match = trimmed.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|live)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);
  return match && match[1] ? match[1] : null;
}

export default function PublicLivePage() {
  const { user } = useAuth();
  const isAdmin = user?.role?.toUpperCase() === 'ADMIN';

  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [isProtected, setIsProtected] = useState(false);
  const [streamTitle, setStreamTitle] = useState('MatchTrack Livestream');
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Livestream Mode: 'camera' (Single Ingest) | 'youtube' (Embedded YouTube Stream)
  const [isLive, setIsLive] = useState<boolean | null>(null);
  const [isPublished, setIsPublished] = useState(false);
  const [streamMode, setStreamMode] = useState<'camera' | 'youtube'>('camera');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [youtubeInputVal, setYoutubeInputVal] = useState('');
  const [isSavingYoutube, setIsSavingYoutube] = useState(false);
  const [isCancellingYoutube, setIsCancellingYoutube] = useState(false);
  const [youtubeSaveSuccess, setYoutubeSaveSuccess] = useState<boolean | null>(null);

  const [streams, setStreams] = useState<Record<string, StreamDetail>>({
    cam1: { is_live: false, name: "Kamera (Live)", url: "/live/cam1/index.m3u8" }
  });

  // Stream Puffer (Buffer) States gegen Ruckler/Aussetzer (für Kamera-Modus)
  const [bufferSeconds, setBufferSeconds] = useState<number>(20);
  const [hasCustomBuffer, setHasCustomBuffer] = useState<boolean>(false);
  const [bufferedAhead, setBufferedAhead] = useState<number>(0);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const isAutoBufferingPauseRef = useRef<boolean>(false);
  const bufferSecondsRef = useRef<number>(20);
  const manualForcePlayRef = useRef<boolean>(false);

  useEffect(() => {
    bufferSecondsRef.current = bufferSeconds;
  }, [bufferSeconds]);

  // Gespeicherte Puffer-Präferenz des Zuschauers laden
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedBuf = localStorage.getItem('matchtrack_live_buffer_sec');
      if (savedBuf) {
        const parsed = parseInt(savedBuf, 10);
        if ([10, 20, 30].includes(parsed)) {
          setBufferSeconds(parsed);
          bufferSecondsRef.current = parsed;
          setHasCustomBuffer(true);
        } else if (parsed === 4) {
          setBufferSeconds(20);
          bufferSecondsRef.current = 20;
          localStorage.setItem('matchtrack_live_buffer_sec', '20');
          setHasCustomBuffer(true);
        }
      }
    }
  }, []);

  // Modals
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isRecordingsModalOpen, setIsRecordingsModalOpen] = useState(false);
  const [isSponsorsModalOpen, setIsSponsorsModalOpen] = useState(false);
  const [isTournamentModalOpen, setIsTournamentModalOpen] = useState(false);

  // MeinTurnierplan.de Live-Turnier States
  const [tournamentEnabled, setTournamentEnabled] = useState(false);
  const [tournamentMode, setTournamentMode] = useState<'native' | 'iframe'>('native');
  const [tournamentHighlightTeam, setTournamentHighlightTeam] = useState<string | null>(null);
  const [tournamentShowScoreboard, setTournamentShowScoreboard] = useState(true);
  const [tournamentData, setTournamentData] = useState<TournamentData | null>(null);
  const [tournamentLoading, setTournamentLoading] = useState(false);
  const [tournamentError, setTournamentError] = useState<string | null>(null);
  const [tournamentFallbackUrls, setTournamentFallbackUrls] = useState<{ table: string; matches: string; overview: string } | null>(null);

  // Sponsoren-Laufband States
  const [sponsorsEnabled, setSponsorsEnabled] = useState(true);
  const [sponsorsTitle, setSponsorsTitle] = useState('Dieses Turnier wird präsentiert von:');
  const [sponsorsSpeed, setSponsorsSpeed] = useState(25);
  const [sponsors, setSponsors] = useState<SponsorItem[]>([]);

  // Marquee-Duplizierung: Mindestens 8 Elemente pro Schleifenhälfte, damit das Laufband
  // auch bei nur 1 oder 2 Sponsoren nahtlos ohne Lücken oder ruckartige Sprünge durchgleitet
  const marqueeSponsors = React.useMemo(() => {
    if (!sponsors || sponsors.length === 0) return [];
    let list = [...sponsors];
    while (list.length < 8) {
      list = [...list, ...sponsors];
    }
    return [...list, ...list];
  }, [sponsors]);

  const [copiedLink, setCopiedLink] = useState(false);
  const [isTogglingPublish, setIsTogglingPublish] = useState(false);
  const [isSwitchingMode, setIsSwitchingMode] = useState(false);

  // Admin Ingest & Konfigurations-States direkt auf der Seite
  const [host, setHost] = useState('matchtrack.de');
  const [streamClientTab, setStreamClientTab] = useState<'dji' | 'obs' | 'rtsp' | 'srt'>('dji');
  const [copiedIngestKey, setCopiedIngestKey] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hostname) {
      setHost(window.location.hostname);
    }
  }, []);

  // 1. Initial Status abfragen & periodisches Polling
  useEffect(() => {
    fetchStreamStatus();
    const interval = setInterval(fetchStreamStatus, 5000);
    return () => clearInterval(interval);
  }, [user]);

  const fetchTournament = async (showSpinner = false) => {
    if (showSpinner) setTournamentLoading(true);
    try {
      const res = await api.get('/public/livestream/tournament');
      if (res.data && res.data.enabled) {
        setTournamentData(res.data.data || null);
        setTournamentError(res.data.error || null);
        if (res.data.mode === 'iframe' || res.data.mode === 'native') {
          setTournamentMode(res.data.mode);
        }
        setTournamentHighlightTeam(res.data.highlight_team || null);
        setTournamentShowScoreboard(res.data.show_scoreboard !== false);
        if (res.data.iframe_urls) {
          setTournamentFallbackUrls(res.data.iframe_urls);
        }
      } else {
        setTournamentData(null);
        setTournamentError(null);
      }
    } catch (err) {
      console.error('Fehler beim Laden der Turnierdaten:', err);
    } finally {
      if (showSpinner) setTournamentLoading(false);
    }
  };

  // Periodisches Polling der Turnierdaten (alle 25s, pausiert bei inaktivem Tab)
  useEffect(() => {
    if (!tournamentEnabled) {
      setTournamentData(null);
      return;
    }
    fetchTournament(true);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchTournament(false);
      }
    }, 25000);
    return () => clearInterval(interval);
  }, [tournamentEnabled]);

  const fetchStreamStatus = async () => {
    try {
      const res = await api.get('/public/livestream');
      if (res.data) {
        setIsProtected(!!res.data.is_protected);
        if (res.data.title) setStreamTitle(res.data.title);
        setIsPublished(!!res.data.is_published);
        const srvMode = res.data.mode === 'youtube' ? 'youtube' : 'camera';
        setStreamMode(srvMode);
        if (res.data.youtube_url !== undefined) {
          setYoutubeUrl(res.data.youtube_url || '');
          if (!youtubeInputVal && res.data.youtube_url) {
            setYoutubeInputVal(res.data.youtube_url);
          }
        }
        if (res.data.buffer_seconds && !hasCustomBuffer) {
          const srvBuf = Number(res.data.buffer_seconds);
          const effectiveBuf = srvBuf >= 10 ? srvBuf : 20;
          setBufferSeconds(effectiveBuf);
          bufferSecondsRef.current = effectiveBuf;
        }

        if (res.data.streams) {
          setStreams(res.data.streams);
        }

        // Sponsoren-Daten
        if (res.data.sponsors_enabled !== undefined) {
          setSponsorsEnabled(!!res.data.sponsors_enabled);
        }
        if (res.data.sponsors_title) {
          setSponsorsTitle(res.data.sponsors_title);
        }
        if (res.data.sponsors_speed !== undefined) {
          setSponsorsSpeed(Number(res.data.sponsors_speed) || 25);
        }
        if (res.data.sponsors) {
          setSponsors(res.data.sponsors);
        }

        // MeinTurnierplan.de Konfiguration
        if (res.data.tournament_enabled !== undefined) {
          setTournamentEnabled(!!res.data.tournament_enabled);
        }
        if (res.data.tournament_mode) {
          setTournamentMode(res.data.tournament_mode === 'iframe' ? 'iframe' : 'native');
        }
        if (res.data.tournament_highlight_team !== undefined) {
          setTournamentHighlightTeam(res.data.tournament_highlight_team || null);
        }
        if (res.data.tournament_show_scoreboard !== undefined) {
          setTournamentShowScoreboard(res.data.tournament_show_scoreboard !== false);
        }

        // Freischaltung prüfen
        if (user || !res.data.is_protected) {
          setIsUnlocked(true);
        } else {
          const savedAuth = sessionStorage.getItem('matchtrack_live_unlocked');
          if (savedAuth === 'true') {
            setIsUnlocked(true);
          }
        }
      }
    } catch (err) {
      console.error('Fehler beim Laden des Livestream-Status:', err);
      setIsUnlocked(true);
    } finally {
      setLoadingStatus(false);
    }
  };

  // 2. Passwort verifizieren
  const handleVerifyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput.trim()) return;

    setIsVerifying(true);
    setAuthError(null);

    try {
      const res = await api.post('/public/livestream/verify', {
        password: passwordInput.trim()
      });
      if (res.data && res.data.success) {
        setIsUnlocked(true);
        sessionStorage.setItem('matchtrack_live_unlocked', 'true');
      }
    } catch (err: any) {
      setAuthError(err.response?.data?.detail || 'Ungültiges Passwort. Bitte versuche es erneut.');
    } finally {
      setIsVerifying(false);
    }
  };

  // 3. Aktive Video-URL für eigene Kamera
  const activeStreamUrl = streams.cam1?.url || "/live/cam1/index.m3u8";
  const youtubeVideoId = extractYouTubeVideoId(youtubeUrl);

  // 4. HLS Player initialisieren sobald entsperrt und (freigegeben ODER Admin)
  const canPlay = isUnlocked && (isPublished || isAdmin);

  const handleSelectBuffer = (sec: number) => {
    setBufferSeconds(sec);
    bufferSecondsRef.current = sec;
    manualForcePlayRef.current = false;
    setHasCustomBuffer(true);
    if (typeof window !== 'undefined') {
      localStorage.setItem('matchtrack_live_buffer_sec', String(sec));
    }
    if (hlsRef.current) {
      hlsRef.current.config.liveSyncDuration = sec;
      hlsRef.current.config.liveMaxLatencyDuration = 120;
      hlsRef.current.startLoad();
    }
    const videoEl = videoRef.current;
    if (videoEl && isLive) {
      isAutoBufferingPauseRef.current = true;
      setIsBuffering(true);
      videoEl.playbackRate = 1.0;
      if (!videoEl.paused) {
        videoEl.pause();
      }
    }
  };

  const handleForcePlayNow = () => {
    manualForcePlayRef.current = true;
    isAutoBufferingPauseRef.current = false;
    setIsBuffering(false);
    if (videoRef.current) {
      videoRef.current.playbackRate = 1.0;
      if (videoRef.current.paused) {
        videoRef.current.play().catch(() => {});
      }
    }
  };

  useEffect(() => {
    // Wenn YouTube aktiv ist, HLS nicht starten
    if (!canPlay || streamMode === 'youtube') return;

    const videoElement = videoRef.current;
    if (!videoElement) return;

    let retryTimeout: NodeJS.Timeout | null = null;
    let bufferMonitorInterval: NodeJS.Timeout | null = null;
    let isSubscribed = true;
    let networkErrorCount = 0;
    let lastBufferedVal = 0;
    let lastBufferGrowthTime = Date.now();

    const getTargetCushion = (): number => {
      return Math.max(8, Math.round(bufferSecondsRef.current * 0.85));
    };

    const bridgeBufferMicroGaps = () => {
      if (!videoElement || !videoElement.buffered || videoElement.buffered.length === 0) return;
      const ct = videoElement.currentTime;
      const firstStart = videoElement.buffered.start(0);
      if (ct < firstStart - 0.1) {
        videoElement.currentTime = firstStart + 0.05;
        return;
      }
      if (videoElement.buffered.length > 1) {
        for (let i = 0; i < videoElement.buffered.length - 1; i++) {
          const endCur = videoElement.buffered.end(i);
          const startNext = videoElement.buffered.start(i + 1);
          if (ct >= endCur - 0.15 && ct <= startNext && startNext - endCur < 2.5) {
            videoElement.currentTime = startNext + 0.05;
            break;
          }
        }
      }
    };

    const getBufferedAheadSec = (): number => {
      if (!videoElement || !videoElement.buffered || videoElement.buffered.length === 0) return 0;
      const ct = videoElement.currentTime;
      const len = videoElement.buffered.length;
      const lastEnd = videoElement.buffered.end(len - 1);
      const firstStart = videoElement.buffered.start(0);
      if (ct < firstStart - 0.5) {
        return Math.max(0, lastEnd - firstStart);
      }
      return Math.max(0, lastEnd - ct);
    };

    const resumePlayback = () => {
      if (!isSubscribed) return;
      isAutoBufferingPauseRef.current = false;
      setIsBuffering(false);
      bridgeBufferMicroGaps();
      videoElement.playbackRate = 1.0;
      if (videoElement.paused) {
        videoElement.play().catch(() => {});
      }
    };

    const startBufferHold = () => {
      if (!isSubscribed) return;
      manualForcePlayRef.current = false;
      bridgeBufferMicroGaps();
      const ahead = getBufferedAheadSec();
      const targetCushion = getTargetCushion();
      if (ahead >= targetCushion) {
        resumePlayback();
        return;
      }
      lastBufferedVal = ahead;
      lastBufferGrowthTime = Date.now();
      isAutoBufferingPauseRef.current = true;
      setIsBuffering(true);
      videoElement.playbackRate = 1.0;
      if (!videoElement.paused) {
        videoElement.pause();
      }
      if (hlsRef.current) {
        hlsRef.current.startLoad();
      }
    };

    const checkAndResumeIfBuffered = () => {
      if (!isSubscribed) return;
      bridgeBufferMicroGaps();
      const ahead = getBufferedAheadSec();
      const targetCushion = getTargetCushion();
      setBufferedAhead(Number(ahead.toFixed(1)));

      if (ahead > lastBufferedVal + 0.15) {
        lastBufferedVal = ahead;
        lastBufferGrowthTime = Date.now();
      }

      if (videoElement.playbackRate !== 1.0) {
        videoElement.playbackRate = 1.0;
      }

      if (isAutoBufferingPauseRef.current) {
        if (ahead >= targetCushion || manualForcePlayRef.current) {
          resumePlayback();
          return;
        }
        if (Date.now() - lastBufferGrowthTime > 8000 && ahead >= 3.0) {
          resumePlayback();
          return;
        }
      } else {
        if (ahead >= 1.5) {
          setIsBuffering(false);
        }
        if (!videoElement.paused && ahead < 0.5) {
          startBufferHold();
        }
      }
    };

    const onWaiting = () => {
      if (!isSubscribed) return;
      bridgeBufferMicroGaps();
      const ahead = getBufferedAheadSec();
      if (ahead < 0.8) {
        startBufferHold();
      } else if (videoElement.paused && !isAutoBufferingPauseRef.current) {
        videoElement.play().catch(() => {});
      }
    };

    const onPlaying = () => {
      if (!isSubscribed) return;
      videoElement.playbackRate = 1.0;
      if (!isAutoBufferingPauseRef.current) {
        setIsBuffering(false);
      }
    };

    videoElement.addEventListener('waiting', onWaiting);
    videoElement.addEventListener('playing', onPlaying);
    videoElement.addEventListener('timeupdate', checkAndResumeIfBuffered);

    bufferMonitorInterval = setInterval(checkAndResumeIfBuffered, 250);

    const loadStream = () => {
      if (!isSubscribed) return;

      if (Hls.isSupported()) {
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }

        const hls = new Hls({
          lowLatencyMode: false,
          liveSyncDuration: bufferSecondsRef.current,
          liveMaxLatencyDuration: 120,
          maxLiveSyncPlaybackRate: 1.0,
          maxBufferLength: 120,
          maxMaxBufferLength: 180,
          backBufferLength: 60,
          liveBackBufferLength: 60,
          maxBufferHole: 1.5,
          maxFragLookUpTolerance: 0.5,
          highBufferWatchdogPeriod: 1,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 15,
          manifestLoadingTimeOut: 8000,
          manifestLoadingMaxRetry: 6,
          manifestLoadingRetryDelay: 1000,
          levelLoadingTimeOut: 8000,
          levelLoadingMaxRetry: 6,
          levelLoadingRetryDelay: 1000,
          fragLoadingTimeOut: 10000,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 1000,
        });
        hlsRef.current = hls;

        const sc = (hls as any).streamController;
        if (sc && typeof sc.getFwdBufferInfoAtPos === 'function') {
          sc.getFwdBufferInfo = function (bufferable: any, type: any) {
            const pos = this.getLoadPosition();
            if (!Number.isFinite(pos)) return null;
            return this.getFwdBufferInfoAtPos(bufferable, pos, type, this.config.maxBufferHole);
          };
        }

        hls.loadSource(activeStreamUrl);
        hls.attachMedia(videoElement);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!isSubscribed) return;
          networkErrorCount = 0;
          setIsLive(true);
          videoElement.muted = true;
          videoElement.playbackRate = 1.0;
          startBufferHold();
        });

        hls.on(Hls.Events.FRAG_BUFFERED, () => {
          checkAndResumeIfBuffered();
        });

        hls.on(Hls.Events.LEVEL_UPDATED, () => {
          checkAndResumeIfBuffered();
        });

        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!isSubscribed) return;

          if (!data.fatal) {
            if (
              data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
              data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL
            ) {
              if (getBufferedAheadSec() < 1.0) {
                startBufferHold();
              } else {
                resumePlayback();
              }
            }
            return;
          }

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkErrorCount < 5) {
            networkErrorCount += 1;
            if (getBufferedAheadSec() < 1.0) {
              startBufferHold();
            }
            setTimeout(() => {
              if (isSubscribed && hlsRef.current) {
                hlsRef.current.startLoad();
              }
            }, 1200);
            return;
          }

          setIsLive(false);
          setIsBuffering(false);
          if (hlsRef.current) {
            hlsRef.current.destroy();
            hlsRef.current = null;
          }
          if (retryTimeout) clearTimeout(retryTimeout);
          retryTimeout = setTimeout(() => {
            if (isSubscribed) {
              loadStream();
            }
          }, 3000);
        });
      } else if (videoElement.canPlayType('application/vnd.apple.mpegurl')) {
        videoElement.src = activeStreamUrl;
        videoElement.muted = true;
        videoElement.play().then(() => {
          if (isSubscribed) setIsLive(true);
        }).catch(() => {
          if (isSubscribed) {
            setIsLive(false);
            if (retryTimeout) clearTimeout(retryTimeout);
            retryTimeout = setTimeout(loadStream, 3000);
          }
        });
      }
    };

    loadStream();

    return () => {
      isSubscribed = false;
      isAutoBufferingPauseRef.current = false;
      videoElement.playbackRate = 1.0;
      videoElement.removeEventListener('waiting', onWaiting);
      videoElement.removeEventListener('playing', onPlaying);
      videoElement.removeEventListener('timeupdate', checkAndResumeIfBuffered);
      if (retryTimeout) clearTimeout(retryTimeout);
      if (bufferMonitorInterval) clearInterval(bufferMonitorInterval);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [canPlay, activeStreamUrl, streamMode]);

  // Go-Live Umschalten (Admin Schnellaktion)
  const handleTogglePublish = async () => {
    setIsTogglingPublish(true);
    try {
      const nextState = !isPublished;
      await api.post('/admin/livestream/publish', { is_published: nextState });
      setIsPublished(nextState);
    } catch (err) {
      console.error('Fehler beim Ändern der Freigabe:', err);
    } finally {
      setIsTogglingPublish(false);
    }
  };

  const handleCopyShareLink = () => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleShareWhatsApp = () => {
    if (typeof window !== 'undefined') {
      const text = encodeURIComponent(`🔴 ${streamTitle} – Jetzt live auf MatchTrack ansehen: ${window.location.href}`);
      window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopyIngest = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedIngestKey(key);
    setTimeout(() => setCopiedIngestKey(null), 2000);
  };

  // Modus Umschalten (Admin)
  const handleSwitchMode = async (newMode: 'camera' | 'youtube') => {
    if (newMode === streamMode || isSwitchingMode) return;
    setIsSwitchingMode(true);
    try {
      const res = await api.get('/admin/livestream');
      const current = res.data || {};
      await api.put('/admin/livestream', {
        ...current,
        mode: newMode,
      });
      setStreamMode(newMode);
    } catch (err) {
      console.error('Fehler beim Umschalten des Livestream-Modus:', err);
    } finally {
      setIsSwitchingMode(false);
    }
  };

  // YouTube URL Schnellspeichern direkt in der Regie
  const handleSaveYoutubeUrl = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSavingYoutube(true);
    setYoutubeSaveSuccess(null);
    try {
      const res = await api.get('/admin/livestream');
      const current = res.data || {};
      await api.put('/admin/livestream', {
        ...current,
        mode: 'youtube',
        youtube_url: youtubeInputVal.trim()
      });
      setYoutubeUrl(youtubeInputVal.trim());
      setStreamMode('youtube');
      setYoutubeSaveSuccess(true);
      setTimeout(() => setYoutubeSaveSuccess(null), 3000);
    } catch (err) {
      console.error('Fehler beim Speichern der YouTube-URL:', err);
      setYoutubeSaveSuccess(false);
      setTimeout(() => setYoutubeSaveSuccess(null), 3000);
    } finally {
      setIsSavingYoutube(false);
    }
  };

  // YouTube-Stream sofort abbrechen, leeren und Freigabe zurückziehen
  const handleCancelYoutubeStream = async () => {
    if (isCancellingYoutube) return;
    setIsCancellingYoutube(true);
    setYoutubeSaveSuccess(null);
    try {
      const res = await api.get('/admin/livestream');
      const current = res.data || {};
      await api.put('/admin/livestream', {
        ...current,
        youtube_url: '',
        is_published: false
      });
      setYoutubeUrl('');
      setYoutubeInputVal('');
      setIsPublished(false);
      setIsLive(false);
    } catch (err) {
      console.error('Fehler beim Abbrechen des YouTube-Streams:', err);
    } finally {
      setIsCancellingYoutube(false);
    }
  };

  const domain = host || 'matchtrack.de';
  const fullRtmpUrl = `rtmp://${domain}:1935/live/cam1`;
  const obsServerUrl = `rtmp://${domain}:1935/live`;
  const fullRtspUrl = `rtsp://${domain}:8554/live/cam1`;
  const fullSrtUrl = `srt://${domain}:8890?streamid=publish:live/cam1&pkt_size=1316`;

  if (loadingStatus) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-zinc-950 text-gray-900 dark:text-white">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  // Fall A: Geschützter Stream & Noch nicht freigeschaltet
  if (isProtected && !isUnlocked && !user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center p-4 bg-gray-50 dark:bg-zinc-950 text-gray-900 dark:text-white">
        <div className="w-full max-w-md rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 shadow-2xl text-center space-y-6">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-500 border border-amber-500/20">
            <Lock className="h-8 w-8" />
          </div>

          <div>
            <h1 className="text-xl font-bold">{streamTitle}</h1>
            <p className="mt-2 text-xs text-gray-500 dark:text-zinc-400">
              Dieser Livestream ist geschützt. Bitte gib das Passwort ein, das du vom Veranstalter erhalten hast.
            </p>
          </div>

          {authError && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">
              {authError}
            </div>
          )}

          <form onSubmit={handleVerifyPassword} className="space-y-4">
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Passwort eingeben..."
                required
                className="w-full rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 px-4 py-3 pr-12 text-sm text-gray-900 dark:text-white focus:border-primary focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-gray-400 hover:text-gray-600 dark:hover:text-zinc-300"
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={isVerifying}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-semibold text-white hover:bg-primary-hover shadow-lg shadow-primary/20 transition-all disabled:opacity-50"
            >
              {isVerifying ? (
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <>
                  <span>Freischalten</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Fall B: Warteraum für reguläre Zuschauer (wenn noch nicht freigegeben)
  if (!isPublished && !isAdmin) {
    return (
      <div className="min-h-screen flex flex-col bg-gray-50 dark:bg-zinc-950 text-gray-900 dark:text-white">
        {user && <Navbar />}
        <div className="flex-1 flex flex-col items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 shadow-2xl text-center space-y-6">
            <div className="relative mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <Radio className="h-10 w-10 animate-pulse text-emerald-500" />
              <span className="animate-ping absolute inline-flex h-full w-full rounded-3xl bg-emerald-400 opacity-20"></span>
            </div>

            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                <Sparkles className="h-3 w-3" /> Übertragung in Vorbereitung
              </span>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{streamTitle}</h1>
              <p className="text-sm text-gray-600 dark:text-zinc-400 max-w-md mx-auto">
                Die Kameras werden aktuell am Spielfeldrand eingerichtet. Die Live-Übertragung startet in wenigen Minuten automatisch!
              </p>
            </div>

            <div className="p-4 rounded-xl border border-gray-100 dark:border-zinc-800/80 bg-gray-50/70 dark:bg-zinc-950/50 flex items-center justify-center gap-3 text-xs text-gray-500 dark:text-zinc-400">
              <RefreshCw className="h-4 w-4 animate-spin text-emerald-500" />
              <span>Diese Seite aktualisiert sich automatisch, sobald der Stream freigegeben wird.</span>
            </div>

            <button
              onClick={handleCopyShareLink}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 text-xs font-medium text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
            >
              {copiedLink ? <Check className="h-4 w-4 text-emerald-500" /> : <Share2 className="h-4 w-4" />}
              {copiedLink ? 'Link kopiert!' : 'Link teilen'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Fall C: Regulärer Player (oder Admin-Preview)
  return (
    <div
      className={`min-h-screen bg-gray-50 dark:bg-zinc-950 text-gray-900 dark:text-zinc-100 flex flex-col ${
        !isAdmin ? 'lg:h-screen lg:overflow-hidden' : ''
      }`}
    >
      {user && <Navbar />}

      {/* Main Container – Einheitliches MatchTrack-Layout (Volle Breite; für Zuschauer auf Desktop/TV ohne Scrollen) */}
      <main
        className={`flex-1 w-full px-4 sm:px-6 lg:px-8 flex flex-col ${
          !isAdmin ? 'py-4 lg:py-3 lg:min-h-0 lg:overflow-hidden' : 'py-8'
        }`}
      >

        {/* Einheitlicher Header (Für Admins Standard-PageHeader, für Zuschauer kompakt damit Desktop/TV ohne Scrollen passt) */}
        {isAdmin ? (
          <PageHeader
            title="LIVESTREAM & REGIE"
            subtitle="MatchTrack Live-Übertragung & Regie-Steuerung"
            rightElement={
              <div className="flex flex-wrap items-center gap-2.5">
                <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border ${
                  isPublished
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                }`}>
                  <span className={`h-2 w-2 rounded-full ${isPublished ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                  {isPublished ? 'ÖFFENTLICH LIVE' : 'REGIE-VORSCHAU'}
                </span>

                <button
                  type="button"
                  onClick={() => setIsShareModalOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold text-gray-800 dark:text-zinc-200 transition-colors shadow-xs"
                >
                  <Share2 className="h-4 w-4 text-primary" />
                  <span>Teilen & Schutz</span>
                </button>
              </div>
            }
          />
        ) : (
          <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3 lg:mb-3 shrink-0">
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl lg:text-3xl font-black tracking-tighter text-gray-900 dark:text-zinc-100 uppercase italic leading-none truncate pr-2">
                {streamTitle}
              </h1>
              <p className="text-gray-500 dark:text-zinc-500 font-bold mt-1 uppercase tracking-[0.2em] text-[10px]">
                MatchTrack Online Livestreaming • Direkt vom Spielfeldrand
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleShareWhatsApp}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors shadow-xs"
              >
                <MessageCircle className="h-4 w-4" />
                <span>WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold text-gray-800 dark:text-zinc-200 transition-colors shadow-xs"
              >
                {copiedLink ? <Check className="h-4 w-4 text-emerald-500" /> : <Share2 className="h-4 w-4" />}
                <span>{copiedLink ? 'Kopiert!' : 'Link teilen'}</span>
              </button>
            </div>
          </header>
        )}

        {/* 2-Spalten Content-Layout: Admins 60/40 (7/5 von 12), Zuschauer 70/30 (7/3 von 10, Viewport-fit auf Desktop/TV) */}
        <div
          className={`grid grid-cols-1 gap-4 lg:gap-5 ${
            isAdmin
              ? 'lg:grid-cols-12 items-start'
              : `lg:grid-cols-10 flex-1 lg:min-h-0 ${tournamentEnabled ? 'items-stretch' : 'items-start'}`
          }`}
        >

          {/* ============================================================== */}
          {/* LINKE SPALTE (Admin ~60% / Zuschauer 70%): Stream & Sponsoren  */}
          {/* ============================================================== */}
          <div className={`lg:col-span-7 flex flex-col gap-3.5 min-w-0 ${!isAdmin ? 'lg:h-full lg:min-h-0' : ''}`}>

            {/* Video Player Card */}
            <div
              className={`relative w-full rounded-2xl overflow-hidden bg-black border border-gray-200 dark:border-zinc-800 shadow-xl flex items-center justify-center group ${
                !isAdmin ? 'aspect-video lg:aspect-auto lg:flex-1 lg:min-h-0' : 'aspect-video'
              }`}
            >

              {/* Fall 1: YouTube Mode */}
              {streamMode === 'youtube' ? (
                youtubeVideoId ? (
                  <iframe
                    src={`https://www.youtube-nocookie.com/embed/${youtubeVideoId}?rel=0&playsinline=1`}
                    title={streamTitle}
                    className="w-full h-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center p-6 text-center space-y-3">
                    <div className="p-4 rounded-2xl bg-red-500/10 text-red-500 border border-red-500/20">
                      <Youtube className="h-10 w-10" />
                    </div>
                    <h3 className="text-base font-bold text-white">Noch kein YouTube-Stream hinterlegt</h3>
                    <p className="text-xs text-zinc-400 max-w-md">
                      {isAdmin
                        ? 'Trage rechts im Regie-Panel den YouTube-Live-Link ein und klicke auf Übernehmen.'
                        : 'Der Veranstalter hat noch keinen YouTube-Stream-Link hinterlegt. Bitte gedulde dich einen Moment.'}
                    </p>
                  </div>
                )
              ) : (
                /* Fall 2: Eigene Kamera (HLS Player) */
                <>
                  <video
                    ref={videoRef}
                    className="w-full h-full object-contain"
                    controls
                    playsInline
                    muted
                  />

                  {/* Status Badges Overlay */}
                  <div className="absolute top-2.5 left-2.5 sm:top-3.5 sm:left-3.5 flex flex-wrap items-center gap-1.5 sm:gap-2 pointer-events-none">
                    {isLive ? (
                      <span className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-0.5 sm:py-1 rounded-lg text-[10px] sm:text-xs font-bold bg-red-600 text-white shadow-lg shadow-red-600/30">
                        <Radio className="h-3 w-3 sm:h-3.5 sm:w-3.5 animate-pulse" />
                        LIVE
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-0.5 sm:py-1 rounded-lg text-[10px] sm:text-xs font-medium bg-black/60 backdrop-blur-md text-zinc-300 border border-white/10">
                        <AlertCircle className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-amber-400" />
                        Wartet auf Signal...
                      </span>
                    )}

                    {isLive && (
                      <span className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-lg text-[10px] sm:text-xs font-medium bg-black/60 backdrop-blur-md border ${
                        bufferedAhead >= Math.max(6, bufferSeconds * 0.6)
                          ? 'text-emerald-400 border-emerald-500/20'
                          : 'text-amber-400 border-amber-500/20'
                      }`}>
                        <Gauge className="h-3 w-3" />
                        <span>Puffer: {bufferedAhead.toFixed(1)}s / {bufferSeconds}s</span>
                      </span>
                    )}
                  </div>

                  {/* Pre-Buffering / Nachpuffer-Overlay mit Fortschrittsbalken */}
                  {isLive && isBuffering && (
                    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/55 backdrop-blur-[2px] animate-in fade-in duration-150 p-3">
                      <div className="w-full max-w-[260px] sm:max-w-xs flex flex-col items-center gap-2.5 sm:gap-3 px-4 sm:px-6 py-4 sm:py-5 rounded-2xl bg-zinc-950/90 border border-white/15 text-white shadow-2xl">
                        <RefreshCw className="h-6 w-6 animate-spin text-emerald-400" />
                        <div className="text-center space-y-1 w-full">
                          <div className="text-xs font-bold tracking-wide flex items-center justify-between">
                            <span>Stream-Puffer lädt…</span>
                            <span className="font-mono text-emerald-400">
                              {bufferedAhead.toFixed(1)}s / {Math.max(8, Math.round(bufferSeconds * 0.85))}s
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 transition-all duration-300"
                              style={{
                                width: `${Math.min(100, Math.round((bufferedAhead / Math.max(8, Math.round(bufferSeconds * 0.85))) * 100))}%`
                              }}
                            />
                          </div>
                        </div>
                        <span className="text-[11px] text-zinc-400 text-center">
                          Sammelt Video-Segmente im Voraus für ruckelfreie Wiedergabe
                        </span>
                        {bufferedAhead >= 2.5 && (
                          <button
                            type="button"
                            onClick={handleForcePlayNow}
                            className="mt-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-zinc-200 transition-colors"
                          >
                            Jetzt sofort abspielen ({bufferedAhead.toFixed(1)}s)
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Live-Spielstand-Leiste (Broadcast Scoreboard von MeinTurnierplan.de) */}
            {tournamentEnabled && tournamentShowScoreboard && tournamentData?.current_match && (
              <LiveScoreboardBar
                match={tournamentData.current_match}
                tournamentName={tournamentData.name}
                highlightTeam={tournamentHighlightTeam}
              />
            )}

            {/* Stream Info & Puffer-Auswahl Bar (Für Admins komplett; für Zuschauer nur bei Kamera-Modus für Puffer) */}
            {(isAdmin || streamMode === 'camera') && (
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 sm:p-5 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm">
                <div className="min-w-0">
                  {isAdmin ? (
                    <>
                      <h2 className="text-lg font-bold text-gray-900 dark:text-white truncate">{streamTitle}</h2>
                      <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1.5">
                        <span>{streamMode === 'youtube' ? 'YouTube Live Embed' : 'Eigene Kamera (HLS Live)'}</span>
                        <span>•</span>
                        <span>{isLive || (streamMode === 'youtube' && youtubeVideoId) ? 'Signal aktiv' : 'Standby'}</span>
                      </p>
                    </>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-zinc-400">
                      <Gauge className="h-4 w-4 text-emerald-500 shrink-0" />
                      <span>
                        <strong className="text-gray-900 dark:text-white">Stream-Puffer:</strong> Bei Rucklern am Sportplatz größeren Puffer wählen.
                      </span>
                    </div>
                  )}
                </div>

                {/* Puffer-Modus Auswahl (nur bei Kamera-Modus sinnvoll) */}
                {streamMode === 'camera' && (
                  <div className="flex items-center gap-1 p-1 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 shrink-0 w-full sm:w-auto justify-between sm:justify-start">
                    <span className="px-2 text-[11px] font-medium text-gray-500 dark:text-zinc-400 flex items-center gap-1">
                      <Gauge className="h-3.5 w-3.5 text-emerald-500" />
                      <span className="hidden xl:inline">Puffer:</span>
                    </span>
                    {[
                      { sec: 10, label: '10s', title: '10 Sekunden Puffer-Vorlauf (Standard)' },
                      { sec: 20, label: '20s', title: 'Empfohlener 20 Sekunden Puffer gegen Mobilfunk-Schwankungen' },
                      { sec: 30, label: '30s', title: 'Maximaler 30 Sekunden Puffer bei schwachem LTE-Empfang am Platz' }
                    ].map((opt) => (
                      <button
                        key={opt.sec}
                        type="button"
                        onClick={() => handleSelectBuffer(opt.sec)}
                        title={opt.title}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          bufferSeconds === opt.sec
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-zinc-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Sponsoren-Laufband (Marquee-Ticker direkt unter dem Stream) */}
            {sponsorsEnabled && sponsors.length > 0 ? (
              <div className="relative rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm overflow-hidden p-3 sm:p-3.5 shrink-0">
                {/* Header / Titelzeile über dem Ticker */}
                <div className="flex items-center justify-between mb-2.5 px-1 gap-2">
                  <h2 className="text-sm sm:text-base font-black uppercase italic tracking-tighter text-gray-900 dark:text-white leading-none">
                    {sponsorsTitle}
                  </h2>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setIsSponsorsModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-800/80 hover:bg-gray-100 dark:hover:bg-zinc-700 text-[11px] font-semibold text-gray-700 dark:text-zinc-300 transition-colors shrink-0"
                      title="Sponsoren bearbeiten"
                    >
                      <Edit3 className="h-3 w-3 text-amber-500" />
                      <span>Bearbeiten</span>
                    </button>
                  )}
                </div>

                {/* Marquee-Laufband mit links/rechts Fade-Verlauf & Hover-Pause */}
                <div className="relative w-full overflow-hidden py-1">
                  <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-10 z-10 bg-gradient-to-r from-white dark:from-zinc-900 to-transparent" />
                  <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-10 z-10 bg-gradient-to-l from-white dark:from-zinc-900 to-transparent" />

                  <div
                    className="flex items-center gap-5 animate-marquee w-max select-none"
                    style={{ '--marquee-duration': `${sponsorsSpeed}s` } as React.CSSProperties}
                  >
                    {marqueeSponsors.map((sponsor, idx) => {
                      const itemContent = (
                        <>
                          {/* Quadratischer Logo Container mit weißem Hintergrund */}
                          <div className="w-16 h-16 sm:w-20 sm:h-20 aspect-square rounded-xl bg-white p-1.5 flex items-center justify-center shrink-0 shadow-xs border border-gray-200/80 dark:border-white/10 overflow-hidden">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={getMediaUrl(sponsor.logo_url)}
                              alt=""
                              className="w-full h-full max-h-full max-w-full object-contain select-none"
                              loading="lazy"
                              onError={(e) => {
                                (e.target as HTMLElement).style.display = 'none';
                              }}
                            />
                          </div>
                          {/* Sponsoren-Name darunter */}
                          <div className="flex items-center justify-center gap-1 w-full max-w-[105px] sm:max-w-[120px] mt-1.5">
                            <span className="text-[11px] font-semibold text-gray-800 dark:text-zinc-200 group-hover:text-amber-500 dark:group-hover:text-amber-400 transition-colors truncate">
                              {sponsor.name}
                            </span>
                            {sponsor.website_url && (
                              <ExternalLink className="h-2.5 w-2.5 text-zinc-400 opacity-60 group-hover:opacity-100 group-hover:text-amber-500 transition-all shrink-0 ml-0.5" />
                            )}
                          </div>
                        </>
                      );

                      return sponsor.website_url ? (
                        <a
                          key={`${sponsor.id}-${idx}`}
                          href={sponsor.website_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`${sponsor.name} besuchen`}
                          className="group flex flex-col items-center justify-center p-2.5 rounded-2xl bg-gray-50/90 dark:bg-zinc-950/80 border border-gray-200/80 dark:border-zinc-800/80 hover:border-amber-500/50 hover:bg-amber-500/5 transition-all shrink-0 shadow-2xs cursor-pointer text-center"
                        >
                          {itemContent}
                        </a>
                      ) : (
                        <div
                          key={`${sponsor.id}-${idx}`}
                          className="flex flex-col items-center justify-center p-2.5 rounded-2xl bg-gray-50/90 dark:bg-zinc-950/80 border border-gray-200/80 dark:border-zinc-800/80 shrink-0 shadow-2xs text-center"
                        >
                          {itemContent}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : isAdmin ? (
              /* Admin-Hinweisbox wenn keine Sponsoren angelegt oder deaktiviert */
              <div className="p-4 rounded-2xl border border-dashed border-gray-300 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20 shrink-0">
                    <Handshake className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold text-gray-800 dark:text-zinc-200">
                      Sponsoren-Laufband {!sponsorsEnabled ? '(Aktuell pausiert/deaktiviert)' : '(Noch keine Logos hinterlegt)'}
                    </h3>
                    <p className="text-[11px] text-gray-500 dark:text-zinc-400 mt-0.5">
                      Präsentiere Sponsoren mit durchgleitenden Logos, Links und eigener Überschrift unter dem Video.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSponsorsModalOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm shrink-0"
                >
                  <Handshake className="h-3.5 w-3.5" />
                  <span>Einrichten</span>
                </button>
              </div>
            ) : null}

            {/* Admin-Vorschau der Live-Turnier-Box (für Zuschauer erscheint sie rechts neben dem Stream) */}
            {isAdmin && tournamentEnabled && (
              <LiveTournamentWidget
                data={tournamentData}
                mode={tournamentMode}
                highlightTeam={tournamentHighlightTeam}
                loading={tournamentLoading}
                error={tournamentError}
                iframeFallbackUrls={tournamentFallbackUrls}
                onRefresh={() => fetchTournament(true)}
                isRefreshing={tournamentLoading}
              />
            )}

          </div>

          {/* ============================================================== */}
          {/* RECHTE SPALTE (Admin ~40% / Zuschauer 30%): Regie / Turnier    */}
          {/* ============================================================== */}
          <div className={`${isAdmin ? 'lg:col-span-5' : 'lg:col-span-3 lg:h-full lg:min-h-0'} flex flex-col gap-4 min-w-0`}>

            {isAdmin ? (
              <>
                {/* 1. Regie-Status & Freigabe-Steuerung */}
                <div className="p-5 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className={`p-2 rounded-xl border ${
                        isPublished
                          ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                          : 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                      }`}>
                        <Radio className={`h-4 w-4 ${isPublished ? 'animate-pulse' : ''}`} />
                      </div>
                      <div>
                        <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                          Stream-Freigabe
                        </h2>
                        <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                          {isPublished ? 'Zuschauer sehen den Livestream live' : 'Warteraum für Zuschauer aktiv'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <button
                      type="button"
                      onClick={handleTogglePublish}
                      disabled={isTogglingPublish}
                      className={`flex-1 px-4 py-2.5 rounded-xl font-semibold text-xs transition-all flex items-center justify-center gap-2 shadow-sm ${
                        isPublished
                          ? 'bg-amber-500 hover:bg-amber-600 text-black'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-500/20'
                      }`}
                    >
                      {isTogglingPublish ? (
                        <RefreshCw className="h-4 w-4 animate-spin" />
                      ) : isPublished ? (
                        <>
                          <Pause className="h-4 w-4" />
                          <span>Freigabe pausieren</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4" />
                          <span>Für alle freigeben</span>
                        </>
                      )}
                    </button>

                    {streamMode === 'youtube' && youtubeVideoId && (
                      <button
                        type="button"
                        onClick={handleCancelYoutubeStream}
                        disabled={isCancellingYoutube}
                        className="px-3.5 py-2.5 rounded-xl font-semibold text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm bg-red-600 hover:bg-red-700 text-white shadow-red-500/20 shrink-0"
                        title="YouTube-Stream sofort beenden und entfernen"
                      >
                        {isCancellingYoutube ? (
                          <RefreshCw className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <StopCircle className="h-4 w-4" />
                            <span>Beenden</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* 2. Übertragungs-Modus (Kamera vs. YouTube) */}
                <div className="p-5 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm space-y-3.5">
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Sliders className="h-4 w-4 text-emerald-500" />
                    <span>Übertragungs-Modus</span>
                  </h2>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={isSwitchingMode}
                      onClick={() => handleSwitchMode('camera')}
                      className={`p-3 rounded-xl border text-left transition-all ${
                        streamMode === 'camera'
                          ? 'bg-blue-50 dark:bg-blue-950/25 border-blue-500/40 text-blue-700 dark:text-blue-300 shadow-xs ring-1 ring-blue-500/30'
                          : 'bg-gray-50 dark:bg-zinc-950 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400 hover:border-gray-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-xs">
                        <Video className="h-4 w-4 text-blue-500 shrink-0" />
                        <span className="truncate">Eigene Kamera</span>
                      </div>
                      <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-1 leading-tight">
                        RTMP / SRT / OBS
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={isSwitchingMode}
                      onClick={() => handleSwitchMode('youtube')}
                      className={`p-3 rounded-xl border text-left transition-all ${
                        streamMode === 'youtube'
                          ? 'bg-red-50 dark:bg-red-950/25 border-red-500/40 text-red-700 dark:text-red-300 shadow-xs ring-1 ring-red-500/30'
                          : 'bg-gray-50 dark:bg-zinc-950 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400 hover:border-gray-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-bold text-xs">
                        <Youtube className="h-4 w-4 text-red-500 shrink-0" />
                        <span className="truncate">YouTube Live</span>
                      </div>
                      <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-1 leading-tight">
                        YouTube-Link einbetten
                      </p>
                    </button>
                  </div>
                </div>

                {/* 3. Dynamische Quellen-Konfiguration (YouTube ODER Kamera Ingest) */}
                <div className="p-5 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm space-y-4">
                  {streamMode === 'youtube' ? (
                    /* YouTube Konfigurations-Box */
                    <div className="space-y-4">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-red-500/10 text-red-500 border border-red-500/20 shrink-0">
                          <Youtube className="h-4 w-4" />
                        </div>
                        <div>
                          <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                            YouTube Live einbinden
                          </h2>
                          <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                            Link einfügen – der Player aktualisiert sich sofort.
                          </p>
                        </div>
                      </div>

                      {youtubeUrl && (
                        <div className="flex items-center justify-between gap-2.5 p-3 rounded-xl border border-red-500/30 bg-red-50/50 dark:bg-red-950/20">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                            <div className="min-w-0">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400 block">
                                Aktiver Link
                              </span>
                              <span className="text-xs font-mono text-gray-900 dark:text-white truncate block">
                                {youtubeUrl}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleCancelYoutubeStream}
                            disabled={isCancellingYoutube}
                            className="p-2 rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 shrink-0"
                            title="Stream entfernen"
                          >
                            {isCancellingYoutube ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      )}

                      <form onSubmit={handleSaveYoutubeUrl} className="space-y-2.5">
                        <input
                          type="text"
                          value={youtubeInputVal}
                          onChange={(e) => setYoutubeInputVal(e.target.value)}
                          placeholder="https://www.youtube.com/watch?v=... oder youtu.be/..."
                          className="w-full rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 px-3.5 py-2.5 text-xs text-gray-900 dark:text-white focus:border-red-500 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={isSavingYoutube || !youtubeInputVal.trim()}
                          className="w-full px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 shadow-sm"
                        >
                          {isSavingYoutube ? (
                            <RefreshCw className="h-4 w-4 animate-spin" />
                          ) : (
                            <>
                              <Check className="h-4 w-4" />
                              <span>YouTube-Stream übernehmen</span>
                            </>
                          )}
                        </button>

                        {youtubeSaveSuccess === true && (
                          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                            <Check className="h-3.5 w-3.5" /> Erfolgreich gespeichert und aktiviert!
                          </p>
                        )}
                        {youtubeSaveSuccess === false && (
                          <p className="text-xs font-medium text-red-500">
                            Fehler beim Speichern der YouTube-URL.
                          </p>
                        )}
                      </form>
                    </div>
                  ) : (
                    /* Eigene Kamera Ingest-Box (Single Stream) */
                    <div className="space-y-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20 shrink-0">
                          <Radio className="h-4 w-4" />
                        </div>
                        <div>
                          <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                            Kamera Ingest-Zugangsdaten
                          </h2>
                          <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                            RTMP, RTSP (8554) & SRT (8890 UDP für LTE/5G)
                          </p>
                        </div>
                      </div>

                      {/* Protokoll / Client Auswahl */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-xl bg-gray-100 dark:bg-zinc-800 p-1 text-[11px]">
                        {[
                          { id: 'dji', label: 'DJI Mimo', activeClass: 'text-primary' },
                          { id: 'rtsp', label: 'RTSP', activeClass: 'text-emerald-600 dark:text-emerald-400' },
                          { id: 'srt', label: 'SRT (5G)', activeClass: 'text-purple-600 dark:text-purple-400' },
                          { id: 'obs', label: 'OBS', activeClass: 'text-primary' },
                        ].map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setStreamClientTab(tab.id as 'dji' | 'rtsp' | 'srt' | 'obs')}
                            className={`px-2 py-1.5 rounded-lg font-semibold transition-all text-center truncate ${
                              streamClientTab === tab.id
                                ? `bg-white dark:bg-zinc-900 shadow-xs ${tab.activeClass}`
                                : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>

                      {streamClientTab === 'dji' && (
                        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 p-3">
                          <div className="min-w-0 flex-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-500 block mb-0.5">
                              RTMP-URL für Kamera
                            </span>
                            <code className="text-xs font-mono text-blue-600 dark:text-blue-400 truncate block select-all">
                              {fullRtmpUrl}
                            </code>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyIngest(fullRtmpUrl, 'dji')}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 px-2.5 py-1.5 text-xs font-semibold text-gray-700 dark:text-zinc-200 hover:bg-gray-100 dark:hover:bg-zinc-700 transition-colors"
                          >
                            {copiedIngestKey === 'dji' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedIngestKey === 'dji' ? 'OK' : 'Kopieren'}</span>
                          </button>
                        </div>
                      )}

                      {streamClientTab === 'rtsp' && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-50/30 dark:bg-emerald-950/15 p-3">
                            <div className="min-w-0 flex-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block mb-0.5">
                                RTSP-URL (Port 8554)
                              </span>
                              <code className="text-xs font-mono text-emerald-600 dark:text-emerald-400 truncate block select-all">
                                {fullRtspUrl}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyIngest(fullRtspUrl, 'rtsp')}
                              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-white dark:bg-zinc-800 border border-emerald-500/30 px-2.5 py-1.5 text-xs font-semibold text-gray-700 dark:text-zinc-200 hover:bg-gray-100 dark:hover:bg-zinc-700 transition-colors"
                            >
                              {copiedIngestKey === 'rtsp' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                              <span>{copiedIngestKey === 'rtsp' ? 'OK' : 'Kopieren'}</span>
                            </button>
                          </div>
                          <p className="text-[11px] text-gray-500 dark:text-zinc-400 px-0.5">
                            💡 Ideal für IP-Kameras, Larix Broadcaster und Action-Cams.
                          </p>
                        </div>
                      )}

                      {streamClientTab === 'srt' && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2.5 rounded-xl border border-purple-500/30 bg-purple-50/30 dark:bg-purple-950/15 p-3">
                            <div className="min-w-0 flex-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-purple-700 dark:text-purple-400 block mb-0.5">
                                SRT-URL (Port 8890 UDP)
                              </span>
                              <code className="text-xs font-mono text-purple-600 dark:text-purple-400 truncate block select-all">
                                {fullSrtUrl}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyIngest(fullSrtUrl, 'srt')}
                              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-white dark:bg-zinc-800 border border-purple-500/30 px-2.5 py-1.5 text-xs font-semibold text-gray-700 dark:text-zinc-200 hover:bg-gray-100 dark:hover:bg-zinc-700 transition-colors"
                            >
                              {copiedIngestKey === 'srt' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                              <span>{copiedIngestKey === 'srt' ? 'OK' : 'Kopieren'}</span>
                            </button>
                          </div>
                          <p className="text-[11px] text-gray-500 dark:text-zinc-400 px-0.5">
                            🚀 Schützt vor Paketverlust im Mobilfunk am Spielfeld.
                          </p>
                        </div>
                      )}

                      {streamClientTab === 'obs' && (
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 p-3">
                            <div className="min-w-0 flex-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-500 block mb-0.5">OBS Server</span>
                              <code className="text-xs font-mono text-blue-600 dark:text-blue-400 truncate block select-all">
                                {obsServerUrl}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyIngest(obsServerUrl, 'obs-server')}
                              className="p-2 rounded-lg text-gray-500 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-zinc-800 transition-colors"
                            >
                              {copiedIngestKey === 'obs-server' ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 p-3">
                            <div className="min-w-0 flex-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-500 block mb-0.5">Stream-Schlüssel</span>
                              <code className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-bold block select-all">
                                cam1
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyIngest('cam1', 'obs-key')}
                              className="p-2 rounded-lg text-gray-500 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-zinc-800 transition-colors"
                            >
                              {copiedIngestKey === 'obs-key' ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 4. Regie-Werkzeuge & Einstellungen (Modals) */}
                <div className="p-5 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm space-y-3">
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <span>Weitere Regie-Werkzeuge</span>
                  </h2>

                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => setIsTournamentModalOpen(true)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center justify-between transition-colors text-left"
                    >
                      <span className="flex items-center gap-2.5 text-gray-800 dark:text-zinc-200">
                        <Trophy className="h-4 w-4 text-emerald-500 shrink-0" />
                        <span>Turnierplan & Live-Tabelle (MeinTurnierplan)</span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        {tournamentEnabled && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                            Aktiv
                          </span>
                        )}
                        <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsSponsorsModalOpen(true)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center justify-between transition-colors text-left"
                    >
                      <span className="flex items-center gap-2.5 text-gray-800 dark:text-zinc-200">
                        <Handshake className="h-4 w-4 text-amber-500 shrink-0" />
                        <span>Sponsoren-Laufband verwalten</span>
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsShareModalOpen(true)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center justify-between transition-colors text-left"
                    >
                      <span className="flex items-center gap-2.5 text-gray-800 dark:text-zinc-200">
                        <Share2 className="h-4 w-4 text-primary shrink-0" />
                        <span>WhatsApp-Vorschau, Teilen & Schutz</span>
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                    </button>

                    {streamMode === 'camera' && (
                      <button
                        type="button"
                        onClick={() => setIsRecordingsModalOpen(true)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center justify-between transition-colors text-left"
                      >
                        <span className="flex items-center gap-2.5 text-gray-800 dark:text-zinc-200">
                          <Film className="h-4 w-4 text-blue-500 shrink-0" />
                          <span>Gespeicherte Aufnahmen</span>
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-gray-400" />
                      </button>
                    )}
                  </div>
                </div>
              </>
            ) : (
              /* Rechte Spalte für reguläre Zuschauer (Nicht-Admin): Reserviert für MeinTurnierplan.de */
              <>
                {tournamentEnabled ? (
                  <LiveTournamentWidget
                    data={tournamentData}
                    mode={tournamentMode}
                    highlightTeam={tournamentHighlightTeam}
                    loading={tournamentLoading}
                    error={tournamentError}
                    iframeFallbackUrls={tournamentFallbackUrls}
                    onRefresh={() => fetchTournament(true)}
                    isRefreshing={tournamentLoading}
                  />
                ) : (
                  <div className="p-5 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm space-y-4">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                        <Share2 className="h-4 w-4" />
                      </div>
                      <div>
                        <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                          Livestream teilen
                        </h2>
                        <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                          Lade Familie, Freunde und Fans zum Zuschauen ein
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                      <button
                        type="button"
                        onClick={handleShareWhatsApp}
                        className="w-full px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm"
                      >
                        <MessageCircle className="h-4 w-4" />
                        <span>Per WhatsApp teilen</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCopyShareLink}
                        className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold text-gray-700 dark:text-zinc-200 flex items-center justify-center gap-2 transition-colors"
                      >
                        {copiedLink ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                        <span>{copiedLink ? 'Link in Zwischenablage kopiert!' : 'Stream-Link kopieren'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {streamMode === 'camera' && (
                  <div className="p-4 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm space-y-2">
                    <div className="flex items-center gap-2">
                      <Info className="h-4 w-4 text-blue-500 shrink-0" />
                      <h2 className="text-xs font-bold text-gray-900 dark:text-white">
                        Tipps für ruckelfreies Schauen
                      </h2>
                    </div>
                    <p className="text-[11px] text-gray-600 dark:text-zinc-400 leading-relaxed">
                      Übertragungen direkt vom Sportplatz laufen oft über Mobilfunk (LTE/5G). Sollte das Bild kurz stocken, wähle unter dem Video einfach einen größeren <strong>Puffer (20s oder 30s)</strong>.
                    </p>
                  </div>
                )}
              </>
            )}

          </div>

        </div>

      </main>

      {/* Modals */}
      <LiveStreamShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        isAdmin={isAdmin}
        onOpenRecordingsModal={() => setIsRecordingsModalOpen(true)}
        onSettingsUpdated={fetchStreamStatus}
      />

      <LiveRecordingsModal
        isOpen={isRecordingsModalOpen}
        onClose={() => setIsRecordingsModalOpen(false)}
      />

      <LiveSponsorsModal
        isOpen={isSponsorsModalOpen}
        onClose={() => setIsSponsorsModalOpen(false)}
        onSponsorsUpdated={fetchStreamStatus}
      />

      <LiveTournamentModal
        isOpen={isTournamentModalOpen}
        onClose={() => setIsTournamentModalOpen(false)}
        onUpdated={() => {
          fetchStreamStatus();
          fetchTournament(true);
        }}
      />

    </div>
  );
}
