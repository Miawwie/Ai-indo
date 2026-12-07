// ── 工坊内容开发工场（P2b）──────────────────────────
// 让工坊 agent 把写好的内容直接装进本机：自定义 APP、小游戏（游戏大厅·本机测试）、
// 黑市剧场（工作室·本机测试）。全部只写浏览器本地存储，可在对应 UI 里删除，不碰远端。

import { getQaPageChars } from "./qa-prefs";
import { createCustomAppPackageFile } from "./custom-app-package";
import { downloadFile } from "./download-utils";
import {
    parseGameRoleSlots,
    upsertLocalTestGame,
    isLocalTestGameId,
    loadGameState,
    loadGameDrafts,
    saveGameDrafts,
} from "./game-storage";
import type { GameHallDraft, GameRoleSlot, GameTemplate, GameTemplateDraft } from "./game-types";
import { kvGet, kvSet } from "./kv-db";
import { GAME_CREATOR_GUIDE_MD, GAME_EMPTY_PICKER_HTML } from "./game-creator-guide";
import {
    upsertLocalTestTheater,
    isLocalTestTheaterId,
    loadBlackMarketState,
} from "./black-market-storage";
import type { BlackMarketTheaterTemplate } from "./black-market-types";
import {
    loadInstalledCustomApps,
    saveInstalledCustomAppsAsync,
    installCustomAppAsync,
    generateCustomAppRuntimeId,
    normalizeCustomAppManifestId,
    loadCustomAppPackage,
    CUSTOM_APP_PLACE_DESKTOP_EVENT,
} from "./custom-app-storage";
import { applyCustomAppRegistrationsAsync, formatCustomAppRegistrationSummary } from "./custom-app-registration";
import {
    UPSTREAM_REPO,
    compareForkWithUpstream,
    fetchForkFileText,
    fetchUpstreamFileText,
    loadContribFork,
    normalizeForkRepo,
    saveContribFork,
    submitContribution,
    type ContribCompareResult,
} from "./community-contrib";
import { loadQaGithubConfig } from "./qa-github";
import { loadUploadConfig } from "./resource-hub-upload";
import { CUSTOM_APP_CREATOR_GUIDE_MD } from "./custom-app-creator-guide";
import { fetchCustomAppMarketItems, fetchMyCustomAppMarketItems } from "./custom-app-market-client";
import { buildMarketItemByAppId, classifyInstalledApp, type MarketOwnershipData } from "./custom-app-ownership";
import type { CustomAppPermission, InstalledCustomApp } from "./custom-app-types";

/** 本轮对话创建的内容条目（供工坊内预览打开） */
export type QaCreatedContent = {
    type: "app" | "game" | "theater";
    /** app→安装应用 id；game/theater→本机测试 localId */
    refId: string;
    title: string;
};

// 与 qa-agent-tools 的 QaTool 结构保持一致（避免循环依赖，这里重复声明最小形状）
type QaContentTool = {
    name: string;
    /** 原生工具协议的稳定英文名（function 名仅允许 ASCII） */
    nativeName: string;
    description: string;
    schemaLines: string[];
    /** 原生工具协议的 JSON Schema 参数定义 */
    parameters: Record<string, unknown>;
    run: (
        args: Record<string, unknown>,
        context?: { signal?: AbortSignal; onContentCreated?: (item: QaCreatedContent) => void },
    ) => Promise<string>;
};

// ── 小工具 ──

function text(value: unknown, max = 4000): string {
    return typeof value === "string" ? value.slice(0, max).trim() : "";
}

/** 由标题生成稳定 slug：同名内容反复安装会更新同一条目（幂等）。 */
function stableSlug(seed: string): string {
    let hash = 5381;
    for (let i = 0; i < seed.length; i++) hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
    return hash.toString(36);
}

function normalizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
    if (!Array.isArray(value)) return [];
    return value
        .map((item) => text(item, maxLen))
        .filter(Boolean)
        .slice(0, maxItems);
}

// ── 创作指南（按需取文档，模型写内容前先读）──

const THEATER_GUIDE_MD = `# 黑市剧场（夜间档案）制作说明

一个剧场 = 一段有开场、有回合限制、有输出规则的互动小剧。运行时由场景引擎驱动：
你写的 aiInstruction 会作为系统提示词交给用户选定角色的 LLM，逐回合生成剧情。

## 字段
- title（必填）：档案名
- aiInstruction（必填，核心）：给 AI 的完整演出指令。写清世界观、角色行为规则、
  每回合输出什么。支持宏：{{char}}=角色名、{{user}}=用户名。
- openingHtml（必填）：开场画面 HTML（纯静态展示，无 JS 交互协议），
  用户点开档案先看到它，再进入正戏。
- outputContract（可选）：输出契约，会附在指令后，用于约束每回合输出格式
  （例如固定段落结构、必须包含的标记）。
- durationTurns（可选，默认 8，1-30）：回合数上限，到达后剧场收档。
- renderRules（可选数组）：正则渲染规则 {pattern, flags, className, template}，
  把 AI 输出里匹配的文本包装成带样式的片段（template 里 $1 引用捕获组）。
- renderCss（可选）：配合 renderRules 的自定义 CSS。
- memorySummaryPrompt（可选）：收档时把剧情总结写入角色记忆用的提示词。
- subtitle / synopsis / storyText / tags / rarity(common|rare|legend|encrypted) / glyph：陈列信息。

## 建议
- aiInstruction 用分节结构：【背景】【你扮演】【每回合规则】【禁止】。
- 想要花字/特效：renderRules 匹配 AI 按 outputContract 输出的标记，renderCss 上样式。
- 写完用「上架本机剧场」装进 黑市剧场 → 工作室 → 本机测试，可反复试演（写记忆、可删除）。`;

// ── 发布前结构体检 ────────────────────────────────────
// 拦下"装上才发现全按钮失灵"的两类事故：①分段接缝把文档提前收尾（</html> 后
// 还挂着几万字，浏览器当纯文本）；②内联脚本语法错误（一个多余的大括号让整块
// 脚本被拒绝执行）。体检不过 → 拒绝安装并返回具体问题，模型用「编辑」修复。

const SCRIPT_BLOCK_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

function validateGeneratedHtml(html: string, fileLabel: string): string | null {
    const problems: string[] = [];
    const lower = html.toLowerCase();
    const htmlClose = lower.lastIndexOf("</html>");
    if (htmlClose !== -1) {
        const after = html.slice(htmlClose + "</html>".length).trim();
        if (after) {
            problems.push(`Setelah </html> masih ada ${after.length.toLocaleString()} Konten karakter—dokumen diakhiri lebih awal (kesalahan sambungan segmen yang umum), konten ini akan diperlakukan sebagai teks biasa oleh browser, kode tidak akan dieksekusi`);
        }
    }
    // 配平检查基于"完整块剥离后是否还有孤立标签"：字符串里出现 </script> 时
    // 真实浏览器同样会提前终止脚本，标出来是正确行为
    const withoutBlocks = html.replace(SCRIPT_BLOCK_RE, "");
    if (/<script\b/i.test(withoutBlocks) || /<\/script>/i.test(withoutBlocks)) {
        problems.push("Ada tag <script> yang tidak berpasangan (tag buka/tutup berlebih, atau </script> muncul di dalam string skrip)");
    }
    // 内联脚本试编译：语法错误会让整块脚本被浏览器静默拒绝执行
    let match: RegExpExecArray | null;
    let blockIndex = 0;
    SCRIPT_BLOCK_RE.lastIndex = 0;
    while ((match = SCRIPT_BLOCK_RE.exec(html)) !== null) {
        blockIndex += 1;
        const attrs = match[1] ?? "";
        if (/\bsrc\s*=/i.test(attrs)) continue;
        const typeAttr = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1];
        if (typeAttr && !/javascript/i.test(typeAttr)) continue; // module/json 等语法不同，跳过
        const code = match[2] ?? "";
        if (!code.trim()) continue;
        try {
            // eslint-disable-next-line no-new-func
            new Function(code);
        } catch (error) {
            const line = html.slice(0, match.index).split("\n").length;
            problems.push(`Bab ${blockIndex} blok skrip (sekitar baris ${line} mulai) kesalahan sintaks: ${error instanceof Error ? error.message : String(error)} —seluruh blok skrip akan ditolak eksekusinya oleh browser, semua interaksi akan gagal`);
        }
    }
    if (problems.length === 0) return null;
    return `${fileLabel} Pemeriksaan kesehatan publikasi gagal, pemasangan ditolak:\n ${problems.map((p) => `· ${p}`).join("\n")} \nGunakan "Baca" untuk memeriksa teks asli di posisi terkait, gunakan "Edit" untuk memperbaiki lalu publikasikan ulang.`;
}

const contentGuideTool: QaContentTool = {
    name: "Panduan Pembuatan",
    nativeName: "read_creation_guide",
    description:
        "Instruksi resmi pembuatan untuk tiga jenis konten lokal (Aplikasi Kustom / Gim Mini / Teater Pasar Gelap). Wajib dibaca sebelum mulai menulis konten: berisi protokol runtime, API yang tersedia, arti bidang, dan batasan.",
    schemaLines: [
        "  Parameter:",
        "    · type (wajib) — app / game / theater",
        "    · page (opsional) — dikembalikan dengan paginasi jika panduan terlalu panjang, default hal 1",
        '  Panggil: [Jalankan Aksi:Panduan Kreatif({"type":"game"})]',
    ],
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater"], description: "Jenis konten" },
            page: { type: "number", description: "Nomor halaman, default 1" },
        },
        required: ["type"],
    },
    async run(args) {
        const type = text(args.type, 20);
        const guide =
            type === "app" ? CUSTOM_APP_CREATOR_GUIDE_MD
            : type === "game" ? GAME_CREATOR_GUIDE_MD
            : type === "theater" ? THEATER_GUIDE_MD
            : null;
        if (!guide) return "type harus berupa salah satu dari app / game / theater.";
        const pageSize = getQaPageChars();
        const pages = Math.max(1, Math.ceil(guide.length / pageSize));
        const page = Math.min(pages, Math.max(1, typeof args.page === "number" ? Math.floor(args.page) : 1));
        const slice = guide.slice((page - 1) * pageSize, page * pageSize);
        const head = `【${type} Panduan Kreatif Hal. ${page}/${pages} 】 ${pages > 1 ? `（Masih ada konten, gunakan parameter page untuk membalik halaman）` : ""}`;
        return `${head}\n${slice}`;
    },
};

// ── 安装自定义 APP ──

const SINGLE_HTML_APP_PERMISSIONS: CustomAppPermission[] = [
    "app.data.read",
    "app.data.write",
    "app.manifest.read",
    "characters.read",
    "user.persona.read",
    "memory.readCore",
    "memory.readLongTerm",
    "memory.readShortTerm",
    "memory.search",
    "ai.generate",
    "chat.read",
    "chat.sendMessage",
    "chat.sendCard",
    "chat.requestReply",
    "chat.contacts.write",
    "ui.toast",
    "notifications.read",
    "notifications.write",
    "tasks.schedule",
    "wallet.read",
    "wallet.pay",
];

