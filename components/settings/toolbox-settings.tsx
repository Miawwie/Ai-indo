"use client";

import { useState, useEffect, useRef, useContext } from "react";
import type { ChangeEvent } from "react";
import { Plus, Trash2, Search, Wrench, AlertCircle, MoreHorizontal, Upload, Download, ChevronDown, ChevronRight } from "lucide-react";
import type {
    CompositeToolConfig,
    CompositeToolPackageConfig,
    CompositeToolStep,
    RestToolConfig,
    RestToolPackageConfig,
    McpServerConfig,
    InternalCapabilityConfig,
} from "@/lib/settings-types";
import {
    loadCompositeTools, saveCompositeTools, createCompositeTool,
    loadCompositeToolPackages, saveCompositeToolPackages, createCompositeToolPackage,
    loadRestTools, saveRestTools, createRestTool,
    loadRestToolPackages, saveRestToolPackages, createRestToolPackage,
    loadMcpServers, saveMcpServers, createMcpServer,
} from "@/lib/tool-storage";
import { CUSTOM_APPS_UPDATED_EVENT, loadInstalledCustomApps, saveInstalledCustomAppsAsync } from "@/lib/custom-app-storage";
import { loadCustomAppChatTools, type RegisteredCustomAppExtension } from "@/lib/custom-app-sdk-registry";
import type { CustomAppToolDefinition } from "@/lib/custom-app-types";
import { downloadFile } from "@/lib/download-utils";
import {
    CALENDAR_MANAGEMENT_CAPABILITY_ID,
    AGENT_COMPUTER_CAPABILITY_ID,
    LOCAL_DATA_LIBRARY_CAPABILITY_ID,
    loadInternalCapabilities,
    saveInternalCapabilities,
    MUSIC_CONTROL_CAPABILITY_ID,
    NOTE_WALL_CAPABILITY_ID,
    TOOLBOX_MANAGEMENT_CAPABILITY_ID,
} from "@/lib/internal-capability-storage";
import { discoverMcpTools, startMcpOAuth } from "@/lib/tool-executor";
import { getMaxToolRounds, loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { SettingsContext } from "@/components/phone-settings-app";
import { Toggle, Input, Textarea, Select } from "@/components/ui/form";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";

type ToolExportEntry = {
    key: string;
    label: string;
    description: string;
    kind: string;
};

type ToolboxExportFile = {
    format: "ai-phone-toolbox";
    version: 1;
    exportedAt: string;
    restPackages?: RestToolPackageConfig[];
    restTools?: RestToolConfig[];
    compositePackages?: CompositeToolPackageConfig[];
    compositeTools?: CompositeToolConfig[];
    mcpServers?: McpServerConfig[];
};

type CustomAppToolEntry = RegisteredCustomAppExtension<CustomAppToolDefinition>;

function createImportedToolId(prefix: string): string {
    return `${prefix}_import_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cloneJson<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function uniqueImportedName(baseName: string, existingNames: Set<string>): string {
    const base = baseName.trim() || "Alat Impor";
    if (!existingNames.has(base)) {
        existingNames.add(base);
        return base;
    }

    const first = `${base} (Impor)`;
    if (!existingNames.has(first)) {
        existingNames.add(first);
        return first;
    }

    let index = 2;
    while (existingNames.has(`${base} (Impor ${index}）`)) {
        index += 1;
    }
    const next = `${base} (Impor ${index}）`;
    existingNames.add(next);
    return next;
}

function customAppToolKey(tool: Pick<CustomAppToolEntry, "appId" | "id">): string {
    return `${tool.appId}:${tool.id}`;
}

function customAppToolVisibilityLabel(tool: CustomAppToolEntry): string {
    return tool.visibility === "shared" ? "Bagikan" : "Hanya Dalam Aplikasi";
}

function isCustomAppToolEnabled(tool: CustomAppToolEntry): boolean {
    return tool.enabled !== false;
}

export function ToolboxSettings() {
    const { setSubpageRightAction } = useContext(SettingsContext);
    const importFileRef = useRef<HTMLInputElement | null>(null);
    const [restPackages, setRestPackages] = useState<RestToolPackageConfig[]>([]);
    const [restTools, setRestTools] = useState<RestToolConfig[]>([]);
    const [compositePackages, setCompositePackages] = useState<CompositeToolPackageConfig[]>([]);
    const [compositeTools, setCompositeTools] = useState<CompositeToolConfig[]>([]);
    const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
    const [internalCapabilities, setInternalCapabilities] = useState<InternalCapabilityConfig[]>([]);
    const [customAppTools, setCustomAppTools] = useState<CustomAppToolEntry[]>([]);
    const [editRestPackageId, setEditRestPackageId] = useState<string | null>(null);
    const [editRestId, setEditRestId] = useState<string | null>(null);
    const [editCompositePackageId, setEditCompositePackageId] = useState<string | null>(null);
    const [editCompositeId, setEditCompositeId] = useState<string | null>(null);
    const [editMcpId, setEditMcpId] = useState<string | null>(null);
    const [editInternalId, setEditInternalId] = useState<string | null>(null);
    const [editCustomAppToolKey, setEditCustomAppToolKey] = useState<string | null>(null);
    // Draft for new items (not yet persisted)
    const [draftRestPackage, setDraftRestPackage] = useState<RestToolPackageConfig | null>(null);
    const [draftRest, setDraftRest] = useState<RestToolConfig | null>(null);
    const [draftCompositePackage, setDraftCompositePackage] = useState<CompositeToolPackageConfig | null>(null);
    const [draftComposite, setDraftComposite] = useState<CompositeToolConfig | null>(null);
    const [draftMcp, setDraftMcp] = useState<McpServerConfig | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [confirmDeleteType, setConfirmDeleteType] = useState<"rest" | "restPackage" | "composite" | "compositePackage" | "mcp">("rest");
    const [isDiscovering, setIsDiscovering] = useState(false);
    const [isAuthorizing, setIsAuthorizing] = useState(false);
    // MCP 操作结果统一走一次性弹窗，不在编辑页里留常驻文案
    const [mcpNotice, setMcpNotice] = useState<{ title: string; message: string; error?: boolean } | null>(null);
    const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
    const [showExportDialog, setShowExportDialog] = useState(false);
    const [exportSelection, setExportSelection] = useState<string[]>([]);
    const [toolboxImportMessage, setToolboxImportMessage] = useState<string | null>(null);
    const [toolboxImportError, setToolboxImportError] = useState<string | null>(null);
    const [expandedCompositePackageIds, setExpandedCompositePackageIds] = useState<Set<string>>(() => new Set());
    const [expandedCustomAppGroupIds, setExpandedCustomAppGroupIds] = useState<Set<string>>(() => new Set());
    const [maxToolRounds, setMaxToolRounds] = useState(() => getMaxToolRounds());

    const handleMaxToolRoundsChange = (value: number) => {
        const settings = loadChatAppSettings();
        saveChatAppSettings({ ...settings, maxToolRounds: value });
        setMaxToolRounds(value);
    };

    function refreshCustomAppTools() {
        setCustomAppTools(loadCustomAppChatTools());
    }

    useEffect(() => {
        setRestTools(loadRestTools());
        setRestPackages(loadRestToolPackages());
        setCompositeTools(loadCompositeTools());
        setCompositePackages(loadCompositeToolPackages());
        setMcpServers(loadMcpServers());
        setInternalCapabilities(loadInternalCapabilities());
        refreshCustomAppTools();
    }, []);

    useEffect(() => {
        const handler = () => refreshCustomAppTools();
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
        return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
    }, []);

    function persistRestPackages(packages: RestToolPackageConfig[]) { setRestPackages(packages); saveRestToolPackages(packages); }
    function persistRest(tools: RestToolConfig[]) { setRestTools(tools); saveRestTools(tools); }
    function persistCompositePackages(packages: CompositeToolPackageConfig[]) { setCompositePackages(packages); saveCompositeToolPackages(packages); }
    function persistComposite(tools: CompositeToolConfig[]) { setCompositeTools(tools); saveCompositeTools(tools); }

    function toggleCustomAppGroupExpanded(appId: string) {
        setExpandedCustomAppGroupIds(prev => {
            const next = new Set(prev);
            if (next.has(appId)) next.delete(appId);
            else next.add(appId);
            return next;
        });
    }

    function toggleCompositePackageExpanded(id: string) {
        setExpandedCompositePackageIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }
    function persistMcp(servers: McpServerConfig[]) { setMcpServers(servers); saveMcpServers(servers); }
    function persistInternal(items: InternalCapabilityConfig[]) { setInternalCapabilities(items); saveInternalCapabilities(items); }

    function updateRestPackage(id: string, updates: Partial<RestToolPackageConfig>) {
        persistRestPackages(restPackages.map(pkg => pkg.id === id ? { ...pkg, ...updates, updatedAt: Date.now() } : pkg));
    }
    function updateRestTool(id: string, updates: Partial<RestToolConfig>) {
        persistRest(restTools.map(t => t.id === id ? { ...t, ...updates, updatedAt: Date.now() } : t));
    }
    function updateCompositePackage(id: string, updates: Partial<CompositeToolPackageConfig>) {
        persistCompositePackages(compositePackages.map(pkg => pkg.id === id ? { ...pkg, ...updates, updatedAt: Date.now() } : pkg));
    }
    function updateCompositeTool(id: string, updates: Partial<CompositeToolConfig>) {
        persistComposite(compositeTools.map(t => t.id === id ? { ...t, ...updates, updatedAt: Date.now() } : t));
    }
    function updateMcpServer(id: string, updates: Partial<McpServerConfig>) {
        persistMcp(mcpServers.map(s => s.id === id ? { ...s, ...updates, updatedAt: Date.now() } : s));
    }
    function updateInternalCapability(id: string, updates: Partial<InternalCapabilityConfig>) {
        persistInternal(internalCapabilities.map(item => item.id === id ? { ...item, ...updates, updatedAt: Date.now() } : item));
    }
    async function updateCustomAppToolEnabled(tool: CustomAppToolEntry, enabled: boolean) {
        const now = new Date().toISOString();
        const nextApps = loadInstalledCustomApps().map(app => {
            if (app.id !== tool.appId) return app;
            const updateTools = (tools: CustomAppToolDefinition[] | undefined) => (
                tools?.map(item => item.id === tool.id ? { ...item, enabled: enabled ? undefined : false } : item)
            );
            return {
                ...app,
                updatedAt: now,
                manifest: {
                    ...app.manifest,
                    extensions: {
                        ...app.manifest.extensions,
                        tools: updateTools(app.manifest.extensions?.tools),
                    },
                },
            };
        });
        await saveInstalledCustomAppsAsync(nextApps);
        refreshCustomAppTools();
    }
    async function updateCustomAppToolGroupEnabled(group: CustomAppToolEntry[], enabled: boolean) {
        const toolIdsByApp = new Map<string, Set<string>>();
        for (const tool of group) {
            const ids = toolIdsByApp.get(tool.appId) ?? new Set<string>();
            ids.add(tool.id);
            toolIdsByApp.set(tool.appId, ids);
        }
        const now = new Date().toISOString();
        const nextApps = loadInstalledCustomApps().map(app => {
            const ids = toolIdsByApp.get(app.id);
            if (!ids) return app;
            const updateTools = (tools: CustomAppToolDefinition[] | undefined) => (
                tools?.map(item => ids.has(item.id) ? { ...item, enabled: enabled ? undefined : false } : item)
            );
            return {
                ...app,
                updatedAt: now,
                manifest: {
                    ...app.manifest,
                    extensions: {
                        ...app.manifest.extensions,
                        tools: updateTools(app.manifest.extensions?.tools),
                    },
                },
            };
        });
        await saveInstalledCustomAppsAsync(nextApps);
        refreshCustomAppTools();
    }

    function defaultInternalMode(id: string): InternalCapabilityConfig["mode"] {
        return id === NOTE_WALL_CAPABILITY_ID || id === MUSIC_CONTROL_CAPABILITY_ID || id === CALENDAR_MANAGEMENT_CAPABILITY_ID || id === LOCAL_DATA_LIBRARY_CAPABILITY_ID || id === TOOLBOX_MANAGEMENT_CAPABILITY_ID ? "auto" : "confirm";
    }

    function isAutoOnlyInternalCapability(id: string): boolean {
        return id === NOTE_WALL_CAPABILITY_ID || id === MUSIC_CONTROL_CAPABILITY_ID || id === CALENDAR_MANAGEMENT_CAPABILITY_ID || id === LOCAL_DATA_LIBRARY_CAPABILITY_ID || id === TOOLBOX_MANAGEMENT_CAPABILITY_ID;
    }

    function getAutoOnlyCapabilityDetail(id: string): string {
        if (id === MUSIC_CONTROL_CAPABILITY_ID) {
            return "Setelah NetEase Cloud Music diaktifkan, karakter dapat membaca daftar putar lokal Anda, daftar putar NetEase, lagu daftar putar, dan daftar putar saat ini melalui alat, serta melakukan operasi pemutaran seperti menambahkan ke daftar putar, melihat lagu saat ini, dan beralih lagu.";
        }
        if (id === NOTE_WALL_CAPABILITY_ID) {
            return "Setelah Dinding Catatan diaktifkan, karakter dapat menulis catatan ke dinding catatan publik melalui alat untuk meninggalkan pesan, merekam ide, atau mengatur konten obrolan ke dalam catatan yang dapat ditinjau kembali.";
        }
        if (id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
            return "Setelah Manajemen Kalender diaktifkan, karakter dapat melihat jadwal saat ini melalui alat, serta menambah, memodifikasi, atau membatalkan jadwal; operasi terkait akan menggunakan kemampuan kotak alat dan tidak lagi bergantung pada perintah jadwal lama.";
        }
        if (id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
            return "Setelah Perpustakaan Lokal diaktifkan, karakter dapat menelusuri direktori data virtual, serta membaca atau mencari kartu karakter, obrolan, Momen, memori, kotak alat, pengaturan, dan data aplikasi di ponsel kecil lokal.";
        }
        if (id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
            return "Setelah Manajemen Kotak Alat diaktifkan, karakter dapat membuat dan memelihara alat REST, suite REST, alat gabungan, dan suite alat gabungan yang ditulis sendiri; sistem akan menolak untuk mengubah konten yang dibuat secara manual oleh pengguna atau bawaan.";
        }
        return "Ini adalah kemampuan alat bawaan. Setelah diaktifkan, karakter dapat memperoleh dan memanggil alat yang sesuai sesuai kebutuhan dalam obrolan.";
    }

    function addRestPackage() {
        setDraftRestPackage(createRestToolPackage("Suite Alat Baru"));
    }
    function confirmDraftRestPackage() {
        if (!draftRestPackage) return;
        persistRestPackages([draftRestPackage, ...restPackages]);
        setDraftRestPackage(null);
    }
    function cancelDraftRestPackage() {
        setDraftRestPackage(null);
    }

    function addRestTool(packageId?: string) {
        setDraftRest(createRestTool("Alat baru", packageId));
    }
    function confirmDraftRest() {
        if (!draftRest) return;
        persistRest([draftRest, ...restTools]);
        setDraftRest(null);
    }
    function cancelDraftRest() {
        setDraftRest(null);
    }

    function addCompositePackage() {
        setDraftCompositePackage(createCompositeToolPackage("Kit komposit baru"));
    }
    function confirmDraftCompositePackage() {
        if (!draftCompositePackage) return;
        persistCompositePackages([draftCompositePackage, ...compositePackages]);
        setDraftCompositePackage(null);
    }
    function cancelDraftCompositePackage() {
        setDraftCompositePackage(null);
    }

    function addCompositeTool(packageId?: string) {
        setDraftComposite(createCompositeTool("Alat komposit baru", packageId));
    }
    function confirmDraftComposite() {
        if (!draftComposite) return;
        persistComposite([draftComposite, ...compositeTools]);
        setDraftComposite(null);
    }
    function cancelDraftComposite() {
        setDraftComposite(null);
    }

    function addMcpServer() {
        setDraftMcp(createMcpServer("Server MCP baru", ""));
    }
    function confirmDraftMcp() {
        if (!draftMcp) return;
        persistMcp([draftMcp, ...mcpServers]);
        setDraftMcp(null);
    }
    function cancelDraftMcp() {
        setDraftMcp(null);
    }

    function handleConfirmDelete() {
        if (!confirmDeleteId) return;
        if (confirmDeleteType === "rest") {
            persistRest(restTools.filter(t => t.id !== confirmDeleteId));
            if (editRestId === confirmDeleteId) setEditRestId(null);
        } else if (confirmDeleteType === "restPackage") {
            persistRestPackages(restPackages.filter(pkg => pkg.id !== confirmDeleteId));
            persistRest(restTools.filter(t => t.packageId !== confirmDeleteId));
            if (editRestPackageId === confirmDeleteId) setEditRestPackageId(null);
            if (editRestId && restTools.find(t => t.id === editRestId)?.packageId === confirmDeleteId) setEditRestId(null);
        } else if (confirmDeleteType === "composite") {
            persistComposite(compositeTools.filter(t => t.id !== confirmDeleteId));
            if (editCompositeId === confirmDeleteId) setEditCompositeId(null);
        } else if (confirmDeleteType === "compositePackage") {
            persistCompositePackages(compositePackages.filter(pkg => pkg.id !== confirmDeleteId));
            persistComposite(compositeTools.filter(t => t.packageId !== confirmDeleteId));
            if (editCompositePackageId === confirmDeleteId) setEditCompositePackageId(null);
            if (editCompositeId && compositeTools.find(t => t.id === editCompositeId)?.packageId === confirmDeleteId) setEditCompositeId(null);
        } else {
            persistMcp(mcpServers.filter(s => s.id !== confirmDeleteId));
            if (editMcpId === confirmDeleteId) setEditMcpId(null);
        }
        setConfirmDeleteId(null);
    }

    async function handleDiscover(server: McpServerConfig) {
        if (!server.url.trim()) return;
        setIsDiscovering(true);
        try {
            const tools = await discoverMcpTools(server.url, server);
            // Update draft or persisted server
            if (draftMcp?.id === server.id) {
                setDraftMcp(prev => prev ? { ...prev, discoveredTools: tools } : prev);
            } else {
                updateMcpServer(server.id, { discoveredTools: tools });
            }
        } catch (e) {
            setMcpNotice({ title: "Gagal menemukan alat", message: e instanceof Error ? e.message : "Gagal menemukan", error: true });
        } finally {
            setIsDiscovering(false);
        }
    }

    function buildExportEntries(): ToolExportEntry[] {
        const entries: ToolExportEntry[] = [];
        const restPackageIdSet = new Set(restPackages.map(pkg => pkg.id));
        const compositePackageIdSet = new Set(compositePackages.map(pkg => pkg.id));

        for (const tool of restTools.filter(t => !t.packageId || !restPackageIdSet.has(t.packageId))) {
            entries.push({
                key: `rest:${tool.id}`,
                label: tool.name,
                description: tool.description || "Alat tunggal REST",
                kind: "REST",
            });
        }
        for (const pkg of restPackages) {
            const children = restTools.filter(t => t.packageId === pkg.id);
            entries.push({
                key: `restPackage:${pkg.id}`,
                label: pkg.name,
                description: pkg.description || `${children.length} sub-alat REST`,
                kind: "Kit REST",
            });
            for (const tool of children) {
                entries.push({
                    key: `rest:${tool.id}`,
                    label: tool.name,
                    description: tool.description || `Milik ${pkg.name}`,
                    kind: "Sub-alat REST",
                });
            }
        }

        for (const tool of compositeTools.filter(t => !t.packageId || !compositePackageIdSet.has(t.packageId))) {
            entries.push({
                key: `composite:${tool.id}`,
                label: tool.name,
                description: tool.description || "Alat tunggal komposit",
                kind: "Komposit",
            });
        }
        for (const pkg of compositePackages) {
            const children = compositeTools.filter(t => t.packageId === pkg.id);
            entries.push({
                key: `compositePackage:${pkg.id}`,
                label: pkg.name,
                description: pkg.description || `${children.length} alat komposit`,
                kind: "Kit komposit",
            });
            for (const tool of children) {
                entries.push({
                    key: `composite:${tool.id}`,
                    label: tool.name,
                    description: tool.description || `Milik ${pkg.name}`,
                    kind: "Sub-alat komposit",
                });
            }
        }

        for (const server of mcpServers) {
            entries.push({
                key: `mcp:${server.id}`,
                label: server.name,
                description: server.description || server.url || "Server MCP",
                kind: "MCP",
            });
        }
        return entries;
    }

    function buildExportFile(selectedKeys: string[]): ToolboxExportFile {
        const selected = new Set(selectedKeys);
        const restPackageIds = new Set<string>();
        const restToolIds = new Set<string>();
        const compositePackageIds = new Set<string>();
        const compositeToolIds = new Set<string>();
        const mcpServerIds = new Set<string>();
        const restPackageById = new Map(restPackages.map(pkg => [pkg.id, pkg]));
        const restToolById = new Map(restTools.map(tool => [tool.id, tool]));
        const compositePackageById = new Map(compositePackages.map(pkg => [pkg.id, pkg]));
        const compositeToolById = new Map(compositeTools.map(tool => [tool.id, tool]));

        for (const pkg of restPackages) {
            if (selected.has(`restPackage:${pkg.id}`)) {
                restPackageIds.add(pkg.id);
                restTools.filter(t => t.packageId === pkg.id).forEach(t => restToolIds.add(t.id));
            }
        }
        for (const tool of restTools) {
            if (selected.has(`rest:${tool.id}`)) {
                restToolIds.add(tool.id);
                if (tool.packageId) restPackageIds.add(tool.packageId);
            }
        }
        for (const pkg of compositePackages) {
            if (selected.has(`compositePackage:${pkg.id}`)) {
                compositePackageIds.add(pkg.id);
                compositeTools.filter(t => t.packageId === pkg.id).forEach(t => compositeToolIds.add(t.id));
            }
        }
        for (const tool of compositeTools) {
            if (selected.has(`composite:${tool.id}`)) {
                compositeToolIds.add(tool.id);
                if (tool.packageId) compositePackageIds.add(tool.packageId);
            }
        }
        for (const server of mcpServers) {
            if (selected.has(`mcp:${server.id}`)) mcpServerIds.add(server.id);
        }

        let changed = true;
        while (changed) {
            changed = false;
            for (const id of Array.from(compositeToolIds)) {
                const tool = compositeToolById.get(id);
                if (!tool) continue;
                for (const step of tool.steps) {
                    if (step.toolId && restToolById.has(step.toolId) && !restToolIds.has(step.toolId)) {
                        restToolIds.add(step.toolId);
                        const parentId = restToolById.get(step.toolId)?.packageId;
                        if (parentId) restPackageIds.add(parentId);
                        changed = true;
                    }
                    if (step.toolId && compositeToolById.has(step.toolId) && !compositeToolIds.has(step.toolId)) {
                        compositeToolIds.add(step.toolId);
                        const parentId = compositeToolById.get(step.toolId)?.packageId;
                        if (parentId) compositePackageIds.add(parentId);
                        changed = true;
                    }
                    if (step.serverId && !mcpServerIds.has(step.serverId)) {
                        mcpServerIds.add(step.serverId);
                        changed = true;
                    }
                }
            }
        }

        return {
            format: "ai-phone-toolbox",
            version: 1,
            exportedAt: new Date().toISOString(),
            restPackages: Array.from(restPackageIds).map(id => restPackageById.get(id)).filter(Boolean).map(item => cloneJson(item as RestToolPackageConfig)),
            restTools: Array.from(restToolIds).map(id => restToolById.get(id)).filter(Boolean).map(item => cloneJson(item as RestToolConfig)),
            compositePackages: Array.from(compositePackageIds).map(id => compositePackageById.get(id)).filter(Boolean).map(item => cloneJson(item as CompositeToolPackageConfig)),
            compositeTools: Array.from(compositeToolIds).map(id => compositeToolById.get(id)).filter(Boolean).map(item => cloneJson(item as CompositeToolConfig)),
            mcpServers: Array.from(mcpServerIds).map(id => mcpServers.find(server => server.id === id)).filter(Boolean).map(item => cloneJson(item as McpServerConfig)),
        };
    }

    function openExportDialog() {
        const entries = buildExportEntries();
        setExportSelection(entries.map(entry => entry.key));
        setShowExportDialog(true);
    }

    async function handleExportSelected() {
        if (exportSelection.length === 0) {
            setToolboxImportError("Pilih setidaknya satu alat untuk diekspor.");
            return;
        }
        const exportData = buildExportFile(exportSelection);
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json;charset=utf-8" });
        await downloadFile(blob, `ai-phone-tools-${new Date().toISOString().slice(0, 10)}.json`);
        setShowExportDialog(false);
    }

    async function handleImportTools(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        if (!file) return;
        setToolboxImportError(null);
        setToolboxImportMessage(null);
        try {
            const parsed = JSON.parse(await file.text()) as Partial<ToolboxExportFile>;
            if (parsed.format !== "ai-phone-toolbox" || parsed.version !== 1) {
                throw new Error("Ini bukan file ekspor perangkat alat yang valid.");
            }

            const importedRestPackages = Array.isArray(parsed.restPackages) ? parsed.restPackages : [];
            const importedRestTools = Array.isArray(parsed.restTools) ? parsed.restTools : [];
            const importedCompositePackages = Array.isArray(parsed.compositePackages) ? parsed.compositePackages : [];
            const importedCompositeTools = Array.isArray(parsed.compositeTools) ? parsed.compositeTools : [];
            const importedMcpServers = Array.isArray(parsed.mcpServers) ? parsed.mcpServers : [];
            if (
                importedRestPackages.length === 0
                && importedRestTools.length === 0
                && importedCompositePackages.length === 0
                && importedCompositeTools.length === 0
                && importedMcpServers.length === 0
            ) {
                throw new Error("Tidak ada alat untuk diimpor dalam file.");
            }

            const now = Date.now();
            const restPackageIdMap = new Map<string, string>();
            const restToolIdMap = new Map<string, string>();
            const restToolNameMap = new Map<string, string>();
            const compositePackageIdMap = new Map<string, string>();
            const compositeToolIdMap = new Map<string, string>();
            const compositeToolNameMap = new Map<string, string>();
            const mcpServerIdMap = new Map<string, string>();
            const existingRestPackageNames = new Set(restPackages.map(item => item.name));
            const existingRestToolNames = new Set(restTools.map(item => item.name));
            const existingCompositePackageNames = new Set(compositePackages.map(item => item.name));
            const existingCompositeToolNames = new Set(compositeTools.map(item => item.name));
            const existingMcpNames = new Set(mcpServers.map(item => item.name));
            const existingRestIds = new Set(restTools.map(item => item.id));
            const existingCompositeIds = new Set(compositeTools.map(item => item.id));
            const existingMcpIds = new Set(mcpServers.map(item => item.id));

            const nextRestPackages = importedRestPackages.map(pkg => {
                const id = createImportedToolId("rest_pkg");
                restPackageIdMap.set(pkg.id, id);
                return {
                    ...cloneJson(pkg),
                    id,
                    name: uniqueImportedName(pkg.name, existingRestPackageNames),
                    enabled: pkg.enabled !== false,
                    builtIn: false,
                    createdBy: pkg.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            const nextRestTools = importedRestTools.map(tool => {
                const id = createImportedToolId("rest");
                restToolIdMap.set(tool.id, id);
                const name = uniqueImportedName(tool.name, existingRestToolNames);
                restToolNameMap.set(tool.name, name);
                return {
                    ...cloneJson(tool),
                    id,
                    packageId: tool.packageId ? restPackageIdMap.get(tool.packageId) : undefined,
                    name,
                    enabled: tool.enabled !== false,
                    builtIn: false,
                    createdBy: tool.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            const nextMcpServers = importedMcpServers.map(server => {
                const id = createImportedToolId("mcp");
                mcpServerIdMap.set(server.id, id);
                const copy = cloneJson(server);
                delete copy.sessionId;
                return {
                    ...copy,
                    id,
                    name: uniqueImportedName(server.name, existingMcpNames),
                    enabled: server.enabled !== false,
                    createdAt: now,
                    updatedAt: now,
                };
            });

            const nextCompositePackages = importedCompositePackages.map(pkg => {
                const id = createImportedToolId("composite_pkg");
                compositePackageIdMap.set(pkg.id, id);
                return {
                    ...cloneJson(pkg),
                    id,
                    name: uniqueImportedName(pkg.name, existingCompositePackageNames),
                    enabled: pkg.enabled !== false,
                    builtIn: false,
                    createdBy: pkg.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            for (const tool of importedCompositeTools) {
                const id = createImportedToolId("composite");
                compositeToolIdMap.set(tool.id, id);
                compositeToolNameMap.set(tool.name, uniqueImportedName(tool.name, existingCompositeToolNames));
            }

            const nextCompositeTools = importedCompositeTools.map(tool => {
                const id = compositeToolIdMap.get(tool.id) || createImportedToolId("composite");
                const name = compositeToolNameMap.get(tool.name) || tool.name;
                return {
                    ...cloneJson(tool),
                    id,
                    packageId: tool.packageId ? compositePackageIdMap.get(tool.packageId) : undefined,
                    name,
                    steps: (Array.isArray(tool.steps) ? tool.steps : []).map(step => {
                        const nextStep = cloneJson(step);
                        if (nextStep.toolId) {
                            const mappedToolId = restToolIdMap.get(nextStep.toolId) || compositeToolIdMap.get(nextStep.toolId);
                            if (mappedToolId) {
                                nextStep.toolId = mappedToolId;
                            } else if (
                                nextStep.toolType !== "internal"
                                && !existingRestIds.has(nextStep.toolId)
                                && !existingCompositeIds.has(nextStep.toolId)
                            ) {
                                delete nextStep.toolId;
                            }
                        }
                        if (nextStep.serverId) {
                            const mappedServerId = mcpServerIdMap.get(nextStep.serverId);
                            if (mappedServerId) {
                                nextStep.serverId = mappedServerId;
                            } else if (!existingMcpIds.has(nextStep.serverId)) {
                                delete nextStep.serverId;
                            }
                        }
                        if (nextStep.toolName) {
                            nextStep.toolName = restToolNameMap.get(nextStep.toolName)
                                || compositeToolNameMap.get(nextStep.toolName)
                                || nextStep.toolName;
                        }
                        return nextStep;
                    }),
                    enabled: tool.enabled !== false,
                    builtIn: false,
                    createdBy: tool.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            persistRestPackages([...nextRestPackages, ...restPackages]);
            persistRest([...nextRestTools, ...restTools]);
            persistMcp([...nextMcpServers, ...mcpServers]);
            persistCompositePackages([...nextCompositePackages, ...compositePackages]);
            persistComposite([...nextCompositeTools, ...compositeTools]);

            const count = nextRestPackages.length + nextRestTools.length + nextCompositePackages.length + nextCompositeTools.length + nextMcpServers.length;
            setToolboxImportMessage(`Impor selesai: Total diimpor ${count} konfigurasi alat.`);
        } catch (error) {
            setToolboxImportError(error instanceof Error ? error.message : "Impor gagal.");
        } finally {
            event.target.value = "";
        }
    }

    useEffect(() => {
        setSubpageRightAction("toolbox", (
            <div className="relative">
                <button
                    type="button"
                    aria-label="Menu alat"
                    onClick={() => setToolsMenuOpen(open => !open)}
                    className="modal-header-btn modal-header-btn-muted"
                >
                    <MoreHorizontal size={20} />
                </button>
                {toolsMenuOpen && (
                    <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-[132px] rounded-[14px] border border-black/10 bg-white p-1 shadow-xl">
                        <button
                            type="button"
                            className="flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-left text-xs font-semibold text-gray-800 hover:bg-gray-100"
                            onClick={() => {
                                setToolsMenuOpen(false);
                                importFileRef.current?.click();
                            }}
                        >
                            <Upload size={14} />
                            {" "}Alat Impor
                        </button>
                        <button
                            type="button"
                            className="flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-left text-xs font-semibold text-gray-800 hover:bg-gray-100"
                            onClick={() => {
                                setToolsMenuOpen(false);
                                openExportDialog();
                            }}
                        >
                            <Download size={14} />
                            {" "}Ekspor alat
                        </button>
                    </div>
                )}
            </div>
        ));
        return () => setSubpageRightAction("toolbox", null);
    }, [setSubpageRightAction, toolsMenuOpen, restPackages, restTools, compositePackages, compositeTools, mcpServers]);

    // Active edit target: draft (new) or existing
    const editRestPackage = draftRestPackage || (editRestPackageId ? restPackages.find(pkg => pkg.id === editRestPackageId) : null);
    const isNewRestPackage = !!draftRestPackage;
    const editRest = draftRest || (editRestId ? restTools.find(t => t.id === editRestId) : null);
    const isNewRest = !!draftRest;
    const editCompositePackage = draftCompositePackage || (editCompositePackageId ? compositePackages.find(pkg => pkg.id === editCompositePackageId) : null);
    const isNewCompositePackage = !!draftCompositePackage;
    const editComposite = draftComposite || (editCompositeId ? compositeTools.find(t => t.id === editCompositeId) : null);
    const isNewComposite = !!draftComposite;
    const editMcp = draftMcp || (editMcpId ? mcpServers.find(s => s.id === editMcpId) : null);
    const isNewMcp = !!draftMcp;
    const restPackageIds = new Set(restPackages.map(pkg => pkg.id));
    const singleRestTools = restTools.filter(t => !t.packageId || !restPackageIds.has(t.packageId));
    const compositePackageIds = new Set(compositePackages.map(pkg => pkg.id));
    const singleCompositeTools = compositeTools.filter(t => !t.packageId || !compositePackageIds.has(t.packageId));
    const customAppToolGroups = Array.from(customAppTools.reduce((map, tool) => {
        const group = map.get(tool.appId) ?? [];
        group.push(tool);
        map.set(tool.appId, group);
        return map;
    }, new Map<string, CustomAppToolEntry[]>()).values());
    const editCustomAppTool = editCustomAppToolKey
        ? customAppTools.find(tool => customAppToolKey(tool) === editCustomAppToolKey) ?? null
        : null;
    const exportEntries = buildExportEntries();

    return (
        <div className="flex flex-col gap-[24px] h-full">
            <input
                ref={importFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleImportTools}
            />
            {/* 通用：单条消息的工具循环轮数上限 */}
            <div className="ui-group-card !flex-row !items-center">
                <div className="flex-1 flex flex-col gap-1 min-w-0">
                    <span className="menu-label">Batas putaran alat</span>
                    <span className="menu-desc !mt-0 !whitespace-normal">Jumlah maksimum putaran pemanggilan alat per pesan (satu permintaan model per putaran, jumlah pesan tidak terbatas dalam satu putaran). Tugas berkelanjutan (seperti komputer peran menjalankan perintah) dapat ditingkatkan</span>
                </div>
                <div className="shrink-0 w-[112px]">
                    <Select
                        value={String(maxToolRounds)}
                        onChange={e => handleMaxToolRoundsChange(Number(e.target.value))}
                    >
                        {[3, 5, 8, 12, 20].map(n => <option key={n} value={n}>{n === 5 ? "5 (default)" : n}</option>)}
                    </Select>
                </div>
            </div>
            {/* REST Tools */}
            <div className="flex justify-between items-center gap-3">
                <p className="settings-menu-section-title">Tools</p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => addRestTool()}
                        className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-gray-800 shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        <span>Tambah tunggal</span>
                    </button>
                    <button
                        type="button"
                        onClick={addRestPackage}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[18px] bg-black px-3 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={14} strokeWidth={1.8} />
                        {" "}Tambah kit
                    </button>
                </div>
            </div>

            {restTools.length === 0 && restPackages.length === 0 ? (
                <div className="ui-empty-compact mt-2">
                    <div className="ui-icon-circle"><Wrench size={24} /></div>
                    <span className="menu-label font-semibold">Tidak ada alat</span>
                    <span className="menu-desc max-w-[240px]">Anda dapat membuat alat REST tunggal, atau membuat kit lalu menambahkan beberapa sub-alat.</span>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    {singleRestTools.map(t => (
                        <div key={t.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditRestId(t.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-[6px] min-w-0">
                                        <span className="menu-label truncate min-w-0">{t.name}</span>
                                        {t.builtIn && <span className="ui-badge shrink-0" data-variant="success">Bawaan</span>}
                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                    </div>
                                    <span className="menu-desc !mt-0 truncate">{t.description || "Belum dikonfigurasi"}</span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                {!t.builtIn && (
                                    <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("rest"); }}
                                        className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                )}
                                <Toggle checked={t.enabled} onChange={v => updateRestTool(t.id, { enabled: v })} />
                            </div>
                        </div>
                    ))}

                    {restPackages.map(pkg => {
                        const children = restTools.filter(t => t.packageId === pkg.id);
                        return (
                            <div key={pkg.id} className="flex flex-col gap-1.5">
                                <div className="ui-group-card !flex-row !items-center">
                                    <button onClick={() => setEditRestPackageId(pkg.id)}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{pkg.name}</span>
                                                {pkg.builtIn && <span className="ui-badge shrink-0" data-variant="success">Bawaan</span>}
                                                <span className="ui-badge shrink-0">{children.length} sub-alat</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{pkg.description || "Belum dikonfigurasi"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        {!pkg.builtIn && (
                                            <>
                                                <button onClick={() => addRestTool(pkg.id)}
                                                    className="ui-link-btn" data-variant="muted"><Plus size={14} /></button>
                                                <button onClick={() => { setConfirmDeleteId(pkg.id); setConfirmDeleteType("restPackage"); }}
                                                    className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                            </>
                                        )}
                                        <Toggle checked={pkg.enabled} onChange={v => updateRestPackage(pkg.id, { enabled: v })} />
                                    </div>
                                </div>

                                <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-border)] pl-3">
                                    {children.length === 0 ? (
                                        <div className="ui-group-card py-2">
                                            <span className="menu-desc !mt-0">Belum ada sub-alat</span>
                                        </div>
                                    ) : children.map(t => (
                                        <div key={t.id} className="ui-group-card !flex-row !items-center py-2">
                                            <button onClick={() => setEditRestId(t.id)}
                                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden">
                                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                    <div className="flex items-center gap-[6px] min-w-0">
                                                        <span className="menu-label truncate min-w-0">{t.name}</span>
                                                        {t.builtIn && <span className="ui-badge shrink-0" data-variant="success">Bawaan</span>}
                                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                    </div>
                                                    <span className="menu-desc !mt-0 truncate">{t.description || "Belum dikonfigurasi"}</span>
                                                </div>
                                            </button>
                                            <div className="flex items-center gap-3 shrink-0">
                                                {!t.builtIn && (
                                                    <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("rest"); }}
                                                        className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                                )}
                                                <Toggle checked={t.enabled} onChange={v => updateRestTool(t.id, { enabled: v })} />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Workflows */}
            <div className="flex justify-between items-center gap-3">
                <p className="settings-menu-section-title">Workflows</p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => addCompositeTool()}
                        className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-gray-800 shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        <span>Tambah tunggal</span>
                    </button>
                    <button
                        type="button"
                        onClick={addCompositePackage}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[18px] bg-black px-3 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={14} strokeWidth={1.8} />
                        {" "}Tambah kit
                    </button>
                </div>
            </div>

            {compositeTools.length === 0 && compositePackages.length === 0 ? (
                <div className="ui-empty-compact mt-2"><span className="menu-desc">Belum ada Workflow</span></div>
            ) : (
                <div className="flex flex-col gap-2">
                    {singleCompositeTools.map(t => (
                        <div key={t.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditCompositeId(t.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-[6px] min-w-0">
                                        <span className="menu-label truncate min-w-0">{t.name}</span>
                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                        <span className="ui-badge shrink-0">{t.steps.length} Langkah</span>
                                    </div>
                                    <span className="menu-desc !mt-0 truncate">{t.description || "Belum dikonfigurasi"}</span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                {!t.builtIn && (
                                    <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("composite"); }}
                                        className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                )}
                                <Toggle checked={t.enabled} onChange={v => updateCompositeTool(t.id, { enabled: v })} />
                            </div>
                        </div>
                    ))}

                    {compositePackages.map(pkg => {
                        const children = compositeTools.filter(t => t.packageId === pkg.id);
                        const isExpanded = expandedCompositePackageIds.has(pkg.id);
                        return (
                            <div key={pkg.id} className="flex flex-col gap-1.5">
                                <div className="ui-group-card !flex-row !items-center">
                                    <button
                                        type="button"
                                        onClick={() => toggleCompositePackageExpanded(pkg.id)}
                                        aria-expanded={isExpanded}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                        <span className="shrink-0 text-gray-500">
                                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                        </span>
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{pkg.name}</span>
                                                {pkg.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                <span className="ui-badge shrink-0">{children.length} alat komposit</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{pkg.description || "Belum dikonfigurasi"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => setEditCompositePackageId(pkg.id)}
                                            className="ui-link-btn"
                                            data-variant="muted"
                                            aria-label="Edit kit komposit"
                                        >
                                            <MoreHorizontal size={14} />
                                        </button>
                                        {!pkg.builtIn && (
                                            <>
                                                <button onClick={() => addCompositeTool(pkg.id)}
                                                    className="ui-link-btn" data-variant="muted"><Plus size={14} /></button>
                                                <button onClick={() => { setConfirmDeleteId(pkg.id); setConfirmDeleteType("compositePackage"); }}
                                                    className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                            </>
                                        )}
                                        <Toggle checked={pkg.enabled} onChange={v => updateCompositePackage(pkg.id, { enabled: v })} />
                                    </div>
                                </div>

                                {isExpanded && (
                                    <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-border)] pl-3">
                                        {children.length === 0 ? (
                                            <div className="ui-group-card py-2">
                                                <span className="menu-desc !mt-0">Belum ada alat komposit</span>
                                            </div>
                                        ) : children.map(t => (
                                            <div key={t.id} className="ui-group-card !flex-row !items-center py-2">
                                                <button onClick={() => setEditCompositeId(t.id)}
                                                    className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden">
                                                    <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                        <div className="flex items-center gap-[6px] min-w-0">
                                                            <span className="menu-label truncate min-w-0">{t.name}</span>
                                                            {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                            <span className="ui-badge shrink-0">{t.steps.length} Langkah</span>
                                                        </div>
                                                        <span className="menu-desc !mt-0 truncate">{t.description || "Belum dikonfigurasi"}</span>
                                                    </div>
                                                </button>
                                                <div className="flex items-center gap-3 shrink-0">
                                                    {!t.builtIn && (
                                                        <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("composite"); }}
                                                            className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                                    )}
                                                    <Toggle checked={t.enabled} onChange={v => updateCompositeTool(t.id, { enabled: v })} />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Internal Capabilities */}
            <div className="flex justify-between items-center">
                <p className="settings-menu-section-title">Internal Capabilities</p>
            </div>

            <div className="flex flex-col gap-2">
                {/* 角色电脑的开关收进 设置 → 角色电脑，与小坊的开关放在一处 */}
                {internalCapabilities.filter(item => item.id !== AGENT_COMPUTER_CAPABILITY_ID).map(item => {
                    const summary = (
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <div className="flex items-center gap-[6px] min-w-0">
                                <span className="menu-label truncate min-w-0">{item.name}</span>
                                <span className="ui-badge shrink-0">Bawaan</span>
                            </div>
                            <span className="menu-desc !mt-0 truncate">{item.description}</span>
                        </div>
                    );

                    return (
                        <div key={item.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditInternalId(item.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                {summary}
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                <Toggle
                                    checked={item.enabled && item.mode !== "off"}
                                    onChange={v => updateInternalCapability(item.id, {
                                        enabled: v,
                                        mode: v
                                            ? (isAutoOnlyInternalCapability(item.id) ? "auto" : (item.mode === "off" ? defaultInternalMode(item.id) : item.mode))
                                            : "off",
                                    })}
                                />
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Custom APP Tools */}
            <div className="flex justify-between items-center">
                <p className="settings-menu-section-title">Custom APP Tools</p>
            </div>

            {customAppTools.length === 0 ? (
                <div className="ui-empty-compact mt-2">
                    <span className="menu-desc">Belum ada alat APP kustom yang dibagikan ke obrolan dan APP lain</span>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    {customAppToolGroups.map(group => {
                        const first = group[0];
                        if (group.length === 1) {
                            return (
                                <div key={customAppToolKey(first)} className="ui-group-card !flex-row !items-center">
                                    <button
                                        type="button"
                                        onClick={() => setEditCustomAppToolKey(customAppToolKey(first))}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden"
                                    >
                                        {first.appIconDataUrl && <img src={first.appIconDataUrl} alt="" className="w-8 h-8 rounded-[8px] object-cover shrink-0" />}
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{first.name}</span>
                                                <span className="ui-badge shrink-0">APP</span>
                                                <span className="ui-badge shrink-0">{first.appName}</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{first.description || "Alat obrolan dari APP kustom"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <Toggle checked={isCustomAppToolEnabled(first)} onChange={v => void updateCustomAppToolEnabled(first, v)} />
                                    </div>
                                </div>
                            );
                        }
                        const groupEnabled = group.some(isCustomAppToolEnabled);
                        const isExpanded = expandedCustomAppGroupIds.has(first.appId);
                        return (
                            <div key={first.appId} className="flex flex-col gap-1.5">
                                <div className="ui-group-card !flex-row !items-center">
                                    <button
                                        type="button"
                                        onClick={() => toggleCustomAppGroupExpanded(first.appId)}
                                        aria-expanded={isExpanded}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                        <span className="shrink-0 text-gray-500">
                                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                        </span>
                                        {first.appIconDataUrl && <img src={first.appIconDataUrl} alt="" className="w-8 h-8 rounded-[8px] object-cover shrink-0" />}
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{first.appName}{" "}alat</span>
                                                <span className="ui-badge shrink-0">APP</span>
                                                <span className="ui-badge shrink-0">{group.length} sub-alat</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">Alat APP kustom dari "{" "}{first.appName}{" "}" toolkit</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <Toggle checked={groupEnabled} onChange={v => void updateCustomAppToolGroupEnabled(group, v)} />
                                    </div>
                                </div>
                                {isExpanded && (
                                <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-border)] pl-3">
                                    {group.map(tool => (
                                        <div key={customAppToolKey(tool)} className="ui-group-card !flex-row !items-center py-2">
                                            <button
                                                type="button"
                                                onClick={() => setEditCustomAppToolKey(customAppToolKey(tool))}
                                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden"
                                            >
                                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                    <div className="flex items-center gap-[6px] min-w-0">
                                                        <span className="menu-label truncate min-w-0">{tool.name}</span>
                                                        <span className="ui-badge shrink-0">{customAppToolVisibilityLabel(tool)}</span>
                                                    </div>
                                                    <span className="menu-desc !mt-0 truncate">{tool.description || "Deskripsi belum dikonfigurasi"}</span>
                                                </div>
                                            </button>
                                            <div className="flex items-center gap-3 shrink-0">
                                                <Toggle checked={isCustomAppToolEnabled(tool)} onChange={v => void updateCustomAppToolEnabled(tool, v)} />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* MCP Servers */}
            <div className="flex justify-between items-center gap-3">
                <p className="settings-menu-section-title">MCP Servers</p>
                <button
                    onClick={addMcpServer}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[18px] bg-black px-3 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Plus size={14} strokeWidth={1.8} />
                    {" "}Tambah alat MCP baru
                </button>
            </div>

            {mcpServers.length === 0 ? (
                <div className="ui-empty-compact mt-2"><span className="menu-desc">Belum ada server MCP</span></div>
            ) : (
                <div className="flex flex-col gap-2">
                    {mcpServers.map(s => (
                        <div key={s.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditMcpId(s.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <span className="menu-label truncate min-w-0">{s.name}</span>
                                    <span className="menu-desc !mt-0 truncate">
                                        {s.description || (s.discoveredTools ? `${s.discoveredTools.length} alat` : s.url ? "Terkonfigurasi" : "Belum dikonfigurasi")}
                                    </span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                <button onClick={() => { setConfirmDeleteId(s.id); setConfirmDeleteType("mcp"); }}
                                    className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                <Toggle checked={s.enabled} onChange={v => updateMcpServer(s.id, { enabled: v })} />
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* ── REST package edit modal ── */}
            {editRestPackage && (() => {
                const setP = (updates: Partial<RestToolPackageConfig>) => {
                    if (isNewRestPackage) setDraftRestPackage(prev => prev ? { ...prev, ...updates } : prev);
                    else updateRestPackage(editRestPackage.id, updates);
                };
                const onConfirm = () => { if (isNewRestPackage) confirmDraftRestPackage(); else setEditRestPackageId(null); };
                const onCancel = () => { if (isNewRestPackage) cancelDraftRestPackage(); else setEditRestPackageId(null); };
                const title = editRestPackage.builtIn ? editRestPackage.name : (isNewRestPackage ? "Tambah toolkit" : "Edit toolkit");
                const childCount = restTools.filter(t => t.packageId === editRestPackage.id).length;

                if (editRestPackage.builtIn) {
                    return (
                        <ContentDialog title={title} confirmLabel="Menyelesaikan" onConfirm={onConfirm} onCancel={onCancel}>
                            <div className="flex flex-col gap-3">
                                <span className="menu-desc">{editRestPackage.description}</span>
                                <span className="menu-desc">Saat ini berisi {childCount} sub-alat REST bawaan.</span>
                            </div>
                        </ContentDialog>
                    );
                }

                return (
                    <ContentDialog title={title} confirmLabel={isNewRestPackage ? "membuat" : "Menyelesaikan"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Nama toolkit</label>
                                <Input value={editRestPackage.name} onChange={e => setP({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Deskripsi toolkit</label>
                                <Input value={editRestPackage.description} placeholder="Contoh: Cari, baca, dan atur konten web" onChange={e => setP({ description: e.target.value })} />
                            </div>
                            {!isNewRestPackage && (
                                <div className="ui-group-card">
                                    <span className="menu-label">Sub-alat</span>
                                    <span className="menu-desc !mt-0">Saat ini berisi {childCount} sub-alat REST.</span>
                                    <button className="ui-link-btn self-start flex items-center gap-1" onClick={() => {
                                        setEditRestPackageId(null);
                                        addRestTool(editRestPackage.id);
                                    }}>
                                        <Plus size={14} /> Tambah sub-alat
                                    </button>
                                </div>
                            )}
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── REST tool edit modal ── */}
            {editRest && (() => {
                // Unified setter: updates draft or persisted storage
                const setR = (updates: Partial<RestToolConfig>) => {
                    if (isNewRest) setDraftRest(prev => prev ? { ...prev, ...updates } : prev);
                    else updateRestTool(editRest.id, updates);
                };
                const onConfirm = () => { if (isNewRest) confirmDraftRest(); else setEditRestId(null); };
                const onCancel = () => { if (isNewRest) cancelDraftRest(); else setEditRestId(null); };
                const title = editRest.builtIn ? editRest.name : (isNewRest ? "Tambah alat" : "Edit alat");

                if (editRest.builtIn) {
                    // Only tools that carry a key in fixedParams (weather/search) need an
                    // API Key field; keyless tools like 查看网页 (Jina Reader) don't.
                    const apiKeyField = Object.keys(editRest.fixedParams || {})[0];
                    return (
                        <ContentDialog title={title} confirmLabel="Menyelesaikan" onConfirm={onConfirm} onCancel={onCancel}>
                            <div className="flex flex-col gap-3">
                                <span className="menu-desc">{editRest.description}</span>
                                {apiKeyField && (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">API Key</label>
                                    <Input type="password" value={editRest.fixedParams?.[apiKeyField] ?? ""} placeholder="Masukkan API Key Anda"
                                        onChange={e => setR({ fixedParams: { ...editRest.fixedParams, [apiKeyField]: e.target.value } })} />
                                    <span className="menu-desc ml-1">
                                        {editRest.id === "builtin_weather" && "Daftar gratis di weatherapi.com"}
                                        {editRest.id === "builtin_search" && "Daftar gratis di tavily.com"}
                                    </span>
                                </div>
                                )}
                                <div className="flex items-center justify-between gap-3">
                                    <span className="menu-desc">Mode langsung (lewati proksi server, tanpa batas waktu)</span>
                                    <Toggle checked={editRest.directFetch ?? true} onChange={c => setR({ directFetch: c })} />
                                </div>
                            </div>
                        </ContentDialog>
                    );
                }

                return (
                    <ContentDialog title={title} confirmLabel={isNewRest ? "membuat" : "Menyelesaikan"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Nama alat</label>
                                <Input value={editRest.name} onChange={e => setR({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Deskripsi fungsi</label>
                                <Input value={editRest.description} placeholder="Apa yang dilakukan alat ini" onChange={e => setR({ description: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Toolkit terkait</label>
                                <Select value={editRest.packageId || ""} onChange={e => setR({ packageId: e.target.value || undefined })}>
                                    <option value="">Jangan masukkan ke toolkit (alat tunggal)</option>
                                    {restPackages.filter(pkg => !pkg.builtIn).map(pkg => (
                                        <option key={pkg.id} value={pkg.id}>{pkg.name}</option>
                                    ))}
                                </Select>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Alamat Antarmuka</label>
                                <Input value={editRest.endpoint} placeholder="https://api.example.com/..." onChange={e => setR({ endpoint: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Metode Permintaan</label>
                                <Select value={editRest.method} onChange={e => setR({ method: e.target.value as "GET" | "POST" })}>
                                    <option value="GET">GET</option>
                                    <option value="POST">POST</option>
                                </Select>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <span className="menu-desc">Mode langsung (lewati proksi server, tanpa batas waktu)</span>
                                <Toggle checked={editRest.directFetch ?? true} onChange={c => setR({ directFetch: c })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Parameter tetap (API Key, dll., tidak diekspos ke AI)</label>
                                <FixedParamsEditor params={editRest.fixedParams || {}} onChange={fp => setR({ fixedParams: fp })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Header permintaan (opsional)</label>
                                <FixedParamsEditor params={editRest.headers || {}} onChange={h => setR({ headers: h })}
                                    keyPlaceholder="Nama Header" valuePlaceholder="Nilai Header" />
                                <span className="menu-desc ml-1">Alamat antarmuka mendukung {"{{parameter_name}}"} sisipkan dengan escape,{" "}{"{{{parameter_name}}}"} sisipkan apa adanya; header permintaan mendukung {"{{parameter_name}}"}。</span>
                            </div>
                            {editRest.method === "POST" && (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">Templat isi permintaan (JSON, opsional)</label>
                                    <Textarea
                                        className="font-mono ts-11"
                                        rows={5}
                                        value={editRest.bodyTemplate || ""}
                                        placeholder={`{\n  "input": "{{text}}",\n  "options": {\n    "tone": "{{style}}"\n  }\n}`}
                                        onChange={e => setR({ bodyTemplate: e.target.value })}
                                    />
                                    <span className="menu-desc ml-1">Jika kosong, gunakan logika lama: gabungkan parameter AI dan tetap langsung sebagai POST JSON.</span>
                                </div>
                            )}
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Definisi parameter AI (JSON Schema)</label>
                                <Textarea className="font-mono ts-11" rows={4} value={editRest.parameterSchema}
                                    onChange={e => setR({ parameterSchema: e.target.value })} />
                            </div>
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Composite package edit modal ── */}
            {editCompositePackage && (() => {
                const setP = (updates: Partial<CompositeToolPackageConfig>) => {
                    if (isNewCompositePackage) setDraftCompositePackage(prev => prev ? { ...prev, ...updates } : prev);
                    else updateCompositePackage(editCompositePackage.id, updates);
                };
                const onConfirm = () => { if (isNewCompositePackage) confirmDraftCompositePackage(); else setEditCompositePackageId(null); };
                const onCancel = () => { if (isNewCompositePackage) cancelDraftCompositePackage(); else setEditCompositePackageId(null); };
                const title = isNewCompositePackage ? "Tambahkan Bundel Kit" : "Edit kit komposit";
                const childCount = compositeTools.filter(t => t.packageId === editCompositePackage.id).length;

                return (
                    <ContentDialog title={title} confirmLabel={isNewCompositePackage ? "membuat" : "Menyelesaikan"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Nama toolkit</label>
                                <Input value={editCompositePackage.name} onChange={e => setP({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Deskripsi toolkit</label>
                                <Input value={editCompositePackage.description} placeholder="Contoh: Riset web, rapikan kontak, cek jadwal" onChange={e => setP({ description: e.target.value })} />
                            </div>
                            {!isNewCompositePackage && (
                                <div className="ui-group-card">
                                    <span className="menu-label">Alat Kombinasi</span>
                                    <span className="menu-desc !mt-0">Saat ini berisi {childCount} alat kombinasi.</span>
                                    <button className="ui-link-btn self-start flex items-center gap-1" onClick={() => {
                                        setEditCompositePackageId(null);
                                        addCompositeTool(editCompositePackage.id);
                                    }}>
                                        <Plus size={14} /> Tambah Alat Kombinasi
                                    </button>
                                </div>
                            )}
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Composite tool edit modal ── */}
            {editComposite && (() => {
                const setC = (updates: Partial<CompositeToolConfig>) => {
                    if (isNewComposite) setDraftComposite(prev => prev ? { ...prev, ...updates } : prev);
                    else updateCompositeTool(editComposite.id, updates);
                };
                const onConfirm = () => { if (isNewComposite) confirmDraftComposite(); else setEditCompositeId(null); };
                const onCancel = () => { if (isNewComposite) cancelDraftComposite(); else setEditCompositeId(null); };
                const title = isNewComposite ? "Tambah Alat Kombinasi" : "Edit Alat Kombinasi";
                const parentCompositePackage = editComposite.packageId
                    ? compositePackages.find(pkg => pkg.id === editComposite.packageId)
                    : null;
                const belongsToBuiltInPackage = Boolean(editComposite.builtIn || parentCompositePackage?.builtIn);

                return (
                    <ContentDialog title={title} confirmLabel={isNewComposite ? "membuat" : "Menyelesaikan"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Nama alat</label>
                                <Input value={editComposite.name} onChange={e => setC({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Deskripsi fungsi</label>
                                <Input value={editComposite.description} placeholder="Alur apa yang diselesaikan alat kombinasi ini" onChange={e => setC({ description: e.target.value })} />
                            </div>
                            {belongsToBuiltInPackage ? (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">Workflow Terkait</label>
                                    <div className="ui-group-card py-2">
                                        <span className="menu-label">{parentCompositePackage?.name || "Workflow Bawaan"}</span>
                                        <span className="menu-desc !mt-0">Sub-alat Workflow bawaan, kit terkait tidak dapat dimodifikasi.</span>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">Workflow Terkait</label>
                                    <Select value={editComposite.packageId || ""} onChange={e => setC({ packageId: e.target.value || undefined })}>
                                        <option value="">Jangan masukkan ke Workflow (Alat Kombinasi Tunggal)</option>
                                        {compositePackages.filter(pkg => !pkg.builtIn).map(pkg => (
                                            <option key={pkg.id} value={pkg.id}>{pkg.name}</option>
                                        ))}
                                    </Select>
                                </div>
                            )}
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Definisi parameter AI (JSON Schema)</label>
                                <Textarea className="font-mono ts-11" rows={4} value={editComposite.parameterSchema}
                                    onChange={e => setC({ parameterSchema: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Langkah Eksekusi</label>
                                <CompositeStepsEditor steps={editComposite.steps} onChange={steps => setC({ steps })} />
                                <span className="menu-desc ml-1">Dukungan Templat Parameter {"{{input.xxx}}"}、{"{{last.data}}"}、{"{{steps.名称.data}}"}{" "}; jika hasilnya JSON, Anda juga dapat menggunakan {"{{steps.名称.json}}"}。</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Templat Pengembalian Akhir (Opsional)</label>
                                <Textarea
                                    className="font-mono ts-11"
                                    rows={3}
                                    value={editComposite.outputTemplate || ""}
                                    placeholder="{{last.data}}"
                                    onChange={e => setC({ outputTemplate: e.target.value })}
                                />
                            </div>
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Custom APP tool details ── */}
            {editCustomAppTool && (
                <ContentDialog
                    title={editCustomAppTool.name}
                    confirmLabel="Menyelesaikan"
                    onConfirm={() => setEditCustomAppToolKey(null)}
                    onCancel={() => setEditCustomAppToolKey(null)}
                >
                    <div className="flex flex-col gap-3">
                        <div className="ui-group-card">
                            <span className="menu-label">Aplikasi Sumber</span>
                            <span className="menu-desc !mt-0">{editCustomAppTool.appName}</span>
                        </div>
                        <div className="ui-group-card">
                            <span className="menu-label">Cakupan Penggunaan</span>
                            <span className="menu-desc !mt-0">{customAppToolVisibilityLabel(editCustomAppTool)}{" "}Untuk obrolan biasa dan aplikasi lain</span>
                        </div>
                        {editCustomAppTool.description && (
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Deskripsi fungsi</label>
                                <div className="ui-group-card py-2">
                                    <span className="menu-desc !mt-0 whitespace-pre-wrap">{editCustomAppTool.description}</span>
                                </div>
                            </div>
                        )}
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">Handler</label>
                            <div className="ui-group-card py-2">
                                <span className="menu-label">{editCustomAppTool.handler || editCustomAppTool.id}</span>
                                <span className="menu-desc !mt-0">Didaftarkan dan dieksekusi oleh halaman APP kustom, kotak alat tidak mengedit secara langsung.</span>
                            </div>
                        </div>
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">Definisi Parameter AI</label>
                            <pre className="ui-group-card max-h-[220px] overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
                                {JSON.stringify(editCustomAppTool.parameterSchema || { type: "object", properties: {} }, null, 2)}
                            </pre>
                        </div>
                    </div>
                </ContentDialog>
            )}

            {/* ── MCP server edit modal ── */}
            {editMcp && (() => {
                const setM = (updates: Partial<McpServerConfig>) => {
                    if (isNewMcp) setDraftMcp(prev => prev ? { ...prev, ...updates } : prev);
                    else updateMcpServer(editMcp.id, updates);
                };
                const hasAuthHeader = (headers?: Record<string, string>) =>
                    Object.keys(headers || {}).some(k => k.trim().toLowerCase() === "authorization");
                // Token 会覆盖请求头里的 Authorization——在冲突刚形成时弹一次提醒，不在页面常驻
                const noticeTokenOverridesHeader = () => setMcpNotice({
                    title: "Header permintaan Authorization akan diabaikan",
                    message: "Saat 'Token Akses' dan header permintaan Authorization dikonfigurasi bersamaan, kolom Token akan diutamakan, dan Authorization di header tidak akan dikirim. Disarankan hanya menyisakan satu.",
                    error: true,
                });
                const onConfirm = () => { if (isNewMcp) confirmDraftMcp(); else setEditMcpId(null); };
                const onCancel = () => { if (isNewMcp) cancelDraftMcp(); else setEditMcpId(null); };

                return (
                    <ContentDialog title={isNewMcp ? "Tambahkan Server MCP" : "Server MCP"} confirmLabel={isNewMcp ? "membuat" : "Menyelesaikan"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">nama</label>
                                <Input value={editMcp.name} onChange={e => setM({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">URL Server</label>
                                <Input value={editMcp.url} placeholder="https://mcp-server.example.com" onChange={e => setM({ url: e.target.value })} />
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <span className="menu-desc">Mode Langsung (Permintaan langsung peramban, wajib untuk MCP lokal/intranet; server harus mengizinkan CORS, hanya mendukung HTTP Streamable)</span>
                                <Toggle className="flex-none" checked={editMcp.directFetch ?? false} onChange={c => setM({ directFetch: c })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Deskripsi Alat</label>
                                <Input
                                    value={editMcp.description || ""}
                                    placeholder="Contoh: Pesan McDonald's, cek menu, ambil kupon, dan buat pesanan"
                                    onChange={e => setM({ description: e.target.value })}
                                />
                                <span className="menu-desc ml-1">Deskripsi ini akan dikirim ke AI bersama nama MCP, daftar alat spesifik tidak akan dimasukkan ke konteks secara default.</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Token Akses (Opsional)</label>
                                <Input
                                    type="password"
                                    value={editMcp.accessToken || ""}
                                    placeholder="Isi di sini untuk MCP yang memerlukan otentikasi, akan dikirim sebagai Bearer Token"
                                    onChange={e => {
                                        const nextToken = e.target.value.trim().replace(/^bearer\s+/i, "");
                                        if (nextToken && !editMcp.accessToken && hasAuthHeader(editMcp.headers)) noticeTokenOverridesHeader();
                                        setM({
                                        accessToken: nextToken,
                                        refreshToken: undefined,
                                        tokenExpiresAt: undefined,
                                        oauthClientId: undefined,
                                        oauthClientSecret: undefined,
                                        oauthTokenEndpoint: undefined,
                                        oauthAuthorizationEndpoint: undefined,
                                        oauthRegistrationEndpoint: undefined,
                                        oauthAuthorizationServer: undefined,
                                        oauthProtectedResourceMetadataUrl: undefined,
                                        });
                                    }}
                                />
                                <span className="menu-desc ml-1">Berlaku untuk server MCP yang memerlukan `Authorization: Bearer TOKEN`.</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Header permintaan (opsional)</label>
                                <FixedParamsEditor
                                    params={editMcp.headers || {}}
                                    onChange={headers => {
                                        if (editMcp.accessToken && !hasAuthHeader(editMcp.headers) && hasAuthHeader(headers)) noticeTokenOverridesHeader();
                                        setM({ headers });
                                    }}
                                    keyPlaceholder="Nama Header"
                                    valuePlaceholder="Nilai Header"
                                />
                            </div>
                            {editMcp.url.trim() && (
                                <>
                                    <div className="modal-footer !p-0">
                                        <button className="ui-btn ui-btn-primary" onClick={() => handleDiscover(editMcp)}
                                            disabled={isDiscovering || !editMcp.url.trim()}>
                                            <Search size={14} /> {isDiscovering ? "Menemukan..." : "Temukan Alat"}
                                        </button>
                                        <button className="ui-btn ui-btn-outline" onClick={async () => {
                                            setIsAuthorizing(true);
                                            const targetMcp = { ...editMcp };
                                            if (draftMcp?.id === editMcp.id) {
                                                persistMcp([targetMcp, ...mcpServers]);
                                                setDraftMcp(null);
                                                setEditMcpId(targetMcp.id);
                                            }
                                            const r = await startMcpOAuth(targetMcp);
                                            setIsAuthorizing(false);
                                            if (r.success) {
                                                setMcpServers(loadMcpServers());
                                                setMcpNotice({ title: "Otorisasi OAuth Berhasil", message: "Token akses telah diperoleh, Anda dapat langsung menggunakan server MCP ini." });
                                            } else {
                                                setMcpNotice({ title: "Otorisasi OAuth Gagal", message: r.error || "Otorisasi Gagal", error: true });
                                            }
                                        }} disabled={isAuthorizing || !editMcp.url.trim()}>
                                            {isAuthorizing ? "Mengautorisasi..." : "Autorisasi OAuth"}
                                        </button>
                                    </div>
                                    {editMcp.accessToken && <span className="menu-desc text-[var(--c-icon-green)]">✓ Token Dikonfigurasi</span>}
                                    {editMcp.discoveredTools && editMcp.discoveredTools.length > 0 && (
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">Ditemukan {editMcp.discoveredTools.length} alat</label>
                                            {editMcp.discoveredTools.map((t, i) => (
                                                <div key={i} className="ui-group-card py-2">
                                                    <span className="menu-label">{t.name}</span>
                                                    <span className="menu-desc !mt-0">{t.description}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Internal capability edit modal ── */}
            {editInternalId && (() => {
                const capability = internalCapabilities.find(item => item.id === editInternalId);
                if (!capability) return null;
                if (isAutoOnlyInternalCapability(capability.id)) {
                    return (
                        <ContentDialog
                            title={capability.name}
                            confirmLabel="Jadi begitu"
                            cancelLabel=""
                            onConfirm={() => setEditInternalId(null)}
                            onCancel={() => setEditInternalId(null)}
                        >
                            <p className="menu-desc text-left leading-relaxed">{getAutoOnlyCapabilityDetail(capability.id)}</p>
                        </ContentDialog>
                    );
                }
                return (
                    <ContentDialog title={capability.name} confirmLabel="Menyelesaikan" onConfirm={() => setEditInternalId(null)} onCancel={() => setEditInternalId(null)}>
                        <div className="flex flex-col gap-3">
                            <span className="menu-desc">{capability.description}</span>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Mode Eksekusi</label>
                                <Select
                                    value={capability.mode}
                                    onChange={e => updateInternalCapability(capability.id, { mode: e.target.value as InternalCapabilityConfig["mode"], enabled: e.target.value !== "off" })}
                                >
                                    <option value="off">penutup</option>
                                    <option value="confirm">Konfirmasi sebelum eksekusi</option>
                                    <option value="auto">Eksekusi otomatis</option>
                                </Select>
                            </div>
                            <div className="ui-group-card">
                                <span className="menu-label">Saran</span>
                                <span className="menu-desc !mt-0">
                                    {capability.id === NOTE_WALL_CAPABILITY_ID || capability.id === MUSIC_CONTROL_CAPABILITY_ID
                                        ? "Ini adalah alat berbasis layanan. Setelah diaktifkan, hanya entri layanan yang akan muncul di prompt harian, dan alat spesifik akan dikembalikan setelah karakter diperoleh."
                                        : "Secara default menggunakan \"Konfirmasi sebelum eksekusi\". Dengan cara ini karakter dapat meminta alat, tetapi Anda tetap memutuskan sebelum benar-benar dijalankan."}
                                </span>
                            </div>
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* Toolbox import/export dialogs */}
            {showExportDialog && (
                <ContentDialog title="Ekspor alat" confirmLabel="Ekspor" onConfirm={handleExportSelected} onCancel={() => setShowExportDialog(false)}>
                    <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className="menu-desc !mt-0">Pilih konfigurasi alat yang akan diekspor.</span>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    className="ui-link-btn"
                                    onClick={() => setExportSelection(exportEntries.map(entry => entry.key))}
                                >
                                    Pilih semua
                                </button>
                                <button
                                    type="button"
                                    className="ui-link-btn"
                                    data-variant="muted"
                                    onClick={() => setExportSelection([])}
                                >
                                    Jernih
                                </button>
                            </div>
                        </div>
                        {exportEntries.length === 0 ? (
                            <div className="ui-empty-compact">
                                <span className="menu-desc">Tidak ada alat yang dapat diekspor.</span>
                            </div>
                        ) : (
                            <div className="flex max-h-[46vh] flex-col gap-2 overflow-auto pr-1">
                                {exportEntries.map(entry => (
                                    <label key={entry.key} className="ui-group-card !flex-row !items-center gap-3 py-2">
                                        <input
                                            type="checkbox"
                                            checked={exportSelection.includes(entry.key)}
                                            onChange={e => setExportSelection(prev => (
                                                e.target.checked
                                                    ? Array.from(new Set([...prev, entry.key]))
                                                    : prev.filter(key => key !== entry.key)
                                            ))}
                                        />
                                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <span className="menu-label truncate min-w-0">{entry.label}</span>
                                                <span className="ui-badge shrink-0">{entry.kind}</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{entry.description}</span>
                                        </div>
                                    </label>
                                ))}
                            </div>
                        )}
                        <span className="menu-desc !mt-0">Ekspor suite akan secara otomatis menyertakan sub-alatnya; alat gabungan juga akan membawa alat yang direferensikan langsung melalui ID.</span>
                    </div>
                </ContentDialog>
            )}

            {toolboxImportMessage && (
                <ConfirmDialog
                    title="Impor alat selesai"
                    message={toolboxImportMessage}
                    icon={Upload}
                    variant="action"
                    confirmLabel="Jadi begitu"
                    cancelLabel=""
                    onConfirm={() => setToolboxImportMessage(null)}
                    onCancel={() => setToolboxImportMessage(null)}
                />
            )}

            {toolboxImportError && (
                <ConfirmDialog
                    title="Gagal mengimpor/mengekspor alat"
                    message={toolboxImportError}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="Jadi begitu"
                    cancelLabel=""
                    onConfirm={() => setToolboxImportError(null)}
                    onCancel={() => setToolboxImportError(null)}
                />
            )}

            {mcpNotice && (
                <ConfirmDialog
                    title={mcpNotice.title}
                    message={mcpNotice.message}
                    icon={mcpNotice.error ? AlertCircle : Wrench}
                    variant={mcpNotice.error ? "danger" : "action"}
                    confirmLabel="Jadi begitu"
                    cancelLabel=""
                    onConfirm={() => setMcpNotice(null)}
                    onCancel={() => setMcpNotice(null)}
                />
            )}

            {/* Delete confirm */}
            {confirmDeleteId && (
                <ConfirmDialog title="Konfirmasi Hapus?" message="Tidak dapat dipulihkan setelah dihapus. Lanjutkan?" icon={AlertCircle}
                    variant="danger" confirmLabel="Konfirmasikan penghapusan" onConfirm={handleConfirmDelete} onCancel={() => setConfirmDeleteId(null)} />
            )}
        </div>
    );
}

function CompositeStepsEditor({
    steps,
    onChange,
}: {
    steps: CompositeToolStep[];
    onChange: (steps: CompositeToolStep[]) => void;
}) {
    function update(index: number, updates: Partial<CompositeToolStep>) {
        onChange(steps.map((step, i) => i === index ? { ...step, ...updates } : step));
    }
    function remove(index: number) {
        onChange(steps.filter((_, i) => i !== index));
    }
    function add() {
        onChange([
            ...steps,
            {
                id: `step_${Date.now()}`,
                toolType: "auto",
                toolName: "",
                argsTemplate: "{}",
                script: "",
                saveAs: `step${steps.length + 1}`,
            },
        ]);
    }

    return (
        <div className="flex flex-col gap-2">
            {steps.map((step, index) => (
                <div key={step.id || index} className="ui-group-card gap-2">
                    <div className="flex items-center justify-between gap-2">
                        <span className="menu-label">Langkah {index + 1}</span>
                        <button onClick={() => remove(index)} className="ui-link-btn" data-variant="muted"><Trash2 size={13} /></button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">Kategori</label>
                            <Select value={step.toolType || "auto"} onChange={e => update(index, { toolType: e.target.value as CompositeToolStep["toolType"] })}>
                                <option value="auto">otomatis</option>
                                <option value="rest">REST</option>
                                <option value="internal">Kemampuan bawaan</option>
                                <option value="mcp">MCP</option>
                                <option value="composite">Alat Kombinasi</option>
                                <option value="script">Skrip</option>
                            </Select>
                        </div>
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">Simpan sebagai</label>
                            <Input value={step.saveAs || ""} placeholder="search" onChange={e => update(index, { saveAs: e.target.value })} />
                        </div>
                    </div>
                    {step.toolType !== "script" && (
                        <>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Nama tindakan</label>
                                <Input value={step.toolName || ""} placeholder="Contoh: Cari / Baca file data" onChange={e => update(index, { toolName: e.target.value })} />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">ID Alat (Opsional)</label>
                                    <Input value={step.toolId || ""} placeholder="Isi jika nama sama" onChange={e => update(index, { toolId: e.target.value || undefined })} />
                                </div>
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">ID Server MCP (Opsional)</label>
                                    <Input value={step.serverId || ""} placeholder="Isi jika nama MCP sama" onChange={e => update(index, { serverId: e.target.value || undefined })} />
                                </div>
                            </div>
                        </>
                    )}
                    {step.toolType === "script" && (
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">Skrip (mendukung await / return)</label>
                            <Textarea
                                className="font-mono ts-11"
                                rows={6}
                                value={step.script || ""}
                                placeholder={`const contacts = JSON.parse(steps.contacts.data);\nreturn contacts.map(item => item.value);`}
                                onChange={e => update(index, { script: e.target.value })}
                            />
                            <span className="menu-desc ml-1">Dapat menggunakan input, steps, last, args, context, serta mengakses window, localStorage, fetch, document.</span>
                        </div>
                    )}
                    <div className="flex flex-col gap-1">
                        <label className="menu-desc ml-1">Templat Parameter (JSON)</label>
                        <Textarea
                            className="font-mono ts-11"
                            rows={3}
                            value={step.argsTemplate || "{}"}
                            placeholder={`{\n  "query": "{{input.query}}"\n}`}
                            onChange={e => update(index, { argsTemplate: e.target.value })}
                        />
                    </div>
                </div>
            ))}
            <button onClick={add} className="ui-link-btn self-start flex items-center gap-1">
                <Plus size={14} /> Tambah langkah
            </button>
        </div>
    );
}

// ── Key-value editor ──
function FixedParamsEditor({
    params, onChange, keyPlaceholder = "Nama parameter", valuePlaceholder = "Nilai parameter"
}: {
    params: Record<string, string>;
    onChange: (params: Record<string, string>) => void;
    keyPlaceholder?: string;
    valuePlaceholder?: string;
}) {
    const entries = Object.entries(params);
    function update(oldKey: string, newKey: string, value: string) {
        const next = { ...params }; if (oldKey !== newKey) delete next[oldKey]; next[newKey] = value; onChange(next);
    }
    function remove(key: string) { const next = { ...params }; delete next[key]; onChange(next); }

    return (
        <div className="flex flex-col gap-2">
            {entries.map(([key, value], i) => (
                <div key={i} className="flex gap-2 items-center">
                    {/* min-w-0：input 固有最小宽度 ~170px，不放开的话两个输入框会把窄弹窗撑出横向滚动 */}
                    <Input className="flex-1 min-w-0" value={key} placeholder={keyPlaceholder} onChange={e => update(key, e.target.value, value)} />
                    <Input className="flex-[2] min-w-0" value={value} placeholder={valuePlaceholder}
                        type={key.toLowerCase().includes("key") || key.toLowerCase().includes("token") || key.toLowerCase().includes("secret") ? "password" : "text"}
                        onChange={e => update(key, key, e.target.value)} />
                    <button onClick={() => remove(key)} className="ui-link-btn" data-variant="muted"><Trash2 size={13} /></button>
                </div>
            ))}
            <button onClick={() => onChange({ ...params, [""]: "" })} className="ui-link-btn self-start flex items-center gap-1">
                <Plus size={14} /> Tambahkan ke
            </button>
        </div>
    );
}
