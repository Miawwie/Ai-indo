"use client";

// 「角色电脑」设置：一键部署（用户自己的 Cloudflare 账号）+ 地址/密钥 + 连接测试。
// 可插拔模块：不配置就等于不存在。

import { useState } from "react";
import { Laptop, Loader2, Rocket } from "lucide-react";
import { Input, Toggle } from "@/components/ui/form";
import {
    AGENT_COMPUTER_CONTAINER_DEPLOY_URL,
    AGENT_COMPUTER_DEPLOY_URL,
    loadAgentComputerConfig,
    saveAgentComputerConfig,
    testAgentComputer,
    type AgentComputerStatus,
} from "@/lib/agent-computer";
import {
    AGENT_COMPUTER_CAPABILITY_ID,
    getInternalCapability,
    loadInternalCapabilities,
    saveInternalCapabilities,
} from "@/lib/internal-capability-storage";

export function AgentComputerSettings({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [config, setConfig] = useState(() => loadAgentComputerConfig());
    const [testing, setTesting] = useState(false);
    const [status, setStatus] = useState<AgentComputerStatus | null>(null);
    // 部署按钮的目标：开 = 容器版（container 分支，配置已内置），关 = 普通版
    const [containerDeploy, setContainerDeploy] = useState(false);
    // 电脑归谁用的两个开关：小坊存在连接配置里，角色走内置能力（与旧工具箱开关同一份数据）
    const [connected, setConnected] = useState(() => {
        const saved = loadAgentComputerConfig();
        return Boolean(saved.endpoint && saved.token);
    });
    const [workshopOn, setWorkshopOn] = useState(() => loadAgentComputerConfig().workshopEnabled !== false);
    const [characterOn, setCharacterOn] = useState(() => {
        const capability = getInternalCapability(AGENT_COMPUTER_CAPABILITY_ID);
        return Boolean(capability && capability.enabled && capability.mode !== "off");
    });

    const handleWorkshopToggle = (value: boolean) => {
        const saved = loadAgentComputerConfig();
        saveAgentComputerConfig({ ...saved, workshopEnabled: value });
        setWorkshopOn(value);
    };

    const handleCharacterToggle = (value: boolean) => {
        const items = loadInternalCapabilities().map(item =>
            item.id === AGENT_COMPUTER_CAPABILITY_ID
                ? { ...item, enabled: value, mode: (value ? "auto" : "off") as typeof item.mode, updatedAt: Date.now() }
                : item);
        saveInternalCapabilities(items);
        setCharacterOn(value);
    };

    const handleTest = async () => {
        const draft = { ...config, endpoint: config.endpoint.trim().replace(/\/+$/, ""), token: config.token.trim() };
        if (!draft.endpoint || !draft.token) {
            onNotice?.("Harap isi alamat Worker dan kunci koneksi terlebih dahulu");
            return;
        }
        setTesting(true);
        setStatus(null);
        try {
            const result = await testAgentComputer(draft);
            setStatus(result);
            if (result.ok) {
                const saved = { ...draft, mode: result.mode };
                saveAgentComputerConfig(saved);
                setConfig(saved);
                setConnected(true);
                onNotice?.(result.mode === "container"
                    ? "Terhubung: Mode Container (Linux Asli)"
                    : result.mode === "shell" ? "Terhubung: Mode Lengkap (Hard Disk + shell)" : "Terhubung: Mode Dasar (Hard Disk)");
            }
        } finally {
            setTesting(false);
        }
    };

    const handleDisconnect = () => {
        saveAgentComputerConfig({ endpoint: "", token: "", workshopEnabled: workshopOn });
        setConfig({ endpoint: "", token: "", workshopEnabled: workshopOn });
        setStatus(null);
        setConnected(false);
        onNotice?.("Koneksi komputer karakter terputus (data cloud masih ada di akun Cloudflare kamu)");
    };

    return (
        <div className="flex flex-col gap-[16px]">
            <div className="ui-group-card !items-stretch">
                <div className="flex items-start gap-3">
                    <div className="ui-icon-circle shrink-0"><Laptop size={20} /></div>
                    <div className="flex-1 flex flex-col gap-1">
                        <span className="menu-label font-medium">Komputer Peran</span>
                        <span className="menu-desc !mt-0">
                            Berikan satu komputer cloud masing-masing untuk karakter dan Xiaofang: disk persisten + perintah umum. Diterapkan di akun Cloudflare milik kamu sendiri (cukup paket gratis), data sepenuhnya milikmu.
                        </span>
                    </div>
                </div>
                <div className="flex flex-col gap-3 mt-4">
                    <div className="flex items-center gap-3">
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <span className="menu-label">Versi Kontainer (Linux Asli)</span>
                            <span className="menu-desc !mt-0">Dapat menginstal software, akses internet penuh; memerlukan paket berbayar Cloudflare (mulai dari $5/bulan)</span>
                        </div>
                        <Toggle checked={containerDeploy} onChange={setContainerDeploy} />
                    </div>
                    <button
                        type="button"
                        className="ui-btn ui-btn-primary w-full justify-center"
                        onClick={() => window.open(containerDeploy ? AGENT_COMPUTER_CONTAINER_DEPLOY_URL : AGENT_COMPUTER_DEPLOY_URL, "_blank", "noopener")}
                    >
                        <Rocket size={16} /> {containerDeploy ? "Satu-klik deploy (Versi Kontainer) ke Cloudflare" : "Satu-klik deploy ke Cloudflare"}
                    </button>
                    <span className="menu-desc !mt-0 text-center">
                        {containerDeploy
                            ? "Konfigurasi versi kontainer sudah bawaan, prosesnya sama dengan deploy biasa tanpa mengubah file apa pun; saat deploy juga perlu menentukan kunci \"AGENT_TOKEN\" sendiri."
                            : "Saat deploy, kamu perlu menentukan sendiri kunci koneksi \"AGENT_TOKEN\"; setelah selesai, masukkan alamat Worker dan kunci di bawah ini."}
                    </span>
                    <button
                        type="button"
                        className="menu-desc !mt-0 text-center underline bg-transparent border-none cursor-pointer"
                        onClick={() => window.open("https://github.com/xiaolongbao0709/agent-computer#部署按钮失败--想删掉重新部署", "_blank", "noopener")}
                    >
                        Deploy satu-klik gagal? Ini ada cara lain
                    </button>
                </div>
            </div>

            <div className="ui-group-card !items-stretch">
                <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                        <span className="menu-label font-medium">Alamat Worker</span>
                        <Input
                            value={config.endpoint}
                            placeholder="https://ai-phone-agent-computer.xxx.workers.dev"
                            onChange={e => setConfig(current => ({ ...current, endpoint: e.target.value }))}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="menu-label font-medium">Kunci Koneksi (AGENT_TOKEN)</span>
                        <Input
                            type="password"
                            value={config.token}
                            placeholder="Kunci yang kamu tentukan sendiri saat deploy"
                            onChange={e => setConfig(current => ({ ...current, token: e.target.value }))}
                        />
                    </div>
                    <button
                        type="button"
                        className="ui-btn ui-btn-primary w-full justify-center"
                        disabled={testing}
                        onClick={() => void handleTest()}
                    >
                        {testing ? <><Loader2 size={16} className="animate-spin" /> Sedang menguji…</> : "Uji koneksi dan simpan"}
                    </button>
                    {status && (
                        <span className="menu-desc !mt-0 text-center">
                            {status.ok
                                ? status.mode === "container"
                                    ? "✓ Terhubung: Mode Kontainer (Linux Asli, bisa npm/pip, jaringan penuh)"
                                    : status.mode === "shell"
                                        ? "✓ Terhubung: Mode Lengkap (Hard disk + perintah shell)"
                                        : "✓ Terhubung: Mode Dasar (Hard disk tersedia; shell belum tersedia, lihat petunjuk deploy)"
                                : `✗ Koneksi gagal: ${status.error}`}
                        </span>
                    )}
                    {config.endpoint.trim() !== "" && (
                        <button type="button" className="ui-btn w-full justify-center text-[var(--c-danger)]" onClick={handleDisconnect}>
                            Putuskan koneksi
                        </button>
                    )}
                </div>
            </div>

            {connected && (
                <div className="ui-group-card !items-stretch">
                    <span className="menu-label font-medium">Siapa yang menggunakan komputer ini</span>
                    <div className="flex items-center gap-3 mt-3">
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <span className="menu-label">Karakter</span>
                            <span className="menu-desc !mt-0">Satu komputer mandiri untuk setiap karakter: menulis buku harian, membuka file lama, mengirim file, menjalankan perintah</span>
                        </div>
                        <Toggle checked={characterOn} onChange={handleCharacterToggle} />
                    </div>
                    <div className="flex items-center gap-3 mt-3">
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <span className="menu-label">Xiaofang (Workshop)</span>
                            <span className="menu-desc !mt-0">Berikan komputer kerja untuk Xiaofang: baca-tulis file, jalankan perintah, hasilkan dan serahkan file kepadamu</span>
                        </div>
                        <Toggle checked={workshopOn} onChange={handleWorkshopToggle} />
                    </div>
                </div>
            )}
        </div>
    );
}
