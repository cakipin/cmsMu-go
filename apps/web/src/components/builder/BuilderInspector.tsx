import React from "react";
import { BLOCK_CATALOG } from "@cmsmu/cms-api/modules/theme-builder/engine/schema";

export interface BuilderInspectorProps {
  selectedBlock: any | null;
  selectedLocale: "id" | "en" | "ar";
  handlePropChange: (key: string, value: any) => void;
  blocksLength: number;
}

export function BuilderInspector({
  selectedBlock,
  selectedLocale,
  handlePropChange,
}: BuilderInspectorProps) {
  const currentCatalogItem = selectedBlock ? BLOCK_CATALOG[selectedBlock.type] : null;

  return (
    <aside className="w-80 bg-slate-950 border-l border-slate-800 flex flex-col shrink-0 select-none overflow-hidden">
      {/* Inspector Header */}
      <div className="p-3 border-b border-slate-800 flex items-center justify-between bg-slate-950">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-xs">
            <i className={`fas ${currentCatalogItem?.icon || "fa-cube"}`}></i>
          </div>
          <div>
            <h3 className="text-xs font-bold text-white leading-tight">
              {currentCatalogItem?.name || "Blok Tidak Dipilih"}
            </h3>
            <span className="text-[10px] text-slate-500 font-mono">
              {selectedBlock?.type || "None"}
            </span>
          </div>
        </div>
      </div>

      {/* Fields List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!selectedBlock ? (
          <div className="p-6 text-center text-slate-500 text-xs">
            <i className="fas fa-mouse-pointer text-xl mb-2 opacity-30 block"></i>
            Pilih blok di canvas untuk mengatur properti dan styling.
          </div>
        ) : !currentCatalogItem?.fields ? (
          <div className="text-xs text-slate-500">
            Tidak ada opsi yang dapat diubah untuk blok ini.
          </div>
        ) : (
          Object.keys(currentCatalogItem.fields).map(fieldKey => {
            const field = currentCatalogItem.fields[fieldKey];
            const curVal =
              selectedBlock.props && selectedBlock.props[fieldKey] !== undefined
                ? selectedBlock.props[fieldKey]
                : (field as any).defaultValue !== undefined
                ? (field as any).defaultValue
                : (field as any).default !== undefined
                ? (field as any).default
                : "";

            return (
              <div key={fieldKey} className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor={`field-${fieldKey}`}
                    className="text-[11px] font-semibold text-slate-300 block"
                  >
                    {field.label || fieldKey}
                  </label>
                  {field.type === "textarea" && (
                    <span className="text-[10px] text-slate-500 uppercase">
                      {selectedLocale === "ar" ? "RTL (عربي)" : "Teks"}
                    </span>
                  )}
                </div>

                {field.type === "select" ? (
                  <select
                    id={`field-${fieldKey}`}
                    aria-label={field.label}
                    value={curVal}
                    onChange={e => handlePropChange(fieldKey, e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    {field.options?.map((opt: any) => (
                      <option
                        key={typeof opt === "string" ? opt : opt.value}
                        value={typeof opt === "string" ? opt : opt.value}
                      >
                        {typeof opt === "string" ? opt : opt.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === "textarea" ? (
                  <textarea
                    id={`field-${fieldKey}`}
                    aria-label={field.label}
                    rows={(field as any).rows || 3}
                    dir={selectedLocale === "ar" ? "rtl" : "ltr"}
                    value={curVal}
                    onChange={e => handlePropChange(fieldKey, e.target.value)}
                    className={`w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500 resize-none leading-relaxed ${
                      selectedLocale === "ar" ? "font-serif text-right" : "font-sans"
                    }`}
                  />
                ) : (field.type as string) === "boolean" ? (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      id={`field-${fieldKey}`}
                      role="switch"
                      aria-checked={!!curVal}
                      aria-label={field.label}
                      onClick={() => handlePropChange(fieldKey, !curVal)}
                      className={`w-10 h-6 rounded-full transition-colors relative cursor-pointer ${
                        curVal ? "bg-emerald-500" : "bg-slate-800"
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full bg-white absolute top-1 transition-transform ${
                          curVal ? "left-5" : "left-1"
                        }`}
                      />
                    </button>
                    <span className="text-xs text-slate-400">
                      {curVal ? "Aktif" : "Nonaktif"}
                    </span>
                  </div>
                ) : field.type === "color" ? (
                  <div className="flex items-center gap-2">
                    <input
                      id={`field-${fieldKey}`}
                      aria-label={field.label}
                      type="color"
                      value={curVal || "#10b981"}
                      onChange={e => handlePropChange(fieldKey, e.target.value)}
                      className="w-8 h-8 rounded-lg bg-transparent border-0 cursor-pointer p-0"
                    />
                    <input
                      aria-label={`${field.label} Text Hex`}
                      type="text"
                      value={curVal || ""}
                      onChange={e => handlePropChange(fieldKey, e.target.value)}
                      className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                ) : (field.type as string) === "radio-group" || (field.type as string) === "alignment" ? (
                  <div className="flex items-center bg-slate-900 p-1 rounded-lg border border-slate-800 gap-1">
                    {field.options?.map((opt: any) => {
                      const val = typeof opt === "string" ? opt : opt.value;
                      const lbl = typeof opt === "string" ? opt : opt.label;
                      const isSelected = curVal === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => handlePropChange(fieldKey, val)}
                          className={`flex-1 py-1 text-center rounded text-xs font-semibold cursor-pointer transition-all ${
                            isSelected
                              ? "bg-slate-800 text-emerald-400 font-bold border border-slate-700 shadow-xs"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <input
                    id={`field-${fieldKey}`}
                    aria-label={field.label}
                    type={field.type === "number" ? "number" : "text"}
                    dir={selectedLocale === "ar" && field.type !== "number" ? "rtl" : "ltr"}
                    value={curVal}
                    onChange={e =>
                      handlePropChange(
                        fieldKey,
                        field.type === "number" ? parseInt(e.target.value, 10) || 0 : e.target.value
                      )
                    }
                    className={`w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500 ${
                      selectedLocale === "ar" && field.type !== "number" ? "font-serif text-right" : "font-sans"
                    }`}
                  />
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
