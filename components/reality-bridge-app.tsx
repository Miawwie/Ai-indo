"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";

import { loadCharacters } from "@/lib/character-storage";
import { CLOUD_BACKUP_BUCKET, normalizeBackupUrl } from "@/lib/cloud-backup/config";
import { pollRealityBridgeNow, REALITY_BRIDGE_FEED_UPDATED_EVENT } from "@/components/reality-bridge-scheduler";
import {
  bridgeConnection,
  clearBridgeFeed,
  getBridgeRuleLastRunAt,
  loadBridgeDataItems,
  loadBridgeFeed,
  loadBridgeRules,
  loadBridgeSettings,
  loadBridgeShortcutActions,
  saveShortcutEmailReady,
  loadScreenChatSettings,
  parseBridgeActionParameterSchema,
  readBridgeStateSnapshot,
  sanitizeBridgeDataKey,
  saveBridgeDataItems,
  saveBridgeRules,
  saveBridgeSettings,
  saveBridgeShortcutActions,
  saveScreenChatSettings,
  type BridgeDataItem,
  type BridgeShortcutAction,
  type ScreenChatSettings,
} from "@/lib/reality-bridge/storage";
import type { BridgeRule } from "@/lib/reality-bridge/types";
import { createShortcutCommand, loadRecentShortcutCommands, type ShortcutCommand } from "@/lib/shortcut-command-client";
import { enableOfflinePush, isShellEnvironment } from "@/lib/push-client";
import {
  isPersonalPushCloudActive,
  isPersonalScreenChatCloudReady,
  personalPushFetch,
} from "@/lib/personal-push-cloud";
import { isValidShortcutEmailAddress, shortcutEmailSubjectTag } from "@/lib/shortcut-email";

type TabId = "main" | "history";

type ShortcutEmailStatus = {
  providerConfigured: boolean;
  senderAddress: string;
  recipient: string;
  verified: boolean;
  verificationExpiresAt?: string;
};

