"use client";

// 云服务统一部署（三合一）：备份桶 / 微信接入 / 离线推送在此一站配置。
// 交互：中央黑色按钮直达 Supabase 令牌页 → 粘贴 Access Token 点确认 →
// 弹窗选择 Supabase 组织与部署范围 → 自动创建专用项目并完成：
// 取回项目地址与 service_role key（写入原云备份配置存储）、
// 建桶、部署微信/推送云函数并自动执行定时任务 SQL。
// Token 与取回的 key 经站点代理透传，不存储不记录。

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Check, CloudUpload, ExternalLink, Loader2, MessageSquare, Satellite } from "lucide-react";
import {
    isCloudBackupConfigured,
    loadCloudBackupConfig,
    normalizeBackupUrl,
    saveCloudBackupConfig,
} from "@/lib/cloud-backup/config";
import { testCloudBackupConnection } from "@/lib/cloud-backup/storage-client";
import {
    buildWeixinCloudAssistantCronSql,
    deployWeixinCloudFunction,
    ensureWeixinCloudCronSecret,
    probeWeixinCloudDeployed,
    syncAllWeixinBotRuntimesToCloud,
} from "@/lib/weixin-cloud-sync";
import { connectPersonalPushCloud, deployPersonalPushCloud, isPersonalPushCloudActive } from "@/lib/personal-push-cloud";
import { ensurePersonalPushSubscription, getOfflinePushState, markAccountPushSubscribed } from "@/lib/push-client";
import { getWeixinCloudDeployedAt, markWeixinCloudDeployed, savePushCloudScheduled, saveWeixinCloudScheduled } from "@/lib/cloud-deploy-status";
import { Input, Select } from "@/components/ui/form";

const SUPABASE_TOKENS_URL = "https://supabase.com/dashboard/account/tokens";

/** 设置页「云服务部署」独立条目的整页形态。 */
export function CloudServicesPage() {
    return (
        <div className="page-menu">
            <div className="menu-group" style={{ padding: "18px 16px" }}>
                <CloudServicesSetup />
            </div>
        </div>
    );
}

type OrganizationOption = { id: string; slug: string; name: string };

function smartRegionForCurrentTimeZone(): "americas" | "emea" | "apac" {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    if (/^(America|Atlantic)\//.test(zone)) return "americas";
    if (/^(Europe|Africa)\//.test(zone)) return "emea";
    return "apac";
}

function projectRefFromUrl(value: string): string {
    try {
        return new URL(normalizeBackupUrl(value)).hostname.split(".")[0] || "";
    } catch {
        return "";
    }
}

function wait(ms: number): Promise<void> {
    return new Promise(resolve => window.setTimeout(resolve, ms));
}

function readableResponseDetail(raw: string): string {
    let parsed: unknown;
    try {
        parsed = raw ? JSON.parse(raw) : null;
    } catch {
        parsed = null;
    }

    const fromUnknown = (value: unknown): string => {
        if (typeof value === "string") return value;
        if (Array.isArray(value)) return value.map(fromUnknown).filter(Boolean).join("；");
        if (!value || typeof value !== "object") return "";
        const data = value as Record<string, unknown>;
        return ["error", "message", "detail", "details", "hint", "code"]
            .map(key => fromUnknown(data[key]))
            .filter(Boolean)
            .join("；");
    };

    return (fromUnknown(parsed) || raw)
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\bsbp_[a-z0-9_-]{8,}\b/gi, "sbp_[已隐藏]")
        .replace(/\bsb_secret_[a-z0-9_-]{8,}\b/gi, "sb_secret_[已隐藏]")
        .replace(/\beyJ[a-z0-9_-]*\.[a-z0-9_-]+\.[a-z0-9_-]+\b/gi, "[JWT 已隐藏]")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 600);
}

