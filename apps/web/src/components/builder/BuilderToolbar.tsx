import React from "react";
import {
  IconStudioMenu,
  IconVisualMode,
  IconCodeMode,
  IconTemplates,
  IconImport,
  IconExport,
} from "./BuilderIcons";

export interface BuilderToolbarProps {
  currentSlug: string;
  pagesList: Array<{ id: number; title: string; slug: string }>;
  activeHomeSlug: string;
  isSettingHome: boolean;
  handleSwitchPage: (slug: string) => void;
  handleSetAsHomepage: () => void;
  viewport: "desktop" | "tablet" | "mobile";
  setViewport: (v: "desktop" | "tablet" | "mobile") => void;
  selectedLocale: "id" | "en" | "ar";
  setSelectedLocale: (v: "id" | "en" | "ar") => void;
  editorMode: "visual" | "code";
  setEditorMode: (v: "visual" | "code") => void;
  handleSwitchToCode: () => void;
  handleApplyCodeToVisual: () => void;
  isFeatureMenuOpen: boolean;
  setIsFeatureMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsPresetModalOpen: (v: boolean) => void;
  setIsImportModalOpen: (v: boolean) => void;
  setIsExportModalOpen: (v: boolean) => void;
  isSaving: boolean;
  handleSave: () => void;
}

