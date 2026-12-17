"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { deleteMyAccount, getPublicLegalPages } from '@/services/api';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Loader2,
  Lock,
  LogIn,
  Mail,
  ShieldAlert,
  Trash2,
} from 'lucide-react';

export default function KontoLoeschenPage() {
  const router = useRouter();
  const { user, logout, loading: authLoading } = useAuth();

  const [contactEmail, setContactEmail] = useState<string>('');
  const [clubName, setClubName] = useState<string>('');
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletedSuccess, setDeletedSuccess] = useState(false);

  useEffect(() => {
    getPublicLegalPages()
      .then((data) => {
        if (data?.contact_email) setContactEmail(data.contact_email);
        if (data?.club_name) setClubName(data.club_name);
      })
      .catch(() => {
        // Fallback-E-Mail unten nutzen, falls nicht geladen
      });
  }, []);

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || !confirmed) return;

    setDeleting(true);
    setError(null);
    try {
      await deleteMyAccount(password);
      setDeletedSuccess(true);
      logout();
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
          'Das Konto konnte nicht gelöscht werden. Bitte prüfe dein Passwort.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const displayEmail = contactEmail || 'datenschutz@matchtrack.de';

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-zinc-950 text-gray-900 dark:text-white selection:bg-primary/30">
      {/* Top Bar Header */}
      <header className="sticky top-0 z-40 bg-white/90 dark:bg-zinc-950/90 border-b border-gray-200 dark:border-zinc-800/80 backdrop-blur-md">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link
              href={user ? '/profile' : '/'}
              className="p-2 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-zinc-800 transition-colors"
              title="Zurück"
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

          <Link
            href="/datenschutz"
            className="text-xs font-semibold text-gray-600 dark:text-zinc-400 hover:text-primary transition-colors"
          >
            Datenschutzerklärung
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white dark:bg-zinc-900/60 border border-gray-200 dark:border-zinc-800 rounded-3xl p-6 sm:p-10 shadow-sm dark:shadow-2xl backdrop-blur-sm space-y-8">
          {/* Header */}
          <div className="flex items-center gap-3 pb-4 border-b border-gray-200 dark:border-zinc-800/80">
            <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20">
              <ShieldAlert className="w-6 h-6 text-red-500 dark:text-red-400" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-zinc-500">
                DSGVO Art. 17 · Recht auf Löschung
              </span>
              <h1 className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white">
                Benutzerkonto löschen
              </h1>
            </div>
          </div>

          {deletedSuccess ? (
            <div className="p-6 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-4">
              <div className="flex items-center gap-3 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-6 h-6 shrink-0" />
                <h2 className="text-lg font-bold">Dein Benutzerkonto wurde gelöscht</h2>
              </div>
              <p className="text-sm text-gray-700 dark:text-zinc-300 leading-relaxed">
                Alle personenbezogenen Kontodaten, Profilbilder, Benachrichtigungs-Abonnements,
                API-Schlüssel und Aktivitätsprotokolle wurden dauerhaft entfernt.
              </p>
              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => router.push('/login')}
                  className="px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:opacity-90 transition-opacity"
                >
                  Zur Anmeldung
                </button>
                <Link
                  href="/datenschutz"
                  className="px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 text-xs font-semibold hover:bg-gray-200 dark:hover:bg-zinc-700 transition-colors"
                >
                  Datenschutzerklärung ansehen
                </Link>
              </div>
            </div>
          ) : (
            <>
              {/* Info about what gets deleted */}
              <div className="space-y-4 text-sm text-gray-700 dark:text-zinc-300 leading-relaxed">
                <p>
                  Du kannst dein <strong>MatchTrack Online</strong>-Benutzerkonto jederzeit selbst
                  und dauerhaft löschen{clubName ? ` (Instanz: ${clubName})` : ''}.
                </p>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl bg-red-500/5 border border-red-500/20 space-y-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
                      Dauerhaft gelöscht werden
                    </h2>
                    <ul className="text-xs space-y-1.5 text-gray-600 dark:text-zinc-400 list-disc pl-4">
                      <li>Benutzerkonto (Name, Benutzername, E-Mail, Passwort)</li>
                      <li>Hochgeladenes Profilbild (Avatar)</li>
                      <li>Push- &amp; Spiel-Abonnements</li>
                      <li>Persönliche Taktik-Boards, Voreinstellungen &amp; API-Keys</li>
                      <li>Benutzer-Aktivitätsprotokolle</li>
                    </ul>
                  </div>

                  <div className="p-4 rounded-2xl bg-gray-100 dark:bg-zinc-800/50 border border-gray-200 dark:border-zinc-700/50 space-y-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-zinc-300">
                      Anonymisiert erhalten bleiben
                    </h2>
                    <ul className="text-xs space-y-1.5 text-gray-600 dark:text-zinc-400 list-disc pl-4">
                      <li>
                        Gemeinsame Vereinsdaten (Trainingseinheiten, Kalendertermine,
                        Spieler-Bewertungen) bleiben ohne Verknüpfung zu deiner Person erhalten.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Action Section */}
              {authLoading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Prüfe Anmeldestatus...</span>
                </div>
              ) : user ? (
                <form
                  onSubmit={handleDeleteAccount}
                  className="p-5 sm:p-6 rounded-2xl bg-red-500/5 border border-red-500/25 space-y-4"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                        Konto „{user.username}“ ({user.email}) endgültig löschen
                      </h3>
                      <p className="text-xs text-gray-600 dark:text-zinc-400">
                        Dieser Vorgang kann nicht rückgängig gemacht werden. Bitte bestätige die
                        Löschung mit deinem aktuellen Passwort.
                      </p>
                    </div>
                  </div>

                  {error && (
                    <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs font-medium text-red-600 dark:text-red-300">
                      {error}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label
                      htmlFor="delete-password"
                      className="block text-xs font-semibold text-gray-700 dark:text-zinc-300"
                    >
                      Aktuelles Passwort
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="delete-password"
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Passwort zur Bestätigung eingeben"
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-300 dark:border-zinc-700 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/50"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 cursor-pointer text-xs text-gray-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-gray-300 dark:border-zinc-700 text-red-600 focus:ring-red-500"
                    />
                    <span>
                      Mir ist bewusst, dass mein Konto und alle persönlichen Daten unwiderruflich
                      gelöscht werden.
                    </span>
                  </label>

                  <div className="pt-1 flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      disabled={deleting || !password || !confirmed}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors shadow-lg shadow-red-600/20"
                    >
                      {deleting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                      <span>Konto dauerhaft löschen</span>
                    </button>

                    <Link
                      href="/profile"
                      className="px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 text-xs font-semibold hover:bg-gray-200 dark:hover:bg-zinc-700 transition-colors"
                    >
                      Abbrechen
                    </Link>
                  </div>
                </form>
              ) : (
                <div className="p-5 sm:p-6 rounded-2xl bg-gray-100 dark:bg-zinc-800/50 border border-gray-200 dark:border-zinc-700/60 space-y-4">
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                    So löschst du dein Konto
                  </h2>
                  <ol className="text-xs text-gray-600 dark:text-zinc-400 space-y-2 list-decimal pl-4">
                    <li>Melde dich mit deinem Benutzerkonto bei MatchTrack Online an.</li>
                    <li>
                      Öffne anschließend erneut diese Seite (<strong>/konto-loeschen</strong>) oder
                      gehe in deinem <strong>Profil → Sicherheit → Konto löschen</strong>.
                    </li>
                    <li>Bestätige die Löschung mit deinem aktuellen Passwort.</li>
                  </ol>
                  <div className="pt-1 flex flex-wrap items-center gap-3">
                    <Link
                      href="/login?redirect=/konto-loeschen"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:opacity-90 transition-opacity"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Anmelden &amp; Konto löschen</span>
                    </Link>
                  </div>
                </div>
              )}

              {/* Alternative contact */}
              <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-900/80 border border-gray-200 dark:border-zinc-800 flex items-start gap-3">
                <Mail className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <div className="text-xs text-gray-600 dark:text-zinc-400 space-y-1">
                  <p className="font-semibold text-gray-900 dark:text-zinc-200">
                    Kein Zugriff mehr auf dein Konto?
                  </p>
                  <p>
                    Du kannst die Löschung deines Kontos alternativ jederzeit per E-Mail an{' '}
                    <a
                      href={`mailto:${displayEmail}?subject=Antrag%20auf%20Kontol%C3%B6schung`}
                      className="text-primary hover:underline font-medium"
                    >
                      {displayEmail}
                    </a>{' '}
                    beantragen.
                  </p>
                </div>
              </div>
            </>
          )}

          {/* Footer Navigation Links */}
          <div className="pt-6 border-t border-gray-200 dark:border-zinc-800 flex flex-wrap gap-4 justify-between items-center text-xs text-zinc-500">
            <span>© {new Date().getFullYear()} MatchTrack Online</span>
            <div className="flex gap-4">
              <Link href="/datenschutz" className="hover:text-primary transition-colors">
                Datenschutz
              </Link>
              <Link href="/impressum" className="hover:text-primary transition-colors">
                Impressum
              </Link>
              <Link href="/terms" className="hover:text-primary transition-colors">
                Nutzungsbedingungen
              </Link>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
