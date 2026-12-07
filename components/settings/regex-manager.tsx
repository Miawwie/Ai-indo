"use client";

import { useState, useEffect, useRef, useContext, useCallback, useMemo } from "react";
import { Plus, Trash2, Download, Database, Play, Upload, ChevronLeft, AlertCircle, Maximize2, X, Replace, Copy, Check } from "lucide-react";
import {
    loadRegexes,
    saveRegexes,
    createRegexGroup,
    parseRegexFromJson,
    UNSUPPORTED_IMPORT_FORMAT,
} from "@/lib/settings-storage";
import type { RegexConfig, RegexRule } from "@/lib/settings-types";
import { testRegexRule } from "@/lib/llm-prompt-assembler";
import { MacroEngine } from "@/lib/macro-engine";
import { areTagsEqual, getTagProfileId, getTagsLabel, type TagProfile } from "@/lib/content-tag-utils";
import { buildCustomAppTagGroups, flattenTagGroups } from "@/lib/custom-app-tag-profiles";
import { CUSTOM_APPS_UPDATED_EVENT, loadInstalledCustomApps } from "@/lib/custom-app-storage";
import type { InstalledCustomApp } from "@/lib/custom-app-types";
import { SettingsContext } from "../phone-settings-app";
import { BottomSheet, ConfirmDialog, TextExpandModal } from "@/components/ui/modal";
import { SwipeActionRow, useSwipeActions } from "@/components/ui/swipe-actions";
import { notifyMascotPageContext } from "@/lib/mascot-events";

function copyTextToClipboard(text: string): void {
    const fallbackCopy = () => {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try { document.execCommand("copy"); } catch {}
        document.body.removeChild(ta);
    };
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(fallbackCopy);
    } else {
        fallbackCopy();
    }
}

/** 复制「起效后的代码」（正则替换结果）的小按钮：点击后短暂显示「已复制」。 */
function CopyCodeButton({ text, className }: { text: string; className?: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <button
            type="button"
            className={className}
            disabled={!text}
            title={text ? "Salin kode yang berlaku" : "Tidak ada konten untuk disalin"}
            onClick={(e) => {
                e.stopPropagation();
                copyTextToClipboard(text);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1200);
            }}
            style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                border: "1px solid var(--c-panel-border)",
                background: "var(--c-card)",
                borderRadius: 8,
                padding: "2px 8px",
                cursor: text ? "pointer" : "not-allowed",
                color: "var(--c-icon)",
                opacity: text ? 1 : 0.4,
                flexShrink: 0,
            }}
        >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span className="ts-11">{copied ? "Disalin" : "menyalin"}</span>
        </button>
    );
}

/** 从 ```html 围栏里提取真正的 HTML 文档（渲染预览用）。 */
function extractHtmlForPreview(text: string): string {
    const m = text.match(/```html\s*\n([\s\S]*?)```/);
    return m ? m[1].trim() : text.trim();
}

/**
 * 渲染预览 iframe：与聊天里真正的 HTML 卡片同机制（iframe + 脚本可执行 + 高度自适应）。
 * 之前的预览用 dangerouslySetInnerHTML 直接把 HTML 塞进当前文档：
 * <style> 会生效、<script> 永不执行，导致带脚本的卡片只显示空壳、文字全丢。
 */
function HtmlPreviewFrame({ html }: { html: string }) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(360);
    const srcDoc = useMemo(() => {
        const action = `document.addEventListener("click",function(e){var t=e.target.closest("[data-action]");if(t){e.preventDefault();window.parent.postMessage({type:"_chat_action",text:t.getAttribute("data-action")},"*")}},true);`;
        const resize = `
            var n=0;
            var send=function(){
                if(n>=12)return;
                n++;
                var b=document.body;
                if(!b)return;
                var h=Math.max(Math.ceil(b.getBoundingClientRect().height),b.scrollHeight||0,80);
                window.parent.postMessage({type:"_chat_inline_html_resize",h:h},"*");
            };
            window.addEventListener("load",send);
            if(window.ResizeObserver&&document.body){new ResizeObserver(function(){n=0;send();}).observe(document.body);}
            document.addEventListener("toggle",function(){n=0;setTimeout(send,50);},true);
            setTimeout(send,300);
            setTimeout(send,1200);
            setTimeout(send,2500);`;
        const inject = `<script>(function(){${action}${resize}})();<\/script>`;
        let h = html;
        if (h.includes("</body>")) h = h.replace("</body>", inject + "</body>");
        else h = h + inject;
        return h;
    }, [html]);

    useEffect(() => {
        setHeight(360);
    }, [srcDoc]);

    useEffect(() => {
        const handler = (e: MessageEvent) => {
            if (!e.data || typeof e.data !== "object") return;
            if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
            if (e.data.type === "_chat_inline_html_resize" && typeof e.data.h === "number") {
                setHeight(Math.max(80, Math.ceil(e.data.h)));
            }
        };
        window.addEventListener("message", handler);
        return () => window.removeEventListener("message", handler);
    }, []);

    return (
        <iframe
            ref={iframeRef}
            srcDoc={srcDoc}
            title="Pratinjau rendering regex"
            // 与聊天卡片同规格的沙箱：脚本可跑但跨源隔离——正则组可从别人处导入，
            // 预览内容不可信，不加 sandbox 会让脚本摸到主应用的 localStorage/IndexedDB
            sandbox="allow-scripts"
            style={{ width: "100%", height, border: "none", borderRadius: 12, background: "transparent" }}
        />
    );
}

function getRuleTags(rule: Pick<RegexRule, "tags">): string[] {
    return rule.tags && rule.tags.length > 0 ? [...rule.tags] : [];
}

const BASE_REGEX_SCOPE_TAG_PROFILES = [
    { id: "chat", label: "mengobrol", tags: ["chat", "text"] },
    { id: "group_chat", label: "obrolan grup", tags: ["group_chat", "text"] },
    { id: "story", label: "Cerita", tags: ["story"] },
    { id: "offline", label: "Offline", tags: ["offline"] },
];