const installAppTool: QaContentTool = {
    name: "Instal aplikasi lokal",
    nativeName: "install_local_app",
    parameters: {
        type: "object",
        properties: {
            name: { type: "string", description: "Nama aplikasi (ditampilkan di beranda)" },
            html: { type: "string", description: "HTML file tunggal lengkap (berisi CSS/JS inline)" },
            description: { type: "string", description: "Deskripsi singkat" },
            permissions: { type: "array", items: { type: "string" }, description: "Opsional: Timpa set izin default (jika butuh chat.tools, dll). Kosongkan untuk izin default file tunggal" },
        },
        required: ["name", "html"],
    },
    description:
        "Langsung instal APP HTML file tunggal kustom ke beranda ponsel kecil pengguna (sama seperti impor manual HTML tunggal oleh pengguna). Aplikasi dengan nama yang sama akan diperbarui di tempat (data aplikasi disimpan). Baca \"Panduan Kreatif\" type=app terlebih dahulu untuk memahami API host.",
    schemaLines: [
        "  Parameter:",
        "    · name (wajib) — Nama aplikasi (ditampilkan di beranda)",
        "    · html (wajib) — HTML file tunggal lengkap (berisi CSS/JS inline)",
        "    · description (opsional) — Deskripsi singkat",
        "    · permissions (opsional) — Array izin, menimpa set izin default (seperti chat.tools); kosongkan untuk izin default file tunggal",
        '  Panggil: [Jalankan Aksi:Instal aplikasi lokal({"name":"Pomodoro","html":"<!doctype html>…"})]',
    ],
    async run(args, context) {
        const name = text(args.name, 60);
        const html = typeof args.html === "string" ? args.html : "";
        if (!name) return "Kurang name (nama aplikasi).";
        if (!html.trim()) return "Kurang html (konten HTML file tunggal lengkap).";
        const problem = validateGeneratedHtml(html, `Aplikasi " ${name} " HTML`);
        if (problem) return problem;
        const description = text(args.description, 200);
        // 可选自定义权限：透传字符串，读取时 normalizeInstalledApp 会过滤无效项
        const customPerms = Array.isArray(args.permissions)
            ? ([...new Set(args.permissions.filter((v): v is string => typeof v === "string" && v.length < 60))] as CustomAppPermission[])
            : null;
        const perms = customPerms?.length ? customPerms : SINGLE_HTML_APP_PERMISSIONS;
        const now = new Date().toISOString();

        const apps = loadInstalledCustomApps();
        const existing = apps.find((app) => app.name.trim().toLowerCase() === name.toLowerCase());
        if (existing) {
            const denial = await denyIfOthersMarketApp(existing, "Timpa");
            if (denial) return `${denial} \nIngin membuat aplikasi sendiri, silakan gunakan nama lain.`;
            const updated: InstalledCustomApp = {
                ...existing,
                entryHtml: html,
                permissions: customPerms?.length ? perms : existing.permissions,
                manifest: customPerms?.length ? { ...existing.manifest, permissions: perms } : existing.manifest,
                description: description || existing.description,
                // 关联市场版的 APP 被改动：与 UI 编辑/换包一致，标记有未发布改动
                hasUnpublishedChanges: existing.marketItemId ? true : existing.hasUnpublishedChanges,
                updatedAt: now,
            };
            await saveInstalledCustomAppsAsync([updated, ...apps.filter((app) => app.id !== existing.id)]);
            context?.onContentCreated?.({ type: "app", refId: existing.id, title: name });
            const linkedNote = existing.marketItemId ? "Aplikasi ini sudah dipublikasikan, kartu uji lokal akan menampilkan \"Ada perubahan belum dipublikasikan\", pengguna cukup ketuk \"Publikasikan\" untuk mengirimkan pembaruan ke pasar." : "";
            return `✓ Aplikasi lokal diperbarui " ${name} " (data aplikasi disimpan). ${linkedNote} Beritahu pengguna: Ketuk tombol pratinjau di sebelah kolom input untuk langsung membukanya, atau cari di beranda " ${name}」。`;
        }

        const app: InstalledCustomApp = {
            id: generateCustomAppRuntimeId(name),
            name,
            version: "1.0.0",
            description: description || undefined,
            entryHtml: html,
            permissions: perms,
            manifest: {
                id: normalizeCustomAppManifestId(name),
                name,
                version: "1.0.0",
                entry: "index.html",
                permissions: perms,
            },
            assets: {},
            installedAt: now,
            updatedAt: now,
        };
        await installCustomAppAsync(app);
        // 请求桌面为新应用摆放图标（应用市场安装走同一落位逻辑）
        window.dispatchEvent(new CustomEvent(CUSTOM_APP_PLACE_DESKTOP_EVENT, { detail: { appId: app.id } }));
        context?.onContentCreated?.({ type: "app", refId: app.id, title: name });
        return `✓ Aplikasi lokal diinstal " ${name} ". Beritahu pengguna: Ketuk tombol pratinjau di sebelah kolom input untuk langsung membuka dan mengujinya; ikon aplikasi juga telah ditaruh di beranda, tekan lama untuk menghapus.`;
    },
};

// ── 应用包暂存区（分段写入 → 组包安装）──────────────
// 解决两个问题：① 模型单次输出有 max_tokens 上限，大 HTML 一次写不完——分多轮
// 追加暂存；② 单文件安装没有 manifest 声明（权限 / chat.tools 工具）——暂存区
// 支持完整应用包（manifest.json + 入口 + presets.json + 资源），组包后与上传 zip 等价。

type StagedAppFile = { text?: string; base64?: string };

// 暂存区持久化到 kv（IndexedDB）：手机上切后台/改设置随时可能触发页面重载，
// 纯内存 Map 会把已分段写入的几万字直接蒸发。懒加载 + 每次变更整份落盘。
const APP_STAGING_KEY = "ai_phone_qa_app_staging_v1";
const APP_STAGING_MEM = new Map<string, StagedAppFile>();
let appStagingLoaded = false;

function appStaging(): Map<string, StagedAppFile> {
    if (!appStagingLoaded) {
        appStagingLoaded = true;
        try {
            const parsed = JSON.parse(kvGet(APP_STAGING_KEY) || "[]") as Array<[string, StagedAppFile]>;
            if (Array.isArray(parsed)) {
                for (const [key, file] of parsed) {
                    if (typeof key === "string" && file && typeof file === "object") APP_STAGING_MEM.set(key, file);
                }
            }
        } catch {
            // ignore
        }
    }
    return APP_STAGING_MEM;
}

function persistAppStaging(): void {
    kvSet(APP_STAGING_KEY, JSON.stringify([...appStaging()]));
}
const STAGE_MAX_FILES = 40;
const STAGE_MAX_FILE_CHARS = 2_000_000;
const STAGE_MAX_TOTAL_CHARS = 10_000_000;

function stagePath(value: unknown): string {
    return String(value ?? "").replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "").trim();
}

function stagingSummary(): string {
    if (appStaging().size === 0) return "（Area penahapan kosong）";
    return [...appStaging().entries()]
        .map(([path, f]) => `${path}(${(f.text ?? f.base64 ?? "").length})`)
        .join("、");
}

const stageAppFileTool: QaContentTool = {
    name: "Tahan file aplikasi",
    nativeName: "stage_app_file",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "Jalur dalam paket, misal manifest.json / index.html / presets.json / icon.png" },
            content: { type: "string", description: "Konten file (teks; file biner kirim base64 dan set base64=true)" },
            append: { type: "boolean", description: "true=tambahkan ke akhir konten file yang ditahan (HTML besar ditulis dalam beberapa putaran)" },
            base64: { type: "boolean", description: "true=content adalah biner yang dienkode base64 (seperti ikon)" },
        },
        required: ["path", "content"],
    },
    description:
        "把应用包文件写入暂存区（不落盘）。大 HTML 超过单次输出上限时分多轮写：第一轮写骨架，后续轮 append=true 追加，绝不会被 max_tokens 截断。完整包需要 manifest.json（含 id/name/version/entry/permissions，可声明 chat.tools 等权限与 extensions.tools 工具）+ 入口 HTML；presets.json、图标等资源文件也可暂存。全部就绪后用「安装暂存应用」组包安装。",
    schemaLines: [
        "  Parameter:",
        "    · path (wajib) — jalur dalam paket (manifest.json / index.html / presets.json / icon.png…)",
        "    · content (wajib) — konten file; biner kirim base64 dan set base64=true",
        "    · append (opsional) — true=tambahkan ke akhir konten yang ditahan (file besar ditulis bertahap)",
        '  Panggil: [Jalankan Aksi:Tahan file aplikasi({"path":"index.html","content":"<!doctype html>…","append":true})]',
    ],
    async run(args) {
        const path = stagePath(args.path);
        if (!path || path.includes("..") || path.length > 100) return "path tidak valid (jalur relatif dalam paket, .. tidak diizinkan).";
        const content = typeof args.content === "string" ? args.content : "";
        if (!content) return "Kurang content.";
        if (appStaging().size >= STAGE_MAX_FILES && !appStaging().has(path)) return `Jumlah file yang di-staging telah mencapai batas ${STAGE_MAX_FILES}。`;
        const isBase64 = args.base64 === true;
        const existing = appStaging().get(path);
        let next: StagedAppFile;
        if (args.append === true && existing?.text != null && !isBase64) {
            next = { text: existing.text + content };
        } else if (args.append === true && existing?.base64 != null) {
            return `${path} Ini adalah penyimpanan biner sementara, penambahan (append) tidak didukung.`;
        } else {
            next = isBase64 ? { base64: content.replace(/\s+/g, "") } : { text: content };
        }
        const size = (next.text ?? next.base64 ?? "").length;
        if (size > STAGE_MAX_FILE_CHARS) return `Staging satu file melebihi batas ( ${size} > ${STAGE_MAX_FILE_CHARS} karakter).`;
        let total = size;
        for (const [k, f] of appStaging()) { if (k !== path) total += (f.text ?? f.base64 ?? "").length; }
        if (total > STAGE_MAX_TOTAL_CHARS) return `Total area staging melebihi batas ( ${total} > ${STAGE_MAX_TOTAL_CHARS} karakter).`;
        appStaging().set(path, next);
        persistAppStaging();
        return `✓ Berhasil di-staging ${path} (Saat ini ${size.toLocaleString()} karakter ${args.append === true ? ", kali ini penambahan" : ""} ). Area staging: ${stagingSummary()} Lanjutkan menambahkan atau menyimpan file lain; setelah semuanya siap, gunakan 'Publikasikan' type=app untuk mengemas dan menginstal.`;
    },
};

const installStagedAppTool: QaContentTool = {
    name: "Instal Aplikasi Tersimpan",
    nativeName: "install_staged_app",
    parameters: {
        type: "object",
        properties: { clear: { type: "boolean", description: "true=tidak mengemas, hanya mengosongkan area penyimpanan sementara (mulai dari awal)" } },
    },
    description:
        "Mengemas file di area penyimpanan menjadi paket aplikasi dan menginstalnya ke perangkat ini (setara dengan mengunggah zip: izin yang dideklarasikan manifest / chat.tools / extensions.tools / presets semuanya berlaku). Memerlukan manifest.json dan HTML entri di area penyimpanan. Aplikasi dengan nama/manifest id yang sama akan diperbarui di tempat (mempertahankan data aplikasi dan tautan toko). Setelah instalasi berhasil, area penyimpanan otomatis dikosongkan.",
    schemaLines: [
        "  Parameter:",
        "    · clear (opsional) — true=tidak menginstal, hanya mengosongkan area penyimpanan sementara",
        '  Panggilan: [Aksi: Instal Aplikasi Tersimpan ({})]',
    ],
    async run(args, context) {
        if (args.clear === true) {
            appStaging().clear();
            persistAppStaging();
            return "✓ Area penyimpanan telah dikosongkan.";
        }
        if (appStaging().size === 0) return "Area penyimpanan kosong. Gunakan 'Tulis' type=app untuk menulis manifest.json dan HTML entri terlebih dahulu (aplikasi file tunggal hanya butuh index.html).";
        if (!appStaging().has("manifest.json")) return `Area penyimpanan kekurangan manifest.json. Saat ini: ${stagingSummary()}`;
        for (const [path, staged] of appStaging()) {
            if (staged.text == null || !/\.html?$/i.test(path)) continue;
            const problem = validateGeneratedHtml(staged.text, `File tersimpan ${path}`);
            if (problem) return problem;
        }
        try {
            const JSZip = (await import("jszip")).default;
            const zip = new JSZip();
            for (const [path, f] of appStaging()) {
                if (f.base64 != null) {
                    const binary = atob(f.base64);
                    const bytes = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
                    zip.file(path, bytes);
                } else {
                    zip.file(path, f.text ?? "");
                }
            }
            const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip" });
            const loaded = await loadCustomAppPackage(new File([blob], "staged-app.zip", { type: "application/zip" }));

            // 同名 / 同 manifest id 原地更新：保留运行时 id（应用数据不丢）与市场关联
            const apps = loadInstalledCustomApps();
            const existing = apps.find(
                (a) => a.manifest?.id === loaded.manifest?.id || a.name.trim().toLowerCase() === loaded.name.trim().toLowerCase(),
            );
            if (existing) {
                const denial = await denyIfOthersMarketApp(existing, "Instalasi timpa");
                if (denial) return `${denial} Ingin mempublikasikan aplikasi sendiri? Harap ubah nama dan manifest id yang berbeda sebelum mengemas ulang.`;
            }
            let installed: InstalledCustomApp;
            if (existing) {
                installed = {
                    ...loaded,
                    id: existing.id,
                    installedAt: existing.installedAt,
                    marketItemId: existing.marketItemId,
                    hasUnpublishedChanges: existing.marketItemId ? true : existing.hasUnpublishedChanges,
                };
                await saveInstalledCustomAppsAsync([installed, ...apps.filter((a) => a.id !== existing.id)]);
            } else {
                installed = await installCustomAppAsync(loaded);
                window.dispatchEvent(new CustomEvent(CUSTOM_APP_PLACE_DESKTOP_EVENT, { detail: { appId: installed.id } }));
            }
            // 应用 manifest 声明（presets 等注册）
            let regNote = "";
            try {
                const summary = await applyCustomAppRegistrationsAsync(installed);
                const formatted = formatCustomAppRegistrationSummary(summary);
                if (formatted) regNote = `Terdaftar: ${formatted}。`;
            } catch {
                // 注册失败不阻塞安装
            }
            appStaging().clear();
            persistAppStaging();
            context?.onContentCreated?.({ type: "app", refId: installed.id, title: installed.name });
            const toolCount = installed.manifest?.extensions?.tools?.length ?? 0;
            const toolNote = toolCount > 0 ? `Mendeklarasikan ${toolCount} alat obrolan.` : "";
            return `✓ Sudah ${existing ? "memperbarui" : "Memasang"} Aplikasi " ${installed.name} (paket aplikasi lengkap). ${toolNote}${regNote} Beri tahu pengguna: ketuk tombol pratinjau di sebelah kolom input untuk langsung membukanya, atau cari di beranda ' ${installed.name}」。`;
        } catch (error) {
            return `Gagal mengemas dan menginstal: ${error instanceof Error ? error.message : String(error)} Area penyimpanan telah dipertahankan, dapat diperbaiki lalu dicoba lagi (kosongkan dengan clear=true).`;
        }
    },
};

// ── 安装本机游戏（游戏大厅 · 本机测试）──

