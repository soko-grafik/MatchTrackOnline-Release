"use client";

import React, { useState, useEffect, useRef } from 'react';
import { 
  X, MessageCircle, Mail, Copy, Check, Lock, Unlock, Eye, EyeOff, 
  ShieldCheck, Share2, Video, Youtube, Trash2, Upload, RefreshCw,
  ImageIcon, Sparkles
} from 'lucide-react';
import { api, getMediaUrl } from '@/services/api';

interface LiveStreamShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  isAdmin: boolean;
  onOpenRecordingsModal?: () => void;
  onSettingsUpdated?: () => void;
}

export default function LiveStreamShareModal({
  isOpen,
  onClose,
  isAdmin,
  onOpenRecordingsModal,
  onSettingsUpdated,
}: LiveStreamShareModalProps) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPass, setCopiedPass] = useState(false);
  const [copiedRtmp, setCopiedRtmp] = useState<string | null>(null);

  // Settings
  const [isProtected, setIsProtected] = useState(false);
  const [password, setPassword] = useState('');
  const [streamTitle, setStreamTitle] = useState('MatchTrack Livestream');
  const [streamMode, setStreamMode] = useState<'camera' | 'youtube'>('camera');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [isPublished, setIsPublished] = useState(false);
  const [stitchDelay, setStitchDelay] = useState<number>(20);
  const [savePermanently, setSavePermanently] = useState(true);

  // WhatsApp & Social Link Preview (OpenGraph)
  const [previewTitle, setPreviewTitle] = useState('');
  const [previewDescription, setPreviewDescription] = useState('');
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [isUploadingPreviewImg, setIsUploadingPreviewImg] = useState(false);
  const [previewUploadError, setPreviewUploadError] = useState<string | null>(null);
  const previewFileInputRef = useRef<HTMLInputElement>(null);

  const [showPassword, setShowPassword] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean | null>(null);

  const [shareUrl, setShareUrl] = useState('');
  const [host, setHost] = useState('');
  const [streamClientTab, setStreamClientTab] = useState<'dji' | 'obs' | 'rtsp' | 'srt'>('dji');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setShareUrl(`${window.location.origin}/live`);
      setHost(window.location.hostname);
    }
  }, []);

  useEffect(() => {
    if (isOpen && isAdmin) {
      loadAdminSettings();
    }
  }, [isOpen, isAdmin]);

  const loadAdminSettings = async () => {
    try {
      const res = await api.get('/admin/livestream');
      if (res.data) {
        setIsProtected(!!res.data.is_protected);
        setPassword(res.data.password || '');
        if (res.data.title) setStreamTitle(res.data.title);
        const rawMode = res.data.mode;
        setStreamMode(rawMode === 'youtube' ? 'youtube' : 'camera');
        if (res.data.youtube_url) setYoutubeUrl(res.data.youtube_url);
        setIsPublished(!!res.data.is_published);
        if (res.data.stitch_delay !== undefined) setStitchDelay(Number(res.data.stitch_delay) || 20);
        if (res.data.save_recording !== undefined) setSavePermanently(!!res.data.save_recording);
        if (res.data.preview_title !== undefined) setPreviewTitle(res.data.preview_title || '');
        if (res.data.preview_description !== undefined) setPreviewDescription(res.data.preview_description || '');
        if (res.data.preview_image !== undefined) setPreviewImage(res.data.preview_image || null);
      }
    } catch (err) {
      console.error('Fehler beim Laden der Livestream-Einstellungen:', err);
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyPassword = () => {
    if (!password) return;
    navigator.clipboard.writeText(password);
    setCopiedPass(true);
    setTimeout(() => setCopiedPass(false), 2000);
  };

  const copyRtmpText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedRtmp(id);
    setTimeout(() => setCopiedRtmp(null), 2000);
  };

  const handleUploadPreviewImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingPreviewImg(true);
    setPreviewUploadError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await api.post('/admin/livestream/preview-image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      if (res.data && res.data.preview_image) {
        setPreviewImage(res.data.preview_image);
        if (onSettingsUpdated) onSettingsUpdated();
      }
    } catch (err: any) {
      console.error('Fehler beim Hochladen des Vorschaubilds:', err);
      setPreviewUploadError(err.response?.data?.detail || 'Fehler beim Upload des Bildes.');
    } finally {
      setIsUploadingPreviewImg(false);
      if (previewFileInputRef.current) previewFileInputRef.current.value = '';
    }
  };

  const handleDeletePreviewImage = async () => {
    try {
      await api.delete('/admin/livestream/preview-image');
      setPreviewImage(null);
      if (onSettingsUpdated) onSettingsUpdated();
    } catch (err) {
      console.error('Fehler beim Zurücksetzen des Vorschaubilds:', err);
    }
  };

  const handleSaveSettings = async () => {
    setIsSaving(true);
    setSaveSuccess(null);
    try {
      await api.put('/admin/livestream', {
        is_protected: isProtected,
        password: isProtected ? password : '',
        title: streamTitle,
        mode: streamMode,
        youtube_url: youtubeUrl.trim(),
        is_published: isPublished,
        cam1_name: 'Kamera (Live)',
        stitch_delay: stitchDelay,
        save_recording: savePermanently,
        preview_title: previewTitle.trim() || null,
        preview_description: previewDescription.trim() || null,
        preview_image: previewImage
      });
      setSaveSuccess(true);
      if (onSettingsUpdated) onSettingsUpdated();
      setTimeout(() => setSaveSuccess(null), 3000);
    } catch (err) {
      console.error('Fehler beim Speichern:', err);
      setSaveSuccess(false);
      setTimeout(() => setSaveSuccess(null), 3000);
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const domain = host || 'matchtrack.de';
  const displayTitle = previewTitle.trim() || streamTitle || 'MatchTrack Livestream';
  const displayDesc = previewDescription.trim() || 'Live-Übertragung direkt vom Spielfeldrand auf MatchTrack Online ansehen!';

  const encodedUrl = encodeURIComponent(shareUrl);
  const encodedText = encodeURIComponent(
    `⚽ ${displayTitle}${displayDesc ? `\n${displayDesc}` : ''}${
      isProtected && password ? `\n🔑 Passwort: ${password}` : ''
    }\n`
  );

  const rtmpUrl = `rtmp://${domain}:1935/live/cam1`;
  const obsServerUrl = `rtmp://${domain}:1935/live`;
  const rtspUrl = `rtsp://${domain}:8554/live/cam1`;
  const srtUrl = `srt://${domain}:8890?streamid=publish:live/cam1&pkt_size=1316`;

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-2xl text-gray-900 dark:text-white">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-200 dark:border-zinc-800 p-4 shrink-0 bg-gray-50/50 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20">
              <Share2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Livestream Einstellungen & Teilen
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                Verwalte Zugangsdaten, Übertragungs-Modus, Schutz und Freigabe.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-full p-1.5 text-gray-500 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800 hover:text-gray-900 dark:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-6 overflow-y-auto flex-1">

          {/* Quick Sharing Channels */}
          <div className="grid grid-cols-2 gap-3">
            <a
              href={`https://wa.me/?text=${encodedText}%20${encodedUrl}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2.5 p-3 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:border-emerald-500/30 transition-all text-xs font-bold"
            >
              <MessageCircle className="w-4 h-4 text-emerald-500" />
              <span>WhatsApp</span>
            </a>

            <a
              href={`mailto:?subject=${encodeURIComponent(`MatchTrack Livestream: ${streamTitle}`)}&body=${encodedText}%0A%0A${encodedUrl}`}
              className="flex items-center justify-center gap-2.5 p-3 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 hover:bg-blue-50 dark:hover:bg-blue-500/10 hover:border-blue-500/30 transition-all text-xs font-bold"
            >
              <Mail className="w-4 h-4 text-blue-500" />
              <span>E-Mail</span>
            </a>
          </div>

          {/* Direct Share Link */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
              Öffentlicher Zuschauer-Link
            </label>
            <div className="flex gap-2 rounded-xl border border-gray-300 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 p-1.5">
              <input
                type="text"
                readOnly
                value={shareUrl}
                className="flex-1 truncate bg-transparent px-3 text-xs font-mono text-gray-800 dark:text-zinc-300 focus:outline-none"
              />
              <button
                onClick={handleCopyLink}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                  copiedLink
                    ? 'bg-emerald-600 text-white'
                    : 'bg-white dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 border border-gray-200 dark:border-transparent hover:bg-gray-100 dark:hover:bg-zinc-700'
                }`}
              >
                {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedLink ? 'Kopiert' : 'Kopieren'}</span>
              </button>
            </div>
          </div>

          {/* WhatsApp & Social Media Link-Vorschau (OpenGraph / Twitter Card) */}
          <div className="space-y-3 p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50/60 dark:bg-zinc-900/60">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                  <MessageCircle className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider">
                    WhatsApp & Social Link-Vorschau
                  </h4>
                  <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                    So wird der Stream beim Teilen in WhatsApp, Telegram oder Facebook dargestellt.
                  </p>
                </div>
              </div>
            </div>

            {/* Live WhatsApp Vorschau-Karte */}
            <div className="rounded-xl border border-emerald-500/20 bg-[#0b141a] p-3 text-white shadow-md">
              <div className="flex items-start gap-3">
                {/* Vorschaubild */}
                <div className="w-16 h-16 sm:w-20 sm:h-20 aspect-square rounded-lg bg-zinc-900 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                  {previewImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={getMediaUrl(previewImage)}
                      alt="Link-Vorschau"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src="/icon.png"
                      alt="Standard Logo"
                      className="w-10 h-10 object-contain opacity-90"
                    />
                  )}
                </div>

                {/* Text-Details */}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <h5 className="text-xs sm:text-sm font-bold text-[#e9edef] truncate">
                    {displayTitle}
                  </h5>
                  <p className="text-[11px] text-[#8696a0] line-clamp-2 leading-relaxed">
                    {displayDesc}
                  </p>
                  <span className="text-[10px] text-[#00a884] font-medium block pt-0.5">
                    {domain}/live/
                  </span>
                </div>
              </div>
            </div>

            {/* Admin Editier-Felder für Vorschau */}
            {isAdmin && (
              <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-zinc-800">
                <div>
                  <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                    Vorschau-Titel (für WhatsApp / Social)
                  </label>
                  <input
                    type="text"
                    value={previewTitle}
                    onChange={(e) => setPreviewTitle(e.target.value)}
                    placeholder={`z. B. ${streamTitle || 'Winter-Cup IV – Jetzt live verfolgen!'}`}
                    className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-gray-900 dark:text-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                    Vorschau-Beschreibung (für WhatsApp / Social)
                  </label>
                  <textarea
                    rows={2}
                    value={previewDescription}
                    onChange={(e) => setPreviewDescription(e.target.value)}
                    placeholder="z. B. Live-Übertragung der E-Junioren direkt vom Spielfeldrand auf MatchTrack Online."
                    className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-gray-900 dark:text-white focus:outline-none resize-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                    Eigenes Vorschaubild (Flyer / Spielgrafik / Foto)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={previewFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleUploadPreviewImage}
                      className="hidden"
                      id="preview-img-upload-input"
                    />
                    <label
                      htmlFor="preview-img-upload-input"
                      className="cursor-pointer px-3 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 hover:border-primary dark:hover:border-primary bg-white dark:bg-zinc-950 text-xs font-semibold flex items-center gap-1.5 text-gray-700 dark:text-zinc-300 hover:text-primary transition-colors shadow-2xs"
                    >
                      {isUploadingPreviewImg ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      <span>{previewImage ? 'Anderes Bild hochladen' : 'Vorschaubild hochladen'}</span>
                    </label>

                    {previewImage && (
                      <button
                        type="button"
                        onClick={handleDeletePreviewImage}
                        className="px-2.5 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-semibold transition-colors"
                      >
                        Bild entfernen
                      </button>
                    )}
                  </div>
                  {previewUploadError && (
                    <p className="text-[11px] text-red-500 mt-1 font-medium">{previewUploadError}</p>
                  )}
                  <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-1">
                    💡 Ideal: 16:9 Querformat (z. B. 1200×630 oder 1280×720 Pixel). Wird automatisch optimiert.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Admin Management Section */}
          {isAdmin && (
            <div className="border-t border-gray-200 dark:border-zinc-800 pt-5 space-y-5">
              
              {/* 1. Go-Live & Modus Switch */}
              <div className="space-y-4 p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50/60 dark:bg-zinc-900/60">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider">
                      Zuschauer-Freigabe (Broadcast Go-Live)
                    </h4>
                    <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                      {isPublished ? 'Stream ist öffentlich freigegeben' : 'Zuschauer sehen Warteraum bis zur Freigabe'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPublished(!isPublished)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                      isPublished ? 'bg-emerald-600' : 'bg-gray-300 dark:bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                        isPublished ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Modus Auswahl */}
                <div className="space-y-1.5 pt-2 border-t border-gray-200 dark:border-zinc-800">
                  <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300">
                    Übertragungs-Modus
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setStreamMode('camera')}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        streamMode === 'camera'
                          ? 'bg-blue-50 dark:bg-blue-950/20 border-blue-500/40 text-blue-700 dark:text-blue-300 shadow-xs'
                          : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold text-xs">
                        <Video className="h-3.5 w-3.5 text-blue-500" /> Eigene Kamera
                      </div>
                      <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-0.5">
                        Direkt-Stream via RTMP, RTSP, SRT oder OBS Studio.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setStreamMode('youtube')}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        streamMode === 'youtube'
                          ? 'bg-red-50 dark:bg-red-950/20 border-red-500/40 text-red-700 dark:text-red-300 shadow-xs'
                          : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-bold text-xs">
                        <Youtube className="h-3.5 w-3.5 text-red-500" /> YouTube Live
                      </div>
                      <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-0.5">
                        YouTube Live-Link einbetten (responsiv & werbefrei).
                      </p>
                    </button>
                  </div>
                </div>

                {/* Wenn YouTube gewählt: YouTube URL Eingabefeld */}
                {streamMode === 'youtube' && (
                  <div className="space-y-1.5 pt-2 border-t border-gray-200 dark:border-zinc-800 animate-in fade-in duration-150">
                    <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 flex items-center gap-1.5">
                      <Youtube className="h-3.5 w-3.5 text-red-500" />
                      <span>YouTube Live Stream Link / URL</span>
                    </label>
                    <input
                      type="text"
                      value={youtubeUrl}
                      onChange={(e) => setYoutubeUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=... oder https://youtu.be/..."
                      className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-gray-900 dark:text-white focus:border-red-500 focus:outline-none"
                    />
                    {youtubeUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setYoutubeUrl('');
                          setIsPublished(false);
                        }}
                        className="text-[11px] text-red-500 hover:text-red-600 font-semibold flex items-center gap-1 pt-0.5"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Link entfernen & Stream beenden</span>
                      </button>
                    )}
                    <p className="text-[10px] text-gray-500 dark:text-zinc-500">
                      💡 Unterstützt reguläre YouTube-Links, Kurzlinks (youtu.be), YouTube Live URLs oder direkte Video-IDs.
                    </p>
                  </div>
                )}

                {/* Stream Titel */}
                <div className="space-y-1.5 pt-2">
                  <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300">
                    Stream Titel / Spielbezeichnung
                  </label>
                  <input
                    type="text"
                    value={streamTitle}
                    onChange={(e) => setStreamTitle(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-gray-900 dark:text-white focus:outline-none"
                  />
                </div>

                {/* Standard Stream-Puffer (Buffer) - Nur bei Eigene Kamera */}
                {streamMode === 'camera' && (
                  <div className="space-y-1.5 pt-2 border-t border-gray-200 dark:border-zinc-800">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300">
                        Standard Stream-Puffer (Anti-Ruckel-Schutz)
                      </label>
                      <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {stitchDelay} Sek. Vorlauf
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { sec: 10, label: 'Standard (10s)', desc: 'Ausgewogen' },
                        { sec: 20, label: 'Stabil (20s)', desc: 'Empfohlen (LTE)' },
                        { sec: 30, label: 'Maximal (30s)', desc: 'Max. Puffer' }
                      ].map((preset) => (
                        <button
                          key={preset.sec}
                          type="button"
                          onClick={() => setStitchDelay(preset.sec)}
                          className={`p-2 rounded-xl border text-left transition-all ${
                            stitchDelay === preset.sec
                              ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                              : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400'
                          }`}
                        >
                          <div className="font-bold text-xs">{preset.label}</div>
                          <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-0.5">{preset.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Aufnahme Speicher-Verhalten - Nur bei Eigene Kamera */}
                {streamMode === 'camera' && (
                  <div className="space-y-1.5 pt-2 border-t border-gray-200 dark:border-zinc-800">
                    <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300">
                      Aufnahme-Verhalten nach Stream-Ende
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setSavePermanently(true)}
                        className={`p-2.5 rounded-xl border text-left transition-all ${
                          savePermanently
                            ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                            : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400'
                        }`}
                      >
                        <div className="font-bold text-xs">💾 Dauerhaft speichern</div>
                        <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-0.5">
                          Stream bleibt auf dem Server für spätere Match-Analysen.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSavePermanently(false)}
                        className={`p-2.5 rounded-xl border text-left transition-all ${
                          !savePermanently
                            ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-500/40 text-amber-700 dark:text-amber-300'
                            : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400'
                        }`}
                      >
                        <div className="font-bold text-xs">🗑 Automatisch löschen</div>
                        <p className="text-[10px] text-gray-500 dark:text-zinc-500 mt-0.5">
                          Datei wird nach Abschluss gelöscht (schont VPS-Speicher).
                        </p>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Ingest Zugangsdaten für die Kamera (Single Stream) */}
              {streamMode === 'camera' && (
                <div className="space-y-3 p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50/60 dark:bg-zinc-900/60">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider">
                      Kamera Zugangsdaten (Ingest)
                    </h4>
                    <div className="flex flex-wrap rounded-lg bg-gray-200 dark:bg-zinc-800 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setStreamClientTab('dji')}
                        className={`px-2 py-1 rounded-md font-semibold transition-all ${
                          streamClientTab === 'dji' ? 'bg-white dark:bg-zinc-900 text-primary shadow-xs' : 'text-gray-600 dark:text-zinc-400'
                        }`}
                      >
                        DJI (RTMP)
                      </button>
                      <button
                        type="button"
                        onClick={() => setStreamClientTab('rtsp')}
                        className={`px-2 py-1 rounded-md font-semibold transition-all ${
                          streamClientTab === 'rtsp' ? 'bg-white dark:bg-zinc-900 text-emerald-600 dark:text-emerald-400 shadow-xs' : 'text-gray-600 dark:text-zinc-400'
                        }`}
                      >
                        RTSP
                      </button>
                      <button
                        type="button"
                        onClick={() => setStreamClientTab('srt')}
                        className={`px-2 py-1 rounded-md font-semibold transition-all ${
                          streamClientTab === 'srt' ? 'bg-white dark:bg-zinc-900 text-purple-600 dark:text-purple-400 shadow-xs' : 'text-gray-600 dark:text-zinc-400'
                        }`}
                      >
                        SRT
                      </button>
                      <button
                        type="button"
                        onClick={() => setStreamClientTab('obs')}
                        className={`px-2 py-1 rounded-md font-semibold transition-all ${
                          streamClientTab === 'obs' ? 'bg-white dark:bg-zinc-900 text-primary shadow-xs' : 'text-gray-600 dark:text-zinc-400'
                        }`}
                      >
                        OBS
                      </button>
                    </div>
                  </div>

                  {/* Zugangsdaten Box */}
                  {streamClientTab === 'dji' && (
                    <div className="p-3 rounded-lg border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-bold text-gray-500 dark:text-zinc-400 block mb-0.5">
                          RTMP-URL für Kamera
                        </span>
                        <code className="text-xs font-mono text-blue-600 dark:text-blue-400 truncate block select-all">
                          {rtmpUrl}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyRtmpText(rtmpUrl, 'dji')}
                        className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-800 text-xs font-medium hover:bg-gray-100 dark:hover:bg-zinc-800 flex items-center gap-1"
                      >
                        {copiedRtmp === 'dji' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedRtmp === 'dji' ? 'Kopiert' : 'Kopieren'}</span>
                      </button>
                    </div>
                  )}

                  {streamClientTab === 'rtsp' && (
                    <div className="p-3 rounded-lg border border-emerald-500/30 bg-white dark:bg-zinc-950 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 block mb-0.5">
                          RTSP-URL (Port 8554 TCP/UDP)
                        </span>
                        <code className="text-xs font-mono text-emerald-600 dark:text-emerald-400 truncate block select-all">
                          {rtspUrl}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyRtmpText(rtspUrl, 'rtsp')}
                        className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-800 text-xs font-medium hover:bg-gray-100 dark:hover:bg-zinc-800 flex items-center gap-1"
                      >
                        {copiedRtmp === 'rtsp' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedRtmp === 'rtsp' ? 'Kopiert' : 'Kopieren'}</span>
                      </button>
                    </div>
                  )}

                  {streamClientTab === 'srt' && (
                    <div className="p-3 rounded-lg border border-purple-500/30 bg-white dark:bg-zinc-950 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 block mb-0.5">
                          SRT-URL (Port 8890 UDP für LTE/5G)
                        </span>
                        <code className="text-xs font-mono text-purple-600 dark:text-purple-400 truncate block select-all">
                          {srtUrl}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyRtmpText(srtUrl, 'srt')}
                        className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-800 text-xs font-medium hover:bg-gray-100 dark:hover:bg-zinc-800 flex items-center gap-1"
                      >
                        {copiedRtmp === 'srt' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedRtmp === 'srt' ? 'Kopiert' : 'Kopieren'}</span>
                      </button>
                    </div>
                  )}

                  {streamClientTab === 'obs' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="p-2.5 rounded-lg border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex items-center justify-between gap-1">
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-bold text-gray-500 dark:text-zinc-400 block">OBS Server</span>
                          <code className="text-xs font-mono text-blue-600 dark:text-blue-400 truncate block select-all">
                            {obsServerUrl}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyRtmpText(obsServerUrl, 'obs-server')}
                          className="p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-white"
                        >
                          {copiedRtmp === 'obs-server' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>

                      <div className="p-2.5 rounded-lg border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex items-center justify-between gap-1">
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-bold text-gray-500 dark:text-zinc-400 block">Stream-Schlüssel</span>
                          <code className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-bold block select-all">
                            cam1
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyRtmpText('cam1', 'obs-key')}
                          className="p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-white"
                        >
                          {copiedRtmp === 'obs-key' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 3. Passwortschutz */}
              <div className="flex items-center justify-between p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50/60 dark:bg-zinc-900/60">
                <div className="flex items-center gap-2.5">
                  <div className={`p-2 rounded-xl ${isProtected ? 'bg-amber-500/10 text-amber-500' : 'bg-gray-100 dark:bg-zinc-800 text-gray-400 dark:text-zinc-500'}`}>
                    {isProtected ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                  </div>
                  <div>
                    <h3 className="text-xs font-bold">Passwortschutz für externe Zuschauer</h3>
                    <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                      Gäste müssen vor dem Abspielen ein Passwort eingeben.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsProtected(!isProtected)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                    isProtected ? 'bg-primary' : 'bg-gray-200 dark:bg-zinc-800'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                      isProtected ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {isProtected && (
                <div className="space-y-3 p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 dark:bg-amber-500/10 animate-in fade-in duration-150">
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300">
                      Zugangspasswort
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Passwort eingeben..."
                        className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 pr-20 text-xs font-mono text-gray-900 dark:text-white focus:outline-none"
                      />
                      <div className="absolute inset-y-0 right-1 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200"
                        >
                          {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyPassword}
                          className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200"
                        >
                          {copiedPass ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Speichern Button */}
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={handleSaveSettings}
                  disabled={isSaving}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover text-white text-xs font-bold transition-all disabled:opacity-50 shadow-md shadow-primary/20"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{isSaving ? 'Speichere...' : 'Einstellungen speichern'}</span>
                </button>

                {saveSuccess === true && (
                  <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 animate-in fade-in flex items-center gap-1">
                    <Check className="h-3.5 w-3.5" /> Gespeichert!
                  </span>
                )}
                {saveSuccess === false && (
                  <span className="text-xs font-bold text-red-500 animate-in fade-in">
                    Fehler beim Speichern
                  </span>
                )}
              </div>

            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-end px-5 py-3 border-t border-gray-200 dark:border-zinc-800 bg-gray-50/50 dark:bg-zinc-900/50">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
          >
            Schließen
          </button>
        </div>

      </div>
    </div>
  );
}
