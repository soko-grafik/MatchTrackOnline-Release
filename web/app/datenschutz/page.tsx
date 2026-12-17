"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useAuth } from '@/contexts/AuthContext';
import { getPublicLegalPages } from '@/services/api';
import MarkdownRenderer from '@/components/MarkdownRenderer';
import PrintableConsentModal from '@/components/PrintableConsentModal';
import { ChevronLeft, Edit3, Printer, ShieldCheck, Cookie, FileText } from 'lucide-react';

export default function DatenschutzPage() {
  const { user } = useAuth();
  const [privacyContent, setPrivacyContent] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [isConsentModalOpen, setIsConsentModalOpen] = useState(false);

  useEffect(() => {
    getPublicLegalPages()
      .then((data) => {
        if (data && data.privacy_content) {
          setPrivacyContent(data.privacy_content);
        }
      })
      .catch((err) => {
        console.error('Fehler beim Laden der Datenschutzerklärung:', err);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const handlePrint = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  const handleOpenCookieSettings = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('open-cookie-settings'));
    }
  };

  const isAdmin = user?.role?.toUpperCase() === 'ADMIN';

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-zinc-950 text-gray-900 dark:text-white selection:bg-primary/30">
      {/* Top Bar Header */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-zinc-950/90 border-b border-gray-200 dark:border-zinc-800/80 backdrop-blur-md">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="p-2 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
              title="Zurück zur Startseite"
            >
              <ChevronLeft className="w-5 h-5" />
            </Link>

            <Link href="/" className="flex items-center gap-2">
              <Image
                src="/logo_light_wide_full.png"
                alt="MatchTrack"
                width={130}
                height={30}
                className="object-contain h-5 w-auto"
                priority
              />
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsConsentModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20 text-xs font-bold transition-all shadow-sm"
              title="Druckfertige Muster-Einwilligung für Erziehungsberechtigte"
            >
              <FileText className="w-3.5 h-3.5 text-emerald-400" />
              <span>Muster-Einwilligung (PDF)</span>
            </button>

            <button
              onClick={handleOpenCookieSettings}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-gray-700 dark:text-zinc-300 hover:text-gray-900 dark:hover:text-white text-xs font-semibold transition-colors"
              title="Cookie- und Speichereinstellungen verwalten"
            >
              <Cookie className="w-3.5 h-3.5 text-amber-400" />
              <span>Cookie-Einstellungen</span>
            </button>

            <button
              onClick={handlePrint}
              className="p-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-white transition-colors"
              title="Seite drucken"
            >
              <Printer className="w-4 h-4" />
            </button>

            {isAdmin && (
              <Link
                href="/admin/settings"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary/20 border border-primary/30 text-primary hover:bg-primary/30 text-xs font-bold transition-all shadow-sm"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Als Admin bearbeiten</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white dark:bg-zinc-900/60 border border-gray-200 dark:border-zinc-800 rounded-3xl p-6 sm:p-10 shadow-sm dark:shadow-2xl backdrop-blur-sm text-gray-900 dark:text-white">
          {/* Jugendsport & Bildrechte Banner */}
          <div className="mb-8 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-emerald-950/40 via-zinc-900/60 to-zinc-900/40 border border-emerald-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-lg">
            <div className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" /> Für Trainer &amp; Jugendleiter
              </span>
              <h2 className="text-sm sm:text-base font-bold text-white m-0">
                Muster-Einwilligungserklärung für Videoaufnahmen im Jugendsport
              </h2>
              <p className="text-xs text-zinc-400 leading-relaxed max-w-xl m-0">
                Rechtssichere Vorlage nach DSGVO &amp; §§ 22, 23 KUG zur schriftlichen Einwilligung der Erziehungsberechtigten für vereins- und teaminterne Videoanalysen.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsConsentModalOpen(true)}
              className="shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-600/20 transition-all"
            >
              <FileText className="w-4 h-4" />
              <span>Muster-Vorlage öffnen &amp; drucken</span>
            </button>
          </div>

          <div className="flex items-center gap-3 mb-6 pb-4 border-b border-gray-200 dark:border-zinc-800/80 text-emerald-600 dark:text-emerald-400">
            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
              <ShieldCheck className="w-6 h-6 text-emerald-400" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-zinc-500">DSGVO & TDDDG Transparenz</span>
              <h1 className="text-xl sm:text-2xl font-black text-white">Datenschutzerklärung</h1>
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center space-y-3">
              <div className="inline-block animate-spin rounded-full h-8 w-8 border-2 border-primary border-t-transparent"></div>
              <p className="text-xs text-zinc-400">Lade Datenschutzerklärung...</p>
            </div>
          ) : (
            <MarkdownRenderer content={privacyContent} className="space-y-4" />
          )}

          {/* Legal Navigation Links */}
          <div className="mt-12 pt-6 border-t border-gray-200 dark:border-zinc-800 flex flex-wrap gap-4 justify-between items-center text-xs text-zinc-500">
            <span>© {new Date().getFullYear()} MatchTrack Online</span>
            <div className="flex gap-4">
              <button
                onClick={handleOpenCookieSettings}
                className="hover:text-primary transition-colors text-zinc-400"
              >
                Cookie-Einstellungen anpassen
              </button>
              <Link href="/konto-loeschen" className="hover:text-primary transition-colors">Konto löschen</Link>
              <Link href="/impressum" className="hover:text-primary transition-colors">Impressum</Link>
              <Link href="/terms" className="hover:text-primary transition-colors">Nutzungsbedingungen</Link>
            </div>
          </div>
        </div>
      </main>

      {/* Printable Consent Sheet Modal */}
      <PrintableConsentModal
        isOpen={isConsentModalOpen}
        onClose={() => setIsConsentModalOpen(false)}
      />
    </div>
  );
}