function normalizeRoleSlots(value: unknown): GameRoleSlot[] {
    if (!Array.isArray(value)) return [];
    const slots: GameRoleSlot[] = [];
    for (const item of value.slice(0, 12)) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        const id = text(record.id, 64) || `slot_${slots.length + 1}`;
        const label = text(record.label, 40) || id;
        const min = Math.max(0, Math.min(12, Number(record.min) || 0));
        const max = Math.max(min || 1, Math.min(12, Number(record.max) || Math.max(min, 1)));
        slots.push({
            id,
            label,
            description: text(record.description, 200),
            required: record.required !== false,
            min,
            max,
        });
    }
    return slots;
}

const installGameTool: QaContentTool = {
    name: "Instal Game Lokal",
    nativeName: "install_local_game",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Nama game" },
            gameHtml: { type: "string", description: "HTML tunggal bodi game" },
            roleSlots: {
                type: "array",
                description: "Slot karakter; kosongkan jika game tanpa karakter",
                items: {
                    type: "object",
                    properties: {
                        id: { type: "string" }, label: { type: "string" }, description: { type: "string" },
                        required: { type: "boolean" }, min: { type: "number" }, max: { type: "number" },
                    },
                },
            },
            pickerHtml: { type: "string", description: "HTML antarmuka pilihan karakter (wajib diisi saat roleSlots diaktifkan)" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, playNote: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            fromDraft: { type: "boolean", description: "true=baca semua konten dari draf dengan judul yang sama untuk diinstal (digunakan setelah menulis game besar secara bertahap, tidak perlu mengirim ulang gameHtml)" },
        },
        required: ["title"],
    },
    description:
        "Instal game kecil yang telah dibuat ke Lobi Game → Bengkel Kreatif → Pengujian Lokal (tidak dipublikasikan ke toko). Instalasi berulang dengan judul yang sama akan memperbarui entri yang sama. Baca 'Panduan Kreatif' type=game terlebih dahulu untuk memahami protokol komunikasi antara HTML game dan host.",
    schemaLines: [
        "  Parameter:",
        "    · title (wajib) — Nama game",
        "    · gameHtml (wajib) — HTML tunggal bodi game",
        "    · roleSlots (opsional) — Array slot karakter [{id,label,description,required,min,max}]; kosongkan jika game tanpa karakter",
        "    · pickerHtml (wajib jika roleSlots diaktifkan) — HTML antarmuka pilihan karakter",
        "    · subtitle / synopsis / playNote / tags (opsional) — Informasi tampilan",
        "    · fromDraft (opsional) — true=baca semua konten dari draf berjudul sama untuk instalasi (game besar disimpan ke draf secara bertahap lalu gunakan ini)",
        '  Panggilan: [Aksi: Instal Game Lokal ({"title":"Gomoku","gameHtml":"<!doctype html>…"})] atau [Aksi: Instal Game Lokal ({"title":"Gomoku","fromDraft":true})]',
    ],
    async run(args, context) {
        const title = text(args.title, 80);
        if (!title) return "Kurang title (nama game).";
        // fromDraft：从同标题草稿取内容（大游戏分段存草稿后安装，不必重新传大字段）
        let sourceDraft: GameTemplateDraft | null = null;
        if (args.fromDraft === true) {
            const found = loadGameDrafts().find((item) => norm(item.title) === norm(title));
            if (!found) return `Tidak ada ' ${title} ' di kotak draf. Gunakan 'Tulis' type=game untuk menulis ke draf terlebih dahulu (game besar dapat ditambahkan secara bertahap), lalu publikasikan.`;
            sourceDraft = found.draft;
        }
        const gameHtml = sourceDraft ? sourceDraft.gameHtml : typeof args.gameHtml === "string" ? args.gameHtml : "";
        // fromDraft 时陈列字段与 tags 也取自草稿（否则 fromDraft 安装会丢掉草稿里的标签）
        const draftTags = sourceDraft ? sourceDraft.tagsText.split(/[\s,，]+/).filter(Boolean).slice(0, 8) : null;
        if (!gameHtml.trim()) return "Kurang gameHtml (HTML tunggal game). Untuk game besar, gunakan 'Tulis' type=game field=gameHtml untuk menulis ke draf secara bertahap, lalu publikasikan.";
        const gameHtmlProblem = validateGeneratedHtml(gameHtml, `Game ' ${title} 」gameHtml`);
        if (gameHtmlProblem) return gameHtmlProblem;
        const roleSlots = sourceDraft ? parseGameRoleSlots(sourceDraft.roleSlotsText) : normalizeRoleSlots(args.roleSlots);
        const pickerHtml = sourceDraft ? sourceDraft.pickerHtml.trim() : typeof args.pickerHtml === "string" ? args.pickerHtml.trim() : "";
        if (roleSlots.length > 0 && !pickerHtml) return "pickerHtml (Antarmuka Pemilihan Karakter) harus disediakan saat roleSlots diaktifkan.";

        const slug = stableSlug(title);
        const now = new Date().toISOString();
        const template: GameTemplate = {
            id: `qa_game_${slug}`,
            title,
            codeName: `QA-${slug.toUpperCase()}`,
            subtitle: sourceDraft ? text(sourceDraft.subtitle, 160) : text(args.subtitle, 160),
            synopsis: sourceDraft ? text(sourceDraft.synopsis, 600) : text(args.synopsis, 600),
            playNote: sourceDraft ? text(sourceDraft.playNote, 3000) : text(args.playNote, 3000),
            coverImage: "",
            tags: draftTags ?? normalizeStringArray(args.tags, 8, 24),
            authorId: "qa_workshop",
            authorName: "Bengkel",
            authorAvatar: "",
            source: "local",
            version: 1,
            roleSlots,
            pickerHtml: roleSlots.length > 0 ? pickerHtml : GAME_EMPTY_PICKER_HTML,
            gameHtml,
            allowExternalControl: false,
            purchaseCount: 0,
            rating: 0,
            likeCount: 0,
            favoriteCount: 0,
            commentCount: 0,
            createdAt: now,
            updatedAt: now,
        };
        const result = upsertLocalTestGame(`qa_${slug}`, template);
        if (!result.ok) return `Instalasi gagal: ${result.error ?? "Paket game tidak valid"} . Periksa apakah gameHtml adalah HTML yang lengkap.`;
        context?.onContentCreated?.({ type: "game", refId: result.installedGame?.localId ?? `localtest_game_qa_${slug}`, title });
        return `✓ Berhasil menginstal game lokal " ${title} ". Beritahu pengguna: klik tombol pratinjau di sebelah kotak input untuk langsung bermain; game juga ada di Lobi Game → Workshop → Tes Lokal; menginstal ulang game dengan nama yang sama akan memperbarui secara otomatis.`;
    },
};

// ── 上架本机剧场（黑市剧场 · 工作室 · 本机测试）──

const installTheaterTool: QaContentTool = {
    name: "Terbitkan Teater Lokal",
    nativeName: "install_local_theater",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Nama Arsip" },
            aiInstruction: { type: "string", description: "Perintah pertunjukan lengkap untuk AI, mendukung makro {{char}}/{{user}}" },
            openingHtml: { type: "string", description: "HTML Layanan Pembukaan" },
            outputContract: { type: "string" },
            renderRules: { type: "array", items: { type: "object", properties: { pattern: { type: "string" }, flags: { type: "string" }, className: { type: "string" }, template: { type: "string" } } } },
            renderCss: { type: "string" }, memorySummaryPrompt: { type: "string" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, storyText: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            rarity: { type: "string", enum: ["common", "rare", "legend", "encrypted"] },
            glyph: { type: "string" }, durationTurns: { type: "number", description: "Batas jumlah giliran 1-30, default 8" },
            fromDraft: { type: "boolean", description: "true=Baca konten dari draf dengan judul yang sama untuk diterbitkan (digunakan setelah menulis pembukaan panjang secara bertahap, tidak perlu mengirim ulang field besar)" },
        },
        required: ["title"],
    },
    description:
        "Terbitkan teater pasar gelap (arsip malam) yang telah ditulis ke Teater Pasar Gelap → Workshop → Tes Lokal (tidak menerbitkan ke pasar, tidak memotong uang). Penerbitan ulang dengan judul yang sama akan memperbarui entri yang sama. Baca \"Panduan Kreasi\" type=theater sebelum menulis.",
    schemaLines: [
        "  Parameter:",
        "    · title (wajib) — Nama arsip",
        "    · aiInstruction (wajib) — Perintah pertunjukan lengkap untuk AI (mendukung makro {{char}}/{{user}})",
        "    · openingHtml (wajib) — HTML layar pembukaan",
        "    · outputContract / renderRules / renderCss / memorySummaryPrompt (opsional) — Kontrol output dan rendering",
        "    · subtitle / synopsis / storyText / tags / rarity / glyph / durationTurns (opsional) — Tampilan dan jumlah giliran",
        "    · fromDraft (opsional) — true=Baca konten dari draf dengan judul yang sama untuk menerbitkan (simpan field besar ke draf secara bertahap terlebih dahulu lalu gunakan ini)",
        '  Panggil: [Eksekusi Aksi: Terbitkan Teater Lokal({"title":"Arsip Malam Hujan","aiInstruction":"…","openingHtml":"<div>…</div>"})] atau [Eksekusi Aksi: Terbitkan Teater Lokal({"title":"Arsip Malam Hujan","fromDraft":true})]',
    ],
    async run(args, context) {
        const title = text(args.title, 80);
        if (!title) return "Judul (nama arsip) tidak ada.";
        // fromDraft：从同标题草稿取内容（超长字段分段存草稿后上架）
        let theaterDraft: Record<string, unknown> | null = null;
        if (args.fromDraft === true) {
            const found = loadBmDrafts().find((item) => norm(item.title) === norm(title));
            if (!found) return `Tidak ada " ${title} " di kotak draf teater. Gunakan "Tulis" type=theater untuk menulis ke draf terlebih dahulu (field besar dapat ditambahkan secara bertahap), lalu publikasikan.`;
            theaterDraft = found.draft as unknown as Record<string, unknown>;
        }
        const pick = (key: string, arg: unknown): string =>
            typeof arg === "string" && arg.trim() ? arg.trim() : theaterDraft ? String(theaterDraft[key] ?? "").trim() : "";
        const aiInstruction = pick("aiInstruction", args.aiInstruction);
        const openingHtml = pick("openingHtml", args.openingHtml);
        if (!aiInstruction) return "aiInstruction (perintah pertunjukan) tidak ada.";
        if (!openingHtml) return "openingHtml (layar pembukaan) tidak ada.";

        const slug = stableSlug(title);
        const now = new Date().toISOString();
        const rarity = args.rarity === "rare" || args.rarity === "legend" || args.rarity === "encrypted" ? args.rarity : "common";
        const durationTurns = Math.min(30, Math.max(1, Number(args.durationTurns) || 8));
        const template: BlackMarketTheaterTemplate = {
            id: `qa_theater_${slug}`,
            title,
            codeName: `QA-${slug.toUpperCase()}`,
            subtitle: text(args.subtitle, 160) || pick("subtitle", ""),
            synopsis: text(args.synopsis, 600) || pick("synopsis", ""),
            storyText: text(args.storyText, 2000) || pick("storyText", ""),
            tags: normalizeStringArray(args.tags, 8, 24).length
                ? normalizeStringArray(args.tags, 8, 24)
                : theaterDraft
                    ? String(theaterDraft.tagsText ?? "").split(/[\s,，]+/).filter(Boolean).slice(0, 8)
                    : [],
            rarity,
            glyph: text(args.glyph, 8) || "◆",
            price: 0,
            authorId: "qa_workshop",
            authorName: "Bengkel",
            source: "local",
            version: 1,
            durationTurns,
            allowExternalControl: false,
            openingHtml,
            aiInstruction,
            outputContract: text(args.outputContract, 12000) || pick("outputContract", "").slice(0, 12000),
            renderRules: Array.isArray(args.renderRules)
                ? (args.renderRules as BlackMarketTheaterTemplate["renderRules"])
                : theaterDraft
                    ? ((): BlackMarketTheaterTemplate["renderRules"] => {
                        try { const r = JSON.parse(String(theaterDraft.renderRulesText ?? "[]")); return Array.isArray(r) ? r : []; } catch { return []; }
                    })()
                    : [],
            renderCss: text(args.renderCss, 20000) || pick("renderCss", "").slice(0, 20000),
            memorySummaryPrompt: text(args.memorySummaryPrompt, 12000) || pick("memorySummaryPrompt", "").slice(0, 12000),
            purchaseCount: 0,
            rating: 0,
            createdAt: now,
            updatedAt: now,
        };
        const result = upsertLocalTestTheater(`qa_${slug}`, template);
        if (!result.ok) return `Gagal menerbitkan: ${result.error ?? "Arsip malam tidak valid"}。`;
        context?.onContentCreated?.({ type: "theater", refId: result.ownedTheater?.localId ?? `localtest_theater_qa_${slug}`, title });
        return `✓ Berhasil menerbitkan teater lokal " ${title} ". Beritahu pengguna: klik tombol pratinjau di sebelah kotak input untuk langsung mencoba pertunjukan; teater juga ada di Teater Pasar Gelap → Workshop → Tes Lokal; menerbitkan ulang teater dengan nama yang sama akan memperbarui secara otomatis.`;
    },
};

