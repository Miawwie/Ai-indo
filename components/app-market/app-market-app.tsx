"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  HardDrive,
  ImageIcon,
  Info,
  Layers,
  Pencil,
  PackageCheck,
  RefreshCw,
  Search,
  LoaderCircle,
  Sparkles,
  Store,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { customAppGlyphPath } from "@/components/icon-glyph";

import { CUSTOM_APP_CREATOR_GUIDE_MD } from "@/lib/custom-app-creator-guide";
import { permissionLabelWithContext } from "@/lib/custom-app-permission-labels";
import { submitContentReport } from "@/lib/moderation-client";
import {
  fetchCustomAppMarketItems,
  fetchMyCustomAppMarketItems,
  deleteCustomAppMarketItem,
  publishCustomAppMarketItem,
  recordCustomAppInstall,
  updateCustomAppMarketItem,
  uploadCustomAppPackageAsset,
  validateCustomAppMarketItem,
} from "@/lib/custom-app-market-client";
import type { CustomAppMarketItem } from "@/lib/custom-app-market-types";
import { buildMarketItemByAppId, classifyInstalledApp, linkedOwnMarketItem } from "@/lib/custom-app-ownership";
import {
  applyCustomAppRegistrationsAsync,
  formatCustomAppRegistrationRemovalSummary,
  formatCustomAppRegistrationSummary,
  removeCustomAppRegistrationsAsync,
} from "@/lib/custom-app-registration";
import {
  CUSTOM_APPS_UPDATED_EVENT,
  installCustomAppAsync,
  loadCustomAppPackage,
  loadInstalledCustomApps,
  loadSingleHtmlCustomApp,
  normalizeCustomAppManifestId,
  saveInstalledCustomApps,
  uninstallCustomAppAsync,
  getCustomAppIconStyle,
  setCustomAppIconStyle,
  type CustomAppIconStyle,
} from "@/lib/custom-app-storage";
import type { CustomAppManifest, CustomAppPermission, CustomAppResourceDeclarations, InstalledCustomApp } from "@/lib/custom-app-types";
import { createCustomAppPackageFile } from "@/lib/custom-app-package";
import { downloadFile } from "@/lib/download-utils";
import {
  loadCustomAppMarketPackageApp,
  newestCustomAppMarketItem,
  updateInstalledCustomAppFromMarket as updateInstalledCustomAppFromMarketPackage,
} from "@/lib/custom-app-market-update";

type AppMarketAppProps = {
  onClose: () => void;
  onOpenCustomApp: (appId: string) => void;
  onInstallToDesktop: (app: InstalledCustomApp) => void;
  onNotice?: (message: string) => void;
  launchContext?: Record<string, unknown> | null;
};

type AppMarketTab = "discover" | "installed" | "create";

type ManualUploadFiles = {
  manifest: File | null;
  entry: File | null;
  icon: File | null;
  presets: File | null;
  regex: File | null;
  worldBooks: File | null;
  bindings: File | null;
  assets: File[];
};

const EMPTY_MANUAL_FILES: ManualUploadFiles = {
  manifest: null,
  entry: null,
  icon: null,
  presets: null,
  regex: null,
  worldBooks: null,
  bindings: null,
  assets: [],
};

const DECLARATION_FILES = [
  { file: "presets.json", label: "Preset", icon: Layers },
  { file: "regex.json", label: "biasa", icon: Sparkles },
  { file: "worldbooks.json", label: "Lorebook", icon: FileJson },
  { file: "bindings.json", label: "Pengikatan bawaan", icon: CheckCircle2 },
] as const;

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function formatPackageSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "ukuran yang tidak diketahui";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function normalizePackagePath(value: string, fallback: string): string {
  const text = (value || fallback).replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "").trim();
  return text || fallback;
}

function resourceKeyForPath(path: string): keyof CustomAppResourceDeclarations | null {
  const file = path.split("/").pop()?.toLowerCase() ?? "";
  if (file === "presets.json") return "presets";
  if (file === "regex.json" || file === "regexes.json") return "regexes";
  if (file === "worldbook.json" || file === "worldbooks.json") return "worldBooks";
  if (file === "bindings.json") return "bindings";
  if (file === "tools.json") return "tools";
  if (file === "voices.json") return "voices";
  return null;
}

function appendResourcePath(resources: CustomAppResourceDeclarations, key: keyof CustomAppResourceDeclarations, path: string): void {
  const current = resources[key] ?? [];
  if (!current.includes(path)) resources[key] = [...current, path];
}

function replaceResourcePath(resources: CustomAppResourceDeclarations, key: keyof CustomAppResourceDeclarations, path: string): void {
  resources[key] = path ? [path] : [];
}

function normalizeManualResources(value: unknown): CustomAppResourceDeclarations {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value as CustomAppResourceDeclarations : {};
  return {
    presets: [...(record.presets ?? [])],
    regexes: [...(record.regexes ?? [])],
    worldBooks: [...(record.worldBooks ?? [])],
    bindings: [...(record.bindings ?? [])],
    tools: [...(record.tools ?? [])],
    voices: [...(record.voices ?? [])],
    assets: [...(record.assets ?? [])],
  };
}

function appWithVersion(app: InstalledCustomApp, versionInput: string): InstalledCustomApp {
  const version = versionInput.trim() || app.version || "1.0.0";
  return {
    ...app,
    version,
    manifest: {
      ...app.manifest,
      version,
      permissions: app.permissions,
    },
  };
}

function bytesFromDataUrl(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return new Uint8Array();
  const meta = dataUrl.slice(0, comma).toLowerCase();
  const payload = dataUrl.slice(comma + 1);
  if (meta.includes(";base64")) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  return new TextEncoder().encode(decodeURIComponent(payload));
}

function resourcePathsForKey(resources: CustomAppResourceDeclarations, key: keyof CustomAppResourceDeclarations): string[] {
  return (resources[key] ?? []).map(path => normalizePackagePath(path, path)).filter(Boolean);
}

function findAssetPath(app: InstalledCustomApp | null, filename: string): string {
  if (!app) return "";
  const lower = filename.toLowerCase();
  return Object.values(app.assets).find(asset => asset.path.toLowerCase() === lower)?.path ?? "";
}

function existingDeclarationPath(
  app: InstalledCustomApp | null,
  manifest: CustomAppManifest | undefined,
  key: keyof CustomAppResourceDeclarations,
  fallback: string,
): string {
  const fromManifest = manifest ? resourcePathsForKey(normalizeManualResources(manifest.resources), key)[0] : "";
  return fromManifest || findAssetPath(app, fallback);
}

function existingOtherAssetPaths(app: InstalledCustomApp | null, manifest: CustomAppManifest | undefined): string[] {
  const resources = normalizeManualResources(manifest?.resources);
  const reserved = new Set([
    "manifest.json",
    normalizePackagePath(manifest?.entry || "index.html", "index.html"),
    normalizePackagePath(manifest?.icon || "icon.png", "icon.png"),
    "presets.json",
    "regex.json",
    "worldbooks.json",
    "bindings.json",
    ...resourcePathsForKey(resources, "presets"),
    ...resourcePathsForKey(resources, "regexes"),
    ...resourcePathsForKey(resources, "worldBooks"),
    ...resourcePathsForKey(resources, "bindings"),
  ].map(path => path.toLowerCase()));
  const paths = new Set<string>();
  for (const path of resourcePathsForKey(resources, "assets")) {
    const normalized = normalizePackagePath(path, path);
    if (normalized && !reserved.has(normalized.toLowerCase())) paths.add(normalized);
  }
  if (app) {
    for (const asset of Object.values(app.assets)) {
      const normalized = normalizePackagePath(asset.path, asset.path);
      if (normalized && !reserved.has(normalized.toLowerCase())) paths.add(normalized);
    }
  }
  return Array.from(paths);
}

function fileSlotLabel(selected: File | null, existingPath: string, fallback: string, loading = false): string {
  if (selected) return selected.name;
  if (existingPath) return `saat ini: ${existingPath}`;
  if (loading) return "Membaca file daring...";
  return fallback;
}

function assetSlotLabel(selected: File[], existingPaths: string[], fallback: string, loading = false): string {
  if (selected.length > 0) return `${selected.length} file`;
  if (existingPaths.length > 0) {
    const preview = existingPaths.slice(0, 2).join("、");
    return existingPaths.length > 2 ? `saat ini: ${existingPaths.length} sumber daya · ${preview}…` : `saat ini: ${preview}`;
  }
  if (loading) return "Membaca file daring...";
  return fallback;
}

function appNameFromEntryPath(path: string): string {
  const filename = path.split("/").pop() || "custom-app";
  return filename.replace(/\.[^.]+$/, "").trim() || "custom-app";
}

async function createPackageFileFromApp(app: InstalledCustomApp): Promise<File> {
  return createCustomAppPackageFile(app);
}

function statusLabel(status: CustomAppMarketItem["reviewStatus"]): string {
  if (status === "approved") return "Sudah ada di rak";
  if (status === "rejected") return "gagal";
  return "Untuk diletakkan di rak";
}

function hasDeclaration(app: InstalledCustomApp | null, filename: string): boolean {
  if (!app) return false;
  return Object.values(app.assets).some(asset => asset.path.toLowerCase() === filename.toLowerCase());
}

function declarationCount(app: InstalledCustomApp | null): number {
  return DECLARATION_FILES.filter(item => hasDeclaration(app, item.file)).length;
}

