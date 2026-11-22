import React, { useState, useEffect } from "react";
import {
  BLOCK_CATALOG,
  validateCanvasPageData,
  type CanvasPresetItem,
} from "@cmsmu/cms-api/modules/theme-builder/engine/schema";
import { renderBlockToHtml } from "@cmsmu/cms-api/modules/theme-builder/engine/renderer";
import {
  IconVisualMode,
  IconCodeMode,
  IconCheck,
} from "./BuilderIcons";
import { BuilderToolbar } from "./BuilderToolbar";
import { BuilderInspector } from "./BuilderInspector";
import { BuilderModals } from "./BuilderModals";

interface CmsMuCanvasAppProps {
  slug: string;
}

export default function CmsMuCanvasApp({ slug: initialSlug }: CmsMuCanvasAppProps) {
  const [currentSlug, setCurrentSlug] = useState<string>(initialSlug || "home");
  const [pagesList, setPagesList] = useState<Array<{ id: number; title: string; slug: string }>>([]);
  const [activeHomeSlug, setActiveHomeSlug] = useState<string>("home");
  const [isSettingHome, setIsSettingHome] = useState<boolean>(false);
  const [blocks, setBlocks] = useState<any[]>([]);
  const [selectedBlockIdx, setSelectedBlockIdx] = useState<number | null>(0);
  const [realPosts, setRealPosts] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [viewport, setViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [selectedLocale, setSelectedLocale] = useState<"id" | "en" | "ar">("id");
  const [toast, setToast] = useState<{ show: boolean; message: string; type: "success" | "error" | "info" }>({
    show: false,
    message: "",
    type: "success",
  });

  // 🎛️ Mode Editor: Visual Canvas vs Code JSON
  const [editorMode, setEditorMode] = useState<"visual" | "code">("visual");
  const [rawJsonText, setRawJsonText] = useState<string>("");
  const [jsonParseError, setJsonParseError] = useState<string | null>(null);

  // 🗂️ Modal & Template States
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [isPresetModalOpen, setIsPresetModalOpen] = useState<boolean>(false);
  const [isFeatureMenuOpen, setIsFeatureMenuOpen] = useState<boolean>(false);
  const [importTab, setImportTab] = useState<"file" | "paste">("file");
  const [importInputText, setImportInputText] = useState<string>("");
  const [importError, setImportError] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState<boolean>(false);

  const triggerToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast(prev => ({ ...prev, show: false })), 4000);
  };

  // Muat daftar halaman & data halaman aktif dari endpoint (100% HttpOnly Cookie Session)
  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      try {
        try {
          const pagesRes = await fetch(`/api/theme-editor/pages?t=${Date.now()}`, {
            credentials: "include",
          });
          if (pagesRes.status === 401) {
            const redirectTarget = `/admin/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`;
            window.location.replace(redirectTarget);
            return;
          }
          if (pagesRes.ok) {
            const pagesJson = await pagesRes.json();
            if (Array.isArray(pagesJson.data)) {
              setPagesList(pagesJson.data);
            }
            if (pagesJson.activeHomeSlug || pagesJson.homeSlug) {
              setActiveHomeSlug(pagesJson.activeHomeSlug || pagesJson.homeSlug);
            }
          }
        } catch (e) {
          console.warn("Gagal memuat daftar halaman:", e);
        }

        try {
          const postsRes = await fetch(`/api/posts?limit=9&t=${Date.now()}`, {
            credentials: "include",
          });
          if (postsRes.ok) {
            const postsData = await postsRes.json();
            if (Array.isArray(postsData)) {
              setRealPosts(postsData);
            }
          }
        } catch (e) {
          console.warn("Gagal fetch real posts untuk canvas preview:", e);
        }

        const res = await fetch(`/api/theme-editor/page?slug=${encodeURIComponent(currentSlug)}&t=${Date.now()}`, {
          credentials: "include",
        });

        if (res.status === 401) {
          const redirectTarget = `/admin/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`;
          window.location.replace(redirectTarget);
          return;
        }

        if (!res.ok && res.status !== 404) {
          const errJson = await res.json().catch(() => ({} as any));
          const errMsg =
            errJson?.error ||
            (res.status === 403
              ? "Akses ditolak atau plugin Visual Theme Editor belum aktif."
              : `Gagal memuat data halaman (HTTP ${res.status}).`);
          setLoadError(errMsg);
          triggerToast(errMsg, "error");
          return;
        }

        setLoadError(null);

        if (res.ok) {
          const result = await res.json();
          if (result.data && result.data.body) {
            try {
              const parsed = JSON.parse(result.data.body);
              if (Array.isArray(parsed.content)) {
                const normalized = parsed.content.map((blk: any) => {
                  const catalogItem = BLOCK_CATALOG[blk.type];
                  if (!catalogItem) return blk;
                  return {
                    ...blk,
                    props: {
                      ...catalogItem.defaultProps,
                      ...(blk.props || {}),
                    },
                  };
                });
                setBlocks(normalized);
                setSelectedBlockIdx(normalized.length > 0 ? 0 : null);
              }
            } catch (err) {
              console.error("Gagal parse canvas body:", err);
            }
          } else {
            setBlocks([]);
            setSelectedBlockIdx(null);
          }
        }
      } catch (err) {
        triggerToast("Gagal memuat data canvas", "error");
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [currentSlug]);

  useEffect(() => {
    const handleCloseMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("#studio-feature-dropdown-container")) {
        setIsFeatureMenuOpen(false);
      }
    };
    if (isFeatureMenuOpen) {
      window.addEventListener("click", handleCloseMenu);
    }
    return () => {
      window.removeEventListener("click", handleCloseMenu);
    };
  }, [isFeatureMenuOpen]);

  const handleSwitchPage = (newSlug: string) => {
    if (!newSlug || newSlug === currentSlug) return;
    setCurrentSlug(newSlug);
    const newUrl = `/theme-editor?slug=${encodeURIComponent(newSlug)}`;
    window.history.pushState({ slug: newSlug }, "", newUrl);
  };

  const handleSetAsHomepage = async () => {
    if (currentSlug === activeHomeSlug) return;
    setIsSettingHome(true);
    try {
      const res = await fetch("/api/theme-editor/set-homepage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({ slug: currentSlug }),
      });
      if (res.ok) {
        setActiveHomeSlug(currentSlug);
        triggerToast(`Halaman '${currentSlug}' kini aktif sebagai Beranda Utama (/)!`, "success");
      } else {
        const err = await res.json().catch(() => ({}));
        triggerToast(err.error || "Gagal mengatur halaman beranda", "error");
      }
    } catch (e: any) {
      triggerToast(e.message || "Gagal memproses permintaan", "error");
    } finally {
      setIsSettingHome(false);
    }
  };

  const handleSwitchToCode = () => {
    const exportData = {
      content: blocks,
      root: { props: { title: currentSlug } },
      zones: {},
    };
    setRawJsonText(JSON.stringify(exportData, null, 2));
    setJsonParseError(null);
    setEditorMode("code");
    triggerToast("Mode Code JSON aktif", "info");
  };

  const handleApplyCodeToVisual = (): boolean => {
    try {
      const validation = validateCanvasPageData(rawJsonText);
      if (!validation.valid || !validation.cleanData) {
        setJsonParseError(validation.error || "Format JSON tidak valid");
        triggerToast(validation.error || "Format JSON tidak valid", "error");
        return false;
      }
      const parsedContent = validation.cleanData.content;
      const normalized = parsedContent.map((blk: any) => {
        const catalogItem = BLOCK_CATALOG[blk.type];
        if (!catalogItem) return blk;
        return {
          ...blk,
          props: {
            ...catalogItem.defaultProps,
            ...(blk.props || {}),
          },
        };
      });
      setBlocks(normalized);
      setSelectedBlockIdx(normalized.length > 0 ? 0 : null);
      setEditorMode("visual");
      setJsonParseError(null);
      triggerToast("Blueprint JSON berhasil diterapkan ke Canvas!", "success");
      return true;
    } catch (err: any) {
      setJsonParseError(err.message);
      triggerToast("Gagal mem-parse JSON: " + err.message, "error");
      return false;
    }
  };

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(rawJsonText);
      setRawJsonText(JSON.stringify(parsed, null, 2));
      setJsonParseError(null);
      triggerToast("JSON berhasil dirapikan!", "success");
    } catch (err: any) {
      setJsonParseError(err.message);
      triggerToast("Gagal memformat: sintaks JSON masih salah", "error");
    }
  };

  const handleInsertBlockSnippet = (blockType: string) => {
    const catalog = BLOCK_CATALOG[blockType];
    if (!catalog) return;
    const snippetObj = {
      type: blockType,
      props: {
        id: `${blockType}-${Date.now()}`,
        ...catalog.defaultProps,
      },
    };
    try {
      let currentObj = JSON.parse(rawJsonText);
      if (!Array.isArray(currentObj.content)) {
        currentObj.content = [];
      }
      currentObj.content.push(snippetObj);
      setRawJsonText(JSON.stringify(currentObj, null, 2));
      setJsonParseError(null);
      triggerToast(`Blok '${catalog.name}' disisipkan ke JSON`, "info");
    } catch (err) {
      setRawJsonText(prev => prev + "\n\n" + JSON.stringify(snippetObj, null, 2));
      triggerToast(`Cuplikan '${catalog.name}' ditempel di akhir berkas`, "info");
    }
  };

  const handleSelectPreset = (preset: CanvasPresetItem) => {
    const rawContent = (preset as any).data?.content || (preset as any).content || [];
    const normalized = rawContent.map((blk: any) => {
      const catalogItem = BLOCK_CATALOG[blk.type];
      if (!catalogItem) return blk;
      return {
        ...blk,
        props: {
          ...catalogItem.defaultProps,
          ...(blk.props || {}),
        },
      };
    });
    setBlocks(normalized);
    setSelectedBlockIdx(normalized.length > 0 ? 0 : null);
    setIsPresetModalOpen(false);
    triggerToast(`Template '${preset.name}' berhasil dimuat!`, "success");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = event => {
      const content = event.target?.result as string;
      setImportInputText(content);
      setImportError(null);
    };
    reader.onerror = () => {
      setImportError("Gagal membaca berkas. Silakan coba lagi.");
    };
    reader.readAsText(file);
  };

  const handleApplyImport = () => {
    if (!importInputText.trim()) {
      setImportError("Teks atau berkas JSON tidak boleh kosong.");
      return;
    }
    const validation = validateCanvasPageData(importInputText);
    if (!validation.valid || !validation.cleanData) {
      setImportError(validation.error || "Format template JSON tidak valid.");
      return;
    }
    const normalized = validation.cleanData.content.map((blk: any) => {
      const catalogItem = BLOCK_CATALOG[blk.type];
      if (!catalogItem) return blk;
      return {
        ...blk,
        props: {
          ...catalogItem.defaultProps,
          ...(blk.props || {}),
        },
      };
    });
    setBlocks(normalized);
    setSelectedBlockIdx(normalized.length > 0 ? 0 : null);
    setIsImportModalOpen(false);
    setImportInputText("");
    setImportError(null);
    triggerToast("Template JSON berhasil diimpor ke Canvas!", "success");
  };

  const handleDownloadExportJson = () => {
    const exportData = {
      generator: "cmsMu Native Canvas Studio",
      exportedAt: new Date().toISOString(),
      slug: currentSlug,
      content: blocks,
      root: { props: { title: currentSlug } },
      zones: {},
    };
    const jsonStr = JSON.stringify(exportData, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cmsmu-template-${currentSlug}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    triggerToast("Berkas JSON berhasil diunduh!", "success");
  };

  const handleCopyExportJson = () => {
    const exportData = {
      content: blocks,
      root: { props: { title: currentSlug } },
      zones: {},
    };
    navigator.clipboard.writeText(JSON.stringify(exportData, null, 2));
    setCopySuccess(true);
    triggerToast("JSON berhasil disalin ke clipboard!", "success");
    setTimeout(() => setCopySuccess(false), 2500);
  };

  const handleSave = async () => {
    if (editorMode === "code") {
      const ok = handleApplyCodeToVisual();
      if (!ok) return;
    }

    setIsSaving(true);
    try {
      const payload = {
        slug: currentSlug,
        body: JSON.stringify({
          content: blocks,
          root: {},
          zones: {},
        }),
      };

      const res = await fetch("/api/theme-editor/page", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        triggerToast("Halaman berhasil disimpan & disinkronkan ke Live!", "success");
      } else {
        triggerToast("Gagal menyimpan halaman.", "error");
      }
    } catch (e) {
      triggerToast("Koneksi gagal saat menyimpan.", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddBlock = (type: string) => {
    const catalog = BLOCK_CATALOG[type];
    if (!catalog) return;
    const newBlock = {
      type,
      props: {
        id: `${type}-${Date.now()}`,
        ...catalog.defaultProps,
      },
    };
    setBlocks(prev => [...prev, newBlock]);
    setSelectedBlockIdx(blocks.length);
    triggerToast(`Blok '${catalog.name}' ditambahkan`, "info");
  };

  const handleMoveBlock = (idx: number, direction: "up" | "down") => {
    if (direction === "up" && idx === 0) return;
    if (direction === "down" && idx === blocks.length - 1) return;
    const targetIdx = direction === "up" ? idx - 1 : idx + 1;
    setBlocks(prev => {
      const copy = [...prev];
      const temp = copy[idx];
      copy[idx] = copy[targetIdx];
      copy[targetIdx] = temp;
      return copy;
    });
    setSelectedBlockIdx(targetIdx);
  };

  const handleDeleteBlock = (idx: number) => {
    setBlocks(prev => prev.filter((_, i) => i !== idx));
    setSelectedBlockIdx(null);
  };

  const handlePropChange = (field: string, val: any) => {
    if (selectedBlockIdx === null) return;
    setBlocks(prev => {
      const copy = [...prev];
      const target = copy[selectedBlockIdx];
      if (target) {
        copy[selectedBlockIdx] = {
          ...target,
          props: {
            ...target.props,
            [field]: val,
          },
        };
      }
      return copy;
    });
  };

  const selectedBlock = selectedBlockIdx !== null ? blocks[selectedBlockIdx] : null;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-900 text-slate-100 font-sans select-none">
      {/* 🔝 TOP NAVIGATION BAR */}
      <BuilderToolbar
        currentSlug={currentSlug}
        pagesList={pagesList}
        activeHomeSlug={activeHomeSlug}
        isSettingHome={isSettingHome}
        handleSwitchPage={handleSwitchPage}
        handleSetAsHomepage={handleSetAsHomepage}
        viewport={viewport}
        setViewport={setViewport}
        selectedLocale={selectedLocale}
        setSelectedLocale={setSelectedLocale}
        editorMode={editorMode}
        setEditorMode={setEditorMode}
        handleSwitchToCode={handleSwitchToCode}
        handleApplyCodeToVisual={handleApplyCodeToVisual}
        isFeatureMenuOpen={isFeatureMenuOpen}
        setIsFeatureMenuOpen={setIsFeatureMenuOpen}
        setIsPresetModalOpen={setIsPresetModalOpen}
        setIsImportModalOpen={setIsImportModalOpen}
        setIsExportModalOpen={setIsExportModalOpen}
        isSaving={isSaving}
        handleSave={handleSave}
      />

      {loadError && (
        <div className="bg-rose-950/95 border-b border-rose-700 px-4 py-2.5 text-xs text-rose-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <i className="fas fa-exclamation-triangle text-rose-400"></i>
            <span>{loadError}</span>
          </div>
          <a href="/admin#plugins" className="px-2.5 py-1 rounded bg-rose-700 hover:bg-rose-600 text-white font-semibold no-underline shrink-0">
            Kelola Plugins
          </a>
        </div>
      )}

      {/* 💻 MODE LIVE CODE JSON STUDIO */}
      {editorMode === "code" ? (
        <div className="flex flex-1 overflow-hidden relative z-0 isolate bg-slate-950">
          <aside className="w-64 bg-slate-950 border-r border-slate-800 flex flex-col shrink-0">
            <div className="p-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Kamus Blok cmsMu</span>
              <span className="text-[10px] text-cyan-400 font-mono">1-Click Insert</span>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {Object.keys(BLOCK_CATALOG).map(bType => {
                const b = BLOCK_CATALOG[bType];
                return (
                  <button
                    key={bType}
                    type="button"
                    onClick={() => handleInsertBlockSnippet(bType)}
                    className="w-full p-2.5 rounded-lg bg-slate-900/60 hover:bg-slate-900 border border-slate-800/80 hover:border-cyan-500/40 text-left transition-all cursor-pointer group flex items-center justify-between"
                    title={`Sisipkan cuplikan blok ${b.name} ke JSON`}
                  >
                    <div className="truncate">
                      <div className="text-xs font-semibold text-slate-200 group-hover:text-cyan-300 truncate">
                        {b.name}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">{bType}</div>
                    </div>
                    <i className="fas fa-plus text-[10px] text-slate-500 group-hover:text-cyan-400 shrink-0"></i>
                  </button>
                );
              })}
            </div>
          </aside>

          <main className="flex-1 flex flex-col overflow-hidden bg-slate-950">
            <div className="h-11 bg-slate-900 border-b border-slate-800 px-4 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono font-bold text-cyan-400 flex items-center gap-1.5">
                  <IconCodeMode className="w-3.5 h-3.5" />
                  Live JSON Blueprint Studio
                </span>
                {jsonParseError ? (
                  <span className="text-[11px] text-rose-400 font-medium flex items-center gap-1 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/20">
                    <i className="fas fa-times-circle text-[10px]"></i> Sintaks Invalid
                  </span>
                ) : (
                  <span className="text-[11px] text-emerald-400 font-medium flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                    <IconCheck className="w-3 h-3" /> Format Valid
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleFormatJson}
                  className="px-2.5 py-1 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Rapikan Indentasi Teks JSON"
                >
                  <i className="fas fa-align-left text-[10px]"></i>
                  <span>Format Indent</span>
                </button>
                <button
                  type="button"
                  onClick={handleApplyCodeToVisual}
                  className="px-3 py-1 text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white rounded-md shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                  title="Terapkan JSON dan kembali ke Visual Canvas"
                >
                  <IconVisualMode className="w-3.5 h-3.5" />
                  <span>Terapkan ke Visual</span>
                </button>
              </div>
            </div>

            {jsonParseError && (
              <div className="bg-rose-950/80 border-b border-rose-800/80 px-4 py-2 text-xs text-rose-200 flex items-center gap-2 shrink-0">
                <i className="fas fa-exclamation-triangle text-rose-400 text-sm"></i>
                <span className="font-mono">{jsonParseError}</span>
              </div>
            )}

            <div className="flex-1 relative overflow-hidden p-3 bg-slate-950">
              <textarea
                value={rawJsonText}
                onChange={e => {
                  setRawJsonText(e.target.value);
                  try {
                    JSON.parse(e.target.value);
                    setJsonParseError(null);
                  } catch (err: any) {
                    setJsonParseError(err.message);
                  }
                }}
                spellCheck={false}
                className="w-full h-full bg-slate-900/95 text-emerald-300 font-mono text-xs p-4 rounded-xl border border-slate-800 focus:outline-none focus:border-cyan-500/80 resize-none leading-relaxed shadow-inner"
                placeholder="Tempel atau ketik kode JSON blueprint halaman di sini..."
              />
            </div>
          </main>
        </div>
      ) : (
        /* WORKSPACE 3-PANEL LAYOUT */
        <div className="flex flex-1 overflow-hidden relative z-0 isolate">
          {/* 📦 PANEL KIRI: KATALOG BLOK & STRUKTUR HALAMAN */}
          <aside className="w-72 bg-slate-950 border-r border-slate-800 flex flex-col shrink-0">
            <div className="p-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Susunan Blok</span>
              <span className="text-[11px] font-mono text-slate-400">{blocks.length} blok</span>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {blocks.map((blk, idx) => (
                <div
                  key={blk.props?.id || idx}
                  onClick={() => setSelectedBlockIdx(idx)}
                  className={`p-2.5 rounded-lg border text-xs cursor-pointer flex items-center justify-between transition-all ${
                    selectedBlockIdx === idx
                      ? "bg-emerald-500/10 border-emerald-500/50 text-emerald-300 font-bold"
                      : "bg-slate-900/60 border-slate-800/80 text-slate-300 hover:bg-slate-900"
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <i className={`fas ${BLOCK_CATALOG[blk.type]?.icon || "fa-cube"} text-slate-400 text-[11px]`}></i>
                    <span className="truncate">{BLOCK_CATALOG[blk.type]?.name || blk.type}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => handleMoveBlock(idx, "up")}
                      disabled={idx === 0}
                      className="w-5 h-5 rounded hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center disabled:opacity-20 cursor-pointer"
                      title="Geser ke atas"
                    >
                      <i className="fas fa-chevron-up text-[10px]"></i>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveBlock(idx, "down")}
                      disabled={idx === blocks.length - 1}
                      className="w-5 h-5 rounded hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center disabled:opacity-20 cursor-pointer"
                      title="Geser ke bawah"
                    >
                      <i className="fas fa-chevron-down text-[10px]"></i>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteBlock(idx)}
                      className="w-5 h-5 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 flex items-center justify-center cursor-pointer"
                      title="Hapus blok"
                    >
                      <i className="fas fa-trash-alt text-[10px]"></i>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3 border-t border-slate-800 bg-slate-950">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-2">
                Tambah Blok Baru
              </span>
              <div className="grid grid-cols-1 gap-1.5 max-h-52 overflow-y-auto pr-1">
                {Object.keys(BLOCK_CATALOG).map(bType => {
                  const item = BLOCK_CATALOG[bType];
                  return (
                    <button
                      key={bType}
                      type="button"
                      onClick={() => handleAddBlock(bType)}
                      className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-850 border border-slate-800/80 hover:border-emerald-500/40 text-[11px] text-slate-200 hover:text-white text-left flex items-center justify-between transition-all cursor-pointer group"
                      title={`Tambah ${item.name}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-6 h-6 rounded bg-slate-800 group-hover:bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 transition-colors">
                          <i className={`fas ${item.icon} text-[10px]`}></i>
                        </div>
                        <span className="truncate font-medium">{item.name}</span>
                      </div>
                      <i className="fas fa-plus text-[10px] text-slate-500 group-hover:text-emerald-400 shrink-0"></i>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>

          {/* 🖥️ PANEL TENGAH: LIVE CANVAS PREVIEW */}
          <main className="flex-1 bg-slate-950 overflow-y-auto flex flex-col items-center p-6 relative scroll-smooth">
            <style dangerouslySetInnerHTML={{ __html: `
              .cmsmu-canvas-content {
                box-sizing: border-box;
                font-family: inherit;
                width: 100%;
              }
              .cmsmu-canvas-content * {
                box-sizing: border-box;
              }
              .cmsmu-canvas-content img {
                max-width: 100%;
              }
              .cmsmu-canvas-content header img {
                max-height: 44px !important;
                height: 44px !important;
                width: auto !important;
                object-fit: contain !important;
                display: block !important;
              }
              .cmsmu-canvas-content footer img {
                max-height: 32px !important;
                height: 32px !important;
                width: auto !important;
                object-fit: contain !important;
                display: block !important;
              }
              .cmsmu-canvas-content .cmsmu-header-outer {
                position: relative !important;
                top: 0 !important;
                z-index: 10 !important;
              }
              .cmsmu-canvas-content .cmsmu-fixed-spacer {
                display: none !important;
              }
              .cmsmu-viewport-mobile .cmsmu-nav-desktop {
                display: none !important;
              }
              .cmsmu-viewport-mobile .cmsmu-mobile-btn {
                display: inline-flex !important;
              }
            `}} />

            <div className="mb-3 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-[10px] text-slate-400 font-mono flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span>
                {viewport === "desktop" ? "Desktop (Full Width / 1024px+)" : viewport === "tablet" ? "Tablet Frame (768px)" : "Mobile Frame (375px)"}
              </span>
              <span className="text-slate-600">•</span>
              <span className="text-emerald-400 font-bold uppercase">{selectedLocale} ({selectedLocale === "ar" ? "RTL" : "LTR"})</span>
            </div>

            <div
              className={`transition-all duration-300 bg-white text-slate-900 shadow-2xl rounded-xl border border-slate-800 overflow-hidden flex flex-col h-fit ${
                viewport === "desktop" ? "w-full max-w-5xl" : viewport === "tablet" ? "w-[768px]" : "w-[375px] cmsmu-viewport-mobile"
              }`}
              dir={selectedLocale === "ar" ? "rtl" : "ltr"}
              style={selectedLocale === "ar" ? { fontFamily: "'Amiri', serif" } : undefined}
            >
              {isLoading ? (
                <div className="p-16 text-center text-slate-400">
                  <i className="fas fa-spinner fa-spin text-2xl text-emerald-600 mb-2"></i>
                  <p className="text-xs">Memuat canvas...</p>
                </div>
              ) : blocks.length === 0 ? (
                <div className="p-16 text-center text-slate-400 border-2 border-dashed border-slate-200 m-8 rounded-xl">
                  <i className="fas fa-layer-group text-4xl text-slate-300 mb-3 block"></i>
                  <h4 className="text-base font-bold text-slate-700">Halaman Masih Kosong</h4>
                  <p className="text-xs text-slate-500 mt-1">Pilih blok dari panel kiri untuk mulai menyusun halaman visual Anda.</p>
                </div>
              ) : (
                blocks.map((blk, idx) => {
                  const isSelected = selectedBlockIdx === idx;
                  const htmlMarkup = renderBlockToHtml(blk, { latestPosts: realPosts });
                  return (
                    <div
                      key={blk.props?.id || idx}
                      id={`canvas-block-${idx}`}
                      onClick={() => setSelectedBlockIdx(idx)}
                      className={`relative group cursor-pointer transition-all duration-200 ${
                        isSelected
                          ? "ring-4 ring-emerald-500 ring-offset-4 ring-offset-white z-20 shadow-2xl scale-[1.005]"
                          : "hover:ring-2 hover:ring-slate-300"
                      }`}
                    >
                      <div
                        className={`absolute top-2 left-2 z-20 px-2.5 py-1 rounded-md text-[10px] font-bold shadow-md transition-all flex items-center gap-1.5 ${
                          isSelected
                            ? "bg-emerald-600 text-white opacity-100 shadow-emerald-600/40"
                            : "bg-slate-900/80 text-white opacity-0 group-hover:opacity-100"
                        }`}
                      >
                        <i className={`fas ${BLOCK_CATALOG[blk.type]?.icon || "fa-cube"} text-[9px]`}></i>
                        <span>{BLOCK_CATALOG[blk.type]?.name || blk.type}</span>
                        {isSelected && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-800 text-[9px] uppercase tracking-wider font-mono">
                            Aktif
                          </span>
                        )}
                      </div>
                      <div className="cmsmu-canvas-content" dangerouslySetInnerHTML={{ __html: htmlMarkup }} />
                    </div>
                  );
                })
              )}
            </div>
          </main>

          {/* ⚙️ PANEL KANAN: DYNAMIC PROPERTY INSPECTOR */}
          <BuilderInspector
            selectedBlock={selectedBlock}
            selectedLocale={selectedLocale}
            handlePropChange={handlePropChange}
            blocksLength={blocks.length}
          />
        </div>
      )}

      {/* 📁 MODALS (IMPORT, EXPORT, PRESETS, TOAST) */}
      <BuilderModals
        currentSlug={currentSlug}
        blocks={blocks}
        isImportModalOpen={isImportModalOpen}
        setIsImportModalOpen={setIsImportModalOpen}
        importTab={importTab}
        setImportTab={setImportTab}
        importInputText={importInputText}
        setImportInputText={setImportInputText}
        importError={importError}
        setImportError={setImportError}
        handleFileUpload={handleFileUpload}
        handleApplyImport={handleApplyImport}
        isExportModalOpen={isExportModalOpen}
        setIsExportModalOpen={setIsExportModalOpen}
        copySuccess={copySuccess}
        handleCopyExportJson={handleCopyExportJson}
        handleDownloadExportJson={handleDownloadExportJson}
        isPresetModalOpen={isPresetModalOpen}
        setIsPresetModalOpen={setIsPresetModalOpen}
        handleSelectPreset={handleSelectPreset}
        toast={toast}
      />
    </div>
  );
}
