"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  AlertTriangle,
  Archive,
  Brain,
  Database,
  Download,
  HardDrive,
  Loader2,
  MessageCircle,
  Palette,
  RotateCcw,
  Share2,
  ShieldCheck,
  Settings2,
  Smartphone,
  Sparkles,
  Store,
  Trash2,
  Upload,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { DATA_MODULES, getLightModuleIds } from "@/lib/data-management/modules";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";
import { Select, Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { CloudUpload } from "lucide-react";
import {
  DEFAULT_CLOUD_BACKUP_CONFIG,
  isCloudBackupConfigured,
  loadCloudBackupConfig,
  saveCloudBackupConfig,
  type CloudBackupConfig,
} from "@/lib/cloud-backup/config";
import { getRuntimePwaDisplayMode } from "@/lib/pwa-display-mode";
import { listCloudBackups, loadCloudBackupState, restoreFromCloudManifest, runCloudBackup, type CloudBackupListItem, type CloudBackupState } from "@/lib/cloud-backup/engine";
import { CloudDownload } from "lucide-react";
import {
  clearModules,
  createBackupBlob,
  downloadBackupBlob,
  formatBytes,
  importBackupBlob,
  inspectData,
  readBackupManifest,
} from "@/lib/data-management/backup";
import {
  cleanupOrphanThemeAssets,
  DEFAULT_MEDIA_MAINTENANCE_CONFIG,
  formatMediaMaintenanceResult,
  loadMediaMaintenanceConfig,
  loadMediaMaintenanceState,
  runMediaMaintenance,
  saveMediaMaintenanceConfig,
  type MediaMaintenanceConfig,
  type MediaMaintenanceState,
} from "@/lib/media-maintenance";
import { clearStorageCategory, scanStorageSpace, type StorageCategoryId, type StorageCategoryStat } from "@/lib/storage-space";
import { isAndroidBrowser, isIOSBrowser } from "@/lib/download-utils";
import type { BackupManifest, DataModuleId, DataSnapshot, ImportResult, ModuleStats } from "@/lib/data-management/types";

type PendingImport = {
  file: File;
  manifest: BackupManifest;
};

type PendingExport = {
  blob: Blob;
  manifest: BackupManifest;
};

type PendingCloudRestore = {
  item: CloudBackupListItem;
};

type ConfirmRequest =
  | { type: "export"; moduleIds: DataModuleId[]; labels: string }
  | { type: "import"; moduleIds: DataModuleId[]; labels: string; overwrite: boolean }
  | { type: "clear"; moduleIds: DataModuleId[]; labels: string }
  | { type: "media-maintenance" }
  | { type: "orphan-theme" };

type DataManagementProps = {
  onNotice?: (message: string) => void;
};

const ALL_MODULE_IDS = DATA_MODULES.map((module) => module.id);

const MODULE_ICONS: Record<DataModuleId, LucideIcon> = {
  chat: MessageCircle,
  settings: Settings2,
  characters: UserRound,
  desktop: Palette,
  memory: Brain,
  social: UsersRound,
  apps: Smartphone,
  resource_hub: Store,
  creative: Sparkles,
  cache: Archive,
};

const MODULE_ACCENTS: Record<DataModuleId, string> = {
  chat: CONTENT_APP_ACCENTS.chat,
  settings: BINDING_ACCENTS.api,
  characters: BINDING_ACCENTS.preset,
  desktop: BINDING_ACCENTS.voice,
  memory: BINDING_ACCENTS.memory,
  social: CONTENT_APP_ACCENTS.moments,
  apps: CONTENT_APP_ACCENTS.calendar,
  resource_hub: CONTENT_APP_ACCENTS.shopping,
  creative: CONTENT_APP_ACCENTS.story,
  cache: BINDING_ACCENTS.regex,
};

const iconStyle = (color: string): CSSProperties => ({
  "--icon-color": color,
} as CSSProperties);

function DataSettingsIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
  return (
    <span className="card-icon" style={iconStyle(color)}>
      <Icon size={22} strokeWidth={1.75} />
    </span>
  );
}

function DataSectionTitle({ children }: { children: string }) {
  return (
    <div className="flex justify-between items-center gap-3">
      <p className="settings-menu-section-title">{children}</p>
    </div>
  );
}

type ModuleChipItem = {
  id: DataModuleId;
  label: string;
  meta?: string;
};