// ── 草稿箱访问（游戏走 game-storage；黑市草稿存储在组件内，这里按同一 kv 键与记录形状读写）──

const BM_DRAFTS_KEY = "ai_phone_black_market_studio_drafts_v1";

type BmStudioDraftRecord = {
    id: string;
    title: string;
    draft: Record<string, unknown>;
    sourceTemplateId?: string;
    sourceTemplateTitle?: string;
    hasUnpublishedChanges?: boolean;
    /** 资源集市来源标记：别人的作品，不能上架（与 black-market-app 同字段） */
    importedFrom?: string;
    createdAt: string;
    updatedAt: string;
};

function loadBmDrafts(): BmStudioDraftRecord[] {
    try {
        const parsed = JSON.parse(kvGet(BM_DRAFTS_KEY) || "[]") as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is BmStudioDraftRecord =>
            Boolean(item && typeof item === "object" && text((item as Record<string, unknown>).id, 160)));
    } catch {
        return [];
    }
}

function saveBmDrafts(drafts: BmStudioDraftRecord[]): void {
    kvSet(BM_DRAFTS_KEY, JSON.stringify(drafts.slice(0, 80)));
}

function norm(value: unknown): string {
    return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

// ── 读取本机内容（本机测试 / 草稿箱，分页）──

function paginate(doc: string, pageArg: unknown, head: string): string {
    const pageSize = getQaPageChars();
    const pages = Math.max(1, Math.ceil(doc.length / pageSize));
    const page = Math.min(pages, Math.max(1, typeof pageArg === "number" ? Math.floor(pageArg) : 1));
    const slice = doc.slice((page - 1) * pageSize, page * pageSize);
    return `【${head} Bagian ${page}/${pages} 】 ${pages > 1 ? "（Masih ada konten, gunakan parameter page untuk membalik halaman）" : ""}\n${slice}`;
}

function section(label: string, value: string): string {
    return value.trim() ? `\n=== ${label} ===\n${value}` : "";
}

// 版权护栏：从市场安装的他人应用，源码读取/导出/修改仅限作者本人。
// 归类逻辑与市场 UI 的"本地测试"分区共用同一实现（lib/custom-app-ownership），
// 保证"本地测试里看不到的，小坊也碰不到"。市场数据短暂缓存，连续操作不反复拉接口。
let marketOwnershipCache: { at: number; data: MarketOwnershipData } | null = null;

async function fetchMarketOwnershipData(): Promise<MarketOwnershipData> {
    if (marketOwnershipCache && Date.now() - marketOwnershipCache.at < 60_000) return marketOwnershipCache.data;
    const [publicItems, myItems] = await Promise.all([fetchCustomAppMarketItems(), fetchMyCustomAppMarketItems()]);
    const data: MarketOwnershipData = { myItems, itemByAppId: buildMarketItemByAppId(publicItems, myItems) };
    marketOwnershipCache = { at: Date.now(), data };
    return data;
}

async function denyIfOthersMarketApp(app: InstalledCustomApp, action: string): Promise<string | null> {
    // 资源集市导入的应用不依赖服务端判定，离线也照样拒绝
    if (app.resourceHubPath) {
        return `「${app.name} " adalah karya orang lain yang diimpor dari pasar sumber daya dan hanya dapat digunakan secara lokal, ${action} Hanya untuk penulis asli.`;
    }
    let data: MarketOwnershipData;
    try {
        data = await fetchMarketOwnershipData();
    } catch {
        // 失败策略与市场 UI 相反（UI 宽容防创作区被离线锁死，这里严格防泄露）：
        // 带市场标记的一律拒绝，宁可等联网确认；仅无标记应用放行——
        // 刚在本机写出的新应用不能因断网而无法继续迭代。
        if (!app.marketItemId) return null;  // 集市导入的已在函数开头拦下，这里只剩纯本地创作
        return `「${app.name} " dikaitkan dengan entri pasar aplikasi, dan saat ini tidak dapat dikonfirmasi apakah Anda adalah penulisnya (belum masuk atau ada gangguan jaringan). Untuk melindungi hak cipta kreator, untuk sementara tidak dapat ${action} Silakan sambungkan ke internet dan masuk lalu coba lagi; jika ini adalah aplikasi yang Anda publikasikan sendiri, Anda dapat beroperasi secara normal saat itu.`;
    }
    if (classifyInstalledApp(app, data) === "others") {
        return `「${app.name} " adalah karya orang lain yang diinstal dari pasar aplikasi. Untuk melindungi hak cipta kreator, ${action} Hanya untuk penulis asli. Jika Anda perlu membuat karya turunan, silakan hubungi penulis asli atau lihat instruksi lisensinya di pasar.`;
    }
    return null;
}

const readContentTool: QaContentTool = {
    name: "Baca konten lokal",
    nativeName: "read_local_content",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater"], description: "Jenis konten" },
            name: { type: "string", description: "Nama APP / Judul Game / Nama Arsip Teater (gunakan \"Daftar\" untuk memeriksa apa yang ada terlebih dahulu)" },
            page: { type: "number", description: "Kembalikan halaman demi halaman saat konten panjang, default halaman 1" },
        },
        required: ["type", "name"],
    },
    description:
        "Membaca kode sumber lengkap dan kolom dari konten lokal: Aplikasi kustom (termasuk HTML), Game (prioritas Kotak Draf, lalu Pengujian Lokal), Teater (prioritas Kotak Draf, lalu Pengujian Lokal). Baca sebelum mengubah, dan tulis kembali menggunakan alat simpan/instal yang sesuai setelah selesai.",
    schemaLines: [
        "  Parameter:",
        "    · type (wajib) — app / game / theater",
        "    · name (wajib) — Nama APP / Judul Game / Nama Arsip Teater",
        "    · page (opsional) — Penomoran halaman jika konten panjang, default hal 1",
        '  Panggil: [Jalankan Aksi:Baca Konten Lokal({"type":"game","name":"Gomoku"})]',
    ],
    async run(args) {
        const type = text(args.type, 20);
        const name = text(args.name, 80);
        if (!name) return "Kurang name. Gunakan \"Daftar\" untuk melihat apa yang ada di perangkat.";

        if (type === "app") {
            const app = loadInstalledCustomApps().find((item) => norm(item.name) === norm(name));
            if (!app) return `Tidak ditemukan APP kustom bernama " ${name} ". Gunakan "Daftar" untuk memastikan nama.`;
            const denial = await denyIfOthersMarketApp(app, "Baca kode sumber");
            if (denial) return denial;
            const assets = Object.values(app.assets).map((a) => a.path);
            const doc = [
                `Nama: ${app.name} · v${app.version}`,
                `Bio: ${app.description || "(Tidak ada)"}`,
                `Izin: ${app.permissions.join("、") || "(Tidak ada)"}`,
                `Tautan Pasar: ${app.marketItemId ? `Telah dirilis (entri ${app.marketItemId}${app.hasUnpublishedChanges ? ", ada perubahan yang belum dipublikasikan" : ""}）` : "Tidak di rak"}`,
                `Sumber daya terlampir: ${assets.length ? assets.join("、") : "(Tidak ada, aplikasi file tunggal)"}`,
                section("entryHtml", app.entryHtml),
            ].join("\n");
            return paginate(doc, args.page, `APP「${app.name}」`);
        }

        if (type === "game") {
            const draft = loadGameDrafts().find((item) => norm(item.title) === norm(name));
            if (draft) {
                const d = draft.draft;
                const doc = [
                    `Sumber: Kotak draf (Judul " ${draft.title}」）`,
                    `Tautan Rilis: ${draft.publishedTemplateId ? `Telah dirilis (entri ${draft.publishedTemplateId}${draft.hasUnpublishedChanges ? ", ada perubahan yang belum dipublikasikan" : ""}）` : "Belum dipublikasikan"}`,
                    `subtitle：${d.subtitle || "(Tidak ada)"}`,
                    `synopsis：${d.synopsis || "(Tidak ada)"}`,
                    `playNote：${d.playNote || "(Tidak ada)"}`,
                    `tags：${d.tagsText || "(Tidak ada)"}`,
                    `roleSlots：${d.roleSlotsText || "[]"}`,
                    section("gameHtml", d.gameHtml),
                    section("pickerHtml", d.pickerHtml),
                ].join("\n");
                return paginate(doc, args.page, `Draf game " ${draft.title}」`);
            }
            const installed = loadGameState().installedGames
                .find((g) => isLocalTestGameId(g.localId) && norm(g.templateSnapshot.title) === norm(name));
            if (!installed) return `Tidak ditemukan " ${name} " di Kotak Draf maupun Pengujian Lokal. Gunakan "Daftar" untuk memastikan nama.`;
            const t = installed.templateSnapshot;
            const doc = [
                `Sumber: Pengujian lokal (localId ${installed.localId}）`,
                `subtitle：${t.subtitle || "(Tidak ada)"}`,
                `synopsis：${t.synopsis || "(Tidak ada)"}`,
                `tags：${t.tags.join("、") || "(Tidak ada)"}`,
                `roleSlots：${JSON.stringify(t.roleSlots)}`,
                section("gameHtml", t.gameHtml),
                section("pickerHtml", t.pickerHtml),
            ].join("\n");
            return paginate(doc, args.page, `Game pengujian lokal " ${t.title}」`);
        }

        if (type === "theater") {
            const draft = loadBmDrafts().find((item) => norm(item.title) === norm(name));
            if (draft) {
                const d = draft.draft;
                const doc = [
                    `Sumber: Kotak draf (Judul " ${draft.title}」）`,
                    `Tautan Rilis: ${draft.sourceTemplateId ? `Telah dirilis (arsip ${draft.sourceTemplateId}${draft.hasUnpublishedChanges ? ", ada perubahan yang belum dipublikasikan" : ""}）` : "Belum dipublikasikan"}`,
                    `subtitle：${text(d.subtitle, 300) || "(Tidak ada)"}`,
                    `synopsis：${text(d.synopsis, 1000) || "(Tidak ada)"}`,
                    `storyText：${text(d.storyText, 3000) || "(Tidak ada)"}`,
                    `tags：${text(d.tagsText, 200) || "(Tidak ada)"}`,
                    section("aiInstruction", String(d.aiInstruction ?? "")),
                    section("openingHtml", String(d.openingHtml ?? "")),
                    section("outputContract", String(d.outputContract ?? "")),
                    section("renderRules(JSON)", String(d.renderRulesText ?? "")),
                    section("renderCss", String(d.renderCss ?? "")),
                    section("memorySummaryPrompt", String(d.memorySummaryPrompt ?? "")),
                ].join("\n");
                return paginate(doc, args.page, `Draf teater " ${draft.title}」`);
            }
            const owned = loadBlackMarketState().ownedTheaters
                .find((t) => isLocalTestTheaterId(t.localId) && norm(t.templateSnapshot.title) === norm(name));
            if (!owned) return `Tidak ditemukan " ${name} " di Kotak Draf maupun Pengujian Lokal. Gunakan "Daftar" untuk memastikan nama.`;
            const t = owned.templateSnapshot;
            const doc = [
                `Sumber: Pengujian lokal (localId ${owned.localId}）`,
                `subtitle：${t.subtitle || "(Tidak ada)"}`,
                `synopsis：${t.synopsis || "(Tidak ada)"}`,
                `durationTurns：${t.durationTurns}`,
                section("aiInstruction", t.aiInstruction),
                section("openingHtml", t.openingHtml),
                section("outputContract", t.outputContract),
                section("renderRules(JSON)", JSON.stringify(t.renderRules)),
                section("renderCss", t.renderCss),
                section("memorySummaryPrompt", t.memorySummaryPrompt),
            ].join("\n");
            return paginate(doc, args.page, `Teater pengujian lokal " ${t.title}」`);
        }

        return "type harus berupa salah satu dari app / game / theater.";
    },
};

// ── 保存游戏草稿（改草稿箱；只传要改的字段，未传的沿用原值）──

const saveGameDraftTool: QaContentTool = {
    name: "Simpan draf game",
    nativeName: "save_game_draft",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Judul draf (perbarui jika cocok dengan draf yang ada, atau buat baru jika belum)" },
            gameHtml: { type: "string", description: "HTML file tunggal inti game (wajib saat membuat baru; timpa keseluruhan)" },
            gameHtmlAppend: { type: "string", description: "Tambahkan ke akhir gameHtml draf yang ada (game besar ditulis dalam beberapa tahap untuk menghindari batas output tunggal)" },
            roleSlots: { type: "array", description: "Slot karakter; kirim [] jika game tanpa karakter", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" }, description: { type: "string" }, required: { type: "boolean" }, min: { type: "number" }, max: { type: "number" } } } },
            pickerHtml: { type: "string", description: "HTML antarmuka pilihan karakter" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, playNote: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
        },
        required: ["title"],
    },
    description:
        "Tulis game ke Lobi Game → Bengkel Kreatif → Kotak Draf: Draf dengan judul yang sama akan diperbarui (hanya menimpa kolom yang dikirim, pertahankan tautan rilis, kartu akan menunjukkan ada perubahan yang belum dipublikasikan), jika tidak ada akan dibuat baru. Sebelum mengubah draf pengguna yang sudah ada, gunakan \"Baca Konten Lokal\" untuk melihat konten saat ini.",
    schemaLines: [
        "  Parameter:",
        "    · title (wajib) — Judul draf (perbarui jika cocok dengan draf yang ada, atau buat baru)",
        "    · gameHtml (wajib saat membuat baru) — HTML file tunggal inti game (timpa keseluruhan)",
        "    · gameHtmlAppend (opsional) — Tambahkan ke akhir gameHtml yang ada: game besar menggunakan gameHtml untuk kerangka pada tahap pertama, dan gunakan ini untuk kelanjutan bertahap di tahap berikutnya",
        "    · roleSlots / pickerHtml / subtitle / synopsis / playNote / tags (opsional) — Hanya kirim kolom yang ingin diubah",
        '  Panggil: [Jalankan Aksi:Simpan Draf Game({"title":"Gomoku","synopsis":"Sinopsis baru"})]',
    ],
    async run(args) {
        const title = text(args.title, 80);
        if (!title) return "Kurang title (judul draf).";
        const drafts = loadGameDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(title));
        const appendHtml = typeof args.gameHtmlAppend === "string" ? args.gameHtmlAppend : "";
        let gameHtml = typeof args.gameHtml === "string" && args.gameHtml.trim() ? args.gameHtml : existing?.draft.gameHtml ?? "";
        if (appendHtml) gameHtml = (gameHtml || "") + appendHtml;
        if (!gameHtml.trim()) return `Tidak ada ' ${title} ", membuat draf baru harus menyertakan gameHtml.`;
        if (gameHtml.length > 2_000_000) return "gameHtml melebihi batas 2MB.";

        const base: GameTemplateDraft = existing?.draft ?? {
            title, codeName: "QA", subtitle: "", synopsis: "", playNote: "", coverImage: "",
            tagsText: "Interaksi", authorName: "Bengkel", roleSlotsText: "[]", pickerHtml: "", gameHtml: "",
            allowExternalControl: false,
        };
        const next: GameTemplateDraft = {
            ...base,
            title,
            gameHtml,
            pickerHtml: typeof args.pickerHtml === "string" ? args.pickerHtml : base.pickerHtml,
            roleSlotsText: Array.isArray(args.roleSlots) ? JSON.stringify(normalizeRoleSlots(args.roleSlots)) : base.roleSlotsText,
            subtitle: typeof args.subtitle === "string" ? text(args.subtitle, 160) : base.subtitle,
            synopsis: typeof args.synopsis === "string" ? text(args.synopsis, 600) : base.synopsis,
            playNote: typeof args.playNote === "string" ? text(args.playNote, 3000) : base.playNote,
            tagsText: Array.isArray(args.tags) ? normalizeStringArray(args.tags, 8, 24).join(" ") : base.tagsText,
        };
        const now = new Date().toISOString();
        const record: GameHallDraft = {
            id: existing?.id ?? `qa_draft_${stableSlug(title)}`,
            title,
            draft: next,
            publishedTemplateId: existing?.publishedTemplateId,
            // 关联已发布条目的草稿被改动：与 UI 存草稿一致，标记有未发布改动
            hasUnpublishedChanges: existing?.publishedTemplateId ? true : undefined,
            // 集市来源标记必须原样保留，否则让小坊改一次就把出处洗掉了
            importedFrom: existing?.importedFrom,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
        };
        saveGameDrafts([record, ...drafts.filter((item) => item.id !== record.id)]);
        const linked = existing?.publishedTemplateId
            ? "Draft ini terhubung ke entri yang dipublikasikan, kartu akan menampilkan \"Ada perubahan belum dipublikasikan\", pengguna dapat mengklik \"Perbarui Publikasi\" di editor draft untuk menyinkronkannya ke lobi bersama."
            : "Pengguna dapat mengklik \"Uji Perangkat\" untuk mencoba atau \"Publikasikan Bersama\" untuk mencantumkannya di editor draft.";
        const appendNote = appendHtml ? `Penambahan kali ini ${appendHtml.length.toLocaleString()} karakter, gameHtml saat ini total ${gameHtml.length.toLocaleString()} karakter. Setelah selesai, Anda dapat menggunakan "Instal Game Lokal" fromDraft untuk mencantumkan dan memainkannya.` : "";
        return `✓ Sudah ${existing ? "memperbarui" : "Baru"} Draf game " ${title} " (Lobi Game → Lokakarya Kreasi → Kotak Draft). ${appendNote}${linked}`;
    },
};

// ── 保存剧场草稿（改草稿箱；只传要改的字段，未传的沿用原值）──

const saveTheaterDraftTool: QaContentTool = {
    name: "Simpan Draft Teater",
    nativeName: "save_theater_draft",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Nama arsip (perbarui jika cocok dengan draft yang ada, atau buat baru jika tidak)" },
            aiInstruction: { type: "string", description: "Instruksi pertunjukan lengkap untuk AI (wajib saat membuat baru)" },
            openingHtml: { type: "string", description: "HTML layar pembuka (wajib saat membuat baru; menimpa seluruhnya)" },
            openingHtmlAppend: { type: "string", description: "Tambahkan ke akhir openingHtml draft yang ada (pembuka yang sangat panjang ditulis dalam beberapa ronde)" },
            outputContract: { type: "string" },
            renderRules: { type: "array", items: { type: "object", properties: { pattern: { type: "string" }, flags: { type: "string" }, className: { type: "string" }, template: { type: "string" } } } },
            renderCss: { type: "string" }, memorySummaryPrompt: { type: "string" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, storyText: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
        },
        required: ["title"],
    },
    description:
        "Tulis teater ke Pasar Gelap Teater → Studio → Kotak Draft: Draft dengan nama yang sama akan diperbarui (hanya menimpa bidang yang diteruskan, mempertahankan asosiasi publikasi, kartu akan meminta ada perubahan yang belum dipublikasikan), jika tidak ada maka buat baru. Sebelum mengubah draft pengguna yang sudah ada, gunakan \"Baca Konten Lokal\" untuk melihat konten saat ini.",
    schemaLines: [
        "  Parameter:",
        "    · title (wajib) — Nama arsip (perbarui jika cocok dengan draft yang ada, atau buat baru jika tidak)",
        "    · aiInstruction / openingHtml (wajib saat membuat baru) — Instruksi pertunjukan / Layar pembuka",
        "    · openingHtmlAppend (opsional) — Tambahkan ke akhir openingHtml yang ada (pembuka yang sangat panjang ditulis dalam beberapa ronde)",
        "    · outputContract / renderRules / renderCss / memorySummaryPrompt / subtitle / synopsis / storyText / tags (opsional) — Hanya teruskan bidang yang ingin diubah",
        '  Panggil: [Tindakan: Simpan Draft Teater({"title":"Arsip Malam Hujan","synopsis":"Sinopsis Baru"})]',
    ],
    async run(args) {
        const title = text(args.title, 80);
        if (!title) return "Judul (nama arsip) tidak ada.";
        const drafts = loadBmDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(title));
        const base = existing?.draft ?? {
            title, codeName: "QA", subtitle: "", synopsis: "", storyText: "", tagsText: "",
            price: "0", authorName: "Bengkel", openingHtml: "", allowExternalControl: false,
            aiInstruction: "", outputContract: "", renderRulesText: "[]", renderCss: "", memorySummaryPrompt: "",
        };
        const aiInstruction = typeof args.aiInstruction === "string" && args.aiInstruction.trim() ? args.aiInstruction : String(base.aiInstruction ?? "");
        const openingAppend = typeof args.openingHtmlAppend === "string" ? args.openingHtmlAppend : "";
        let openingHtml = typeof args.openingHtml === "string" && args.openingHtml.trim() ? args.openingHtml : String(base.openingHtml ?? "");
        if (openingAppend) openingHtml = (openingHtml || "") + openingAppend;
        if (openingHtml.length > 2_000_000) return "openingHtml melebihi batas 2MB.";
        if (!aiInstruction.trim() || !openingHtml.trim()) {
            return `Tidak ada ' ${title} ", draft baru harus menyediakan aiInstruction dan openingHtml secara bersamaan.`;
        }
        const next = {
            ...base,
            title,
            aiInstruction,
            openingHtml,
            outputContract: typeof args.outputContract === "string" ? args.outputContract : base.outputContract,
            renderRulesText: Array.isArray(args.renderRules) ? JSON.stringify(args.renderRules) : String(base.renderRulesText ?? "[]"),
            renderCss: typeof args.renderCss === "string" ? args.renderCss : base.renderCss,
            memorySummaryPrompt: typeof args.memorySummaryPrompt === "string" ? args.memorySummaryPrompt : base.memorySummaryPrompt,
            subtitle: typeof args.subtitle === "string" ? text(args.subtitle, 160) : base.subtitle,
            synopsis: typeof args.synopsis === "string" ? text(args.synopsis, 600) : base.synopsis,
            storyText: typeof args.storyText === "string" ? text(args.storyText, 2000) : base.storyText,
            tagsText: Array.isArray(args.tags) ? normalizeStringArray(args.tags, 8, 24).join(",") : base.tagsText,
        };
        const now = new Date().toISOString();
        const record: BmStudioDraftRecord = {
            id: existing?.id ?? `qa_draft_${stableSlug(title)}`,
            title,
            draft: next,
            sourceTemplateId: existing?.sourceTemplateId,
            sourceTemplateTitle: existing?.sourceTemplateTitle,
            // 关联已发布档案的草稿被改动：与 UI 存草稿一致，标记有未发布改动
            hasUnpublishedChanges: existing?.sourceTemplateId ? true : undefined,
            // 集市来源标记必须原样保留，否则让小坊改一次就把出处洗掉了
            importedFrom: existing?.importedFrom,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
        };
        saveBmDrafts([record, ...drafts.filter((item) => item.id !== record.id)]);
        const linked = existing?.sourceTemplateId
            ? "Draft ini terhubung ke arsip yang dipublikasikan, kartu akan menampilkan \"Ada perubahan belum dipublikasikan\", pengguna dapat mengklik \"Perbarui Publikasi\" di editor untuk menyinkronkannya ke pasar bersama."
            : "Pengguna dapat mengklik \"Uji Perangkat\" untuk mencoba atau \"Publikasikan Bersama\" untuk mencantumkannya di editor.";
        return `✓ Sudah ${existing ? "memperbarui" : "Baru"} Draf teater " ${title} " (Teater Pasar Gelap → Studio → Kotak Draft). ${linked}`;
    },
};

