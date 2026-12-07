"use client";

import { useState, useEffect, useMemo, type CSSProperties } from "react";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import {
    loadFollowUpConfig,
    saveFollowUpConfig,
    getDefaultFollowUpConfig,
    resolveUserIdentity,
} from "@/lib/settings-storage";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import type { UserIdentity } from "@/components/settings/user-identity";
import { getApiLogs, clearApiLogs, type DebugInfo } from "@/lib/chat-engine";
import type { FollowUpConfig } from "@/lib/settings-storage";
import { PageShell } from "@/components/ui/page-shell";
import { CHAT_APP_CSS_EXAMPLE } from "@/lib/css-examples";
import { Toggle } from "@/components/ui/form";
import { StickerManager } from "./sticker-manager";
import { ChatPluginManager } from "./chat-plugin-manager";
import { ChatPluginPageBoundary } from "./chat-plugin-page-boundary";
import { WalletPanel } from "./wallet-panel";
import { loadMomentsConfig, saveMomentsConfig, DEFAULT_MOMENTS_CONFIG, type MomentsInteractionConfig, getAllPosts } from "@/lib/moments-storage";
import { loadChatContacts } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { triggerImmediatePost } from "@/lib/moments-engine";
import type { Character } from "@/lib/character-types";
import { requestNotificationPermission } from "@/lib/browser-notification";
import { disableOfflinePush, enableOfflinePush, getOfflinePushState, isShellEnvironment, loadPushQuietHours, savePushQuietHours, sendTestOfflinePush, type OfflinePushState } from "@/lib/push-client";
import { isPersonalPushCloudActive, setPersonalPushCloudScheduled } from "@/lib/personal-push-cloud";
import { loadPushCloudScheduled, savePushCloudScheduled } from "@/lib/cloud-deploy-status";
import { armIdleReconnectBailout, armTimedWakeBailout, cancelBailoutKey, cancelBailoutPrefix } from "@/lib/push-bailout-client";
import { loadTimedWakeSchedules, makeTimedWakeId, removeTimedWakeSchedule, saveTimedWakeSchedule, type TimedWakeSchedule } from "@/lib/timed-wake-storage";
import { IDLE_RECONNECT_MAX_CONSECUTIVE, loadIdleReconnectRules, removeIdleReconnectRule, upsertIdleReconnectRule, type IdleReconnectRule } from "@/lib/idle-reconnect-storage";
import { addChatContact, createOrGetSession } from "@/lib/chat-storage";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { formatWalletAmount, getWalletBalance, loadWalletState, WALLET_UPDATED_EVENT } from "@/lib/wallet-storage";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import {
    Loader2,
    Bell,
    CloudUpload,
    ChevronRight,
    Clock,
    FileCode2,
    Heart,
    MessageSquare,
    MessageSquareDashed,
    Palette,
    Puzzle,
    Keyboard,
    Vibrate,
    Radio,
    RotateCcw,
    Moon,
    MoreHorizontal,
    Satellite,
    Send,
    X,
    SlidersHorizontal,
    Sticker,
    ThumbsUp,
    Trash2,
    User,
    type LucideIcon,
} from "lucide-react";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";

type UserProfilePanelProps = {
    onClose: () => void;
    className?: string;
};

const profileSettingsIconStyle = (color: string): CSSProperties => ({
    "--icon-color": color,
} as CSSProperties);

function ProfileSettingsIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
    return (
        <span className="chat-info-icon" style={profileSettingsIconStyle(color)}>
            <Icon size={22} strokeWidth={1.75} />
        </span>
    );
}

function ProfileSettingsSliderItem({
    icon,
    color,
    label,
    desc,
    value,
    valueLabel,
    min,
    max,
    step,
    onChange,
}: {
    icon: LucideIcon;
    color: string;
    label: string;
    desc?: string;
    value: number;
    valueLabel: string;
    min: number;
    max: number;
    step: number;
    onChange: (value: number) => void;
}) {
    return (
        <div className="menu-item profile-slider-item">
            <div className="profile-slider-header">
                <ProfileSettingsIcon icon={icon} color={color} />
                <div className="menu-label-group">
                    <span className="menu-label">{label}</span>
                    {desc && <span className="menu-desc">{desc}</span>}
                </div>
                <span className="profile-slider-current">{valueLabel}</span>
            </div>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={event => onChange(Number(event.target.value))}
                className="ui-slider profile-settings-slider"
            />
        </div>
    );
}

function readBrowserNotificationPermissionHint(): string {
    if (typeof window === "undefined") return "Izin browser saat ini: Tidak diketahui (render sisi server)";
    if (!("Notification" in window)) return "Izin browser saat ini: API Notifikasi tidak didukung";
    const permission = Notification.permission;
    const secureHint = window.isSecureContext ? "" : ";Saat ini bukan konteks HTTPS/keamanan";
    const originHint = `Situs saat ini: ${window.location.origin}`;
    if (permission === "granted") return `${originHint} ;Izin browser: diberikan (diberikan) ${secureHint}`;
    if (permission === "denied") return `${originHint} ;Izin browser: ditolak (ditolak) ${secureHint}`;
    return `${originHint} ;Izin browser: Tidak sah (default) ${secureHint}`;
}

function isBrowserNotificationGranted(): boolean {
    return typeof window !== "undefined"
        && "Notification" in window
        && Notification.permission === "granted";
}

/* ══════════════════════════════════════════
   Main export
   ══════════════════════════════════════════ */