const DEFAULT_REGEX_TAGS = BASE_REGEX_SCOPE_TAG_PROFILES[0].tags;

function migrateLegacyRuleTags(tags: string[]): string[] {
    if (areTagsEqual(tags, ["chat"])) return ["chat", "text"];
    if (areTagsEqual(tags, ["group_chat"])) return ["group_chat", "text"];
    return tags;
}

function normalizeRuleScope(rule: RegexRule): RegexRule {
    const tags = migrateLegacyRuleTags(getRuleTags(rule));
    if (tags.length === 0) return rule.tags === undefined ? rule : { ...rule, tags: undefined };
    return areTagsEqual(tags, getRuleTags(rule)) ? rule : { ...rule, tags };
}

function normalizeGroupScope(group: RegexConfig): RegexConfig {
    return {
        ...group,
        rules: (group.rules || []).map(normalizeRuleScope),
    };
}

function getRuleTagProfileId(rule: Pick<RegexRule, "tags">, profiles: TagProfile[]): string {
    return getTagProfileId(getRuleTags(rule), profiles);
}

function getRuleTagsLabel(rule: Pick<RegexRule, "tags">, profiles: TagProfile[]): string {
    return getTagsLabel(getRuleTags(rule), profiles);
}

function getRuleRawTagsLabel(rule: Pick<RegexRule, "tags">): string {
    const tags = getRuleTags(rule);
    return tags.length > 0 ? tags.join(" · ") : "Umum";
}

function setRuleTags(tags: string[]): Partial<RegexRule> {
    return {
        tags: tags.length > 0 ? tags : undefined,
    };
}

