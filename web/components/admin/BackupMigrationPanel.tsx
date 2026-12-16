"use client";

import { useEffect, useState } from "react";
import { Download, Upload, CheckSquare, Square, AlertTriangle, Loader2, PackageCheck } from "lucide-react";
import { api } from "@/services/api";

interface BackupScope {
  key: string;
  label: string;
  description: string;
  count?: number;
}

interface InspectResult {
  schema_version: number;
  exported_at: string;
  db_type: string;
  scopes: BackupScope[];
}

export default function BackupMigrationPanel() {
  const [availableScopes, setAvailableScopes] = useState<BackupScope[]>([]);
  const [selectedExportScopes, setSelectedExportScopes] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);

  const [importFile, setImportFile] = useState<File | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<InspectResult | null>(null);
  const [selectedImportScopes, setSelectedImportScopes] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    api
      .get<BackupScope[]>("/admin/backup/scopes")
      .then((res) => {
        setAvailableScopes(res.data);
        setSelectedExportScopes(res.data.map((s) => s.key));
      })
      .catch(() => {
        // Fallback falls Endpoint noch nicht erreichbar
      });
  }, []);

  const toggleExportScope = (key: string) => {
    setSelectedExportScopes((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleImportScope = (key: string) => {
    setSelectedImportScopes((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleExport = async () => {
    if (selectedExportScopes.length === 0) return;
    setExporting(true);
    setStatusMsg(null);
    try {
      const res = await api.get("/admin/backup/export", {
        params: { scopes: selectedExportScopes.join(",") },
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement("a");
      link.href = url;
      const cd = res.headers["content-disposition"] || "";
      const match = cd.match(/filename=([^;]+)/);
      link.setAttribute("download", match ? match[1] : "matchtrack_backup.zip");
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setStatusMsg({ type: "success", text: "Backup erfolgreich erstellt und heruntergeladen." });
    } catch (err: any) {
      setStatusMsg({
        type: "error",
        text: err?.response?.data?.detail || "Fehler beim Exportieren des Backups.",
      });
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setImportFile(file);
    setInspectResult(null);
    setSelectedImportScopes([]);
    setStatusMsg(null);
    if (!file) return;

    setInspecting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await api.post<InspectResult>("/admin/backup/inspect", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setInspectResult(res.data);
      setSelectedImportScopes(res.data.scopes.map((s) => s.key));
    } catch (err: any) {
      setStatusMsg({
        type: "error",
        text: err?.response?.data?.detail || "Ungültige Backup-Datei.",
      });
    } finally {
      setInspecting(false);
    }
  };

  const handleImport = async () => {
    if (!importFile || selectedImportScopes.length === 0) return;
    const confirmed = window.confirm(
      `Möchtest du die ${selectedImportScopes.length} ausgewählten Bereiche wirklich importieren? Bestehende Daten in diesen Bereichen werden überschrieben!`
    );
    if (!confirmed) return;

    setImporting(true);
    setStatusMsg(null);
    try {
      const formData = new FormData();
      formData.append("file", importFile);
      formData.append("scopes", selectedImportScopes.join(","));
      formData.append("confirm_overwrite", "true");
      const res = await api.post("/admin/backup/import", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setStatusMsg({
        type: "success",
        text: `Import erfolgreich! (${res.data.restored_files ?? 0} Dateien wiederhergestellt). Bitte Seite ggf. neu laden.`,
      });
    } catch (err: any) {
      setStatusMsg({
        type: "error",
        text: err?.response?.data?.detail || "Fehler beim Importieren des Backups.",
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="mt-6 space-y-6 border-t border-zinc-800 pt-6">
      <div>
        <h3 className="text-base font-bold text-white flex items-center gap-2">
          <PackageCheck className="w-5 h-5 text-emerald-400" />
          Vollständiger Export & Import (Migration)
        </h3>
        <p className="text-xs text-zinc-400 mt-1">
          Exportiere gezielt einzelne Bereiche oder die komplette Instanz als ZIP-Archiv und spiele sie auf einer Neuinstallation wieder ein.
        </p>
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-lg text-xs font-medium border ${
            statusMsg.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
              : "bg-red-500/10 border-red-500/30 text-red-300"
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Export */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-white">1. Daten exportieren</h4>
            <button
              type="button"
              onClick={() =>
                setSelectedExportScopes(
                  selectedExportScopes.length === availableScopes.length
                    ? []
                    : availableScopes.map((s) => s.key)
                )
              }
              className="text-xs text-blue-400 hover:underline"
            >
              {selectedExportScopes.length === availableScopes.length
                ? "Alle abwählen"
                : "Alle auswählen"}
            </button>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {availableScopes.map((scope) => {
              const checked = selectedExportScopes.includes(scope.key);
              return (
                <button
                  key={scope.key}
                  type="button"
                  onClick={() => toggleExportScope(scope.key)}
                  className="w-full flex items-start gap-2.5 p-2.5 rounded-lg bg-zinc-950/60 border border-zinc-800/80 hover:border-zinc-700 text-left transition"
                >
                  {checked ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <Square className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">{scope.label}</div>
                    <div className="text-[11px] text-zinc-400">{scope.description}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || selectedExportScopes.length === 0}
            className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 transition"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {exporting ? "Exportiere..." : `Ausgewählte Bereiche exportieren (${selectedExportScopes.length})`}
          </button>
        </div>

        {/* Import */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-4">
          <h4 className="text-sm font-bold text-white">2. Backup importieren</h4>

          <label className="block">
            <span className="text-xs text-zinc-400 block mb-1.5">Backup-Archiv (.zip) auswählen</span>
            <input
              type="file"
              accept=".zip"
              onChange={handleFileChange}
              className="block w-full text-xs text-zinc-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-zinc-800 file:text-zinc-200 hover:file:bg-zinc-700 cursor-pointer"
            />
          </label>

          {inspecting && (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin" /> Analysiere Backup-Archiv...
            </div>
          )}

          {inspectResult && (
            <div className="space-y-3">
              <div className="text-[11px] text-zinc-400 bg-zinc-950/60 p-2 rounded border border-zinc-800">
                Exportiert am: <span className="text-zinc-200">{new Date(inspectResult.exported_at).toLocaleString()}</span> · Quelle:{" "}
                <span className="text-zinc-200 uppercase">{inspectResult.db_type}</span>
              </div>

              <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                {inspectResult.scopes.map((scope) => {
                  const checked = selectedImportScopes.includes(scope.key);
                  return (
                    <button
                      key={scope.key}
                      type="button"
                      onClick={() => toggleImportScope(scope.key)}
                      className="w-full flex items-center justify-between gap-2 p-2 rounded-lg bg-zinc-950/60 border border-zinc-800/80 hover:border-zinc-700 text-left"
                    >
                      <div className="flex items-center gap-2">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-blue-400 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-zinc-500 shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-zinc-200">{scope.label}</span>
                      </div>
                      <span className="text-[11px] text-zinc-400">{scope.count ?? 0} Einträge</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Die ausgewählten Bereiche werden in der aktuellen Instanz überschrieben.</span>
              </div>

              <button
                type="button"
                onClick={handleImport}
                disabled={importing || selectedImportScopes.length === 0}
                className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 transition"
              >
                {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                {importing ? "Importiere..." : `Ausgewählte Bereiche importieren (${selectedImportScopes.length})`}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