export function UserProfilePanel({ onClose, className }: UserProfilePanelProps) {
    const [showFollowUpEditor, setShowFollowUpEditor] = useState(false);
    const [showApiLog, setShowApiLog] = useState(false);
    const [showStickerManager, setShowStickerManager] = useState(false);
    const [showPluginManager, setShowPluginManager] = useState(false);
    const [showCSSEditor, setShowCSSEditor] = useState(false);
    const [showMomentsSettings, setShowMomentsSettings] = useState(false);
    const [showWalletPanel, setShowWalletPanel] = useState(false);
    const [identity, setIdentity] = useState<UserIdentity | null>(null);
    const [notifEnabled, setNotifEnabled] = useState(false);
    const [notifHint, setNotifHint] = useState<string | null>(null);
    const [notifChecking, setNotifChecking] = useState(false);
    const [showPushSettings, setShowPushSettings] = useState(false);
    const [enterToSendEnabled, setEnterToSendEnabled] = useState(false);
    const [callVibrationEnabled, setCallVibrationEnabled] = useState(true);
    const [userStats, setUserStats] = useState({ chats: 0, moments: 0, visitors: 1234 });
    const [walletSummary, setWalletSummary] = useState(() => {
        const wallet = loadWalletState();
        return {
            totalLabel: formatWalletAmount(getWalletBalance(wallet)),
            cardCount: wallet.cards.length,
        };
    });

    useEffect(() => {
        setIdentity(resolveUserIdentity());
        const settings = loadChatAppSettings();
        const browserGranted = isBrowserNotificationGranted();
        setNotifEnabled(settings.browserNotificationsEnabled === true && browserGranted);
        setEnterToSendEnabled(settings.enterToSendEnabled === true);
        setCallVibrationEnabled(settings.callVibrationEnabled !== false);
        if (settings.browserNotificationsEnabled === true && !browserGranted) {
            setNotifHint(readBrowserNotificationPermissionHint());
        }
        const wallet = loadWalletState();
        setWalletSummary({
            totalLabel: formatWalletAmount(getWalletBalance(wallet)),
            cardCount: wallet.cards.length,
        });

        // Fetch dynamic user stats
        try {
            const contactsCount = loadChatContacts().length;
            const userPostsCount = getAllPosts().filter(p => p.authorType === "user").length;
            setUserStats({
                chats: contactsCount,
                moments: userPostsCount,
                visitors: 1234 + contactsCount * 17 + userPostsCount * 43 // simple deterministic mock equation
            });
        } catch (e) { }
    }, []);

    useEffect(() => {
        const syncWallet = () => {
            const wallet = loadWalletState();
            setWalletSummary({
                totalLabel: formatWalletAmount(getWalletBalance(wallet)),
                cardCount: wallet.cards.length,
            });
        };
        window.addEventListener(WALLET_UPDATED_EVENT, syncWallet);
        return () => window.removeEventListener(WALLET_UPDATED_EVENT, syncWallet);
    }, []);

    const handleNotificationToggle = async (enabled: boolean) => {
        if (notifChecking) return;

        if (!enabled) {
            setNotifEnabled(false);
            saveChatAppSettings({ ...loadChatAppSettings(), browserNotificationsEnabled: false });
            setNotifHint(`Tertutup. ${readBrowserNotificationPermissionHint()}`);
            return;
        }

        setNotifChecking(true);
        setNotifHint("Memeriksa izin pemberitahuan browser...");
        try {
            const granted = await requestNotificationPermission();
            const permissionHint = readBrowserNotificationPermissionHint();
            if (granted && isBrowserNotificationGranted()) {
                setNotifEnabled(true);
                saveChatAppSettings({ ...loadChatAppSettings(), browserNotificationsEnabled: true });
                setNotifHint(permissionHint);
            } else {
                setNotifEnabled(false);
                saveChatAppSettings({ ...loadChatAppSettings(), browserNotificationsEnabled: false });
                setNotifHint(permissionHint);
            }
        } finally {
            setNotifChecking(false);
        }
    };

    const handleEnterToSendToggle = (enabled: boolean) => {
        setEnterToSendEnabled(enabled);
        saveChatAppSettings({ ...loadChatAppSettings(), enterToSendEnabled: enabled });
    };

    const handleCallVibrationToggle = (enabled: boolean) => {
        setCallVibrationEnabled(enabled);
        saveChatAppSettings({ ...loadChatAppSettings(), callVibrationEnabled: enabled });
    };

    if (showFollowUpEditor) {
        return <FollowUpSettingsEditor onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowFollowUpEditor(false); }} />;
    }
    if (showPushSettings) {
        return <OfflinePushSettingsPage onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowPushSettings(false); }} />;
    }
    if (showPluginManager) {
        return (
            <ChatPluginPageBoundary page="Ekstensi" onClose={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowPluginManager(false); }}>
                <ChatPluginManager onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowPluginManager(false); }} />
            </ChatPluginPageBoundary>
        );
    }
    if (showApiLog) {
        return <ApiLogViewer onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowApiLog(false); }} />;
    }
    if (showCSSEditor) {
        return <ChatCSSEditor onBack={() => { setShowCSSEditor(false); }} />;
    }
    if (showStickerManager) {
        return <StickerManager onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowStickerManager(false); }} />;
    }
    if (showMomentsSettings) {
        return <InlineMomentsSettings onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowMomentsSettings(false); }} />;
    }
    if (showWalletPanel) {
        return <WalletPanel onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowWalletPanel(false); }} />;
    }

    return (
        <>
            <style>{`
                .user-profile-page-root {
                    background: var(--c-page-body-bg) !important;
                }
                .user-profile-page-root::before {
                    content: "";
                    position: absolute;
                    top: 0;
                    left: 0;
                    right: 0;
                    height: 300px;
                    pointer-events: none;
                    background: linear-gradient(135deg, color-mix(in srgb, #246bfd 12%, transparent) 0%, color-mix(in srgb, var(--c-success) 8%, transparent) 100%);
                    mask-image: linear-gradient(to bottom, black 50%, transparent 100%);
                    -webkit-mask-image: linear-gradient(to bottom, black 50%, transparent 100%);
                    z-index: 0;
                }
                .user-profile-page-root .page-header {
                    background: transparent !important;
                    backdrop-filter: none !important;
                    -webkit-backdrop-filter: none !important;
                    border-bottom: none !important;
                    z-index: 30;
                }
                .user-profile-page-root > .page-body {
                    position: absolute;
                    top: calc(var(--page-header-safe-top, 48px) + var(--page-header-content-height, 54px));
                    left: 0;
                    right: 0;
                    bottom: 0;
                    padding-top: 0 !important;
                    background: transparent !important;
                }
                .user-profile-page-root .page-title {
                    display: none;
                }
            `}</style>
            <PageShell title="" onBack={onClose} className={`user-profile-page-root ${className || ""}`}>
                <div className="relative z-[1] w-full max-w-2xl mx-auto flex flex-col pb-8">
                    
                    {/* User Info & Stats Block */}
                    <div className="flex items-center gap-5 px-6 pt-2 pb-4">
                        {/* Avatar */}
                        <div className="relative shrink-0">
                            <div className="w-[84px] h-[84px] rounded-full overflow-hidden bg-[var(--c-card)] border-2 border-white/50 shadow-sm flex items-center justify-center relative"
                                 style={{ boxShadow: "0 4px 20px rgba(0,0,0,0.06)" }}>
                                {identity?.avatarUrl ? (
                                    <img src={identity.avatarUrl} alt="User Avatar" className="w-full h-full object-cover" />
                                ) : (
                                    <User size={38} color="var(--c-icon)" />
                                )}
                            </div>
                        </div>

                        {/* Info & Stats */}
                        <div className="flex flex-col flex-1 justify-center gap-2">
                            {/* Top Row: Name and Identity Badge */}
                            <div className="flex items-center justify-between w-full mb-0.5">
                                <div className="ts-22 font-bold text-[var(--c-text-title)] leading-none truncate">{identity?.name || "Tidak ada identitas yang ditetapkan"}</div>
                                <div className="flex items-center gap-1.5 ts-11 font-medium bg-black/5 dark:bg-white/10 px-2 py-0.5 rounded-full shrink-0 text-[var(--c-text)] opacity-80">
                                    <span className="w-1.5 h-1.5 rounded-full bg-blue-400 inline-block" />
                                    {" "}Seluler daring
                                </div>
                            </div>

                            {/* Data Stats inline */}
                            <div className="flex items-center justify-between w-full ts-12 text-[var(--c-text-title)] font-medium mt-0.5">
                                <span className="opacity-80">Chatting <span className="font-bold opacity-100">{userStats.chats}</span></span>
                                <span className="opacity-20 text-[calc(10px*var(--app-text-scale,1))] transform scale-y-125">|</span>
                                <span className="opacity-80">Moments <span className="font-bold opacity-100">{userStats.moments}</span></span>
                                <span className="opacity-20 text-[calc(10px*var(--app-text-scale,1))] transform scale-y-125">|</span>
                                <span className="opacity-80">Visitors <span className="font-bold opacity-100">{userStats.visitors}</span></span>
                            </div>
                        </div>
                    </div>



                    <button
                        type="button"
                        className="mx-4 mb-4 rounded-2xl overflow-hidden text-left relative min-h-[132px] p-5 flex flex-col justify-between"
                        onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowWalletPanel(true); }}
                        style={{ background: "#eaf5ff", boxShadow: "0 8px 24px rgba(0,0,0,0.025)", border: "1px solid rgba(255,255,255,0.72)", color: "#172033" }}
                    >
                        <div className="relative flex items-start justify-between gap-4">
                            <div>
                                <div className="ts-11 font-semibold opacity-70 tracking-[0.18em] uppercase">Real Balance</div>
                                <div className="ts-30 font-semibold mt-2" style={{ fontFamily: "Georgia, serif" }}>{walletSummary.totalLabel}</div>
                            </div>
                            <span className="ts-11 font-semibold opacity-70 tracking-[0.18em] shrink-0" style={{ color: "#172033" }}>{walletSummary.cardCount}{" "}kartu bank</span>
                        </div>
                        <div className="relative flex items-center justify-between gap-3">
                            <span className="ts-12 opacity-75">Manajemen saldo · Kartu bank dan laporan</span>
                            <span className="h-8 px-3 rounded-full bg-white/70 border border-white/80 ts-12 font-semibold flex items-center gap-1" style={{ color: "#246bfd" }}>
                                Memeriksa{" "}
                                <ChevronRight size={14} />
                            </span>
                        </div>
                    </button>

                    {/* Quick Features Row */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl flex items-center justify-between p-4 px-6"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex flex-col items-center gap-2 flex-1" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowMomentsSettings(true); }}>
                            <div className="w-[42px] h-[42px] rounded-[14px] bg-[color-mix(in_srgb,var(--c-warning)_15%,transparent)] text-[var(--c-warning)] flex items-center justify-center">
                                <Radio size={22} strokeWidth={2} />
                            </div>
                            <span className="ts-12 font-semibold text-[var(--c-text-title)]">Interaksi dalam Momen</span>
                        </button>
                        <button className="flex flex-col items-center gap-2 flex-1" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowStickerManager(true); }}>
                            <div className="w-[42px] h-[42px] rounded-[14px] bg-[#10b981]/15 text-[#10b981] flex items-center justify-center">
                                <Sticker size={22} strokeWidth={2} />
                            </div>
                            <span className="ts-12 font-semibold text-[var(--c-text-title)]">Gudang Emotikon</span>
                        </button>
                        <button className="flex flex-col items-center gap-2 flex-1" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowCSSEditor(true); }}>
                            <div className="w-[42px] h-[42px] rounded-[14px] bg-[color-mix(in_srgb,var(--c-danger)_15%,transparent)] text-[var(--c-danger)] flex items-center justify-center">
                                <Palette size={22} strokeWidth={2} />
                            </div>
                            <span className="ts-12 font-semibold text-[var(--c-text-title)]">Penampilan CSS</span>
                        </button>
                    </div>

                    {/* 主动消息 */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowFollowUpEditor(true); }}>
                            <Send size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Aturan tindak lanjut dan kontrol penundaan</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">Atur frekuensi balasan aktif dan interval waktu karakter</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowPushSettings(true); }}>
                            <Satellite size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Pesan push dan terjadwal offline</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">Meskipun Anda mematikan latar belakang, Anda masih dapat menerima pemberitahuan push, periode tenang, dan pesan proaktif terjadwal.</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                    </div>

                    {/* 输入与提醒 */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <div className="flex items-center gap-3 py-3 w-full border-b border-[color-mix(in_srgb,var(--c-card-border)_20%,transparent)]">
                            <Keyboard size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Masuk untuk mengirim</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">Setelah dibuka, Enter dikirim dan Shift+Enter digunakan untuk membungkus garis.</span>
                            </div>
                            <Toggle checked={enterToSendEnabled} onChange={handleEnterToSendToggle} />
                        </div>

                        <div className="flex items-center gap-3 py-3 w-full border-b border-[color-mix(in_srgb,var(--c-card-border)_20%,transparent)]">
                            <Vibrate size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Bergetar untuk panggilan suara/video masuk</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">Telepon bergetar ketika karakter memanggil dan menunggu untuk dijawab (halaman web iOS tidak mendukung getaran)</span>
                            </div>
                            <Toggle checked={callVibrationEnabled} onChange={handleCallVibrationToggle} />
                        </div>

                        <div className="flex items-center gap-3 py-3 w-full">
                            <Bell size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Pemberitahuan latar belakang peramban</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">{notifHint || "Izinkan pengingat spanduk pesan baru muncul saat halaman web berada di latar belakang"}</span>
                            </div>
                            <Toggle checked={notifEnabled} disabled={notifChecking} onChange={handleNotificationToggle} />
                        </div>
                    </div>

                    {/* 高级工具 */}
                    <div className="mx-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex items-center gap-3 py-3.5 w-full border-b border-[color-mix(in_srgb,var(--c-card-border)_20%,transparent)]" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowPluginManager(true); }}>
                            <Puzzle size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Ekstensi</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">Plug-in JS mencegat saluran obrolan, memasukkan kata-kata cepat, dan merender antarmuka dengan bebas</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>

                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowApiLog(true); }}>
                            <FileCode2 size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Log model besar panggilan bawah</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">Lihat aliran data mentah model besar dalam komunikasi jaringan</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                    </div>
                </div>
            </PageShell>
        </>
    );
}