// ── 本机内容清单 ──

/** 关键词匹配：对一组字段做包含匹配，返回命中的字段标签；keyword 为空时返回 null（不过滤，列出全部）。 */
function keywordHits(fields: Array<[label: string, value: string]>, keyword: string): string[] | null {
    const lower = keyword.toLowerCase();
    if (!lower) return null;
    const hits: string[] = [];
    for (const [label, value] of fields) {
        if (value && value.toLowerCase().includes(lower)) hits.push(label);
    }
    return hits;
}

const listContentTool: QaContentTool = {
    name: "Daftar Konten Lokal",
    nativeName: "list_local_content",
    parameters: {
        type: "object",
        properties: {
            keyword: { type: "string", description: "Opsional: Filter berdasarkan kata kunci (cocokkan nama, sinopsis, tag, kode sumber, dll.), kosongkan untuk mencantumkan semua" },
            noop: { type: "string", description: "Tidak perlu parameter, abaikan" },
        },
    },
    description:
        "Mendaftarkan APP kustom lokal saat ini, kotak draft game/teater, game dan teater uji lokal, digunakan untuk mengonfirmasi hasil instalasi atau memutuskan mana yang akan dibaca/dimodifikasi. Teruskan keyword untuk mencari berdasarkan kata kunci: hanya cantumkan entri yang nama/sinopsis/tag/kode sumber dan bidang lainnya berisi kata tersebut, dan tandai bidang yang cocok.",
    schemaLines: [
        "  Parameter:",
        "    · keyword (opsional) — Filter berdasarkan kata kunci, hanya cantumkan entri yang cocok; kosongkan untuk menampilkan semua",
        '  Panggil: [Tindakan: Daftar Konten Lokal({})] atau [Tindakan: Daftar Konten Lokal({"keyword":"Gomoku"})]',
    ],
    async run(args) {
        const keyword = typeof args.keyword === "string" ? args.keyword.trim() : "";
        const draftMark = (linked: boolean, dirty?: boolean) =>
            linked ? `(Dipublikasikan ${dirty ? ", ada perubahan yang belum dipublikasikan" : ""}）` : "(Belum dipublikasikan)";
        const hitMark = (hits: string[] | null) => (hits ? ` ← Cocok: ${hits.join("、")}` : "");
        const lines: string[] = [];
        let total = 0;

        const apps = loadInstalledCustomApps();
        const appHits = apps
            .map((a) => ({
                item: `${a.name}${a.marketItemId ? draftMark(true, a.hasUnpublishedChanges) : ""}`,
                hits: keywordHits([["nama", a.name], ["Bio", a.description || ""], ["Kode sumber", a.entryHtml]], keyword),
            }))
            .filter((r) => !r.hits || r.hits.length > 0);
        total += appHits.length;
        lines.push(`APP Kustom ( ${keyword ? `Cocok ${appHits.length}/${apps.length} 个` : `${apps.length} 个`}）：${appHits.length ? appHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "Tidak ada"}`);

        const gameDrafts = loadGameDrafts();
        const gameDraftHits = gameDrafts
            .map((d) => ({
                item: `${d.title}${draftMark(Boolean(d.publishedTemplateId), d.hasUnpublishedChanges)}`,
                hits: keywordHits([["Judul", d.title], ["subtitle", d.draft.subtitle || ""], ["synopsis", d.draft.synopsis || ""], ["Label", d.draft.tagsText || ""], ["gameHtml", d.draft.gameHtml || ""], ["pickerHtml", d.draft.pickerHtml || ""]], keyword),
            }))
            .filter((r) => !r.hits || r.hits.length > 0);
        total += gameDraftHits.length;
        lines.push(`Kotak Draft Game ( ${keyword ? `Cocok ${gameDraftHits.length}/${gameDrafts.length} 个` : `${gameDrafts.length} 个`}）：${gameDraftHits.length ? gameDraftHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "Tidak ada"}`);

        const games = loadGameState().installedGames.filter((g) => isLocalTestGameId(g.localId));
        const gameHits = games
            .map((g) => {
                const t = g.templateSnapshot;
                return {
                    item: t.title,
                    hits: keywordHits([["Judul", t.title], ["subtitle", t.subtitle || ""], ["synopsis", t.synopsis || ""], ["Label", (t.tags || []).join("、")], ["gameHtml", t.gameHtml || ""], ["pickerHtml", t.pickerHtml || ""]], keyword),
                };
            })
            .filter((r) => !r.hits || r.hits.length > 0);
        total += gameHits.length;
        lines.push(`Game Uji Lokal ( ${keyword ? `Cocok ${gameHits.length}/${games.length} 个` : `${games.length} 个`}）：${gameHits.length ? gameHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "Tidak ada"}`);

        const bmDrafts = loadBmDrafts();
        const bmDraftHits = bmDrafts
            .map((d) => ({
                item: `${d.title}${draftMark(Boolean(d.sourceTemplateId), d.hasUnpublishedChanges)}`,
                hits: keywordHits([["Judul", d.title], ["subtitle", text(d.draft.subtitle, 300) || ""], ["synopsis", text(d.draft.synopsis, 1000) || ""], ["storyText", text(d.draft.storyText, 3000) || ""], ["Label", text(d.draft.tagsText, 200) || ""], ["aiInstruction", String(d.draft.aiInstruction ?? "")], ["openingHtml", String(d.draft.openingHtml ?? "")]], keyword),
            }))
            .filter((r) => !r.hits || r.hits.length > 0);
        total += bmDraftHits.length;
        lines.push(`Kotak Draft Teater ( ${keyword ? `Cocok ${bmDraftHits.length}/${bmDrafts.length} 个` : `${bmDrafts.length} 个`}）：${bmDraftHits.length ? bmDraftHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "Tidak ada"}`);

        const theaters = loadBlackMarketState().ownedTheaters.filter((t) => isLocalTestTheaterId(t.localId));
        const theaterHits = theaters
            .map((t) => {
                const tmpl = t.templateSnapshot;
                return {
                    item: tmpl.title,
                    hits: keywordHits([["Judul", tmpl.title], ["subtitle", tmpl.subtitle || ""], ["synopsis", tmpl.synopsis || ""], ["storyText", tmpl.storyText || ""], ["Label", (tmpl.tags || []).join("、")], ["aiInstruction", tmpl.aiInstruction || ""], ["openingHtml", tmpl.openingHtml || ""]], keyword),
                };
            })
            .filter((r) => !r.hits || r.hits.length > 0);
        total += theaterHits.length;
        lines.push(`Teater Uji Lokal ( ${keyword ? `Cocok ${theaterHits.length}/${theaters.length} 个` : `${theaters.length} 个`}）：${theaterHits.length ? theaterHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "Tidak ada"}`);

        if (keyword) {
            lines.unshift(`[Kata kunci " ${keyword} " cocok ${total} item]`);
        }
        lines.push("Gunakan \"Baca\" untuk melihat kode sumber lengkap dari suatu konten; gunakan \"Edit\" (cari/ganti) untuk perubahan kecil, \"Tulis\" untuk perubahan besar/baru, lalu \"Publikasikan\" setelah selesai.");
        return lines.join("\n");
    },
};