async function callSupabaseAdmin<T>(payload: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
        res = await fetch("/api/supabase-admin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error([
            "Tidak dapat terhubung ke antarmuka penyebaran layanan cloud situs ini, periksa jaringan Anda dan coba lagi.",
            detail ? `Prompt asli browser: ${detail}` : "Browser tidak mengembalikan informasi kesalahan lebih lanjut.",
        ].join("\n"));
    }

    const raw = await res.text().catch(() => "");
    let data: (T & { ok?: boolean; error?: unknown }) | null = null;
    try {
        data = raw ? JSON.parse(raw) as T & { ok?: boolean; error?: unknown } : null;
    } catch {
        data = null;
    }
    if (!res.ok || data?.ok === false) {
        const detail = data && typeof data.error === "string"
            ? data.error
            : readableResponseDetail(raw);
        throw new Error(detail || [
            "Antarmuka penyebaran layanan cloud tidak mengembalikan konten kesalahan yang dapat dikenali.",
            `Status antarmuka situs ini: HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`,
        ].join("\n"));
    }
    if (!data) {
        throw new Error("Antarmuka penyebaran layanan cloud mengembalikan konten kosong, coba lagi nanti.");
    }
    return data;
}

export function CloudServicesSetup({ onConfigChanged }: { onConfigChanged?: () => void }) {
    const [cloudReady, setCloudReady] = useState(false);
    const [pushActive, setPushActive] = useState(false);
    const [weixinDeployed, setWeixinDeployed] = useState(false);
    const [token, setToken] = useState("");
    const [organizations, setOrganizations] = useState<OrganizationOption[]>([]);
    const [selectedOrganizationSlug, setSelectedOrganizationSlug] = useState("");
    const [selectedRef, setSelectedRef] = useState("");
    const [scopeBackup, setScopeBackup] = useState(true);
    const [scopeWeixin, setScopeWeixin] = useState(true);
    const [scopePush, setScopePush] = useState(true);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [busy, setBusy] = useState<"organizations" | "deploy" | "connect" | null>(null);
    const [resultDialog, setResultDialog] = useState<{ title: string; text: string } | null>(null);
    const [progress, setProgress] = useState("");
    // 换设备重连：填部署时的项目地址 + service_role key，探测既有云服务并恢复本机状态
    const [connectOpen, setConnectOpen] = useState(false);
    const [connectUrl, setConnectUrl] = useState("");
    const [connectKey, setConnectKey] = useState("");

    useEffect(() => {
        setCloudReady(isCloudBackupConfigured(loadCloudBackupConfig()));
        setPushActive(isPersonalPushCloudActive());
        setWeixinDeployed(Boolean(getWeixinCloudDeployedAt()));
    }, []);

    const configuredUrl = normalizeBackupUrl(loadCloudBackupConfig().url);

    const refreshStatus = () => {
        setCloudReady(isCloudBackupConfigured(loadCloudBackupConfig()));
        setPushActive(isPersonalPushCloudActive());
        setWeixinDeployed(Boolean(getWeixinCloudDeployedAt()));
        onConfigChanged?.();
    };

    const openScopeDialog = async () => {
        if (busy) return;
        setResultDialog(null);
        setBusy("organizations");
        try {
            const config = loadCloudBackupConfig();
            const configuredRef = projectRefFromUrl(config.url);
            const managedRef = config.managedProjectRef === configuredRef ? configuredRef : "";
            if (managedRef) {
                // 本应用创建过的专用项目允许原地重新部署；旧版手填/误选项目没有标记，
                // 一律走新建流程，绝不把这次发布写回已有业务库。
                setSelectedRef(managedRef);
                setOrganizations([]);
                setSelectedOrganizationSlug(config.managedOrganizationSlug || "");
            } else {
                const data = await callSupabaseAdmin<{ organizations: OrganizationOption[] }>({ action: "organizations", token });
                if (data.organizations.length === 0) {
                    throw new Error([
                        "Supabase telah menerima Access Token ini, tetapi tidak mengembalikan organisasi apa pun dalam cakupan yang dapat diaksesnya.",
                        token.trim().toLowerCase().startsWith("sbp_fc")
                            ? "Ini adalah Token berbutir halus: harap tambahkan organisasi target ke cakupan otorisasi di halaman token Supabase, dan aktifkan izin membaca Organisasi."
                            : "Harap konfirmasikan bahwa akun Supabase saat ini telah bergabung setidaknya dengan satu organisasi; jika Token baru saja dibuat, tunggu sebentar dan coba lagi.",
                    ].join("\n"));
                }
                setOrganizations(data.organizations);
                setSelectedOrganizationSlug(data.organizations.length === 1 ? data.organizations[0].slug : "");
                setSelectedRef("");
            }
            setScopeBackup(true);
            setScopeWeixin(true);
            setScopePush(true);
            setDialogOpen(true);
        } catch (err) {
            setResultDialog({ title: "Verifikasi Access Token gagal", text: err instanceof Error ? err.message : String(err) });
        } finally {
            setBusy(null);
        }
    };

    const waitForProjectReady = async (projectRef: string): Promise<void> => {
        for (let attempt = 0; attempt < 90; attempt += 1) {
            const data = await callSupabaseAdmin<{ status: string }>({ action: "project_status", token, projectRef });
            if (data.status === "ACTIVE_HEALTHY") return;
            if (["INACTIVE", "REMOVED", "PAUSED"].includes(data.status)) {
                throw new Error(`Inisialisasi proyek baru dihentikan ( ${data.status} ), silakan kunjungi Supabase Dashboard untuk melihat.`);
            }
            await wait(2_000);
        }
        throw new Error("Proyek baru masih diinisialisasi. Proyek telah dibuat, klik sebentar lagi untuk melanjutkan penyebaran.");
    };

    const waitForBackupStorageReady = async (): Promise<void> => {
        let lastError = "Storage belum siap";
        for (let attempt = 0; attempt < 30; attempt += 1) {
            const bucket = await testCloudBackupConnection(loadCloudBackupConfig());
            if (bucket.ok) return;
            lastError = bucket.error || lastError;
            // 新项目可能先报告 ACTIVE_HEALTHY，Storage 的 tenant 配置稍后才就绪。
            // 只重试这个明确的初始化窗口；密钥/权限等真实错误立即反馈。
            if (!/TenantNotFound|Missing tenant config for tenant/i.test(lastError)) {
                throw new Error(`Gagal membuat bucket cadangan: ${lastError}`);
            }
            await wait(2_000);
        }
        throw new Error(`Gagal membuat bucket cadangan: ${lastError} . Proyek telah dibuat, klik sebentar lagi untuk melanjutkan penyebaran.`);
    };

    const runDeploy = async () => {
        if (busy || (!selectedRef && !selectedOrganizationSlug) || (!scopeBackup && !scopeWeixin && !scopePush)) return;
        setResultDialog(null);
        setBusy("deploy");
        const done: string[] = [];
        try {
            let projectRef = selectedRef;
            if (!projectRef) {
                setProgress("Membuat proyek khusus...");
                const created = await callSupabaseAdmin<{ projectRef: string }>({
                    action: "create_project",
                    token,
                    organizationSlug: selectedOrganizationSlug,
                    regionCode: smartRegionForCurrentTimeZone(),
                });
                projectRef = created.projectRef;
                setSelectedRef(projectRef);
                // 先记住已创建的项目，网络中断或初始化超时时可继续，不会再创建第二个。
                saveCloudBackupConfig({
                    ...loadCloudBackupConfig(),
                    url: `https://${projectRef}.supabase.co`,
                    key: "",
                    managedProjectRef: projectRef,
                    managedOrganizationSlug: selectedOrganizationSlug,
                });
            }

            setProgress("Menunggu inisialisasi proyek...");
            await waitForProjectReady(projectRef);

            // 在建桶、微信函数和推送函数中的任何写入发生前做总闸检查。
            setProgress("Mengonfirmasi proyek independen...");
            await callSupabaseAdmin({ action: "assert_dedicated_project", token, projectRef });
            await callSupabaseAdmin({
                action: "run_sql",
                token,
                projectRef,
                sql: `create table if not exists public.ai_phone_cloud_meta (
                    id text primary key,
                    schema_version integer not null default 1,
                    created_at timestamptz not null default now(),
                    updated_at timestamptz not null default now()
                );
                insert into public.ai_phone_cloud_meta (id, schema_version, updated_at)
                values ('personal-cloud', 3, now())
                on conflict (id) do update set schema_version = excluded.schema_version, updated_at = excluded.updated_at;`,
            });

            // 取回密钥，写入原云备份配置（保留自动备份等既有设置项）
            setProgress("Mengambil kunci proyek...");
            const keys = await callSupabaseAdmin<{ serviceRoleKey: string }>({ action: "api_keys", token, projectRef });
            saveCloudBackupConfig({
                ...loadCloudBackupConfig(),
                url: `https://${projectRef}.supabase.co`,
                key: keys.serviceRoleKey,
                managedProjectRef: projectRef,
                managedOrganizationSlug: selectedOrganizationSlug || loadCloudBackupConfig().managedOrganizationSlug,
            });

            if (scopeBackup) {
                setProgress("Membuat bucket cadangan...");
                await waitForBackupStorageReady();
                done.push("Cadangan cloud");
            }

            if (scopeWeixin) {
                setProgress("Menyebarkan fungsi cloud WeChat...");
                // 部署不依赖 Bot：没有 Bot 时函数空转待命，建 Bot 后运行包自动同步。
                // 这里只是顺手把已有 Bot 的运行包传上去，失败不阻塞部署。
                await syncAllWeixinBotRuntimesToCloud().catch(() => []);
                const cronSecret = await ensureWeixinCloudCronSecret();
                await deployWeixinCloudFunction(token);
                setProgress("Menulis tugas terjadwal WeChat...");
                await callSupabaseAdmin({
                    action: "run_sql",
                    token,
                    projectRef,
                    sql: buildWeixinCloudAssistantCronSql(cronSecret),
                });
                markWeixinCloudDeployed();
                saveWeixinCloudScheduled(true);
                done.push("Akses WeChat");
            }

            if (scopePush) {
                setProgress("Menyebarkan dorongan offline...");
                const pushWasEnabled = await getOfflinePushState() === "on";
                await deployPersonalPushCloud(token);
                if (pushWasEnabled) {
                    const subscription = await ensurePersonalPushSubscription();
                    if (!subscription.ok) {
                        throw new Error(`Dorongan offline telah disebarkan, tetapi migrasi langganan perangkat ini gagal: ${subscription.error || "kesalahan yang tidak diketahui"} 。Harap aktifkan kembali dorongan offline di pengaturan dorongan.`);
                    }
                } else {
                    markAccountPushSubscribed(false);
                }
                savePushCloudScheduled(true);
                done.push("Push offline");
            }

            setToken("");
            setDialogOpen(false);
            setResultDialog({ title: "Penyebaran selesai", text: `${done.join("、")} Siap` });
        } catch (err) {
            setDialogOpen(false);
            setResultDialog({ title: "Penyebaran gagal", text: err instanceof Error ? err.message : String(err) });
        } finally {
            setProgress("");
            setBusy(null);
            refreshStatus();
        }
    };

    const openConnectDialog = () => {
        if (busy) return;
        const config = loadCloudBackupConfig();
        setConnectUrl(normalizeBackupUrl(config.url));
        setConnectKey(config.key || "");
        setConnectOpen(true);
    };

    /** 换设备重连：零 Access Token、零重新部署。逐项探测既有云服务并恢复本机状态。 */
    const runConnect = async () => {
        if (busy) return;
        setBusy("connect");
        const lines: string[] = [];
        try {
            // ① 云备份：测通即写入配置（保留自动备份等既有设置项）
            setProgress("Menghubungkan ke cadangan awan…");
            const nextConfig = {
                ...loadCloudBackupConfig(),
                url: normalizeBackupUrl(connectUrl),
                key: connectKey.trim(),
            };
            const test = await testCloudBackupConnection(nextConfig);
            if (!test.ok) throw new Error(`Koneksi cadangan awan gagal: ${test.error}`);
            saveCloudBackupConfig(nextConfig);
            lines.push("Cadangan awan: Terhubung ✓");

            // ② 离线推送：健康检查通过就地恢复状态，并迁移本设备的推送订阅
            setProgress("Mendeteksi dorongan offline…");
            try {
                const push = await connectPersonalPushCloud();
                if (push.status === "connected") {
                    const pushWasEnabled = await getOfflinePushState() === "on";
                    if (pushWasEnabled) {
                        const subscription = await ensurePersonalPushSubscription();
                        if (!subscription.ok) {
                            lines.push(`Dorongan offline: Terhubung ✓ (tetapi pendaftaran langganan perangkat ini gagal: ${subscription.error || "kesalahan yang tidak diketahui"} ，silakan buka pengaturan dorongan untuk mengaktifkannya kembali)`);
                        } else {
                            lines.push("Dorongan offline: Terhubung ✓");
                        }
                    } else {
                        markAccountPushSubscribed(false);
                        lines.push("Dorongan offline: Terhubung ✓ (dorongan perangkat ini tidak diaktifkan, aktifkan di pengaturan dorongan jika diperlukan)");
                    }
                    if (push.note) lines.push(`　Catatan: ${push.note}`);
                } else {
                    lines.push(`Dorongan offline: Tidak ada penyebaran yang terdeteksi ${push.error ? `（${push.error}）` : ""} ，jika perlu digunakan, ikuti proses penyebaran di atas`);
                }
            } catch (err) {
                lines.push(`Dorongan offline: Deteksi gagal ( ${err instanceof Error ? err.message : String(err)}）`);
            }

            // ③ 微信接入：备份桶里有 cron 密钥即为部署过
            setProgress("Mendeteksi akses WeChat…");
            try {
                if (await probeWeixinCloudDeployed()) {
                    markWeixinCloudDeployed();
                    saveWeixinCloudScheduled(true);
                    lines.push("Akses WeChat: Terhubung ✓");
                } else {
                    lines.push("Akses WeChat: Tidak ada penyebaran yang terdeteksi, jika perlu digunakan ikuti proses penyebaran di atas");
                }
            } catch (err) {
                lines.push(`Akses WeChat: Deteksi gagal ( ${err instanceof Error ? err.message : String(err)}）`);
            }

            setConnectOpen(false);
            setResultDialog({ title: "Koneksi selesai", text: lines.join("\n") });
        } catch (err) {
            setConnectOpen(false);
            setResultDialog({
                title: "Koneksi gagal",
                text: [err instanceof Error ? err.message : String(err), ...lines].join("\n"),
            });
        } finally {
            setProgress("");
            setBusy(null);
            refreshStatus();
        }
    };

    const scopeRow = (
        label: string,
        checked: boolean,
        onChange: (v: boolean) => void,
        deployed: boolean,
    ) => (
        <label className="flex items-center gap-3 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
            <span className="menu-label flex-1">{label}</span>
            {deployed && <span className="text-[11px] font-semibold text-green-600">Sudah dideploy</span>}
        </label>
    );

    const statusCard = (
        icon: ReactNode,
        label: string,
        deployed: boolean,
        deployedText: string,
    ) => (
        <div className="flex items-center gap-3 rounded-[16px] bg-black/[0.03] px-3.5 py-3">
            <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white shadow-sm"
                style={{ color: deployed ? "var(--c-success, #16a34a)" : "var(--c-text-sub, #999)" } as CSSProperties}
            >
                {icon}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
                <span className="menu-label">{label}</span>
                <span className="menu-desc !mt-0 min-w-0 truncate">{deployed ? deployedText : "Belum dideploy"}</span>
            </div>
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${deployed ? "bg-green-500" : "bg-black/15"}`} />
        </div>
    );

    return (
        <div className="flex flex-col gap-4">
            {/* 中央主按钮：直达令牌页 */}
            <div className="flex flex-col items-center justify-center gap-2 pt-1">
                <button
                    type="button"
                    className="inline-flex items-center justify-center gap-1.5 rounded-[20px] bg-black px-6 py-2.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                    onClick={() => window.open(SUPABASE_TOKENS_URL, "_blank", "noopener")}
                >
                    <ExternalLink size={15} strokeWidth={1.8} />
                    {" "}Buka halaman token Supabase
                </button>
                <p className="text-center text-[calc(11px*var(--app-text-scale,1))] font-medium leading-relaxed text-gray-400">
                    Salin dan tempel setelah menghasilkan Access Token; hanya digunakan sekali, tidak disimpan{" "}<br />
                    {" "}sbp_fc… Token berbutir halus memerlukan otorisasi organisasi target dan izin penyebaran
                </p>
            </div>

            {/* token 输入 + 圆形确认钮 */}
            <div className="flex items-center gap-2">
                <Input
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="sbp_… Access Token"
                    spellCheck={false}
                    className="flex-1 min-w-0"
                />
                <button
                    type="button"
                    aria-label="Konfirmasi dan pilih organisasi serta cakupan penyebaran Supabase"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black text-white shadow-sm transition-all hover:bg-gray-800 active:scale-95 disabled:opacity-30 focus:outline-none"
                    onClick={() => void openScopeDialog()}
                    disabled={Boolean(busy) || !token.trim()}
                >
                    {busy === "organizations" ? <Loader2 size={17} className="animate-spin" /> : <Check size={18} strokeWidth={2.2} />}
                </button>
            </div>

            {/* 换设备重连：云端服务还活着，只是本机丢了连接标记——不需要重新部署 */}
            <button
                type="button"
                className="self-center text-[calc(12px*var(--app-text-scale,1))] font-semibold text-gray-500 underline underline-offset-2 hover:text-gray-700 disabled:opacity-40"
                onClick={openConnectDialog}
                disabled={Boolean(busy)}
            >
                Sudah disebarkan? Ganti perangkat hanya perlu menyambungkan kembali →
            </button>

            {/* 三项状态 */}
            <div className="flex flex-col gap-2">
                {statusCard(<CloudUpload size={17} strokeWidth={1.9} />, "Cadangan cloud", cloudReady, `Sudah disebarkan · ${configuredUrl.replace(/^https?:\/\//, "").replace(/\.supabase\.co$/, "")}`)}
                {statusCard(<MessageSquare size={17} strokeWidth={1.9} />, "Akses WeChat", weixinDeployed, "Fungsi awan dan tugas terjadwal telah disebarkan")}
                {statusCard(<Satellite size={17} strokeWidth={1.9} />, "Push offline", pushActive, "Telah disebarkan ke Supabase Anda")}
            </div>

            {/* 结果弹窗（成功/失败统一） */}
            {resultDialog && (
                <div className="modal-overlay" data-ui="modal" onClick={() => setResultDialog(null)}>
                    <div
                        className="modal-dialog"
                        role="alertdialog"
                        aria-modal="true"
                        aria-label={resultDialog.title}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-body flex flex-col gap-2">
                            <h3 className="modal-title">{resultDialog.title}</h3>
                            <p className="menu-desc !mt-0" style={{ wordBreak: "break-word", whiteSpace: "pre-line" }}>{resultDialog.text}</p>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="ui-btn ui-btn-primary" onClick={() => setResultDialog(null)}>
                                tahu
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 换设备重连弹窗 */}
            {connectOpen && (
                <div className="modal-overlay" data-ui="modal" onClick={() => { if (busy !== "connect") setConnectOpen(false); }}>
                    <div
                        className="modal-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-label="Hubungkan layanan awan yang ada"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-body flex flex-col gap-3">
                            <h3 className="modal-title">Hubungkan layanan awan yang ada</h3>
                            <div className="menu-desc !mt-0 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                                Proyek, fungsi, dan data di awan masih ada, mengganti perangkat hanya kehilangan koneksi lokal. Masukkan alamat proyek dan kunci service_role saat penyebaran (dapat ditemukan di Supabase Console Settings → API), deteksi satu klik dan sambungkan, tidak perlu Access Token, dan tidak akan menyebarkan ulang.
                            </div>
                            <label className="flex flex-col gap-1">
                                <span className="menu-desc !mt-0">Alamat proyek Supabase</span>
                                <Input
                                    value={connectUrl}
                                    onChange={(e) => setConnectUrl(e.target.value)}
                                    placeholder="https://xxxx.supabase.co"
                                    spellCheck={false}
                                />
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="menu-desc !mt-0">service_role key</span>
                                <Input
                                    type="password"
                                    value={connectKey}
                                    onChange={(e) => setConnectKey(e.target.value)}
                                    placeholder="eyJ…"
                                    spellCheck={false}
                                />
                            </label>
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="ui-btn ui-btn-outline"
                                onClick={() => setConnectOpen(false)}
                                disabled={busy === "connect"}
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                className={`ui-btn ui-btn-primary ${busy === "connect" ? "is-busy" : ""}`}
                                onClick={() => void runConnect()}
                                disabled={Boolean(busy) || !connectUrl.trim() || !connectKey.trim()}
                            >
                                {busy === "connect"
                                    ? <><Loader2 size={15} className="animate-spin" /> {progress || "Menghubungkan…"}</>
                                    : "Deteksi dan hubungkan"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 部署范围弹窗 */}
            {dialogOpen && (
                <div className="modal-overlay" data-ui="modal" onClick={() => { if (busy !== "deploy") setDialogOpen(false); }}>
                    <div
                        className="modal-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-label="Buat proyek awan pribadi dan pilih cakupan penyebaran"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-body flex flex-col gap-3">
                            <h3 className="modal-title">Sebarkan awan pribadi</h3>
                            {!selectedRef ? (
                                <div className="menu-desc !mt-0 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                                    Akan membuat proyek mandiri "AI Phone Personal Cloud" baru, tidak akan menulis ke proyek yang sudah ada.
                                </div>
                            ) : (
                                <div className="menu-desc !mt-0 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                                    Akan memperbarui proyek khusus yang dibuat sebelumnya oleh AI Phone.
                                </div>
                            )}
                            {!selectedRef && (
                                <label className="flex flex-col gap-1">
                                    <span className="menu-desc !mt-0">Dibuat ke organisasi Supabase mana</span>
                                    <Select value={selectedOrganizationSlug} onChange={(e) => setSelectedOrganizationSlug(e.target.value)}>
                                        <option value="" disabled>Silakan pilih…</option>
                                        {organizations.map(org => (
                                            <option key={org.slug} value={org.slug}>
                                                {org.name || org.slug}
                                            </option>
                                        ))}
                                    </Select>
                                </label>
                            )}
                            {scopeRow("Cadangan cloud", scopeBackup, setScopeBackup, cloudReady)}
                            {scopeRow("Akses WeChat", scopeWeixin, setScopeWeixin, weixinDeployed)}
                            {scopeRow("Push offline", scopePush, setScopePush, pushActive)}
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="ui-btn ui-btn-outline"
                                onClick={() => setDialogOpen(false)}
                                disabled={busy === "deploy"}
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                className={`ui-btn ui-btn-primary ${busy === "deploy" ? "is-busy" : ""}`}
                                onClick={() => void runDeploy()}
                                disabled={Boolean(busy) || (!selectedRef && !selectedOrganizationSlug) || (!scopeBackup && !scopeWeixin && !scopePush)}
                            >
                                {busy === "deploy"
                                    ? <><Loader2 size={15} className="animate-spin" /> {progress || "Sedang menerapkan…"}</>
                                    : selectedRef ? "Mulai terapkan" : "Buat dan terapkan"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