/* ══════════════════════════════════════════
   Chat CSS Editor (sub-page)
   ══════════════════════════════════════════ */
function ChatCSSEditor({ onBack }: { onBack: () => void }) {
    const [css, setCss] = useState(() => kvGet("chat-app-custom-css") || "");

    const handleApply = () => {
        const trimmed = css.trim();
        if (trimmed) kvSet("chat-app-custom-css", trimmed);
        else kvRemove("chat-app-custom-css");
        window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
    };

    const handleClear = () => {
        setCss("");
        kvRemove("chat-app-custom-css");
        window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
    };

    return (
        <PageShell title="CSS khusus" onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); onBack(); }}>
            <div className="p-4 flex flex-col gap-3 flex-1">
                <div className="ts-12 text-[var(--c-text)] opacity-70">
                    Masukkan CSS di sini untuk menyesuaikan gaya halaman obrolan (daftar kontak, lingkaran teman, gaya default ruang obrolan, dll.). Prioritas CSS untuk masing-masing ruang obrolan lebih tinggi.
                </div>
                <textarea
                    value={css}
                    onChange={(e) => setCss(e.target.value)}
                    placeholder="/* Masukkan CSS untuk menyesuaikan gaya halaman obrolan... */"
                    className="ui-textarea font-mono ts-13 leading-relaxed flex-1"
                    style={{ minHeight: 280, resize: "none", scrollbarWidth: "none" }}
                />
                <div className="flex gap-2 items-center">
                    <CSSSchemeBar target="chat_app" currentCSS={css} onLoad={setCss} />
                    <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setCss(CHAT_APP_CSS_EXAMPLE)}>Contoh</button>
                    <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={handleClear}>Jernih</button>
                    <button type="button" className="ui-btn ui-btn-soft-action flex-1" onClick={handleApply}>aplikasi</button>
                </div>
            </div>
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   Follow-Up Settings Editor (sub-page)
   ══════════════════════════════════════════ */