function newRule(): BridgeRule {
  return {
    id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    matchType: "",
    enabled: true,
    process: { mode: "raw", template: "", prompt: "" },
    actions: {},
    createdAt: new Date().toISOString(),
  };
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

const SHORTCUT_PARAMETER_SCHEMAS = {
  none: "{}",
  text: JSON.stringify({
    type: "object",
    properties: {
      content: { type: "string", description: "Konten yang akan diproses oleh Pintasan" },
    },
    required: ["content"],
  }, null, 2),
  wait: JSON.stringify({
    type: "object",
    properties: {
      waitSeconds: { type: "number", description: "Berapa detik menunggu setelah membuka APP target, default 2", minimum: 0, maximum: 10 },
    },
  }, null, 2),
} as const;

/* 参数清单 ↔ JSON Schema 互转：用户只填参数行，Schema 自动生成 */
type ShortcutParamRow = { key: string; type: "string" | "number"; description: string };

function parseShortcutParamRows(schemaText: string): ShortcutParamRow[] | null {
  try {
    const parsed = JSON.parse(schemaText || "{}") as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const props = (parsed as { properties?: unknown }).properties;
    if (props === undefined) return [];
    if (!props || typeof props !== "object" || Array.isArray(props)) return null;
    const rows: ShortcutParamRow[] = [];
    for (const [key, def] of Object.entries(props as Record<string, unknown>)) {
      if (!def || typeof def !== "object" || Array.isArray(def)) return null;
      const type = String((def as { type?: unknown }).type ?? "string");
      if (type !== "string" && type !== "number" && type !== "integer") return null;
      rows.push({
        key,
        type: type === "integer" ? "number" : type as ShortcutParamRow["type"],
        description: String((def as { description?: unknown }).description ?? ""),
      });
    }
    return rows;
  } catch {
    return null;
  }
}

function buildShortcutParamSchema(rows: ShortcutParamRow[]): string {
  const clean = rows.filter(row => row.key.trim());
  if (clean.length === 0) return "{}";
  const properties: Record<string, unknown> = {};
  for (const row of clean) {
    properties[row.key.trim()] = {
      type: row.type,
      ...(row.description.trim() ? { description: row.description.trim() } : {}),
    };
  }
  return JSON.stringify({ type: "object", properties, required: clean.map(row => row.key.trim()) }, null, 2);
}

function newDataItem(): BridgeDataItem {
  return {
    id: `data_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    key: "",
    description: "",
    createdAt: new Date().toISOString(),
  };
}

function newShortcutAction(): BridgeShortcutAction {
  return {
    id: `shortcut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    shortcutName: "",
    description: "",
    parameterSchema: SHORTCUT_PARAMETER_SCHEMAS.none,
    resultMode: "none",
    deliveryMode: "push",
    expiresInSeconds: 120,
    enabled: true,
    createdAt: new Date().toISOString(),
  };
}

function shortcutStatusLabel(status: ShortcutCommand["status"]): string {
  if (status === "pending") return "Menunggu eksekusi";
  if (status === "claimed") return "Sedang dieksekusi";
  if (status === "succeeded") return "Selesai";
  if (status === "failed") return "Gagal";
  if (status === "expired") return "Kedaluwarsa";
  return "Dibatalkan";
}

function fmtHM(ms: number): string {
  const d = new Date(ms);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

const FREQ_OPTIONS = [
  { value: 15, label: "15 detik" },
  { value: 20, label: "20 detik" },
  { value: 30, label: "30 detik" },
  { value: 60, label: "1 menit" },
  { value: 300, label: "5 menit" },
] as const;

/* 细线图标（与参考风格一致的 stroke 图形） */
const RB_SVG = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const RB_ICON_PHONE = <svg {...RB_SVG}><rect x="7" y="2" width="10" height="20" rx="2.5" /><path d="M11 18h2" /></svg>;
const RB_ICON_CHAT = <svg {...RB_SVG}><path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z" /></svg>;
const RB_ICON_BOOK = <svg {...RB_SVG}><path d="M4 19V5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z" /><path d="M9 7h6" /></svg>;
const RB_ICON_CALENDAR = <svg {...RB_SVG}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
const RB_ICON_BELL = <svg {...RB_SVG}><path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>;
const RB_ICON_CARD = <svg {...RB_SVG}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3 10h18" /></svg>;
const RB_ICON_BROADCAST = <svg {...RB_SVG}><circle cx="12" cy="12" r="2" /><path d="M7.5 7.5a6.5 6.5 0 0 0 0 9M16.5 7.5a6.5 6.5 0 0 1 0 9" /></svg>;
const RB_ICON_INBOX = <svg {...RB_SVG}><path d="M3 13h5l2 3h4l2-3h5" /><path d="M5 5h14l2 8v6H3v-6z" /></svg>;
const RB_ICON_GEAR = <svg {...RB_SVG}><circle cx="12" cy="12" r="3" /><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /></svg>;
const RB_ICON_HISTORY = <svg {...RB_SVG}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></svg>;
const RB_ICON_REFRESH = <svg {...RB_SVG}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>;
const RB_ICON_CHEVRON = <svg {...RB_SVG}><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>;
const RB_ICON_DOTS = <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg>;
const RB_ICON_ARROW = <svg {...RB_SVG}><path d="M9.5 5.5 16 12l-6.5 6.5" /></svg>;
const RB_ICON_TRASH = <svg {...RB_SVG}><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M10 11v6M14 11v6" /></svg>;
const RB_ICON_CROSS = <svg {...RB_SVG}><path d="M6 6l12 12M18 6 6 18" /></svg>;
const RB_ICON_CLOCK = <svg {...RB_SVG}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
const RB_ICON_CHECK = <svg {...RB_SVG}><path d="M4.5 12.5 10 18 19.5 6.5" /></svg>;

const WIZ_STEP_NAMES = ["Hubungkan Saluran", "Buat Pintasan", "Pilih Sinyal", "Proses Konten", "Tentukan Aksi", "Uji dan Simpan"] as const;
const SWIZ_STEP_NAMES = ["Hubungkan Saluran", "Apa aksinya", "Metode pemicu", "Parameter dan Hasil", "Buat Pintasan", "Uji dan Simpan"] as const;
const DWIZ_STEP_NAMES = ["Hubungkan Saluran", "Apa item datanya?", "Buat Pintasan Unggah", "Uji dan Simpan"] as const;
const SCREEN_WIZ_STEP_NAMES = ["Hubungkan Cloud Pribadi", "Pilih peran", "Buat Pintasan", "Konfirmasi & Aktifkan"] as const;
const SCREEN_CHAT_SHORTCUT_URL = "https://www.icloud.com/shortcuts/d0ce177469a34aceb4c44b6eb14baae0";

function ruleIcon(rule: BridgeRule) {
  const a = rule.actions ?? {};
  if (a.chat) return RB_ICON_CHAT;
  if (a.card) return RB_ICON_CARD;
  if (a.memory || a.timeline) return RB_ICON_BOOK;
  if (a.calendar) return RB_ICON_CALENDAR;
  if (a.notify) return RB_ICON_BELL;
  if (a.outbox) return RB_ICON_PHONE;
  if (a.broadcast) return RB_ICON_BROADCAST;
  return RB_ICON_INBOX;
}

export function RealityBridgeApp({ onClose, onNotice }: {
  onClose: () => void;
  onNotice?: (text: string) => void;
}) {
  const [tab, setTab] = useState<TabId>("main");
  const [settings, setSettings] = useState(() => loadBridgeSettings());
  const [rules, setRules] = useState<BridgeRule[]>(() => loadBridgeRules());
  const [feed, setFeed] = useState(() => loadBridgeFeed());
  const [editing, setEditing] = useState<BridgeRule | null>(null);
  const [dataItems, setDataItems] = useState<BridgeDataItem[]>(() => loadBridgeDataItems());
  const [editingItem, setEditingItem] = useState<BridgeDataItem | null>(null);
  const [shortcutActions, setShortcutActions] = useState<BridgeShortcutAction[]>(() => loadBridgeShortcutActions());
  const [editingShortcut, setEditingShortcut] = useState<BridgeShortcutAction | null>(null);
  const [recentCommands, setRecentCommands] = useState<ShortcutCommand[]>([]);
  const [testingShortcut, setTestingShortcut] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // 换一个动作/重新打开向导时清掉上次的测试结果
  useEffect(() => { setTestResult(null); }, [editingShortcut?.id]);
  const [shortcutEmailStatus, setShortcutEmailStatus] = useState<ShortcutEmailStatus | null>(null);
  const [shortcutEmailInput, setShortcutEmailInput] = useState("");
  const [shortcutEmailCode, setShortcutEmailCode] = useState("");
  const [shortcutEmailBusy, setShortcutEmailBusy] = useState<"send" | "verify" | "remove" | null>(null);
  const [copiedText, setCopiedText] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [bridgeToken, setBridgeToken] = useState("");
  const [closing, setClosing] = useState(false);
  const [spinTurns, setSpinTurns] = useState(0);
  const [mainSec, setMainSec] = useState<"rules" | "shortcuts" | "queries" | "screen">("rules");
  const [screenChat, setScreenChat] = useState<ScreenChatSettings>(() => loadScreenChatSettings());
  const [editingScreenChat, setEditingScreenChat] = useState<ScreenChatSettings | null>(null);
  const [histSec, setHistSec] = useState<"feed" | "commands">("feed");
  const [confirmClear, setConfirmClear] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [wizStep, setWizStep] = useState(1);
  const [wizMax, setWizMax] = useState(1);
  const [swizStep, setSwizStep] = useState(1);
  const [swizMax, setSwizMax] = useState(1);
  const [paramRows, setParamRows] = useState<ShortcutParamRow[]>([]);
  const [paramAdvanced, setParamAdvanced] = useState(false);
  const [dwizStep, setDwizStep] = useState(1);
  const [dwizMax, setDwizMax] = useState(1);
  const [screenWizStep, setScreenWizStep] = useState(1);
  const [screenWizMax, setScreenWizMax] = useState(1);
  const [dataSnapshot, setDataSnapshot] = useState<{ text: string; updatedAt?: string } | "none" | null>(null);
  const [dataSnapshotBusy, setDataSnapshotBusy] = useState(false);
  const characters = useMemo(() => loadCharacters().map(c => ({ id: c.id, name: c.name })), []);
  const charName = useCallback((id?: string) => characters.find(c => c.id === id)?.name ?? "Karakter", [characters]);
  const { config, ready } = bridgeConnection();

  useEffect(() => {
    const refresh = () => setFeed(loadBridgeFeed());
    window.addEventListener(REALITY_BRIDGE_FEED_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(REALITY_BRIDGE_FEED_UPDATED_EVENT, refresh);
  }, []);


  useEffect(() => {
    if (tab !== "history") return;
    let cancelled = false;
    void loadRecentShortcutCommands(8)
      .then(commands => { if (!cancelled) setRecentCommands(commands); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [tab]);

  const refreshShortcutEmailStatus = useCallback(async () => {
    const response = await fetch("/api/push/shortcut-email", { credentials: "include", cache: "no-store" });
    const data = await response.json().catch(() => ({})) as ShortcutEmailStatus & { ok?: boolean; error?: string };
    if (!response.ok || data.ok === false) throw new Error(data.error || "Gagal membaca status email.");
    setShortcutEmailStatus(data);
    setShortcutEmailInput(data.recipient || "");
    // 离线目录要同步知道邮件通道能不能用（提示词组装是同步的，取不了接口）
    saveShortcutEmailReady(data.providerConfigured === true && data.verified === true);
  }, []);

  /* 快捷动作向导选了邮件模式时，拉取邮箱验证状态 */
  const editingShortcutDelivery = editingShortcut?.deliveryMode;
  useEffect(() => {
    if (editingShortcutDelivery === "email") void refreshShortcutEmailStatus().catch(() => undefined);
  }, [editingShortcutDelivery, refreshShortcutEmailStatus]);

  /* 已经登记过邮件送达的动作：进页面就刷一次状态，把离线目录的就绪缓存校准。
     只在"有邮件动作"时打这个接口，没用邮件的用户不会平白多一次请求。 */
  const hasEnabledEmailAction = shortcutActions.some(item => item.enabled && item.deliveryMode === "email");
  useEffect(() => {
    if (!hasEnabledEmailAction) {
      saveShortcutEmailReady(false);
      return;
    }
    void refreshShortcutEmailStatus().catch(() => undefined);
  }, [hasEnabledEmailAction, refreshShortcutEmailStatus]);

  const sendShortcutEmailCode = useCallback(async () => {
    const recipient = shortcutEmailInput.trim().toLowerCase();
    if (!isValidShortcutEmailAddress(recipient)) {
      onNotice?.("Masukkan alamat email yang valid");
      return;
    }
    setShortcutEmailBusy("send");
    try {
      const response = await fetch("/api/push/shortcut-email", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipient }),
      });
      const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; verificationExpiresAt?: string };
      if (!response.ok || data.ok === false) throw new Error(data.error || "Gagal mengirimkan kode verifikasi");
      setShortcutEmailStatus(previous => ({
        providerConfigured: previous?.providerConfigured ?? true,
        senderAddress: previous?.senderAddress || "",
        recipient,
        verified: false,
        verificationExpiresAt: data.verificationExpiresAt,
      }));
      onNotice?.("Kode verifikasi terkirim");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutEmailBusy(null);
    }
  }, [shortcutEmailInput, onNotice]);

  const verifyShortcutEmailCode = useCallback(async () => {
    if (!/^\d{6}$/.test(shortcutEmailCode.trim())) {
      onNotice?.("Masukkan 6 digit kode verifikasi");
      return;
    }
    setShortcutEmailBusy("verify");
    try {
      const response = await fetch("/api/push/shortcut-email", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: shortcutEmailCode.trim() }),
      });
      const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!response.ok || data.ok === false) throw new Error(data.error || "Verifikasi email gagal.");
      setShortcutEmailCode("");
      await refreshShortcutEmailStatus();
      onNotice?.("Email penerima terverifikasi");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutEmailBusy(null);
    }
  }, [shortcutEmailCode, refreshShortcutEmailStatus, onNotice]);

  const removeShortcutEmail = useCallback(async () => {
    setShortcutEmailBusy("remove");
    try {
      const response = await fetch("/api/push/shortcut-email", { method: "DELETE", credentials: "include" });
      const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!response.ok || data.ok === false) throw new Error(data.error || "Gagal memutuskan tautan email");
      setShortcutEmailStatus(previous => previous ? { ...previous, recipient: "", verified: false } : null);
      setShortcutEmailInput("");
      setShortcutEmailCode("");
      onNotice?.("Email penerima dilepaskan");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutEmailBusy(null);
    }
  }, [onNotice]);

  const updateSettings = useCallback((patch: Partial<ReturnType<typeof loadBridgeSettings>>) => {
    setSettings(prev => {
      const next = { ...prev, ...patch };
      saveBridgeSettings(next);
      return next;
    });
  }, []);

  const updateScreenChat = useCallback((patch: Partial<ScreenChatSettings>) => {
    setScreenChat(prev => {
      const next = { ...prev, ...patch };
      saveScreenChatSettings(next);
      return next;
    });
  }, []);

  const persistRules = useCallback((next: BridgeRule[]) => {
    setRules(next);
    saveBridgeRules(next);
  }, []);

  const syncNow = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const count = await pollRealityBridgeNow();
      setFeed(loadBridgeFeed());
      onNotice?.(count > 0 ? `Menerima ${count} pesan baru` : "Tidak ada pesan baru saat ini");
    } finally {
      setSyncing(false);
    }
  }, [syncing, onNotice]);

  const saveEditing = useCallback(() => {
    if (!editing) return;
    if (!editing.matchType.trim()) {
      onNotice?.("Masukkan nama sinyal yang akan diterima");
      return;
    }
    const name = editing.name.trim() || `Saat menerima " ${editing.matchType.trim()}」`;
    const cleaned: BridgeRule = { ...editing, name: name.slice(0, 30), matchType: editing.matchType.trim().slice(0, 60) };
    const exists = rules.some(rule => rule.id === cleaned.id);
    persistRules(exists ? rules.map(rule => rule.id === cleaned.id ? cleaned : rule) : [cleaned, ...rules]);
    setEditing(null);
    onNotice?.("Tautan tersimpan");
  }, [editing, rules, persistRules, onNotice]);

  const summarize = useCallback((rule: BridgeRule): string => {
    const parts: string[] = [];
    const a = rule.actions;
    if (a.chat) {
      const who = charName(a.chat.characterId);
      const effectiveRole = a.chat.historyRole || a.chat.role;
      const base = a.chat.role === "assistant" ? `Dengan ${who} nada bicara`
        : a.chat.role === "system" ? `Catatkan untuk ${who}`
        : `Beri tahu ${who}`;
      parts.push(base + (a.chat.requestReply && effectiveRole !== "assistant" ? "dan tunggu balasan" : ""));
    }
    if (a.memory) parts.push(`Biarkan ${charName(a.memory.characterId)} mengingat`);
    if (a.timeline) parts.push("Catat ke memori jangka pendek");
    if (a.card) parts.push("Buat kartu dan kirimkan");
    if (a.notify) parts.push("Beri tahu saya via notifikasi");
    if (a.calendar) parts.push("Catat ke kalender");
    if (a.shortcut) {
      const shortcutName = shortcutActions.find(item => item.id === a.shortcut?.actionId)?.name;
      parts.push(shortcutName ? `Jalankan " ${shortcutName}」` : "Jalankan aksi pintasan");
    }
    if (a.outbox) parts.push("Kirim kembali ke iPhone");
    if (a.broadcast) parts.push("Teruskan ke aplikasi lain");
    const summary = parts.length ? parts.join("、") : "Hanya untuk dilihat";
    const cooldown = Number(rule.cooldownMinutes) || 0;
    if (cooldown <= 0) return summary;
    const label = cooldown % 60 === 0 ? `${cooldown / 60} Jam` : `${cooldown} menit`;
    return `${summary}（${label} hanya picu sekali dalam)`;
  }, [charName, shortcutActions]);

  const uploadUrl = `${config.url || "https://proyekanda.supabase.co"}/storage/v1/object/${CLOUD_BACKUP_BUCKET} /bridge-inbox/[namafull].json`;
  const siteOrigin = typeof window !== "undefined" ? window.location.origin : "https://domainponselkecilanda";
  // 个人云激活时唤醒入口在用户自己的网关（离线扫描由用户库的 cron 驱动）；否则走站点
  const personalPushActive = isPersonalPushCloudActive();
  const personalScreenChatReady = isPersonalScreenChatCloudReady();
  const wakeUrl = bridgeToken
    ? personalPushActive
      ? `${normalizeBackupUrl(config.url)}/functions/v1/ai-phone-push?action=bridge-wake&token=${bridgeToken}`
      : `${siteOrigin}/api/push/bridge-wake?token=${bridgeToken}`
    : "";

  // 屏幕速聊同步入口（部署在用户个人云上的 screen-chat 函数）
  const screenChatUrl = `${normalizeBackupUrl(config.url) || "https://proyekanda.supabase.co"}/functions/v1/screen-chat`;

  // 屏幕速聊令牌只从个人云读取，绝不回退到站点主项目。
  const wantWakeToken = editing !== null || mainSec === "screen";
  useEffect(() => {
    if (!wantWakeToken || bridgeToken) return;
    if (mainSec === "screen" && !personalScreenChatReady) return;
    let cancelled = false;
    const request = personalPushActive
      ? personalPushFetch("bridge-config")
      : fetch("/api/push/bridge-config", { credentials: "include" });
    void request
      .then(response => response.ok ? response.json() : null)
      .then((data: { ok?: boolean; bridgeToken?: string } | null) => {
        if (!cancelled && data?.ok && data.bridgeToken) setBridgeToken(data.bridgeToken);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [wantWakeToken, bridgeToken, personalPushActive, personalScreenChatReady, mainSec]);
  const stateUrl = useCallback((key: string) =>
    `${config.url || "https://proyekanda.supabase.co"}/storage/v1/object/${CLOUD_BACKUP_BUCKET}/bridge-state/${key || "[ID]"}.json`, [config.url]);

  const persistDataItems = useCallback((next: BridgeDataItem[]) => {
    setDataItems(next);
    saveBridgeDataItems(next);
  }, []);

  const persistShortcutActions = useCallback((next: BridgeShortcutAction[]) => {
    setShortcutActions(next);
    saveBridgeShortcutActions(next);
  }, []);

  const saveEditingItem = useCallback(() => {
    if (!editingItem) return;
    const name = editingItem.name.trim().slice(0, 20);
    const key = sanitizeBridgeDataKey(editingItem.key);
    if (!name || !key) {
      onNotice?.("Nama dan ID harus diisi");
      return;
    }
    if (dataItems.some(item => item.id !== editingItem.id && (item.name === name || item.key === key))) {
      onNotice?.("Nama atau ID sudah digunakan oleh data lain");
      return;
    }
    const cleaned: BridgeDataItem = { ...editingItem, name, key, description: editingItem.description.trim().slice(0, 200) };
    const exists = dataItems.some(item => item.id === cleaned.id);
    persistDataItems(exists ? dataItems.map(item => item.id === cleaned.id ? cleaned : item) : [...dataItems, cleaned]);
    setEditingItem(null);
    onNotice?.("Data berhasil disimpan");
  }, [editingItem, dataItems, persistDataItems, onNotice]);

  const saveEditingShortcut = useCallback(() => {
    if (!editingShortcut) return;
    const name = editingShortcut.name.trim().slice(0, 30);
    const shortcutName = editingShortcut.shortcutName.trim().slice(0, 80);
    const description = editingShortcut.description.trim().slice(0, 300);
    const parameterSchema = editingShortcut.parameterSchema.trim() || "{}";
    if (!name || !shortcutName || !description) {
      onNotice?.("Nama alat, nama pintasan, dan deskripsi penggunaan harus diisi");
      return;
    }
    if (!parseBridgeActionParameterSchema(parameterSchema)) {
      onNotice?.("Definisi parameter bukan objek JSON yang valid");
      return;
    }
    if (parameterSchema.length > 8000) {
      onNotice?.("Definisi parameter terlalu panjang");
      return;
    }
    const reservedNames = new Set(["Lihat semua data ponsel", ...dataItems.map(item => item.name)]);
    if (reservedNames.has(name)) {
      onNotice?.("Nama alat sudah ada di aksi RealBridge");
      return;
    }
    if (shortcutActions.some(item => item.id !== editingShortcut.id && item.name === name)) {
      onNotice?.("Nama aksi pintasan sudah ada");
      return;
    }
    const cleaned: BridgeShortcutAction = {
      ...editingShortcut,
      name,
      shortcutName,
      description,
      parameterSchema,
      expiresInSeconds: Math.max(30, Math.min(900, Number(editingShortcut.expiresInSeconds) || 120)),
    };
    const exists = shortcutActions.some(item => item.id === cleaned.id);
    persistShortcutActions(exists
      ? shortcutActions.map(item => item.id === cleaned.id ? cleaned : item)
      : [...shortcutActions, cleaned]);
    setEditingShortcut(null);
    onNotice?.("Aksi pintasan ditambahkan ke kotak alat RealBridge");
  }, [editingShortcut, shortcutActions, dataItems, persistShortcutActions, onNotice]);

  const testEditingShortcut = useCallback(async () => {
    if (!editingShortcut || testingShortcut) return;
    setTestingShortcut(true);
    try {
      // "已发送"只代表推送服务接收，旧设备的僵尸订阅也会计入——先把本设备
      // 的订阅强制刷新一遍，保证测试通知一定包含当前手机。
      if (editingShortcut.deliveryMode !== "email" && !isShellEnvironment()) {
        const enabled = await enableOfflinePush();
        if (!enabled.ok) {
          setTestResult({ ok: false, text: `Langganan push perangkat ini belum siap: ${enabled.error || "Alasan tidak diketahui"}` });
          return;
        }
      }
      const schema = parseBridgeActionParameterSchema(editingShortcut.parameterSchema) || {};
      const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
        ? schema.properties as Record<string, { type?: unknown }>
        : {};
      const args: Record<string, unknown> = {};
      for (const [key, definition] of Object.entries(properties)) {
        args[key] = definition?.type === "number" || definition?.type === "integer"
          ? (key === "waitSeconds" ? 2 : 1)
          : definition?.type === "boolean" ? true : "Uji coba dari ponsel kecil";
      }
      const created = await createShortcutCommand(editingShortcut, args);
      if (created.delivered) {
        setTestResult({
          ok: true,
          text: editingShortcut.deliveryMode === "email"
            ? "Email uji coba terkirim"
            : created.line === "personal"
              ? "Terkirim, ketuk notifikasi pop-up untuk menjalankan"
              : isPersonalPushCloudActive()
                ? "Terkirim (jalur lama situs). Buka \"Penyebaran Layanan Cloud\" untuk menyebarkan ulang push offline lalu uji lagi"
                : "Terkirim. Tidak ada notifikasi pop-up di latar depan, kunci layar atau kembali ke latar belakang untuk melihat notifikasi",
        });
      } else {
        const detail = created.push?.error || created.email?.error || "";
        setTestResult({ ok: false, text: `Perintah uji tidak terkirim ${detail ? `：${detail}` : ", pastikan perangkat ini telah mengaktifkan push offline"}` });
      }
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTestingShortcut(false);
    }
  }, [editingShortcut, testingShortcut]);

  /* 刷新键丝滑旋转：每次同步期间按 850ms 一圈递增角度，CSS 过渡负责缓动 */
  useEffect(() => {
    if (!syncing) return;
    setSpinTurns(t => t + 1);
    const id = window.setInterval(() => setSpinTurns(t => t + 1), 850);
    return () => window.clearInterval(id);
  }, [syncing]);

  /* 返回：按钮先渐隐再真正关闭 */
  const handleClose = useCallback(() => {
    setClosing(true);
    window.setTimeout(onClose, 200);
  }, [onClose]);

  /* 联动向导：打开时重置步骤；编辑已有联动可自由跳步 */
  const openRuleEditor = useCallback((rule: BridgeRule, existing: boolean) => {
    setEditing(rule);
    setWizStep(1);
    setWizMax(existing ? 6 : 1);
  }, []);

  const wizNext = useCallback(() => {
    if (!editing) return;
    if (wizStep === 3 && !editing.matchType.trim()) {
      onNotice?.("Harap isi atau pilih nama sinyal terlebih dahulu");
      return;
    }
    if (wizStep >= 6) {
      saveEditing();
      return;
    }
    const next = wizStep + 1;
    setWizStep(next);
    setWizMax(m => Math.max(m, next));
  }, [editing, wizStep, saveEditing, onNotice]);

  /* 快捷动作向导：打开时重置步骤；编辑已有动作可自由跳步 */
  const openShortcutEditor = useCallback((action: BridgeShortcutAction, existing: boolean) => {
    setEditingShortcut(action);
    setSwizStep(1);
    setSwizMax(existing ? 6 : 1);
    const rows = parseShortcutParamRows(action.parameterSchema);
    setParamRows(rows ?? []);
    setParamAdvanced(rows === null);
  }, []);

  const swizNext = useCallback(() => {
    if (!editingShortcut) return;
    if (swizStep === 2 && !editingShortcut.name.trim()) {
      onNotice?.("Harap beri nama aksi ini terlebih dahulu");
      return;
    }
    if (swizStep === 5 && !editingShortcut.shortcutName.trim()) {
      onNotice?.("Harap isi nama pintasan terlebih dahulu");
      return;
    }
    if (swizStep >= 6) {
      saveEditingShortcut();
      return;
    }
    const next = swizStep + 1;
    setSwizStep(next);
    setSwizMax(m => Math.max(m, next));
  }, [editingShortcut, swizStep, saveEditingShortcut, onNotice]);

  /* 数据项向导：打开时重置步骤与快照预览 */
  const openDataItemEditor = useCallback((item: BridgeDataItem, existing: boolean) => {
    setEditingItem(item);
    setDwizStep(1);
    setDwizMax(existing ? 4 : 1);
    setDataSnapshot(null);
  }, []);

  const dwizNext = useCallback(() => {
    if (!editingItem) return;
    if (dwizStep === 2 && (!editingItem.name.trim() || !sanitizeBridgeDataKey(editingItem.key))) {
      onNotice?.("Harap isi nama dan pengenal terlebih dahulu");
      return;
    }
    if (dwizStep >= 4) {
      saveEditingItem();
      return;
    }
    const next = dwizStep + 1;
    setDwizStep(next);
    setDwizMax(m => Math.max(m, next));
  }, [editingItem, dwizStep, saveEditingItem, onNotice]);

  /* 屏幕速聊向导：单例配置也沿用其他能力的「卡片 → 分步编辑」交互。 */
  const openScreenChatEditor = useCallback((existing: boolean) => {
    setEditingScreenChat({
      enabled: existing ? screenChat.enabled : true,
      characterId: screenChat.characterId || characters[0]?.id || "",
    });
    setScreenWizStep(1);
    setScreenWizMax(existing ? 4 : 1);
  }, [screenChat, characters]);

  const screenWizNext = useCallback(() => {
    if (!editingScreenChat) return;
    if (screenWizStep === 1 && !personalScreenChatReady) {
      onNotice?.(personalPushActive ? "Harap redeploy cloud pribadi versi terbaru terlebih dahulu" : "Harap deploy cloud pribadi terlebih dahulu");
      return;
    }
    if (screenWizStep === 2 && !editingScreenChat.characterId) {
      onNotice?.("Harap pilih karakter terlebih dahulu");
      return;
    }
    if (screenWizStep >= 4) {
      setScreenChat(editingScreenChat);
      saveScreenChatSettings(editingScreenChat);
      setEditingScreenChat(null);
      onNotice?.("Obrolan cepat layar disimpan");
      return;
    }
    const next = screenWizStep + 1;
    setScreenWizStep(next);
    setScreenWizMax(max => Math.max(max, next));
  }, [editingScreenChat, screenWizStep, personalScreenChatReady, personalPushActive, onNotice]);

  /* 读取云端最新快照，验证上传链路是否打通 */
  const checkDataSnapshot = useCallback(async () => {
    if (!editingItem || dataSnapshotBusy) return;
    const key = sanitizeBridgeDataKey(editingItem.key);
    if (!key) {
      onNotice?.("Harap isi pengenal di langkah ② terlebih dahulu");
      return;
    }
    setDataSnapshotBusy(true);
    try {
      const snapshot = await readBridgeStateSnapshot(config, key);
      setDataSnapshot(snapshot ?? "none");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      setDataSnapshotBusy(false);
    }
  }, [editingItem, dataSnapshotBusy, config, onNotice]);

  /* 收到过的信号名去重，供向导第②步点选 */
  const feedSignals = useMemo(() => {
    const seen: string[] = [];
    for (const entry of feed) {
      const t = (entry.type || "").trim();
      if (t && !seen.includes(t)) seen.push(t);
      if (seen.length >= 8) break;
    }
    return seen;
  }, [feed]);

  const copy = useCallback((text: string, label: string) => {
    const done = () => {
      setCopiedText(text);
      window.setTimeout(() => setCopiedText(current => current === text ? "" : current), 1600);
      onNotice?.(label + "Disalin");
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => done());
    } else done();
  }, [onNotice]);

  const isExistingRule = editing !== null && rules.some(rule => rule.id === editing.id);

  /* 联动向导第②步内联的快捷指令教程 */
  const shortcutSteps = (
    <>
      <div className="rb-substep">
        <i>1</i>
        <div className="rb-substep-body">
          <p><b>Otomatisasi Baru</b>{" "}: Buka "Pintasan" sistem → "Otomatisasi" → Baru, pilih kondisi pemicu sesuai kebutuhan.</p>
          <div className="rb-kv"><span className="rb-eg">Contoh</span><span>Saat menerima SMS yang berisi "konsumsi"</span></div>
        </div>
      </div>
      <div className="rb-substep">
        <i>2</i>
        <div className="rb-substep-body">
          <p><b>Tambahkan tindakan</b>{" "}: Pilih "Dapatkan Konten URL", isi URL dengan alamat berikut:</p>
          <div className="rb-code" onClick={() => copy(uploadUrl, ": Alamat")}><code>{uploadUrl}</code><span className="rb-copy">menyalin</span></div>
          <p>Setelah menempelkan, hapus kata <b>[Nama File]</b> , masukkan variabel "Tanggal Saat Ini" di posisi asli, lalu ketuk variabel tersebut dan pilih "Kustom" untuk format tanggal, isi <button type="button" className="rb-copychip" onClick={() => copy("yyyyMMddHHmmss", "Format Tanggal")}>yyyyMMddHHmmss</button>{" "}, pertahankan .json di belakang variabel — dengan begitu nama file setiap data tidak akan sama.</p>
        </div>
      </div>
      <div className="rb-substep">
        <i>3</i>
        <div className="rb-substep-body">
          <p><b>Konfigurasi Permintaan</b>{" "}: Perluas opsi di bawah alamat, pilih metode <b>POST</b>{" "}dan badan permintaan <b>JSON</b>。</p>
          <p>Di "Kepala", tambahkan item baru: Nama isi <button type="button" className="rb-copychip" onClick={() => copy("Authorization", "Nama Kepala")}>Authorization</button>{" "}dan nilai dengan kunci rahasia di bawah ini:</p>
          <div className="rb-code" onClick={() => copy(`Bearer ${config.key || ""}`, "Kunci Rahasia")}>
            <code>{config.key ? `Bearer ${config.key.slice(0, 12)}……${config.key.slice(-6)}` : "<Harap selesaikan langkah pertama terlebih dahulu>"}</code>
            <span className="rb-copy">menyalin</span>
          </div>
          <p>Lalu di "Badan Permintaan", tambahkan dua bidang tipe "{" "}<b>Teks</b>{" "}":{" "}<b>type</b> Isi dengan nama sinyal (misal: duanxin);{" "}<b>payload</b> Isi dengan teks yang akan dikirim kembali ke ponsel kecil (dapat menyisipkan variabel seperti "Teks SMS").</p>
          <p className="rb-hint">{"Payload dapat berisi makro {{user}}/{{char}}, yang akan otomatis diganti dengan nama yang sesuai saat dikirim."}</p>
        </div>
      </div>
      <div className="rb-substep">
        <i>4</i>
        <div className="rb-substep-body">
          <p><b>Menyelesaikan</b>{" "}Tutup "Tanyakan sebelum berjalan" dan simpan, lalu{" "}<b>jalankan secara manual sekali</b>{" "}untuk mengirim data uji.</p>
        </div>
      </div>
    </>
  );

  const isExistingShortcut = editingShortcut !== null && shortcutActions.some(item => item.id === editingShortcut.id);

  /* 快捷动作向导第⑤步：从参数 Schema 提取键名，生成个性化施工清单 */
  const shortcutParamKeys = (() => {
    if (!editingShortcut) return [] as string[];
    const schema = parseBridgeActionParameterSchema(editingShortcut.parameterSchema);
    const properties = schema?.properties;
    return properties && typeof properties === "object" && !Array.isArray(properties)
      ? Object.keys(properties as Record<string, unknown>)
      : [];
  })();

  /* 邮箱验证交互块：快捷动作向导第③步邮件 tab 使用 */
  const shortcutEmailVerifyBlock = shortcutEmailStatus && !shortcutEmailStatus.providerConfigured ? (
    <p className="rb-hint">Server belum mengonfigurasi RESEND_API_KEY dan REALITY_BRIDGE_EMAIL_FROM.</p>
  ) : shortcutEmailStatus?.verified ? (
    <div className="rb-email-verified">
      <span className="rb-email-verified-value">
        <small>Terverifikasi</small>
        <b>{shortcutEmailStatus.recipient}</b>
      </span>
      <button type="button" className="rb-btn ghost rb-email-unlink" disabled={shortcutEmailBusy !== null}
        onClick={() => void removeShortcutEmail()}>
        {shortcutEmailBusy === "remove" ? "Membatalkan tautan..." : "Batalkan tautan email"}
      </button>
    </div>
  ) : (
    <>
      <div className="rb-email-form">
        <input type="email" value={shortcutEmailInput} placeholder="Email penerima Anda"
          aria-label="Email penerima" autoComplete="email" inputMode="email"
          onChange={event => setShortcutEmailInput(event.target.value)} />
        <button type="button"
          className={`rb-btn ghost rb-email-submit${shortcutEmailBusy === "send" ? " is-busy" : shortcutEmailStatus?.verificationExpiresAt ? " is-sent" : ""}`}
          disabled={shortcutEmailBusy !== null || shortcutEmailStatus?.providerConfigured === false}
          onClick={() => void sendShortcutEmailCode()}>
          {shortcutEmailBusy === "send" ? "Mengirim..." : shortcutEmailStatus?.verificationExpiresAt ? "Kirim ulang" : "Kirim kode verifikasi"}
        </button>
      </div>
      {shortcutEmailStatus?.verificationExpiresAt ? (
        <div className="rb-email-form">
          <input inputMode="numeric" maxLength={6} value={shortcutEmailCode} placeholder="Kode verifikasi enam digit"
            aria-label="Kode verifikasi enam digit" autoComplete="one-time-code"
            onChange={event => setShortcutEmailCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
          <button type="button"
            className={`rb-btn rb-email-submit${shortcutEmailBusy === "verify" ? " is-busy" : ""}`}
            disabled={shortcutEmailBusy !== null}
            onClick={() => void verifyShortcutEmailCode()}>
            {shortcutEmailBusy === "verify" ? "Memverifikasi…" : "Konfirmasi verifikasi"}
          </button>
        </div>
      ) : null}
    </>
  );

  return (
    <div className="reality-bridge-app-shell">
      <div className="reality-bridge-app">
        <header className={`rb-header${closing ? " closing" : ""}`}>
          <button type="button" className="rb-back" onClick={handleClose} aria-label="Kembali ke desktop">{RB_ICON_CHEVRON}</button>
          {tab === "history" ? (
            <div className="rb-header-actions">
              {histSec === "feed" && feed.length > 0 ? (
                <button type="button" className="rb-iconbtn rb-trash" onClick={() => setConfirmClear(true)} aria-label="Kosongkan riwayat penerimaan">{RB_ICON_TRASH}</button>
              ) : null}
              <button
                type="button"
                className="rb-iconbtn"
                onClick={() => void syncNow()}
                disabled={syncing || !ready}
                aria-label="menyegarkan"
              ><span className="rb-refresh" style={{ transform: `rotate(${spinTurns * 360}deg)` }}>{RB_ICON_REFRESH}</span></button>
            </div>
          ) : (
            <button type="button" className="rb-iconbtn" onClick={() => setMenuOpen(true)} aria-label="Pengaturan Jembatan">{RB_ICON_DOTS}</button>
          )}
        </header>

        {tab === "history" ? (
          <div className="rb-chipbar rb-fixedbar">
            <div className="rb-chips">
              <button type="button" className={`rb-chip${histSec === "feed" ? " active" : ""}`} onClick={() => setHistSec("feed")}>Terbaru diterima</button>
              <button type="button" className={`rb-chip${histSec === "commands" ? " active" : ""}`} onClick={() => setHistSec("commands")}>Pintasan terbaru</button>
            </div>
          </div>
        ) : null}

        <div className="rb-body">
          {tab === "main" ? (
            <section>
              <div className="rb-hello">
                <h3>Jembatan Realitas iOS</h3>
                <button
                  type="button"
                  className="rb-add"
                  disabled={mainSec === "screen" && Boolean(screenChat.characterId)}
                  aria-label={mainSec === "rules" ? "Autonasi Baru" : mainSec === "shortcuts" ? "Tindakan Cepat Baru" : mainSec === "queries" ? "Item Data Baru" : screenChat.characterId ? "Obrolan Cepat Layar dikonfigurasi" : "Konfigurasikan Obrolan Cepat Layar"}
                  onClick={() => {
                    if (mainSec === "rules") openRuleEditor(newRule(), false);
                    else if (mainSec === "shortcuts") openShortcutEditor(newShortcutAction(), false);
                    else if (mainSec === "queries") openDataItemEditor(newDataItem(), false);
                    else openScreenChatEditor(false);
                  }}
                >＋</button>
              </div>

              <div className="rb-tiles">
                <div className="rb-tile"><i>Penyimpanan Cloud</i><b className={ready ? "ok" : "warn"}>{ready ? "Terhubung" : "Belum dikonfigurasi"}</b></div>
                <div className="rb-tile"><i>Diterima hari ini</i><b>{feed.filter(entry => isToday(entry.receivedAt)).length} mengupas</b></div>
                <div className="rb-tile"><i>Sinkronisasi diaktifkan</i><b>{rules.filter(rule => rule.enabled).length} / {rules.length}</b></div>
              </div>
              {!ready ? (
                <p className="rb-hint" style={{ padding: "8px 4px 0" }}>Buka "Pengaturan → Manajemen Data → Cadangan Cloud" untuk mengisi konfigurasi Supabase; jembatan realitas dan cadangan cloud berbagi ruang penyimpanan yang sama.</p>
              ) : null}

            </section>
          ) : null}

          {tab === "history" ? (
            <section>
              {histSec === "feed" ? (
                <>
                  {feed.length === 0 ? (
                    <div className="rb-empty">
                      <b>Belum menerima data</b>
                      <p>Buat sinkronisasi baru di halaman "Pengaturan", panduan akan membantu Anda menyelesaikan konfigurasi Pintasan; jalankan sekali lalu ketuk tombol segarkan di sudut kanan atas.</p>
                      <button type="button" className="rb-btn" onClick={() => { setMainSec("rules"); setTab("main"); }}>Buat sinkronisasi</button>
                    </div>
                  ) : feed.slice(0, 20).map(entry => (
                    <div key={entry.id + entry.receivedAt} className="rb-card rb-feed-item">
                      <div className="rb-feed-head">
                        <span className="rb-type">{entry.type}</span>
                        <span className="rb-time">{fmtTime(entry.receivedAt)}</span>
                      </div>
                      <p className="rb-payload">{(entry.processed || entry.payload).slice(0, 120)}</p>
                      <p className="rb-meta">{entry.actions.join("、")}{entry.error ? ` · Terjadi sedikit masalah: ${entry.error}` : ""}</p>
                    </div>
                  ))}
                </>
              ) : (
                recentCommands.length === 0 ? (
                  <div className="rb-empty">
                    <b>Belum ada catatan pemanggilan</b>
                    <p>Setelah karakter memanggil aksi cepat, status eksekusi setiap perintah akan ditampilkan di sini.</p>
                  </div>
                ) : (
                  recentCommands.map(command => (
                    <div className="rb-card rb-feed-item" key={command.id}>
                      <div className="rb-feed-head">
                        <span className="rb-type">{command.deliveryMode === "email" ? "Email" : "Dorong"}</span>
                        <span className="rb-time">{fmtTime(command.createdAt)}</span>
                      </div>
                      <p className="rb-payload rb-cmd-name">
                        {command.actionName}
                        <span className={`rb-cmd-mark ${command.status}`} title={shortcutStatusLabel(command.status)} aria-label={shortcutStatusLabel(command.status)}>
                          {command.status === "succeeded" ? RB_ICON_CHECK
                            : command.status === "failed" || command.status === "expired" || command.status === "cancelled" ? RB_ICON_CROSS
                            : RB_ICON_CLOCK}
                        </span>
                      </p>
                    </div>
                  ))
                )
              )}
            </section>
          ) : null}

          {tab === "main" ? (
            <section>
              <>
                  <div className="rb-chipbar">
                    <div className="rb-chips">
                      <button type="button" className={`rb-chip${mainSec === "rules" ? " active" : ""}`} onClick={() => setMainSec("rules")}>Sinkronisasi otomatis</button>
                      <button type="button" className={`rb-chip${mainSec === "shortcuts" ? " active" : ""}`} onClick={() => setMainSec("shortcuts")}>Aksi cepat</button>
                      <button type="button" className={`rb-chip${mainSec === "queries" ? " active" : ""}`} onClick={() => setMainSec("queries")}>Kueri proaktif</button>
                      <button type="button" className={`rb-chip${mainSec === "screen" ? " active" : ""}`} onClick={() => setMainSec("screen")}>Obrolan layar cepat</button>
                    </div>
                  </div>
                  {mainSec === "rules" ? (rules.length === 0 ? (
                    <div className="rb-empty">
                      <b>Belum ada sinkronisasi</b>
                      <p>Sinkronisasi akan otomatis menjalankan aksi saat sinyal tertentu diterima, misalnya memberi tahu karakter saat menerima SMS bank dan menunggu balasan.</p>
                      <button type="button" className="rb-btn" onClick={() => openRuleEditor(newRule(), false)}>Autonasi Baru</button>
                    </div>
                  ) : (
                    <div className="rb-grid">
                      {rules.map(rule => {
                        const lastRun = getBridgeRuleLastRunAt(rule.id);
                        const fired = rule.enabled && lastRun > 0 && Date.now() - lastRun < 10 * 60_000;
                        return (
                          <div
                            key={rule.id}
                            className={`rb-rcard${rule.enabled ? "" : " off"}`}
                            onClick={() => openRuleEditor({ ...rule, process: { ...rule.process }, actions: { ...rule.actions } }, true)}
                          >
                            <div className="rb-rtop">
                              <span className="rb-icchip">{ruleIcon(rule)}</span>
                              {fired ? <span className="rb-fired-tag">{fmtHM(lastRun)} Dipicu</span> : null}
                            </div>
                            <b>{rule.name || `Saat menerima " ${rule.matchType}」`}</b>
                            <p className="rb-rsum">{summarize(rule)}</p>
                            <div className="rb-rfoot">
                              <span className="rb-rstate">{rule.enabled ? "Aktif" : "Dinonaktifkan"}</span>
                              <button
                                type="button"
                                className={`rb-switch small ${rule.enabled ? "on" : ""}`}
                                onClick={event => {
                                  event.stopPropagation();
                                  persistRules(rules.map(r => r.id === rule.id ? { ...r, enabled: !r.enabled } : r));
                                }}
                                aria-label="Aktifkan sinkronisasi"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )) : null}

                  {mainSec === "shortcuts" ? (shortcutActions.length === 0 ? (
                    <div className="rb-empty">
                      <b>Belum ada aksi cepat</b>
                      <p>Tautkan alat karakter ke Pintasan iOS Anda yang sudah ada. Saat karakter memanggil, sistem akan mengirim pemberitahuan, ketuk untuk menjalankan.</p>
                      <button type="button" className="rb-btn" onClick={() => openShortcutEditor(newShortcutAction(), false)}>Tindakan Cepat Baru</button>
                    </div>
                  ) : (
                    <div className="rb-grid">
                      {shortcutActions.map(action => (
                        <div key={action.id} className={`rb-rcard${action.enabled ? "" : " off"}`}
                          onClick={() => openShortcutEditor({ ...action }, true)}>
                          <div className="rb-rtop">
                            <span className="rb-icchip">{RB_ICON_PHONE}</span>
                            <span className="rb-type">{action.deliveryMode === "email" ? "Email otomatis" : "Ketuk pemberitahuan"}</span>
                          </div>
                          <b>{action.name}</b>
                          <p className="rb-rsum">{action.shortcutName} · {action.description}</p>
                          <div className="rb-rfoot">
                            <span className="rb-rstate">{action.resultMode === "none" ? "Jangan tunggu hasil" : action.resultMode === "image" ? "Kirim kembali gambar" : "Kirim kembali teks"}</span>
                            <button
                              type="button"
                              className={`rb-switch small ${action.enabled ? "on" : ""}`}
                              onClick={event => {
                                event.stopPropagation();
                                persistShortcutActions(shortcutActions.map(item => item.id === action.id ? { ...item, enabled: !item.enabled } : item));
                              }}
                              aria-label="Aktifkan aksi cepat"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )) : null}

                  {mainSec === "queries" ? (dataItems.length === 0 ? (
                    <div className="rb-empty">
                      <b>Belum ada item data</b>
                      <p>Setelah mendefinisikan item data, karakter dapat menanyakan status waktu nyata ponsel, perlu dicocokkan dengan Pintasan untuk mengunggah secara berkala, lihat tutorial untuk metode konfigurasi.</p>
                      <button type="button" className="rb-btn" onClick={() => openDataItemEditor(newDataItem(), false)}>Item Data Baru</button>
                    </div>
                  ) : (
                    <>
                      <div className="rb-grid">
                        {dataItems.map(item => (
                          <div key={item.id} className="rb-rcard" onClick={() => openDataItemEditor({ ...item }, true)}>
                            <div className="rb-rtop">
                              <span className="rb-type">{item.key}</span>
                            </div>
                            <b>{item.name}</b>
                            <p className="rb-rsum">{item.description || "(Deskripsi belum diisi)"}</p>
                            <div className="rb-rfoot">
                              <button type="button" className="rb-link" onClick={event => { event.stopPropagation(); copy(stateUrl(item.key), "Alamat unggah"); }}>Salin alamat unggah</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )) : null}

                  {mainSec === "screen" ? (
                    screenChat.characterId ? (
                      <div className="rb-grid">
                        <div className={`rb-rcard${screenChat.enabled ? "" : " off"}`} onClick={() => openScreenChatEditor(true)}>
                          <div className="rb-rtop">
                            <span className="rb-icchip">{RB_ICON_CHAT}</span>
                            <span className="rb-type">{personalScreenChatReady ? "Cloud pribadi terhubung" : "Perlu memperbarui cloud pribadi"}</span>
                          </div>
                          <b>Obrolan layar cepat</b>
                          <p className="rb-rsum">Ketuk dua kali bola mengambang, berikan layar saat ini ke {charName(screenChat.characterId)}{" "}dan terus ngobrol di pop-up sistem.</p>
                          <div className="rb-rfoot">
                            <span className="rb-rstate">{screenChat.enabled ? "Aktif" : "Dinonaktifkan"}</span>
                            <button
                              type="button"
                              className={`rb-switch small ${screenChat.enabled ? "on" : ""}`}
                              onClick={event => {
                                event.stopPropagation();
                                if (!screenChat.enabled && !personalScreenChatReady) {
                                  onNotice?.(personalPushActive ? "Harap redeploy cloud pribadi versi terbaru terlebih dahulu" : "Harap deploy cloud pribadi terlebih dahulu");
                                  return;
                                }
                                updateScreenChat({ enabled: !screenChat.enabled });
                              }}
                              aria-label={screenChat.enabled ? "Nonaktifkan obrolan layar cepat" : "Aktifkan obrolan layar cepat"}
                            />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rb-empty">
                        <b>Obrolan layar cepat belum dikonfigurasi</b>
                        <p>Ketuk dua kali bola mengambang iPhone, kirim layar saat ini ke karakter, dan langsung ngobrol bersambung di jendela pop-up sistem.</p>
                        <button type="button" className="rb-btn" onClick={() => openScreenChatEditor(false)}>Mulai konfigurasikan</button>
                      </div>
                    )
                  ) : null}
              </>
            </section>
          ) : null}

        </div>

        {confirmClear ? (
          <div className="rb-modal-mask rb-menu-mask" onClick={() => setConfirmClear(false)}>
            <div className="rb-modal rb-glass-modal" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">Kosongkan riwayat penerimaan?</b>
              <p className="rb-help">Hanya menghapus daftar aliran lokal; aksi yang sudah dijalankan (pesan tertulis, memori, kalender) tidak terdampak.</p>
              <div className="rb-editor-btns">
                <button type="button" className="rb-btn ghost" onClick={() => setConfirmClear(false)}>Batal</button>
                <button type="button" className="rb-btn ghost danger" onClick={() => {
                  clearBridgeFeed();
                  setFeed([]);
                  setConfirmClear(false);
                  onNotice?.("Riwayat penerimaan telah dikosongkan");
                }}>Jernih</button>
              </div>
            </div>
          </div>
        ) : null}

        {menuOpen ? (
          <div className="rb-modal-mask rb-menu-mask" onClick={() => setMenuOpen(false)}>
            <div className="rb-modal rb-glass-modal" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">Pengaturan Jembatan</b>
              <div className="rb-main-row">
                <span className="rb-icchip">{RB_ICON_PHONE}</span>
                <div className="rb-main-text">
                  <b>Terima pesan pintasan</b>
                  <p>{ready ? "Otomatis terima saat aplikasi dibuka atau berjalan di latar belakang" : "Harap konfigurasikan penyimpanan cloud terlebih dahulu (Pengaturan → Manajemen Data → Cadangan Cloud)"}</p>
                </div>
                <button
                  type="button"
                  className={`rb-switch ${settings.enabled ? "on" : ""}`}
                  onClick={() => updateSettings({ enabled: !settings.enabled })}
                  aria-label="Terima pesan pintasan"
                />
              </div>
              {settings.enabled ? (
                <div className="rb-freq">
                  {FREQ_OPTIONS.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      className={settings.pollSeconds === opt.value ? "sel" : ""}
                      onClick={() => updateSettings({ pollSeconds: opt.value })}
                    >{opt.label}</button>
                  ))}
                </div>
              ) : null}
              <div className="rb-main-row">
                <span className="rb-icchip">{RB_ICON_BROADCAST}</span>
                <div className="rb-main-text">
                  <b>Izinkan langganan APP kustom</b>
                  <p>Teruskan setiap data yang diterima ke APP kustom yang berlangganan bridge.data</p>
                </div>
                <button
                  type="button"
                  className={`rb-switch ${settings.broadcastToApps ? "on" : ""}`}
                  onClick={() => updateSettings({ broadcastToApps: !settings.broadcastToApps })}
                  aria-label="Izinkan langganan APP kustom"
                />
              </div>
            </div>
          </div>
        ) : null}

        {editing ? (
          <div className="rb-modal-mask" onClick={() => setEditing(null)}>
          <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
            <b className="rb-modal-title">{isExistingRule ? "Edit tautan" : "Autonasi Baru"}</b>

            <div className="rb-wiz-steps">
              {[1, 2, 3, 4, 5, 6].map(n => (
                <Fragment key={n}>
                  {n > 1 ? <i className={`rb-wiz-line${n <= wizMax ? " done" : ""}`} /> : null}
                  <button
                    type="button"
                    className={`rb-wiz-dot${n === wizStep ? " cur" : n < wizStep ? " done" : ""}`}
                    disabled={!isExistingRule && n > wizMax}
                    onClick={() => setWizStep(n)}
                    aria-label={`Bab ${n} Langkah ${WIZ_STEP_NAMES[n - 1]}`}
                  >{n < wizStep ? "✓" : n}</button>
                </Fragment>
              ))}
            </div>
            <p className="rb-wiz-label">{WIZ_STEP_NAMES[wizStep - 1]}</p>

            {wizStep === 1 ? (
              <div className="rb-wiz-page">
                <p className="rb-wiz-intro">Fungsi tautan: Saat iPhone mengirim sinyal tertentu, otomatis jalankan aksi yang Anda atur. Pastikan saluran data terhubung sebelum mulai.</p>
                {ready ? (
                  <div className="rb-wiz-ok">✓ Penyimpanan cloud terhubung, langkah ini otomatis selesai</div>
                ) : (
                  <>
                    <div className="rb-wiz-warn">Penyimpanan cloud belum dikonfigurasi</div>
                    <p className="rb-help">Buka «Pengaturan → Manajemen Data → Cadangan Cloud» untuk mengisi alamat proyek Supabase dan kunci rahasia. Real Bridge dan Cadangan Cloud menggunakan ruang penyimpanan yang sama, tidak perlu konfigurasi ulang.</p>
                  </>
                )}
                <p className="rb-hint">Sisi iPhone juga memerlukan Pintasan yang bertugas mengunggah data; jika belum dibuat, langkah berikutnya akan memandu Anda.</p>
              </div>
            ) : null}

            {wizStep === 2 ? (
              <div className="rb-wiz-page">
                {feedSignals.length > 0 ? (
                  <>
                    <div className="rb-wiz-ok">✓ Sinyal telah diterima, menandakan Pintasan berfungsi normal, bisa langsung ke langkah berikutnya</div>
                    <details className="rb-more">
                      <summary>Perlu membuat Pintasan lagi? Perluas tutorial</summary>
                      <div className="rb-more-body">{shortcutSteps}</div>
                    </details>
                  </>
                ) : (
                  <>
                    <p className="rb-wiz-tip">Buat otomatisasi pengunggahan data di «Pintasan» iPhone:</p>
                    {shortcutSteps}
                    <p className="rb-hint">Setelah dibuat, jalankan secara manual sekali untuk mengirim data uji, langkah berikutnya dapat langsung memilih nama sinyalnya.</p>
                  </>
                )}
                <details className="rb-more">
                  <summary>Opsional: Peningkatan luring (bisa memicu bahkan saat ponsel kecil mati)</summary>
                  <div className="rb-more-body">
                    <p className="rb-hint">Setelah «Ambil Konten URL» (unggah data) di dalam otomatisasi ini,{" "}<b>tambahkan satu lagi «Ambil Konten URL»</b>{" "}, dengan metode GET minta alamat berikut (tanpa kepala dan badan permintaan apa pun). Setelah ditambahkan, saat ponsel kecil benar-benar mati, tautan dengan «Biarkan DIA membalas» akan dieksekusi oleh server, dan balasan dikirim lewat pemberitahuan sistem; saat ponsel kecil online, server otomatis mengalah, tanpa efek samping apa pun.</p>
                    {wakeUrl ? (
                      <div className="rb-code" onClick={() => copy(wakeUrl, "Alamat bangun")}><code>{wakeUrl}</code><span className="rb-copy">menyalin</span></div>
                    ) : (
                      <p className="rb-hint">(Alamat bangun eksklusif Anda akan dibuat di sini setelah masuk akun)</p>
                    )}
                    <p className="rb-hint">Prasyarat: Pengaturan obrolan telah mengaktifkan «Dorongan Luring». Alamat bangun berisi token eksklusif Anda, mohon jangan dibagikan.</p>
                  </div>
                </details>
              </div>
            ) : null}

            {wizStep === 3 ? (
            <div className="rb-wiz-page">
            {feedSignals.length > 0 ? (
              <>
                <p className="rb-wiz-tip">Pilih dari sinyal yang baru diterima, pastikan konsisten dengan sisi Pintasan:</p>
                <div className="rb-signal-chips">
                  {feedSignals.map(signal => (
                    <button
                      key={signal}
                      type="button"
                      className={`rb-signal-chip${editing.matchType === signal ? " sel" : ""}`}
                      onClick={() => setEditing({ ...editing, matchType: signal })}
                    >{signal}</button>
                  ))}
                </div>
              </>
            ) : (
              <p className="rb-help">Belum pernah menerima sinyal. Kembali ke langkah sebelumnya untuk membuat Pintasan sesuai tutorial, dan jalankan secara manual sekali di iPhone.</p>
            )}
            <button type="button" className="rb-btn ghost" disabled={syncing || !ready} onClick={() => void syncNow()}>
              {syncing ? "Memuat ulang…" : "Baru saja mengirim data uji? Ketuk di sini untuk memuat ulang"}
            </button>
            <label>Nama sinyal{" "}
              <input value={editing.matchType} maxLength={60} placeholder="Misalnya duanxin (harus sama dengan yang diisi di Pintasan)"
                onChange={event => setEditing({ ...editing, matchType: event.target.value })} />
            </label>
            <p className="rb-hint">Nama sinyal adalah nama yang Anda berikan untuk jenis pesan ini. Isi * berarti semua pesan dihitung.</p>
            <label>Interval pemicu{" "}
              <select
                value={editing.cooldownMinutes ?? 0}
                onChange={event => setEditing({ ...editing, cooldownMinutes: Number(event.target.value) || 0 })}
              >
                <option value={0}>Tidak terbatas, picu setiap saat</option>
                <option value={5}>Hanya picu sekali dalam 5 menit</option>
                <option value={15}>Hanya picu sekali dalam 15 menit</option>
                <option value={30}>Hanya picu sekali dalam 30 menit</option>
                <option value={60}>Hanya picu sekali dalam 1 jam</option>
                <option value={180}>Hanya picu sekali dalam 3 jam</option>
                <option value={720}>Hanya picu sekali dalam 12 jam</option>
                <option value={1440}>Hanya picu sekali dalam 24 jam</option>
              </select>
            </label>
            <p className="rb-hint">Jika pesan yang sama diterima berulang kali dalam waktu singkat (misal membuka aplikasi yang sama beberapa kali dalam 1 jam), pesan duplikat hanya akan diarsipkan dan tidak mengganggu karakter.</p>
            </div>
            ) : null}

            {wizStep === 4 ? (
            <div className="rb-wiz-page">
            <p className="rb-wiz-tip">Sebelum konten asli yang diterima (seperti seluruh SMS) diberikan kepada karakter, Anda dapat memprosesnya terlebih dahulu:</p>
            <div className="rb-seg">
              {([["raw", "Gunakan apa adanya"], ["template", "Gunakan pola kalimat"], ["ai", "AI memproses terlebih dahulu"]] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={editing.process.mode === mode ? "sel" : ""}
                  onClick={() => setEditing({ ...editing, process: { ...editing.process, mode } })}
                >{label}</button>
              ))}
            </div>
            {editing.process.mode === "template" ? (
              <label>Pola kalimat ({" "}{"{payload}"} mewakili konten yang diterima{" "}
                <input value={editing.process.template ?? ""} placeholder="Contoh: Saya berjalan {payload} langkah hari ini"
                  onChange={event => setEditing({ ...editing, process: { ...editing.process, template: event.target.value } })} />
              </label>
            ) : null}
            {editing.process.mode === "ai" ? (
              <label>Beritahu AI cara memproses{" "}
                <textarea value={editing.process.prompt ?? ""} rows={2} placeholder="Contoh: Ringkas SMS bank ini menjadi satu kalimat &quot;berapa banyak yang dihabiskan dan di mana&quot;"
                  onChange={event => setEditing({ ...editing, process: { ...editing.process, prompt: event.target.value } })} />
              </label>
            ) : null}
            </div>
            ) : null}

            {wizStep === 5 ? (
            <div className="rb-wiz-page">
            <p className="rb-wiz-tip">Tindakan yang harus dilakukan setelah menerima sinyal, dapat dipilih beberapa:</p>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.chat}
                  onChange={event => setEditing({
                    ...editing,
                    actions: {
                      ...editing.actions,
                      chat: event.target.checked
                        ? { characterId: characters[0]?.id ?? "", role: "user", requestReply: true }
                        : undefined,
                    },
                  })} />
                {" "}Beritahu karakter
              </label>
              {editing.actions.chat ? (
                <div className="rb-action-body grid2">
                  <select value={editing.actions.chat.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, chat: { ...editing.actions.chat!, characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {(editing.actions.chat.historyRole || editing.actions.chat.role) !== "assistant" ? (
                    <label className="rb-check small">
                      <input type="checkbox" checked={editing.actions.chat.requestReply}
                        onChange={event => setEditing({ ...editing, actions: { ...editing.actions, chat: { ...editing.actions.chat!, requestReply: event.target.checked } } })} />
                      {" "}Minta dia membalas
                    </label>
                  ) : <span aria-hidden="true" />}
                  <select value={editing.actions.chat.role}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, chat: { ...editing.actions.chat!, role: event.target.value as "user" | "assistant" | "system" } } })}>
                    <option value="user">Tampilkan sebagai perkataan saya</option>
                    <option value="assistant">Tampilkan sebagai perkataan dia</option>
                    <option value="system">Tampilkan sebagai teks narasi kecil</option>
                  </select>
                  <select value={editing.actions.chat.historyRole ?? ""}
                    onChange={event => setEditing({
                      ...editing,
                      actions: {
                        ...editing.actions,
                        chat: {
                          ...editing.actions.chat!,
                          historyRole: (event.target.value || undefined) as "user" | "assistant" | "system" | undefined,
                        },
                      },
                    })}>
                    <option value="">Dia mengingatnya sebagai: Sama seperti tampilan</option>
                    <option value="user">Dia mengingatnya sebagai: Perkataan saya</option>
                    <option value="assistant">Dia mengingatnya sebagai: Perkataan dirinya sendiri</option>
                    <option value="system">Dia mengingatnya sebagai: Peristiwa yang terjadi</option>
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.memory}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, memory: event.target.checked ? { characterId: characters[0]?.id ?? "", type: "long_term" } : undefined },
                  })} />
                {" "}Biarkan karakter mengingat hal ini
              </label>
              {editing.actions.memory ? (
                <div className="rb-action-body grid2">
                  <select value={editing.actions.memory.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, memory: { ...editing.actions.memory!, characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <select value={editing.actions.memory.type}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, memory: { ...editing.actions.memory!, type: event.target.value as "long_term" | "core" } } })}>
                    <option value="long_term">Memori biasa</option>
                    <option value="core">Memori penting</option>
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.timeline}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, timeline: event.target.checked ? { characterId: characters[0]?.id ?? "" } : undefined },
                  })} />
                {" "}Catat ke dalam memori jangka pendek dengan karakter
              </label>
              {editing.actions.timeline ? (
                <div className="rb-action-body grid2">
                  <select value={editing.actions.timeline.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, timeline: { characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.card}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, card: event.target.checked ? { characterId: characters[0]?.id ?? "" } : undefined },
                  })} />
                {" "}Buat menjadi kartu dan kirim ke obrolan
              </label>
              {editing.actions.card ? (
                <div className="rb-action-body">
                  <select value={editing.actions.card.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, card: { characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.calendar}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, calendar: event.target.checked ? { direction: "future" as const, durationMinutes: 60 } : undefined },
                  })} />
                {" "}Catat ke kalender hari ini
              </label>
              {editing.actions.calendar ? (
                <div className="rb-action-body grid2">
                  <select
                    value={editing.actions.calendar.direction ?? "future"}
                    onChange={event => setEditing({
                      ...editing,
                      actions: { ...editing.actions, calendar: { ...editing.actions.calendar!, direction: event.target.value === "past" ? "past" : "future", durationMinutes: editing.actions.calendar!.durationMinutes ?? 60 } },
                    })}
                  >
                    <option value="past">Catat yang baru saja berlalu</option>
                    <option value="future">Catat yang akan datang</option>
                  </select>
                  <select
                    value={editing.actions.calendar.durationMinutes ?? 60}
                    onChange={event => setEditing({
                      ...editing,
                      actions: { ...editing.actions, calendar: { ...editing.actions.calendar!, direction: editing.actions.calendar!.direction ?? "future", durationMinutes: Number(event.target.value) || 60 } },
                    })}
                  >
                    <option value={15}>15 menit</option>
                    <option value={30}>30 menit</option>
                    <option value={60}>1 jam</option>
                    <option value={90}>1.5 jam</option>
                    <option value={120}>2 jam</option>
                    <option value={180}>3 jam</option>
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.shortcut}
                  onChange={event => setEditing({
                    ...editing,
                    actions: {
                      ...editing.actions,
                      shortcut: event.target.checked
                        ? { actionId: shortcutActions.find(item => item.enabled && item.deliveryMode !== "email")?.id ?? "" }
                        : undefined,
                    },
                  })} />
                {" "}Jalankan tindakan cepat
              </label>
              {editing.actions.shortcut ? (
                <div className="rb-action-body">
                  {shortcutActions.some(item => item.enabled && item.deliveryMode !== "email") ? (
                    <>
                      <select value={editing.actions.shortcut.actionId}
                        onChange={event => setEditing({ ...editing, actions: { ...editing.actions, shortcut: { actionId: event.target.value } } })}>
                        {shortcutActions.filter(item => item.enabled && item.deliveryMode !== "email").map(item => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                      <p className="rb-help">Kirim notifikasi saat terpicu, ketuk notifikasi untuk menjalankan; dikirim oleh cloud pribadi saat aplikasi ditutup.</p>
                    </>
                  ) : (
                    <p className="rb-help">Belum ada tindakan cepat dorong yang tersedia — buat dulu di halaman "Tindakan Cepat".</p>
                  )}
                </div>
              ) : null}
            </div>

            </div>
            ) : null}

            {wizStep === 6 ? (
              <div className="rb-wiz-page">
                <div className="rb-wiz-summary">
                  <b>{editing.name.trim() || `Saat menerima " ${editing.matchType.trim() || "……"}」`}</b>
                  <p>{summarize(editing)}</p>
                </div>
                <p className="rb-help">Setelah disimpan, jalankan pintasan terkait sekali di iPhone, lalu buka halaman "Riwayat" dan ketuk tombol segarkan di kanan atas; jika data ini muncul, artinya tautan sudah aktif.</p>
                {isExistingRule ? (
                  <button
                    type="button"
                    className="rb-del-link"
                    onClick={() => {
                      persistRules(rules.filter(rule => rule.id !== editing.id));
                      setEditing(null);
                      onNotice?.("Tautan dihapus");
                    }}
                  >Hapus tautan ini</button>
                ) : null}
              </div>
            ) : null}

            <div className="rb-wiz-nav">
              {wizStep > 1 ? (
                <button type="button" className="rb-wiz-back" onClick={() => setWizStep(wizStep - 1)} aria-label="Langkah sebelumnya">{RB_ICON_CHEVRON}</button>
              ) : null}
              <button
                type="button"
                className={`rb-wiz-next${wizStep === 3 && !editing.matchType.trim() ? " dim" : ""}`}
                onClick={wizNext}
                aria-label={wizStep === 6 ? "Simpan tautan" : "Langkah berikutnya"}
              >{wizStep === 6 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
            </div>
          </div>
          </div>
        ) : null}

        {editingShortcut ? (
          <div className="rb-modal-mask" onClick={() => setEditingShortcut(null)}>
            <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">{isExistingShortcut ? "Edit tindakan cepat" : "Tindakan Cepat Baru"}</b>

              <div className="rb-wiz-steps">
                {[1, 2, 3, 4, 5, 6].map(n => (
                  <Fragment key={n}>
                    {n > 1 ? <i className={`rb-wiz-line${n <= swizMax ? " done" : ""}`} /> : null}
                    <button
                      type="button"
                      className={`rb-wiz-dot${n === swizStep ? " cur" : n < swizStep ? " done" : ""}`}
                      disabled={!isExistingShortcut && n > swizMax}
                      onClick={() => setSwizStep(n)}
                      aria-label={`Bab ${n} Langkah ${SWIZ_STEP_NAMES[n - 1]}`}
                    >{n < swizStep ? "✓" : n}</button>
                  </Fragment>
                ))}
              </div>
              <p className="rb-wiz-label">{SWIZ_STEP_NAMES[swizStep - 1]}</p>

              {swizStep === 1 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">Tindakan cepat adalah "tangan" karakter: setelah karakter memanggil alat, iPhone Anda akan menampilkan notifikasi sistem, ketuk untuk menjalankan pintasan terkait, dan hasilnya juga dapat dikirim kembali ke karakter.</p>
                  {ready ? (
                    <div className="rb-wiz-ok">✓ Penyimpanan cloud terhubung, langkah ini otomatis selesai</div>
                  ) : (
                    <>
                      <div className="rb-wiz-warn">Penyimpanan cloud belum dikonfigurasi</div>
                      <p className="rb-help">Buka "Pengaturan → Manajemen Data → Cadangan Cloud" untuk mengisi URL proyek dan kunci Supabase.</p>
                    </>
                  )}
                </div>
              ) : null}

              {swizStep === 2 ? (
                <div className="rb-wiz-page">
                  <label>Nama alat (nama tindakan yang dilihat karakter){" "}
                    <input value={editingShortcut.name} maxLength={30} placeholder="Contoh: Buka WhatsApp dan ambil tangkapan layar"
                      onChange={event => {
                        const value = event.target.value;
                        const follows = !editingShortcut.shortcutName.trim() || editingShortcut.shortcutName === editingShortcut.name;
                        setEditingShortcut({ ...editingShortcut, name: value, shortcutName: follows ? value : editingShortcut.shortcutName });
                      }} />
                  </label>
                  <label>Deskripsi penggunaan (memberitahu karakter kapan harus memanggil){" "}
                    <textarea value={editingShortcut.description} rows={3} maxLength={300}
                      placeholder="Contoh: Buka WhatsApp saat diizinkan pengguna, tunggu beberapa detik yang ditentukan lalu ambil tangkapan layar, dan kirimkan kembali gambarnya"
                      onChange={event => setEditingShortcut({ ...editingShortcut, description: event.target.value })} />
                  </label>
                  <p className="rb-hint">Deskripsi penggunaan akan masuk ke daftar alat karakter, yang merupakan satu-satunya dasar bagi karakter untuk menilai "kapan harus menggunakannya", tulis sespesifik mungkin.</p>
                </div>
              ) : null}

              {swizStep === 3 ? (
                <div className="rb-wiz-page">
                  <div className="rb-seg">
                    <button type="button" className={editingShortcut.deliveryMode === "push" ? "sel" : ""}
                      onClick={() => setEditingShortcut({ ...editingShortcut, deliveryMode: "push" })}>Notifikasi sistem</button>
                    <button type="button" className={editingShortcut.deliveryMode === "email" ? "sel" : ""}
                      onClick={() => setEditingShortcut({ ...editingShortcut, deliveryMode: "email" })}>Email otomatis (Eksperimental)</button>
                  </div>
                  {editingShortcut.deliveryMode === "push" ? (
                    <>
                      <p className="rb-help">Setelah dipanggil karakter, iPhone Anda akan memunculkan notifikasi sistem, ketuk notifikasi untuk menjalankan pintasan terkait.</p>
                      <p className="rb-hint">Prasyarat: Ponsel kecil telah ditambahkan ke layar utama iPhone, dan aktifkan "Pusat Dorong Offline" di pengaturan obrolan.</p>
                    </>
                  ) : (
                    <>
                      <p className="rb-help">Dijalankan "segera" oleh otomatisasi iOS saat email pemicu diterima, tanpa perlu ketukan sama sekali. Fitur eksperimental: Jalur pertama mungkin masih meminta izin, beberapa tindakan mungkin dibatasi iOS dalam keadaan terkunci.</p>
                      <p className="rb-hint">Email hanyalah saluran pemicu tindakan: perkataan karakter tetap dikirim melalui dorong offline, jadi dorong offline harus tetap aktif, jika tidak, tindakan ini tidak akan dipicu saat aplikasi ditutup.</p>
                      <p className="rb-wiz-tip">Verifikasi email di aplikasi "Mail" iPhone yang dapat menerima surat secara instan (hanya iCloud / Exchange yang mendukung dorong waktu nyata):</p>
                      {shortcutEmailVerifyBlock}
                      <p className="rb-hint">Tambahkan juga pengirim <button type="button" className="rb-copychip" onClick={() => copy(shortcutEmailStatus?.senderAddress || "bridge@notify.floatbubble.top", "Alamat pengirim")}>{shortcutEmailStatus?.senderAddress || "bridge@notify.floatbubble.top"}</button> ke daftar putih email agar email pemicu tidak masuk ke spam dan otomatisasi tidak gagal menerimanya.</p>
                      <details className="rb-more">
                        <summary>Cara mengaktifkan email / mengatur daftar putih</summary>
                        <div className="rb-more-body">
                          <p className="rb-hint"><b>Email iCloud (Direkomendasikan)</b>{" "}: Pengaturan → Nama Anda di atas → iCloud → Aktifkan "Mail iCloud", ikuti petunjuk untuk membuat alamat @icloud.com (dibuat sekali untuk selamanya). Apple ID wilayah Tiongkok juga mendukung, hanya saja secara default belum aktif.</p>
                          <p className="rb-hint"><b>Email QQ (Metode Exchange)</b>{" "}: Pertama-tama aktifkan layanan di aplikasi/web QQ Mail "Pengaturan → Akun" dan buat{" "}<b>Kode otorisasi</b>{" "}; lalu di iPhone "Pengaturan → Mail → Akun → Tambah Akun → Microsoft Exchange", masukkan alamat QQ Mail untuk email, masukkan sandi untuk{" "}<b>Kode otorisasi</b>{" "}(bukan sandi QQ), dan masukkan ex.qq.com untuk server. Email yang ditambahkan menggunakan metode "Lainnya (IMAP)" membutuhkan waktu hingga 15 menit untuk menerima email, yang akan terlalu lambat dan habis waktu.</p>
                          <p className="rb-hint"><b>Daftar putih</b>{" "}: QQ Mail menambahkan pengirim di "Pengaturan → Anti-spam → Atur Daftar Putih Alamat Email"; iCloud menyimpan pengirim ke "Kontak", atau menandai email yang salah sebagai "Bukan Spam" di folder "Spam".</p>
                        </div>
                      </details>
                    </>
                  )}
                </div>
              ) : null}

              {swizStep === 4 ? (
                <div className="rb-wiz-page">
                  <fieldset className="rb-fieldset">
                    <legend>Parameter eksekusi pintasan yang perlu dikeluarkan oleh karakter (Teks/Angka)</legend>
                    <p className="rb-hint">: Biarkan karakter mengeluarkan teks yang akan dikirim ke catatan ponsel asli Anda — Nama parameter: memo, Tipe: teks, Deskripsi parameter: Konten yang akan ditulis ke catatan. Biarkan kosong jika tidak memerlukan parameter.</p>
                    {paramAdvanced ? (
                      <>
                        <textarea className="rb-schema-input" value={editingShortcut.parameterSchema} rows={7} maxLength={8000}
                          aria-label="Skema JSON Parameter"
                          onChange={event => setEditingShortcut({ ...editingShortcut, parameterSchema: event.target.value })} />
                        <p className="rb-hint">Mode lanjutan: Edit Skema JSON secara langsung.{" "}
                          <button type="button" className="rb-link" onClick={() => {
                            const rows = parseShortcutParamRows(editingShortcut.parameterSchema);
                            if (rows === null) { onNotice?.("Struktur JSON saat ini terlalu rumit untuk diubah ke daftar sederhana"); return; }
                            setParamRows(rows);
                            setParamAdvanced(false);
                          }}>Kembali ke mode sederhana</button>
                        </p>
                      </>
                    ) : (
                      <>
                        {paramRows.map((row, index) => (
                          <div className="rb-param-row" key={index}>
                            <input className="rb-param-key" value={row.key} maxLength={40} placeholder="Nama parameter (Inggris)"
                              onChange={event => {
                                const value = event.target.value.replace(/[^a-zA-Z0-9_]/g, "");
                                const rows = paramRows.map((r, i) => i === index ? { ...r, key: value } : r);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows) });
                              }} />
                            <select value={row.type}
                              onChange={event => {
                                const value = (event.target.value === "number" ? "number" : "string") as ShortcutParamRow["type"];
                                const rows = paramRows.map((r, i) => i === index ? { ...r, type: value } : r);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows) });
                              }}>
                              <option value="string">Teks</option>
                              <option value="number">Angka</option>
                            </select>
                            <input className="rb-param-desc" value={row.description} maxLength={120} placeholder="Deskripsi parameter"
                              onChange={event => {
                                const rows = paramRows.map((r, i) => i === index ? { ...r, description: event.target.value } : r);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows) });
                              }} />
                            <button type="button" className="rb-param-remove" aria-label="Hapus parameter"
                              onClick={() => {
                                const rows = paramRows.filter((_, i) => i !== index);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows) });
                              }}>−</button>
                          </div>
                        ))}
                        <button type="button" className="rb-btn rb-param-add" onClick={() => {
                          const rows = [...paramRows, { key: "", type: "string" as const, description: "" }];
                          setParamRows(rows);
                        }}>＋ Tambah parameter</button>
                        <p className="rb-hint">Parameter akan otomatis menghasilkan definisi JSON, yang diteruskan saat runtime sebagai "Input Pintasan".{" "}
                          <button type="button" className="rb-link" onClick={() => setParamAdvanced(true)}>Lanjutan: Edit JSON</button>
                        </p>
                      </>
                    )}
                  </fieldset>
                  <label>Hasil eksekusi{" "}
                    <select value={editingShortcut.resultMode}
                      onChange={event => setEditingShortcut({ ...editingShortcut, resultMode: event.target.value as BridgeShortcutAction["resultMode"] })}>
                      <option value="none">Kembali segera setelah dikirim, tanpa menunggu hasil</option>
                      <option value="text">Tunggu teks dikembalikan oleh Pintasan</option>
                      <option value="image">Tunggu Pintasan mengunggah gambar (bisa dengan teks)</option>
                    </select>
                  </label>
                  {editingShortcut.resultMode !== "none" ? (
                    <label>Durasi tunggu pengembalian{" "}
                      <select value={editingShortcut.expiresInSeconds}
                        onChange={event => setEditingShortcut({ ...editingShortcut, expiresInSeconds: Number(event.target.value) })}>
                        <option value={30}>30 detik</option>
                        <option value={60}>1 menit</option>
                        <option value={120}>2 menit</option>
                        <option value={300}>5 menit</option>
                        <option value={600}>10 menit (disarankan untuk mode email)</option>
                        <option value={900}>15 menit</option>
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : null}

              {swizStep === 5 ? (() => {
                const hasParams = shortcutParamKeys.length > 0;
                const wantsResult = editingShortcut.resultMode !== "none";
                const isEmailMode = editingShortcut.deliveryMode === "email";
                const resultNo = 2 + (hasParams ? 1 : 0);
                const emailNo = resultNo + (wantsResult ? 1 : 0);
                const lastNo = emailNo + (isEmailMode ? 1 : 0);
                return (
                  <div className="rb-wiz-page">
                    <p className="rb-wiz-tip">Buat di aplikasi "Pintasan" iPhone sesuai daftar ini (konten dibuat berdasarkan pilihan Anda di langkah sebelumnya):</p>
                    <label>Nama Pintasan (secara default sama dengan nama alat, dapat diubah){" "}
                      <input value={editingShortcut.shortcutName} maxLength={80} placeholder="Harus sama persis dengan nama di aplikasi &quot;Pintasan&quot;"
                        onChange={event => setEditingShortcut({ ...editingShortcut, shortcutName: event.target.value })} />
                    </label>
                    <div className="rb-substep">
                      <i>1</i>
                      <div className="rb-substep-body">
                        <p><b>Buat baru dan beri nama</b>{" "}: Buat yang baru di tab "Pintasan" (perhatikan bukan Otomatisasi), atur namanya menjadi {editingShortcut.shortcutName.trim() ? (
                          <button type="button" className="rb-copychip" onClick={() => copy(editingShortcut.shortcutName.trim(), "Nama Pintasan")}>{editingShortcut.shortcutName.trim()}</button>
                        ) : <b>(Isi nama di atas terlebih dahulu)</b>}{" "}(harus persis sama), lalu bangun tindakan yang ingin dieksekusi.</p>
                      </div>
                    </div>
                    {hasParams ? (
                      <div className="rb-substep">
                        <i>2</i>
                        <div className="rb-substep-body">
                          <p><b>Terima parameter</b>{" "}: Pertama tambahkan "Dapatkan Teks" (atur input ke "Input Pintasan"), lalu tambahkan "Dapatkan Nilai Kamus": pilih kamus "Teks", masukkan nama kunci {shortcutParamKeys.map((key, index) => (
                            <Fragment key={key}>{index > 0 ? "、" : null}<button type="button" className="rb-copychip" onClick={() => copy(key, "Nama parameter")}>{key}</button></Fragment>
                          ))}{" "}, nilai yang diperoleh digunakan untuk operasi selanjutnya.</p>
                        </div>
                      </div>
                    ) : null}
                    {wantsResult ? (
                      <div className="rb-substep">
                        <i>{resultNo}</i>
                        <div className="rb-substep-body">
                          {editingShortcut.resultMode === "image" ? (
                            <p><b>Kirim kembali gambar</b>：{hasParams ? null : <>Pertama tambahkan "Dapatkan Teks" (atur input ke "Input Pintasan"),</>}{" "}Gunakan "Dapatkan Nilai Kamus" untuk mengambil alamat unggahan: pilih kamus "Teks", masukkan nama kunci <button type="button" className="rb-copychip" onClick={() => copy("resultUrl", "Nama kunci")}>resultUrl</button>{" "}; lalu gunakan "Dapatkan Konten URL" untuk POST ke variabel tersebut. Kirim gambar saja: pilih badan permintaan "File", pilih file gambar (≤8MB). Gambar + teks lampiran (misal tangkapan layar dengan teks OCR layar): pertama-tama "Enkode Base64" pada gambar, pilih badan permintaan JSON, tambahkan bidang teks <button type="button" className="rb-copychip" onClick={() => copy("image", "Nama kunci")}>image</button>{" "}(isi hasil enkode) dan <button type="button" className="rb-copychip" onClick={() => copy("ocr", "Nama kunci")}>ocr</button>{" "}(isi teks lampiran), teks akan diteruskan ke karakter bersama gambar.</p>
                          ) : (
                            <p><b>Kirim kembali teks</b>：{hasParams ? null : <>Pertama tambahkan "Dapatkan Teks" (atur input ke "Input Pintasan"),</>}{" "}Gunakan "Dapatkan Nilai Kamus" untuk mengambil alamat unggahan: pilih kamus "Teks", masukkan nama kunci <button type="button" className="rb-copychip" onClick={() => copy("resultUrl", "Nama kunci")}>resultUrl</button>{" "}; lalu gunakan "Dapatkan Konten URL" untuk POST ke variabel tersebut, pilih badan permintaan JSON, tambahkan bidang teks text untuk mengisi hasil.</p>
                          )}
                        </div>
                      </div>
                    ) : null}
                    {isEmailMode ? (
                      <div className="rb-substep">
                        <i>{emailNo}</i>
                        <div className="rb-substep-body">
                          <p><b>Buat otomatisasi email</b>{" "}: Buat otomatisasi "Email" baru di "Otomatisasi" — masukkan alamat di bawah ini untuk pengirim, subjek berisi tanda di bawah ini, pilih "Jalankan Segera", atur tindakan untuk menjalankan pintasan di atas dan jadikan isi email sebagai input.</p>
                          {shortcutEmailStatus?.senderAddress ? (
                            <div className="rb-kv"><span className="rb-k">Pengirim</span><span style={{ wordBreak: "break-all" }}><button type="button" className="rb-copychip" onClick={() => copy(shortcutEmailStatus.senderAddress, "Alamat pengirim")}>{shortcutEmailStatus.senderAddress}</button></span></div>
                          ) : null}
                          <div className="rb-kv"><span className="rb-k">Tanda subjek</span><span style={{ wordBreak: "break-all" }}><button type="button" className="rb-copychip" onClick={() => copy(shortcutEmailSubjectTag(editingShortcut.id), "Tanda subjek")}>{shortcutEmailSubjectTag(editingShortcut.id)}</button></span></div>
                        </div>
                      </div>
                    ) : null}
                    <div className="rb-substep">
                      <i>{lastNo}</i>
                      <div className="rb-substep-body">
                        <p><b>Jalankan secara manual terlebih dahulu</b>{" "}: Jalankan sekali sendiri untuk memastikan pintasan itu sendiri baik-baik saja, lalu lanjutkan ke langkah berikutnya untuk menguji seluruh tautan.</p>
                      </div>
                    </div>
                  </div>
                );
              })() : null}

              {swizStep === 6 ? (
                <div className="rb-wiz-page">
                  <div className="rb-wiz-summary">
                    <b>{editingShortcut.name.trim() || "Tindakan tanpa nama"}</b>
                    <p>{`Jalankan " ${editingShortcut.shortcutName.trim() || "……"}」 · ${editingShortcut.deliveryMode === "email" ? "Pemicu email otomatis" : "Ketuk pemberitahuan untuk menjalankan"} · ${editingShortcut.resultMode === "none" ? "Jangan tunggu hasil" : editingShortcut.resultMode === "image" ? "Kirim kembali gambar" : "Kirim kembali teks"}`}</p>
                  </div>
                  <button type="button" className="rb-btn ghost" disabled={testingShortcut}
                    onClick={() => void testEditingShortcut()}>
                    {testingShortcut ? "Mengirim..." : editingShortcut.deliveryMode === "email" ? "Kirim email uji" : "Kirim pemberitahuan uji"}
                  </button>
                  {testResult && (
                    <p className="rb-hint" style={{ color: testResult.ok ? "var(--c-success, #16a34a)" : "var(--c-danger, #dc2626)", wordBreak: "break-word" }} role="status">
                      {testResult.text}
                    </p>
                  )}
                  <p className="rb-hint">Disarankan untuk mengirim tes terlebih dahulu untuk mengonfirmasi tautan sebelum menyimpan; setelah disimpan, peran dapat menggunakan alat ini.</p>
                  {isExistingShortcut ? (
                    <button type="button" className="rb-del-link" onClick={() => {
                      persistShortcutActions(shortcutActions.filter(item => item.id !== editingShortcut.id));
                      setEditingShortcut(null);
                      onNotice?.("Tindakan cepat dihapus");
                    }}>Hapus tindakan cepat ini</button>
                  ) : null}
                </div>
              ) : null}

              <div className="rb-wiz-nav">
                {swizStep > 1 ? (
                  <button type="button" className="rb-wiz-back" onClick={() => setSwizStep(swizStep - 1)} aria-label="Langkah sebelumnya">{RB_ICON_CHEVRON}</button>
                ) : null}
                <button
                  type="button"
                  className={`rb-wiz-next${(swizStep === 2 && !editingShortcut.name.trim()) || (swizStep === 5 && !editingShortcut.shortcutName.trim()) ? " dim" : ""}`}
                  onClick={swizNext}
                  aria-label={swizStep === 6 ? "Simpan tindakan cepat" : "Langkah berikutnya"}
                >{swizStep === 6 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
              </div>
            </div>
          </div>
        ) : null}

        {editingItem ? (
          <div className="rb-modal-mask" onClick={() => setEditingItem(null)}>
            <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">{dataItems.some(item => item.id === editingItem.id) ? "Edit item data" : "Item Data Baru"}</b>

              <div className="rb-wiz-steps">
                {[1, 2, 3, 4].map(n => (
                  <Fragment key={n}>
                    {n > 1 ? <i className={`rb-wiz-line${n <= dwizMax ? " done" : ""}`} /> : null}
                    <button
                      type="button"
                      className={`rb-wiz-dot${n === dwizStep ? " cur" : n < dwizStep ? " done" : ""}`}
                      disabled={!dataItems.some(item => item.id === editingItem.id) && n > dwizMax}
                      onClick={() => setDwizStep(n)}
                      aria-label={`Bab ${n} Langkah ${DWIZ_STEP_NAMES[n - 1]}`}
                    >{n < dwizStep ? "✓" : n}</button>
                  </Fragment>
                ))}
              </div>
              <p className="rb-wiz-label">{DWIZ_STEP_NAMES[dwizStep - 1]}</p>

              {dwizStep === 1 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">Kueri proaktif adalah "dasbor" peran: iPhone Anda secara berkala mengunggah snapshot status (baterai, langkah...), dan peran dapat menggunakan alat kapan saja saat mengobrol untuk melihat data terbaru, dan jawaban secara otomatis menyertakan waktu pembaruan.</p>
                  {ready ? (
                    <div className="rb-wiz-ok">✓ Penyimpanan cloud terhubung, langkah ini otomatis selesai</div>
                  ) : (
                    <>
                      <div className="rb-wiz-warn">Penyimpanan cloud belum dikonfigurasi</div>
                      <p className="rb-help">Buka "Pengaturan → Manajemen Data → Cadangan Cloud" untuk mengisi URL proyek dan kunci Supabase.</p>
                    </>
                  )}
                </div>
              ) : null}

              {dwizStep === 2 ? (
                <div className="rb-wiz-page">
                  <label>Nama (nama alat yang dilihat oleh peran){" "}
                    <input value={editingItem.name} maxLength={20} placeholder="Contoh: Lihat data kesehatan"
                      onChange={event => setEditingItem({ ...editingItem, name: event.target.value })} />
                  </label>
                  <label>Pengidentifikasi (menentukan alamat unggah, hanya huruf kecil, angka, -, _){" "}
                    <input value={editingItem.key} maxLength={40} placeholder="Contoh: health"
                      onChange={event => setEditingItem({ ...editingItem, key: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })} />
                  </label>
                  <label>Deskripsi (memberi tahu peran data apa ini){" "}
                    <textarea value={editingItem.description} rows={2} maxLength={200}
                      placeholder="Contoh: Langkah hari ini, detak jantung istirahat, dan durasi tidur semalam"
                      onChange={event => setEditingItem({ ...editingItem, description: event.target.value })} />
                  </label>
                </div>
              ) : null}

              {dwizStep === 3 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-tip">Buat otomatisasi di iPhone untuk mengunggah data secara berkala:</p>
                  <div className="rb-substep">
                    <i>1</i>
                    <div className="rb-substep-body">
                      <p><b>Otomatisasi Baru</b>{" "}: Buat baru di "Pintasan → Automasi", pilih waktu pemicu sesuai dengan karakteristik data.</p>
                      <div className="rb-kv"><span className="rb-eg">Contoh</span><span>Baterai → "Saat mengisi daya" + "Setiap jam"; Data kesehatan → Dua kali sehari, pagi dan malam</span></div>
                    </div>
                  </div>
                  <div className="rb-substep">
                    <i>2</i>
                    <div className="rb-substep-body">
                      <p><b>Ambil dan unggah data</b>{" "}: Pertama gunakan tindakan sistem untuk mengambil data (seperti "Dapatkan tingkat baterai", "Cari sampel kesehatan"), lalu gunakan "Dapatkan Konten URL" untuk mengirim POST ke alamat di bawah ini, pilih JSON untuk isi permintaan, format konten bebas (contoh:{" "}{"{\"电量\":\"85%\",\"充电中\":\"是\"}"}）。</p>
                      <div className="rb-code" onClick={() => copy(stateUrl(sanitizeBridgeDataKey(editingItem.key) || "Pengidentifikasi"), "Alamat unggah")}><code>{stateUrl(sanitizeBridgeDataKey(editingItem.key) || "Pengidentifikasi")}</code><span className="rb-copy">menyalin</span></div>
                    </div>
                  </div>
                  <div className="rb-substep">
                    <i>3</i>
                    <div className="rb-substep-body">
                      <p><b>Atur header</b>{" "}(Keduanya diperlukan):{" "}<button type="button" className="rb-copychip" onClick={() => copy("Authorization", "Nama Kepala")}>Authorization</button> Isi kunci di bawah ini;{" "}<button type="button" className="rb-copychip" onClick={() => copy("x-upsert", "Nama Kepala")}>x-upsert</button> Isi <button type="button" className="rb-copychip" onClick={() => copy("true", "Nilai header")}>true</button>{" "}(Snapshot berulang kali menimpa alamat yang sama, tanpa ini unggahan kedua akan melaporkan 409).</p>
                      <div className="rb-code" onClick={() => copy(`Bearer ${config.key || ""}`, "Kunci Rahasia")}>
                        <code>{config.key ? `Bearer ${config.key.slice(0, 12)}……${config.key.slice(-6)}` : "<Harap selesaikan langkah pertama terlebih dahulu>"}</code>
                        <span className="rb-copy">menyalin</span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {dwizStep === 4 ? (
                <div className="rb-wiz-page">
                  <div className="rb-wiz-summary">
                    <b>{editingItem.name.trim() || "Item data tanpa nama"}</b>
                    <p>{editingItem.description.trim() || "(Deskripsi belum diisi)"}</p>
                  </div>
                  <button type="button" className="rb-btn ghost" disabled={dataSnapshotBusy || !ready}
                    onClick={() => void checkDataSnapshot()}>
                    {dataSnapshotBusy ? "Membaca..." : "Sudah mengunggah data? Baca untuk melihat"}
                  </button>
                  {dataSnapshot === "none" ? (
                    <p className="rb-hint">Belum membaca data. Jalankan otomatisasi pada langkah sebelumnya lalu coba lagi; jika baru saja diunggah, tunggu beberapa detik.</p>
                  ) : dataSnapshot ? (
                    <div className="rb-wiz-snapshot">
                      <small>{dataSnapshot.updatedAt ? `Diperbarui pada ${fmtTime(dataSnapshot.updatedAt)}` : "Data telah dibaca"}</small>
                      <code>{dataSnapshot.text.slice(0, 400)}</code>
                    </div>
                  ) : null}
                  <p className="rb-hint">Setelah disimpan, peran dapat menanyakan data ini melalui alat (perlu mengaktifkan "Jembatan Realitas" di "Kotak Alat → Kemampuan Bawaan").</p>
                  {dataItems.some(item => item.id === editingItem.id) ? (
                    <button type="button" className="rb-del-link" onClick={() => {
                      persistDataItems(dataItems.filter(item => item.id !== editingItem.id));
                      setEditingItem(null);
                      onNotice?.("Data item telah dihapus");
                    }}>Hapus data item ini</button>
                  ) : null}
                </div>
              ) : null}

              <div className="rb-wiz-nav">
                {dwizStep > 1 ? (
                  <button type="button" className="rb-wiz-back" onClick={() => setDwizStep(dwizStep - 1)} aria-label="Langkah sebelumnya">{RB_ICON_CHEVRON}</button>
                ) : null}
                <button
                  type="button"
                  className={`rb-wiz-next${dwizStep === 2 && (!editingItem.name.trim() || !sanitizeBridgeDataKey(editingItem.key)) ? " dim" : ""}`}
                  onClick={dwizNext}
                  aria-label={dwizStep === 4 ? "Simpan data item" : "Langkah berikutnya"}
                >{dwizStep === 4 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
              </div>
            </div>
          </div>
        ) : null}

        {editingScreenChat ? (
          <div className="rb-modal-mask" onClick={() => setEditingScreenChat(null)}>
            <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">Konfigurasikan Obrolan Cepat Layar</b>

              <div className="rb-wiz-steps">
                {[1, 2, 3, 4].map(n => (
                  <Fragment key={n}>
                    {n > 1 ? <i className={`rb-wiz-line${n <= screenWizMax ? " done" : ""}`} /> : null}
                    <button
                      type="button"
                      className={`rb-wiz-dot${n === screenWizStep ? " cur" : n < screenWizStep ? " done" : ""}`}
                      disabled={n > screenWizMax}
                      onClick={() => setScreenWizStep(n)}
                      aria-label={`Bab ${n} Langkah ${SCREEN_WIZ_STEP_NAMES[n - 1]}`}
                    >{n < screenWizStep ? "✓" : n}</button>
                  </Fragment>
                ))}
              </div>
              <p className="rb-wiz-label">{SCREEN_WIZ_STEP_NAMES[screenWizStep - 1]}</p>

              {screenWizStep === 1 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">Obrolan cepat layar akan menyerahkan layar saat ini kepada karakter, balasan TA akan langsung muncul sebagai popup sistem, dan Anda dapat terus mengobrol di dalam popup tanpa harus membuka ponsel kecil.</p>
                  {personalScreenChatReady ? (
                    <div className="rb-wiz-ok">✓ Versi terbaru cloud pribadi terhubung, langkah ini otomatis selesai</div>
                  ) : (
                    <>
                      <div className="rb-wiz-warn">{personalPushActive ? "Versi cloud pribadi perlu diperbarui" : "Cloud pribadi belum diterapkan"}</div>
                      <p className="rb-help">Buka 「Pengaturan → Penerapan Layanan Cloud」{" "}{personalPushActive ? "Terapkan ulang versi terbaru cloud pribadi" : "Selesaikan penerapan cloud pribadi"}{" "}, antarmuka obrolan cepat layar akan dibuat bersamaan dengan penerapan.</p>
                    </>
                  )}
                  <p className="rb-hint">Tangkapan layar hanya digunakan untuk satu kali pembuatan AI saat ini, tidak disimpan ke Supabase; cloud hanya menyimpan sementara pesan teks yang belum disinkronkan kembali ke ponsel kecil.</p>
                </div>
              ) : null}

              {screenWizStep === 2 ? (
                <div className="rb-wiz-page">
                  {characters.length > 0 ? (
                    <label>Siapa yang menerima popup{" "}
                      <select
                        value={editingScreenChat.characterId}
                        onChange={event => setEditingScreenChat({ ...editingScreenChat, characterId: event.target.value })}
                      >
                        <option value="" disabled>Silakan pilih karakter</option>
                        {characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
                      </select>
                    </label>
                  ) : (
                    <div className="rb-wiz-warn">Silakan buat karakter di ponsel kecil terlebih dahulu</div>
                  )}
                  <p className="rb-hint">Obrolan cepat layar selalu terhubung ke jendela obrolan asli yang sama dari karakter ini. Berpindah aplikasi atau menunggu lama lalu mengetuk dua kali tidak akan membuka percakapan baru; setelah membuka ponsel kecil, tanya jawab yang disimpan sementara di cloud akan dimasukkan ke riwayat obrolan asli secara berurutan.</p>
                </div>
              ) : null}

              {screenWizStep === 3 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">Disarankan untuk langsung mengimpor 「Obrolan Cepat Layar」 yang sudah disiapkan, isi alamat antarmuka dan token Anda sesuai petunjuk saat mengimpor.</p>
                  <a
                    className="rb-btn rb-shortcut-import"
                    href={SCREEN_CHAT_SHORTCUT_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label="Buka iCloud untuk mengimpor pintasan Obrolan Cepat Layar"
                  >Impor sekali klik Obrolan Cepat Layar</a>
                  <div>
                    <p className="rb-wiz-tip">Pertanyaan 1 · Alamat Antarmuka</p>
                    <div className="rb-code" onClick={() => copy(screenChatUrl, "Alamat Antarmuka")}><code>{screenChatUrl}</code><span className="rb-copy">menyalin</span></div>
                  </div>
                  <div>
                    <p className="rb-wiz-tip">Pertanyaan 2 · Token</p>
                    {bridgeToken ? (
                      <div className="rb-code" onClick={() => copy(bridgeToken, "Token")}><code>{bridgeToken}</code><span className="rb-copy">menyalin</span></div>
                    ) : (
                      <p className="rb-hint">Token eksklusif Anda akan ditampilkan di sini setelah cloud pribadi terhubung.</p>
                    )}
                  </div>
                  <p className="rb-hint rb-screen-chat-bind-hint">Setelah impor selesai, buka 「Pengaturan → Aksesibilitas → Sentuh → AssistiveTouch」 sistem, dan atur 「Ketuk Dua Kali」 ke pintasan ini.</p>

                  <details className="rb-more rb-screen-chat-manual">
                    <summary>Perlu menyiapkan secara manual? Perluas langkah lengkap</summary>
                    <div className="rb-more-body">
                      <div className="rb-substep">
                        <i>1</i>
                        <div className="rb-substep-body">
                          <p><b>Buat pintasan baru</b>{" "}: Buat pintasan baru (bukan otomatisasi), beri nama seperti 「Obrolan Cepat Layar」.</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>2</i>
                        <div className="rb-substep-body">
                          <p><b>Ambil tangkapan layar dan kompres</b>{" "}: Tambahkan secara berurutan 「Ambil Tangkapan Layar」 → 「Ubah Ukuran Gambar」 (lebar 960, tinggi otomatis) → 「Konversi Gambar」 (JPEG) → 「Pengodean Base64」。</p>
                          <p className="rb-hint">Tambahkan 「Ekstrak Teks dari Gambar」, pilih gambar yang telah diubah ukurannya sebagai cadangan saat pengenalan gambar tidak tersedia.</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>3</i>
                        <div className="rb-substep-body">
                          <p><b>Kirim ke karakter</b>{" "}: Tambahkan 「Dapatkan Konten URL」, URL diisi:</p>
                          <div className="rb-code" onClick={() => copy(screenChatUrl, "Alamat Antarmuka")}><code>{screenChatUrl}</code><span className="rb-copy">menyalin</span></div>
                          <p>Metode pilih <b>POST</b>{" "}dan badan permintaan <b>JSON</b>{" "}, tambahkan 4 bidang teks:{" "}
                            <button type="button" className="rb-copychip" onClick={() => copy("token", "Nama bidang")}>token</button> isi token di bawah,{" "}
                            <button type="button" className="rb-copychip" onClick={() => copy("image", "Nama bidang")}>image</button> Sisipkan variabel Base64,{" "}
                            <button type="button" className="rb-copychip" onClick={() => copy("imageType", "Nama bidang")}>imageType</button> Isi <button type="button" className="rb-copychip" onClick={() => copy("image/jpeg", "Nilai bidang")}>image/jpeg</button>、
                            <button type="button" className="rb-copychip" onClick={() => copy("ocr", "Nama bidang")}>ocr</button> Sisipkan variabel teks gambar.</p>
                          {bridgeToken ? (
                            <div className="rb-code" onClick={() => copy(bridgeToken, "Token")}><code>{bridgeToken}</code><span className="rb-copy">menyalin</span></div>
                          ) : (
                            <p className="rb-hint">Token eksklusif Anda akan ditampilkan di sini setelah cloud pribadi terhubung.</p>
                          )}
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>4</i>
                        <div className="rb-substep-body">
                          <p><b>Munculkan Balasan</b>{" "}: Ambil nilai kamus dari 'Konten URL' <button type="button" className="rb-copychip" onClick={() => copy("reply", "Nama kunci")}>reply</button>{" "}dan gunakan 'Tampilkan Pemberitahuan' untuk memunculkannya.</p>
                          <p className="rb-hint">Juga dapat membaca <button type="button" className="rb-copychip" onClick={() => copy("error", "Nama kunci")}>error</button>{" "}dan menampilkan alasan saat permintaan gagal.</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>5</i>
                        <div className="rb-substep-body">
                          <p><b>Lingkaran Obrolan Lanjutan</b>{" "}: Tambahkan 'Ulangi' (15 kali), letakkan 'Minta Input' di dalamnya -&gt; POST alamat yang sama lagi ({" "}<button type="button" className="rb-copychip" onClick={() => copy("token", "Nama bidang")}>token</button> dan <button type="button" className="rb-copychip" onClick={() => copy("text", "Nama bidang")}>text</button>{" "}) -&gt; Dapatkan balasan -&gt; 'Tampilkan Pemberitahuan'.</p>
                          <p className="rb-hint">Cukup ketuk 'Batal' pada pop-up untuk mengakhiri percakapan ini.</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>6</i>
                        <div className="rb-substep-body">
                          <p><b>Tautkan Bola Apung</b>{" "}: Sistem 'Pengaturan -&gt; Aksesibilitas -&gt; Sentuh -&gt; AssistiveTouch', atur 'Ketuk Dua Kali' sebagai Pintasan ini.</p>
                          <p className="rb-hint">Izinkan izin jaringan dan tangkapan layar saat berjalan pertama kali; setiap balasan biasanya memakan waktu 3-8 detik.</p>
                        </div>
                      </div>
                    </div>
                  </details>
                </div>
              ) : null}

              {screenWizStep === 4 ? (
                <div className="rb-wiz-page">
                  <div className="rb-wiz-summary">
                    <b>Obrolan layar cepat</b>
                    <p>{editingScreenChat.characterId ? `${charName(editingScreenChat.characterId)} Akan menerima layar dan membalas secara terus-menerus di jendela obrolan asli.` : "Belum memilih peran"}</p>
                  </div>
                  <div className="rb-main-row">
                    <span className="rb-icchip">{RB_ICON_CHAT}</span>
                    <div className="rb-main-text">
                      <b>Aktifkan obrolan layar cepat</b>
                      <p>Setelah disimpan, Anda dapat menjeda atau melanjutkan kapan saja di kartu konfigurasi</p>
                    </div>
                    <button
                      type="button"
                      className={`rb-switch ${editingScreenChat.enabled ? "on" : ""}`}
                      onClick={() => setEditingScreenChat({ ...editingScreenChat, enabled: !editingScreenChat.enabled })}
                      aria-label={editingScreenChat.enabled ? "Setelah disimpan, nonaktifkan Obrolan Cepat Layar" : "Setelah disimpan, aktifkan Obrolan Cepat Layar"}
                    />
                  </div>
                  <p className="rb-hint">Penyimpanan hanya memperbarui konfigurasi di ponsel kecil, tidak akan membangun ulang cloud pribadi, atau menghapus riwayat obrolan atau sinkronisasi yang ada.</p>
                </div>
              ) : null}

              <div className="rb-wiz-nav">
                {screenWizStep > 1 ? (
                  <button type="button" className="rb-wiz-back" onClick={() => setScreenWizStep(screenWizStep - 1)} aria-label="Langkah sebelumnya">{RB_ICON_CHEVRON}</button>
                ) : null}
                <button
                  type="button"
                  className={`rb-wiz-next${(screenWizStep === 1 && !personalScreenChatReady) || (screenWizStep === 2 && !editingScreenChat.characterId) ? " dim" : ""}`}
                  onClick={screenWizNext}
                  aria-label={screenWizStep === 4 ? "Simpan Obrolan Cepat Layar" : "Langkah berikutnya"}
                >{screenWizStep === 4 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
              </div>
            </div>
          </div>
        ) : null}

        <nav className="rb-dock" aria-label="Alih Halaman">
          <button type="button" className={tab === "main" ? "active" : ""} onClick={() => setTab("main")} aria-label="Pengaturan & Tautan">{RB_ICON_GEAR}</button>
          <button type="button" className={tab === "history" ? "active" : ""} onClick={() => setTab("history")} aria-label="Terima Riwayat">{RB_ICON_HISTORY}</button>
        </nav>
      </div>
    </div>
  );
}