// ── 导出文件（分享给别人）──

const exportContentTool: QaContentTool = {
    name: "Ekspor file",
    nativeName: "export_local_content",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater"], description: "Jenis konten" },
            name: { type: "string", description: "Nama APP / Judul Draf Game / Judul Draf Teater" },
        },
        required: ["type", "name"],
    },
    description:
        "Ekspor konten lokal sebagai file untuk diunduh (unduhan blob, tanpa memuat ulang halaman), pengguna dapat mengirimkannya ke orang lain untuk diimpor: APP mengekspor file zip instalasi yang sama dengan pasar (pihak lain mengunggah dan mengimpor dari pasar aplikasi); game/teater mengekspor draf JSON (pihak lain mengimpor dari \"Impor dari file\" di kotak draf). Game/teater hanya mendukung draf—konten uji coba lokal harus dikonversi terlebih dahulu ke draf menggunakan alat simpan draf yang sesuai sebelum diekspor.",
    schemaLines: [
        "  Parameter:",
        "    · type (wajib) — app / game / theater",
        "    · name (Wajib) — Nama APP / Judul Draf Game / Judul Draf Teater",
        '  Panggil: [Tindakan Eksekusi:Ekspor File({"type":"app","name":"Pomodoro"})]',
    ],
    async run(args) {
        const type = text(args.type, 20);
        const name = text(args.name, 80);
        if (!name) return "Kurang name. Gunakan \"Daftar\" untuk melihat apa yang ada di perangkat.";
        try {
            if (type === "app") {
                const app = loadInstalledCustomApps().find((item) => norm(item.name) === norm(name));
                if (!app) return `Tidak ditemukan APP lokal bernama " ${name} ". Gunakan "Daftar" untuk memeriksa nama.`;
                const denial = await denyIfOthersMarketApp(app, "Ekspor Paket Instalasi");
                if (denial) return denial;
                const file = await createCustomAppPackageFile(app);
                await downloadFile(file, file.name);
                return `Diekspor " ${app.name} " paket instalasi ( ${file.name} ). Pihak lain dapat mengimpornya di Toko Aplikasi → Publikasikan → Unggah Paket Instalasi.`;
            }
            if (type === "game") {
                const draft = loadGameDrafts().find((item) => norm(item.title) === norm(name));
                if (!draft) return `Tidak ada " ${name} " di kotak draf game. Jika itu ada di pengujian lokal, gunakan "Edit" untuk mengubah satu bagian (akan otomatis dikonversi menjadi draf) lalu ekspor.`;
                const payload = { type: "ai-phone-game-draft", version: 1, title: draft.title, draft: draft.draft };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
                await downloadFile(blob, `${draft.title.trim() || "Draf game"}.json`);
                return `Draf game " ${draft.title} " berhasil diekspor. Pihak lain dapat mengimpornya di Lobi Game → Workshop Kreasi → Halaman Buat → "Unggah HTML / Draf" dan pilih file tersebut.`;
            }
            if (type === "theater") {
                const draft = loadBmDrafts().find((item) => norm(item.title) === norm(name));
                if (!draft) return `Tidak ada " ${name} " di kotak draf game. Jika itu ada di pengujian lokal, gunakan "Edit" untuk mengubah satu bagian (akan otomatis dikonversi menjadi draf) lalu ekspor.`;
                const payload = { type: "ai-phone-theater-draft", version: 1, title: draft.title, draft: draft.draft };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
                await downloadFile(blob, `${draft.title.trim() || "Draf drama"}.json`);
                return `Draf teater " ${draft.title} " berhasil diekspor. Pihak lain dapat mengimpornya di Pasar Gelap → Studio → Buat dan Publikasikan → "Impor File Draf" dan pilih file tersebut.`;
            }
            return "type harus berupa salah satu dari app / game / theater.";
        } catch (error) {
            return `Gagal mengekspor: ${error instanceof Error ? error.message : String(error)}`;
        }
    },
};

// ── 统一工作台（清单/读取/写入/编辑/发布 的本机半边）──────
// 供 qa-agent-tools 的统一 CRUD 工具路由调用：按 type+name+field 寻址草稿字段，
// 允许逐字段建草稿（发布时才校验必填），并支持对草稿/暂存/已装 APP 的 find/replace 编辑。

type WbContext = { signal?: AbortSignal; onContentCreated?: (item: QaCreatedContent) => void };

const WB_FIELD_CHAR_LIMIT = 2_000_000;

/** game 对外字段名 → 草稿内部字段 */
const GAME_FIELD_MAP: Record<string, keyof GameTemplateDraft> = {
    gameHtml: "gameHtml",
    pickerHtml: "pickerHtml",
    roleSlots: "roleSlotsText",
    subtitle: "subtitle",
    synopsis: "synopsis",
    playNote: "playNote",
    tags: "tagsText",
};

/** theater 对外字段名 → 草稿内部字段 */
const THEATER_FIELD_MAP: Record<string, string> = {
    openingHtml: "openingHtml",
    aiInstruction: "aiInstruction",
    outputContract: "outputContract",
    renderRules: "renderRulesText",
    renderCss: "renderCss",
    memorySummaryPrompt: "memorySummaryPrompt",
    subtitle: "subtitle",
    synopsis: "synopsis",
    storyText: "storyText",
    tags: "tagsText",
};

const EMPTY_GAME_DRAFT: Omit<GameTemplateDraft, "title"> = {
    codeName: "QA", subtitle: "", synopsis: "", playNote: "", coverImage: "",
    tagsText: "Interaksi", authorName: "Bengkel", roleSlotsText: "[]", pickerHtml: "", gameHtml: "",
    allowExternalControl: false,
};

const EMPTY_THEATER_DRAFT: Record<string, unknown> = {
    codeName: "QA", subtitle: "", synopsis: "", storyText: "", tagsText: "",
    price: "0", authorName: "Bengkel", openingHtml: "", allowExternalControl: false,
    aiInstruction: "", outputContract: "", renderRulesText: "[]", renderCss: "", memorySummaryPrompt: "",
};

function applyReplace(baseText: string, find: string, replace: string, all: boolean): { next: string; count: number } | { error: string } {
    const count = baseText.split(find).length - 1;
    if (count === 0) return { error: "Fragmen find tidak ditemukan. Gunakan \"Baca\" untuk memeriksa teks asli terlebih dahulu (spasi dan baris baru harus sama persis)." };
    if (count > 1 && !all) return { error: `Fragmen find cocok dengan ${count} tempat. Perpanjang fragmen agar unik, atau tambahkan all:true untuk mengganti semua.` };
    return { next: all ? baseText.split(find).join(replace) : baseText.replace(find, replace), count: all ? count : 1 };
}

/** 找游戏草稿；只有本机测试时自动物化成草稿（编辑已装内容的前置步骤） */
function findOrMaterializeGameDraft(name: string): { record: GameHallDraft; materialized: boolean } | { error: string } {
    const existing = loadGameDrafts().find((item) => norm(item.title) === norm(name));
    if (existing) return { record: existing, materialized: false };
    const installed = loadGameState().installedGames
        .find((g) => isLocalTestGameId(g.localId) && norm(g.templateSnapshot.title) === norm(name));
    if (!installed) return { error: `Tidak ditemukan "" di kotak draf maupun pengujian lokal. ${name} " di Kotak Draf maupun Pengujian Lokal. Gunakan "Daftar" untuk memastikan nama.` };
    const t = installed.templateSnapshot;
    const now = new Date().toISOString();
    return {
        materialized: true,
        record: {
            id: `qa_draft_${stableSlug(t.title)}`,
            title: t.title,
            draft: {
                title: t.title, codeName: t.codeName || "QA", subtitle: t.subtitle, synopsis: t.synopsis,
                playNote: t.playNote, coverImage: t.coverImage || "", tagsText: t.tags.join(" "),
                authorName: t.authorName || "Bengkel", roleSlotsText: JSON.stringify(t.roleSlots),
                pickerHtml: t.pickerHtml, gameHtml: t.gameHtml, allowExternalControl: t.allowExternalControl,
            },
            createdAt: now,
            updatedAt: now,
        },
    };
}

/** 找剧场草稿；只有本机测试时自动物化成草稿 */
function findOrMaterializeTheaterDraft(name: string): { record: BmStudioDraftRecord; materialized: boolean } | { error: string } {
    const existing = loadBmDrafts().find((item) => norm(item.title) === norm(name));
    if (existing) return { record: existing, materialized: false };
    const owned = loadBlackMarketState().ownedTheaters
        .find((t) => isLocalTestTheaterId(t.localId) && norm(t.templateSnapshot.title) === norm(name));
    if (!owned) return { error: `Tidak ditemukan "" di kotak draf maupun pengujian lokal. ${name} " di Kotak Draf maupun Pengujian Lokal. Gunakan "Daftar" untuk memastikan nama.` };
    const t = owned.templateSnapshot;
    const now = new Date().toISOString();
    return {
        materialized: true,
        record: {
            id: `qa_draft_${stableSlug(t.title)}`,
            title: t.title,
            draft: {
                title: t.title, codeName: t.codeName || "QA", subtitle: t.subtitle, synopsis: t.synopsis,
                storyText: t.storyText, tagsText: t.tags.join(","), price: "0", authorName: t.authorName || "Bengkel",
                openingHtml: t.openingHtml, allowExternalControl: t.allowExternalControl,
                aiInstruction: t.aiInstruction, outputContract: t.outputContract,
                renderRulesText: JSON.stringify(t.renderRules), renderCss: t.renderCss,
                memorySummaryPrompt: t.memorySummaryPrompt,
            },
            createdAt: now,
            updatedAt: now,
        },
    };
}