function ModuleChipSelector({
  items,
  selectedIds,
  onChange,
  ariaLabel,
}: {
  items: ModuleChipItem[];
  selectedIds: DataModuleId[];
  onChange: (ids: DataModuleId[]) => void;
  ariaLabel: string;
}) {
  return (
    <div className="data-module-chip-grid" role="group" aria-label={ariaLabel}>
      {items.map((item) => {
        const selected = selectedIds.includes(item.id);
        const Icon = MODULE_ICONS[item.id];
        return (
          <button
            key={item.id}
            type="button"
            className="data-module-chip"
            aria-pressed={selected}
            style={iconStyle(MODULE_ACCENTS[item.id])}
            {...(selected ? { "data-selected": "" } : {})}
            onClick={() => {
              if (selected) onChange(selectedIds.filter((id) => id !== item.id));
              else onChange([...selectedIds, item.id]);
            }}
          >
            <span className="data-chip-mark" aria-hidden="true">
              <Icon size={13} strokeWidth={2} />
            </span>
            <span className="data-chip-main">
              <span className="data-chip-label">{item.label}</span>
              {item.meta && <span className="data-chip-meta">{item.meta}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ModulePieChart({ modules, totalBytes }: { modules: ModuleStats[]; totalBytes: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const visibleModules = modules.filter((module) => module.bytes > 0);
  let offset = 0;

  return (
    <div className="data-pie-panel" aria-label="Persentase data modul">
      <div className="data-pie-chart">
        <svg viewBox="0 0 120 120" role="img" aria-label="Diagram lingkaran persentase modul">
          <circle className="data-pie-track" cx="60" cy="60" r={radius} />
          {visibleModules.length > 0 ? visibleModules.map((module) => {
            const length = totalBytes > 0 ? (module.bytes / totalBytes) * circumference : 0;
            const gap = visibleModules.length > 1 ? Math.min(1.2, length * 0.2) : 0;
            const dash = Math.max(0, length - gap);
            const segment = (
              <circle
                key={module.moduleId}
                className="data-pie-segment"
                cx="60"
                cy="60"
                r={radius}
                stroke={MODULE_ACCENTS[module.moduleId]}
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
              />
            );
            offset += length;
            return segment;
          }) : null}
        </svg>
        <div className="data-pie-center">
          <span>{formatBytes(totalBytes)}</span>
          <small>Total</small>
        </div>
      </div>
      <div className="data-pie-legend">
        {modules.map((module) => (
          <div key={module.moduleId} className="data-pie-legend-item">
            <span className="data-pie-dot" style={{ background: MODULE_ACCENTS[module.moduleId] }} />
            <span className="data-pie-name">{module.label}</span>
            <span className="data-pie-value">{module.percent}% · {formatBytes(module.bytes)}</span>
            {module.details && module.details.length > 0 && (
              <span className="data-pie-detail">
                {module.details.slice(0, 3).map((detail) => `${detail.label}: ${formatBytes(detail.bytes)}`).join(" / ")}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function moduleLabel(id: DataModuleId): string {
  return DATA_MODULES.find((module) => module.id === id)?.label ?? id;
}

function formatTime(value?: string): string {
  if (!value) return "Tidak ada catatan";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

type RestartNotice = {
  title: string;
  summary: string;
};

/**
 * 导入 / 云端恢复 / 清理之后必须彻底重启应用。
 *
 * kv 层（lib/kv-db.ts）是「IndexedDB + 同步内存缓存」：启动时把整张 kv 表读进内存，
 * 之后所有读都只走内存。导入是直接写 IndexedDB 的，不会回灌这份内存缓存，所以留在
 * 当前页面不仅看到的还是旧数据，接下来任何一次写入都会用内存里的旧值把刚恢复的数据
 * 覆盖掉。以前只用一条 2.2 秒的 toast 提示「请刷新」，用户基本看不到，改成弹窗。
 */
function buildRestartMessage(summary: string): string {
  const standalone = typeof window !== "undefined" && getRuntimePwaDisplayMode() !== "browser";
  const howTo = standalone
    ? "Silakan tutup aplikasi sepenuhnya (geser keluar dari daftar tugas latar belakang sistem), lalu buka kembali."
    : "Silakan mulai ulang aplikasi sepenuhnya: ketuk tombol di bawah, atau tutup halaman secara manual dan masuk kembali.\\n\\n";
  return `${summary} Data telah ditulis ke perangkat lokal, tetapi halaman utama masih berjalan menggunakan cache lama sebelum dimulai ulang.\n\n ${howTo} Melanjutkan penggunaan sebelum dimulai ulang dapat menyebabkan cache lama menimpa data yang baru saja diimpor.`;
}

export function DataManagement({ onNotice }: DataManagementProps) {
  const [snapshot, setSnapshot] = useState<DataSnapshot | null>(null);
  const [selectedExportModules, setSelectedExportModules] = useState<DataModuleId[]>(ALL_MODULE_IDS);
  const [selectedImportModules, setSelectedImportModules] = useState<DataModuleId[]>([]);
  const [selectedClearModules, setSelectedClearModules] = useState<DataModuleId[]>([]);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [pendingExport, setPendingExport] = useState<PendingExport | null>(null);
  const [exportSaving, setExportSaving] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [restartNotice, setRestartNotice] = useState<RestartNotice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [persistSupported, setPersistSupported] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cloudConfig, setCloudConfig] = useState<CloudBackupConfig>(DEFAULT_CLOUD_BACKUP_CONFIG);
  const [cloudBackingUp, setCloudBackingUp] = useState(false);
  const [cloudProgress, setCloudProgress] = useState<{ percent: number; detail: string } | null>(null);
  const [cloudState, setCloudState] = useState<CloudBackupState>({});
  const [showRestore, setShowRestore] = useState(false);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [restoreList, setRestoreList] = useState<CloudBackupListItem[]>([]);
  const [restorePending, setRestorePending] = useState<PendingCloudRestore | null>(null);
  const [mediaConfig, setMediaConfig] = useState<MediaMaintenanceConfig>(DEFAULT_MEDIA_MAINTENANCE_CONFIG);
  const [mediaState, setMediaState] = useState<MediaMaintenanceState>({});
  const [spaceStats, setSpaceStats] = useState<StorageCategoryStat[] | null>(null);
  const [spaceScanning, setSpaceScanning] = useState(false);
  const [spaceScanDetail, setSpaceScanDetail] = useState<string | null>(null);
  const [spaceClearPending, setSpaceClearPending] = useState<StorageCategoryStat | null>(null);
  const [spaceClearRange, setSpaceClearRange] = useState<number>(30);

  useEffect(() => {
    setCloudConfig(loadCloudBackupConfig());
    setCloudState(loadCloudBackupState());
  }, []);

  useEffect(() => {
    setMediaConfig(loadMediaMaintenanceConfig());
    setMediaState(loadMediaMaintenanceState());
    const handleUpdate = () => setMediaState(loadMediaMaintenanceState());
    window.addEventListener("media-maintenance-updated", handleUpdate);
    return () => window.removeEventListener("media-maintenance-updated", handleUpdate);
  }, []);

  const runBackupNow = async () => {
    if (cloudBackingUp) return;
    setCloudBackingUp(true);
    try {
      saveCloudBackupConfig(cloudConfig);
      // Cloud uploads are chunked → large media is fine; always back up in full (incl. images).
      const result = await runCloudBackup(cloudConfig, { force: true, excludeMedia: false, onProgress: setCloudProgress });
      setCloudState(loadCloudBackupState());
      if (result.status === "anomaly") {
        onNotice?.("Data tampak jauh lebih kecil, telah disimpan sebagai cadangan untuk ditinjau dan cadangan sebelumnya dipertahankan.");
      } else if (result.status === "skipped") {
        onNotice?.("Data tidak berubah, pencadangan kali ini dilewati.");
      } else {
        onNotice?.(`Dicadangkan: mengunggah ${result.uploadedModules} modul, ${formatBytes(result.totalBytes)}。`);
      }
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "Pencadangan gagal.");
      setCloudState(loadCloudBackupState());
    } finally {
      setCloudBackingUp(false);
      setCloudProgress(null);
    }
  };

  const openRestore = async () => {
    const next = !showRestore;
    setShowRestore(next);
    if (!next) return;
    setRestoreLoading(true);
    try {
      saveCloudBackupConfig(cloudConfig);
      setRestoreList(await listCloudBackups(cloudConfig));
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "Gagal membaca daftar cadangan cloud.");
      setRestoreList([]);
    } finally {
      setRestoreLoading(false);
    }
  };

  const confirmRestore = (pending: PendingCloudRestore) => runAction("Memulihkan", async () => {
    try {
      // Cloud restore is a recovery path: "merge" keeps extra local records, but
      // same-ID conflicts should still prefer the backup so partial/empty local
      // shells cannot block a complete cloud backup from coming back.
      const result = await restoreFromCloudManifest(cloudConfig, pending.item.name, { overwrite: true, onProgress: setCloudProgress });
      setRestorePending(null);
      setShowRestore(false);
      if (result.errors.length > 0) {
        console.warn("[DataManagement] cloud restore errors:", result.errors);
      }
      const restoredCount = result.added + result.overwritten;
      if (restoredCount === 0 && result.errors.length > 0) {
        throw new Error(`Pemulihan cloud gagal: ${result.errors[0]}`);
      }
      const errorNote = result.errors.length > 0 ? `，${result.errors.length} item bermasalah` : "";
      const errorDetails = result.errors.length > 0
        ? `\nDetail kesalahan: ${result.errors.slice(0, 3).join("；")}`
        : "";
      setRestartNotice({
        title: result.errors.length > 0 ? "Pemulihan sebagian selesai, silakan mulai ulang aplikasi sepenuhnya." : "Pemulihan selesai, silakan mulai ulang aplikasi sepenuhnya.",
        summary: `Dipulihkan dari cloud: Ditambahkan ${result.added} , ditimpa ${result.overwritten} , dilewati ${result.skipped}${errorNote}。${errorDetails}`,
      });
    } finally {
      setCloudProgress(null);
    }
  });

  const updateCloud = (patch: Partial<CloudBackupConfig>) => {
    setCloudConfig((prev) => {
      const next = { ...prev, ...patch };
      saveCloudBackupConfig(next);
      return next;
    });
  };

  const updateMediaMaintenance = (enabled: boolean) => {
    const next = saveMediaMaintenanceConfig({ enabled });
    setMediaConfig(next);
  };

  const moduleChipItems = useMemo<ModuleChipItem[]>(
    () => DATA_MODULES.map((module) => ({ id: module.id, label: module.label })),
    [],
  );
  const pendingImportItems = useMemo<ModuleChipItem[]>(
    () => pendingImport?.manifest.modules.map((module) => ({
      id: module.id,
      label: module.label,
      meta: `${module.records} item · ${formatBytes(module.bytes)}`,
    })) ?? [],
    [pendingImport],
  );
  const reloadStats = async () => {
    const nextSnapshot = await inspectData();
    setSnapshot(nextSnapshot);
    setPersisted(nextSnapshot.storage?.persisted ?? null);
  };

  useEffect(() => {
    setPersistSupported(typeof navigator !== "undefined" && Boolean(navigator.storage?.persist));
    void reloadStats().catch((error) => {
      onNotice?.("Gagal membaca statistik data.");
      console.warn("[DataManagement] inspect failed:", error);
    });
  }, [onNotice]);

  const runAction = async (label: string, action: () => Promise<string | void>) => {
    setBusy(label);
    try {
      const message = await action();
      if (message) onNotice?.(message);
      await reloadStats();
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "Operasi gagal, coba lagi nanti.");
      console.warn("[DataManagement] action failed:", error);
    } finally {
      setBusy(null);
    }
  };

  const handleExport = (moduleIds: DataModuleId[]) => {
    if (moduleIds.length === 0) {
      onNotice?.("Silakan pilih modul yang ingin diekspor.");
      return;
    }
    const labels = moduleIds.map(moduleLabel).join("、");
    setConfirmRequest({ type: "export", moduleIds, labels });
  };

  const executeExport = (moduleIds: DataModuleId[]) => runAction("Mengekspor", async () => {
    // 本地文件带上云服务连接信息：恢复后云备份直接是通的，不用再走一遍部署
    const { blob, manifest, warnings } = await createBackupBlob(moduleIds, { excludeMedia: cloudConfig.excludeMedia, includeCloudCredentials: true });
    const note = manifest.mediaExcluded ? "(tidak termasuk gambar/multimedia)" : "";
    // 导出侧不静默：数据库打不开 / 关键模块 0 记录必须当面告知，
    // 否则用户会带着一个"看起来成功、实际缺整库"的备份走（用户实报踩坑）
    const warnNote = warnings.length > 0 ? `⚠️ ${warnings.join("；")}` : "";
    if (isIOSBrowser() || isAndroidBrowser()) {
      setPendingExport({ blob, manifest });
      return `File cadangan telah dibuat: ${manifest.modules.length} modul, ${formatBytes(manifest.totalBytes)}${note} . Ketuk "Simpan file cadangan". ${warnNote}`;
    }
    await downloadBackupBlob(blob, manifest, { disableNativeShare: true });
    return `Diekspor ${manifest.modules.length} modul, ${formatBytes(manifest.totalBytes)}${note}。${warnNote}`;
  });

  const savePendingExport = async () => {
    if (!pendingExport || exportSaving) return;
    setExportSaving(true);
    try {
      const useNativeShare = isIOSBrowser();
      await downloadBackupBlob(pendingExport.blob, pendingExport.manifest, useNativeShare ? { nativeShareOnly: true } : { disableNativeShare: true });
      setPendingExport(null);
      onNotice?.(useNativeShare ? "Berbagi sistem dibuka, silakan pilih \"Simpan ke File\"." : "Unduhan file cadangan telah dimulai.");
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "Tidak dapat membuka berbagi sistem, coba lagi nanti.");
    } finally {
      setExportSaving(false);
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    await runAction("Membaca cadangan", async () => {
      const manifest = await readBackupManifest(file);
      setPendingImport({ file, manifest });
      setSelectedImportModules(manifest.modules.map((module) => module.id));
      return `Cadangan dibaca: ${manifest.modules.map((module) => module.label).join("、")}`;
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleImport = (overwrite = false) => {
    if (!pendingImport) {
      onNotice?.("Silakan pilih file cadangan terlebih dahulu.");
      return;
    }
    if (selectedImportModules.length === 0) {
      onNotice?.("Silakan pilih modul yang akan diimpor.");
      return;
    }
    const labels = selectedImportModules.map(moduleLabel).join("、");
    setConfirmRequest({ type: "import", moduleIds: selectedImportModules, labels, overwrite });
  };

  const executeImport = (moduleIds: DataModuleId[], overwrite = false) => runAction("Mengimpor", async () => {
    if (!pendingImport) return "Silakan pilih file cadangan terlebih dahulu.";
    const result: ImportResult = await importBackupBlob(pendingImport.file, moduleIds, { overwrite });
    const importedCount = result.added + result.overwritten;
    if (importedCount === 0 && result.errors.length > 0) {
      throw new Error(`Impor gagal: ${result.errors[0]}`);
    }
    setPendingImport(null);
    const summary = `Impor selesai: Ditambahkan ${result.added} , dilewati ${result.skipped} , ditimpa ${result.overwritten}`;
    const errorNote = result.errors.length > 0
      ? `，kesalahan ${result.errors.length} 个${result.errors[0] ? `\nKesalahan pertama: ${result.errors[0]}` : ""}`
      : "";
    setRestartNotice({ title: "Impor selesai, silakan mulai ulang aplikasi sepenuhnya", summary: `${summary}${errorNote}。` });
  });

  const handlePersist = () => runAction("Ajukan Perlindungan", async () => {
    if (!navigator.storage?.persist) return "Browser saat ini tidak mendukung pengajuan penyimpanan persisten.";
    const ok = await navigator.storage.persist();
    setPersisted(ok);
    return ok ? "Perlindungan persisten browser telah diaktifkan." : "Browser tidak memberikan perlindungan persisten, Anda dapat terus menggunakan cadangan file.";
  });

  const handlePersistToggle = (next: boolean) => {
    if (next) {
      void handlePersist();
      return;
    }
    void runAction("Perbarui Perlindungan", async () => "Browser tidak mengizinkan halaman web menutup perlindungan persisten secara aktif, silakan cabut atau hapus data situs di pengaturan situs web browser.");
  };

  const handleClearSelected = () => {
    if (selectedClearModules.length === 0) {
      onNotice?.("Silakan pilih modul yang akan dibersihkan.");
      return;
    }
    const labels = selectedClearModules.map(moduleLabel).join("、");
    setConfirmRequest({ type: "clear", moduleIds: selectedClearModules, labels });
  };

  const executeClearSelected = (moduleIds: DataModuleId[]) => runAction("Sedang membersihkan", async () => {
    const result = await clearModules(moduleIds);
    setSelectedClearModules([]);
    const errorNote = result.errors.length > 0 ? `，dan lainnya ${result.errors.length} kesalahan` : "";
    setRestartNotice({ title: "Pembersihan selesai, silakan mulai ulang aplikasi sepenuhnya", summary: `Dibersihkan ${result.removed} item ${errorNote}。` });
  });

  const executeMediaMaintenance = () => runAction("Sedang membersihkan media", async () => {
    const result = await runMediaMaintenance({ force: true });
    setMediaState(loadMediaMaintenanceState());
    return formatMediaMaintenanceResult(result);
  });

  const rescanStorageSpace = async (silent = false) => {
    if (spaceScanning) return;
    setSpaceScanning(true);
    if (!silent) setSpaceStats(null);
    try {
      const stats = await scanStorageSpace((detail) => setSpaceScanDetail(detail));
      setSpaceStats(stats);
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "Gagal memindai penggunaan penyimpanan.");
    } finally {
      setSpaceScanning(false);
      setSpaceScanDetail(null);
    }
  };

  const executeStorageClear = (categoryId: StorageCategoryId, label: string, keepDays?: number) => runAction("Sedang membersihkan ruang", async () => {
    const result = await clearStorageCategory(categoryId, { keepDays });
    // 清理完成后自动重扫，让列表反映真实占用（不清空已展示的列表，避免闪烁）
    void rescanStorageSpace(true);
    return `Telah membersihkan " ${label}」${result.cleared} item, membebaskan sekitar ${formatBytes(result.freedBytes)}。`;
  });

  const executeOrphanThemeCleanup = () => runAction("Sedang membersihkan aset yatim piatu", async () => {
    const result = await cleanupOrphanThemeAssets();
    setMediaState(loadMediaMaintenanceState());
    if (result.deletedAssets === 0) return "Tidak ditemukan materi tema yang dipastikan tidak direferensikan.";
    return `Dihapus ${result.deletedAssets} item materi tema yang belum direferensikan, diperkirakan membebaskan ${formatBytes(result.freedBytes)}。`;
  });

  const handleConfirmRequest = () => {
    if (!confirmRequest) return;
    const request = confirmRequest;
    setConfirmRequest(null);
    if (request.type === "export") {
      void executeExport(request.moduleIds);
      return;
    }
    if (request.type === "import") {
      void executeImport(request.moduleIds, request.overwrite);
      return;
    }
    if (request.type === "media-maintenance") {
      void executeMediaMaintenance();
      return;
    }
    if (request.type === "orphan-theme") {
      void executeOrphanThemeCleanup();
      return;
    }
    void executeClearSelected(request.moduleIds);
  };

  return (
    <div className="page-menu data-management-menu" style={{ padding: 0 }}>
      <div className="data-section">
        <DataSectionTitle>Module Breakdown</DataSectionTitle>
        <div className="menu-group">
          {snapshot?.modules.length ? (
            <div className="menu-item data-readonly-item data-pie-item">
              <ModulePieChart modules={snapshot.modules} totalBytes={snapshot.totalBytes} />
            </div>
          ) : (
            <div className="menu-item data-readonly-item">
              <DataSettingsIcon icon={Database} color={BINDING_ACCENTS.api} />
              <div className="menu-label-group">
                <span className="menu-label">Sedang menghitung</span>
                <span className="menu-desc">Sedang membaca penyimpanan lokal</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="data-section">
        <DataSectionTitle>Local Protection</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <DataSettingsIcon icon={ShieldCheck} color={persisted ? BINDING_ACCENTS.embedding : BINDING_ACCENTS.regex} />
            <div className="menu-label-group">
              <span className="menu-label">Perlindungan persisten browser</span>
              <span className="menu-desc">{persistSupported ? persisted ? "Sudah aktif; untuk menonaktifkan, buka pengaturan situs web browser untuk mencabut" : "Mengurangi kemungkinan pembersihan otomatis, tetapi tidak dapat menggantikan cadangan" : "Browser saat ini tidak mendukung pengajuan persisten, harapandalkan cadangan file"}</span>
            </div>
            <span className="menu-right">
              <Toggle checked={Boolean(persisted)} onChange={handlePersistToggle} disabled={!persistSupported || Boolean(busy && !persisted)} />
            </span>
          </div>
        </div>
      </div>

      <div className="data-section">
        <DataSectionTitle>Media Cleanup</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <DataSettingsIcon icon={Archive} color={CONTENT_APP_ACCENTS.moments} />
            <div className="menu-label-group">
              <span className="menu-label">Kompresi dan pembersihan otomatis gambar/file multimedia</span>
              <span className="menu-desc">Setelah diaktifkan, dijalankan maksimal sekali sehari: Mengompres gambar chat, Moments, Xiaohongshu lebih dari 4 hari; membersihkan gambar chat, gambar asli Moments/Xiaohongshu, dan musik lokal lebih dari 7 hari. Sumber daya tetap seperti wallpaper, ikon, dock, dan font tidak termasuk dalam pembersihan otomatis.</span>
            </div>
            <span className="menu-right">
              <Toggle checked={mediaConfig.enabled} onChange={updateMediaMaintenance} disabled={Boolean(busy)} />
            </span>
          </div>
          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">Status pembersihan</span>
              <span className="menu-desc">
                {mediaState.lastRunAt ? `Terakhir dijalankan: ${formatTime(mediaState.lastRunAt)}。` : "Belum dijalankan."}
                {mediaState.lastResult ? formatMediaMaintenanceResult(mediaState.lastResult) : ""}
                {mediaState.lastError ? ` Kesalahan terbaru: ${mediaState.lastError}` : ""}
              </span>
            </div>
          </div>
          <div className="data-menu-actions">
            <button
              type="button"
              className={`ui-btn ui-btn-primary ${busy === "媒体清理中" ? "is-busy" : ""}`}
              onClick={() => setConfirmRequest({ type: "media-maintenance" })}
              disabled={Boolean(busy)}
            >
              {busy === "媒体清理中" ? <><Loader2 size={16} className="animate-spin" /> Sedang berjalan…</> : <><Archive size={16} /> Jalankan sekarang</>}
            </button>
            <button
              type="button"
              className={`ui-btn ui-btn-outline ${busy === "孤儿素材清理中" ? "is-busy" : ""}`}
              onClick={() => setConfirmRequest({ type: "orphan-theme" })}
              disabled={Boolean(busy)}
            >
              {busy === "孤儿素材清理中" ? <><Loader2 size={16} className="animate-spin" /> Sedang membersihkan…</> : <><Trash2 size={16} /> Membersihkan materi tema yang belum direferensikan</>}
            </button>
          </div>
        </div>
      </div>

      <div className="data-section">
        <DataSectionTitle>Storage Space</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <DataSettingsIcon icon={HardDrive} color={BINDING_ACCENTS.api} />
            <div className="menu-label-group">
              <span className="menu-label">Penggunaan Ruang Penyimpanan</span>
              <span className="menu-desc">
                {spaceScanning
                  ? (spaceScanDetail ?? "Memindai…")
                  : spaceStats
                    ? `Total sekitar ${formatBytes(spaceStats.reduce((sum, item) => sum + item.bytes, 0))} , dikategorikan berdasarkan konten, dapat dibersihkan secara terpisah`
                    : "Statistik penggunaan berdasarkan kategori seperti gambar, suara, musik, bersihkan dengan jelas"}
              </span>
            </div>
            <div className="menu-right data-inline-actions">
              <button
                type="button"
                className="ui-btn ui-btn-outline py-1 px-3 ts-12"
                onClick={() => void rescanStorageSpace()}
                disabled={spaceScanning || Boolean(busy)}
              >
                {spaceScanning ? <Loader2 size={14} className="animate-spin" /> : spaceStats ? "Pindai Ulang" : "Pindai Penggunaan"}
              </button>
            </div>
          </div>
          {spaceStats?.map((stat) => (
            <div key={stat.id} className="menu-item data-readonly-item">
              <div className="menu-label-group">
                <span className="menu-label">
                  {stat.label} · {formatBytes(stat.bytes)}{stat.count > 0 ? `（${stat.count} item)` : ""}
                </span>
                <span className="menu-desc">{stat.description}</span>
              </div>
              <div className="menu-right data-inline-actions">
                <button
                  type="button"
                  className="ui-btn ui-btn-outline py-1 px-3 ts-12"
                  onClick={() => {
                    setSpaceClearRange(30);
                    setSpaceClearPending(stat);
                  }}
                  disabled={Boolean(busy) || spaceScanning || (stat.bytes === 0 && stat.count === 0)}
                >
                  membersihkan
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="data-section">
        <DataSectionTitle>Export & Import</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">Ekspor Lokal · Tanpa Gambar/Multimdia</span>
              <span className="menu-desc">Hanya berlaku untuk [File Cadangan Ekspor Lokal]: Menghapus wallpaper, gambar chat, gambar momen, dan file besar lainnya (mempertahankan avatar karakter), membuat file lebih kecil dan ekspor lebih lancar. Cadangan cloud sudah mendukung unggahan terpecah, yang akan mencadangkan gambar secara lengkap dan tidak terpengaruh oleh sakelar ini.</span>
            </div>
            <span className="menu-right">
              <Toggle checked={cloudConfig.excludeMedia} onChange={(checked) => updateCloud({ excludeMedia: checked })} />
            </span>
          </div>
          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">Modul Ekspor</span>
              <span className="menu-desc">Dipilih {selectedExportModules.length} / {DATA_MODULES.length} modul</span>
            </div>
            <div className="menu-right data-inline-actions">
              <button type="button" className="ui-btn ui-btn-outline py-1 px-3 ts-12" onClick={() => setSelectedExportModules(ALL_MODULE_IDS)}>
                Pilih semua
              </button>
              <button type="button" className="ui-btn ui-btn-outline py-1 px-3 ts-12" onClick={() => setSelectedExportModules(getLightModuleIds())}>
                Ringan
              </button>
            </div>
          </div>
          <div className="data-chip-panel">
            <ModuleChipSelector
              items={moduleChipItems}
              selectedIds={selectedExportModules}
              onChange={setSelectedExportModules}
              ariaLabel="Pilih Modul Ekspor"
            />
          </div>
          <div className="data-menu-actions">
            <button type="button" className={`ui-btn ui-btn-primary ${busy === "导出中" ? "is-busy" : ""}`} onClick={() => handleExport(selectedExportModules)} disabled={Boolean(busy)}>
              {busy === "导出中" ? <><Loader2 size={16} className="animate-spin" /> Mengekspor…</> : <><Download size={16} /> Ekspor Cadangan</>}
            </button>
            <button type="button" className={`ui-btn ui-btn-outline ${busy === "读取备份" ? "is-busy" : ""}`} onClick={() => fileInputRef.current?.click()} disabled={Boolean(busy)}>
              {busy === "读取备份" ? <><Loader2 size={16} className="animate-spin" /> Membaca…</> : <><Upload size={16} /> Impor Cadangan</>}
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".aiphone,.zip,application/zip"
            className="hidden"
            onChange={(event) => void handleFileSelected(event.target.files?.[0])}
          />
        </div>
      </div>

      <div className="data-section">
        <DataSectionTitle>Cloud Backup</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <DataSettingsIcon icon={CloudUpload} color={BINDING_ACCENTS.api} />
            <div className="menu-label-group">
              <span className="menu-label">Cadangkan ke Supabase Anda</span>
              <span className="menu-desc">Cadangan & Pemulihan Cloud</span>
            </div>
          </div>

          <div className="data-cloud-form">
            <div className="flex items-center gap-3">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${isCloudBackupConfigured(cloudConfig) ? "bg-green-500" : "bg-black/20"}`} />
              <span className="menu-label flex-1">{isCloudBackupConfigured(cloudConfig) ? "Sudah dideploy" : "Belum dideploy"}</span>
              <button
                type="button"
                className="ui-btn ui-btn-outline shrink-0 py-1 px-3 ts-12"
                onClick={() => window.dispatchEvent(new CustomEvent("settings-navigate", { detail: { page: "cloud" } }))}
              >
                {isCloudBackupConfigured(cloudConfig) ? "Deploy ulang" : "Pergi deploy"}
              </button>
            </div>

            <div className="data-cloud-actions">
              <button
                type="button"
                className={`ui-btn ui-btn-primary ${cloudBackingUp ? "is-busy" : ""}`}
                onClick={() => void runBackupNow()}
                disabled={cloudBackingUp || !isCloudBackupConfigured(cloudConfig)}
              >
                {cloudBackingUp ? <><Loader2 size={16} className="animate-spin" /> Mencadangkan…</> : <><CloudUpload size={16} /> Cadangkan Sekarang</>}
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-outline"
                onClick={() => void openRestore()}
                disabled={cloudBackingUp || !isCloudBackupConfigured(cloudConfig)}
              >
                <CloudDownload size={16} /> {showRestore ? "Tutup" : "Pemulihan Cloud"}
              </button>
            </div>

            {cloudBackingUp && cloudProgress && (
              <div className="data-cloud-progress" role="status">
                <div className="data-cloud-progress-track">
                  <div className="data-cloud-progress-fill" style={{ width: `${Math.min(100, Math.round(cloudProgress.percent))}%` }} />
                </div>
                <span className="data-cloud-progress-text">{cloudProgress.detail} · {Math.round(cloudProgress.percent)}%</span>
              </div>
            )}

            {cloudState.lastCreatedAt && (
              <div className="data-cloud-status">
                Cadangan Terakhir:{" "}{formatTime(cloudState.lastCreatedAt)}
                {typeof cloudState.lastTotalBytes === "number" ? ` · ${formatBytes(cloudState.lastTotalBytes)}` : ""}
                {cloudState.lastResult === "anomaly" ? " · ⚠️ Menunggu tinjauan (data secara tidak normal menjadi lebih kecil)" : ""}
                {cloudState.lastResult === "skipped" ? " · Tidak ada perubahan, dilewati" : ""}
              </div>
            )}
            {cloudState.lastResult === "error" && cloudState.lastError && (
              <div className="data-cloud-result is-err" role="status">
                Cadangan cloud terakhir gagal:{" "}{cloudState.lastError}
              </div>
            )}

            {showRestore && (
              <div className="data-cloud-restore">
                <div className="data-cloud-status">Pemulihan akan menggabungkan penulisan: ID yang sama didasarkan pada cloud, data tambahan perangkat lokal akan disimpan.</div>
                {busy === "恢复中" ? (
                  <div className="data-cloud-progress" role="status">
                    <div className="data-cloud-progress-track">
                      <div className="data-cloud-progress-fill" style={{ width: `${Math.min(100, Math.round(cloudProgress?.percent ?? 0))}%` }} />
                    </div>
                    <span className="data-cloud-progress-text">
                      {cloudProgress ? `${cloudProgress.detail} · ${Math.round(cloudProgress.percent)}%` : "Memulihkan dari cloud, mohon tunggu…"}
                    </span>
                  </div>
                ) : restoreLoading ? (
                  <div className="data-cloud-status"><Loader2 size={14} className="animate-spin" /> Membaca cadangan cloud…</div>
                ) : restoreList.length === 0 ? (
                  <div className="data-cloud-status">Belum ada cadangan di cloud.</div>
                ) : (
                  <ul className="data-cloud-restore-list">
                    {restoreList.map((item) => (
                      <li key={item.name} className="data-cloud-restore-item">
                        <div className="menu-label-group">
                          <span className="menu-label">
                            {formatTime(item.createdAt)}{item.error ? " · Daftar rusak" : item.quarantine ? " · Menunggu tinjauan" : ""}
                          </span>
                          <span className="menu-desc">
                            {item.error ?? `${formatBytes(item.totalBytes)} · ${item.totalRecords} item`}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="ui-btn ui-btn-outline py-1 px-3 ts-12"
                          onClick={() => setRestorePending({ item })}
                          disabled={Boolean(busy) || Boolean(item.error)}
                        >
                          Pulihkan
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">Cadgangan Otomatis</span>
              <span className="menu-desc">Setelah diaktifkan, cadangkan secara senyap di latar belakang pada interval tertentu.</span>
            </div>
            <span className="menu-right">
              <Toggle
                checked={cloudConfig.enabled}
                onChange={(checked) => updateCloud({ enabled: checked })}
                disabled={!isCloudBackupConfigured(cloudConfig)}
              />
            </span>
          </div>

          <div className="data-cloud-options">
            <label className="data-cloud-field">
              <span className="menu-desc ml-1">Interval Cadangan</span>
              <Select
                value={String(cloudConfig.intervalHours)}
                onChange={(e) => updateCloud({ intervalHours: Number(e.target.value) })}
                disabled={!cloudConfig.enabled}
              >
                <option value="0.5">Setiap 30 menit</option>
                <option value="1">Setiap jam</option>
                <option value="6">Setiap 6 jam</option>
                <option value="12">Setiap 12 jam</option>
                <option value="24">Setiap hari</option>
              </Select>
            </label>
            <label className="data-cloud-field">
              <span className="menu-desc ml-1">Simpan salinan</span>
              <Select
                value={String(cloudConfig.keepCount)}
                onChange={(e) => updateCloud({ keepCount: Number(e.target.value) })}
                disabled={!cloudConfig.enabled}
              >
                <option value="2">2 salinan</option>
                <option value="3">3 salinan</option>
              </Select>
            </label>
          </div>
        </div>
      </div>

      {spaceClearPending && (
        <div className="modal-overlay" data-ui="modal" onClick={() => { if (!busy) setSpaceClearPending(null); }}>
          <div className="modal-dialog data-import-modal" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">membersihkan{" "}{spaceClearPending.label}</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p className="menu-desc" style={{ marginBottom: 12 }}>
                Penggunaan saat ini {formatBytes(spaceClearPending.bytes)}（{spaceClearPending.count} item).{" "}{spaceClearPending.description}
              </p>
              {spaceClearPending.supportsKeepDays ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {[
                    { value: 30, label: "Bersihkan konten dari 30 hari lalu", note: "Simpan 30 hari terakhir" },
                    { value: 7, label: "Bersihkan konten dari 7 hari lalu", note: "Simpan 7 hari terakhir" },
                    { value: 0, label: "Bersihkan semua", note: "Semua konten jenis ini akan dihapus" },
                  ].map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`ui-btn ${spaceClearRange === option.value ? "ui-btn-primary" : "ui-btn-outline"}`}
                      style={{ width: "100%", justifyContent: "space-between", whiteSpace: "nowrap" }}
                      onClick={() => setSpaceClearRange(option.value)}
                    >
                      <span>{option.label}</span>
                      <span className="ts-12" style={{ opacity: 0.7 }}>{option.note}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="menu-desc">Kategori ini akan dibersihkan secara keseluruhan. Disarankan untuk membuat cadangan terlebih dahulu.</p>
              )}
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                type="button"
                className="ui-btn ui-btn-danger"
                style={{ width: "100%", whiteSpace: "nowrap" }}
                onClick={() => {
                  const stat = spaceClearPending;
                  setSpaceClearPending(null);
                  void executeStorageClear(stat.id, stat.label, stat.supportsKeepDays ? spaceClearRange : undefined);
                }}
                disabled={Boolean(busy)}
              >
                <Trash2 size={16} /> Konfirmasi pembersihan
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => setSpaceClearPending(null)} disabled={Boolean(busy)}>Batal</button>
            </div>
          </div>
        </div>
      )}

      {pendingExport && (
        <div className="modal-overlay" data-ui="modal" onClick={() => { if (!exportSaving) setPendingExport(null); }}>
          <div className="modal-dialog data-import-modal" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">Simpan file cadangan</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p className="menu-desc" style={{ marginBottom: 12 }}>
                {pendingExport.manifest.modules.length} modul · {formatBytes(pendingExport.manifest.totalBytes)}
                {pendingExport.manifest.mediaExcluded ? " · Tidak termasuk gambar/multimedia" : ""}
              </p>
              <p className="menu-desc">
                {isIOSBrowser()
                  ? "iOS perlu menyimpan file cadangan dari panel bagikan sistem. Silakan klik tombol di bawah, lalu pilih \"Simpan ke File\"."
                  : "File cadangan sudah siap. Silakan klik tombol di bawah untuk mengunduh file."}
              </p>
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button type="button" className="ui-btn ui-btn-primary" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => void savePendingExport()} disabled={exportSaving}>
                {exportSaving
                  ? <><Loader2 size={16} className="animate-spin" /> {isIOSBrowser() ? "Membuka…" : "Mengunduh…"}</>
                  : isIOSBrowser()
                    ? <><Share2 size={16} /> Bagikan/Simpan file</>
                    : <><Download size={16} /> Unduh file cadangan</>}
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => setPendingExport(null)} disabled={exportSaving}>Batal</button>
            </div>
          </div>
        </div>
      )}

      {pendingImport && (
        <div className="modal-overlay" data-ui="modal" onClick={() => { if (!busy) setPendingImport(null); }}>
          <div className="modal-dialog data-import-modal" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">Impor Cadangan</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p className="menu-desc" style={{ marginBottom: 12 }}>
                {formatTime(pendingImport.manifest.createdAt)} · {formatBytes(pendingImport.manifest.totalBytes)}
                {pendingImport.manifest.mediaExcluded ? " · Tidak termasuk gambar" : ""}
              </p>
              <div className="data-inline-actions" style={{ marginBottom: 10 }}>
                <span className="menu-desc" style={{ marginRight: "auto" }}>Pilih modul untuk diimpor ({" "}{selectedImportModules.length} / {pendingImportItems.length}）</span>
                <button type="button" className="ui-btn ui-btn-outline py-1 px-3 ts-12" onClick={() => setSelectedImportModules(pendingImportItems.map((item) => item.id))}>Pilih semua</button>
                <button type="button" className="ui-btn ui-btn-outline py-1 px-3 ts-12" onClick={() => setSelectedImportModules([])}>Jernih</button>
              </div>
              <div className="data-chip-panel">
                <ModuleChipSelector
                  items={pendingImportItems}
                  selectedIds={selectedImportModules}
                  onChange={setSelectedImportModules}
                  ariaLabel="Pilih modul impor"
                />
              </div>
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button type="button" className="ui-btn ui-btn-primary" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => handleImport(false)} disabled={Boolean(busy)}>
                {busy === "导入中" ? <Loader2 size={16} className="animate-spin" /> : null} Impor gabungan
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => handleImport(true)} disabled={Boolean(busy)}>
                {busy === "导入中" ? <Loader2 size={16} className="animate-spin" /> : null} Impor timpa
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => setPendingImport(null)} disabled={Boolean(busy)}>Batal</button>
            </div>
          </div>
        </div>
      )}

      <div className="data-section data-cleanup-section">
        <DataSectionTitle>Module Cleanup</DataSectionTitle>
        <div className="data-danger-alert" role="note" aria-label="Peringatan operasi berbahaya">
          <span className="data-danger-icon" aria-hidden="true">
            <AlertTriangle size={17} strokeWidth={2.1} />
          </span>
          <div className="data-danger-copy">
            <span>Operasi berbahaya</span>
            <p>Pembersihan akan menghapus data lokal dari modul yang dipilih. Harap ekspor cadangan sebelum eksekusi, penghapusan yang tidak sengaja hanya dapat dipulihkan melalui file cadangan.</p>
          </div>
        </div>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <DataSettingsIcon icon={Trash2} color="#E5484D" />
            <div className="menu-label-group">
              <span className="menu-label">Bersihkan modul</span>
              <span className="menu-desc">Dipilih {selectedClearModules.length} / {DATA_MODULES.length} modul, akan mencoba membuat cadangan sebelum membersihkan</span>
            </div>
            <div className="menu-right data-inline-actions">
              <button type="button" className="ui-btn ui-btn-outline py-1 px-3 ts-12" onClick={() => setSelectedClearModules([])}>
                Jernih
              </button>
            </div>
          </div>
          <div className="data-chip-panel">
            <ModuleChipSelector
              items={moduleChipItems}
              selectedIds={selectedClearModules}
              onChange={setSelectedClearModules}
              ariaLabel="Pilih modul untuk dibersihkan"
            />
          </div>
          <div className="data-menu-actions data-menu-actions-single">
            <button type="button" className="ui-btn ui-btn-danger" onClick={handleClearSelected} disabled={Boolean(busy)}>
              <Trash2 size={16} /> Bersihkan modul yang dipilih
            </button>
          </div>
        </div>
      </div>

      {confirmRequest && (
        <ConfirmDialog
          title={
            confirmRequest.type === "export"
              ? "Konfirmasi ekspor cadangan?"
              : confirmRequest.type === "import"
                ? confirmRequest.overwrite ? "Konfirmasi impor timpa?" : "Konfirmasi impor gabungan?"
                : confirmRequest.type === "media-maintenance"
                  ? "Yakin ingin segera membersihkan media?"
                  : confirmRequest.type === "orphan-theme"
                    ? "Yakin ingin membersihkan materi tema yang tidak digunakan?"
                    : "Yakin ingin membersihkan modul?"
          }
          message={
            confirmRequest.type === "export"
              ? `Modul berikut akan diekspor: ${confirmRequest.labels} . Lanjutkan?`
              : confirmRequest.type === "import"
                ? confirmRequest.overwrite
                  ? `Impor timpa akan mengganti modul yang dipilih dengan data cadangan: ${confirmRequest.labels} . Disarankan untuk mencadangkan data saat ini terlebih dahulu. Lanjutkan?`
                  : `Modul berikut akan digabungkan dan diimpor: ${confirmRequest.labels} . Data berbentuk daftar akan digabungkan dengan deduplikasi berdasarkan ID, dan item dengan ID yang sama akan menggunakan data cadangan. Lanjutkan?`
                : confirmRequest.type === "media-maintenance"
                  ? "Media dinamis kedaluwarsa akan dikompresi/dibersihkan sesuai aturan: gambar di atas 4 hari akan dikompresi, gambar obrolan, gambar nyata Moments/Xiaohongshu, serta musik lokal di atas 7 hari akan dibersihkan, beserta materi tema lama yang dipastikan tidak terpakai. Sumber daya permanen yang masih digunakan seperti wallpaper, ikon, dock, dan font tidak akan dihapus. Lanjutkan?"
                  : confirmRequest.type === "orphan-theme"
                    ? "Akan memindai materi tema yang masih digunakan, dan hanya menghapus gambar lama, font lama, dock lama, kulit ikon lama, dan materi lain yang dipastikan tidak terpakai. Lanjutkan?"
                    : `Bersihkan ${confirmRequest.labels} Akan menghapus data terkait. Disarankan untuk membuat cadangan terlebih dahulu. Lanjutkan?`
          }
          icon={confirmRequest.type === "export" ? Download : confirmRequest.type === "import" ? Upload : confirmRequest.type === "media-maintenance" ? Archive : AlertTriangle}
          variant={confirmRequest.type === "clear" || confirmRequest.type === "media-maintenance" || confirmRequest.type === "orphan-theme" || (confirmRequest.type === "import" && confirmRequest.overwrite) ? "danger" : "action"}
          confirmLabel={
            confirmRequest.type === "export"
              ? "Konfirmasi Ekspor"
              : confirmRequest.type === "import"
                ? confirmRequest.overwrite ? "Konfirmasi Timpa" : "Konfirmasi Impor"
                : confirmRequest.type === "media-maintenance"
                  ? "Jalankan sekarang"
                  : "Konfirmasi pembersihan"
          }
          onConfirm={handleConfirmRequest}
          onCancel={() => setConfirmRequest(null)}
        />
      )}

      {restorePending && (
        <ConfirmDialog
          title="Yakin ingin memulihkan dari cloud?"
          message={`Akan ${formatTime(restorePending.item.createdAt)} menggabungkan cadangan cloud ini ke data perangkat; data yang tidak ada di perangkat akan ditambahkan, data dengan ID yang sama akan menggunakan data cloud, dan data tambahan di perangkat akan tetap disimpan. Disarankan untuk melakukan "Cadangkan Sekarang" untuk data saat ini terlebih dahulu. Lanjutkan?`}
          icon={CloudDownload}
          variant="action"
          confirmLabel="Konfirmasi Pemulihan"
          onConfirm={() => { const pending = restorePending; setRestorePending(null); if (pending) void confirmRestore(pending); }}
          onCancel={() => setRestorePending(null)}
        />
      )}

      {/* 不给遮罩挂 onClick：这条必须让用户显式选一个，误触关掉就等于没提示过。 */}
      {restartNotice && (
        <div className="modal-overlay" data-ui="modal">
          <div className="modal-dialog" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <div className="ui-icon-circle"><RotateCcw size={20} /></div>
              <h3 className="modal-title">{restartNotice.title}</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p style={{ whiteSpace: "pre-line" }}>{buildRestartMessage(restartNotice.summary)}</p>
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                type="button"
                className="ui-btn ui-btn-primary"
                style={{ width: "100%", whiteSpace: "nowrap" }}
                onClick={() => window.location.reload()}
              >
                <RotateCcw size={16} /> Mulai Ulang Sekarang
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
