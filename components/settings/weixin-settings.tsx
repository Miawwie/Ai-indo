"use client";

import { useState, useEffect, useRef } from "react";
import { Plus, Trash2, Wifi, WifiOff, AlertCircle, MessageSquare, Loader2, RefreshCw, Cloud, CloudUpload, ChevronDown, PlayCircle } from "lucide-react";
import QRCode from "qrcode";
import {
    loadWeixinBots,
    addExclusiveWeixinBot,
    updateWeixinBot,
    removeWeixinBot,
    type WeixinBotConfig,
} from "@/lib/weixin-storage";
import {
    isWeixinCloudSupabaseReady,
    fetchWeixinCloudAssistantHeartbeat,
    setWeixinCloudAssistantScheduled,
    loadWeixinCloudSyncConfig,
    syncAllWeixinBotRuntimesToCloud,
    syncWeixinBotRuntimeToCloud,
    testWeixinCloudAssistantOnce,
    type WeixinCloudAssistantHeartbeat,
    type WeixinCloudSyncConfig,
} from "@/lib/weixin-cloud-sync";
import { getWeixinBotStatus } from "@/lib/use-weixin-bridge";
import { getWeixinCloudDeployedAt, loadWeixinCloudScheduled, saveWeixinCloudScheduled } from "@/lib/cloud-deploy-status";
import { getLoginQrCode, pollQrCodeStatus, type QrLoginStatus } from "@/lib/weixin-bridge";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { Toggle, Select } from "@/components/ui/form";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";

type AddStep = "select-character" | "scanning" | "done";

function formatCloudSyncBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatCloudSyncTime(value?: string): string {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function WeixinSettings({ onOpenCloudServices }: { onOpenCloudServices?: () => void } = {}) {
    const [bots, setBots] = useState<WeixinBotConfig[]>([]);
    const [characters, setCharacters] = useState<Character[]>([]);
    const [statusTick, setStatusTick] = useState(0);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [cloudSyncConfig, setCloudSyncConfig] = useState<WeixinCloudSyncConfig>(loadWeixinCloudSyncConfig);
    const [cloudSyncingId, setCloudSyncingId] = useState<string | null>(null);
    const [cloudSyncNotice, setCloudSyncNotice] = useState<{ ok: boolean; text: string } | null>(null);
    const [cloudScheduledOn, setCloudScheduledOn] = useState(() => loadWeixinCloudScheduled());
    const [cloudAssistantBusy, setCloudAssistantBusy] = useState<string | null>(null);
    const [showCloudAssistantNotes, setShowCloudAssistantNotes] = useState(false);
    const [cloudAssistantNotice, setCloudAssistantNotice] = useState<{ ok: boolean; text: string } | null>(null);
    const [cloudHeartbeat, setCloudHeartbeat] = useState<WeixinCloudAssistantHeartbeat | null>(null);
    const [cloudHeartbeatCheckedAt, setCloudHeartbeatCheckedAt] = useState<string | null>(null);

    // 添加流程
    const [addStep, setAddStep] = useState<AddStep | null>(null);
    const [newCharacterId, setNewCharacterId] = useState("");
    const [addError, setAddError] = useState("");

    // QR 码状态
    const [qrImgUrl, setQrImgUrl] = useState("");
    const [qrStatus, setQrStatus] = useState<QrLoginStatus | "loading">("loading");
    const qrAbort = useRef<AbortController | null>(null);

    useEffect(() => {
        setBots(loadWeixinBots());
        setCharacters(loadCharacters());
        setCloudSyncConfig(loadWeixinCloudSyncConfig());
    }, []);

    useEffect(() => {
        const refresh = () => {
            setBots(loadWeixinBots());
            setStatusTick(t => t + 1);
        };
        window.addEventListener("weixin-status-changed", refresh);
        window.addEventListener("weixin-config-changed", refresh);
        return () => {
            window.removeEventListener("weixin-status-changed", refresh);
            window.removeEventListener("weixin-config-changed", refresh);
        };
    }, []);

    // 清理 QR 轮询
    useEffect(() => {
        return () => { qrAbort.current?.abort(); };
    }, []);

    const notifyChange = () => {
        window.dispatchEvent(new CustomEvent("weixin-config-changed"));
    };

    const handleSyncRuntime = async (botId: string) => {
        if (cloudSyncingId) return;
        setCloudSyncNotice(null);
        setCloudSyncingId(botId);
        try {
            const result = await syncWeixinBotRuntimeToCloud(botId);
            setCloudSyncConfig(loadWeixinCloudSyncConfig());
            setCloudSyncNotice({
                ok: true,
                text: `Disinkronkan " ${result.snapshot.character.name} " Paket Eksekusi: ${result.snapshot.stats.messageCount} pesan, ${formatCloudSyncBytes(result.bytes)}。`,
            });
        } catch (err) {
            setCloudSyncNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudSyncingId(null);
        }
    };

    const refreshCloudHeartbeat = async () => {
        const heartbeat = await fetchWeixinCloudAssistantHeartbeat();
        setCloudHeartbeat(heartbeat);
        setCloudHeartbeatCheckedAt(new Date().toISOString());
        return heartbeat;
    };

    const handleTestCloudAssistant = async () => {
        if (cloudAssistantBusy) return;
        setCloudAssistantNotice(null);
        setCloudAssistantBusy("test");
        try {
            const result = await testWeixinCloudAssistantOnce();
            await refreshCloudHeartbeat().catch(() => null);
            setCloudAssistantNotice({
                ok: true,
                text: result.error
                    ? `Cloud function berjalan, tetapi polling error: ${result.error}`
                    : "Uji cloud berhasil! Cloud function berhasil melakukan polling pesan WeChat. Setelah SQL terjadwal dieksekusi, balasan otomatis dapat aktif 24 jam.",
            });
        } catch (err) {
            setCloudAssistantNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudAssistantBusy(null);
        }
    };

    const handleSetCloudSchedule = async (enabled: boolean) => {
        if (cloudAssistantBusy) return;
        setCloudAssistantNotice(null);
        setCloudAssistantBusy(enabled ? "enable" : "disable");
        try {
            if (enabled) {
                const results = await syncAllWeixinBotRuntimesToCloud();
                if (results.length === 0) {
                    setCloudAssistantNotice({ ok: false, text: "Tidak ada Bot WeChat aktif yang dapat disinkronkan, harap tambahkan dan aktifkan Bot WeChat terlebih dahulu." });
                    return;
                }
                setCloudSyncConfig(loadWeixinCloudSyncConfig());
            }
            await setWeixinCloudAssistantScheduled(enabled);
            saveWeixinCloudScheduled(enabled);
            setCloudScheduledOn(enabled);
            setCloudAssistantNotice({
                ok: true,
                text: enabled
                    ? "Polling cloud diaktifkan, setiap 10 detik sekali. Saat pertama kali diaktifkan, WeChat mungkin butuh beberapa menit untuk online, selanjutnya balasan stabil dalam 10-60 detik."
                    : "Polling cloud dinonaktifkan, tidak lagi menggunakan kuota apa pun, dapat diaktifkan kembali kapan saja tanpa perlu redeploy.",
            });
        } catch (err) {
            setCloudAssistantNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudAssistantBusy(null);
        }
    };

    const handleRefreshCloudHeartbeat = async () => {
        if (cloudAssistantBusy) return;
        setCloudAssistantNotice(null);
        setCloudAssistantBusy("heartbeat");
        try {
            const heartbeat = await refreshCloudHeartbeat();
            if (!heartbeat) {
                setCloudAssistantNotice({ ok: false, text: "Belum ada detak jantung cloud yang terbaca. Pastikan cloud function sudah dideploy, SQL terjadwal sudah dieksekusi, tunggu setengah menit lalu refresh." });
            }
        } catch (err) {
            setCloudAssistantNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudAssistantBusy(null);
        }
    };

    const handleToggle = (id: string, enabled: boolean) => {
        updateWeixinBot(id, { enabled });
        setBots(loadWeixinBots());
        notifyChange();
    };

    const handleDelete = (id: string) => {
        removeWeixinBot(id);
        setBots(loadWeixinBots());
        notifyChange();
    };

    const cancelAdd = () => {
        qrAbort.current?.abort();
        setAddStep(null);
        setNewCharacterId("");
        setAddError("");
        setQrImgUrl("");
        setQrStatus("loading");
    };

    // 将 qrcode_img_content 转为可显示的 data URL
    const resolveQrImage = async (raw: string): Promise<string> => {
        // 已经是 data URI
        if (raw.startsWith("data:")) return raw;
        // 是 base64 图片数据（无前缀）
        if (!raw.startsWith("http") && raw.length > 100) return `data:image/png;base64,${raw}`;
        // 是 URL：需要生成二维码图片（用户用微信扫这个 URL）
        return QRCode.toDataURL(raw, { width: 280, margin: 2 });
    };

    // 开始扫码流程
    const startQrLogin = async () => {
        setAddError("");
        if (!newCharacterId) { setAddError("Silakan pilih karakter"); return; }

        setAddStep("scanning");
        setQrStatus("loading");

        try {
            const qr = await getLoginQrCode();
            if (!qr.qrcode || !qr.qrcode_img_content) {
                throw new Error("Gagal mendapatkan kode QR");
            }
            const imgUrl = await resolveQrImage(qr.qrcode_img_content);
            setQrImgUrl(imgUrl);
            setQrStatus("wait");

            // 开始轮询扫码状态
            qrAbort.current?.abort();
            const ctrl = new AbortController();
            qrAbort.current = ctrl;

            while (!ctrl.signal.aborted) {
                await new Promise(r => setTimeout(r, 2000));
                if (ctrl.signal.aborted) break;

                try {
                    const status = await pollQrCodeStatus(qr.qrcode);
                    setQrStatus(status.status);

                    if (status.status === "confirmed" && status.bot_token) {
                        // 登录成功！保存 bot 配置
                        const char = characters.find(c => c.id === newCharacterId);
                        addExclusiveWeixinBot({
                            characterId: newCharacterId,
                            botToken: status.bot_token,
                            enabled: true,
                            nickname: char?.name,
                        });
                        setBots(loadWeixinBots());
                        notifyChange();
                        setAddStep("done");
                        return;
                    }

                    if (status.status === "expired") {
                        setAddError("QR code kedaluwarsa, coba lagi");
                        setAddStep("select-character");
                        return;
                    }
                } catch {
                    // 单次轮询失败，继续
                }
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            setAddError(`Gagal masuk: ${msg}`);
            setAddStep("select-character");
        }
    };

    const statusDot = (id: string) => {
        void statusTick;
        const s = getWeixinBotStatus(id);
        if (s.status === "running") return <Wifi size={14} className="text-green-500" />;
        if (s.status === "error") return <AlertCircle size={14} className="text-red-500" />;
        return <WifiOff size={14} className="text-[var(--c-text-muted)]" />;
    };

    const statusLabel = (id: string) => {
        void statusTick;
        const bot = bots.find(item => item.id === id);
        if (cloudSyncConfig.enabled && bot?.enabled) return "Sinkronisasi Asisten Lokal: Ponsel kecil bertanggung jawab menyelaraskan pesan, komputer lokal bertanggung jawab membalas otomatis";
        const s = getWeixinBotStatus(id);
        if (s.status === "running") return "Berjalan";
        if (s.status === "error") return s.message ?? "Error";
        return "Berhenti";
    };

    const boundCharacterIds = new Set(bots.map(b => b.characterId));
    const availableCharacters = characters.filter(
        c => !boundCharacterIds.has(c.id) || c.id === newCharacterId
    );
    const cloudSupabaseReady = isWeixinCloudSupabaseReady();
    const weixinCloudDeployed = Boolean(getWeixinCloudDeployedAt()) || Boolean(cloudHeartbeat?.lastRunAt);

    const qrStatusText: Record<string, string> = {
        loading: "Mengambil QR code...",
        wait: "Silakan pindai QR code dengan WeChat",
        scaned: "Dipindai, harap konfirmasi login di WeChat",
        confirmed: "Login berhasil!",
        expired: "QR code sudah kedaluwarsa",
    };

    return (
        <div className="flex flex-col gap-[24px] h-full">
            <div className="flex justify-between items-center gap-3">
                <p className="settings-menu-section-title">WeChat Bots</p>
                {!addStep && (
                    <button
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[18px] bg-black px-3 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                        onClick={() => { setAddStep("select-character"); setAddError(""); }}
                    >
                        <Plus size={14} strokeWidth={1.8} />
                        {" "}Tambahkan Bot WeChat
                    </button>
                )}
            </div>

            {cloudSyncNotice && (
                <Alert variant={cloudSyncNotice.ok ? "success" : "danger"}>{cloudSyncNotice.text}</Alert>
            )}

            {/* 微信云端助手 */}
            <div className="ui-group-card !items-stretch">
                <div className="flex items-start gap-3">
                    <div className="ui-icon-circle shrink-0"><Cloud size={20} /></div>
                    <div className="flex-1 flex flex-col gap-1">
                        <span className="menu-label font-medium">Asisten Cloud WeChat</span>
                        <span className="menu-desc !mt-0">
                            Deploy ke Supabase Anda sendiri, tidak perlu komputer menyala terus, cloud otomatis membalas setiap 10 detik.
                        </span>
                    </div>
                </div>

                <div className="flex flex-col gap-3 mt-4">
                    <div className="flex items-center gap-3">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${weixinCloudDeployed ? "bg-green-500" : "bg-black/20"}`} />
                        <span className="menu-label flex-1">{weixinCloudDeployed ? "Sudah dideploy" : "Belum dideploy"}</span>
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline shrink-0 whitespace-nowrap !gap-1.5 !px-3 !text-[12px]"
                            onClick={() => onOpenCloudServices?.()}
                        >
                            <CloudUpload size={14} /> {weixinCloudDeployed ? "Deploy ulang" : "Pergi deploy"}
                        </button>
                    </div>

                    <div className="flex items-center gap-3">
                        <div className="flex-1 flex flex-col">
                            <span className="menu-label">Polling Cloud</span>
                            <span className="menu-desc !mt-0">Harus menyala agar otomatis membalas; matikan untuk konsumsi kuota nol</span>
                        </div>
                        {cloudAssistantBusy === "enable" || cloudAssistantBusy === "disable"
                            ? <Loader2 size={18} className="animate-spin shrink-0" />
                            : (
                                <Toggle
                                    checked={cloudScheduledOn}
                                    onChange={v => void handleSetCloudSchedule(v)}
                                    disabled={!cloudSupabaseReady || Boolean(cloudAssistantBusy)}
                                />
                            )}
                    </div>

                    <button
                        type="button"
                        className="ui-btn ui-btn-outline w-full justify-center"
                        disabled={!cloudSupabaseReady || Boolean(cloudAssistantBusy)}
                        onClick={() => void handleTestCloudAssistant()}
                    >
                        {cloudAssistantBusy === "test"
                            ? <><Loader2 size={15} className="animate-spin" /> Sedang menguji…</>
                            : <><PlayCircle size={15} /> Uji cloud sekali</>}
                    </button>

                    {/* 云端心跳状态行 */}
                    <div className="flex items-center gap-2">
                        <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                                cloudHeartbeat?.lastError
                                    ? "bg-red-500"
                                    : cloudHeartbeat?.lastRunAt && Date.now() - new Date(cloudHeartbeat.lastRunAt).getTime() < 60_000
                                        ? "bg-green-500"
                                        : "bg-black/20"
                            }`}
                        />
                        <span className="menu-desc !mt-0 flex-1">
                            {cloudHeartbeat?.lastRunAt
                                ? `Polling cloud terbaru: ${formatCloudSyncTime(cloudHeartbeat.lastRunAt)}${cloudHeartbeat.lastError ? `(Kesalahan: ${cloudHeartbeat.lastError}）` : ""}`
                                : cloudHeartbeatCheckedAt
                                    ? "Tidak membaca detak jantung cloud"
                                    : "Detak jantung cloud: Belum diperiksa"}
                        </span>
                        <button
                            type="button"
                            className="ui-link-btn shrink-0"
                            data-variant="muted"
                            disabled={!cloudSupabaseReady || Boolean(cloudAssistantBusy)}
                            onClick={() => void handleRefreshCloudHeartbeat()}
                            title="Segarkan detak jantung cloud"
                        >
                            {cloudAssistantBusy === "heartbeat" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                        </button>
                    </div>

                    {cloudAssistantNotice && (
                        <Alert variant={cloudAssistantNotice.ok ? "success" : "danger"}>{cloudAssistantNotice.text}</Alert>
                    )}

                    <button
                        type="button"
                        className="flex h-11 w-full items-center justify-between rounded-[14px] border border-black/10 bg-black/[0.035] px-3 text-left text-[13px] font-semibold text-[var(--c-text)] transition-colors hover:bg-black/[0.055] active:scale-[0.99] focus:outline-none"
                        onClick={() => setShowCloudAssistantNotes(v => !v)}
                        aria-expanded={showCloudAssistantNotes}
                    >
                        <span>{showCloudAssistantNotes ? "Tutup petunjuk penggunaan" : "Buka petunjuk penggunaan"}</span>
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/80 shadow-sm">
                            <ChevronDown
                                size={17}
                                className={`transition-transform ${showCloudAssistantNotes ? "rotate-180" : ""}`}
                            />
                        </span>
                    </button>
                    {showCloudAssistantNotes && (
                        <div className="flex flex-col gap-2 rounded-[18px] bg-black/[0.03] p-3">
                            <span className="menu-desc !mt-0">· Cold start: Baru dideploy atau diaktifkan kembali setelah lama nonaktif, WeChat butuh beberapa menit untuk mengembalikan Bot online, selama itu balasan lambat dan mungkin muncul "Tidak dapat terhubung"; pesan yang diterima selama nonaktif tidak akan dikirim ulang. Biarkan tugas terjadir berjalan agar tidak mengalaminya lagi.</span>
                            <span className="menu-desc !mt-0">· Berbagi logika dan kunci anti-duplikat yang sama dengan asisten lokal, dapat diaktifkan bersamaan sebagai cadangan.</span>
                            <span className="menu-desc !mt-0">· Gambar yang dikirim lawan bicara: Setelah mengaktifkan "Pengenalan Gambar" di pengaturan API, karakter dapat melihat dan merespon (mengikuti jumlah gambar masuk di halaman info chat), gambar juga akan disinkronkan kembali ke ponsel kecil untuk ditampilkan; suara dan file sementara menggunakan teks placeholder.</span>
                            <span className="menu-desc !mt-0">· Media yang dikirim karakter: Mendukung foto buatan (mengikuti pengaturan "Pembuatan Gambar" ponsel kecil), stiker, dan suara (mengikuti konfigurasi suara), sama seperti asisten lokal.</span>
                            <span className="menu-desc !mt-0">· Setelah token WeChat kedaluwarsa, tetap perlu kembali ke ponsel kecil untuk memindai ulang QR.</span>
                            <span className="menu-desc !mt-0">· Setelah mengubah karakter, API, prasetel, dll., ingat untuk menyinkronkan ulang paket berjalan.</span>
                            <span className="menu-desc !mt-0">· Menonaktifkan: Cukup matikan sakelar "Polling Cloud" di atas, konsumsi kuota nol setelah dinonaktifkan.</span>
                        </div>
                    )}
                </div>
            </div>

            {/* Bot 列表 */}
            {bots.length > 0 && (
                <div className="flex flex-col gap-2">
                    {bots.map(bot => {
                        const char = characters.find(c => c.id === bot.characterId);
                        const status = getWeixinBotStatus(bot.id);
                        return (
                            <div key={bot.id} className="ui-group-card !flex-row !items-center">
                                <div className="flex-1 flex flex-col gap-1">
                                    <div className="flex items-center gap-[6px]">
                                        {statusDot(bot.id)}
                                        <span className="menu-label">{char?.name ?? bot.nickname ?? bot.characterId}</span>
                                    </div>
                                    <span className={`menu-desc !mt-0 ${status.status === "running" ? "text-green-500" : status.status === "error" ? "text-red-500" : ""}`}>
                                        {statusLabel(bot.id)}
                                    </span>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                    <button
                                        className="ui-link-btn"
                                        data-variant="muted"
                                        onClick={() => void handleSyncRuntime(bot.id)}
                                        disabled={!cloudSupabaseReady || Boolean(cloudSyncingId)}
                                        title="Sinkronkan paket berjalan asisten lokal"
                                    >
                                        {cloudSyncingId === bot.id ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
                                    </button>
                                    <button className="ui-link-btn" data-variant="muted" onClick={() => setConfirmDeleteId(bot.id)}>
                                        <Trash2 size={14} />
                                    </button>
                                    <Toggle checked={bot.enabled} onChange={v => handleToggle(bot.id, v)} />
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* 空状态 */}
            {bots.length === 0 && !addStep && (
                <div className="ui-empty mt-2">
                    <div className="ui-icon-circle"><MessageSquare size={24} /></div>
                    <span className="menu-label font-semibold">Belum ada Bot WeChat</span>
                    <span className="menu-desc max-w-[240px]">Biarkan karakter AI membalas pesan dengan akun WeChat asli melalui protokol iLink.</span>
                    <button className="ui-btn ui-btn-primary" onClick={() => { setAddStep("select-character"); setAddError(""); }}>
                        <Plus size={16} /> Tambahkan Bot
                    </button>
                </div>
            )}

            {/* 添加弹窗 */}
            {addStep && (
                <ContentDialog
                    title={addStep === "done" ? "Berhasil ditambahkan" : "Tambahkan Bot WeChat"}
                    confirmLabel={addStep === "select-character" ? "Masuk dengan Pindai QR" : addStep === "done" ? "Menyelesaikan" : ""}
                    cancelLabel={addStep === "done" ? "" : "Batal"}
                    onConfirm={() => {
                        if (addStep === "select-character") startQrLogin();
                        else cancelAdd();
                    }}
                    onCancel={cancelAdd}
                >
                    {addStep === "select-character" && (
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">Pilih peran</label>
                                <Select value={newCharacterId} onChange={e => setNewCharacterId(e.target.value)}>
                                    <option value="">Silakan pilih…</option>
                                    {availableCharacters.map(c => (<option key={c.id} value={c.id}>{c.name}</option>))}
                                </Select>
                            </div>
                            {addError && <Alert variant="danger">{addError}</Alert>}
                        </div>
                    )}
                    {addStep === "scanning" && (
                        <div className="flex flex-col items-center gap-3">
                            <span className="menu-label font-semibold">{characters.find(c => c.id === newCharacterId)?.name}</span>
                            <div className="w-48 h-48 rounded-lg bg-white flex items-center justify-center overflow-hidden">
                                {qrImgUrl ? (
                                    <img src={qrImgUrl} alt="QR code login WeChat" className="w-full h-full object-contain" />
                                ) : (
                                    <Loader2 size={28} className="animate-spin opacity-30" />
                                )}
                            </div>
                            <span className={`menu-desc !mt-0 ${qrStatus === "scaned" ? "text-amber-500 font-medium" : ""}`}>
                                {qrStatusText[qrStatus] ?? "Menunggu…"}
                            </span>
                            {qrStatus === "expired" && (
                                <button className="ui-btn flex items-center gap-1" onClick={startQrLogin}>
                                    <RefreshCw size={12} /> Segarkan QR code
                                </button>
                            )}
                        </div>
                    )}
                    {addStep === "done" && (
                        <div className="flex flex-col items-center gap-2">
                            <span className="menu-label font-semibold text-green-500">Login berhasil!</span>
                            <span className="menu-desc">{characters.find(c => c.id === newCharacterId)?.name} Bot WeChat milik telah diaktifkan</span>
                        </div>
                    )}
                </ContentDialog>
            )}

            {confirmDeleteId && (
                <ConfirmDialog
                    title="Konfirmasi Hapus?"
                    message="Hapus konfigurasi Bot ini? Riwayat chat tidak akan dihapus."
                    confirmLabel="Konfirmasikan penghapusan"
                    icon={AlertCircle}
                    variant="danger"
                    onConfirm={() => { handleDelete(confirmDeleteId); setConfirmDeleteId(null); }}
                    onCancel={() => setConfirmDeleteId(null)}
                />
            )}
        </div>
    );
}