function saveGameDraftRecord(record: GameHallDraft, draft: GameTemplateDraft): void {
    const now = new Date().toISOString();
    const next: GameHallDraft = {
        ...record,
        draft,
        hasUnpublishedChanges: record.publishedTemplateId ? true : record.hasUnpublishedChanges,
        updatedAt: now,
    };
    saveGameDrafts([next, ...loadGameDrafts().filter((item) => item.id !== record.id)]);
}

function saveBmDraftRecord(record: BmStudioDraftRecord, draft: Record<string, unknown>): void {
    const now = new Date().toISOString();
    const next: BmStudioDraftRecord = {
        ...record,
        draft,
        hasUnpublishedChanges: record.sourceTemplateId ? true : record.hasUnpublishedChanges,
        updatedAt: now,
    };
    saveBmDrafts([next, ...loadBmDrafts().filter((item) => item.id !== record.id)]);
}

/** 统一「写入」的 game/theater 半边：按字段写草稿，允许逐字段建稿、append 分段追加 */
export async function workbenchWriteLocal(args: Record<string, unknown>): Promise<string> {
    const type = text(args.type, 20);
    const name = text(args.name, 80);
    const content = typeof args.content === "string" ? args.content : "";
    const append = args.append === true;
    if (!name) return "Menulis game/theater memerlukan name (judul draf).";
    if (!content) return "Kurang content.";

    if (type === "game") {
        const key = text(args.field, 40) || "gameHtml";
        const mapped = GAME_FIELD_MAP[key];
        if (!mapped) return `game tidak memiliki field " ${key} ". Tersedia: ${Object.keys(GAME_FIELD_MAP).join("、")}。`;
        if (key === "roleSlots") {
            try { if (!Array.isArray(JSON.parse(content))) throw new Error(); } catch { return "roleSlots harus berupa teks array JSON, mis. [{\"id\":\"hero\",\"label\":\"Pahlawan\"}]."; }
        }
        const drafts = loadGameDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(name));
        const base: GameTemplateDraft = existing?.draft ?? { title: name, ...EMPTY_GAME_DRAFT };
        const prev = String(base[mapped] ?? "");
        const next = append ? prev + content : content;
        if (next.length > WB_FIELD_CHAR_LIMIT) return `${key} Melebihi ${WB_FIELD_CHAR_LIMIT.toLocaleString()} batas karakter.`;
        const now = new Date().toISOString();
        const record: GameHallDraft = existing ?? { id: `qa_draft_${stableSlug(name)}`, title: name, draft: base, createdAt: now, updatedAt: now };
        saveGameDraftRecord(record, { ...base, title: name, [mapped]: next });
        return `✓ Berhasil menulis ke draf game " ${name} " di bagian ${key} (Saat ini ${next.length.toLocaleString()} karakter ${append ? ", kali ini penambahan" : ""} ). Lanjutkan menulis field lain atau tambahkan secara bertahap; setelah selesai, gunakan "Publikasikan" type=game untuk menguji di perangkat ini.`;
    }

    if (type === "theater") {
        const key = text(args.field, 40) || "openingHtml";
        const mapped = THEATER_FIELD_MAP[key];
        if (!mapped) return `theater tidak memiliki field " ${key} ". Tersedia: ${Object.keys(THEATER_FIELD_MAP).join("、")}。`;
        if (key === "renderRules") {
            try { if (!Array.isArray(JSON.parse(content))) throw new Error(); } catch { return "renderRules harus berupa teks array JSON."; }
        }
        const drafts = loadBmDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(name));
        const base: Record<string, unknown> = existing?.draft ?? { title: name, ...EMPTY_THEATER_DRAFT };
        const prev = String(base[mapped] ?? "");
        const next = append ? prev + content : content;
        if (next.length > WB_FIELD_CHAR_LIMIT) return `${key} Melebihi ${WB_FIELD_CHAR_LIMIT.toLocaleString()} batas karakter.`;
        const now = new Date().toISOString();
        const record: BmStudioDraftRecord = existing ?? { id: `qa_draft_${stableSlug(name)}`, title: name, draft: base, createdAt: now, updatedAt: now };
        saveBmDraftRecord(record, { ...base, title: name, [mapped]: next });
        return `✓ Berhasil menulis ke draf theater " ${name} " di bagian ${key} (Saat ini ${next.length.toLocaleString()} karakter ${append ? ", kali ini penambahan" : ""} ). Lanjutkan menulis field lain atau tambahkan secara bertahap; setelah selesai, gunakan "Publikasikan" type=theater untuk menguji di perangkat ini.`;
    }

    return "type harus berupa game / theater (app ditulis melalui path dalam paket, repo ditulis melalui path repositori).";
}

/** 统一「编辑」的本机半边：find/replace 改草稿字段 / 应用暂存文件 / 已装 APP */
export async function workbenchEditLocal(args: Record<string, unknown>, context?: WbContext): Promise<string> {
    const type = text(args.type, 20);
    const name = text(args.name, 80);
    const find = typeof args.find === "string" ? args.find : "";
    const replace = typeof args.replace === "string" ? args.replace : "";
    const all = args.all === true;
    if (!find) return "Kurang find (potongan teks asli yang akan diganti).";

    if (type === "app") {
        const path = stagePath(args.path);
        if (path && appStaging().has(path)) {
            const staged = appStaging().get(path)!;
            if (staged.text == null) return `${path} Adalah penyimpanan sementara biner, tidak mendukung pengeditan.`;
            const result = applyReplace(staged.text, find, replace, all);
            if ("error" in result) return `File tersimpan ${path}：${result.error}`;
            appStaging().set(path, { text: result.next });
            persistAppStaging();
            return `✓ Berhasil mengganti file sementara ${path} dari ${result.count} di (sekarang ${result.next.length.toLocaleString()} karakter). Setelah siap, "Publikasikan" type=app untuk merakit dan menginstal.`;
        }
        if (!name) return "Mengedit app memerlukan name (nama aplikasi terinstal) atau path (jalur file sementara).";
        const apps = loadInstalledCustomApps();
        const app = apps.find((item) => norm(item.name) === norm(name));
        if (!app) return `Aplikasi terinstal tidak ditemukan " ${name}」${path ? `, dan area penampungan juga kosong ${path}` : ""} . Gunakan "Daftar" untuk mengonfirmasi terlebih dahulu.`;
        const denial = await denyIfOthersMarketApp(app, "Ubah");
        if (denial) return denial;
        const result = applyReplace(app.entryHtml, find, replace, all);
        if ("error" in result) return `Aplikasi " ${app.name}」：${result.error}`;
        const updated: InstalledCustomApp = {
            ...app,
            entryHtml: result.next,
            hasUnpublishedChanges: app.marketItemId ? true : app.hasUnpublishedChanges,
            updatedAt: new Date().toISOString(),
        };
        await saveInstalledCustomAppsAsync([updated, ...apps.filter((item) => item.id !== app.id)]);
        context?.onContentCreated?.({ type: "app", refId: app.id, title: app.name });
        return `✓ Aplikasi " ${app.name} " telah dimodifikasi (mengganti ${result.count} tempat, segera berlaku). Beri tahu pengguna bahwa mereka dapat langsung membuka dan mengujinya.`;
    }

    if (type === "game") {
        if (!name) return "Kurang name (judul game).";
        const key = text(args.field, 40) || "gameHtml";
        const mapped = GAME_FIELD_MAP[key];
        if (!mapped) return `game tidak memiliki field " ${key} ". Tersedia: ${Object.keys(GAME_FIELD_MAP).join("、")}。`;
        const found = findOrMaterializeGameDraft(name);
        if ("error" in found) return found.error;
        const base = found.record.draft;
        const result = applyReplace(String(base[mapped] ?? ""), find, replace, all);
        if ("error" in result) return `Game ' ${name} " di bagian ${key}：${result.error}`;
        saveGameDraftRecord(found.record, { ...base, [mapped]: result.next });
        const note = found.materialized ? "(Game ini awalnya hanya diuji secara lokal, telah otomatis diubah menjadi draf)" : "";
        return `✓ Draf game " ${name}」${key} dari ${result.count} tempat ${note} . Setelah selesai, gunakan "Publikasikan" type=game untuk menginstal ulang agar berlaku.`;
    }

    if (type === "theater") {
        if (!name) return "Kurang name (nama arsip teater).";
        const key = text(args.field, 40) || "openingHtml";
        const mapped = THEATER_FIELD_MAP[key];
        if (!mapped) return `theater tidak memiliki field " ${key} ". Tersedia: ${Object.keys(THEATER_FIELD_MAP).join("、")}。`;
        const found = findOrMaterializeTheaterDraft(name);
        if ("error" in found) return found.error;
        const base = found.record.draft;
        const result = applyReplace(String(base[mapped] ?? ""), find, replace, all);
        if ("error" in result) return `Teater " ${name} " di bagian ${key}：${result.error}`;
        saveBmDraftRecord(found.record, { ...base, [mapped]: result.next });
        const note = found.materialized ? "(Teater ini awalnya hanya diuji secara lokal, telah otomatis diubah menjadi draf)" : "";
        return `✓ Draf teater " ${name}」${key} dari ${result.count} tempat ${note} . Setelah selesai, gunakan "Publikasikan" type=theater untuk mendaftarkan ulang agar berlaku.`;
    }

    return "type harus berupa app / game / theater (pengeditan repo ditangani oleh rute repositori).";
}

/** 统一「发布」的本机半边：暂存组包 / 单文件安装 / 草稿安装上架 */
export async function workbenchPublishLocal(args: Record<string, unknown>, context?: WbContext): Promise<string> {
    const type = text(args.type, 20);
    const name = text(args.name, 80);
    const findTool = (native: string) => QA_CONTENT_TOOLS.find((tool) => tool.nativeName === native)!;

    if (type === "app") {
        if (args.clear === true) return findTool("install_staged_app").run({ clear: true }, context);
        if (appStaging().has("manifest.json")) return findTool("install_staged_app").run({}, context);
        // 单文件应用：暂存里的 index.html（或唯一的 .html）+ name 走单文件安装
        const htmlEntries = [...appStaging().entries()].filter(([p, f]) => p.endsWith(".html") && f.text != null);
        const html = appStaging().get("index.html")?.text ?? (htmlEntries.length === 1 ? htmlEntries[0][1].text : undefined);
        if (html != null) {
            if (!name) return "Publikasi aplikasi file tunggal memerlukan name (nama aplikasi).";
            const result = await findTool("install_local_app").run(
                { name, html, description: args.description, permissions: args.permissions },
                context,
            );
            if (result.startsWith("✓")) {
                appStaging().clear();
                persistAppStaging();
            }
            return result;
        }
        return `Tidak ada konten yang dapat dipublikasikan di area penampungan aplikasi (saat ini: ${stagingSummary()} ). Gunakan "Tulis" type=app terlebih dahulu untuk menulis index.html (file tunggal) atau manifest.json + HTML entri (paket lengkap).`;
    }
    if (type === "game") {
        if (!name) return "Kurang name (judul draf).";
        return findTool("install_local_game").run({ title: name, fromDraft: true }, context);
    }
    if (type === "theater") {
        if (!name) return "Kurang name (judul draf).";
        return findTool("install_local_theater").run({ title: name, fromDraft: true }, context);
    }
    return "type harus berupa app / game / theater (repo ditangani oleh rute repositori).";
}

/** 应用暂存区状态（统一「清单」附加显示用） */
export function getAppStagingNote(): string {
    return `Area penampungan aplikasi: ${stagingSummary()}`;
}

/** 读取应用暂存区文件（分页）：分段写大文件时核实进度/续写衔接用 */
export function readStagedAppFile(pathArg: unknown, pageArg: unknown, startArg?: unknown, endArg?: unknown): string {
    const path = stagePath(pathArg);
    if (!path) return "Kurang path.";
    const staged = appStaging().get(path);
    if (!staged) return `Tidak ada di area penampungan aplikasi ${path} . Saat ini: ${stagingSummary()}`;
    if (staged.base64 != null) return `${path} adalah penampungan biner (karakter ${staged.base64.length.toLocaleString()} base64), pembacaan konten tidak didukung.`;
    const content = staged.text ?? "";
    const start = typeof startArg === "number" && Number.isFinite(startArg) ? Math.max(1, Math.floor(startArg)) : null;
    const end = typeof endArg === "number" && Number.isFinite(endArg) ? Math.floor(endArg) : null;
    if (start != null || end != null) {
        const lines = content.split("\n");
        const from = start ?? 1;
        const to = Math.min(lines.length, end ?? lines.length);
        const numbered = lines.slice(from - 1, to).map((line, i) => `${from + i}\t${line}`).join("\n");
        const body = `File tersimpan ${path} (Total ${lines.length} baris, menampilkan ${from}-${to}）：\n${numbered}`;
        const limit = getQaPageChars();
        return body.length > limit ? `${body.slice(0, limit)} \n… (dipotong, perkecil rentang baris untuk melanjutkan membaca)` : body;
    }
    return paginate(content, pageArg, `File tersimpan ${path}`);
}