export function RegexManager({ isActive = true }: { isActive?: boolean } = {}) {
    const [groups, setGroups] = useState<RegexConfig[]>([]);
    const [activeGroupId, setActiveGroupId] = useState<string>("");
    const [viewMode, setViewMode] = useState<"list" | "detail">("list");
    const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
    const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<{ type: 'group' | 'rule', id: string } | null>(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [testingRuleId, setTestingRuleId] = useState<string | null>(null);
    const [testInput, setTestInput] = useState("Masukkan teks pengujian di sini...");
    const [expandTarget, setExpandTarget] = useState<{ ruleId: string; field: "findRegex" | "replaceString" } | null>(null);
    const [previewHtml, setPreviewHtml] = useState<string | null>(null);
    const [groupTestOpen, setGroupTestOpen] = useState(false);
    const [groupTestInput, setGroupTestInput] = useState("");
    const [groupTestExpandStep, setGroupTestExpandStep] = useState<number | null>(null);
    const [importError, setImportError] = useState<string | null>(null);
    const [customApps, setCustomApps] = useState<InstalledCustomApp[]>([]);

    const fileInputRef = useRef<HTMLInputElement>(null);

    const { setSubpageTitle, setOverrideBack, setSubpageRightAction } = useContext(SettingsContext);

    // Initial load
    useEffect(() => {
        const loaded = loadRegexes().map(normalizeGroupScope);
        if (loaded.length > 0) {
            setGroups(loaded);
            setActiveGroupId(loaded[0]?.id || "");
            saveRegexes(loaded);
        }
        setCustomApps(loadInstalledCustomApps());
        setIsLoaded(true);
    }, []);

    useEffect(() => {
        const refreshCustomApps = () => setCustomApps(loadInstalledCustomApps());
        const refreshRegexes = () => {
            const loaded = loadRegexes().map(normalizeGroupScope);
            setGroups(loaded);
            setActiveGroupId(current => current && loaded.some(group => group.id === current) ? current : loaded[0]?.id || "");
        };
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
        window.addEventListener("settings-regexes-updated", refreshRegexes);
        return () => {
            window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
            window.removeEventListener("settings-regexes-updated", refreshRegexes);
        };
    }, []);

    const regexScopeTagProfiles = useMemo(() => [
        ...BASE_REGEX_SCOPE_TAG_PROFILES,
        ...flattenTagGroups(buildCustomAppTagGroups(customApps, { regexes: groups })),
    ], [customApps, groups]);

    // Push mascot context only when this tab is active
    useEffect(() => {
        if (!isLoaded || !isActive) return;
        const activeGroup = groups.find(g => g.id === activeGroupId);
        const rulesSummary = activeGroup
            ? (activeGroup.rules || []).map(r => `${r.disabled ? "❌" : "✅"} ${r.scriptName}`).join(", ")
            : "";
        notifyMascotPageContext({
            page: "regex",
            mode: "editing",
            label: activeGroup ? `Edit Regex · ${activeGroup.name}` : "Edit Regex",
            fields: activeGroup ? {
                groupId: activeGroup.id,
                groupName: activeGroup.name,
                ruleCount: String(activeGroup.rules?.length || 0),
                rules: rulesSummary,
            } : {},
        });
        return () => {
            notifyMascotPageContext({ page: "desktop", mode: "idle", label: "Beranda", fields: {} });
        };
    }, [isLoaded, isActive, activeGroupId, groups]);

    const persist = useCallback((newGroups: RegexConfig[]) => {
        setGroups(newGroups);
        saveRegexes(newGroups);
    }, []);

    const rxContainerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (viewMode === "detail" && activeGroupId) {
            setOverrideBack(() => () => setViewMode("list"));
            const target = groups.find(g => g.id === activeGroupId);
            setSubpageTitle(target?.name || "Detail Grup Regex");
        } else {
            setOverrideBack(null);
            setSubpageTitle(null);
        }
    }, [viewMode, activeGroupId, groups, setOverrideBack, setSubpageTitle]);

    useEffect(() => {
        const scrollParent = rxContainerRef.current?.closest(".page-body");
        if (scrollParent) scrollParent.scrollTop = 0;
    }, [viewMode, activeGroupId]);

    // --- Group Level Operations ---
    const addGroup = useCallback(() => {
        const newGroup = createRegexGroup("Grup Regex Baru");
        persist([newGroup, ...groups]);
        setActiveGroupId(newGroup.id);
        setViewMode("detail");
    }, [groups, persist]);

    useEffect(() => {
        if (viewMode !== "list") {
            setSubpageRightAction("regex", null);
            return;
        }
        setSubpageRightAction("regex",
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-gray-800 shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Upload size={15} strokeWidth={1.8} />
                    <span>Impor Regex</span>
                </button>
                <button
                    type="button"
                    onClick={addGroup}
                    className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Plus size={15} strokeWidth={1.8} />
                    <span>Regex Baru</span>
                </button>
            </div>
        );
        return () => setSubpageRightAction("regex", null);
    }, [addGroup, setSubpageRightAction, viewMode]);

    const updateGroup = (id: string, updates: Partial<RegexConfig>) => {
        persist(groups.map(g => g.id === id ? { ...g, ...updates, updatedAt: Date.now() } : g));
    };

    const removeGroup = (id: string) => {
        const remaining = groups.filter(g => g.id !== id);
        persist(remaining);
        setViewMode("list");
        if (remaining.length > 0) {
            setActiveGroupId(remaining[0].id);
        } else {
            setActiveGroupId("");
        }
    };

    const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const text = event.target?.result as string;
                const fallbackName = file.name.replace(/\.json$/i, "") || "Grup Regex Impor";
                const parsed = parseRegexFromJson(text, fallbackName);
                if (parsed) {
                    const scoped = normalizeGroupScope(parsed);
                    persist([scoped, ...groups]);
                    setActiveGroupId(scoped.id);
                } else {
                    setImportError("Gagal mengurai file regex, format salah.");
                }
            } catch (e) {
                if (e instanceof Error && e.message === UNSUPPORTED_IMPORT_FORMAT) {
                    setImportError("Format regex tersebut tidak didukung");
                } else {
                    setImportError("Gagal mengurai file regex, format salah.");
                }
            }
        };
        reader.readAsText(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handleExport = async (group: RegexConfig) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const exportData = { name: group.name, description: group.description, rules: group.rules };
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${group.name || "regex_group"}.json`);
    };

    // --- Rule Level Operations ---
    const activeGroup = groups.find(g => g.id === activeGroupId);

    const visibleRules = activeGroup?.rules || [];

    // ── 规则左滑操作（微信式：左滑露出「新增/删除」） ──
    const swipe = useSwipeActions();

    const makeNewRule = (): RegexRule => ({
        id: `regex-rule-${Date.now()}`,
        scriptName: "Aturan Regex Baru",
        findRegex: "",
        replaceString: "",
        disabled: false,
        placement: [1],
        tags: [...DEFAULT_REGEX_TAGS],
    });

    const addRule = () => {
        if (!activeGroup) return;
        const newRule = makeNewRule();
        updateGroup(activeGroup.id, { rules: [newRule, ...(activeGroup.rules || [])] });
        setEditingRuleId(newRule.id);
    };

    const insertRuleAfter = (afterId: string) => {
        if (!activeGroup) return;
        const newRule = makeNewRule();
        const rules = [...(activeGroup.rules || [])];
        const idx = rules.findIndex(r => r.id === afterId);
        if (idx >= 0) rules.splice(idx + 1, 0, newRule);
        else rules.push(newRule);
        updateGroup(activeGroup.id, { rules });
        swipe.close();
        setEditingRuleId(newRule.id);
        window.setTimeout(() => {
            rxContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(newRule.id)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    // ── 规则级导入/导出（左滑「替换/导出」+ 底部「添加条目」菜单） ──
    const [addRuleMenuOpen, setAddRuleMenuOpen] = useState(false);
    const ruleFileInputRef = useRef<HTMLInputElement>(null);
    const ruleImportModeRef = useRef<{ mode: "append" } | { mode: "replace"; id: string } | null>(null);

    const sanitizeRuleImport = (raw: unknown, fallbackId: string): RegexRule | null => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const obj = raw as Record<string, unknown>;
        if (typeof obj.findRegex !== "string" && typeof obj.scriptName !== "string") return null;
        const placement = Array.isArray(obj.placement)
            ? obj.placement.filter((v): v is number => typeof v === "number")
            : [];
        const rule: RegexRule = {
            id: fallbackId,
            scriptName: typeof obj.scriptName === "string" ? obj.scriptName : "Aturan Impor",
            findRegex: typeof obj.findRegex === "string" ? obj.findRegex : "",
            replaceString: typeof obj.replaceString === "string" ? obj.replaceString : "",
            disabled: !!obj.disabled,
            placement: placement.length > 0 ? placement : [1],
        };
        if (Array.isArray(obj.tags)) rule.tags = obj.tags.filter((t): t is string => typeof t === "string");
        if (Array.isArray(obj.trimStrings)) rule.trimStrings = obj.trimStrings.filter((t): t is string => typeof t === "string");
        if (typeof obj.markdownOnly === "boolean") rule.markdownOnly = obj.markdownOnly;
        if (typeof obj.promptOnly === "boolean") rule.promptOnly = obj.promptOnly;
        if (typeof obj.runOnEdit === "boolean") rule.runOnEdit = obj.runOnEdit;
        if (typeof obj.historyOnly === "boolean") rule.historyOnly = obj.historyOnly;
        if (typeof obj.substituteRegex === "number") rule.substituteRegex = obj.substituteRegex;
        if (typeof obj.minDepth === "number") rule.minDepth = obj.minDepth;
        if (typeof obj.maxDepth === "number") rule.maxDepth = obj.maxDepth;
        return normalizeRuleScope(rule);
    };

    const appendImportedRules = (group: RegexConfig, raws: unknown[]) => {
        const base = Date.now();
        const appended = raws
            .map((raw, i) => sanitizeRuleImport(raw, `regex-rule-${base + i}`))
            .filter((rule): rule is RegexRule => !!rule);
        if (appended.length === 0) {
            setImportError("Tidak ada konten aturan yang dapat dikenali dalam JSON.");
            return;
        }
        updateGroup(group.id, { rules: [...(group.rules || []), ...appended] });
        if (appended.length === 1) setEditingRuleId(appended[0].id);
        window.setTimeout(() => {
            rxContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(appended[0].id)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    const replaceImportedRule = (group: RegexConfig, targetId: string, raw: unknown) => {
        const sanitized = sanitizeRuleImport(raw, targetId);
        if (!sanitized) {
            setImportError("Tidak ada konten aturan yang dapat dikenali dalam JSON.");
            return;
        }
        // 保留原 id，只替换内容
        const finalRule = { ...sanitized, id: targetId };
        updateGroup(group.id, { rules: (group.rules || []).map(r => r.id === targetId ? finalRule : r) });
    };

    const exportRule = async (rule: RegexRule) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(rule, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${rule.scriptName || "regex-rule"}.json`);
    };

    const handleRuleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        const mode = ruleImportModeRef.current;
        ruleImportModeRef.current = null;
        if (ruleFileInputRef.current) ruleFileInputRef.current.value = "";
        if (!file || !mode) return;
        const reader = new FileReader();
        reader.onload = (event) => {
            const group = groups.find(g => g.id === activeGroupId);
            if (!group) return;
            try {
                const parsed = JSON.parse(event.target?.result as string);
                const items = Array.isArray(parsed) ? parsed : [parsed];
                if (mode.mode === "replace") replaceImportedRule(group, mode.id, items[0]);
                else appendImportedRules(group, items);
            } catch {
                setImportError("Gagal mengurai file aturan, format salah.");
            }
        };
        reader.readAsText(file);
    };

    const updateRule = (id: string, updates: Partial<RegexRule>) => {
        if (!activeGroup) return;
        const newRules = activeGroup.rules.map(r => r.id === id ? { ...r, ...updates } : r);
        updateGroup(activeGroup.id, { rules: newRules });
    };

    const removeRule = (id: string) => {
        if (!activeGroup) return;
        updateGroup(activeGroup.id, { rules: activeGroup.rules.filter(r => r.id !== id) });
        if (editingRuleId === id) setEditingRuleId(null);
        if (testingRuleId === id) setTestingRuleId(null);
    };

    // Run a single regex rule against test input (delegates to the production engine)
    function runTestRegex(rule: RegexRule, input: string): { output: string; matchCount: number; error?: string } {
        return testRegexRule(rule, input);
    }

    if (!isLoaded) return null;

    return (
        <div ref={rxContainerRef} className="flex flex-col gap-5 h-full">
            <input type="file" accept=".json" className="hidden" ref={fileInputRef} onChange={handleImport} />
            <input type="file" accept=".json" className="hidden" ref={ruleFileInputRef} onChange={handleRuleImportFile} />
            {viewMode === "list" ? (
                <>
                    <div className="flex items-center">
                        <h2 className="m-0 mx-2 ts-28 font-bold italic leading-none text-black">Regex</h2>
                    </div>

                    {groups.length === 0 ? (
                        <div className="ui-empty mt-2">
                            <div className="ui-icon-circle">
                                <Database size={24} />
                            </div>
                            <span className="menu-label font-semibold">Tidak ada grup regex</span>
                            <span className="menu-desc max-w-[240px]">
                                Regex digunakan untuk penggantian teks tingkat lanjut dan pemrosesan format saat mengirim ke atau menerima balasan dari AI.
                            </span>
                            <button onClick={addGroup} className="ui-btn ui-btn-primary mt-2">
                                <Plus size={16} /> Grup Regex Baru
                            </button>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {groups.map(group => (
                                <div
                                    key={group.id}
                                    className="ui-config-card min-w-0 cursor-pointer"
                                    style={{ minHeight: "84px", padding: "16px", justifyContent: "space-between" }}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`Sunting ${group.name || "Grup Regex"}`}
                                    onClick={() => { setActiveGroupId(group.id); setViewMode("detail"); }}
                                    onKeyDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        if (event.key === "Enter" || event.key === " ") {
                                            event.preventDefault();
                                            setActiveGroupId(group.id);
                                            setViewMode("detail");
                                        }
                                    }}
                                >
                                    <div className="min-w-0 flex flex-col gap-1.5">
                                        <div className="min-w-0 flex items-center gap-[6px]">
                                            <Database size={16} className="shrink-0" />
                                            <span className="truncate text-[calc(14.4px*var(--app-text-scale,1))] font-bold leading-tight text-[var(--c-text-title)]">{group.name}</span>
                                        </div>
                                        <span className="menu-desc truncate">{group.description || `${group.rules?.length || 0} aturan`}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="menu-desc ts-12">Aturan {group.rules?.length || 0}</span>
                                        <ChevronLeft size={16} className="opacity-40" style={{ transform: "rotate(180deg)" }} />
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            ) : (
                <>
                    {activeGroup && (
                        <div className="flex flex-col gap-4 pb-6">
                            <div className="flex justify-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleExport(activeGroup)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[20px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95"
                                >
                                    <Download size={15} strokeWidth={1.8} />
                                    <span>Ekspor Regex</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTarget({ type: 'group', id: activeGroup.id })}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-[var(--c-danger)] shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95"
                                >
                                    <Trash2 size={15} strokeWidth={1.8} />
                                    <span>Hapus Regex</span>
                                </button>
                            </div>

                            <h2 className="mx-2 mb-0 mt-2 ts-20 font-bold leading-none text-black">Regex Info</h2>
                            <div className="ui-entry-card" style={{ cursor: "default" }}>
                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 font-semibold ml-1">Nama Grup Regex</label>
                                    <input
                                        type="text"
                                        value={activeGroup.name}
                                        onChange={(e) => updateGroup(activeGroup.id, { name: e.target.value })}
                                        placeholder="Nama Grup Regex..."
                                        className="ui-input font-medium"
                                    />
                                </div>

                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 font-semibold ml-1">Deskripsi Singkat</label>
                                    <textarea
                                        value={activeGroup.description || ""}
                                        onChange={(e) => updateGroup(activeGroup.id, { description: e.target.value })}
                                        placeholder="Deskripsi singkat..."
                                        rows={2}
                                        className="ui-textarea resize-none"
                                    />
                                </div>
                            </div>

                            <div className="flex flex-col gap-4 mt-2">
                            <h2 className="mx-2 mb-0 mt-2 ts-20 font-bold leading-none text-black">Regex Rules ({activeGroup.rules?.length || 0})</h2>

                            <button
                                className="ui-btn ui-btn-outline w-full ts-13"
                                onClick={() => setGroupTestOpen(!groupTestOpen)}
                            >
                                <Play size={14} fill="currentColor" /> {groupTestOpen ? "Tutup Uji Grup" : "Uji Grup"}
                            </button>

                            {groupTestOpen && activeGroup && (() => {
                                let groupOutput = groupTestInput;
                                const steps: { name: string; output: string; changed: boolean; skipped?: string }[] = [];
                                for (const rule of activeGroup.rules) {
                                    if (rule.disabled) { steps.push({ name: rule.scriptName, output: groupOutput, changed: false, skipped: "Dinonaktifkan" }); continue; }
                                    if (!rule.placement?.includes(2)) { steps.push({ name: rule.scriptName, output: groupOutput, changed: false, skipped: `Posisi= ${JSON.stringify(rule.placement)}` }); continue; }
                                    if (rule.promptOnly) { steps.push({ name: rule.scriptName, output: groupOutput, changed: false, skipped: "Hanya Prompt" }); continue; }
                                    const before = groupOutput;
                                    try {
                                        const { output } = testRegexRule(rule, groupOutput);
                                        groupOutput = output;
                                    } catch { /* skip */ }
                                    steps.push({ name: rule.scriptName, output: groupOutput, changed: groupOutput !== before });
                                }
                                return (
                                    <div className="ui-entry-card flex flex-col gap-3" data-active="true" style={{ gap: 12 }}>
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc">Uji Input (Tempel balasan AI yang lengkap)</label>
                                            <textarea
                                                value={groupTestInput}
                                                onChange={(e) => { setGroupTestInput(e.target.value); setGroupTestExpandStep(null); }}
                                                placeholder="Tempel teks balasan asli AI di sini..."
                                                rows={5}
                                                className="ui-textarea ts-13"
                                            />
                                        </div>
                                        {groupTestInput.trim() && (
                                            <>
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc">Langkah Eksekusi ({" "}{steps.filter(s => !s.skipped).length} aturan dieksekusi,{" "}{steps.filter(s => s.skipped).length} dilewati)</label>
                                                    <div className="flex flex-col gap-1">
                                                        {steps.map((step, i) => (
                                                            <div key={i}>
                                                                <button
                                                                    onClick={() => setGroupTestExpandStep(groupTestExpandStep === i ? null : i)}
                                                                    className="flex items-center gap-2 ts-12 w-full bg-transparent border-none text-left cursor-pointer p-0"
                                                                    style={{ padding: "4px 0", borderBottom: "1px solid var(--c-panel-border)" }}
                                                                >
                                                                    <span className="ui-tag" data-variant={step.skipped ? "muted" : step.changed ? "success" : "muted"} style={{ minWidth: 24, textAlign: "center", fontSize: "calc(11px*var(--app-text-scale,1))" }}>
                                                                        {step.skipped ? "Lewati" : step.changed ? "Ubah" : "—"}
                                                                    </span>
                                                                    <span className="menu-label ts-12 truncate flex-1">{step.name}</span>
                                                                    {step.skipped && <span className="ts-11" style={{ color: "var(--c-icon)", opacity: 0.6 }}>{step.skipped}</span>}
                                                                </button>
                                                                {groupTestExpandStep === i && !step.skipped && (
                                                                    <div className="flex flex-col gap-1" style={{ margin: "4px 0 8px" }}>
                                                                        <div className="flex items-center justify-end">
                                                                            <CopyCodeButton text={step.output} />
                                                                        </div>
                                                                        <div className="ui-code-block" style={{ maxHeight: 200, overflow: "auto", whiteSpace: "pre-wrap", fontSize: "calc(12px*var(--app-text-scale,1))" }}>
                                                                            {step.output || <span className="menu-desc !mt-0">(batal)</span>}
                                                                        </div>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-1">
                                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                                        <label className="menu-desc !mt-0">Output Akhir</label>
                                                        <CopyCodeButton text={groupOutput} />
                                                    </div>
                                                    <div className="ui-code-block" style={{ maxHeight: 300, overflow: "auto", whiteSpace: "pre-wrap", fontSize: "calc(13px*var(--app-text-scale,1))" }}>
                                                        {groupOutput || <span className="menu-desc !mt-0">(batal)</span>}
                                                    </div>
                                                </div>
                                                {/<[a-z][\s\S]*?>/i.test(groupOutput) && (
                                                    <button
                                                        className="ui-btn ui-btn-outline self-end ts-13"
                                                        onClick={() => setPreviewHtml(groupOutput)}
                                                    >
                                                        <Maximize2 size={14} /> Pratinjau Render
                                                    </button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                );
                            })()}

                            <div className="flex flex-col gap-2">
                                {visibleRules.length === 0 ? (
                                    <div className="menu-desc text-center mt-10 ts-14">
                                        Tidak ada aturan regex terkait yang ditemukan
                                    </div>
                                ) : (
                                    visibleRules.map(rule => {
                                        const isEditing = editingRuleId === rule.id;

                                        return (
                                            <SwipeActionRow
                                                key={rule.id}
                                                controller={swipe}
                                                id={rule.id}
                                                disabled={isEditing}
                                                actions={
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="insert"
                                                            onClick={() => insertRuleAfter(rule.id)}
                                                        >
                                                            <Plus size={18} strokeWidth={2} />
                                                            <span>Tambah</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="replace"
                                                            onClick={() => {
                                                                ruleImportModeRef.current = { mode: "replace", id: rule.id };
                                                                ruleFileInputRef.current?.click();
                                                                swipe.close();
                                                            }}
                                                        >
                                                            <Replace size={18} strokeWidth={2} />
                                                            <span>mengganti</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="export"
                                                            onClick={() => {
                                                                exportRule(rule);
                                                                swipe.close();
                                                            }}
                                                        >
                                                            <Download size={18} strokeWidth={2} />
                                                            <span>Ekspor</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="delete"
                                                            onClick={() => {
                                                                setConfirmDeleteTarget({ type: 'rule', id: rule.id });
                                                                swipe.close();
                                                            }}
                                                        >
                                                            <Trash2 size={18} strokeWidth={2} />
                                                            <span>Hapus</span>
                                                        </button>
                                                    </>
                                                }
                                            >
                                            <div
                                                className="ui-entry-card"
                                                data-active={isEditing ? "true" : undefined}
                                                data-disabled={rule.disabled && !isEditing ? "true" : undefined}
                                                style={{ gap: isEditing ? 12 : 0 }}
                                            >
                                                <div className="flex justify-between items-start">
                                                    <button
                                                        onClick={() => {
                                                            if (swipe.consumeClickSuppression()) return;
                                                            if (swipe.openId || swipe.swipingId) {
                                                                swipe.close();
                                                                return;
                                                            }
                                                            setEditingRuleId(isEditing ? null : rule.id);
                                                        }}
                                                        className="flex gap-3 flex-1 bg-none border-none text-left cursor-pointer p-0"
                                                    >
                                                        <div className="mt-0.5 ui-entry-icon">
                                                            <Database size={20} />
                                                        </div>
                                                        <div className="flex flex-col gap-1 flex-1">
                                                            <span className="menu-label font-semibold break-all ts-15">
                                                                {rule.scriptName || "(Aturan Tanpa Nama)"}
                                                            </span>
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className="ui-tag" data-variant="muted">
                                                                    <span className="font-mono overflow-hidden text-ellipsis whitespace-nowrap max-w-[160px] inline-block align-bottom">{rule.findRegex || "Tidak ada regex yang cocok"}</span>
                                                                </span>
                                                                <span className="ui-status-tag" data-variant={getRuleTags(rule).length > 0 ? "success" : undefined}>
                                                                    {getRuleTagsLabel(rule, regexScopeTagProfiles)}
                                                                </span>
                                                                {rule.disabled && <span className="ui-status-tag">Dinonaktifkan</span>}
                                                            </div>
                                                        </div>
                                                    </button>

                                                    <div className="flex gap-3 ml-3 shrink-0 items-center">
                                                        <label
                                                            className="ui-mini-toggle"
                                                            onClick={(e) => e.stopPropagation()}
                                                            title={rule.disabled ? "Dinonaktifkan (Klik untuk mengaktifkan)" : "Diaktifkan (Klik untuk menonaktifkan)"}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={!rule.disabled}
                                                                onChange={(e) => updateRule(rule.id, { disabled: !e.target.checked })}
                                                                className="ui-mini-toggle-track"
                                                            />
                                                            <span className="ui-mini-toggle-thumb" />
                                                        </label>
                                                    </div>
                                                </div>

                                                {isEditing && (
                                                    <div className="ui-entry-separator flex flex-col gap-3">
                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Nama Aturan (Script Name)</label>
                                                            <input
                                                                type="text"
                                                                value={rule.scriptName}
                                                                onChange={(e) => updateRule(rule.id, { scriptName: e.target.value })}
                                                                placeholder="Contoh: Blokir iklan"
                                                                className="ui-input ts-14 font-medium"
                                                            />
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Konten yang Cocok (Find Regex)</label>
                                                            <div className="relative">
                                                                <textarea
                                                                    value={rule.findRegex}
                                                                    onChange={(e) => updateRule(rule.id, { findRegex: e.target.value })}
                                                                    placeholder="/Regular Expression/flags&#10;Contoh: /\[.*?\]/gs&#10;flags ditentukan oleh pengguna, tidak ditambahkan secara otomatis"
                                                                    rows={3}
                                                                    className="ui-textarea ts-13 font-mono"
                                                                />
                                                                <button onClick={() => setExpandTarget({ ruleId: rule.id, field: "findRegex" })} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Ganti dengan (Replace String)</label>
                                                            <div className="relative">
                                                                <textarea
                                                                    value={rule.replaceString}
                                                                    onChange={(e) => updateRule(rule.id, { replaceString: e.target.value })}
                                                                    placeholder="Kosongkan untuk menghapus, mendukung $1 $<name> {{match}} {{char}}"
                                                                    rows={2}
                                                                    className="ui-textarea ts-13 font-mono"
                                                                />
                                                                <button onClick={() => setExpandTarget({ ruleId: rule.id, field: "replaceString" })} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Lokasi Penempatan</label>
                                                            <div className="flex items-center justify-between gap-4 mt-2">
                                                                {([
                                                                    [1, "Masukan pengguna"],
                                                                    [2, "Output AI"],
                                                                    [5, "Lorebook"],
                                                                    [6, "Rantai Pemikiran"],
                                                                ] as const).map(([val, label]) => {
                                                                    // 「仅历史消息」只有在组装提示词（用户输入）这一环才拿得到历史标记，
                                                                    // 勾在别的环节上规则会彻底不触发——所以开着它时锁死为「用户输入」
                                                                    const lockedToInput = rule.historyOnly === true;
                                                                    return (
                                                                        <label
                                                                            key={val}
                                                                            className="ui-checkbox-label whitespace-nowrap"
                                                                            style={lockedToInput && val !== 1 ? { opacity: 0.35 } : undefined}
                                                                        >
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={lockedToInput ? val === 1 : (rule.placement?.includes(val) ?? false)}
                                                                                disabled={lockedToInput}
                                                                                onChange={(e) => {
                                                                                    const p = new Set(rule.placement || []);
                                                                                    e.target.checked ? p.add(val) : p.delete(val);
                                                                                    updateRule(rule.id, { placement: [...p] });
                                                                                }}
                                                                            />
                                                                            {label}
                                                                        </label>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Mode Penerapan</label>
                                                            <div className="flex items-center justify-between gap-6 mt-2">
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.markdownOnly ?? false}
                                                                        onChange={(e) => updateRule(rule.id, { markdownOnly: e.target.checked || undefined, promptOnly: e.target.checked ? undefined : rule.promptOnly })} />
                                                                    {" "}Hanya saat Ditampilkan
                                                                </label>
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.promptOnly ?? false}
                                                                        onChange={(e) => updateRule(rule.id, { promptOnly: e.target.checked || undefined, markdownOnly: e.target.checked ? undefined : rule.markdownOnly })} />
                                                                    {" "}Hanya Prompt
                                                                </label>
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.runOnEdit ?? false}
                                                                        onChange={(e) => updateRule(rule.id, { runOnEdit: e.target.checked || undefined })} />
                                                                    {" "}Eksekusi saat Mengedit
                                                                </label>
                                                            </div>
                                                            <div className="flex items-center justify-between gap-6 mt-2">
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.historyOnly ?? false}
                                                                        onChange={(e) => updateRule(rule.id, e.target.checked
                                                                            // 勾上即锁定为「用户输入」：这是它唯一能生效的环节
                                                                            ? { historyOnly: true, placement: [1] }
                                                                            : { historyOnly: undefined })} />
                                                                    {" "}Hanya Pesan Riwayat
                                                                </label>
                                                                <span className="menu-desc !mt-0">Hanya berlaku pada riwayat pesan obrolan, tidak menyentuh prompt sistem/prasetel/buku dunia</span>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Cakupan</label>
                                                            <select
                                                                value={getRuleTagProfileId(rule, regexScopeTagProfiles)}
                                                                onChange={(e) => {
                                                                    const selectedProfile = regexScopeTagProfiles.find(profile => profile.id === e.target.value);
                                                                    if (!selectedProfile) return;
                                                                    updateRule(rule.id, setRuleTags(selectedProfile.tags));
                                                                }}
                                                                className="ui-input ts-13"
                                                            >
                                                                {getRuleTagProfileId(rule, regexScopeTagProfiles) === "__custom__" ? (
                                                                    <option value="__custom__">{getRuleRawTagsLabel(rule)}</option>
                                                                ) : null}
                                                                {regexScopeTagProfiles.map((profile) => (
                                                                    <option key={profile.id} value={profile.id}>{profile.label}</option>
                                                                ))}
                                                            </select>
                                                            <div className="menu-desc !mt-0">
                                                                Label Aktual:{" "}{getRuleRawTagsLabel(rule)}
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Trim Strings (Teks yang dihapus dari grup tangkapan, satu per baris)</label>
                                                            <textarea
                                                                value={(rule.trimStrings || []).join("\n")}
                                                                onChange={(e) => {
                                                                    const lines = e.target.value.split("\n").filter(s => s.length > 0);
                                                                    updateRule(rule.id, { trimStrings: lines.length > 0 ? lines : undefined });
                                                                }}
                                                                placeholder="Satu per baris teks yang akan dihapus..."
                                                                rows={2}
                                                                className="ui-textarea ts-13 font-mono"
                                                            />
                                                        </div>

                                                        <div className="flex gap-4 items-end flex-wrap">
                                                            <div className="flex flex-col gap-1 flex-1 min-w-[100px]">
                                                                <label className="menu-desc">Temukan Regex (Macro Replacement)</label>
                                                                <select value={rule.substituteRegex ?? 0}
                                                                    onChange={(e) => updateRule(rule.id, { substituteRegex: Number(e.target.value) || undefined })}
                                                                    className="ui-input ts-13">
                                                                    <option value={0}>Jangan Ganti</option>
                                                                    <option value={1}>RAW (Perluasan Langsung)</option>
                                                                    <option value={2}>ESCAPED (Karakter Khusus Keluar)</option>
                                                                </select>
                                                            </div>
                                                            <div className="flex flex-col gap-1 w-[72px]">
                                                                <label className="menu-desc">Kedalaman Minimum</label>
                                                                <input type="number" value={rule.minDepth ?? ""} placeholder="-1"
                                                                    onChange={(e) => updateRule(rule.id, { minDepth: e.target.value ? Number(e.target.value) : undefined })}
                                                                    className="ui-input ts-13" />
                                                            </div>
                                                            <div className="flex flex-col gap-1 w-[72px]">
                                                                <label className="menu-desc">Kedalaman Maksimum</label>
                                                                <input type="number" value={rule.maxDepth ?? ""} placeholder="∞"
                                                                    onChange={(e) => updateRule(rule.id, { maxDepth: e.target.value ? Number(e.target.value) : undefined })}
                                                                    className="ui-input ts-13" />
                                                            </div>
                                                        </div>

                                                        <button
                                                            className="ui-btn ui-btn-outline w-full mt-1 ts-13"
                                                            onClick={() => {
                                                                const opening = testingRuleId !== rule.id;
                                                                setTestingRuleId(opening ? rule.id : null);
                                                            }}
                                                        >
                                                            <Play size={14} fill="currentColor" /> {testingRuleId === rule.id ? "Ciutkan Pengujian" : "Uji Regex"}
                                                        </button>

                                                        {testingRuleId === rule.id && (() => {
                                                            const { output, matchCount, error } = runTestRegex(rule, testInput);
                                                            return (
                                                                <div className="ui-entry-separator flex flex-col gap-3">
                                                                    <div className="flex flex-col gap-1">
                                                                        <label className="menu-desc">Uji Input</label>
                                                                        <textarea
                                                                            value={testInput}
                                                                            onChange={(e) => setTestInput(e.target.value)}
                                                                            placeholder="Masukkan teks yang akan diuji..."
                                                                            rows={3}
                                                                            className="ui-textarea ts-13"
                                                                        />
                                                                    </div>
                                                                    {error ? (
                                                                        <div className="flex items-start gap-2 p-2.5 rounded-lg" style={{ background: "color-mix(in srgb, var(--c-danger) 12%, transparent)", border: "1px solid var(--c-danger)" }}>
                                                                            <AlertCircle size={16} className="shrink-0 mt-0.5" style={{ color: "var(--c-danger)" }} />
                                                                            <span className="ts-12" style={{ color: "var(--c-danger)" }}>{error}</span>
                                                                        </div>
                                                                    ) : (
                                                                        <div className="flex flex-col gap-1">
                                                                            <div className="flex items-center gap-2 flex-wrap">
                                                                                <label className="menu-desc !mt-0">Hasil Penggantian</label>
                                                                                <span className="ui-tag" data-variant={matchCount > 0 ? "success" : "muted"}>
                                                                                    {matchCount > 0 ? `${matchCount} kecocokan ditemukan` : "Tidak ada kecocokan"}
                                                                                </span>
                                                                                <span className="flex-1" />
                                                                                <CopyCodeButton text={output} />
                                                                            </div>
                                                                            <div className="ui-code-block">{output || <span className="menu-desc !mt-0">(batal)</span>}</div>
                                                                        </div>
                                                                    )}
                                                                    {!error && matchCount > 0 && /<[a-z][\s\S]*?>/i.test(output) && (
                                                                        <button
                                                                            className="ui-btn ui-btn-outline self-end ts-13"
                                                                            onClick={() => setPreviewHtml(output)}
                                                                        >
                                                                            <Maximize2 size={14} /> Pratinjau Render
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            );
                                                        })()}
                                                    </div>
                                                )}
                                            </div>
                                            </SwipeActionRow>
                                        )
                                    })
                                )}
                            </div>

                            <button
                                type="button"
                                onClick={() => setAddRuleMenuOpen(true)}
                                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[20px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                            >
                                <Plus size={15} strokeWidth={1.8} />
                                {" "}Tambah Item
                            </button>
                            </div>
                        </div>
                    )}
                </>
            )}

            {confirmDeleteTarget && (
                <ConfirmDialog
                    title="Konfirmasi Hapus?"
                    message={confirmDeleteTarget.type === 'group' ? "Grup regex yang dihapus tidak dapat dipulihkan. Lanjutkan?" : "Aturan yang dihapus tidak dapat dipulihkan. Lanjutkan?"}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="Konfirmasikan penghapusan"
                    cancelLabel="Batal"
                    onConfirm={() => {
                        if (confirmDeleteTarget.type === 'group') {
                            removeGroup(confirmDeleteTarget.id);
                        } else {
                            removeRule(confirmDeleteTarget.id);
                        }
                        setConfirmDeleteTarget(null);
                    }}
                    onCancel={() => setConfirmDeleteTarget(null)}
                />
            )}

            {importError && (
                <ConfirmDialog
                    title="Impor gagal"
                    message={importError}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="tahu"
                    cancelLabel=""
                    onConfirm={() => setImportError(null)}
                    onCancel={() => setImportError(null)}
                />
            )}

            {addRuleMenuOpen && activeGroup && (
                <BottomSheet title="Tambah Item" onClose={() => setAddRuleMenuOpen(false)}>
                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            className="ui-btn ui-btn-primary w-full"
                            onClick={() => {
                                setAddRuleMenuOpen(false);
                                addRule();
                            }}
                        >
                            <Plus size={16} /> Buat Langsung
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline w-full"
                            onClick={() => {
                                setAddRuleMenuOpen(false);
                                ruleImportModeRef.current = { mode: "append" };
                                ruleFileInputRef.current?.click();
                            }}
                        >
                            <Upload size={16} /> Impor dari file JSON
                        </button>
                    </div>
                </BottomSheet>
            )}

            {expandTarget && (() => {
                const rule = activeGroup?.rules?.find(r => r.id === expandTarget.ruleId);
                if (!rule) return null;
                const isFind = expandTarget.field === "findRegex";
                return (
                    <TextExpandModal
                        title={isFind ? "Konten yang Cocok (Find Regex)" : "Ganti dengan (Replace String)"}
                        value={rule[expandTarget.field]}
                        onChange={(v) => updateRule(rule.id, { [expandTarget.field]: v })}
                        placeholder={isFind ? "/Regex/flags  Contoh: /\\[.*?\\]/gs\nflags ditentukan oleh pengguna, tidak ditambahkan secara otomatis" : "Kosongkan untuk menghapus, mendukung $1 $<name> {{match}} {{char}}"}
                        className="ts-13 font-mono"
                        onClose={() => setExpandTarget(null)}
                    />
                );
            })()}

            {previewHtml && (
                <div className="absolute inset-0 z-[999] flex flex-col" style={{ background: "var(--c-page-body-bg)" }}>
                    <header className="flex items-center justify-between px-4 shrink-0" style={{ height: 48, marginTop: 48 }}>
                        <span className="menu-label font-semibold ts-15">Pratinjau Render</span>
                        <button onClick={() => setPreviewHtml(null)} className="w-[32px] h-[32px] rounded-full flex items-center justify-center" style={{ background: "var(--c-card)", color: "var(--c-text)" }}>
                            <X size={18} />
                        </button>
                    </header>
                    <div className="flex-1 overflow-auto p-4">
                        <HtmlPreviewFrame html={extractHtmlForPreview(previewHtml)} />
                    </div>
                </div>
            )}
        </div>
    );
}