export function BuilderToolbar({
  currentSlug,
  pagesList,
  activeHomeSlug,
  isSettingHome,
  handleSwitchPage,
  handleSetAsHomepage,
  viewport,
  setViewport,
  selectedLocale,
  setSelectedLocale,
  editorMode,
  setEditorMode,
  handleSwitchToCode,
  handleApplyCodeToVisual,
  isFeatureMenuOpen,
  setIsFeatureMenuOpen,
  setIsPresetModalOpen,
  setIsImportModalOpen,
  setIsExportModalOpen,
  isSaving,
  handleSave,
}: BuilderToolbarProps) {
  return (
    <header className="h-14 bg-slate-950 border-b border-slate-800 px-3 sm:px-4 flex items-center justify-between relative z-40 shrink-0">
      {/* Left: Brand & Page Switcher */}
      <div className="flex items-center gap-2 sm:gap-3">
        <a
          href="/admin"
          className="w-8 h-8 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 flex items-center justify-center transition-colors"
          title="Kembali ke Dashboard"
        >
          <i className="fas fa-arrow-left text-xs"></i>
        </a>
        <div className="flex items-center gap-2">
          <span className="font-bold text-sm text-white hidden md:inline">cmsMu Canvas</span>
          {/* Dropdown Pilih Halaman */}
          <div className="flex items-center gap-1.5">
            <select
              id="page-switcher-select"
              value={currentSlug}
              onChange={e => handleSwitchPage(e.target.value)}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-900 text-emerald-400 border border-emerald-500/40 focus:outline-none focus:border-emerald-400 cursor-pointer"
              title="Pilih Halaman untuk Diedit"
            >
              {pagesList.length > 0 ? (
                pagesList.map(p => (
                  <option key={p.id} value={p.slug} className="bg-slate-900 text-slate-100">
                    {p.slug}
                  </option>
                ))
              ) : (
                <option value={currentSlug}>{currentSlug}</option>
              )}
            </select>

            {currentSlug === activeHomeSlug ? (
              <span
                className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center justify-center shrink-0"
                title="Halaman ini sedang aktif sebagai Beranda Utama (/)"
              >
                <i className="fas fa-home text-xs"></i>
              </span>
            ) : (
              <button
                type="button"
                onClick={handleSetAsHomepage}
                disabled={isSettingHome}
                className="w-8 h-8 rounded-lg bg-slate-900 hover:bg-amber-500/20 text-slate-300 hover:text-amber-300 border border-slate-800 hover:border-amber-500/40 transition-colors cursor-pointer flex items-center justify-center shrink-0"
                title={isSettingHome ? "Mengatur Beranda..." : "Jadikan halaman ini sebagai Beranda Utama (/)"}
              >
                <i className={`fas ${isSettingHome ? "fa-spinner fa-spin" : "fa-home"} text-xs`}></i>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Center: Viewport Switcher & Language Switcher */}
      <div className="flex items-center gap-2">
        {/* Viewport Switcher */}
        <div className="flex items-center bg-slate-900 p-1 rounded-lg border border-slate-800 gap-1">
          <button
            type="button"
            onClick={() => setViewport("desktop")}
            className={`w-8 h-8 rounded-md flex items-center justify-center cursor-pointer transition-all ${
              viewport === "desktop" ? "bg-slate-800 text-emerald-400 shadow-xs border border-slate-700" : "text-slate-400 hover:text-slate-200"
            }`}
            title="Tampilan Desktop (1024px+)"
          >
            <i className="fas fa-desktop text-xs"></i>
          </button>
          <button
            type="button"
            onClick={() => setViewport("tablet")}
            className={`w-8 h-8 rounded-md flex items-center justify-center cursor-pointer transition-all ${
              viewport === "tablet" ? "bg-slate-800 text-emerald-400 shadow-xs border border-slate-700" : "text-slate-400 hover:text-slate-200"
            }`}
            title="Tampilan Tablet (768px)"
          >
            <i className="fas fa-tablet-alt text-xs"></i>
          </button>
          <button
            type="button"
            onClick={() => setViewport("mobile")}
            className={`w-8 h-8 rounded-md flex items-center justify-center cursor-pointer transition-all ${
              viewport === "mobile" ? "bg-slate-800 text-emerald-400 shadow-xs border border-slate-700" : "text-slate-400 hover:text-slate-200"
            }`}
            title="Tampilan Mobile (375px)"
          >
            <i className="fas fa-mobile-alt text-xs"></i>
          </button>
        </div>

        {/* 🌐 Language Switcher (ID, EN, AR RTL) */}
        <div className="flex items-center bg-slate-900 p-1 rounded-lg border border-slate-800 gap-1">
          <button
            type="button"
            onClick={() => setSelectedLocale("id")}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-all ${
              selectedLocale === "id"
                ? "bg-slate-800 text-emerald-400 shadow-xs border border-slate-700 font-bold"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="Bahasa Indonesia (LTR)"
          >
            ID
          </button>
          <button
            type="button"
            onClick={() => setSelectedLocale("en")}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-all ${
              selectedLocale === "en"
                ? "bg-slate-800 text-emerald-400 shadow-xs border border-slate-700 font-bold"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="English (LTR)"
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => setSelectedLocale("ar")}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-all ${
              selectedLocale === "ar"
                ? "bg-slate-800 text-emerald-400 shadow-xs border border-slate-700 font-bold font-serif"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="العربية (RTL - Kanan ke Kiri)"
          >
            العربية
          </button>
        </div>
      </div>

      {/* Right: Studio Feature Dropdown, Live Preview, and Save Button */}
      <div className="flex items-center gap-2">
        {/* Dropdown Fitur Studio */}
        <div className="relative" id="studio-feature-dropdown-container">
          <button
            type="button"
            onClick={() => setIsFeatureMenuOpen(prev => !prev)}
            className={`h-8 px-2.5 rounded-lg border transition-all flex items-center gap-1.5 cursor-pointer ${
              isFeatureMenuOpen
                ? "bg-slate-800 text-emerald-400 border-emerald-500/50 shadow-xs"
                : "bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800 hover:border-slate-700"
            }`}
            title="Fitur Studio (Mode Editor, Template & JSON)"
          >
            <IconStudioMenu className="w-4 h-4 text-emerald-400" />
            <i className="fas fa-chevron-down text-[9px] text-slate-400"></i>
          </button>

          {isFeatureMenuOpen && (
            <div
              className="absolute right-0 mt-2 w-64 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl p-2 z-50 animate-in fade-in zoom-in-95 duration-100"
              onClick={e => e.stopPropagation()}
            >
              <div className="px-2.5 py-1.5 border-b border-slate-800 mb-1 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Fitur Studio cmsMu
                </span>
                <span className="text-[10px] text-emerald-400 font-mono">v0.1.5</span>
              </div>

              {/* Mode Editor Switcher */}
              <div className="p-1 space-y-1">
                <div className="text-[10px] text-slate-500 font-semibold px-1.5 pt-1 uppercase">
                  Mode Editor
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (editorMode === "code") {
                      handleApplyCodeToVisual();
                    } else {
                      setEditorMode("visual");
                    }
                    setIsFeatureMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    editorMode === "visual"
                      ? "bg-emerald-600/20 text-emerald-300 border border-emerald-500/30"
                      : "hover:bg-slate-800 text-slate-300 border border-transparent"
                  }`}
                >
                  <IconVisualMode className="w-4 h-4 text-emerald-400" />
                  <div className="text-left">
                    <div className="font-bold">Mode Visual Canvas</div>
                    <div className="text-[10px] text-slate-400 font-normal">Pratinjau visual & drag/drop</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleSwitchToCode();
                    setIsFeatureMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    editorMode === "code"
                      ? "bg-cyan-600/20 text-cyan-300 border border-cyan-500/30"
                      : "hover:bg-slate-800 text-slate-300 border border-transparent"
                  }`}
                >
                  <IconCodeMode className="w-4 h-4 text-cyan-400" />
                  <div className="text-left">
                    <div className="font-bold">Mode Kode JSON</div>
                    <div className="text-[10px] text-slate-400 font-normal">Edit langsung JSON schema</div>
                  </div>
                </button>
              </div>

              {/* Template & Preset Actions */}
              <div className="p-1 border-t border-slate-800 space-y-1 mt-1">
                <div className="text-[10px] text-slate-500 font-semibold px-1.5 pt-1 uppercase">
                  Template &amp; Transfer
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsPresetModalOpen(true);
                    setIsFeatureMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer text-left"
                >
                  <IconTemplates className="w-4 h-4 text-amber-400" />
                  <span>Pustaka Template Resmi</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsImportModalOpen(true);
                    setIsFeatureMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer text-left"
                >
                  <IconImport className="w-4 h-4 text-cyan-400" />
                  <span>Import JSON Blueprint</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsExportModalOpen(true);
                    setIsFeatureMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer text-left"
                >
                  <IconExport className="w-4 h-4 text-emerald-400" />
                  <span>Export JSON Blueprint</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Live Preview Button */}
        <a
          href={`/${currentSlug === "home" ? "" : currentSlug}`}
          target="_blank"
          rel="noreferrer"
          className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 flex items-center gap-1.5 text-xs font-semibold transition-colors"
          title="Buka Pratinjau di Tab Baru"
        >
          <i className="fas fa-external-link-alt text-[10px]"></i>
          <span className="hidden sm:inline">Lihat Live</span>
        </a>

        {/* Simpan Perubahan Button */}
        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="h-8 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-sm flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer border-0"
        >
          <i className={`fas ${isSaving ? "fa-spinner fa-spin" : "fa-save"} text-xs`}></i>
          <span>{isSaving ? "Menyimpan..." : "Simpan"}</span>
        </button>
      </div>
    </header>
  );
}