// ── 共同建设：把用户 fork 里的改动贡献回官方仓库 ──
// 读侧走 GitHub 公共接口（无密钥），写侧走集市中转函数（机器人开 community PR）。
// 对比结果缓存在内存里，供读差异/提交复用，避免重复打接口。

let _contribCompareCache: ContribCompareResult | null = null;

/** 私有 fork 支持：工坊「连接仓库」连的恰好是这个 fork 时，读取带上她的 token。
 *  公开 fork 依旧全程匿名（零密钥开箱即用）。 */
function contribForkToken(forkRepo: string): string | undefined {
    try {
        const config = loadQaGithubConfig();
        if (config?.token && `${config.owner}/${config.repo}`.toLowerCase() === forkRepo.toLowerCase()) {
            return config.token;
        }
    } catch { /* 读不到配置就按匿名走 */ }
    return undefined;
}

const contribCompareTool: QaContentTool = {
    name: "Bandingkan dengan versi resmi",
    nativeName: "compare_with_official",
    parameters: {
        type: "object",
        properties: {
            fork: { type: "string", description: "Opsional: Repositori fork pengguna (owner/repo atau alamat GitHub lengkap). Akan diingat setelah pemberitahuan pertama, dapat dikosongkan setelahnya" },
            branch: { type: "string", description: "Opsional: Cabang tempat perubahan berada di fork, secara default menggunakan cabang utama fork" },
        },
    },
    description:
        "Membandingkan perbedaan antara fork yang di-deploy sendiri oleh pengguna dan repositori resmi, mencantumkan file yang telah diubah (menandai mana yang termasuk dalam whitelist kontribusi)."
        + "Pengguna perlu memberikan alamat GitHub fork mereka sendiri untuk penggunaan pertama. Ini adalah langkah pertama dari proses \"berkontribusi pada versi resmi\".",
    schemaLines: [
        "  Parameter:",
        "    · fork (opsional) — Alamat repositori fork pengguna (diingat setelah diberikan untuk pertama kalinya)",
        "    · branch (opsional) — Cabang tempat perubahan berada, secara default menggunakan cabang utama fork",
        '  Panggil: [Jalankan tindakan: Bandingkan dengan versi resmi({"fork":"seseorang/ai-virtual-phone"})] atau [Jalankan tindakan: Bandingkan dengan versi resmi({})]',
    ],
    async run(args) {
        const provided = typeof args.fork === "string" ? normalizeForkRepo(args.fork) : null;
        if (typeof args.fork === "string" && String(args.fork).trim() && !provided) {
            return "Format alamat fork salah, seharusnya owner/repo atau tautan GitHub lengkap.";
        }
        const forkRepo = provided || loadContribFork();
        if (!forkRepo) {
            return "Alamat fork pengguna belum diketahui. Tanyakan kepada pengguna alamat repositori fork GitHub mereka (seperti owner/ai-virtual-phone), setelah mendapatkannya, panggil tindakan ini lagi dengan parameter fork. Jika pengguna menggunakan situs resmi (tidak di-deploy sendiri), jelaskan bahwa kontribusi kode memerlukan versi yang di-deploy sendiri. Jika fork adalah repositori privat, Anda harus menghubungkannya terlebih dahulu di \"Hubungkan Repositori\" di workshop (token harus dapat membaca repositori tersebut).";
        }
        if (provided) saveContribFork(provided);
        const branch = typeof args.branch === "string" ? args.branch.trim() : "";
        const result = await compareForkWithUpstream(forkRepo, branch || undefined, contribForkToken(forkRepo));
        _contribCompareCache = result;
        const allowed = result.files.filter(file => file.inAllowlist && file.status !== "removed");
        const skipped = result.files.filter(file => !file.inAllowlist || file.status === "removed");
        const lines: string[] = [];
        lines.push(`fork：${forkRepo} (Cabang ${result.forkBranch} ) mendahului versi resmi ${result.aheadBy} commit, tertinggal ${result.behindBy} commit.`);
        if (result.behindBy > 50) lines.push("⚠️ fork jauh tertinggal dari resmi: commit seluruh file dapat membatalkan perubahan baru resmi. Sebelum commit, pilih hanya perubahan yang relevan dengan tujuan pengguna, dan gabungkan ulang berdasarkan versi resmi saat ini jika perlu.");
        if (result.behindBy > 0) lines.push("Tip: Antarmuka perbandingan GitHub memiliki cache beberapa menit — jika Anda baru saja menjalankan \"Sinkronkan Pembaruan Resmi\" dan berhasil, jumlah keterbelakangan di sini mungkin merupakan nilai lama. Tunggu beberapa menit dan bandingkan lagi, ini tidak memengaruhi proses kontribusi normal.");
        lines.push(`File perubahan yang dapat dikontribusikan ( ${allowed.length} item):`);
        for (const file of allowed) lines.push(`  · ${file.path}（${file.status}，+${file.additions}/-${file.deletions}）`);
        if (allowed.length === 0) lines.push("  (Perubahan yang tidak termasuk dalam whitelist kontribusi)");
        if (skipped.length > 0) lines.push(`Di luar whitelist / Perubahan yang dihapus ${skipped.length} (tidak dapat dikontribusikan melalui saluran ini): ${skipped.slice(0, 8).map(file => file.path).join("、")}${skipped.length > 8 ? " dll." : ""}`);
        lines.push("Langkah selanjutnya: Konfirmasikan dengan pengguna perubahan mana yang akan dikontribusikan, gunakan \"Baca Perbedaan Kontribusi\" untuk melihat konten spesifik.");
        return lines.join("\n");
    },
};

const contribDiffTool: QaContentTool = {
    name: "Baca Perbedaan Kontribusi",
    nativeName: "read_contrib_diff",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "Jalur file untuk melihat perbedaan (hasil dari \"Bandingkan Versi Resmi\")" },
        },
        required: ["path"],
    },
    description: "Lihat perbedaan baris demi baris dari file perubahan (relatif terhadap dasar umum resmi dan fork), digunakan untuk mengonfirmasi bagian mana dari perubahan yang ingin dikontribusikan pengguna.",
    schemaLines: [
        "  Parameter:",
        "    · path — Jalur file",
        '  Panggil: [Jalankan Aksi:Baca Perbedaan Kontribusi({"path":"lib/xxx.ts"})]',
    ],
    async run(args) {
        const path = String(args.path ?? "").trim();
        if (!path) return "Kurang path.";
        if (!_contribCompareCache) return "Harap jalankan \"Bandingkan Versi Resmi\" terlebih dahulu.";
        const file = _contribCompareCache.files.find(item => item.path === path);
        if (!file) return `Tidak ada dalam hasil perbandingan ${path} , silakan "Bandingkan Versi Resmi" lagi untuk mengonfirmasi daftar file.`;
        if (!file.patch) {
            return `${path} perbedaannya terlalu besar, GitHub tidak mengembalikan perbandingan baris demi baris (+ ${file.additions}/-${file.deletions} ). Anda dapat mengatasinya dengan ide "Baca Konten Lokal": kontribusikan versi fork sebagai seluruh file, tetapi pastikan untuk mengonfirmasi dengan pengguna bahwa file tersebut tidak berisi modifikasi pribadi yang tidak relevan.`;
        }
        const MAX = 6000;
        const patch = file.patch.length > MAX ? `${file.patch.slice(0, MAX)} \n... (perbedaan terlalu panjang dan dipotong, total ${file.patch.length} karakter)` : file.patch;
        return `${path}（${file.status}，+${file.additions}/-${file.deletions}）：\n${patch}`;
    },
};

const contribSubmitTool: QaContentTool = {
    name: "Kirimkan Kontribusi Pembangunan Bersama",
    nativeName: "submit_contribution",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Judul perubahan (jelaskan apa yang diubah, 4~80 karakter)" },
            summary: { type: "string", description: "Deskripsi perubahan: apa yang dilakukan, mengapa, bagaimana cara memverifikasinya" },
            paths: { type: "array", items: { type: "string" }, description: "Kontribusi seluruh file: ambil langsung konten saat ini dari file-file ini di fork untuk dikirimkan (konten file harus sepenuhnya relevan dengan kontribusi ini)" },
            files: {
                type: "array",
                items: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } } },
                description: "Gabungkan kontribusi: ketika file fork bercampur dengan modifikasi pribadi yang tidak relevan, gunakan versi resmi saat ini sebagai dasar dan gabungkan hanya konten file lengkap setelah perubahan yang relevan",
            },
            contributor: { type: "string", description: "Nama kontributor (tanyakan nama yang ingin digunakan pengguna)" },
            githubUser: { type: "string", description: "Opsional: Nama pengguna GitHub pengguna (digunakan untuk penandatanganan resmi Co-authored-by)" },
            confirm: { type: "boolean", description: "Anda harus menampilkan pratinjau pengiriman kepada pengguna dan mendapatkan persetujuan yang jelas sebelum diizinkan untuk mengirimkan dengan confirm:true" },
        },
        required: ["title", "summary"],
    },
    description:
        "Kirimkan perubahan yang dipilih sebagai PR ke repositori resmi (label community, digabungkan setelah ditinjau oleh administrator)."
        + "Proses wajib: Panggilan pertama tanpa confirm (mengembalikan pratinjau), tunjukkan pratinjau kepada pengguna dan dapatkan persetujuan yang jelas dari pengguna, lalu kirimkan dengan confirm:true."
        + "paths dan files pilih salah satu: gunakan paths jika file bersih; ketika file bercampur dengan modifikasi pribadi pengguna, baca versi dan perbedaan resmi terlebih dahulu, lalu susun konten file lengkap yang hanya berisi perubahan yang relevan melalui files.",
    schemaLines: [
        "  Parameter:",
        "    · title / summary — Judul dan deskripsi (wajib diisi)",
        "    · paths atau files — Seluruh file atau konten file yang digabungkan",
        "    · contributor / githubUser — Tanda tangan",
        "    · confirm — Hanya boleh bernilai true setelah pengguna memberikan persetujuan yang jelas",
        '  Panggil: [Jalankan Aksi:Kirimkan Kontribusi Pembangunan Bersama({"title":"…","summary":"…","paths":["lib/x.ts"],"confirm":true})]',
    ],
    async run(args) {
        if (!_contribCompareCache) return "Harap jalankan \"Bandingkan Versi Resmi\" terlebih dahulu.";
        const title = String(args.title ?? "").trim();
        const summary = String(args.summary ?? "").trim();
        if (title.length < 4 || !summary) return "title (≥4 karakter) dan summary keduanya wajib diisi.";
        const paths = Array.isArray(args.paths) ? args.paths.map(String).filter(Boolean) : [];
        const provided = Array.isArray(args.files)
            ? (args.files as Array<{ path?: unknown; content?: unknown }>)
                .map(file => ({ path: String(file?.path ?? "").trim(), content: String(file?.content ?? "") }))
                .filter(file => file.path && file.content)
            : [];
        if (paths.length === 0 && provided.length === 0) return "Harap sediakan setidaknya satu antara paths dan files.";

        const files: Array<{ path: string; content: string }> = [...provided];
        for (const path of paths) {
            const known = _contribCompareCache.files.find(item => item.path === path && item.inAllowlist && item.status !== "removed");
            if (!known) return `「${path} " tidak ada dalam daftar yang dapat dikontribusikan (konfirmasikan terlebih dahulu dengan "Bandingkan Versi Resmi").`;
            files.push({ path, content: await fetchForkFileText(_contribCompareCache.forkRepo, _contribCompareCache.forkBranch, path, contribForkToken(_contribCompareCache.forkRepo)) });
        }

        if (args.confirm !== true) {
            const lines = [
                "[Pratinjau Pengiriman —— Belum dikirim, perlu konfirmasi pengguna]",
                `Judul: ${title}`,
                `Keterangan: ${summary}`,
                `Ditandatangani: dakwaan ${String(args.contributor ?? "").trim() || "Anonim"}${args.githubUser ? `（GitHub: ${args.githubUser}）` : ""}`,
                `Akan mengirimkan ${files.length} file ke repositori resmi ( ${UPSTREAM_REPO}）：`,
                ...files.map(file => `  · ${file.path}（${file.content.split("\n").length} baris)`),
                "Harap tampilkan konten di atas kepada pengguna; setelah pengguna menyetujui secara eksplisit, panggil tindakan ini lagi dengan confirm:true.",
            ];
            return lines.join("\n");
        }

        const endpoint = loadUploadConfig().endpoint;
        const result = await submitContribution({
            endpoint,
            title,
            summary,
            contributor: String(args.contributor ?? "").trim(),
            githubUser: String(args.githubUser ?? "").trim(),
            files,
        });
        return `Berhasil dikirim! PR # ${result.prNumber}：${result.prUrl} \nSetelah disetujui secara resmi, kontribusi ini akan muncul di dinding kontribusi "Pembangunan Bersama" di pasar sumber daya.`;
    },
};

export const QA_CONTENT_TOOLS = [
    contentGuideTool,
    listContentTool,
    readContentTool,
    installAppTool,
    stageAppFileTool,
    installStagedAppTool,
    installGameTool,
    installTheaterTool,
    saveGameDraftTool,
    saveTheaterDraftTool,
    exportContentTool,
    contribCompareTool,
    contribDiffTool,
    contribSubmitTool,
];
