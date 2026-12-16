"use client";

import React, { useState, useEffect, useRef } from 'react';
import { 
  X, Upload, Plus, Trash2, ArrowUp, ArrowDown, ExternalLink, 
  Check, RefreshCw, Handshake, Gauge, Type, ShieldCheck, Eye, EyeOff 
} from 'lucide-react';
import { api, getMediaUrl } from '@/services/api';

export interface SponsorItem {
  id: string;
  name: string;
  logo_url: string;
  website_url?: string | null;
  is_active: boolean;
  sort_order: number;
}

interface LiveSponsorsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSponsorsUpdated?: () => void;
}

export default function LiveSponsorsModal({
  isOpen,
  onClose,
  onSponsorsUpdated
}: LiveSponsorsModalProps) {
  // Global Settings
  const [enabled, setEnabled] = useState(true);
  const [title, setTitle] = useState('Dieses Turnier wird präsentiert von:');
  const [speed, setSpeed] = useState(25);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState<boolean | null>(null);

  // Sponsor List
  const [sponsors, setSponsors] = useState<SponsorItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // New Sponsor Form
  const [newName, setNewName] = useState('');
  const [newWebsite, setNewWebsite] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      loadData();
    }
  }, [isOpen]);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const res = await api.get('/admin/livestream/sponsors');
      if (res.data) {
        setEnabled(!!res.data.enabled);
        if (res.data.title !== undefined) setTitle(res.data.title);
        if (res.data.speed !== undefined) setSpeed(Number(res.data.speed) || 25);
        setSponsors(res.data.sponsors || []);
      }
    } catch (err) {
      console.error('Fehler beim Laden der Sponsoren:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveSettings = async () => {
    setIsSavingSettings(true);
    setSettingsSuccess(null);
    try {
      await api.put('/admin/livestream/sponsors/settings', {
        enabled,
        title: title.trim(),
        speed: Number(speed) || 25
      });
      setSettingsSuccess(true);
      if (onSponsorsUpdated) onSponsorsUpdated();
      setTimeout(() => setSettingsSuccess(null), 3000);
    } catch (err) {
      console.error('Fehler beim Speichern der Sponsoren-Einstellungen:', err);
      setSettingsSuccess(false);
      setTimeout(() => setSettingsSuccess(null), 3000);
    } finally {
      setIsSavingSettings(false);
    }
  };

  const resizeImageFile = async (file: File, maxHeight = 120): Promise<File> => {
    // Vektorgrafiken (SVG) unverändert belassen
    if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
      return file;
    }

    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          // Falls Höhe bereits <= 120px, unverändert übernehmen
          if (img.naturalHeight <= maxHeight) {
            resolve(file);
            return;
          }

          const scale = maxHeight / img.naturalHeight;
          const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
          const targetHeight = maxHeight;

          const canvas = document.createElement('canvas');
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(file);
            return;
          }

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

          // Transparenz für PNG / WebP beibehalten
          const isPng = file.type === 'image/png' || file.name.toLowerCase().endsWith('.png');
          const isWebp = file.type === 'image/webp' || file.name.toLowerCase().endsWith('.webp');
          const mimeType = isPng ? 'image/png' : isWebp ? 'image/webp' : 'image/jpeg';

          canvas.toBlob(
            (blob) => {
              if (blob) {
                const resizedFile = new File([blob], file.name, {
                  type: mimeType,
                  lastModified: Date.now()
                });
                resolve(resizedFile);
              } else {
                resolve(file);
              }
            },
            mimeType,
            0.92
          );
        };
        img.onerror = () => resolve(file);
        img.src = e.target?.result as string;
      };
      reader.onerror = () => resolve(file);
      reader.readAsDataURL(file);
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const processedFile = await resizeImageFile(file, 120);
      setSelectedFile(processedFile);
      setPreviewUrl(URL.createObjectURL(processedFile));
      setUploadError(null);
    }
  };

  const handleDropFile = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type.startsWith('image/') || file.name.endsWith('.svg'))) {
      const processedFile = await resizeImageFile(file, 120);
      setSelectedFile(processedFile);
      setPreviewUrl(URL.createObjectURL(processedFile));
      setUploadError(null);
    }
  };

  const handleCreateSponsor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setUploadError('Bitte wähle eine Logo-Datei aus.');
      return;
    }
    if (!newName.trim()) {
      setUploadError('Bitte gib den Namen des Sponsors ein.');
      return;
    }

    setIsUploading(true);
    setUploadError(null);

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('name', newName.trim());
      if (newWebsite.trim()) {
        formData.append('website_url', newWebsite.trim());
      }

      const res = await api.post('/admin/livestream/sponsors', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (res.data && res.data.sponsor) {
        setSponsors(prev => [...prev, res.data.sponsor]);
        setNewName('');
        setNewWebsite('');
        setSelectedFile(null);
        setPreviewUrl(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
        if (onSponsorsUpdated) onSponsorsUpdated();
      }
    } catch (err: any) {
      console.error('Fehler beim Hochladen des Sponsors:', err);
      setUploadError(err.response?.data?.detail || 'Fehler beim Hochladen.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleToggleActive = async (sponsor: SponsorItem) => {
    try {
      const nextActive = !sponsor.is_active;
      await api.put(`/admin/livestream/sponsors/${sponsor.id}`, {
        is_active: nextActive
      });
      setSponsors(prev => prev.map(s => s.id === sponsor.id ? { ...s, is_active: nextActive } : s));
      if (onSponsorsUpdated) onSponsorsUpdated();
    } catch (err) {
      console.error('Fehler beim Umschalten des Status:', err);
    }
  };

  const handleMoveOrder = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= sponsors.length) return;

    const list = [...sponsors];
    const item = list[index];
    const swapItem = list[targetIndex];

    const tempOrder = item.sort_order;
    item.sort_order = swapItem.sort_order;
    swapItem.sort_order = tempOrder;

    list[index] = swapItem;
    list[targetIndex] = item;
    setSponsors(list);

    try {
      await api.put(`/admin/livestream/sponsors/${item.id}`, { sort_order: item.sort_order });
      await api.put(`/admin/livestream/sponsors/${swapItem.id}`, { sort_order: swapItem.sort_order });
      if (onSponsorsUpdated) onSponsorsUpdated();
    } catch (err) {
      console.error('Fehler beim Sortieren:', err);
      loadData();
    }
  };

  const handleDeleteSponsor = async (sponsorId: string) => {
    if (!confirm('Möchtest du diesen Sponsor wirklich löschen?')) return;
    try {
      await api.delete(`/admin/livestream/sponsors/${sponsorId}`);
      setSponsors(prev => prev.filter(s => s.id !== sponsorId));
      if (onSponsorsUpdated) onSponsorsUpdated();
    } catch (err) {
      console.error('Fehler beim Löschen des Sponsors:', err);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-2xl text-gray-900 dark:text-white">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-200 dark:border-zinc-800 p-4 shrink-0 bg-gray-50/50 dark:bg-zinc-900/50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20">
              <Handshake className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Sponsoren & Partner Laufband
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                Logos hochladen, Überschrift anpassen & Durchlauf-Geschwindigkeit steuern.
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

        {/* Scrollable Content */}
        <div className="p-5 space-y-6 overflow-y-auto flex-1">

          {/* 1. Global Settings Card */}
          <div className="p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50/60 dark:bg-zinc-900/60 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider">
                  Sponsoren-Laufband im Livestream
                </h4>
                <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                  {enabled ? 'Laufband wird unter dem Player eingeblendet' : 'Laufband ist aktuell deaktiviert'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEnabled(!enabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                  enabled ? 'bg-emerald-600' : 'bg-gray-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    enabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Überschrift Editieren */}
            <div className="space-y-1.5 pt-2 border-t border-gray-200 dark:border-zinc-800">
              <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 flex items-center gap-1.5">
                <Type className="h-3.5 w-3.5 text-primary" />
                <span>Überschrift über dem Laufband</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="z. B. Dieses Turnier wird präsentiert von:"
                className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-gray-900 dark:text-white focus:border-primary focus:outline-none font-medium"
              />
            </div>

            {/* Durchlauf-Geschwindigkeit */}
            <div className="space-y-2 pt-2 border-t border-gray-200 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <Gauge className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Durchlauf-Geschwindigkeit</span>
                </label>
                <span className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {speed} Sekunden pro Durchlauf
                </span>
              </div>

              {/* Slider */}
              <input
                type="range"
                min="10"
                max="60"
                step="5"
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="w-full h-2 bg-gray-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-500"
              />

              {/* Presets */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                {[
                  { s: 15, label: 'Schnell (15s)', desc: 'Zügig' },
                  { s: 25, label: 'Standard (25s)', desc: 'Optimal' },
                  { s: 40, label: 'Gemächlich (40s)', desc: 'Ruhig' }
                ].map(p => (
                  <button
                    key={p.s}
                    type="button"
                    onClick={() => setSpeed(p.s)}
                    className={`p-2 rounded-xl border text-center transition-all ${
                      speed === p.s
                        ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-bold'
                        : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400 text-xs'
                    }`}
                  >
                    <div className="text-xs">{p.label}</div>
                    <span className="text-[10px] text-gray-400">{p.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Speichern Button für Einstellungen */}
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={handleSaveSettings}
                disabled={isSavingSettings}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary hover:bg-primary-hover text-white text-xs font-bold transition-all disabled:opacity-50 shadow-sm"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{isSavingSettings ? 'Speichere...' : 'Einstellungen speichern'}</span>
              </button>

              {settingsSuccess === true && (
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" /> Gespeichert!
                </span>
              )}
              {settingsSuccess === false && (
                <span className="text-xs font-bold text-red-500">
                  Fehler beim Speichern
                </span>
              )}
            </div>
          </div>

          {/* 2. Neuen Sponsor Hinzufügen Card */}
          <form onSubmit={handleCreateSponsor} className="p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-3.5 shadow-sm">
            <h4 className="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
              <Plus className="h-3.5 w-3.5 text-primary" />
              <span>Neuen Sponsor / Partner einpflegen</span>
            </h4>

            {uploadError && (
              <div className="p-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400 text-xs">
                {uploadError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                  Sponsor-Name *
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="z. B. Stadtwerke oder Bäckerei Müller"
                  className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-gray-50 dark:bg-zinc-950 px-3 py-2 text-xs text-gray-900 dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                  Website / Link (optional)
                </label>
                <input
                  type="url"
                  value={newWebsite}
                  onChange={(e) => setNewWebsite(e.target.value)}
                  placeholder="https://sponsor-website.de"
                  className="w-full rounded-lg border border-gray-300 dark:border-zinc-700 bg-gray-50 dark:bg-zinc-950 px-3 py-2 text-xs text-gray-900 dark:text-white focus:outline-none"
                />
              </div>
            </div>

            {/* Logo Upload Zone */}
            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300">
                Sponsoren-Logo * (PNG, JPG, SVG, WebP – max. 120px Höhe, autom. skaliert)
              </label>
              
              <div className="flex items-center gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                  id="sponsor-file-upload"
                />
                
                <label
                  htmlFor="sponsor-file-upload"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDropFile}
                  className="flex-1 cursor-pointer flex items-center justify-center gap-2 p-3 rounded-xl border border-dashed border-gray-300 dark:border-zinc-700 hover:border-primary dark:hover:border-primary bg-gray-50 dark:bg-zinc-950 text-xs font-medium text-gray-600 dark:text-zinc-400 hover:text-primary transition-colors"
                >
                  <Upload className="h-4 w-4" />
                  <span>{selectedFile ? selectedFile.name : 'Logo auswählen oder hier ablegen'}</span>
                </label>

                {previewUrl && (
                  <div className="w-16 h-16 aspect-square shrink-0 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white flex items-center justify-center p-1.5 overflow-hidden shadow-2xs">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={previewUrl} alt="Vorschau" className="w-full h-full object-contain" />
                  </div>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={isUploading || !selectedFile || !newName.trim()}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all disabled:opacity-50 shadow-sm"
            >
              {isUploading ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  <span>Sponsor hinzufügen</span>
                </>
              )}
            </button>
          </form>

          {/* 3. Vorhandene Sponsoren Liste */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-gray-900 dark:text-white uppercase tracking-wider flex items-center justify-between">
              <span>Aktuelle Sponsoren ({sponsors.length})</span>
              <span className="text-[10px] text-gray-500 font-normal">
                Reihenfolge mit den Pfeilen anpassen
              </span>
            </h4>

            {isLoading ? (
              <div className="p-8 text-center text-xs text-gray-500">
                <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-primary" />
                Lade Sponsoren...
              </div>
            ) : sponsors.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-gray-200 dark:border-zinc-800 text-center text-xs text-gray-500 dark:text-zinc-400">
                Noch keine Sponsoren angelegt. Lade oben ein Logo hoch, um dein Laufband zu füllen!
              </div>
            ) : (
              <div className="space-y-2">
                {sponsors.map((s, idx) => (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-all ${
                      s.is_active
                        ? 'border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'
                        : 'border-gray-200/50 dark:border-zinc-800/40 bg-gray-50/50 dark:bg-zinc-950/40 opacity-60'
                    }`}
                  >
                    {/* Logo & Name */}
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-14 h-14 aspect-square shrink-0 rounded-xl bg-white border border-gray-200 dark:border-white/10 flex items-center justify-center p-1 overflow-hidden shadow-2xs">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={getMediaUrl(s.logo_url)}
                          alt={s.name}
                          className="w-full h-full object-contain"
                          onError={(e) => {
                            (e.target as HTMLElement).style.display = 'none';
                          }}
                        />
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-gray-900 dark:text-white block truncate">
                          {s.name}
                        </span>
                        {s.website_url ? (
                          <a
                            href={s.website_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] text-primary hover:underline flex items-center gap-1 truncate"
                          >
                            <span>{s.website_url}</span>
                            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          </a>
                        ) : (
                          <span className="text-[10px] text-gray-400">Kein Link hinterlegt</span>
                        )}
                      </div>
                    </div>

                    {/* Controls */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {/* Sort Up / Down */}
                      <button
                        type="button"
                        onClick={() => handleMoveOrder(idx, 'up')}
                        disabled={idx === 0}
                        className="p-1.5 rounded-lg border border-gray-200 dark:border-zinc-800 hover:bg-gray-100 dark:hover:bg-zinc-800 text-gray-600 dark:text-zinc-300 disabled:opacity-20"
                        title="Nach oben"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveOrder(idx, 'down')}
                        disabled={idx === sponsors.length - 1}
                        className="p-1.5 rounded-lg border border-gray-200 dark:border-zinc-800 hover:bg-gray-100 dark:hover:bg-zinc-800 text-gray-600 dark:text-zinc-300 disabled:opacity-20"
                        title="Nach unten"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>

                      {/* Active Toggle */}
                      <button
                        type="button"
                        onClick={() => handleToggleActive(s)}
                        className={`p-1.5 rounded-lg border transition-colors ${
                          s.is_active
                            ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/20 text-emerald-600 dark:text-emerald-400'
                            : 'border-gray-200 dark:border-zinc-800 text-gray-400 dark:text-zinc-500 hover:text-gray-600'
                        }`}
                        title={s.is_active ? 'Aktiv (Im Stream sichtbar)' : 'Inaktiv (Ausgeblendet)'}
                      >
                        {s.is_active ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      </button>

                      {/* Delete Button */}
                      <button
                        type="button"
                        onClick={() => handleDeleteSponsor(s.id)}
                        className="p-1.5 rounded-lg border border-red-500/20 bg-red-500/5 hover:bg-red-500/10 text-red-500 transition-colors ml-1"
                        title="Sponsor löschen"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-end px-5 py-3 border-t border-gray-200 dark:border-zinc-800 bg-gray-50/50 dark:bg-zinc-900/50">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
          >
            Fertig
          </button>
        </div>

      </div>
    </div>
  );
}
