import React from "react";
import {
  BUILTIN_CANVAS_PRESETS,
  type CanvasPresetItem,
} from "@cmsmu/cms-api/modules/theme-builder/engine/schema";
import {
  IconImport,
  IconExport,
  IconClose,
  IconCheck,
  IconCopy,
  IconDownload,
  IconUploadFile,
  IconTemplates,
} from "./BuilderIcons";

export interface BuilderModalsProps {
  currentSlug: string;
  blocks: any[];
  isImportModalOpen: boolean;
  setIsImportModalOpen: (v: boolean) => void;
  importTab: "file" | "paste";
  setImportTab: (v: "file" | "paste") => void;
  importInputText: string;
  setImportInputText: (v: string) => void;
  importError: string | null;
  setImportError: (v: string | null) => void;
  handleFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleApplyImport: () => void;
  isExportModalOpen: boolean;
  setIsExportModalOpen: (v: boolean) => void;
  copySuccess: boolean;
  handleCopyExportJson: () => void;
  handleDownloadExportJson: () => void;
  isPresetModalOpen: boolean;
  setIsPresetModalOpen: (v: boolean) => void;
  handleSelectPreset: (preset: CanvasPresetItem) => void;
  toast: { show: boolean; message: string; type: "success" | "error" | "info" };
}