function FollowUpSettingsEditor({ onBack }: { onBack: () => void }) {
    const defaults = getDefaultFollowUpConfig();
    const [config, setConfig] = useState<FollowUpConfig>(defaults);

    useEffect(() => {
        setConfig(loadFollowUpConfig());
    }, []);

    const updateConfig = (patch: Partial<FollowUpConfig>) => {
        const next = { ...config, ...patch };
        setConfig(next);
        saveFollowUpConfig(next);
    };

    const handleResetDefaults = () => {
        setConfig(defaults);
        saveFollowUpConfig(defaults);
    };

    return (
        <PageShell title="Pengaturan tindak lanjut" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu profile-settings-menu">
                <p className="menu-group-desc mx-2">
                    Perhitungan penundaan : nilai kecemasan ={" "}{config.anxietyThreshold} → {config.anxietyMaxDelay}{" "}Detik, nilai kecemasan = 100→ {config.anxietyMinDelay}{" "}detik, interpolasi linier menengah. Nilai kecemasan&lt;{" "}{config.anxietyThreshold}{" "}Tidak ada waktu untuk mengejar ketinggalan.
                </p>
                <div className="menu-group">
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={SlidersHorizontal} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group">
                            <span className="menu-label">Nama bidang nilai status</span>
                            <span className="menu-desc">Digunakan untuk membaca nilai kecemasan pada keadaan karakter</span>
                        </div>
                        <div className="menu-right">
                            <input
                                value={config.anxietyFieldName}
                                onChange={e => updateConfig({ anxietyFieldName: e.target.value })}
                                className="w-[100px] text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                            />
                        </div>
                    </div>
                    <ProfileSettingsSliderItem
                        icon={Heart}
                        color={CONTENT_APP_ACCENTS.moments}
                        label="ambang batas kecemasan"
                        desc={`lebih rendah dari ${config.anxietyThreshold} Tidak memicu tindak lanjut`}
                        value={config.anxietyThreshold}
                        valueLabel={`${config.anxietyThreshold}%`}
                        min={0}
                        max={100}
                        step={5}
                        onChange={v => updateConfig({ anxietyThreshold: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={CONTENT_APP_ACCENTS.calendar}
                        label="penantian terpendek"
                        desc="Digunakan ketika kecemasan = 100"
                        value={config.anxietyMinDelay}
                        valueLabel={`${config.anxietyMinDelay} Kedua`}
                        min={5}
                        max={300}
                        step={5}
                        onChange={v => updateConfig({ anxietyMinDelay: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={BINDING_ACCENTS.voice}
                        label="menunggu paling lama"
                        desc="Digunakan ketika kecemasan = ambang batas"
                        value={config.anxietyMaxDelay}
                        valueLabel={`${config.anxietyMaxDelay} Kedua`}
                        min={15}
                        max={600}
                        step={15}
                        onChange={v => updateConfig({ anxietyMaxDelay: v })}
                    />
                </div>

                {/* Reset button */}
                <div className="menu-group">
                    <button className="menu-item" onClick={handleResetDefaults}>
                        <ProfileSettingsIcon icon={RotateCcw} color={BINDING_ACCENTS.regex} />
                        <div className="menu-label-group"><span className="menu-label menu-label-danger">Kembalikan default</span></div>
                    </button>
                </div>

            </div>
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   API Log Viewer (sub-page)
   ══════════════════════════════════════════ */
function ApiLogViewer({ onBack }: { onBack: () => void }) {
    const [logs, setLogs] = useState<DebugInfo[]>([]);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    // 来源过滤：hiddenSources 里记录被取消勾选的来源；空集 = 全部显示。
    // 选择器收进右上角三点按钮打开的底部弹窗，列表区不再占一块
    const [hiddenSources, setHiddenSources] = useState<Set<string>>(new Set());
    const [sourcePickerOpen, setSourcePickerOpen] = useState(false);

    useEffect(() => {
        setLogs([...getApiLogs()].reverse());
    }, []);

    // 从日志里提取所有来源（聊天角色名 / 记忆总结·角色名 等标签）
    const allSources = useMemo(() => {
        const set = new Set<string>();
        for (const log of logs) set.add(log.characterName || "Tidak ada sumber yang disebutkan");
        return [...set].sort();
    }, [logs]);

    const toggleSource = (source: string) => {
        setHiddenSources(prev => {
            const next = new Set(prev);
            if (next.has(source)) next.delete(source); else next.add(source);
            return next;
        });
    };

    // 全部勾选 = 清空隐藏集；全部取消 = 隐藏所有来源
    const allChecked = hiddenSources.size === 0;
    const toggleAll = () => {
        if (allChecked) setHiddenSources(new Set(allSources));
        else setHiddenSources(new Set());
    };

    const visibleLogs = useMemo(() => {
        if (hiddenSources.size === 0) return logs;
        return logs.filter(log => !hiddenSources.has(log.characterName || "Tidak ada sumber yang disebutkan"));
    }, [logs, hiddenSources]);

    const handleClear = () => {
        clearApiLogs();
        setLogs([]);
    };

    const formatTime = (ts: string) => {
        const d = new Date(ts);
        return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
    };

    return (
        <PageShell
            title="Rekaman latar belakang"
            onBack={onBack}
            className="absolute inset-0 z-[100]"
            rightAction={logs.length > 0 ? (
                <button
                    type="button"
                    className="page-back-btn"
                    onClick={() => setSourcePickerOpen(true)}
                    title="Pemfilteran sumber"
                    aria-label="Pemfilteran sumber"
                >
                    <MoreHorizontal size={22} strokeWidth={1.5} />
                </button>
            ) : undefined}
        >
            <div className="page-menu">
                {logs.length === 0 ? (
                    <div className="ui-empty">
                        <span className="menu-desc">Belum ada catatan panggilan API</span>
                    </div>
                ) : (
                    <>
                        {/* 来源过滤：右上角三点打开的底部弹窗，样式同记忆库的「记忆来源」 */}
                        {sourcePickerOpen ? (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setSourcePickerOpen(false)}>
                                <div className="modal-sheet memory-source-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button
                                            type="button"
                                            className="ui-bare-btn ts-12 font-semibold text-[var(--c-icon-active)]"
                                            onClick={toggleAll}
                                        >
                                            {allChecked ? "Pilih tidak ada" : "Pilih semua"}
                                        </button>
                                        <h3 className="modal-title">Pemfilteran sumber</h3>
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={() => setSourcePickerOpen(false)}><X size={18} /></button>
                                    </div>
                                    <div className="modal-body modal-body-tight" data-ui="modal-body">
                                        <div className="memory-source-chips" style={{ "--chip-accent": "var(--c-icon-active)" } as CSSProperties}>
                                            {allSources.map(src => {
                                                const isChecked = !hiddenSources.has(src);
                                                return (
                                                    <button
                                                        key={src}
                                                        type="button"
                                                        className="memory-source-chip"
                                                        data-off={isChecked ? undefined : ""}
                                                        aria-pressed={isChecked}
                                                        title={src}
                                                        onClick={() => toggleSource(src)}
                                                    >
                                                        {src}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : null}

                        {visibleLogs.length === 0 ? (
                            <div className="ui-empty">
                                <span className="menu-desc">Tidak ada catatan panggilan dalam pemfilteran sumber saat ini</span>
                            </div>
                        ) : (
                        <div className="flex flex-col gap-3">
                            {visibleLogs.map(log => {
                                const isOpen = expandedId === log.id;
                                return (
                                    <div key={log.id} className="menu-group">
                                        <button
                                            onClick={() => setExpandedId(isOpen ? null : log.id)}
                                            className="menu-item"
                                        >
                                            <div className="menu-label-group">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    {log.characterName && (
                                                        <span className="ts-11 font-semibold text-white bg-[var(--c-icon-active)] rounded-[4px] px-[6px] py-[1px] shrink-0">
                                                            {log.characterName}
                                                        </span>
                                                    )}
                                                    <span className="menu-label font-semibold">{formatTime(log.timestamp)}</span>
                                                    <span className="menu-desc">{log.messages.length} pesan</span>
                                                </div>
                                                <div className="menu-desc mt-1 flex gap-3 flex-wrap">
                                                    {log.model && <span>Model: {log.model}</span>}
                                                    {log.usage && (
                                                        <span>Tokens: {log.usage.prompt_tokens ?? "—"} / {log.usage.completion_tokens ?? "—"} / {log.usage.total_tokens ?? "—"}</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="menu-right">
                                                <ChevronRight
                                                    size={16}
                                                    className="ui-chevron-flip"
                                                    {...(isOpen ? { "data-open": "" } : {})}
                                                />
                                            </div>
                                        </button>

                                        {isOpen && (
                                            <div className="api-log-panel">
                                                <div className="font-bold px-1 pt-3 pb-2 text-[var(--c-warning)]">
                                                    Prompt ({log.messages.length} pesan)
                                                </div>
                                                {log.messages.map((m, i) => (
                                                    <div key={i} className="api-log-entry" data-role={m.role}>
                                                        <div className="flex items-center gap-[6px] mb-1 flex-wrap">
                                                            <span className="font-bold text-[var(--log-role-color)]">
                                                                [{i}] {m.role}
                                                            </span>
                                                            {(m as any).marker && (
                                                                <span className="api-log-marker">
                                                                    {(m as any).marker}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="whitespace-pre-wrap break-all leading-[1.4]">
                                                            {m.content}
                                                        </div>
                                                    </div>
                                                ))}
                                                {log.reasoning && (
                                                    <>
                                                        <div className="font-bold px-1 pt-3 pb-2 text-[var(--c-warning)]">
                                                            Pemikiran
                                                        </div>
                                                        <div className="api-log-reasoning whitespace-pre-wrap break-all leading-[1.4]">
                                                            {log.reasoning}
                                                        </div>
                                                    </>
                                                )}
                                                <div className="font-bold mt-3 mb-[6px] text-[var(--c-danger)]">Balasan asli AI</div>
                                                <div className="api-log-response whitespace-pre-wrap break-all leading-[1.4]">
                                                    {log.rawResponse}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        )}

                        {/* Clear button */}
                        <div className="menu-group mt-4">
                            <button className="menu-item" onClick={handleClear}>
                                <div className="menu-icon"><Trash2 size={18} color="var(--c-icon)" /></div>
                                <div className="menu-label-group"><span className="menu-label menu-label-danger">catatan yang jelas</span></div>
                            </button>
                        </div>
                    </>
                )}

            </div>
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   Inline Moments Interaction Settings (testing)
   ══════════════════════════════════════════ */
function InlineMomentsSettings({ onBack }: { onBack: () => void }) {
    const [config, setConfig] = useState<MomentsInteractionConfig>(loadMomentsConfig);
    const [editingBilingualPrompt, setEditingBilingualPrompt] = useState(false);
    const [bilingualPromptDraft, setBilingualPromptDraft] = useState(config.bilingualTranslationPrompt);
    const [showCharPicker, setShowCharPicker] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [posting, setPosting] = useState(false);
    const [showAutoPostList, setShowAutoPostList] = useState(false);

    const contacts = loadChatContacts();
    const chars = loadCharacters();
    const enriched = contacts
        .map(c => ({ ...c, char: chars.find(ch => ch.id === c.characterId) }))
        .filter(c => c.char) as (typeof contacts[number] & { char: Character })[];

    const update = (patch: Partial<MomentsInteractionConfig>) => {
        const next = { ...config, ...patch };
        setConfig(next);
        saveMomentsConfig(next);
    };

    // 自动发帖角色开关：只拦调度发帖；评论/点赞/手动立即发帖不受影响
    const disabledAutoPostIds = new Set(config.autoPostDisabledCharacterIds);
    // 徽标只统计好友范围内被关闭的——生成配角会被预置进禁用名单但未必是好友
    const disabledContactCount = enriched.filter(c => disabledAutoPostIds.has(c.characterId)).length;
    const toggleAutoPost = (characterId: string, enabled: boolean) => {
        const next = new Set(config.autoPostDisabledCharacterIds);
        if (enabled) next.delete(characterId); else next.add(characterId);
        update({ autoPostDisabledCharacterIds: [...next] });
    };

    const openBilingualPromptEditor = () => {
        setBilingualPromptDraft(config.bilingualTranslationPrompt || DEFAULT_MOMENTS_CONFIG.bilingualTranslationPrompt);
        setEditingBilingualPrompt(true);
    };

    const saveBilingualPromptDraft = () => {
        update({ bilingualTranslationPrompt: bilingualPromptDraft });
        setEditingBilingualPrompt(false);
    };

    const toggleSelect = (charId: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(charId)) next.delete(charId); else next.add(charId);
            return next;
        });
    };

    const handleBatchPost = () => {
        if (selectedIds.size === 0 || posting) return;
        setPosting(true);
        setShowCharPicker(false);
        triggerImmediatePost([...selectedIds]);
        setSelectedIds(new Set());
    };

    useEffect(() => {
        const handler = () => setPosting(false);
        window.addEventListener("moments-immediate-post-done", handler);
        return () => window.removeEventListener("moments-immediate-post-done", handler);
    }, []);

    return (
        <PageShell title="Pengaturan interaksi momen" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu profile-settings-menu">
                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={Radio}
                        color={CONTENT_APP_ACCENTS.moments}
                        label="Interval posting minimum"
                        desc={`${config.postIntervalMinHours}-${config.postIntervalMaxHours} rentang jam`}
                        value={config.postIntervalMinHours}
                        valueLabel={`${config.postIntervalMinHours} Jam`}
                        min={1}
                        max={48}
                        step={1}
                        onChange={v => update({ postIntervalMinHours: Math.min(v, config.postIntervalMaxHours) })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={BINDING_ACCENTS.voice}
                        label="Interval posting maksimum"
                        desc="Batas waktu tunggu posting otomatis"
                        value={config.postIntervalMaxHours}
                        valueLabel={`${config.postIntervalMaxHours} Jam`}
                        min={1}
                        max={72}
                        step={1}
                        onChange={v => update({ postIntervalMaxHours: Math.max(v, config.postIntervalMinHours) })}
                    />
                </div>

                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={MessageSquare}
                        color={CONTENT_APP_ACCENTS.chat}
                        label="Penundaan komentar pertama"
                        desc="Tunggu waktu untuk komentar pertama setelah posting"
                        value={config.firstCommentDelaySec}
                        valueLabel={`${config.firstCommentDelaySec} Kedua`}
                        min={5}
                        max={600}
                        step={5}
                        onChange={v => update({ firstCommentDelaySec: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={MessageSquareDashed}
                        color={CONTENT_APP_ACCENTS.group_chat}
                        label="Interval komentar tindak lanjut"
                        desc="Waktu tunggu antar komentar berturut-turut"
                        value={config.commentGapSec}
                        valueLabel={`${config.commentGapSec} Kedua`}
                        min={5}
                        max={300}
                        step={5}
                        onChange={v => update({ commentGapSec: v })}
                    />
                </div>

                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={MessageSquare}
                        color={BINDING_ACCENTS.api}
                        label="Probabilitas komentar"
                        desc="Probabilitas karakter berkomentar setelah melihat momen"
                        value={Math.round(config.commentProb * 100)}
                        valueLabel={`${Math.round(config.commentProb * 100)}%`}
                        min={0}
                        max={100}
                        step={5}
                        onChange={v => update({ commentProb: v / 100 })}
                    />
                    <ProfileSettingsSliderItem
                        icon={ThumbsUp}
                        color={CONTENT_APP_ACCENTS.shopping}
                        label="Probabilitas suka"
                        desc="Probabilitas karakter menyukai setelah melihat momen"
                        value={Math.round(config.likeProb * 100)}
                        valueLabel={`${Math.round(config.likeProb * 100)}%`}
                        min={0}
                        max={100}
                        step={5}
                        onChange={v => update({ likeProb: v / 100 })}
                    />
                </div>

                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={CONTENT_APP_ACCENTS.calendar}
                        label="Penundaan interaksi NPC"
                        desc="Penundaan interaksi NPC pada momen"
                        value={config.npcReactionDelayMin}
                        valueLabel={`${config.npcReactionDelayMin} menit`}
                        min={1}
                        max={60}
                        step={1}
                        onChange={v => update({ npcReactionDelayMin: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Bell}
                        color={BINDING_ACCENTS.embedding}
                        label="Penundaan balasan karakter ke komentar NPC"
                        desc="Waktu tunggu sebelum karakter membalas komentar NPC"
                        value={config.replyDelaySec}
                        valueLabel={`${config.replyDelaySec} Kedua`}
                        min={1}
                        max={30}
                        step={1}
                        onChange={v => update({ replyDelaySec: v })}
                    />
                </div>

                <div className="menu-group">
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={MessageSquare} color={CONTENT_APP_ACCENTS.moments} />
                        <div className="menu-label-group">
                            <span className="menu-label">Terjemahan bilingual Momen</span>
                            <span className="menu-desc">Terjemahan bahasa Cina otomatis untuk postingan, komentar, dan balasan bahasa asing</span>
                        </div>
                        <div className="menu-right">
                            <Toggle
                                checked={config.bilingualTranslationEnabled}
                                onChange={checked => update({ bilingualTranslationEnabled: checked })}
                            />
                        </div>
                    </div>
                    {config.bilingualTranslationEnabled && (
                        <>
                            <div className="menu-item">
                                <ProfileSettingsIcon icon={MessageSquareDashed} color={BINDING_ACCENTS.voice} />
                                <div className="menu-label-group">
                                    <span className="menu-label">Ciutkan terjemahan bahasa Mandarin</span>
                                    <span className="menu-desc">Setelah ditutup, ini akan memperluas bahasa Mandarin secara langsung secara default.</span>
                                </div>
                                <div className="menu-right">
                                    <Toggle
                                        checked={config.collapseBilingualTranslation}
                                        onChange={checked => update({ collapseBilingualTranslation: checked })}
                                    />
                                </div>
                            </div>
                            <button className="menu-item" onClick={openBilingualPromptEditor}>
                                <ProfileSettingsIcon icon={FileCode2} color={BINDING_ACCENTS.api} />
                                <div className="menu-label-group">
                                    <span className="menu-label">Prompt bilingual Momen</span>
                                </div>
                                <div className="menu-right">
                                    <span className="menu-desc mr-1">
                                        {config.bilingualTranslationPrompt === DEFAULT_MOMENTS_CONFIG.bilingualTranslationPrompt ? "bawaan" : "Disesuaikan"}
                                    </span>
                                    <ChevronRight size={16} />
                                </div>
                            </button>
                        </>
                    )}
                </div>

                <div className="menu-group">
                    <div className="menu-item" onClick={() => setShowAutoPostList(!showAutoPostList)} style={{ cursor: "pointer" }}>
                        <ProfileSettingsIcon icon={Radio} color={CONTENT_APP_ACCENTS.moments} />
                        <div className="menu-label-group">
                            <span className="menu-label">Karakter posting otomatis</span>
                            <span className="menu-desc">
                                {disabledContactCount > 0
                                    ? `Dinonaktifkan ${disabledContactCount} Posting otomatis untuk {0} karakter`
                                    : "Semua karakter teman akan memposting secara otomatis pada interval tertentu"}
                            </span>
                        </div>
                        <div className="menu-right">
                            <ChevronRight size={16} style={showAutoPostList ? { transform: "rotate(90deg)" } : undefined} />
                        </div>
                    </div>
                    {showAutoPostList && enriched.map(c => (
                        <div key={c.characterId} className="menu-item" style={{ cursor: "default" }}>
                            <div className="chat-contact-avatar" style={{ width: 32, height: 32 }}>
                                {c.char.avatar ? <img src={c.char.avatar} alt="" /> : <ChatFallbackAvatar />}
                            </div>
                            <div className="menu-label-group">
                                <span className="menu-label">{c.char.name}</span>
                            </div>
                            <div className="menu-right">
                                <Toggle
                                    checked={!disabledAutoPostIds.has(c.characterId)}
                                    onChange={checked => toggleAutoPost(c.characterId, checked)}
                                />
                            </div>
                        </div>
                    ))}
                    {showAutoPostList && enriched.length === 0 && (
                        <div className="menu-item" style={{ cursor: "default" }}>
                            <div className="menu-label-group"><span className="menu-desc">Belum ada karakter teman</span></div>
                        </div>
                    )}
                </div>

                <div className="menu-group">
                    <div className="menu-item" onClick={() => setShowCharPicker(!showCharPicker)} style={{ cursor: "pointer" }}>
                        <ProfileSettingsIcon icon={Send} color={CONTENT_APP_ACCENTS.chat} />
                        <div className="menu-label-group">
                            <span className="menu-label">Posting sekarang</span>
                            <span className="menu-desc">{posting ? "Memposting..." : "Pilih karakter untuk memposting momen sekarang"}</span>
                        </div>
                        {showCharPicker && selectedIds.size > 0 && (
                            <button className="ui-btn ui-btn-success ts-12" style={{ padding: "4px 12px" }}
                                onClick={e => { e.stopPropagation(); handleBatchPost(); }}
                            >Posting ({" "}{selectedIds.size})</button>
                        )}
                    </div>
                    {showCharPicker && (
                        <div className="chat-contact-list">
                            {enriched.map(c => (
                                <div key={c.characterId} className="chat-contact-item" onClick={() => toggleSelect(c.characterId)}>
                                    <div className="chat-contact-avatar"
                                        style={selectedIds.has(c.characterId) ? { outline: "3px solid var(--c-success)", outlineOffset: "2px" } : undefined}
                                    >
                                        {c.char.avatar ? (
                                            <img src={c.char.avatar} alt="" />
                                        ) : (
                                            <ChatFallbackAvatar />
                                        )}
                                    </div>
                                    <span className="chat-contact-name">{c.char.name}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <div className="menu-group">
                    <button className="menu-item" onClick={() => { setConfig(DEFAULT_MOMENTS_CONFIG); saveMomentsConfig(DEFAULT_MOMENTS_CONFIG); }}>
                        <ProfileSettingsIcon icon={RotateCcw} color={BINDING_ACCENTS.regex} />
                        <div className="menu-label-group"><span className="menu-label menu-label-danger">Kembalikan default</span></div>
                    </button>
                </div>

            </div>
            {editingBilingualPrompt && (
                <div className="modal-overlay">
                    <div className="modal-dialog chat-bilingual-prompt-dialog">
                        <div className="ts-17 font-semibold text-center text-[var(--c-text)]">Prompt bilingual Momen</div>
                        <textarea
                            className="ui-input chat-bilingual-prompt-textarea"
                            value={bilingualPromptDraft}
                            onChange={event => setBilingualPromptDraft(event.target.value)}
                        />
                        <div className="flex gap-3 w-full">
                            <button
                                onClick={() => setBilingualPromptDraft(DEFAULT_MOMENTS_CONFIG.bilingualTranslationPrompt)}
                                className="ui-btn ui-btn-outline flex-1"
                            >
                                Kembalikan default
                            </button>
                            <button onClick={() => setEditingBilingualPrompt(false)} className="ui-btn ui-btn-ghost flex-1">
                                Batal
                            </button>
                            <button onClick={saveBilingualPromptDraft} className="ui-btn ui-btn-success flex-1">
                                Simpan
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   Offline Push & Timed Messages (sub-page)
   ══════════════════════════════════════════ */
function OfflinePushSettingsPage({ onBack }: { onBack: () => void }) {
    const [offlinePushState, setOfflinePushState] = useState<OfflinePushState>("unsupported");
    const [isShellApp, setIsShellApp] = useState(false);
    const [offlinePushBusy, setOfflinePushBusy] = useState(false);
    const [offlinePushHint, setOfflinePushHint] = useState<string | null>(null);
    const [personalCloudActive, setPersonalCloudActive] = useState(false);
    const [pushCloudScheduled, setPushCloudScheduled] = useState(() => loadPushCloudScheduled());
    const [pushScheduleBusy, setPushScheduleBusy] = useState(false);
    const [pushScheduleHint, setPushScheduleHint] = useState("");

    const handleTogglePushCloudSchedule = async (enabled: boolean) => {
        if (pushScheduleBusy) return;
        setPushScheduleBusy(true);
        setPushScheduleHint("");
        try {
            await setPersonalPushCloudScheduled(enabled);
            savePushCloudScheduled(enabled);
            setPushCloudScheduled(enabled);
            setPushScheduleHint(enabled ? "Tugas cloud telah diaktifkan." : "Tugas cloud dinonaktifkan, konsumsi kuota nol; aktifkan kembali untuk memulihkan.");
        } catch (error) {
            setPushScheduleHint(error instanceof Error ? error.message : String(error));
        } finally {
            setPushScheduleBusy(false);
        }
    };
    const storedQuiet = loadPushQuietHours().match(/^(\d{1,2}):(\d{2})\s*[-~—]\s*(\d{1,2}):(\d{2})$/);
    const [quietEnabled, setQuietEnabled] = useState(Boolean(storedQuiet));
    const [quietStart, setQuietStart] = useState(storedQuiet ? `${storedQuiet[1].padStart(2, "0")}:${storedQuiet[2]}` : "23:00");
    const [quietEnd, setQuietEnd] = useState(storedQuiet ? `${storedQuiet[3].padStart(2, "0")}:${storedQuiet[4]}` : "08:00");
    const [timedSchedules, setTimedSchedules] = useState<TimedWakeSchedule[]>([]);
    const [idleRules, setIdleRules] = useState<IdleReconnectRule[]>([]);
    const [tmMode, setTmMode] = useState<"idle" | "once">("idle");
    const [tmCharId, setTmCharId] = useState("");
    const [tmValue, setTmValue] = useState("60");
    const [tmUnit, setTmUnit] = useState<"minute" | "hour" | "day">("minute");
    const [tmIdleValue, setTmIdleValue] = useState("5");
    const [tmIdleUnit, setTmIdleUnit] = useState<"minute" | "hour" | "day">("minute");
    const [tmHint, setTmHint] = useState<string | null>(null);
    const [tmBusy, setTmBusy] = useState(false);

    const refreshTimedSchedules = () => {
        setTimedSchedules(loadTimedWakeSchedules().slice().sort((a, b) => a.fireAt - b.fireAt));
        setIdleRules(loadIdleReconnectRules().slice().sort((a, b) => a.createdAt - b.createdAt));
    };

    useEffect(() => {
        setIsShellApp(isShellEnvironment());
        setPersonalCloudActive(isPersonalPushCloudActive());
        void getOfflinePushState().then(setOfflinePushState);
        refreshTimedSchedules();
    }, []);

    const handleOfflinePushToggle = async (enabled: boolean) => {
        if (offlinePushBusy) return;
        setOfflinePushBusy(true);
        setOfflinePushHint(enabled ? "Mengaktifkan..." : null);
        try {
            if (enabled) {
                const result = await enableOfflinePush();
                if (result.ok) {
                    setOfflinePushState("on");
                    setOfflinePushHint("Diaktifkan. Klik \"Uji\" untuk memverifikasi apakah saluran terhubung.");
                } else {
                    setOfflinePushState("off");
                    setOfflinePushHint(result.error || "Gagal mengaktifkan.");
                }
            } else {
                await disableOfflinePush();
                setOfflinePushState("off");
                setOfflinePushHint("Dinonaktifkan, perangkat ini tidak lagi menerima dorongan offline.");
            }
        } finally {
            setOfflinePushBusy(false);
        }
    };

    const handleOfflinePushTest = async () => {
        if (offlinePushBusy) return;
        setOfflinePushBusy(true);
        setOfflinePushHint("Uji dorongan dijadwalkan: Tutup latar belakang sekarang, akan dikirim dalam sekitar 6 detik.");
        try {
            const result = await sendTestOfflinePush();
            if (!result.ok) setOfflinePushHint(result.error || "Gagal mengirim.");
        } finally {
            setOfflinePushBusy(false);
        }
    };

    const persistQuietHours = (enabled: boolean, start: string, end: string) => {
        savePushQuietHours(enabled && start && end ? `${start}-${end}` : "");
    };

    const UNIT_MS = { minute: 60_000, hour: 3_600_000, day: 86_400_000 } as const;
    const UNIT_LABEL = { minute: "menit", hour: "Jam", day: "langit" } as const;

    const handleCreateIdleRule = async () => {
        if (tmBusy) return;
        if (!tmCharId) { setTmHint("Silakan pilih karakter."); return; }
        const amount = Number(tmIdleValue);
        if (!Number.isFinite(amount) || amount <= 0) { setTmHint("Harap isi durasi senyap yang valid."); return; }
        const totalMinutes = Math.max(1, Math.round(amount * UNIT_MS[tmIdleUnit] / 60000));
        if (totalMinutes < 1) { setTmHint("Ambang batas senyap minimal 1 menit."); return; }
        if (totalMinutes > 72 * 60) { setTmHint("Maksimal 72 jam."); return; }
        addChatContact(tmCharId);
        const session = createOrGetSession(tmCharId);
        const rule: IdleReconnectRule = {
            id: `idle_${tmCharId}_${Date.now().toString(36)}`,
            characterId: tmCharId,
            sessionId: session.id,
            intervalMinutes: totalMinutes,
            intent: "",
            consecutiveCount: 0,
            createdAt: Date.now(),
        };
        upsertIdleReconnectRule(rule);
        setTmBusy(true);
        setTmHint("Aturan lokal disimpan, menjadwalkan dorongan offline...");
        const armResult = await armIdleReconnectBailout(rule);
        setTmBusy(false);
        setTmHint(armResult.ok
            ? `Dibuat: Lebih dari ${amount}${UNIT_LABEL[tmIdleUnit]} Saat tidak ada pesan, DIA akan datang mencarimu; dorongan offline server telah dijadwalkan.`
            : `Aturan lokal dibuat, tetapi dorongan offline gagal dijadwalkan: ${armResult.reason}`);
        refreshTimedSchedules();
    };

    const handleDeleteIdleRule = (rule: IdleReconnectRule) => {
        removeIdleReconnectRule(rule.id);
        void cancelBailoutPrefix(`idle:${rule.id}:`);
        refreshTimedSchedules();
    };

    const handleCreateTimedMsg = async () => {
        if (tmBusy) return;
        if (!tmCharId) { setTmHint("Silakan pilih karakter."); return; }
        const amount = Number(tmValue);
        if (!Number.isFinite(amount) || amount <= 0) { setTmHint("Harap masukkan interval waktu yang valid."); return; }
        const delayMs = amount * UNIT_MS[tmUnit];
        if (delayMs < 60_000) { setTmHint("Interval minimal 1 menit."); return; }
        if (delayMs > 7 * 86_400_000) { setTmHint("Interval maksimal 7 hari."); return; }
        addChatContact(tmCharId);
        const session = createOrGetSession(tmCharId);
        const now = Date.now();
        const schedule: TimedWakeSchedule = {
            id: makeTimedWakeId(session.id),
            sessionId: session.id,
            characterId: tmCharId,
            createdAt: now,
            fireAt: now + delayMs,
            delayMinutes: Math.max(1, Math.round(delayMs / 60000)),
            intent: "Inisiatif menghubungi",
            source: "user",
        };
        saveTimedWakeSchedule(schedule);
        setTmBusy(true);
        setTmHint("Pengatur waktu lokal disimpan, menjadwalkan push offline...");
        const armResult = await armTimedWakeBailout(schedule);
        setTmBusy(false);
        setTmHint(armResult.ok
            ? `Telah dibuat: ${amount}${UNIT_LABEL[tmUnit]} kemudian TA akan berinisiatif mencari Anda; push offline server telah dijadwalkan.`
            : `Pengaturan waktu lokal dibuat, tetapi push offline gagal dijadwalkan: ${armResult.reason}`);
        refreshTimedSchedules();
    };

    const handleDeleteTimedMsg = (schedule: TimedWakeSchedule) => {
        removeTimedWakeSchedule(schedule.id);
        cancelBailoutKey(`timedwake:${schedule.id}`);
        refreshTimedSchedules();
    };

    const formatFireAt = (fireAt: number) => {
        const remainMinutes = Math.max(0, Math.round((fireAt - Date.now()) / 60000));
        const remain = remainMinutes >= 1440
            ? `${Math.round(remainMinutes / 1440 * 10) / 10} hari kemudian`
            : remainMinutes >= 60
                ? `${Math.round(remainMinutes / 60 * 10) / 10} jam kemudian`
                : `${remainMinutes} menit kemudian`;
        const absolute = new Date(fireAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
        return `${remain}（${absolute}）`;
    };

    return (
      <>
        <PageShell title="Push offline" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu profile-settings-menu">
                {(
                    <>
                        <p className="menu-group-desc mx-2">Lokasi berjalan</p>
                        <div className="menu-group">
                            <div className="menu-item" style={{ alignItems: "stretch", flexDirection: "column", gap: 10 }}>
                                <div className="flex items-start gap-3">
                                    <ProfileSettingsIcon icon={CloudUpload} color={BINDING_ACCENTS.api} />
                                    <div className="menu-label-group">
                                        <span className="menu-label">Deploy ke Supabase saya</span>
                                        <span className="menu-desc">Reservasi offline, pembuatan, dan pengiriman menggunakan Supabase Anda sendiri</span>
                                    </div>
                                </div>
                                <div className="flex items-center gap-3">
                                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${personalCloudActive ? "bg-green-500" : "bg-black/20"}`} />
                                    <span className="menu-label flex-1">{personalCloudActive ? "Sudah dideploy" : "Belum dideploy"}</span>
                                    <button
                                        type="button"
                                        className="ui-btn ui-btn-outline shrink-0 whitespace-nowrap !gap-1.5 !px-3 !text-[12px]"
                                        onClick={() => {
                                            sessionStorage.setItem("mascot-settings-mode", "cloud");
                                            window.dispatchEvent(new CustomEvent("mascot-navigate", { detail: { app: "settings", mode: "cloud" } }));
                                        }}
                                    >
                                        <CloudUpload size={14} /> {personalCloudActive ? "Deploy ulang" : "Pergi deploy"}
                                    </button>
                                </div>
                                {personalCloudActive && (
                                    <div className="flex items-center gap-3">
                                        <div className="flex-1 flex flex-col">
                                            <span className="menu-label">Tugas cloud</span>
                                            <span className="menu-desc !mt-0">Tetap aktif untuk mendistribusikan reservasi offline; matikan untuk konsumsi kuota nol</span>
                                        </div>
                                        {pushScheduleBusy
                                            ? <Loader2 size={18} className="animate-spin shrink-0" />
                                            : (
                                                <Toggle
                                                    checked={pushCloudScheduled}
                                                    onChange={v => void handleTogglePushCloudSchedule(v)}
                                                />
                                            )}
                                    </div>
                                )}
                                {pushScheduleHint && (
                                    <span className="menu-desc !mt-0">{pushScheduleHint}</span>
                                )}
                            </div>
                        </div>
                        <p className="menu-group-desc mx-2">Push sistem</p>
                        <div className="menu-group">
                            <div className="menu-item">
                                <ProfileSettingsIcon icon={Satellite} color={BINDING_ACCENTS.api} />
                                <div className="menu-label-group">
                                    <span className="menu-label">Push offline</span>
                                    <span className="menu-desc">Notifikasi sistem tetap dikirim saat latar belakang ditutup (perangkat ini)</span>
                                </div>
                                <div className="menu-right flex items-center gap-2">
                                    {(offlinePushState === "on" || isShellApp) && (
                                        <button className="ui-btn ui-btn-outline py-1 px-2 ts-11" style={{ whiteSpace: "nowrap" }} onClick={() => void handleOfflinePushTest()} disabled={offlinePushBusy}>Uji</button>
                                    )}
                                    <Toggle
                                        checked={offlinePushState === "on" || isShellApp}
                                        disabled={offlinePushBusy || isShellApp || offlinePushState === "unsupported"}
                                        onChange={enabled => void handleOfflinePushToggle(enabled)}
                                    />
                                </div>
                            </div>
                            <div className="menu-item">
                                <ProfileSettingsIcon icon={Moon} color={BINDING_ACCENTS.memory} />
                                <div className="menu-label-group">
                                    <span className="menu-label">Jam tenang</span>
                                    <span className="menu-desc">Karakter tidak akan mengirim pesan proaktif selama periode ini, balasan ke pesan Anda tidak terpengaruh</span>
                                </div>
                                <Toggle
                                    checked={quietEnabled}
                                    onChange={enabled => { setQuietEnabled(enabled); persistQuietHours(enabled, quietStart, quietEnd); }}
                                />
                            </div>
                            {quietEnabled && (
                                <div className="menu-item">
                                    <div className="menu-label-group">
                                        <span className="menu-label">Periode waktu</span>
                                    </div>
                                    <div className="menu-right flex items-center gap-1">
                                        <input
                                            type="time"
                                            className="border-none outline-none bg-transparent ts-13 text-[var(--c-text)]"
                                            value={quietStart}
                                            onChange={e => { setQuietStart(e.target.value); persistQuietHours(true, e.target.value, quietEnd); }}
                                        />
                                        <span className="ts-13 opacity-60">ke</span>
                                        <input
                                            type="time"
                                            className="border-none outline-none bg-transparent ts-13 text-[var(--c-text)]"
                                            value={quietEnd}
                                            onChange={e => { setQuietEnd(e.target.value); persistQuietHours(true, quietStart, e.target.value); }}
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                        <p className="menu-group-desc mx-2">
                            {offlinePushHint || (isShellApp
                                ? "Versi aplikasi memiliki saluran push bawaan, yang telah mengambil alih push offline secara otomatis; jaga izinnotifikasi sistem tetap aktif, dan klik \"Uji\" untuk memverifikasi."
                                : offlinePushState === "unsupported" ? "Lingkungan saat ini tidak didukung. Untuk iOS, harap tambahkan ke layar utama terlebih dahulu, lalu buka dari layar utama untuk mengaktifkan." : "")}
                        </p>
                    </>
                )}
                <p className="menu-group-desc mx-2">Pesan proaktif terjadwal</p>
                <div className="menu-group">
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={Send} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group">
                            <span className="menu-label">Metode pemicu</span>
                        </div>
                        <div className="menu-right">
                            <select
                                className="text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                value={tmMode}
                                onChange={e => setTmMode(e.target.value as "idle" | "once")}
                            >
                                <option value="idle">Saat tidak ada pesan dalam waktu lama (dapat diulang)</option>
                                <option value="once">Setelah waktu tetap (sekali)</option>
                            </select>
                        </div>
                    </div>
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={User} color={BINDING_ACCENTS.identity} />
                        <div className="menu-label-group">
                            <span className="menu-label">Karakter</span>
                        </div>
                        <div className="menu-right">
                            <select
                                className="text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                value={tmCharId}
                                onChange={e => setTmCharId(e.target.value)}
                            >
                                <option value="">Pilih karakter...</option>
                                {loadCharacters().map(character => (
                                    <option key={character.id} value={character.id}>{character.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    {tmMode === "once" ? (
                        <div className="menu-item">
                            <ProfileSettingsIcon icon={Clock} color={BINDING_ACCENTS.voice} />
                            <div className="menu-label-group">
                                <span className="menu-label">Berapa lama kemudian</span>
                            </div>
                            <div className="menu-right flex items-center gap-1">
                                <input
                                    type="number"
                                    min={1}
                                    className="w-[64px] text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmValue}
                                    onChange={e => setTmValue(e.target.value)}
                                />
                                <select
                                    className="border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmUnit}
                                    onChange={e => setTmUnit(e.target.value as "minute" | "hour" | "day")}
                                >
                                    <option value="minute">menit</option>
                                    <option value="hour">Jam</option>
                                    <option value="day">langit</option>
                                </select>
                            </div>
                        </div>
                    ) : (
                        <div className="menu-item">
                            <ProfileSettingsIcon icon={Clock} color={BINDING_ACCENTS.voice} />
                            <div className="menu-label-group">
                                <span className="menu-label">Diam melebihi</span>
                            </div>
                            <div className="menu-right flex items-center gap-1 ts-13">
                                <input
                                    type="number"
                                    min={1}
                                    className="w-[64px] text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmIdleValue}
                                    onChange={e => setTmIdleValue(e.target.value)}
                                />
                                <select
                                    className="border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmIdleUnit}
                                    onChange={e => setTmIdleUnit(e.target.value as "minute" | "hour" | "day")}
                                >
                                    <option value="minute">menit</option>
                                    <option value="hour">Jam</option>
                                    <option value="day">langit</option>
                                </select>
                            </div>
                        </div>
                    )}
                    <div className="menu-item" style={{ alignItems: "stretch", flexDirection: "column", gap: 8 }}>
                        <button className="ui-btn ui-btn-soft-action w-full" onClick={tmMode === "idle" ? handleCreateIdleRule : handleCreateTimedMsg} disabled={tmBusy}>
                            {tmBusy ? "Membuat..." : "membuat"}
                        </button>
                    </div>
                </div>
                <p className="menu-group-desc mx-2">
                    {tmHint || (tmMode === "idle"
                        ? `TA akan berinisiatif mencari Anda saat Anda tidak mengirim pesan dalam waktu lama; maksimal mengirim berturut-turut ${IDLE_RECONNECT_MAX_CONSECUTIVE} kali tanpa balasan, mulai menghitung ulang setelah dibalas. Satu aturan per karakter.`
                        : "Setiap karakter hanya menyimpan satu, yang baru akan menggantikan yang lama. Tutup aplikasi di latar belakang untuk server mengambil alih pembuatan dan push (perlu aktifkan push offline).")}
                </p>

                {(timedSchedules.length > 0 || idleRules.length > 0) && (
                    <>
                        <p className="menu-group-desc mx-2">Dijadwalkan</p>
                        <div className="menu-group">
                            {idleRules.map(rule => {
                                const charName = loadCharacters().find(c => c.id === rule.characterId)?.name ?? "peran yang tidak diketahui";
                                const hours = Math.floor(rule.intervalMinutes / 60);
                                const minutes = rule.intervalMinutes % 60;
                                const intervalLabel = `${hours ? `${hours} Jam` : ""}${minutes ? `${minutes} menit` : hours ? "" : "0 menit"}`;
                                return (
                                    <div key={rule.id} className="menu-item">
                                        <div className="menu-label-group" style={{ minWidth: 0, flex: 1 }}>
                                            <span className="menu-label">{charName} · Diam lebih dari {intervalLabel}{" "}(Kirim cepat {rule.consecutiveCount}/{IDLE_RECONNECT_MAX_CONSECUTIVE}）</span>
                                            <span className="menu-desc" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Aktif mencari Anda saat lama tidak ada pesan</span>
                                        </div>
                                        <button className="ui-btn ui-btn-outline py-1 px-3 ts-12" style={{ whiteSpace: "nowrap", color: "var(--c-danger)" }} onClick={() => handleDeleteIdleRule(rule)}>Hapus</button>
                                    </div>
                                );
                            })}
                            {timedSchedules.map(schedule => {
                                const charName = loadCharacters().find(c => c.id === schedule.characterId)?.name ?? "peran yang tidak diketahui";
                                return (
                                    <div key={schedule.id} className="menu-item">
                                        <div className="menu-label-group" style={{ minWidth: 0, flex: 1 }}>
                                            <span className="menu-label">{charName} · {formatFireAt(schedule.fireAt)}</span>
                                            <span className="menu-desc" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Aktif mencari Anda setelah waktu tertentu</span>
                                        </div>
                                        <button className="ui-btn ui-btn-outline py-1 px-3 ts-12" style={{ whiteSpace: "nowrap", color: "var(--c-danger)" }} onClick={() => handleDeleteTimedMsg(schedule)}>Hapus</button>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>
        </PageShell>
      </>
    );
}
