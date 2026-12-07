"use client";

import { useState, useEffect, useRef, useContext, useCallback } from "react";
import { Plus, BookOpen, Trash2, Upload, Download, ChevronLeft, AlertCircle, Maximize2, Replace } from "lucide-react";
import {
    loadWorldBooks,
    saveWorldBooks,
    createWorldBook,
    parseWorldBookFromJson,
    loadBindingConfig,
    UNSUPPORTED_IMPORT_FORMAT,
} from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import type { WorldBookConfig, WorldBookEntry } from "@/lib/settings-types";
import { SettingsContext } from "../phone-settings-app";
import { BottomSheet, ConfirmDialog, TextExpandModal } from "@/components/ui/modal";
import { SwipeActionRow, useSwipeActions } from "@/components/ui/swipe-actions";
import { notifyMascotPageContext } from "@/lib/mascot-events";

export function WorldBookManager({ isActive = true }: { isActive?: boolean } = {}) {
    const [books, setBooks] = useState<WorldBookConfig[]>([]);
    const [activeBookId, setActiveBookId] = useState<string>("");
    const [viewMode, setViewMode] = useState<"list" | "detail">("list");
    const [editingUid, setEditingUid] = useState<string | null>(null);
    const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<{ type: 'book' | 'entry', id: string } | null>(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [expandUid, setExpandUid] = useState<string | null>(null);
    const [importError, setImportError] = useState<string | null>(null);

    const fileInputRef = useRef<HTMLInputElement>(null);

    const { setSubpageTitle, setOverrideBack, setSubpageRightAction } = useContext(SettingsContext);

    // Initial load
    useEffect(() => {
        const loaded = loadWorldBooks();
        if (loaded.length > 0) {
            setBooks(loaded);
            setActiveBookId(loaded[0]?.id || "");
        }
        setIsLoaded(true);
    }, []);

    const persist = useCallback((newBooks: WorldBookConfig[]) => {
        setBooks(newBooks);
        saveWorldBooks(newBooks);
    }, []);

    const wbContainerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (viewMode === "detail" && activeBookId) {
            setOverrideBack(() => () => setViewMode("list"));
            const target = books.find(b => b.id === activeBookId);
            setSubpageTitle(target?.name || "Detail Worldbook");
        } else {
            setOverrideBack(null);
            setSubpageTitle(null);
        }
    }, [viewMode, activeBookId, books, setOverrideBack, setSubpageTitle]);

    useEffect(() => {
        const scrollParent = wbContainerRef.current?.closest(".page-body");
        if (scrollParent) scrollParent.scrollTop = 0;
    }, [viewMode, activeBookId]);

    // Refresh trigger — incremented when returning from binding page
    const [ctxRefreshKey, setCtxRefreshKey] = useState(0);
    useEffect(() => {
        const onRefresh = () => setCtxRefreshKey(k => k + 1);
        window.addEventListener("worldbook-refresh-context", onRefresh);
        return () => window.removeEventListener("worldbook-refresh-context", onRefresh);
    }, []);

    // Send mascot context when editing a worldbook (only when this tab is active)
    useEffect(() => {
        if (!isActive) return;
        if (viewMode === "detail" && activeBookId) {
            const book = books.find(b => b.id === activeBookId);
            if (!book) return;
            // Reverse-lookup: which characters have this worldbook bound?
            const bindingConfig = loadBindingConfig();
            const characters = loadCharacters();
            const boundNames: string[] = [];
            const boundCharProfiles: string[] = [];
            // Check global defaults
            if (bindingConfig.globalDefaults.worldBookIds?.includes(activeBookId)) {
                boundNames.push("Default Global");
            }
            // Check character bindings
            for (const cb of bindingConfig.characterBindings) {
                const hasIt = cb.defaults.worldBookIds?.includes(activeBookId)
                    || Object.values(cb.appOverrides).some(slot => slot?.worldBookIds?.includes(activeBookId));
                if (hasIt) {
                    const char = characters.find(c => c.id === cb.characterId);
                    if (char) {
                        boundNames.push(char.name);
                        const parts = [`【${char.name}】`];
                        if (char.persona) parts.push(char.persona);
                        if (char.personality) parts.push(`Kepribadian: ${char.personality}`);
                        boundCharProfiles.push(parts.join("\n"));
                    }
                }
            }
            // Build entry summaries and full content for context
            const fields: Record<string, string> = {
                worldbookName: book.name,
                worldbookDescription: book.description || "",
                boundCharacters: boundNames.length > 0 ? boundNames.join("、") : "Belum terikat",
            };
            if (boundCharProfiles.length > 0) {
                fields.characterProfiles = boundCharProfiles.join("\n\n");
            }
            for (const entry of book.entries) {
                const prefix = `entry_${entry.uid}`;
                fields[`${prefix}_comment`] = entry.comment || "";
                fields[`${prefix}_key`] = entry.key;
                fields[`${prefix}_content`] = entry.content;
                fields[`${prefix}_constant`] = entry.constant ? "true" : "false";
                fields[`${prefix}_position`] = String(entry.position);
                fields[`${prefix}_disable`] = entry.disable ? "true" : "false";
            }
            notifyMascotPageContext({
                page: "worldbook",
                mode: "editing",
                label: `Worldbook · ${book.name}`,
                fields,
            });
        } else if (viewMode === "list") {
            notifyMascotPageContext({
                page: "worldbook",
                mode: "viewing",
                label: "Daftar Worldbook",
                fields: {},
            });
        }
    }, [viewMode, activeBookId, books, ctxRefreshKey, isActive]);

    // Reset mascot context on unmount
    useEffect(() => {
        return () => {
            notifyMascotPageContext({ page: "desktop", mode: "idle", label: "Beranda", fields: {} });
        };
    }, []);

    // Debounced save for mascot batch actions — avoids flooding IndexedDB
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingSaveRef = useRef<WorldBookConfig[] | null>(null);
    const debouncedSave = (next: WorldBookConfig[]) => {
        pendingSaveRef.current = next;
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            if (pendingSaveRef.current) saveWorldBooks(pendingSaveRef.current);
            pendingSaveRef.current = null;
            saveTimerRef.current = null;
        }, 300);
    };

    // Listen for mascot fill events — uses functional state update to handle rapid batched actions
    const activeBookIdRef = useRef(activeBookId);
    activeBookIdRef.current = activeBookId;

    useEffect(() => {
        const onFill = (e: Event) => {
            const { field, value, _batchId } = (e as CustomEvent).detail;
            const batchId = _batchId || "0";
            const bookId = activeBookIdRef.current;
            if (!bookId) return;

            setBooks(prev => {
                const bookIndex = prev.findIndex(b => b.id === bookId);
                if (bookIndex < 0) return prev;
                const book = prev[bookIndex];
                let updatedBook: WorldBookConfig | null = null;

                if (field === "worldbookName") {
                    updatedBook = { ...book, name: value, updatedAt: Date.now() };
                } else if (field === "worldbookDescription") {
                    updatedBook = { ...book, description: value, updatedAt: Date.now() };
                } else if (field.startsWith("entry_new_")) {
                    const match = field.match(/^entry_new_(\d+)_(\w+)$/);
                    if (match) {
                        const idx = parseInt(match[1], 10);
                        const subfield = match[2];
                        // Use a stable uid per batch+index — different batches never collide
                        const stableUid = `mascot_batch_${batchId}_${idx}`;
                        const entries = [...book.entries];
                        let entryIdx = entries.findIndex(e => e.uid === stableUid);
                        if (entryIdx < 0) {
                            entries.push({
                                uid: stableUid,
                                key: "", content: "", comment: "",
                                use_regex: false, disable: false, constant: false,
                                position: 0, insertion_order: 100, role: 0,
                            });
                            entryIdx = entries.length - 1;
                        }
                        const entry = { ...entries[entryIdx] };
                        if (subfield === "key") entry.key = value;
                        else if (subfield === "content") entry.content = value;
                        else if (subfield === "comment") entry.comment = value;
                        else if (subfield === "constant") entry.constant = value === "true";
                        else if (subfield === "position") entry.position = parseInt(value, 10) || 0;
                        entries[entryIdx] = entry;
                        updatedBook = { ...book, entries, updatedAt: Date.now() };
                    }
                } else if (field.startsWith("entry_") && field.includes("_")) {
                    // Modify existing entry: entry_{uid}_{subfield}
                    // Only changes the specified subfield, all other fields stay intact
                    const lastUnderscore = field.lastIndexOf("_");
                    const subfield = field.slice(lastUnderscore + 1);
                    const uid = field.slice("entry_".length, lastUnderscore);
                    const entryIdx = book.entries.findIndex(e => e.uid === uid);
                    if (entryIdx >= 0) {
                        const entries = [...book.entries];
                        const entry = { ...entries[entryIdx] };
                        if (subfield === "content") entry.content = value;
                        else if (subfield === "key") entry.key = value;
                        else if (subfield === "comment") entry.comment = value;
                        else if (subfield === "constant") entry.constant = value === "true";
                        else if (subfield === "position") entry.position = parseInt(value, 10) || 0;
                        else if (subfield === "disable") entry.disable = value === "true";
                        entries[entryIdx] = entry;
                        updatedBook = { ...book, entries, updatedAt: Date.now() };
                    }
                }

                if (!updatedBook) return prev;
                const next = [...prev];
                next[bookIndex] = updatedBook;
                debouncedSave(next);
                return next;
            });
        };
        window.addEventListener("mascot-fill-field", onFill);
        return () => window.removeEventListener("mascot-fill-field", onFill);
    }, []);

    // --- Book Level Operations ---
    const addBook = useCallback(() => {
        const newBook = createWorldBook("Dunia Baru");
        persist([newBook, ...books]);
        setActiveBookId(newBook.id);
        setViewMode("detail");
    }, [books, persist]);

    useEffect(() => {
        if (viewMode !== "list") {
            setSubpageRightAction("worldbook", null);
            return;
        }
        setSubpageRightAction("worldbook",
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-gray-800 shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Upload size={15} strokeWidth={1.8} />
                    <span>Impor Buku Dunia</span>
                </button>
                <button
                    type="button"
                    onClick={addBook}
                    className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Plus size={15} strokeWidth={1.8} />
                    <span>Buku Dunia Baru</span>
                </button>
            </div>
        );
        return () => setSubpageRightAction("worldbook", null);
    }, [addBook, setSubpageRightAction, viewMode]);

    const updateBook = (id: string, updates: Partial<WorldBookConfig>) => {
        persist(books.map(b => b.id === id ? { ...b, ...updates, updatedAt: Date.now() } : b));
    };

    const removeBook = (id: string) => {
        const remaining = books.filter(b => b.id !== id);
        persist(remaining);
        setViewMode("list");
        if (remaining.length > 0) {
            setActiveBookId(remaining[0].id);
        } else {
            setActiveBookId("");
        }
    };

    const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const text = event.target?.result as string;
                const parsed = parseWorldBookFromJson(text);
                if (parsed) {
                    persist([parsed, ...books]);
                    setActiveBookId(parsed.id);
                } else {
                    setImportError("Tidak dapat mengurai file buku dunia, format salah.");
                }
            } catch (e) {
                if (e instanceof Error && e.message === UNSUPPORTED_IMPORT_FORMAT) {
                    setImportError("Format buku dunia ini tidak didukung");
                } else {
                    setImportError("Tidak dapat mengurai file buku dunia, format salah.");
                }
            }
        };
        reader.readAsText(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handleExport = async (book: WorldBookConfig) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(book, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${book.name || "worldbook"}.json`);
    };

    // --- Entry Level Operations ---
    const activeBook = books.find(b => b.id === activeBookId);

    const visibleEntries = activeBook?.entries || [];

    // ── 条目左滑操作（微信式：左滑露出「新增/删除」） ──
    const swipe = useSwipeActions();

    const makeNewEntry = (): WorldBookEntry => ({
        uid: `wb-entry-${Date.now()}`,
        key: "",
        content: "",
        comment: "",
        use_regex: false,
        disable: false,
        constant: false,
        position: 4,
        depth: 4,
        probability: 100,
        useProbability: false,
        role: 0,
        insertion_order: 50,
    });

    const addEntry = () => {
        if (!activeBook) return;
        const newEntry = makeNewEntry();
        updateBook(activeBook.id, { entries: [newEntry, ...(activeBook.entries || [])] });
        setEditingUid(newEntry.uid);
    };

    const insertEntryAfter = (afterUid: string) => {
        if (!activeBook) return;
        const newEntry = makeNewEntry();
        const entries = [...(activeBook.entries || [])];
        const idx = entries.findIndex(e => e.uid === afterUid);
        if (idx >= 0) entries.splice(idx + 1, 0, newEntry);
        else entries.push(newEntry);
        updateBook(activeBook.id, { entries });
        swipe.close();
        setEditingUid(newEntry.uid);
        window.setTimeout(() => {
            wbContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(newEntry.uid)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    // ── 条目级导入/导出（左滑「替换/导出」+ 底部「添加条目」菜单） ──
    const [addEntryMenuOpen, setAddEntryMenuOpen] = useState(false);
    const entryFileInputRef = useRef<HTMLInputElement>(null);
    const entryImportModeRef = useRef<{ mode: "append" } | { mode: "replace"; uid: string } | null>(null);

    const sanitizeEntryImport = (raw: unknown, fallbackUid: string): WorldBookEntry | null => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const obj = raw as Record<string, unknown>;
        if (typeof obj.content !== "string" && typeof obj.comment !== "string" && typeof obj.key !== "string" && !Array.isArray(obj.key)) return null;
        // 兼容酒馆世界书条目：key 可能是字符串数组
        const key = Array.isArray(obj.key)
            ? obj.key.filter((k): k is string => typeof k === "string").join(", ")
            : (typeof obj.key === "string" ? obj.key : "");
        return {
            uid: fallbackUid,
            key,
            content: typeof obj.content === "string" ? obj.content : "",
            comment: typeof obj.comment === "string" ? obj.comment : "",
            use_regex: !!obj.use_regex,
            disable: !!obj.disable,
            constant: !!obj.constant,
            position: typeof obj.position === "number" || typeof obj.position === "string"
                ? obj.position as WorldBookEntry["position"]
                : 4,
            depth: typeof obj.depth === "number" ? obj.depth : 4,
            probability: typeof obj.probability === "number" ? obj.probability : 100,
            useProbability: !!obj.useProbability,
            role: typeof obj.role === "number" ? obj.role : 0,
            insertion_order: typeof obj.insertion_order === "number" ? obj.insertion_order : 50,
        };
    };

    const appendImportedEntries = (book: WorldBookConfig, raws: unknown[]) => {
        const base = Date.now();
        const appended = raws
            .map((raw, i) => sanitizeEntryImport(raw, `wb-entry-${base + i}`))
            .filter((entry): entry is WorldBookEntry => !!entry);
        if (appended.length === 0) {
            setImportError("Tidak ada konten entri yang dikenali dalam JSON.");
            return;
        }
        updateBook(book.id, { entries: [...(book.entries || []), ...appended] });
        if (appended.length === 1) setEditingUid(appended[0].uid);
        window.setTimeout(() => {
            wbContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(appended[0].uid)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    const replaceImportedEntry = (book: WorldBookConfig, targetUid: string, raw: unknown) => {
        const sanitized = sanitizeEntryImport(raw, targetUid);
        if (!sanitized) {
            setImportError("Tidak ada konten entri yang dikenali dalam JSON.");
            return;
        }
        // 保留原 uid，只替换内容
        const finalEntry = { ...sanitized, uid: targetUid };
        updateBook(book.id, { entries: (book.entries || []).map(e => e.uid === targetUid ? finalEntry : e) });
    };

    const exportEntry = async (entry: WorldBookEntry) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(entry, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${entry.comment || entry.key || "worldbook-entry"}.json`);
    };

    const handleEntryImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        const mode = entryImportModeRef.current;
        entryImportModeRef.current = null;
        if (entryFileInputRef.current) entryFileInputRef.current.value = "";
        if (!file || !mode) return;
        const reader = new FileReader();
        reader.onload = (event) => {
            const book = books.find(b => b.id === activeBookId);
            if (!book) return;
            try {
                const parsed = JSON.parse(event.target?.result as string);
                const items = Array.isArray(parsed) ? parsed : [parsed];
                if (mode.mode === "replace") replaceImportedEntry(book, mode.uid, items[0]);
                else appendImportedEntries(book, items);
            } catch {
                setImportError("Gagal mengurai file entri, format salah.");
            }
        };
        reader.readAsText(file);
    };

    const updateEntry = (uid: string, updates: Partial<WorldBookEntry>) => {
        if (!activeBook) return;
        const newEntries = activeBook.entries.map(e => e.uid === uid ? { ...e, ...updates } : e);
        updateBook(activeBook.id, { entries: newEntries });
    };

    const removeEntry = (uid: string) => {
        if (!activeBook) return;
        updateBook(activeBook.id, { entries: activeBook.entries.filter(e => e.uid !== uid) });
        if (editingUid === uid) setEditingUid(null);
    };

    if (!isLoaded) return null;

    return (
        <div ref={wbContainerRef} className="flex flex-col gap-5 h-full">
            <input type="file" accept=".json" className="hidden" ref={fileInputRef} onChange={handleImport} />
            <input type="file" accept=".json" className="hidden" ref={entryFileInputRef} onChange={handleEntryImportFile} />
            {viewMode === "list" ? (
                <>
                    <div className="flex items-center">
                        <h2 className="m-0 mx-2 ts-28 font-bold italic leading-none text-black">Worldbooks</h2>
                    </div>

                    {books.length === 0 ? (
                        <div className="ui-empty mt-2">
                            <div className="ui-icon-circle">
                                <BookOpen size={24} />
                            </div>
                            <span className="menu-label font-semibold">Tidak ada buku dunia</span>
                            <span className="menu-desc text-center max-w-[240px] !mt-0">
                                Buku dunia digunakan untuk menyediakan memori jangka panjang dan latar belakang bagi AI, otomatis menyisipkan pengaturan saat kata kunci tertentu terpicu.
                            </span>
                            <button onClick={addBook} className="ui-btn ui-btn-primary mt-2">
                                <Plus size={16} /> Buku Dunia Baru
                            </button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-3">
                            {books.map(book => (
                                <div
                                    key={book.id}
                                    className="ui-config-card min-w-0 cursor-pointer"
                                    style={{ aspectRatio: "3 / 2", padding: "12px", justifyContent: "space-between" }}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`Sunting ${book.name || "Lorebook"}`}
                                    onClick={() => { setActiveBookId(book.id); setViewMode("detail"); }}
                                    onKeyDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        if (event.key === "Enter" || event.key === " ") {
                                            event.preventDefault();
                                            setActiveBookId(book.id);
                                            setViewMode("detail");
                                        }
                                    }}
                                >
                                    <div className="min-w-0 flex flex-col gap-1.5">
                                        <div className="min-w-0 flex items-center gap-[6px]">
                                            <BookOpen size={16} className="shrink-0" />
                                            <span className="truncate text-[calc(14.4px*var(--app-text-scale,1))] font-bold leading-tight text-[var(--c-text-title)]">{book.name}</span>
                                        </div>
                                        <span className="menu-desc truncate">{book.description || `${book.entries?.length || 0} item`}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="menu-desc ts-12">item {book.entries?.length || 0}</span>
                                        <ChevronLeft size={16} className="opacity-40" style={{ transform: "rotate(180deg)" }} />
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            ) : (
                <>
                    {/* Detail View — matches preset-manager layout */}
                    {activeBook && (
                        <div className="flex flex-col gap-4 pb-6">
                            <div className="flex justify-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleExport(activeBook)}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[20px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95"
                                >
                                    <Download size={15} strokeWidth={1.8} />
                                    <span>Ekspor Buku Dunia</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTarget({ type: 'book', id: activeBook.id })}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-[var(--c-danger)] shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95"
                                >
                                    <Trash2 size={15} strokeWidth={1.8} />
                                    <span>Hapus Buku Dunia</span>
                                </button>
                            </div>

                            <h2 className="mx-2 mb-0 mt-2 ts-20 font-bold leading-none text-black">Worldbook Info</h2>
                            <div className="ui-entry-card" style={{ cursor: "default" }}>
                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 font-semibold ml-1">Nama Buku Dunia</label>
                                    <input
                                        type="text"
                                        value={activeBook.name}
                                        onChange={(e) => updateBook(activeBook.id, { name: e.target.value })}
                                        placeholder="Nama buku dunia..."
                                        className="ui-input font-medium"
                                    />
                                </div>

                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 font-semibold ml-1">Deskripsi Singkat</label>
                                    <textarea
                                        value={activeBook.description || ""}
                                        onChange={(e) => updateBook(activeBook.id, { description: e.target.value })}
                                        placeholder="Deskripsi singkat..."
                                        rows={2}
                                        className="ui-textarea resize-none"
                                    />
                                </div>
                            </div>

                            {/* Entries Section */}
                            <div className="flex flex-col gap-4 mt-2">
                            <h2 className="mx-2 mb-0 mt-2 ts-20 font-bold leading-none text-black">Worldbook Entries ({activeBook.entries?.length || 0})</h2>

                            {/* Entry Cards */}
                            <div className="flex flex-col gap-2">
                                {visibleEntries.length === 0 ? (
                                    <div className="menu-desc text-center mt-10 ts-14">
                                        Entri buku dunia terkait tidak ditemukan
                                    </div>
                                ) : (
                                    visibleEntries.map(entry => {
                                        const isEditing = editingUid === entry.uid;

                                        return (
                                            <SwipeActionRow
                                                key={entry.uid}
                                                controller={swipe}
                                                id={entry.uid}
                                                disabled={isEditing}
                                                actions={
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="insert"
                                                            onClick={() => insertEntryAfter(entry.uid)}
                                                        >
                                                            <Plus size={18} strokeWidth={2} />
                                                            <span>Tambah</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="replace"
                                                            onClick={() => {
                                                                entryImportModeRef.current = { mode: "replace", uid: entry.uid };
                                                                entryFileInputRef.current?.click();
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
                                                                exportEntry(entry);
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
                                                                setConfirmDeleteTarget({ type: 'entry', id: entry.uid });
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
                                                data-disabled={entry.disable && !isEditing ? "true" : undefined}
                                                style={{ gap: isEditing ? 12 : 0 }}
                                            >
                                                {/* Summary Row */}
                                                <div className="flex justify-between items-start">
                                                    <button
                                                        onClick={() => {
                                                            if (swipe.consumeClickSuppression()) return;
                                                            if (swipe.openId || swipe.swipingId) {
                                                                swipe.close();
                                                                return;
                                                            }
                                                            setEditingUid(isEditing ? null : entry.uid);
                                                        }}
                                                        className="flex gap-3 flex-1 bg-none border-none text-left cursor-pointer p-0"
                                                    >
                                                        <div className="mt-0.5 ui-entry-icon">
                                                            <BookOpen size={20} />
                                                        </div>
                                                        <div className="flex flex-col gap-1 flex-1">
                                                            <span className="menu-label font-semibold break-all ts-15">
                                                                {entry.comment || "(Tanpa nama)"}
                                                            </span>
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className="ui-tag" data-variant="muted">
                                                                    {entry.key || "(Tanpa kata pemicu)"}
                                                                </span>
                                                                {entry.constant && <span className="ui-status-tag" data-variant="warning">Selalu Aktif</span>}
                                                                {entry.use_regex && !entry.constant && <span className="ui-status-tag" data-variant="action">Pemicu RegEx</span>}
                                                                {!entry.constant && !entry.use_regex && <span className="ui-status-tag" data-variant="success">Pemicu Kata Kunci</span>}
                                                                {entry.disable && <span className="ui-status-tag">Dinonaktifkan</span>}
                                                            </div>
                                                        </div>
                                                    </button>

                                                    <div className="flex gap-3 ml-3 shrink-0 items-center">
                                                        <label
                                                            className="ui-mini-toggle"
                                                            onClick={(e) => e.stopPropagation()}
                                                            title={entry.disable ? "Dinonaktifkan (Klik untuk mengaktifkan)" : "Diaktifkan (Klik untuk menonaktifkan)"}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={!entry.disable}
                                                                onChange={(e) => updateEntry(entry.uid, { disable: !e.target.checked })}
                                                                className="ui-mini-toggle-track"
                                                            />
                                                            <div className="ui-mini-toggle-thumb" />
                                                        </label>
                                                    </div>
                                                </div>

                                                {/* Expanded Edit */}
                                                {isEditing && (
                                                    <div className="ui-entry-separator flex flex-col gap-3">

                                                        <div className="flex flex-col gap-1">
                                                            <div className="flex justify-between items-end">
                                                                <label className="menu-desc">Kata Kunci Pemicu (Key)</label>
                                                                <div className="flex items-center gap-3">
                                                                    <label className="ui-checkbox-label">
                                                                        <input type="checkbox" checked={entry.constant} onChange={(e) => updateEntry(entry.uid, { constant: e.target.checked })} />
                                                                        {" "}Selalu Aktif
                                                                    </label>
                                                                    <label className="ui-checkbox-label" style={{ opacity: entry.constant ? 0.5 : 1 }}>
                                                                        <input type="checkbox" checked={entry.use_regex} onChange={(e) => updateEntry(entry.uid, { use_regex: e.target.checked })} disabled={entry.constant} />
                                                                        {" "}Gunakan RegEx
                                                                    </label>
                                                                </div>
                                                            </div>
                                                            <input
                                                                type="text"
                                                                value={entry.key}
                                                                onChange={(e) => updateEntry(entry.uid, { key: e.target.value })}
                                                                placeholder={entry.constant ? "Sudah aktif global, bidang ini tidak valid" : (entry.use_regex ? "/EkspresiReguler/i" : "Contoh: sihir, pengaturan, karakter")}
                                                                disabled={entry.constant}
                                                                className="ui-input ts-14"
                                                                style={{ fontFamily: entry.use_regex && !entry.constant ? "monospace" : "inherit", opacity: entry.constant ? 0.5 : 1 }}
                                                            />
                                                        </div>

                                                        <div className="grid grid-cols-2 gap-3">
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">Posisi Penyisipan (Position)</label>
                                                                <select
                                                                    value={String(
                                                                        typeof entry.position === "string"
                                                                            ? ({ before_char: 0, after_char: 1, before_an: 2, after_an: 3, before_em: 5, after_em: 6 }[entry.position] ?? 0)
                                                                            : (entry.position ?? 0)
                                                                    )}
                                                                    onChange={(e) => {
                                                                        const num = parseInt(e.target.value);
                                                                        updateEntry(entry.uid, { position: isNaN(num) ? 0 : num });
                                                                    }}
                                                                    className="ui-select ts-13"
                                                                >
                                                                    <option value="0">Sebelum Pengaturan Karakter</option>
                                                                    <option value="1">Setelah Pengaturan Karakter</option>
                                                                    <option value="4">Sisipkan Berdasarkan Kedalaman</option>
                                                                </select>
                                                            </div>
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">Kedalaman Penyisipan (Depth)</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.depth ?? 0}
                                                                    onChange={(e) => updateEntry(entry.uid, { depth: parseInt(e.target.value) || 0 })}
                                                                    min="0"
                                                                    disabled={entry.position !== 4}
                                                                    className="ui-input ts-13"
                                                                    style={{ opacity: entry.position !== 4 ? 0.5 : 1 }}
                                                                />
                                                            </div>

                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">Prioritas Bobot (Order)</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.insertion_order ?? 50}
                                                                    onChange={(e) => updateEntry(entry.uid, { insertion_order: parseInt(e.target.value) || 0 })}
                                                                    className="ui-input ts-13"
                                                                />
                                                            </div>
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">Peran Pesan (Role)</label>
                                                                <select
                                                                    value={entry.role ?? 0}
                                                                    onChange={(e) => updateEntry(entry.uid, { role: parseInt(e.target.value) || 0 })}
                                                                    className="ui-select ts-13"
                                                                >
                                                                    <option value={0}>System</option>
                                                                    <option value={1}>User</option>
                                                                    <option value={2}>Assistant</option>
                                                                </select>
                                                            </div>
                                                            <div className="col-span-full flex items-center gap-3">
                                                                <span className="menu-desc !mt-0 shrink-0">Probabilitas Pemicu (Probability)</span>
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={!!entry.useProbability} onChange={e => updateEntry(entry.uid, { useProbability: e.target.checked })} />
                                                                    {" "}Aktifkan
                                                                </label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.probability ?? 100}
                                                                    onChange={(e) => updateEntry(entry.uid, { probability: parseInt(e.target.value) || 0 })}
                                                                    min="0" max="100"
                                                                    disabled={!entry.useProbability}
                                                                    className="ui-input ts-13 ml-auto w-[88px]"
                                                                    style={{ opacity: !entry.useProbability ? 0.5 : 1 }}
                                                                />
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Catatan (Comment)</label>
                                                            <input
                                                                type="text"
                                                                value={entry.comment}
                                                                onChange={(e) => updateEntry(entry.uid, { comment: e.target.value })}
                                                                placeholder="Jelaskan fungsi pengaturan..."
                                                                className="ui-input ts-13"
                                                            />
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">Konten Pengaturan (Content)</label>
                                                            <div className="relative">
                                                                <textarea
                                                                    value={entry.content}
                                                                    onChange={(e) => updateEntry(entry.uid, { content: e.target.value })}
                                                                    placeholder="Konten yang akan dimasukkan ke AI sebagai informasi latar belakang saat kata kunci dipicu..."
                                                                    rows={6}
                                                                    className="ui-textarea ts-13"
                                                                />
                                                                <button onClick={() => setExpandUid(entry.uid)} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                        </div>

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
                                onClick={() => setAddEntryMenuOpen(true)}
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

            {/* Delete Confirmation Dialog */}
            {confirmDeleteTarget && (
                <ConfirmDialog
                    title="Konfirmasi Hapus?"
                    message={confirmDeleteTarget.type === 'book' ? "Buku Dunia tidak dapat dipulihkan setelah dihapus. Lanjutkan?" : "Setelah entri dihapus, tidak dapat dipulihkan. Lanjutkan?"}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="Konfirmasikan penghapusan"
                    cancelLabel="Batal"
                    onConfirm={() => {
                        if (confirmDeleteTarget.type === 'book') {
                            removeBook(confirmDeleteTarget.id);
                        } else {
                            removeEntry(confirmDeleteTarget.id);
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

            {addEntryMenuOpen && activeBook && (
                <BottomSheet title="Tambah Item" onClose={() => setAddEntryMenuOpen(false)}>
                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            className="ui-btn ui-btn-primary w-full"
                            onClick={() => {
                                setAddEntryMenuOpen(false);
                                addEntry();
                            }}
                        >
                            <Plus size={16} /> Buat Langsung
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline w-full"
                            onClick={() => {
                                setAddEntryMenuOpen(false);
                                entryImportModeRef.current = { mode: "append" };
                                entryFileInputRef.current?.click();
                            }}
                        >
                            <Upload size={16} /> Impor dari file JSON
                        </button>
                    </div>
                </BottomSheet>
            )}

            {expandUid && (() => {
                const entry = activeBook?.entries?.find(e => e.uid === expandUid);
                if (!entry) return null;
                return (
                    <TextExpandModal
                        title={entry.comment || "Edit Konten Pengaturan"}
                        value={entry.content}
                        onChange={(v) => updateEntry(entry.uid, { content: v })}
                        placeholder="Konten yang akan dimasukkan ke AI sebagai informasi latar belakang saat kata kunci dipicu..."
                        className="ts-13"
                        onClose={() => setExpandUid(null)}
                    />
                );
            })()}
        </div>
    );
}