export function BuilderModals({
  currentSlug,
  blocks,
  isImportModalOpen,
  setIsImportModalOpen,
  importTab,
  setImportTab,
  importInputText,
  setImportInputText,
  importError,
  setImportError,
  handleFileUpload,
  handleApplyImport,
  isExportModalOpen,
  setIsExportModalOpen,
  copySuccess,
  handleCopyExportJson,
  handleDownloadExportJson,
  isPresetModalOpen,
  setIsPresetModalOpen,
  handleSelectPreset,
  toast,
}: BuilderModalsProps) {
  return (
    <>
      {/* ⬆️ MODAL IMPORT JSON TEMPLATE */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-cyan-500/10 text-cyan-400 flex items-center justify-center">
                  <IconImport className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Import Template JSON</h3>
                  <p className="text-[11px] text-slate-400">
                    Muat tata letak halaman dari berkas atau teks JSON standar cmsMu.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <IconClose className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Modal Tabs */}
            <div className="flex border-b border-slate-800 bg-slate-950/60 px-4 pt-2 gap-2">
              <button
                type="button"
                onClick={() => setImportTab("file")}
                className={`pb-2 px-3 text-xs font-semibold border-b-2 transition-all cursor-pointer ${
                  importTab === "file"
                    ? "border-cyan-500 text-cyan-400"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                Unggah Berkas (.json)
              </button>
              <button
                type="button"
                onClick={() => setImportTab("paste")}
                className={`pb-2 px-3 text-xs font-semibold border-b-2 transition-all cursor-pointer ${
                  importTab === "paste"
                    ? "border-cyan-500 text-cyan-400"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                Tempel Teks JSON
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 space-y-3">
              {importTab === "file" ? (
                <div>
                  <label className="border-2 border-dashed border-slate-700 hover:border-cyan-500/60 rounded-xl p-6 flex flex-col items-center justify-center cursor-pointer transition-colors bg-slate-950/50 group">
                    <IconUploadFile className="w-9 h-9 text-slate-500 group-hover:text-cyan-400 mb-2 transition-colors" />
                    <span className="text-xs font-bold text-white mb-0.5">
                      Klik untuk memilih berkas .json
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Format standar cmsMu (berkas template hasil export)
                    </span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                  {importInputText && !importError && (
                    <div className="mt-2.5 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center justify-between">
                      <span className="flex items-center gap-1.5 font-mono">
                        <IconCheck className="w-3.5 h-3.5" /> Berkas JSON terbaca ({importInputText.length} karakter)
                      </span>
                      <button
                        type="button"
                        onClick={() => setImportInputText("")}
                        className="text-slate-400 hover:text-white text-[11px] cursor-pointer"
                      >
                        Hapus
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <textarea
                    rows={8}
                    value={importInputText}
                    onChange={e => {
                      setImportInputText(e.target.value);
                      setImportError(null);
                    }}
                    placeholder={`{\n  "content": [\n    { "type": "SiteHeader", "props": { ... } }\n  ]\n}`}
                    className="w-full bg-slate-950 text-emerald-300 font-mono text-xs p-3 rounded-xl border border-slate-800 focus:outline-none focus:border-cyan-500 resize-none leading-relaxed"
                  />
                </div>
              )}

              {/* Error Message */}
              {importError && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-start gap-2">
                  <i className="fas fa-exclamation-triangle text-rose-400 text-xs mt-0.5 shrink-0"></i>
                  <span>{importError}</span>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-950/80 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleApplyImport}
                disabled={!importInputText.trim()}
                className="px-4 py-1.5 text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg shadow-sm transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <IconCheck className="w-3.5 h-3.5" />
                <span>Terapkan ke Canvas</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ⬇️ MODAL EXPORT JSON TEMPLATE */}
      {isExportModalOpen && (
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
                  <IconExport className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Export Template JSON Halaman</h3>
                  <p className="text-[11px] text-slate-400">
                    Halaman: <span className="font-mono text-emerald-400">{currentSlug}</span> ({blocks.length} blok aktif)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <IconClose className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 space-y-2">
              <p className="text-xs text-slate-400 leading-relaxed">
                Salin blueprint JSON ini atau unduh sebagai berkas cadangan untuk digunakan kembali di website cabang, sekolah lain, atau lingkungan staging.
              </p>
              <textarea
                readOnly
                value={JSON.stringify(
                  {
                    generator: "cmsMu Native Canvas Studio",
                    exportedAt: new Date().toISOString(),
                    slug: currentSlug,
                    content: blocks,
                    root: { props: { title: currentSlug } },
                    zones: {},
                  },
                  null,
                  2
                )}
                className="w-full h-72 font-mono text-xs p-3.5 rounded-xl bg-slate-950 text-emerald-300 border border-slate-800 focus:outline-none resize-none leading-relaxed select-all"
              />
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-950/80 border-t border-slate-800 flex items-center justify-between">
              <span className="text-[11px] text-slate-500 font-mono">
                {blocks.length} Blok • Standar JSON cmsMu
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyExportJson}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  {copySuccess ? (
                    <>
                      <IconCheck className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400 font-bold">Tersalin!</span>
                    </>
                  ) : (
                    <>
                      <IconCopy className="w-3.5 h-3.5" />
                      <span>Salin JSON</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadExportJson}
                  className="px-4 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <IconDownload className="w-3.5 h-3.5" />
                  <span>Unduh Berkas .json</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 📁 MODAL PUSTAKA TEMPLATE RESMI CMSMU */}
      {isPresetModalOpen && (
        <div className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-400 flex items-center justify-center">
                  <IconTemplates className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Pustaka Template Resmi cmsMu</h3>
                  <p className="text-[11px] text-slate-400">
                    Pilih blueprint siap pakai untuk halaman <span className="font-mono text-emerald-400">{currentSlug}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPresetModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <IconClose className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Modal Body: Preset Cards */}
            <div className="p-4 sm:p-5 space-y-3 max-h-[65vh] overflow-y-auto">
              {BUILTIN_CANVAS_PRESETS.map((preset: CanvasPresetItem) => (
                <div
                  key={preset.id}
                  className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-amber-500/40 hover:bg-slate-800/30 transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 group"
                >
                  <div className="space-y-1.5 flex-1">
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-white group-hover:text-amber-300 transition-colors">
                        {preset.name}
                      </h4>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        {preset.badge}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {preset.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className="px-4 py-2 text-xs font-bold bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/40 rounded-lg transition-all shrink-0 cursor-pointer flex items-center gap-1.5 self-end sm:self-center"
                  >
                    <IconCheck className="w-3.5 h-3.5" />
                    <span>Pakai Template</span>
                  </button>
                </div>
              ))}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-950/80 border-t border-slate-800 flex items-center justify-between">
              <span className="text-[11px] text-slate-500 font-mono">
                {BUILTIN_CANVAS_PRESETS.length} Template Standar cmsMu
              </span>
              <button
                type="button"
                onClick={() => setIsPresetModalOpen(false)}
                className="px-4 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toast.show && (
        <div
          className={`fixed bottom-4 right-4 z-[100] px-4 py-2.5 rounded-xl text-xs font-semibold shadow-xl flex items-center gap-2 border transition-all ${
            toast.type === "error"
              ? "bg-rose-900/90 text-rose-100 border-rose-700"
              : toast.type === "info"
              ? "bg-slate-800/90 text-slate-100 border-slate-700"
              : "bg-emerald-900/90 text-emerald-100 border-emerald-700"
          }`}
        >
          <i
            className={`fas ${
              toast.type === "error"
                ? "fa-exclamation-triangle text-rose-400"
                : toast.type === "info"
                ? "fa-info-circle text-sky-400"
                : "fa-check-circle text-emerald-400"
            }`}
          ></i>
          <span>{toast.message}</span>
        </div>
      )}
    </>
  );
}