// 没传图标的 APP:按名字哈希稳定地选一个 mdi 字形——和桌面图标同一套形状体系,
// 同一个 APP 在市场/桌面/已安装各处字形一致;颜色沿用市场页原来的统一蓝,不花哨。
function AppIcon({ iconDataUrl, seed = "", className = "" }: {
  iconDataUrl?: string;
  seed?: string;
  className?: string;
}) {
  if (iconDataUrl) {
    return (
      <span className={`app-market-app-icon ${className}`}>
        <img src={iconDataUrl} alt="" />
      </span>
    );
  }
  return (
    <span className={`app-market-app-icon ${className}`}>
      <svg viewBox="0 0 24 24" style={{ width: "58%", height: "58%" }} aria-hidden>
        <path d={customAppGlyphPath(seed)} fill="currentColor" />
      </svg>
    </span>
  );
}

export function AppMarketApp({ onClose, onOpenCustomApp, onInstallToDesktop, onNotice, launchContext }: AppMarketAppProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const repackInputRef = useRef<HTMLInputElement | null>(null);
  const manualLoadSeqRef = useRef(0);
  const consumedLaunchTargetRef = useRef("");
  const [tab, setTab] = useState<AppMarketTab>("discover");
  const [apps, setApps] = useState<InstalledCustomApp[]>(() => loadInstalledCustomApps());
  const [marketApps, setMarketApps] = useState<CustomAppMarketItem[]>([]);
  const [myMarketApps, setMyMarketApps] = useState<CustomAppMarketItem[]>([]);
  // 市场数据是否至少完成过一轮拉取:没完成前不能做"本地测试"归类——老版安装
  // (无 marketItemId 标记)要靠市场数据排除,数据没到就归类会把别人发布的 APP
  // 漏进本地测试,给非创作者暴露换包/编辑入口
  const [marketReady, setMarketReady] = useState(false);
  const [pendingApp, setPendingApp] = useState<InstalledCustomApp | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [selectedMarketApp, setSelectedMarketApp] = useState<CustomAppMarketItem | null>(null);
  const [selectedInstalledApp, setSelectedInstalledApp] = useState<InstalledCustomApp | null>(null);
  const [marketEditTarget, setMarketEditTarget] = useState<CustomAppMarketItem | null>(null);
  // 本地测试 APP 的"编辑"目标：保存时按它的运行时 id 原地替换（数据保留，仅本地）
  const [localEditTarget, setLocalEditTarget] = useState<InstalledCustomApp | null>(null);
  // 本地测试「换包」目标：点按钮直接弹系统文件选择器（与已发布换包一致），选完即原地替换（仅本地，不影响市场版）
  const [repackTarget, setRepackTarget] = useState<InstalledCustomApp | null>(null);
  // 本地测试「发布」来源：置位时检查弹窗只有 取消+发布/提交更新 两键（内容已在本机，无需再选本机测试）
  const [localPublishSource, setLocalPublishSource] = useState<InstalledCustomApp | null>(null);
  const [confirmMarketDelete, setConfirmMarketDelete] = useState<CustomAppMarketItem | null>(null);
  const [publishVersion, setPublishVersion] = useState("");
  const [publishChangelog, setPublishChangelog] = useState("");
  const [manualFiles, setManualFiles] = useState<ManualUploadFiles>(EMPTY_MANUAL_FILES);
  const [manualFileInputKey, setManualFileInputKey] = useState(0);
  const [manualExistingApp, setManualExistingApp] = useState<InstalledCustomApp | null>(null);
  const [manualExistingLoading, setManualExistingLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [marketBusy, setMarketBusy] = useState(false);
  const [reportTarget, setReportTarget] = useState<CustomAppMarketItem | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportedMarketAppIds, setReportedMarketAppIds] = useState<Record<string, boolean>>({});
  const [marketRefreshing, setMarketRefreshing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [updatingInstalledId, setUpdatingInstalledId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [errorDialog, setErrorDialog] = useState<{ title: string; message: string } | null>(null);
  const [marketError, setMarketError] = useState("");
  const [installedActionError, setInstalledActionError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<InstalledCustomApp | null>(null);
  const [creatorGuideOpen, setCreatorGuideOpen] = useState(false);
  const [manualBuilderOpen, setManualBuilderOpen] = useState(false);
  const marketRefreshCountRef = useRef(0);

  const installedById = useMemo(() => new Map(apps.map(app => [app.id, app])), [apps]);
  const marketItemByAppId = useMemo(
    () => buildMarketItemByAppId(marketApps, myMarketApps),
    [marketApps, myMarketApps],
  );
  // 归类与"自己条目"匹配逻辑统一收拢在 lib/custom-app-ownership（小坊版权护栏共用同一实现）
  function linkedMarketItemFor(app: InstalledCustomApp): CustomAppMarketItem | null {
    return linkedOwnMarketItem(app, myMarketApps);
  }

  // "本地测试"= 创作者的工作副本：纯本地导入的 APP（未上架），加上和自己市场发布关联的副本（已上架，
  // 含从市场安装回来的自己的 APP）。别人发布、从市场安装的绝不进来——不能对他人内容提供编辑/换包/发布。
  const localTestEntries = useMemo(() => {
    // 市场数据没到位前不归类:此时无法排除老版安装的别人 APP,宁可先空着
    if (!marketReady) return [];
    const entries: Array<{ app: InstalledCustomApp; linkedItem: CustomAppMarketItem | null }> = [];
    for (const app of apps) {
      // others（别人发布、从市场安装的副本）绝不进本地测试——不能对他人内容提供编辑/换包/发布
      if (classifyInstalledApp(app, { myItems: myMarketApps, itemByAppId: marketItemByAppId }) === "others") continue;
      entries.push({ app, linkedItem: linkedMarketItemFor(app) });
    }
    return entries;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apps, myMarketApps, marketItemByAppId, marketReady]);

  // 老版安装的市场 APP 没有 marketItemId 标记,每次进场都得等市场数据才能归类。
  // 首轮市场数据到位后把能对上号的安装记录回填标记,一次持久化,之后进场瞬间
  // 就能本地判定(也顺带让老安装吃到市场更新检查)。
  useEffect(() => {
    if (!marketReady || marketItemByAppId.size === 0) return;
    const current = loadInstalledCustomApps();
    let changed = false;
    const next = current.map(app => {
      if (app.marketItemId) return app;
      const item = marketItemByAppId.get(app.id);
      if (!item) return app;
      changed = true;
      return { ...app, marketItemId: item.id };
    });
    if (changed) {
      saveInstalledCustomApps(next);
      refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketReady, marketItemByAppId]);
  const filteredMarketApps = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return marketApps;
    return marketApps.filter(item => [
      item.name,
      item.authorName,
      item.description ?? "",
      item.appId,
    ].some(value => value.toLowerCase().includes(keyword)));
  }, [marketApps, query]);

  const refresh = () => setApps(loadInstalledCustomApps());

  function showErrorDialog(message: unknown, title = "Operasi gagal") {
    const text = message instanceof Error ? message.message : String(message || "Silakan coba lagi nanti.");
    setErrorDialog({ title, message: text });
  }

  function refreshCurrentView() {
    refresh();
    void refreshMarket();
  }

  async function refreshMarket() {
    marketRefreshCountRef.current += 1;
    setMarketRefreshing(true);
    setMarketBusy(true);
    setMarketError("");
    try {
      const [publicApps, ownApps] = await Promise.all([
        fetchCustomAppMarketItems(),
        fetchMyCustomAppMarketItems(),
      ]);
      setMarketApps(publicApps);
      setMyMarketApps(ownApps);
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : String(err));
    } finally {
      setMarketBusy(false);
      marketRefreshCountRef.current = Math.max(0, marketRefreshCountRef.current - 1);
      if (marketRefreshCountRef.current === 0) setMarketRefreshing(false);
      // 失败也放行(回到旧行为),否则离线时创作者的本地测试区会被永远锁空
      setMarketReady(true);
    }
  }

  useEffect(() => {
    const handler = () => refresh();
    window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
  }, []);

  useEffect(() => {
    void refreshMarket();
  }, []);

  // 云端市场同步失败改为一次性弹窗（同一条错误本次只弹一次），不再常驻横幅——自部署无云端时界面保持干净
  const dismissedMarketErrorRef = useRef("");
  useEffect(() => {
    if (marketError && dismissedMarketErrorRef.current !== marketError) {
      dismissedMarketErrorRef.current = marketError;
      setErrorDialog({ title: "Sinkronisasi pasar cloud gagal", message: marketError });
    }
  }, [marketError]);

  useEffect(() => {
    setInstalledActionError("");
  }, [selectedInstalledApp?.id]);

  // 桌面图标样式编辑（详情弹窗图标下方入口）
  const [iconStyleEditorOpen, setIconStyleEditorOpen] = useState(false);
  const [selectedIconStyle, setSelectedIconStyle] = useState<CustomAppIconStyle>("cover");
  useEffect(() => {
    setIconStyleEditorOpen(false);
    if (selectedInstalledApp) setSelectedIconStyle(getCustomAppIconStyle(selectedInstalledApp.id));
  }, [selectedInstalledApp?.id]);

  function chooseIconStyle(style: CustomAppIconStyle) {
    if (!selectedInstalledApp) return;
    setCustomAppIconStyle(selectedInstalledApp.id, style);
    setSelectedIconStyle(style);
    setIconStyleEditorOpen(false);
    onNotice?.(style === "global" ? "Ikon desktop telah diubah untuk mengikuti gaya global" : "Ikon desktop telah dikembalikan ke ikon unggah");
  }

  useEffect(() => {
    const targetId = typeof launchContext?.selectedInstalledAppId === "string"
      ? launchContext.selectedInstalledAppId.trim()
      : "";
    if (!targetId) {
      consumedLaunchTargetRef.current = "";
      return;
    }
    if (consumedLaunchTargetRef.current === targetId) return;
    const installed = apps.find(app => app.id === targetId);
    if (!installed) return;
    consumedLaunchTargetRef.current = targetId;
    setTab("installed");
    setSelectedInstalledApp(installed);
  }, [apps, launchContext?.selectedInstalledAppId]);

  function openImporter() {
    setMarketEditTarget(null);
    setLocalEditTarget(null);
    setTab("create");
    fileRef.current?.click();
  }

  async function copyCreatorGuide() {
    try {
      await navigator.clipboard.writeText(CUSTOM_APP_CREATOR_GUIDE_MD);
      onNotice?.("Instruksi produksi disalin");
    } catch {
      onNotice?.("Penyalinan gagal, pilih teks yang akan disalin secara manual");
    }
  }

  function updateManualFile(field: keyof ManualUploadFiles, files: FileList | null) {
    if (field === "assets") {
      setManualFiles(current => ({ ...current, assets: files ? Array.from(files) : [] }));
      return;
    }
    setManualFiles(current => ({ ...current, [field]: files?.[0] ?? null }));
  }

  function resetManualFiles() {
    setManualFiles(EMPTY_MANUAL_FILES);
    setManualFileInputKey(current => current + 1);
  }

  function closeManualBuilder() {
    if (busy) return;
    manualLoadSeqRef.current += 1;
    setManualBuilderOpen(false);
    setManualExistingApp(null);
    setManualExistingLoading(false);
  }

  // 导出本地 APP 为市场同款 zip 包（blob 下载，不触发页面刷新），可发给别人从市场「上传导入」
  async function exportLocalApp(app: InstalledCustomApp) {
    try {
      const file = await createCustomAppPackageFile(app);
      await downloadFile(file, file.name);
      onNotice?.(`Diekspor " ${app.name} "Paket instalasi`);
    } catch (err) {
      showErrorDialog(err, "Ekspor gagal");
    }
  }

  // 已发布 APP 直接导出安装包：拉线上包还原后打包下载，不经过编辑器
  async function exportMarketApp(item: CustomAppMarketItem) {
    setBusy(true);
    try {
      const app = await loadCustomAppMarketPackageApp(item);
      const file = await createCustomAppPackageFile(app);
      await downloadFile(file, file.name);
      onNotice?.(`Diekspor " ${item.name} "Paket instalasi`);
    } catch (err) {
      showErrorDialog(err, "Ekspor gagal");
    } finally {
      setBusy(false);
    }
  }

  // 编辑本地测试 APP：直接以本机安装的包为底稿打开单文件编辑器，不用下载线上包
  function openLocalManualBuilder(app: InstalledCustomApp) {
    manualLoadSeqRef.current += 1;
    setLocalEditTarget(app);
    setMarketEditTarget(null);
    setPendingApp(null);
    setSourceFile(null);
    setManualFiles(EMPTY_MANUAL_FILES);
    setManualExistingApp(app);
    setManualExistingLoading(false);
    setPublishVersion(app.version);
    setPublishChangelog("");
    setManualBuilderOpen(true);
    setManualFileInputKey(current => current + 1);
  }

  function openManualBuilder(item?: CustomAppMarketItem) {
    const loadSeq = manualLoadSeqRef.current + 1;
    manualLoadSeqRef.current = loadSeq;
    setMarketEditTarget(item ?? null);
    setLocalEditTarget(null);
    setPendingApp(null);
    setSourceFile(null);
    setManualFiles(EMPTY_MANUAL_FILES);
    setManualExistingApp(null);
    setManualExistingLoading(Boolean(item));
    setPublishVersion(item?.version ?? "");
    setPublishChangelog(item?.changelog ?? "");
    setManualBuilderOpen(true);
    setManualFileInputKey(current => current + 1);
    if (item) {
      void loadCustomAppMarketPackageApp(item)
        .then(app => {
          if (manualLoadSeqRef.current !== loadSeq) return;
          setManualExistingApp(app);
        })
        .catch(err => {
          if (manualLoadSeqRef.current !== loadSeq) return;
          showErrorDialog(err instanceof Error ? `Gagal membaca paket online: ${err.message}` : `Gagal membaca paket online: ${String(err)}`);
        })
        .finally(() => {
          if (manualLoadSeqRef.current === loadSeq) setManualExistingLoading(false);
        });
    }
  }

  function startMarketPackageUpdate(item: CustomAppMarketItem) {
    setMarketEditTarget(item);
    setLocalEditTarget(null);
    setPendingApp(null);
    setSourceFile(null);
    setPublishVersion(item.version);
    setPublishChangelog("");
    setManualFiles(EMPTY_MANUAL_FILES);
    setTab("create");
    fileRef.current?.click();
  }

  function cancelMarketUpdate() {
    setMarketEditTarget(null);
    setLocalPublishSource(null);
    setPendingApp(null);
    setSourceFile(null);
    setPublishVersion("");
    setPublishChangelog("");
  }

  function suggestNextVersion(version: string): string {
    const match = version.trim().match(/^(.*?)(\d+)$/);
    if (!match) return version;
    return `${match[1]}${Number(match[2]) + 1}`;
  }

  // 本地测试「发布」：无关联市场版 → 首次发布；有关联 → 提交更新（版本号自动 +1，可改）。
  // 两种情况共用同一个检查弹窗，内容直接取本机副本，不用重新上传包。
  function startLocalPublish(app: InstalledCustomApp, linkedItem: CustomAppMarketItem | null) {
    setMarketEditTarget(linkedItem);
    setLocalEditTarget(null);
    setSourceFile(null);
    setManualFiles(EMPTY_MANUAL_FILES);
    setPublishChangelog("");
    setPublishVersion(linkedItem ? suggestNextVersion(linkedItem.version) : app.version);
    setLocalPublishSource(app);
    setPendingApp(app);
  }

  // 本地测试「换包」：与已发布换包一致，点按钮直接弹系统文件选择器，选完即按原
  // 运行时 id 原地替换（数据、桌面图标都在，仅本地）——不走"新安装"那套 id 逻辑，
  // 避免误替换别的同名 APP。
  function startRepack(app: InstalledCustomApp) {
    setRepackTarget(app);
    repackInputRef.current?.click();
  }

  async function confirmRepack(target: InstalledCustomApp, file: File) {
    setBusy(true);
    try {
      const lower = file.name.toLowerCase();
      const loaded = lower.endsWith(".html") || lower.endsWith(".htm")
        ? await loadSingleHtmlCustomApp(file)
        : await loadCustomAppPackage(file);
      const linked = linkedMarketItemFor(target);
      const replaced: InstalledCustomApp = {
        ...loaded,
        id: target.id,
        installedAt: target.installedAt,
        marketItemId: linked?.id ?? target.marketItemId,
        hasUnpublishedChanges: linked ? true : undefined,
      };
      const installed = await installApp(replaced);
      if (installed) {
        setSelectedInstalledApp(current => (current && current.id === installed.id ? installed : current));
      }
    } catch (err) {
      showErrorDialog(err, "Penggantian paket gagal");
    } finally {
      setRepackTarget(null);
      setBusy(false);
    }
  }

  async function buildManualPackage() {
    setBusy(true);
    try {
      const baseApp = manualExistingApp ?? (marketEditTarget ? await loadCustomAppMarketPackageApp(marketEditTarget) : null);
      if (!manualFiles.entry && !baseApp) throw new Error("Silakan pilih file HTML entri.");
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      let manifestRecord: Record<string, unknown> = baseApp ? { ...baseApp.manifest } : {};
      if (manualFiles.manifest) {
        const parsed = JSON.parse(await manualFiles.manifest.text()) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("manifest.json harus berupa objek JSON.");
        manifestRecord = { ...manifestRecord, ...parsed as Record<string, unknown> };
      }
      const fallbackEntryPath = normalizePackagePath(baseApp?.manifest.entry || "index.html", "index.html");
      const entryPath = normalizePackagePath(
        manualFiles.entry?.name || String(manifestRecord.entry ?? fallbackEntryPath),
        fallbackEntryPath,
      );
      zip.file(entryPath, manualFiles.entry ? await manualFiles.entry.arrayBuffer() : baseApp?.entryHtml ?? "");

      let iconPath = typeof manifestRecord.icon === "string" ? normalizePackagePath(manifestRecord.icon, "icon.png") : "";
      const declarationSlots = [
        { file: manualFiles.presets, path: "presets.json", key: "presets" as const },
        { file: manualFiles.regex, path: "regex.json", key: "regexes" as const },
        { file: manualFiles.worldBooks, path: "worldbooks.json", key: "worldBooks" as const },
        { file: manualFiles.bindings, path: "bindings.json", key: "bindings" as const },
      ];
      const selectedAssetPaths = manualFiles.assets.map(file => normalizePackagePath(file.name, file.name));
      const resources = normalizeManualResources(manifestRecord.resources);
      const replacedPaths = new Set([
        "manifest.json",
        entryPath,
        ...selectedAssetPaths,
        ...declarationSlots.filter(slot => slot.file).map(slot => slot.path),
        ...declarationSlots.flatMap(slot => slot.file ? resourcePathsForKey(resources, slot.key) : []),
      ].filter(Boolean));
      if (manualFiles.icon) {
        iconPath = normalizePackagePath(manualFiles.icon.name, "icon.png");
        zip.file(iconPath, await manualFiles.icon.arrayBuffer());
        replacedPaths.add(iconPath);
      }

      if (baseApp) {
        for (const asset of Object.values(baseApp.assets)) {
          const path = normalizePackagePath(asset.path, asset.path);
          if (!path || replacedPaths.has(path)) continue;
          zip.file(path, bytesFromDataUrl(asset.dataUrl));
        }
      }

      const usedPaths = new Set(["manifest.json", entryPath, iconPath].filter(Boolean));
      for (const slot of declarationSlots) {
        if (!slot.file) continue;
        usedPaths.add(slot.path);
        zip.file(slot.path, await slot.file.arrayBuffer());
        replaceResourcePath(resources, slot.key, slot.path);
      }
      for (const file of manualFiles.assets) {
        const path = normalizePackagePath(file.name, file.name);
        if (!path || usedPaths.has(path)) continue;
        usedPaths.add(path);
        zip.file(path, await file.arrayBuffer());
        const key = resourceKeyForPath(path);
        if (key) appendResourcePath(resources, key, path);
        appendResourcePath(resources, "assets", path);
      }

      const name = String(manifestRecord.name ?? baseApp?.name ?? "").trim() || appNameFromEntryPath(entryPath);
      if (!name) throw new Error("manifest.json memerlukan bidang nama.");
      const version = String(manifestRecord.version ?? baseApp?.version ?? "").trim() || "1.0.0";
      const permissions = Array.isArray(manifestRecord.permissions)
        ? manifestRecord.permissions as CustomAppPermission[]
        : baseApp?.permissions ?? [];
      const manifest: CustomAppManifest = {
        ...manifestRecord,
        id: normalizeCustomAppManifestId(manifestRecord.id, name),
        name,
        version,
        author: String(manifestRecord.author ?? baseApp?.author ?? "").trim() || undefined,
        description: String(manifestRecord.description ?? baseApp?.description ?? "").trim() || undefined,
        icon: iconPath || (typeof manifestRecord.icon === "string" ? manifestRecord.icon : undefined),
        entry: entryPath,
        permissions,
        resources,
      };
      zip.file("manifest.json", JSON.stringify(manifest, null, 2));
      const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip" });
      const packageFile = new File([blob], `${manifest.id}-${version}.zip`, { type: "application/zip" });
      if (localEditTarget) {
        // 本地测试编辑：保存即原地更新本机副本（沿用运行时 id，数据保留，仅本地不发市场）
        const loaded = await loadCustomAppPackage(packageFile);
        const linked = linkedMarketItemFor(localEditTarget);
        const replaced: InstalledCustomApp = {
          ...loaded,
          id: localEditTarget.id,
          installedAt: localEditTarget.installedAt,
          marketItemId: linked?.id ?? localEditTarget.marketItemId,
          hasUnpublishedChanges: linked ? true : undefined,
        };
        const installed = await installApp(replaced);
        if (installed) {
          setManualBuilderOpen(false);
          setLocalEditTarget(null);
          setManualExistingApp(null);
        }
        return;
      }
      setPublishVersion(version);
      const parsed = await handleFile(packageFile);
      if (parsed) setManualBuilderOpen(false);
    } catch (err) {
      showErrorDialog(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(file: File | null | undefined): Promise<boolean> {
    if (!file) return false;
    setBusy(true);
    setSourceFile(file);
    setTab("create");
    try {
      const lower = file.name.toLowerCase();
      const app = lower.endsWith(".html") || lower.endsWith(".htm")
        ? await loadSingleHtmlCustomApp(file)
        : await loadCustomAppPackage(file);
      setPendingApp(app);
      setPublishVersion(app.version);
      return true;
    } catch (err) {
      setSourceFile(null);
      showErrorDialog(err, "Impor gagal");
      return false;
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function installApp(app: InstalledCustomApp, options: { silent?: boolean } = {}) {
    try {
      const wasInstalled = loadInstalledCustomApps().some(item => item.id === app.id);
      const installed = await installCustomAppAsync(app);
      const registration = await applyCustomAppRegistrationsAsync(installed);
      const registrationText = formatCustomAppRegistrationSummary(registration);
      onInstallToDesktop(installed);
      refresh();
      if (!options.silent) {
        const head = wasInstalled ? `Diperbarui " ${installed.name} "(Penggantian paket berhasil, data asli dipertahankan)` : `Dipasang " ${installed.name}」`;
        onNotice?.(registrationText ? `${head}，${registrationText}` : head);
      }
      return installed;
    } catch (err) {
      showErrorDialog(err);
      return null;
    }
  }

  async function confirmInstall() {
    if (!pendingApp) return;
    setBusy(true);
    const base = appWithVersion(pendingApp, publishVersion);
    // 编辑本地测试 APP 后的"本机测试"是原地替换：沿用原运行时 id 和 installedAt，数据保留
    const app = localEditTarget ? { ...base, id: localEditTarget.id, installedAt: localEditTarget.installedAt } : base;
    const installed = await installApp(app);
    if (installed) {
      setLocalEditTarget(null);
      setPendingApp(null);
      setSourceFile(null);
      setTab(localEditTarget ? "create" : "installed");
    }
    setBusy(false);
  }

  async function confirmPublish() {
    if (!pendingApp) return;
    setPublishing(true);
    try {
      const app = appWithVersion(pendingApp, publishVersion);
      await validateCustomAppMarketItem({ id: marketEditTarget?.id, app, version: app.version });
      const packageFile = await createPackageFileFromApp(app);
      const asset = await uploadCustomAppPackageAsset({ file: packageFile, filename: packageFile.name });
      const published = marketEditTarget ? await updateCustomAppMarketItem({
        id: marketEditTarget.id,
        app,
        packageUrl: asset.url,
        packagePath: asset.path,
        packageKind: asset.kind,
        packageSize: asset.size,
        version: app.version,
        changelog: publishChangelog,
      }) : await publishCustomAppMarketItem({
        app,
        packageUrl: asset.url,
        packagePath: asset.path,
        packageKind: asset.kind,
        packageSize: asset.size,
        version: app.version,
        changelog: publishChangelog,
      });
      // 显式关联：发布/更新来源若是本机副本（运行时 id 相同），回写 marketItemId + 版本号并
      // 清掉「未发布改动」，之后归类与更新判定都走显式标记，不再靠名字猜
      const installedNow = loadInstalledCustomApps();
      if (installedNow.some(installed => installed.id === app.id)) {
        saveInstalledCustomApps(installedNow.map(installed =>
          installed.id === app.id
            ? {
                ...installed,
                marketItemId: published.id,
                version: app.version,
                manifest: { ...installed.manifest, version: app.version },
                hasUnpublishedChanges: undefined,
                updatedAt: new Date().toISOString(),
              }
            : installed,
        ));
        refresh();
      }
      setPendingApp(null);
      setSourceFile(null);
      setMarketEditTarget(null);
      setLocalPublishSource(null);
      setPublishChangelog("");
      setPublishVersion("");
      await refreshMarket();
      setTab(marketEditTarget || localPublishSource ? "create" : "discover");
      onNotice?.(published.reviewStatus === "approved"
        ? marketEditTarget ? `Diperbarui " ${published.name}」` : `Diterbitkan " ${published.name}」`
        : marketEditTarget ? `Dikirim " ${published.name} 》 Diperbarui, menunggu rilis` : `Dikirim " ${published.name} ”, menunggu untuk diletakkan di rak`);
    } catch (err) {
      showErrorDialog(err, marketEditTarget ? "Gagal mengirimkan pembaruan" : "Penerbitan gagal");
    } finally {
      setPublishing(false);
    }
  }

  async function deleteMarketItem(item: CustomAppMarketItem) {
    setPublishing(true);
    try {
      await deleteCustomAppMarketItem({ id: item.id });
      if (marketEditTarget?.id === item.id) cancelMarketUpdate();
      setConfirmMarketDelete(null);
      setSelectedMarketApp(current => current?.id === item.id ? null : current);
      await refreshMarket();
      onNotice?.(`Dihapus " ${item.name} ” rilis pasar`);
    } catch (err) {
      showErrorDialog(err, "Penghapusan gagal");
    } finally {
      setPublishing(false);
    }
  }

  async function submitMarketAppReport() {
    if (!reportTarget || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await submitContentReport({
        contentType: "market_app",
        contentId: reportTarget.id,
        reason: reportReason.trim().slice(0, 200),
        preview: `${reportTarget.name} — ${reportTarget.description || ""}`.slice(0, 200),
        ownerId: reportTarget.authorId || "",
        ownerName: reportTarget.authorName || "",
      });
      setReportedMarketAppIds(current => ({ ...current, [reportTarget.id]: true }));
      setReportTarget(null);
      setReportReason("");
      onNotice?.("Kabarnya, pihak pengelola akan menanganinya secepatnya");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : "Laporan gagal");
    } finally {
      setReportSubmitting(false);
    }
  }

  async function installMarketApp(item: CustomAppMarketItem) {
    setMarketBusy(true);
    setMarketError("");
    try {
      const app = await loadCustomAppMarketPackageApp(item);
      const installed = await installApp(app);
      if (installed) {
        await recordCustomAppInstall(item.id);
        await refreshMarket();
        setSelectedMarketApp(null);
      }
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : String(err));
    } finally {
      setMarketBusy(false);
    }
  }

  async function resolveMarketItemForInstalled(appId: string): Promise<CustomAppMarketItem | null> {
    const cached = marketItemByAppId.get(appId);
    if (cached) return cached;
    const [publicApps, ownApps] = await Promise.all([
      fetchCustomAppMarketItems(),
      fetchMyCustomAppMarketItems(),
    ]);
    setMarketApps(publicApps);
    setMyMarketApps(ownApps);
    return newestCustomAppMarketItem([...publicApps, ...ownApps], appId);
  }

  async function updateInstalledAppFromMarket(app: InstalledCustomApp) {
    setUpdatingInstalledId(app.id);
    setInstalledActionError("");
    try {
      const result = await updateInstalledCustomAppFromMarketPackage(app, {
        resolveMarketItem: resolveMarketItemForInstalled,
      });
      setSelectedInstalledApp(result.installed);
      refresh();
      onNotice?.(result.previousVersion === result.installed.version
        ? `Disinkronkan " ${result.installed.name}」`
        : `Diperbarui " ${result.installed.name} ” ke v ${result.installed.version}`);
    } catch (err) {
      setInstalledActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdatingInstalledId(current => current === app.id ? null : current);
    }
  }

  function closePendingSheet() {
    if (publishing) return;
    setPendingApp(null);
    setSourceFile(null);
    setMarketEditTarget(null);
    setLocalEditTarget(null);
    setLocalPublishSource(null);
    setPublishVersion("");
    setPublishChangelog("");
  }

  async function deleteApp(app: InstalledCustomApp, deleteData: boolean) {
    setBusy(true);
    try {
      const removal = await removeCustomAppRegistrationsAsync(app.id, { deleteResources: deleteData });
      const removalText = formatCustomAppRegistrationRemovalSummary(removal);
      await uninstallCustomAppAsync(app.id, { deleteData });
      setConfirmDelete(null);
      setSelectedInstalledApp(null);
      refresh();
      const base = deleteData ? `Dicopot pemasangannya " ${app.name} ” dan hapus datanya` : `Dicopot pemasangannya " ${app.name}」`;
      onNotice?.(removalText ? `${base}，${removalText}` : base);
    } catch (err) {
      showErrorDialog(err, "Pencopotan pemasangan gagal");
    } finally {
      setBusy(false);
    }
  }

  function installedForMarketItem(item: CustomAppMarketItem): InstalledCustomApp | null {
    return installedById.get(item.appId) ?? null;
  }

  const titleHint = tab === "discover" ? "Jelajahi kemungkinan-kemungkinan baru" : tab === "installed" ? "Aplikasi saya" : "Buat dan publikasikan";
  const manualFileCount = [
    manualFiles.manifest,
    manualFiles.entry,
    manualFiles.icon,
    manualFiles.presets,
    manualFiles.regex,
    manualFiles.worldBooks,
    manualFiles.bindings,
    ...manualFiles.assets,
  ].filter(Boolean).length;
  const manualExistingManifest = manualExistingApp?.manifest ?? marketEditTarget?.manifest;
  const manualExistingEntryPath = manualExistingManifest ? normalizePackagePath(manualExistingManifest.entry || "index.html", "index.html") : "";
  const manualExistingIconPath = manualExistingManifest?.icon
    ? normalizePackagePath(manualExistingManifest.icon, "icon.png")
    : manualExistingApp?.iconDataUrl || marketEditTarget?.iconDataUrl ? "icon.png" : "";
  const manualExistingPresetsPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "presets", "presets.json");
  const manualExistingRegexPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "regexes", "regex.json");
  const manualExistingWorldBooksPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "worldBooks", "worldbooks.json");
  const manualExistingBindingsPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "bindings", "bindings.json");
  const manualExistingAssetPaths = existingOtherAssetPaths(manualExistingApp, manualExistingManifest);
  const selectedInstalledMarketItem = selectedInstalledApp ? marketItemByAppId.get(selectedInstalledApp.id) ?? null : null;
  const selectedInstalledUpdating = Boolean(selectedInstalledApp && updatingInstalledId === selectedInstalledApp.id);

  return (
    <div className="app-market-app">
      <header className="app-market-header">
        <button type="button" className="app-market-icon-btn" onClick={onClose} aria-label="Kembali ke desktop">
          <ChevronLeft size={25} />
        </button>
        <div className="app-market-title">
          <strong>pasar aplikasi</strong>
          <span>{titleHint}</span>
        </div>
        <button
          type="button"
          className="app-market-icon-btn"
          onClick={refreshCurrentView}
          disabled={marketBusy}
          aria-label={marketRefreshing ? "Menyegarkan pasar aplikasi" : "Segarkan pasar aplikasi"}
          aria-busy={marketRefreshing}
        >
          <RefreshCw size={20} className={marketRefreshing ? "am-spin" : undefined} />
        </button>
      </header>

      <div className="app-market-tabbar">
        <div className="app-market-tabs" role="tablist" aria-label="Tampilan pasar aplikasi">
          <button type="button" role="tab" aria-selected={tab === "discover"} className="app-market-tab" data-active={tab === "discover"} onClick={() => setTab("discover")}>
            <span>Menemukan</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === "installed"} className="app-market-tab" data-active={tab === "installed"} onClick={() => setTab("installed")}>
            <span>Dipasang</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === "create"} className="app-market-tab" data-active={tab === "create"} onClick={() => setTab("create")}>
            <span>penciptaan</span>
          </button>
        </div>
      </div>

      <main className="app-market-body">
        <input
          ref={fileRef}
          type="file"
          accept=".zip,.html,.htm,.floatapp,application/zip,application/x-zip-compressed,text/html"
          className="app-market-hidden-input"
          onChange={event => void handleFile(event.target.files?.[0])}
        />
        <input
          ref={repackInputRef}
          type="file"
          accept=".zip,.html,.htm,.floatapp,application/zip,application/x-zip-compressed,text/html"
          className="app-market-hidden-input"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file && repackTarget) void confirmRepack(repackTarget, file);
          }}
        />

        {tab === "discover" ? (
          <>
            <label className="app-market-search">
              <Search size={16} />
              <input aria-label="Cari APLIKASI" value={query} onChange={event => setQuery(event.target.value)} placeholder="Telusuri aplikasi atau penulis" />
            </label>

            <section className="app-market-section">
              {filteredMarketApps.length === 0 ? (
                <div className="app-market-empty">
                  <Store size={26} />
                  <p>{marketBusy ? "Memuat…" : query ? "Belum ditemukan aplikasi yang cocok" : "Untuk aplikasi yang belum diluncurkan, mari kita rilis terlebih dahulu."}</p>
                </div>
              ) : (
                <div className="am-store-list">
                  {filteredMarketApps.map(item => {
                    const installed = installedForMarketItem(item);
                    return (
                      <article className="am-list-row" key={item.id}>
                        <button type="button" className="am-list-icon-btn" onClick={() => setSelectedMarketApp(item)} aria-label={`${item.name} Detail`}>
                          <AppIcon iconDataUrl={item.iconDataUrl} seed={item.name} className="list" />
                        </button>
                        <div className="am-list-col">
                          <button type="button" className="am-list-text" onClick={() => setSelectedMarketApp(item)}>
                            <span className="am-list-name-row">
                              <strong>{item.name}</strong>
                              <span className="am-list-author">{item.authorName}</span>
                            </span>
                            {item.description ? <em>{item.description}</em> : null}
                          </button>
                          <div className="am-list-action">
                            <button
                              type="button"
                              className={installed ? "am-pill am-pill-open" : "am-pill am-pill-get"}
                              disabled={marketBusy}
                              onClick={() => installed ? onOpenCustomApp(installed.id) : void installMarketApp(item)}
                            >
                              {installed ? "Membuka" : "Mendapatkan"}
                            </button>
                            <small>{item.installCount} kali dipasang</small>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : null}

        {tab === "installed" ? (
          <>
            {apps.length === 0 ? (
              <div className="app-market-empty">
                <HardDrive size={26} />
                <p>Jika Anda belum menginstal aplikasinya, buka halaman penemuan dan jelajahi.</p>
              </div>
            ) : (
              <section className="app-market-section">
                <div className="am-store-list">
                  {apps.map(app => (
                    <article className="am-list-row" key={app.id}>
                      <button type="button" className="am-list-icon-btn" onClick={() => onOpenCustomApp(app.id)} aria-label={`Membuka ${app.name}`}>
                        <AppIcon iconDataUrl={app.iconDataUrl} seed={app.name} className="list" />
                      </button>
                      <div className="am-list-col">
                        <button type="button" className="am-list-text" onClick={() => onOpenCustomApp(app.id)}>
                          <span className="am-list-name-row">
                            <strong>{app.name}</strong>
                            <span className="am-list-author">{app.author || "penulis lokal"} · v{app.version}</span>
                          </span>
                          {app.description ? <em>{app.description}</em> : null}
                        </button>
                        <div className="am-list-action">
                          <button type="button" className="am-pill am-pill-get" onClick={() => onOpenCustomApp(app.id)}>Membuka</button>
                          <button type="button" className="am-list-manage" onClick={() => setSelectedInstalledApp(app)} aria-label={`mengelola ${app.name}`}>
                            <Info size={16} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        ) : null}

        {tab === "create" ? (
          <>
            <div className="am-create-actions">
              <button type="button" className="am-create-action" onClick={openImporter} disabled={busy}>
                <span className="am-create-action-icon"><CloudUpload size={23} /></span>
                <strong>{busy ? "Mengurai…" : "Impor seluruh paket"}</strong>
                <em>.zip · .html</em>
              </button>

              <button type="button" className="am-create-action" onClick={() => openManualBuilder()} disabled={busy}>
                <span className="am-create-action-icon"><PackageCheck size={23} /></span>
                <strong>Unggah file tunggal item demi item</strong>
                <em>Pilih file item demi item</em>
              </button>
            </div>

            <button type="button" className="app-market-secondary am-guide-btn" onClick={() => setCreatorGuideOpen(true)}>
              <BookOpen size={17} />
              <span>Instruksi produksi</span>
            </button>

            {myMarketApps.length > 0 ? (
              <section className="app-market-section">
                <div className="app-market-section-head">
                  <h2>Rilisan saya</h2>
                  <span>{myMarketApps.length} individu</span>
                </div>
                <div className="am-store-list">
                  {myMarketApps.map(item => (
                    <article className="am-list-row" key={item.id}>
                      <span className="am-list-icon-btn">
                        <AppIcon iconDataUrl={item.iconDataUrl} seed={item.name} className="list" />
                      </span>
                      <div className="am-list-col">
                        <div className="am-list-text">
                          <span className="am-list-name-row">
                            <strong>{item.name}</strong>
                            <span className="am-list-author">v{item.version} · {formatDate(item.updatedAt)}</span>
                            <b className="am-list-status am-list-status-corner" data-status={item.reviewStatus}>{statusLabel(item.reviewStatus)}</b>
                          </span>
                          {item.description ? <em>{item.description}</em> : null}
                        </div>
                        <div className="am-list-action am-publish-actions">
                          <button type="button" className="am-action-chip" onClick={() => openManualBuilder(item)} aria-label={`sunting ${item.name}`}>
                            <Pencil size={14} />
                            <span>sunting</span>
                          </button>
                          <button type="button" className="am-action-chip" onClick={() => startMarketPackageUpdate(item)} aria-label={`mengganti ${item.name} paket aplikasi`}>
                            <Upload size={16} />
                            <span>Ganti paket</span>
                          </button>
                          <button type="button" className="am-action-chip" onClick={() => setConfirmMarketDelete(item)} aria-label={`Hapus ${item.name}`}>
                            <Trash2 size={16} />
                            <span>Hapus</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : (
              <div className="app-market-empty compact">
                <PackageCheck size={26} />
                <p>Belum ada APP yang dirilis. Setelah mengimpor seluruh paket, Anda dapat memilih untuk mengujinya secara lokal atau mempublikasikannya ke pasar.</p>
              </div>
            )}

            {localTestEntries.length > 0 ? (
              <section className="app-market-section">
                <div className="app-market-section-head">
                  <h2>tes lokal</h2>
                  <span>{localTestEntries.length} individu</span>
                </div>
                <div className="am-store-list">
                  {localTestEntries.map(({ app, linkedItem }) => (
                    <article className="am-list-row" key={app.id}>
                      <span className="am-list-icon-btn">
                        <AppIcon iconDataUrl={app.iconDataUrl} seed={app.name} className="list" />
                      </span>
                      <div className="am-list-col">
                        <div className="am-list-text">
                          <span className="am-list-name-row">
                            <strong>{app.name}</strong>
                            <span className="am-list-author">v{app.version}</span>
                            {linkedItem && app.hasUnpublishedChanges ? <i className="am-dirty-hint">Ada perubahan yang belum dipublikasikan</i> : null}
                            <b className="am-list-status am-list-status-corner" data-status={linkedItem ? "approved" : "offline"}>
                              {linkedItem ? "Sudah ada di rak" : "Tidak di rak"}
                            </b>
                          </span>
                          {app.description ? <em>{app.description}</em> : null}
                        </div>
                        <div className="am-list-action am-publish-actions">
                          <button type="button" className="am-action-chip" onClick={() => openLocalManualBuilder(app)} disabled={busy} aria-label={`sunting ${app.name}`}>
                            <Pencil size={14} />
                            <span>sunting</span>
                          </button>
                          <button type="button" className="am-action-chip" onClick={() => startRepack(app)} disabled={busy} aria-label={`Pembaruan paket ${app.name}`}>
                            <Upload size={16} />
                            <span>Ganti paket</span>
                          </button>
                          <button type="button" className="am-action-chip" onClick={() => startLocalPublish(app, linkedItem)} disabled={busy || publishing} aria-label={linkedItem ? `Perbarui versi pasar ${app.name}` : `melepaskan ${app.name}`}>
                            <CloudUpload size={16} />
                            <span>melepaskan</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}
      </main>

      {pendingApp ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={closePendingSheet}>
          <div className="app-market-sheet app-market-check-sheet" role="dialog" aria-modal="true" aria-label="Periksa sebelum dipublikasikan" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>{marketEditTarget ? "Periksa sebelum memperbarui" : "Periksa sebelum dipublikasikan"}</strong>
              <button type="button" onClick={closePendingSheet} aria-label="penutup" disabled={publishing}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <div className="app-market-preview-row">
                <AppIcon iconDataUrl={pendingApp.iconDataUrl} seed={pendingApp.name} className="large" />
                <div>
                  <strong>{pendingApp.name}</strong>
                  <p>{pendingApp.description || "APLIKASI khusus lokal"}</p>
                  <span>v{publishVersion || pendingApp.version} · {pendingApp.author || "penulis lokal"}</span>
                </div>
              </div>

              <div className="am-publish-fields">
                <label className="am-form-field">
                  <span>nomor versi</span>
                  <input value={publishVersion} onChange={event => setPublishVersion(event.target.value)} placeholder={pendingApp.version} spellCheck={false} />
                </label>
                <label className="am-form-field">
                  <span>Ubah catatan</span>
                  <textarea
                    value={publishChangelog}
                    onChange={event => setPublishChangelog(event.target.value)}
                    placeholder={marketEditTarget ? "Apa yang diubah dalam pembaruan ini?" : "Petunjuk rilis pertama, opsional"}
                    rows={3}
                  />
                </label>
              </div>

              <div className="app-market-inspection-grid">
                <div><strong>{pendingApp.permissions.length}</strong><span>Izin</span></div>
                <div><strong>{declarationCount(pendingApp)}</strong><span>berkas deklarasi</span></div>
                <div><strong>{sourceFile ? formatPackageSize(sourceFile.size) : "tidak dikenal"}</strong><span>Ukuran paket</span></div>
              </div>

              <div className="app-market-declaration-strip">
                {DECLARATION_FILES.map(item => {
                  const Icon = item.icon;
                  const active = hasDeclaration(pendingApp, item.file);
                  return (
                    <span key={item.file} data-active={active}>
                      <Icon size={15} />
                      {item.label}
                    </span>
                  );
                })}
              </div>

              <div className="app-market-permissions">
                <span>meminta izin</span>
                {pendingApp.permissions.length === 0 ? (
                  <p>Tidak ada izin khusus yang diumumkan, jalankan saja sebagai halaman.</p>
                ) : (
                  <ul>
                    {pendingApp.permissions.map(permission => (
                      <li key={permission}>{permissionLabelWithContext(permission, pendingApp.manifest)}</li>
                    ))}
                  </ul>
                )}
              </div>

              {sourceFile ? <p className="app-market-upload-hint">dokumen:{" "}{sourceFile.name}</p> : null}

              {localPublishSource ? (
                <>
                  <p className="app-market-upload-hint">
                    {marketEditTarget
                      ? `Versi pasar akan diperbarui dengan versi beta asli (versi pasar saat ini v ${marketEditTarget.version}）。`
                      : "Versi beta asli akan dirilis ke kotak aplikasi untuk pertama kalinya."}
                  </p>
                  <div className="app-market-sheet-actions">
                    <button type="button" className="app-market-secondary" onClick={closePendingSheet} disabled={publishing}>Batal</button>
                    <button type="button" className="app-market-primary" onClick={() => void confirmPublish()} disabled={publishing}>
                      {publishing ? <LoaderCircle className="am-spin" size={18} /> : <CloudUpload size={18} />}
                      <span>{publishing ? "Mengirimkan" : marketEditTarget ? "Kirim pembaruan" : "mempublikasikan pasar"}</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="app-market-sheet-actions three">
                  <button type="button" className="app-market-secondary" onClick={closePendingSheet} disabled={publishing}>Batal</button>
                  <button type="button" className="app-market-secondary" onClick={() => void confirmInstall()} disabled={publishing || busy}>
                    <HardDrive size={18} />
                    <span>Pengujian asli</span>
                  </button>
                  <button type="button" className="app-market-primary" onClick={() => void confirmPublish()} disabled={publishing}>
                    {publishing ? <LoaderCircle className="am-spin" size={18} /> : <CloudUpload size={18} />}
                    <span>{publishing ? "Mengirimkan" : marketEditTarget ? "Kirim pembaruan" : "mempublikasikan pasar"}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {selectedMarketApp ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={() => setSelectedMarketApp(null)}>
          <div className="app-market-sheet app-market-detail-sheet" role="dialog" aria-modal="true" aria-label="Detail APLIKASI" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>Detail APLIKASI</strong>
              <button type="button" onClick={() => setSelectedMarketApp(null)} aria-label="penutup">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <div className="app-market-preview-row">
                <AppIcon iconDataUrl={selectedMarketApp.iconDataUrl} seed={selectedMarketApp.name} className="large" />
                <div>
                  <strong>{selectedMarketApp.name}</strong>
                  <p>{selectedMarketApp.description || "APP ini belum mengisi pendahuluan."}</p>
                  <span>{selectedMarketApp.authorName} · v{selectedMarketApp.version}</span>
                </div>
              </div>
              <div className="app-market-info-grid">
                <div><strong>{selectedMarketApp.installCount}</strong><span>Memasang</span></div>
                <div><strong>{formatPackageSize(selectedMarketApp.packageSize)}</strong><span>ukuran</span></div>
                <div><strong>{selectedMarketApp.packageKind}</strong><span>Format</span></div>
              </div>
              {selectedMarketApp.changelog ? (
                <div className="app-market-permissions">
                  <span>Ubah catatan</span>
                  <p>{selectedMarketApp.changelog}</p>
                </div>
              ) : null}
              <div className="app-market-permissions">
                <span>Deskripsi izin</span>
                {selectedMarketApp.permissions.length === 0 ? (
                  <p>Tidak ada izin khusus yang diumumkan.</p>
                ) : (
                  <ul>
                    {selectedMarketApp.permissions.map(permission => (
                      <li key={permission}>{permissionLabelWithContext(permission, selectedMarketApp.manifest)}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="app-market-sheet-actions with-report">
                <button type="button" className="app-market-secondary" onClick={() => setSelectedMarketApp(null)}>penutup</button>
                {installedForMarketItem(selectedMarketApp) ? (
                  <button type="button" className="app-market-primary" onClick={() => onOpenCustomApp(installedForMarketItem(selectedMarketApp)!.id)}>
                    <ExternalLink size={18} />
                    <span>Membuka</span>
                  </button>
                ) : (
                  <button type="button" className="app-market-primary" disabled={marketBusy} onClick={() => void installMarketApp(selectedMarketApp)}>
                    <Download size={18} />
                    <span>{marketBusy ? "Menginstal" : "Memasang"}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="app-market-danger app-market-report-btn"
                  disabled={!!reportedMarketAppIds[selectedMarketApp.id]}
                  onClick={() => {
                    setReportReason("");
                    setReportTarget(selectedMarketApp);
                  }}
                >
                  {reportedMarketAppIds[selectedMarketApp.id] ? "Dilaporkan" : "laporan"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {reportTarget ? (
        <div
          className="app-market-overlay app-market-drawer-overlay"
          role="presentation"
          onClick={() => { if (!reportSubmitting) setReportTarget(null); }}
        >
          <div className="app-market-sheet app-market-report-sheet" role="dialog" aria-modal="true" aria-label="APLIKASI LAPORAN" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>laporan"{" "}{reportTarget.name}」</strong>
              <button type="button" onClick={() => setReportTarget(null)} aria-label="penutup" disabled={reportSubmitting}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <label className="am-form-field">
                <span>Alasan pelaporan (opsional, maksimal 200 kata)</span>
                <textarea
                  value={reportReason}
                  onChange={event => setReportReason(event.target.value.slice(0, 200))}
                  placeholder="Jelaskan masalah pada APP ini untuk membantu administrator mengatasinya lebih cepat"
                  rows={4}
                />
              </label>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={() => setReportTarget(null)} disabled={reportSubmitting}>Batal</button>
                <button type="button" className="app-market-danger" onClick={() => void submitMarketAppReport()} disabled={reportSubmitting}>
                  {reportSubmitting ? <LoaderCircle className="am-spin" size={18} /> : null}
                  <span>{reportSubmitting ? "Mengirimkan" : "Kirim laporan"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {selectedInstalledApp ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={() => setSelectedInstalledApp(null)}>
          <div className="app-market-sheet app-market-detail-sheet" role="dialog" aria-modal="true" aria-label="Detail APLIKASI yang diinstal" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>APLIKASI terpasang</strong>
              <button type="button" onClick={() => setSelectedInstalledApp(null)} aria-label="penutup">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <div className="app-market-preview-row">
                <div className="am-installed-icon-col">
                  <AppIcon
                    iconDataUrl={selectedIconStyle === "global" ? undefined : selectedInstalledApp.iconDataUrl}
                    seed={selectedInstalledApp.name}
                    className="large"
                  />
                  {selectedInstalledApp.iconDataUrl ? (
                    <button type="button" className="am-icon-style-edit" onClick={() => setIconStyleEditorOpen(true)}>
                      <Pencil size={11} />
                      {" "}gaya ikon
                    </button>
                  ) : null}
                </div>
                <div>
                  <strong>{selectedInstalledApp.name}</strong>
                  <p>{selectedInstalledApp.description || "APLIKASI khusus lokal"}</p>
                  <span>{selectedInstalledApp.author || "penulis lokal"} · v{selectedInstalledApp.version}</span>
                </div>
              </div>
              <div className="app-market-declaration-strip">
                {DECLARATION_FILES.map(item => {
                  const Icon = item.icon;
                  const active = hasDeclaration(selectedInstalledApp, item.file);
                  return (
                    <span key={item.file} data-active={active}>
                      <Icon size={15} />
                      {item.label}
                    </span>
                  );
                })}
              </div>
              <div className="app-market-permissions">
                <span>Kemampuan resmi</span>
                {selectedInstalledApp.permissions.length === 0 ? (
                  <p>Tidak ada izin khusus yang diumumkan.</p>
                ) : (
                  <ul>
                    {selectedInstalledApp.permissions.map(permission => (
                      <li key={permission}>{permissionLabelWithContext(permission, selectedInstalledApp.manifest)}</li>
                    ))}
                  </ul>
                )}
              </div>
              {installedActionError ? <div className="app-market-error" role="alert">{installedActionError}</div> : null}
              <div className="app-market-sheet-actions three">
                <button
                  type="button"
                  className="app-market-secondary"
                  onClick={() => void updateInstalledAppFromMarket(selectedInstalledApp)}
                  disabled={selectedInstalledUpdating}
                  title={selectedInstalledMarketItem ? `Versi pasar v ${selectedInstalledMarketItem.version}` : "Mengklik akan menyegarkan pasar dan mencari pembaruan"}
                >
                  {selectedInstalledUpdating ? <LoaderCircle className="am-spin" size={18} /> : <RefreshCw size={18} />}
                  <span>{selectedInstalledUpdating ? "Memperbarui" : "memperbarui"}</span>
                </button>
                <button type="button" className="app-market-danger" onClick={() => setConfirmDelete(selectedInstalledApp)} disabled={selectedInstalledUpdating}>
                  <Trash2 size={18} />
                  <span>hapus instalan</span>
                </button>
                <button type="button" className="app-market-primary" onClick={() => onOpenCustomApp(selectedInstalledApp.id)} disabled={selectedInstalledUpdating}>
                  <ExternalLink size={18} />
                  <span>Membuka</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {manualBuilderOpen ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={closeManualBuilder}>
          <div className="app-market-sheet app-market-manual-sheet" role="dialog" aria-modal="true" aria-label="Unggah file tunggal item demi item" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>{marketEditTarget ? `sunting" ${marketEditTarget.name}」` : localEditTarget ? `sunting" ${localEditTarget.name} "(lokal)` : "Unggah file tunggal item demi item"}</strong>
              {localEditTarget ? (
                <button type="button" onClick={() => void exportLocalApp(localEditTarget)} aria-label={`Ekspor ${localEditTarget.name} Paket instalasi`} title="Ekspor paket instalasi (zip, yang dapat dikirim ke orang lain untuk diimpor)" disabled={busy}>
                  <Download size={18} />
                </button>
              ) : null}
              {marketEditTarget ? (
                <button
                  type="button"
                  onClick={() => manualExistingApp ? void exportLocalApp(manualExistingApp) : void exportMarketApp(marketEditTarget)}
                  aria-label={`Ekspor ${marketEditTarget.name} Paket instalasi`}
                  title="Ekspor paket instalasi (zip, yang dapat dikirim ke orang lain untuk diimpor)"
                  disabled={busy || manualExistingLoading}
                >
                  <Download size={18} />
                </button>
              ) : null}
              <button type="button" onClick={closeManualBuilder} aria-label="penutup" disabled={busy}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              {marketEditTarget ? (
                <p className="app-market-upload-hint">{manualExistingLoading ? "Membaca paket online saat ini..." : "File-file dalam paket online saat ini akan ditampilkan di bawah; hanya pilih file yang perlu diganti, dan konten yang tidak dipilih akan menggunakan file asli."}</p>
              ) : localEditTarget ? (
                <p className="app-market-upload-hint">Di bawah ini adalah file dalam paket instalasi lokal; pilih hanya file yang perlu diganti, dan file asli yang tidak dipilih akan digunakan. Setelah disimpan, versi lokal akan diperbarui di tempatnya, dan data akan disimpan (hanya lokal, tidak dirilis ke pasar).</p>
              ) : (
                <p className="app-market-upload-hint">Informasi dasar dibaca dari manifest.json; entri, ikon, preset, aturan reguler, buku dunia, binding, dan sumber daya semuanya diunggah sebagai file.</p>
              )}
              {marketEditTarget ? (
                <label className="am-form-field">
                  <span>Ubah catatan</span>
                  <textarea
                    value={publishChangelog}
                    onChange={event => setPublishChangelog(event.target.value)}
                    rows={2}
                    placeholder="Perbarui instruksi untuk pengguna"
                  />
                </label>
              ) : null}
              <div className="am-manual-file-stack" key={manualFileInputKey}>
                <div className="am-file-section">
                  <div className="am-file-section-head">
                    <strong>berkas dasar</strong>
                    {manualFileCount > 0 ? (
                      <button type="button" onClick={resetManualFiles} disabled={busy}>Hapus yang dipilih</button>
                    ) : null}
                  </div>
                  <div className="am-file-grid">
                    <label className="am-file-pick" data-active={Boolean(manualFiles.manifest || marketEditTarget)}>
                      <FileJson size={18} />
                      <span>manifest.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("manifest", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.manifest, marketEditTarget ? "manifest.json" : "", "Direkomendasikan dan diperlukan", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.entry || manualExistingEntryPath)}>
                      <FileCode2 size={18} />
                      <span>Entri HTML</span>
                      <input type="file" accept=".html,.htm,text/html" onChange={event => updateManualFile("entry", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.entry, manualExistingEntryPath, "Pilih indeks.html", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.icon || manualExistingIconPath)}>
                      <ImageIcon size={18} />
                      <span>berkas ikon</span>
                      <input type="file" accept="image/*" onChange={event => updateManualFile("icon", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.icon, manualExistingIconPath, "Unggahan opsional", manualExistingLoading)}</em>
                    </label>
                  </div>
                </div>
                <div className="am-file-section">
                  <div className="am-file-section-head">
                    <strong>berkas deklarasi</strong>
                    <span>Unggah berdasarkan slot, tidak perlu tulisan tangan</span>
                  </div>
                  <div className="am-file-grid">
                    <label className="am-file-pick" data-active={Boolean(manualFiles.presets || manualExistingPresetsPath)}>
                      <Layers size={18} />
                      <span>presets.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("presets", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.presets, manualExistingPresetsPath, "Entri bawaan", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.regex || manualExistingRegexPath)}>
                      <Sparkles size={18} />
                      <span>regex.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("regex", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.regex, manualExistingRegexPath, "kecantikan biasa", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.worldBooks || manualExistingWorldBooksPath)}>
                      <FileJson size={18} />
                      <span>worldbooks.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("worldBooks", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.worldBooks, manualExistingWorldBooksPath, "Informasi buku dunia", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.bindings || manualExistingBindingsPath)}>
                      <CheckCircle2 size={18} />
                      <span>bindings.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("bindings", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.bindings, manualExistingBindingsPath, "Pengikatan bawaan", manualExistingLoading)}</em>
                    </label>
                  </div>
                </div>
                <div className="am-file-section">
                  <div className="am-file-section-head">
                    <strong>Sumber daya lainnya</strong>
                    <span>Gambar, skrip, gaya, font, dll.</span>
                  </div>
                  <label className="am-file-pick am-file-pick-wide" data-active={manualFiles.assets.length > 0 || manualExistingAssetPaths.length > 0}>
                    <Upload size={18} />
                    <span>File sumber daya</span>
                    <input type="file" multiple accept=".json,.js,.css,.png,.jpg,.jpeg,.webp,.svg,.woff,.woff2,text/*,image/*,application/json" onChange={event => updateManualFile("assets", event.target.files)} />
                    <em>{assetSlotLabel(manualFiles.assets, manualExistingAssetPaths, "Beberapa pilihan dimungkinkan, tidak termasuk slot khusus di atas", manualExistingLoading)}</em>
                  </label>
                </div>
              </div>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={closeManualBuilder} disabled={busy}>Batal</button>
                <button type="button" className="app-market-primary" onClick={() => void buildManualPackage()} disabled={busy}>
                  {busy ? <LoaderCircle className="am-spin" size={18} /> : <PackageCheck size={18} />}
                  <span>{busy ? (localEditTarget ? "Penghematan" : "Kemasan") : localEditTarget ? "Simpan" : marketEditTarget ? "simpan dan periksa" : "Hasilkan dan periksa"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {confirmDelete ? (
        <div className="app-market-overlay" role="presentation" onClick={() => setConfirmDelete(null)}>
          <div className="app-market-sheet" role="dialog" aria-modal="true" aria-label="Copot pemasangan APLIKASI" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>hapus instalan"{" "}{confirmDelete.name}」？</strong>
              <button type="button" onClick={() => setConfirmDelete(null)} aria-label="penutup">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-delete-copy">
                Ikon desktop, izin, dan file yang dijalankan akan dihapus. Kartu APP dalam riwayat obrolan akan dipertahankan.
              </p>
              <div className="app-market-sheet-actions stacked">
                <button type="button" className="app-market-secondary" onClick={() => void deleteApp(confirmDelete, false)} disabled={busy}>
                  Bongkar dan simpan data
                </button>
                <button type="button" className="app-market-danger" onClick={() => void deleteApp(confirmDelete, true)} disabled={busy}>
                  Copot pemasangan dan hapus data
                </button>
                <button type="button" className="app-market-secondary" onClick={() => setConfirmDelete(null)}>
                  Batal
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {iconStyleEditorOpen && selectedInstalledApp ? (
        <div className="app-market-overlay app-market-center-overlay" role="presentation" onClick={() => setIconStyleEditorOpen(false)}>
          <div className="app-market-sheet app-market-confirm-sheet am-icon-style-sheet" role="dialog" aria-modal="true" aria-label="Gaya ikon desktop" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>Gaya ikon desktop</strong>
              <button type="button" onClick={() => setIconStyleEditorOpen(false)} aria-label="penutup">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-upload-hint">memilih"{" "}{selectedInstalledApp.name}{" "}“Cara ikon ditampilkan di desktop dapat diubah kembali kapan saja.</p>
              <div className="am-icon-style-options">
                <button
                  type="button"
                  data-active={selectedIconStyle === "cover" ? "true" : undefined}
                  onClick={() => chooseIconStyle("cover")}
                >
                  <AppIcon iconDataUrl={selectedInstalledApp.iconDataUrl} seed={selectedInstalledApp.name} className="large" />
                  <strong>Gunakan ikon saat ini</strong>
                  <span>Ikon yang diunggah memenuhi kisi ikon</span>
                </button>
                <button
                  type="button"
                  data-active={selectedIconStyle === "global" ? "true" : undefined}
                  onClick={() => chooseIconStyle("global")}
                >
                  <AppIcon seed={selectedInstalledApp.name} className="large" />
                  <strong>ikuti ikon global</strong>
                  <span>Hasilkan mesin terbang dan terapkan efek ikon global (kaca buram, dll.)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {errorDialog ? (
        <div className="app-market-overlay app-market-center-overlay" role="presentation" onClick={() => setErrorDialog(null)}>
          <div className="app-market-sheet app-market-confirm-sheet app-market-error-dialog" role="alertdialog" aria-modal="true" aria-label={errorDialog.title} onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>{errorDialog.title}</strong>
              <button type="button" onClick={() => setErrorDialog(null)} aria-label="penutup">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-delete-copy">{errorDialog.message}</p>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-primary" onClick={() => setErrorDialog(null)}>tahu</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {confirmMarketDelete ? (
        <div className="app-market-overlay app-market-center-overlay" role="presentation" onClick={() => setConfirmMarketDelete(null)}>
          <div className="app-market-sheet app-market-confirm-sheet" role="dialog" aria-modal="true" aria-label="Hapus Pos Pasar" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>menghapus"{" "}{confirmMarketDelete.name}{" "}” pelepasan pasar?</strong>
              <button type="button" onClick={() => setConfirmMarketDelete(null)} aria-label="penutup" disabled={publishing}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-delete-copy">
                Setelah dihapus, salinan tersebut akan dihapus dari App Store, dan salinan lokal yang telah diinstal di ponsel pengguna tidak akan dihapus secara otomatis.
              </p>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={() => setConfirmMarketDelete(null)} disabled={publishing}>Batal</button>
                <button type="button" className="app-market-danger" onClick={() => void deleteMarketItem(confirmMarketDelete)} disabled={publishing}>
                  <Trash2 size={18} />
                  <span>{publishing ? "Menghapus" : "Hapus publikasi"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {creatorGuideOpen ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={() => setCreatorGuideOpen(false)}>
          <div className="app-market-sheet app-market-guide-sheet" role="dialog" aria-modal="true" aria-label="Instruksi produksi aplikasi khusus" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>Instruksi produksi aplikasi khusus</strong>
              <button type="button" onClick={() => setCreatorGuideOpen(false)} aria-label="penutup">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-guide-copy">
                Kirimkan deskripsi ini dan ide APLIKASI Anda ke asisten pembuatan, dan biarkan ia menghasilkan file paket aplikasi sesuai dengan SDK ponsel kecil saat ini.
              </p>
              <textarea
                className="app-market-guide-text"
                value={CUSTOM_APP_CREATOR_GUIDE_MD}
                rows={18}
                readOnly
                spellCheck={false}
                aria-label="Teks lengkap instruksi produksi APP khusus"
              />
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={() => setCreatorGuideOpen(false)}>penutup</button>
                <button type="button" className="app-market-primary" onClick={() => void copyCreatorGuide()}>
                  <Copy size={18} />
                  <span>Salin teks lengkap</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
