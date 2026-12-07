import { buildProviderRequest, parseProviderResponse } from "./llm-provider-adapter";
import { loadApiConfigs } from "./settings-storage";
import type { ApiConfig } from "./settings-types";
import type { ToolCall } from "./tool-executor";
import { getQaErrorEntries } from "./qa-error-log";
import { getDebugPromptSnapshot } from "./debug-store";
import {
    loadQaGithubConfig,
    getQaGithubTree,
    readQaGithubFile,
    searchQaGithubCode,
    listQaGithubCommits,
    getQaGithubCommit,
    listQaGithubBranches,
    listQaGithubPulls,
    getQaGithubPull,
    listQaGithubIssues,
    getQaGithubIssue,
} from "./qa-github";
import {
    createQaBranch,
    createQaIssue,
    createQaPullRequest,
    deleteQaBranch,
    mergeQaPullRequest,
    syncQaForkWithUpstream,
    updateQaIssue,
    type QaCommitFile,
} from "./qa-github-write";
import {
    saveQaFeedbackTicket,
    updateQaFeedbackTicket,
    captureQaEnvironment,
    formatQaFeedbackMarkdown,
    type QaFeedbackTicket,
} from "./qa-feedback";
import { QA_COMPUTER_TOOLS, QA_COMPUTER_ALIAS_TOOLS } from "./qa-computer-tools";
import { isWorkshopComputerEnabled } from "./agent-computer";
import {
    QA_CONTENT_TOOLS,
    workbenchWriteLocal,
    workbenchEditLocal,
    workbenchPublishLocal,
    getAppStagingNote,
    readStagedAppFile,
    type QaCreatedContent,
} from "./qa-content-tools";
import { searchQaFaq, readQaFaqPage } from "./qa-faq";
import { kvGet, kvSet } from "./kv-db";
import { getQaPageChars } from "./qa-prefs";

export type { QaCreatedContent } from "./qa-content-tools";

// ── 工坊诊断工具集（P1）──────────────────────────────
// 文本协议与全项目一致：[执行动作:工具名({"参数":"值"})]，解析复用 tool-executor.parseToolCalls。

export type QaProposedCommit = {
    message: string;
    branch?: string;
    files: QaCommitFile[];
    /** 本次提交要删除的文件路径 */
    deletes?: string[];
};

export type QaToolContext = {
    signal?: AbortSignal;
    /** 确认模式下，写工具通过它把提案交给 UI，返回 true 表示已暂存等待确认。 */
    onStageCommit?: (proposal: QaProposedCommit) => void;
    /** true=全自动模式，写工具直接提交。 */
    autoCommit?: boolean;
    /**
     * 全自动模式下立即提交并返回结果。必须在工具内同步完成，
     * 否则同一轮里后续工具（如「创建PR」）会跑在提交之前。
     */
    commitNow?: (proposal: QaProposedCommit) => Promise<{ ok: boolean; htmlUrl?: string; error?: string }>;
    /** 内容工具安装/更新本机内容后回调（store 记到会话上，供工坊内预览）。 */
    onContentCreated?: (item: QaCreatedContent) => void;
};

export type QaToolRunResult = {
    name: string;
    success: boolean;
    resultForModel: string;
};

type QaTool = {
    name: string;
    /** 原生工具协议的稳定英文名（function 名仅允许 ASCII） */
    nativeName: string;
    description: string;
    schemaLines: string[];
    /** 原生工具协议的 JSON Schema 参数定义 */
    parameters: Record<string, unknown>;
    run: (args: Record<string, unknown>, context?: QaToolContext) => Promise<string>;
};

/** 空参数工具的兜底 schema：带一个无意义可选字段，避免部分 provider（如 Gemini）拒绝空 properties */
const NOOP_PARAMS: Record<string, unknown> = {
    type: "object",
    properties: { noop: { type: "string", description: "Tidak perlu parameter, abaikan" } },
};

const RESULT_CHAR_LIMIT = 2000;

function clip(text: string): string {
    return text.length > RESULT_CHAR_LIMIT ? `${text.slice(0, RESULT_CHAR_LIMIT)} \n…(Dipotong)` : text;
}

function formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.round(bytes / 1024)} KB`;
}

// ── 工具 1：检测 API 连通性 ──

async function pingApiConfig(config: ApiConfig, signal?: AbortSignal): Promise<string> {
    const started = Date.now();
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 20_000);
    const onOuterAbort = () => abort.abort();
    signal?.addEventListener("abort", onOuterAbort);
    try {
        const request = buildProviderRequest(config, null, [{ role: "user", content: "Uji konektivitas, cukup balas: ok" }]);
        const response = await fetch(request.url, {
            method: "POST",
            headers: request.headers,
            body: JSON.stringify(request.body),
            signal: abort.signal,
        });
        const ms = Date.now() - started;
        if (!response.ok) {
            const bodyText = (await response.text()).slice(0, 300);
            return `✗ 「${config.name || config.provider}」HTTP ${response.status}（${ms}ms）：${bodyText}`;
        }
        const parsed = parseProviderResponse(request.providerKind, await response.json());
        if (!parsed.content) return `⚠ 「${config.name || config.provider} " Permintaan berhasil tetapi mengembalikan konten kosong ( ${ms} ms), periksa nama model ${config.defaultModel} apakah benar`;
        return `✓ 「${config.name || config.provider} " Normal, model ${config.defaultModel} , waktu ${ms}ms`;
    } catch (error) {
        const ms = Date.now() - started;
        const message = error instanceof Error ? error.message : String(error);
        if (abort.signal.aborted && !signal?.aborted) return `✗ 「${config.name || config.provider} " Waktu habis (> ${ms}ms）`;
        return `✗ 「${config.name || config.provider} " Koneksi gagal ( ${ms}ms）：${message.slice(0, 200)} (Penyebab umum: Base URL salah, jaringan tidak terhubung, CORS diblokir oleh penyedia layanan)`;
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", onOuterAbort);
    }
}

const apiCheckTool: QaTool = {
    name: "Deteksi API",
    nativeName: "check_api",
    parameters: {
        type: "object",
        properties: { name: { type: "string", description: "Hanya uji konfigurasi API dengan nama tertentu; jika kosong, uji semua" } },
    },
    description: "Uji konfigurasi LLM API yang telah dikonfigurasi pengguna satu per satu apakah tersedia (benar-benar mengirim permintaan yang sangat singkat), kembalikan status koneksi, waktu, dan detail kesalahan.",
    schemaLines: [
        "  Parameter:",
        "    · name (opsional) — Hanya uji konfigurasi API dengan nama tertentu; jika kosong, uji semua",
        '  Panggilan: [Menjalankan aksi:检测API({})] atau [Menjalankan aksi:检测API({"name":"DeepSeek"})]',
    ],
    async run(args, options) {
        const all = loadApiConfigs();
        if (all.length === 0) return "Pengguna belum mengonfigurasi API apa pun. Harap pandu pengguna ke \"Pengaturan → Pengaturan API\" untuk menambahkannya.";
        const filter = typeof args.name === "string" ? args.name.trim() : "";
        const targets = filter ? all.filter((c) => (c.name || "").includes(filter)) : all;
        if (targets.length === 0) return `Tidak dapat menemukan konfigurasi API yang berisi nama " ${filter} ". Konfigurasi yang ada: ${all.map((c) => c.name || c.provider).join("、")}`;
        const results: string[] = [];
        for (const config of targets) {
            results.push(await pingApiConfig(config, options?.signal));
        }
        return clip(results.join("\n"));
    },
};

// ── 工具 2：存储体检 ──

const storageReportTool: QaTool = {
    name: "Pemeriksaan Penyimpanan",
    nativeName: "storage_report",
    parameters: NOOP_PARAMS,
    description: "Lihat penggunaan penyimpanan browser (kuota, ruang terpakai, daftar setiap database), yang digunakan untuk mengatasi masalah kekurangan penyimpanan atau kelainan data.",
    schemaLines: ["  Parameter: Tidak ada", "  Panggilan: [Menjalankan aksi:存储体检({})]"],
    async run() {
        const lines: string[] = [];
        try {
            const estimate = await navigator.storage?.estimate?.();
            if (estimate) {
                const usage = estimate.usage ?? 0;
                const quota = estimate.quota ?? 0;
                lines.push(`Penggunaan penyimpanan: ${formatBytes(usage)} / Kuota ${formatBytes(quota)}（${quota ? ((usage / quota) * 100).toFixed(1) : "?"}%）`);
            }
            const persisted = await navigator.storage?.persisted?.();
            lines.push(`Penyimpanan persisten: ${persisted ? "Diaktifkan (browser tidak akan membersihkan secara otomatis)" : "Tidak diaktifkan (browser dapat menghapus data saat penyimpanan ketat, disarankan mengingatkan pengguna untuk mencadangkan secara berkala)"}`);
        } catch {
            lines.push("Tidak dapat membaca estimasi penyimpanan (browser tidak didukung).");
        }
        try {
            const dbs = await indexedDB.databases?.();
            if (dbs?.length) lines.push(`Database IndexedDB ( ${dbs.length} item): ${dbs.map((d) => d.name).filter(Boolean).join("、")}`);
        } catch {
            // Safari 不支持 databases()
        }
        try {
            lines.push(`Jumlah kunci localStorage: ${localStorage.length}`);
        } catch {
            // ignore
        }
        return clip(lines.join("\n"));
    },
};

// ── 工具 3：最近报错 ──

const errorLogTool: QaTool = {
    name: "Error Terbaru",
    nativeName: "recent_errors",
    parameters: NOOP_PARAMS,
    description: "Membaca error JS dan unhandled exception yang ditangkap halaman dalam sesi ini (maksimal 50), serta informasi snapshot debug dari permintaan LLM terakhir.",
    schemaLines: ["  Parameter: Tidak ada", "  Panggil: [Jalankan Aksi: Error Terbaru({})]"],
    async run() {
        const lines: string[] = [];
        const errors = getQaErrorEntries();
        if (errors.length === 0) {
            lines.push("Tidak ada error runtime yang ditangkap dalam sesi ini. (Cakupan pengumpulan: halaman host & game/theater iframe pengujian lokal; error internal APP kustom tidak termasuk. \"Tidak ada error\" tidak berarti kode yang Anda tulis bebas masalah—untuk investigasi masalah kode, gunakan \"Baca\" untuk melihat kode sumber.)");
        } else {
            lines.push(`Menangkap ${errors.length} error (10 terbaru):`);
            for (const entry of errors.slice(-10)) {
                const time = new Date(entry.ts).toLocaleTimeString("zh-CN", { hour12: false });
                lines.push(`[${time}] ${entry.kind === "error" ? "Error JS" : "Unhandled Exception"} ${entry.source ? `(${entry.source}) ` : ""}${entry.message}`);
            }
        }
        const snapshot = getDebugPromptSnapshot();
        if (snapshot) {
            lines.push("", "Snapshot permintaan LLM terakhir tersedia (pengguna dapat melihat prompt lengkap di panel debug).");
        }
        return clip(lines.join("\n"));
    },
};

// ── 工具 4：设备环境 ──

const deviceInfoTool: QaTool = {
    name: "Lingkungan Perangkat",
    nativeName: "device_info",
    parameters: NOOP_PARAMS,
    description: "Membaca informasi perangkat dan lingkungan eksekusi (browser, viewport, status PWA, status jaringan, izin notifikasi) untuk menyelidiki masalah tampilan dan kompatibilitas.",
    schemaLines: ["  Parameter: Tidak ada", "  Panggil: [Jalankan Aksi: Lingkungan Perangkat({})]"],
    async run() {
        const lines: string[] = [];
        lines.push(`UA：${navigator.userAgent.slice(0, 160)}`);
        lines.push(`Viewport: ${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`);
        lines.push(`Bahasa: ${navigator.language} ；Online: ${navigator.onLine ? "Ya" : "Tidak"}`);
        try {
            const standalone = window.matchMedia("(display-mode: standalone)").matches;
            lines.push(`Jendela Independen PWA: ${standalone ? "Ya (terinstal di desktop)" : "Tidak (dibuka di browser)"}`);
        } catch {
            // ignore
        }
        try {
            lines.push(`Service Worker：${navigator.serviceWorker?.controller ? "Diaktifkan" : "Tidak diaktifkan"}`);
        } catch {
            // ignore
        }
        try {
            lines.push(`Izin Notifikasi: ${typeof Notification !== "undefined" ? Notification.permission : "Tidak didukung"}`);
        } catch {
            // ignore
        }
        return clip(lines.join("\n"));
    },
};

// ── 答疑文档（可检索、可翻页的持续补充 FAQ）──────────

const faqTool: QaTool = {
    name: "Dokumen FAQ",
    nativeName: "read_faq_doc",
    parameters: {
        type: "object",
        properties: {
            find: { type: "string", description: "Kata kunci (dapat dipisahkan spasi, cocok dengan salah satu akan mengembalikan entri tanya jawab tersebut)" },
            page: { type: "number", description: "Baca teks lengkap berdasarkan urutan halaman saat tanpa find, default halaman 1" },
        },
    },
    description:
        "Mencari dokumen Tanya Jawab (FAQ) produk—hanya digunakan untuk menjawab pertanyaan penggunaan produk pengguna: cara menggunakan fitur, letak pengaturan, cara pemecahan masalah. Periksa di sini sebelum menjawab pertanyaan produk yang tidak pasti; jika tidak ditemukan, baca kode sumber untuk verifikasi. Catatan: Protokol runtime, API host, manifest/izin/deklarasi alat, dll. yang diperlukan untuk mengembangkan APP/game mini/theater semuanya ada di \"Panduan Pembuatan\", jangan cari materi di sini untuk tugas pembuatan.",
    schemaLines: [
        "  Parameter:",
        "    · find (opsional) — kata kunci, cocok dengan salah satu akan mengembalikan entri Tanya Jawab yang sesuai",
        "    · page (opsional) — membaca halaman saat tidak ada find, default halaman 1",
        '  Panggil: [Jalankan Aksi: Dokumen FAQ({"find":"backup migrasi"})]',
    ],
    async run(args) {
        const find = typeof args.find === "string" ? args.find.trim() : "";
        if (find) {
            const hits = searchQaFaq(find);
            if (hits.length === 0) {
                return `Tidak ditemukan entri yang terkait dengan " ${find} " di dokumen FAQ. Anda dapat mengubah kata kunci dan mencari lagi, atau (jika repositori terhubung) gunakan "Cari Kode Repositori" atau "Baca File Repositori" untuk memverifikasi dari kode sumber; jika tetap tidak ada kesimpulan, beri tahu pengguna secara jujur dan catat dengan "Catat Umpan Balik".`;
            }
            return `[FAQ Cocok ${hits.length} Item]\n\n ${hits.join("\n\n")}`;
        }
        return readQaFaqPage(args.page);
    },
};

// ── GitHub 只读工具（仅在配置了仓库时启用）──────────

const githubTreeTool: QaTool = {
    name: "Pohon File Repositori",
    nativeName: "repo_file_tree",
    parameters: {
        type: "object",
        properties: { filter: { type: "string", description: "Hanya mengembalikan file yang jalurnya berisi kata kunci tersebut" } },
    },
    description: "Daftar jalur file dari repositori GitHub yang terhubung (dapat difilter dengan kata kunci), digunakan untuk memahami struktur kode dan menemukan file.",
    schemaLines: [
        "  Parameter:",
        "    · filter (opsional) — Hanya kembalikan file/direktori yang jalur lokasinya mengandung kata kunci tersebut",
        '  Panggil: [Aksi: Pohon File Repo ({})] atau [Aksi: Pohon File Repo ({"filter":"chat"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub. Harap pandu pengguna untuk mengonfigurasi di \"Repositori\" di pojok kanan atas workshop.";
        const { entries, truncated } = await getQaGithubTree(config, options?.signal);
        const filter = typeof args.filter === "string" ? args.filter.trim().toLowerCase() : "";
        let files = entries.filter((e) => e.type === "blob");
        if (filter) files = files.filter((e) => e.path.toLowerCase().includes(filter));
        const shown = files.slice(0, 200);
        const head = `Repositori ${config.owner}/${config.repo}${config.branch ? `@${config.branch}` : ""} Total ${entries.filter((e) => e.type === "blob").length} file ${filter ? `, cocok dengan " ${filter}」${files.length} 个` : ""}${truncated ? "(Pohon file dipotong oleh GitHub, hanya sebagian)" : ""}：`;
        return clip(`${head}\n${shown.map((e) => e.path).join("\n")}${files.length > shown.length ? `\n…dan lainnya ${files.length - shown.length} 个` : ""}`);
    },
};

const githubReadTool: QaTool = {
    name: "Baca file repo",
    nativeName: "read_repo_file",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "Jalur file, misalnya lib/chat-engine.ts" },
            start: { type: "number", description: "Baris awal" },
            end: { type: "number", description: "Baris akhir" },
        },
        required: ["path"],
    },
    description: "Membaca isi file tertentu di repositori GitHub yang terhubung, dapat menentukan rentang baris. Digunakan untuk melihat implementasi spesifik guna menjawab pertanyaan kode.",
    schemaLines: [
        "  Parameter:",
        "    · path (wajib) — Jalur file, misalnya lib/chat-engine.ts",
        "    · start (opsional) / end (opsional) — Hanya lihat baris ke-start sampai ke-end",
        '  Panggil: [Aksi: Baca File Repo ({"path":"package.json"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        const path = typeof args.path === "string" ? args.path.trim() : "";
        if (!path) return "Parameter path hilang.";
        const file = await readQaGithubFile(config, path, options?.signal);
        const lines = file.text.split("\n");
        const start = typeof args.start === "number" ? Math.max(1, args.start) : 1;
        const end = typeof args.end === "number" ? Math.min(lines.length, args.end) : lines.length;
        const slice = lines.slice(start - 1, end);
        const numbered = slice.map((line, i) => `${start + i}\t${line}`).join("\n");
        const body = `${file.path}（${lines.length} baris, menampilkan ${start}-${Math.min(end, lines.length)}）：\n${numbered}`;
        // 读源码按「单页读取字符数」截断（工坊配置可调），截断时提示用行号范围续读
        const limit = getQaPageChars();
        return body.length > limit
            ? `${body.slice(0, limit)} \n…(dipotong, lanjutkan membaca menggunakan rentang nomor baris start/end)`
            : body;
    },
};

const githubSearchTool: QaTool = {
    name: "Cari kode repo",
    nativeName: "search_repo_code",
    parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Kata kunci pencarian" } },
        required: ["query"],
    },
    description: "Mencari kode atau file di repositori GitHub yang terhubung. Menggunakan Pencarian Kode GitHub jika ada PAT (untuk mencari isi), jika tidak, mencocokkan berdasarkan jalur file.",
    schemaLines: [
        "  Parameter:",
        "    · query (wajib) — Kata kunci pencarian",
        '  Panggil: [Aksi: Cari Kode Repo ({"query":"sendLLMRequest"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        const query = typeof args.query === "string" ? args.query.trim() : "";
        if (!query) return "Parameter query hilang.";
        const { hits, mode } = await searchQaGithubCode(config, query, options?.signal);
        if (hits.length === 0) return `Tidak ditemukan " ${query}」（${mode === "path-fallback" ? "Pencocokan berdasarkan jalur, tanpa PAT tidak dapat mencari isi file" : "Pencarian kode"}）。`;
        const modeNote = mode === "path-fallback" ? "(Pencocokan berdasarkan jalur file, konfigurasikan PAT jika ingin mencari isi file)" : "(Pencarian Kode GitHub)";
        return clip(`Ditemukan ${hits.length} hasil ${modeNote}：\n${hits.map((h) => h.path).join("\n")}`);
    },
};

const githubHistoryTool: QaTool = {
    name: "Riwayat commit",
    nativeName: "commit_history",
    parameters: {
        type: "object",
        properties: {
            sha: { type: "string", description: "Melihat perubahan dari commit ini (termasuk diff)" },
            branch: { type: "string" },
            path: { type: "string", description: "Hanya lihat riwayat file ini" },
            limit: { type: "number", description: "Default 10" },
        },
    },
    description:
        "Melihat riwayat commit repositori; jika sha diberikan, tampilkan detail perubahan commit tersebut (diff dari setiap file). Saat menyelidiki \"kapan kode ini rusak\", daftar riwayat dulu baru lihat commit spesifik.",
    schemaLines: [
        "  Parameter:",
        "    · sha (opsional) — Lihat perubahan dari commit ini (termasuk diff)",
        "    · branch (opsional) / path (opsional) / limit (opsional, default 10) — Filter saat mencantumkan riwayat",
        '  Panggil: [Aksi: Riwayat Commit ({})] atau [Aksi: Riwayat Commit ({"sha":"abc123"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        const sha = typeof args.sha === "string" ? args.sha.trim() : "";
        if (sha) {
            const detail = await getQaGithubCommit(config, sha, options?.signal);
            const lines = [`Kirim ${detail.sha.slice(0, 10)}：${detail.message.split("\n")[0]}`, `Perubahan ${detail.files.length} berkas:`];
            for (const f of detail.files.slice(0, 10)) {
                lines.push(`--- ${f.filename}（${f.status}，+${f.additions}/-${f.deletions}）`);
                if (f.patch) lines.push(f.patch.slice(0, 600));
            }
            if (detail.files.length > 10) lines.push(`...dan masih ada ${detail.files.length - 10} file`);
            return clip(lines.join("\n"));
        }
        const branch = typeof args.branch === "string" && args.branch.trim() ? args.branch.trim() : undefined;
        const path = typeof args.path === "string" && args.path.trim() ? args.path.trim() : undefined;
        const limit = typeof args.limit === "number" ? args.limit : 10;
        const commits = await listQaGithubCommits(config, { branch, path, limit }, options?.signal);
        if (commits.length === 0) return "Tidak ada riwayat commit.";
        return clip(
            `bahan yang diunggah ${commits.length} kali commit ${branch ? `（${branch}）` : ""}${path ? `（${path}）` : ""}：\n` +
            commits.map((c) => `${c.sha.slice(0, 10)}  ${c.date.slice(0, 10)}  ${c.author}  ${c.message}`).join("\n") +
            "\n\nIngin melihat perubahan suatu commit, panggil lagi dengan parameter sha.",
        );
    },
};

const githubBranchListTool: QaTool = {
    name: "Daftar cabang",
    nativeName: "list_branches",
    parameters: NOOP_PARAMS,
    description: "Cantumkan semua cabang repositori (menandai cabang default dan cabang kerja saat ini).",
    schemaLines: ["  Parameter: Tidak ada", "  Panggil: [Jalankan Aksi: Daftar cabang({})]"],
    async run(_args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        const { branches, defaultBranch } = await listQaGithubBranches(config, options?.signal);
        return clip(
            `Total ${branches.length} cabang:\n` +
            branches
                .map((b) => {
                    const marks = [b.name === defaultBranch ? "bawaan" : "", b.name === config.branch ? "Cabang kerja workshop" : ""].filter(Boolean);
                    return `${b.name}${marks.length ? `（${marks.join("、")}）` : ""}  ${b.sha.slice(0, 10)}`;
                })
                .join("\n"),
        );
    },
};

const githubPullReadTool: QaTool = {
    name: "Lihat PR",
    nativeName: "view_pull_request",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "Nomor PR; kosongkan untuk mencantumkan daftar PR" },
            state: { type: "string", enum: ["open", "closed", "all"], description: "Penyaringan status saat mencantumkan, default open" },
        },
    },
    description: "Tanpa number mencantumkan PR (default open); dengan number melihat detail dan berkas perubahan PR tersebut.",
    schemaLines: [
        "  Parameter:",
        "    · number (opsional) — Nomor PR",
        "    · state (opsional) — open (default) / closed / all, hanya berlaku saat mencantumkan daftar",
        '  Panggil: [Jalankan Aksi: Lihat PR({})] atau [Jalankan Aksi: Lihat PR({"number":12})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        const number = typeof args.number === "number" ? args.number : 0;
        if (number > 0) {
            const p = await getQaGithubPull(config, number, options?.signal);
            const lines = [
                `PR #${p.number}「${p.title}」（${p.merged ? "Sudah digabung" : p.state}）`,
                `${p.head} → ${p.base}${p.mergeable === false ? "(Ada konflik, tidak dapat digabung otomatis)" : ""}`,
                p.body ? `Keterangan: ${p.body.slice(0, 300)}` : "",
                `Perubahan ${p.files.length} berkas:`,
                ...p.files.slice(0, 20).map((f) => `  ${f.filename}（${f.status}，+${f.additions}/-${f.deletions}）`),
                p.htmlUrl,
            ].filter(Boolean);
            return clip(lines.join("\n"));
        }
        const state = args.state === "closed" || args.state === "all" ? args.state : "open";
        const pulls = await listQaGithubPulls(config, state, options?.signal);
        if (pulls.length === 0) return `Tidak ada ${state} PR dengan status.`;
        return clip(
            `${state} Total PR ${pulls.length} :\n` +
            pulls.map((p) => `#${p.number}  ${p.title}（${p.head} → ${p.base}）`).join("\n"),
        );
    },
};

const githubIssueReadTool: QaTool = {
    name: "Lihat Issue",
    nativeName: "view_issue",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "Nomor issue; kosongkan untuk mencantumkan daftar issue" },
            state: { type: "string", enum: ["open", "closed", "all"], description: "Penyaringan status saat mencantumkan, default open" },
        },
    },
    description: "Tanpa number mencantumkan issue (default open, tidak termasuk PR); dengan number melihat detail dan komentar.",
    schemaLines: [
        "  Parameter:",
        "    · number (opsional) — Nomor issue",
        "    · state (opsional) — open (default) / closed / all, hanya berlaku saat mencantumkan daftar",
        '  Panggil: [Jalankan Aksi: Lihat Issue({})] atau [Jalankan Aksi: Lihat Issue({"number":41})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        const number = typeof args.number === "number" ? args.number : 0;
        if (number > 0) {
            const issue = await getQaGithubIssue(config, number, options?.signal);
            const lines = [
                `Issue #${issue.number}「${issue.title}」（${issue.state}）`,
                issue.body ? `Teks: ${issue.body.slice(0, 400)}` : "(Tidak ada konten)",
                issue.comments.length ? `Komentar ${issue.comments.length} :` : "(Tidak ada komentar)",
                ...issue.comments.slice(-5).map((c) => `  @${c.author}：${c.body.slice(0, 150)}`),
                issue.htmlUrl,
            ].filter(Boolean);
            return clip(lines.join("\n"));
        }
        const state = args.state === "closed" || args.state === "all" ? args.state : "open";
        const issues = await listQaGithubIssues(config, state, options?.signal);
        if (issues.length === 0) return `Tidak ada ${state} issue dengan status.`;
        return clip(`${state} Total issue ${issues.length} :\n` + issues.map((i) => `#${i.number}  ${i.title}`).join("\n"));
    },
};

const githubBranchTool: QaTool = {
    name: "Buat cabang baru",
    nativeName: "create_branch",
    parameters: {
        type: "object",
        properties: {
            name: { type: "string", description: "Nama cabang baru, mis. feature/dark-mode" },
            from: { type: "string", description: "Cabang asal, default konfigurasi repositori/cabang default" },
        },
        required: ["name"],
    },
    description:
        "Buat cabang baru di repositori yang terhubung (dari cabang yang ditentukan atau cabang default). Setelah dibuat, parameter branch pada \"Kirim Perubahan\" dapat digunakan untuk mengirim ke cabang baru. Jika cabang sudah ada, tidak akan error dan langsung dapat digunakan.",
    schemaLines: [
        "  Parameter:",
        "    · name (wajib) — nama cabang baru, mis. feature/dark-mode",
        "    · from (opsional) — cabang asal, default ke cabang konfigurasi/utama repo",
        '  Panggil: [Tindakan:Buat cabang baru({"name":"feature/dark-mode"})]',
    ],
    async run(args, context) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        if (!config.token) return "Operasi tulis memerlukan PAT. Pandu pengguna untuk mengisi PAT fine-grained dengan izin tulis di \"Repositori\" Workshop.";
        const name = typeof args.name === "string" ? args.name.trim() : "";
        if (!name) return "Kurang name (nama cabang).";
        const from = typeof args.from === "string" && args.from.trim() ? args.from.trim() : undefined;
        const result = await createQaBranch(config, { name, from }, context?.signal);
        if (!result.created) return `Cabang " ${name} " sudah ada, Anda bisa langsung melakukan commit ke sana.`;
        return `✓ Berhasil membuat cabang " ${result.from} " dari " ${name} ". Nanti saat "publikasi" type=repo, gunakan parameter branch untuk melakukan commit ke cabang tersebut.`;
    },
};

// ── 提交暂存区（分段写入 → 提交引用）────────────────
// 与应用包暂存区同思路：往仓库新写大文件时，单次输出可能被 max_tokens 截断——
// 先分多轮 append 到内存暂存区，再在「提交修改」里用 {path, fromStaged:true} 引用。
// 改已有文件不需要它：走「提交修改」的 find/replace 片段替换。

// 与应用暂存区同理：持久化到 kv，页面重载后分段写入/编辑的内容不丢
const COMMIT_STAGING_KEY = "ai_phone_qa_commit_staging_v1";
const COMMIT_STAGING_MEM = new Map<string, string>();
let commitStagingLoaded = false;

function commitStaging(): Map<string, string> {
    if (!commitStagingLoaded) {
        commitStagingLoaded = true;
        try {
            const parsed = JSON.parse(kvGet(COMMIT_STAGING_KEY) || "[]") as Array<[string, string]>;
            if (Array.isArray(parsed)) {
                for (const [key, value] of parsed) {
                    if (typeof key === "string" && typeof value === "string") COMMIT_STAGING_MEM.set(key, value);
                }
            }
        } catch {
            // ignore
        }
    }
    return COMMIT_STAGING_MEM;
}

function persistCommitStaging(): void {
    kvSet(COMMIT_STAGING_KEY, JSON.stringify([...commitStaging()]));
}
const COMMIT_STAGE_MAX_FILES = 40;
const COMMIT_STAGE_MAX_FILE_CHARS = 2_000_000;
const COMMIT_STAGE_MAX_TOTAL_CHARS = 10_000_000;

function commitStagingSummary(): string {
    if (commitStaging().size === 0) return "(Area staging commit kosong)";
    return [...commitStaging().entries()].map(([path, c]) => `${path}(${c.length})`).join("、");
}

const githubStageFileTool: QaTool = {
    name: "Staging file commit",
    nativeName: "stage_commit_file",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "Jalur di dalam repo, mis. src/app.js" },
            content: { type: "string", description: "Konten file (teks)" },
            append: { type: "boolean", description: "true=tambahkan ke akhir konten jalur yang sudah di-staging (untuk file besar yang ditulis bertahap)" },
            clear: { type: "boolean", description: "true=kosongkan seluruh area staging commit (mulai ulang), abaikan path/content" },
        },
    },
    description:
        "Menulis konten file yang akan di-commit ke area staging (hanya di memori lokal, belum mengubah repo). Untuk file besar baru yang melebihi batas output tunggal, bagi dalam beberapa tahap: tahap pertama tulis kerangka, tahap selanjutnya gunakan append=true, tidak akan terpotong oleh max_tokens. Setelah selesai, gunakan {path, fromStaged:true} di files \"Kirim Perubahan\" untuk melakukan commit. Untuk mengubah file yang sudah ada, lebih baik gunakan fragmen find/replace di \"Kirim Perubahan\", tidak perlu melalui staging.",
    schemaLines: [
        "  Parameter:",
        "    · path (wajib) — jalur di dalam repo",
        "    · content (wajib) — konten file (teks)",
        "    · append (opsional) — true=tambahkan ke akhir konten jalur yang di-staging (penulisan bertahap untuk file besar)",
        "    · clear (opsional) — true=kosongkan area staging commit",
        '  Panggil: [Tindakan:Staging file commit({"path":"src/app.js","content":"…","append":true})]',
    ],
    async run(args) {
        if (args.clear === true) {
            commitStaging().clear();
            persistCommitStaging();
            return "✓ Area staging commit telah dikosongkan.";
        }
        const path = typeof args.path === "string" ? args.path.trim().replace(/^\.?\//, "") : "";
        if (!path || path.includes("..") || path.length > 200) return "path tidak valid (jalur relatif di dalam repo, tidak boleh ada ..).";
        const content = typeof args.content === "string" ? args.content : "";
        if (!content) return "Kurang content.";
        if (commitStaging().size >= COMMIT_STAGE_MAX_FILES && !commitStaging().has(path)) return `Jumlah file yang di-staging telah mencapai batas ${COMMIT_STAGE_MAX_FILES}。`;
        const next = args.append === true ? (commitStaging().get(path) ?? "") + content : content;
        if (next.length > COMMIT_STAGE_MAX_FILE_CHARS) return `Staging satu file melebihi batas ( ${next.length} > ${COMMIT_STAGE_MAX_FILE_CHARS} karakter).`;
        let total = next.length;
        for (const [k, c] of commitStaging()) { if (k !== path) total += c.length; }
        if (total > COMMIT_STAGE_MAX_TOTAL_CHARS) return `Total area staging melebihi batas ( ${total} > ${COMMIT_STAGE_MAX_TOTAL_CHARS} karakter).`;
        commitStaging().set(path, next);
        persistCommitStaging();
        return `✓ Berhasil di-staging ${path} (Saat ini ${next.length.toLocaleString()} karakter ${args.append === true ? ", kali ini penambahan" : ""} ). Area staging: ${commitStagingSummary()} . Lanjutkan menambahkan atau staging file lain; setelah semua selesai, gunakan "publikasi" type=repo untuk commit (membutuhkan message).`;
    },
};

const githubCommitTool: QaTool = {
    name: "Kirim perubahan",
    nativeName: "commit_changes",
    parameters: {
        type: "object",
        properties: {
            message: { type: "string", description: "Pesan commit (satu kalimat)" },
            files: {
                type: "array",
                description: "File yang akan diubah. Tiga bentuk: Tulis penuh {path, content}; Ganti fragmen {path, find, replace} (untuk file besar, hanya keluarkan fragmen yang diubah); Rujukan staging {path, fromStaged:true} (file besar baru ditulis bertahap menggunakan \"Staging file commit\" terlebih dahulu)",
                items: {
                    type: "object",
                    properties: {
                        path: { type: "string" },
                        content: { type: "string", description: "Tulis penuh: konten baru yang lengkap dari file tersebut" },
                        find: { type: "string", description: "Ganti fragmen: teks asli yang akan diganti (harus unik dalam file, sertakan konteks yang cukup)" },
                        replace: { type: "string", description: "Ganti fragmen: fragmen baru setelah penggantian" },
                        all: { type: "boolean", description: "Ganti fragmen: true=ganti semua yang cocok (secara default harus cocok secara unik)" },
                        fromStaged: { type: "boolean", description: "true=konten diambil dari file dengan jalur yang sama di area staging \"Staging file commit\" (digunakan setelah file besar selesai ditulis bertahap)" },
                    },
                    required: ["path"],
                },
            },
            deletes: { type: "array", items: { type: "string" }, description: "Jalur file yang akan dihapus" },
            branch: { type: "string", description: "Cabang target, default ke cabang utama repositori; jika tidak ada, akan otomatis dibuat" },
        },
        required: ["message"],
    },
    description:
        "把对仓库文件的修改（新增/覆盖/删除）提交上去。三种改法：新建/整写用 {path, content}；改已有大文件优先用片段替换 {path, find, replace}——只输出改动片段，省 token 且不会被输出上限截断；新写大文件先用「暂存提交文件」分轮写完，再用 {path, fromStaged:true} 引用。确认模式下会先展示给用户确认再提交；全自动模式下直接提交。片段替换前先用「读取仓库文件」确认原文。",
    schemaLines: [
        "  Parameter:",
        "    · message (wajib) — Keterangan commit (satu kalimat, dalam Bahasa Mandarin)",
        "    · files (opsional) — Array. Tulis penuh: {path, content}; Ganti fragmen: {path, find, replace[, all]}—prioritaskan ini untuk file besar, find harus berupa fragmen teks asli yang unik dalam file (dengan konteks yang cukup), all=true ganti semua yang cocok; Referensi staging: {path, fromStaged:true}—tulis file besar baru dengan 'staging file commit' secara bertahap lalu referensikan",
        "    · deletes (opsional) — Array jalur file yang akan dihapus; Ganti nama = jalur baru tulis di files + jalur lama taruh di deletes",
        "    · branch (opsional) — Cabang target, default ke cabang utama repositori; jika cabang tidak ada, akan otomatis dibuat dari cabang utama",
        "    · Berikan setidaknya salah satu dari files atau deletes",
        '  Panggil: [Action:commit_changes({"message":"Perbarui judul","files":[{"path":"README.md","find":"# Judul Lama","replace":"# Judul Baru"}]})]',
    ],
    async run(args, context) {
        const config = loadQaGithubConfig();
        if (!config) return "Belum terhubung ke repositori GitHub.";
        if (!config.token) return "Operasi tulis memerlukan PAT. Pandu pengguna untuk mengisi PAT fine-grained dengan izin tulis di \"Repositori\" Workshop.";
        const message = typeof args.message === "string" ? args.message.trim() : "";
        const rawFiles = Array.isArray(args.files) ? args.files : [];
        // 两种形态：整写 {path, content}；片段替换 {path, find, replace[, all]}——
        // 替换在此处解析成完整内容（读当前文件→替换→交给原提交管线），确认面板展示的即最终内容
        const files: QaCommitFile[] = [];
        const resolved = new Map<string, string>(); // 同文件多条编辑按顺序叠加
        const consumedStaged: string[] = []; // 引用了暂存区的路径：提案落地后才清空（提交失败可重试）
        for (const raw of rawFiles) {
            if (!raw || typeof raw !== "object") continue;
            const entry = raw as { path?: unknown; content?: unknown; find?: unknown; replace?: unknown; all?: unknown; fromStaged?: unknown };
            const path = typeof entry.path === "string" ? entry.path.trim() : "";
            if (!path) continue;
            if (entry.fromStaged === true) {
                const stagedKey = commitStaging().has(path) ? path : path.replace(/^\.?\//, "");
                const staged = commitStaging().get(stagedKey);
                if (staged == null) return `File ${path} : Tidak ada di area staging. Gunakan 'Staging File Commit' untuk menulis terlebih dahulu. Area staging saat ini: ${commitStagingSummary()}`;
                resolved.set(path, staged);
                consumedStaged.push(stagedKey);
                continue;
            }
            if (typeof entry.content === "string") {
                resolved.set(path, entry.content);
                continue;
            }
            if (typeof entry.find === "string" && typeof entry.replace === "string") {
                if (!entry.find) return `File ${path} : find tidak boleh kosong.`;
                let base = resolved.get(path);
                if (base == null) {
                    try {
                        base = (await readQaGithubFile(config, path, context?.signal)).text;
                    } catch (error) {
                        return `Gagal mengganti fragmen: Membaca ${path} Terjadi kesalahan—— ${error instanceof Error ? error.message : String(error)} . Untuk file baru, gunakan {path, content} untuk penulisan penuh.`;
                    }
                }
                const count = base.split(entry.find).length - 1;
                if (count === 0) return `File ${path} : Fragmen find tidak ditemukan. Gunakan 'Baca File Repositori' untuk memeriksa teks asli (perhatikan bahwa spasi dan baris baru harus persis sama).`;
                if (count > 1 && entry.all !== true) return `File ${path} : Fragmen find cocok di ${count} tempat. Perpanjang fragmen agar unik, atau tambahkan all:true untuk mengganti semua.`;
                base = entry.all === true ? base.split(entry.find).join(entry.replace) : base.replace(entry.find, entry.replace);
                resolved.set(path, base);
                continue;
            }
            return `File ${path} : Harus menyertakan content (tulis penuh) atau find+replace (ganti fragmen).`;
        }
        for (const [path, content] of resolved) files.push({ path, content });
        const deletes = (Array.isArray(args.deletes) ? args.deletes : [])
            .map((p) => (typeof p === "string" ? p.trim() : ""))
            .filter(Boolean);
        if (!message) return "Kurang message (keterangan commit).";
        if (files.length === 0 && deletes.length === 0) return "Berikan setidaknya salah satu dari files atau deletes (file untuk di-commit atau jalur untuk dihapus).";
        const branch = typeof args.branch === "string" && args.branch.trim() ? args.branch.trim() : undefined;
        const proposal: QaProposedCommit = { message, branch, files, deletes: deletes.length ? deletes : undefined };
        context?.onStageCommit?.(proposal);
        const summary = [
            files.length ? `Ubah ${files.length} buah: ${files.map((f) => f.path).join("、")}` : "",
            deletes.length ? `Hapus ${deletes.length} buah: ${deletes.join("、")}` : "",
        ].filter(Boolean).join("；");
        const releaseStaged = () => {
            for (const key of consumedStaged) commitStaging().delete(key);
            if (consumedStaged.length) persistCommitStaging();
        };
        if (context?.autoCommit) {
            // 立即提交：后续工具（创建PR 等）依赖提交已经落到分支上
            if (context.commitNow) {
                const result = await context.commitNow(proposal);
                if (!result.ok) return `Gagal mengirimkan: ${result.error ?? "kesalahan yang tidak diketahui"}${consumedStaged.length ? "(File staging telah disimpan, Anda dapat mencoba lagi setelah memperbaikinya)" : ""} . Beritahu pengguna alasan kegagalan, jangan berpura-pura sudah melakukan commit.`;
                releaseStaged();
                return `✓ Berhasil commit ( ${summary} ) ke ${branch || "Cabang default"}：${result.htmlUrl ?? ""} . Jelaskan secara singkat kepada pengguna tentang perubahan dan dampaknya.`;
            }
            releaseStaged();
            return `Usulan perubahan telah dibuat ( ${summary} ), saat ini dalam mode otomatis penuh, sistem akan langsung melakukan commit. Jelaskan secara singkat kepada pengguna tentang perubahan dan dampaknya.`;
        }
        // 确认模式：内容已复制进提案（用户点「应用」时用提案里的内容），暂存区可释放
        releaseStaged();
        return `Usulan perubahan telah dibuat ( ${summary} ), telah ditampilkan di antarmuka kepada pengguna, menunggu pengguna mengklik 'Terapkan' untuk konfirmasi. Beritahu pengguna tentang perubahan dan dampak yang akan Anda buat, dan minta konfirmasi mereka. Jangan berpura-pura commit berhasil.`;
    },
};

function requireWritableConfig(): { config: NonNullable<ReturnType<typeof loadQaGithubConfig>> } | { error: string } {
    const config = loadQaGithubConfig();
    if (!config) return { error: "Belum terhubung ke repositori GitHub." };
    if (!config.token) return { error: "Operasi tulis memerlukan PAT. Pandu pengguna untuk mengisi PAT fine-grained dengan izin tulis di \"Repositori\" Workshop." };
    return { config };
}

const githubBranchDeleteTool: QaTool = {
    name: "Hapus cabang",
    nativeName: "delete_branch",
    parameters: {
        type: "object",
        properties: { name: { type: "string", description: "Nama cabang yang akan dihapus" } },
        required: ["name"],
    },
    description: "Hapus cabang repositori. Cabang default dan cabang kerja saat ini di workshop dilindungi dan tidak dapat dihapus.",
    schemaLines: [
        "  Parameter:",
        "    · name (wajib) — Nama cabang yang akan dihapus",
        '  Panggil: [Action:delete_branch({"name":"feature/old"})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const name = typeof args.name === "string" ? args.name.trim() : "";
        if (!name) return "Kurang name (nama cabang).";
        await deleteQaBranch(gate.config, name, context?.signal);
        return `✓ Berhasil menghapus cabang ' ${name}」。`;
    },
};

const githubPullCreateTool: QaTool = {
    name: "Buat PR",
    nativeName: "create_pull_request",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Judul PR" },
            head: { type: "string", description: "Cabang asal (cabang tempat perubahan berada)" },
            base: { type: "string", description: "Cabang target, default ke cabang default repositori" },
            body: { type: "string", description: "Deskripsi PR" },
        },
        required: ["title", "head"],
    },
    description:
        "Membuat Pull Request dari suatu cabang ke cabang target (hanya dalam repositori yang terhubung saat ini). Alur tipikal: buat cabang baru → commit perubahan ke cabang tersebut → buat PR → pengguna meninjau atau meminta Anda menggabungkannya."
        + "Catatan: Jangan gunakan tindakan ini saat pengguna ingin \"berkontribusi pada repositori resmi/hulu\"—itu menggunakan alur \"bandingkan versi resmi → ajukan kontribusi bersama\".",
    schemaLines: [
        "  Parameter:",
        "    · title (wajib) — Judul PR",
        "    · head (wajib) — Cabang asal (cabang tempat perubahan berada)",
        "    · base (opsional) — Cabang target, default ke cabang default repositori",
        "    · body (opsional) — Deskripsi PR",
        '  Panggil: [执行动作:创建PR({"title":"深色模式","head":"feature/dark-mode"})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const title = typeof args.title === "string" ? args.title.trim() : "";
        const head = typeof args.head === "string" ? args.head.trim() : "";
        if (!title || !head) return "Judul atau head (cabang asal) tidak ada.";
        const base = typeof args.base === "string" && args.base.trim() ? args.base.trim() : undefined;
        const body = typeof args.body === "string" ? args.body : undefined;
        const result = await createQaPullRequest(gate.config, { title, head, base, body }, context?.signal);
        return `✓ Berhasil membuat PR # ${result.number}：${result.htmlUrl} . Berikan tautan kepada pengguna.`;
    },
};

const githubPullMergeTool: QaTool = {
    name: "Gabungkan PR",
    nativeName: "merge_pull_request",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "Nomor PR" },
            method: { type: "string", enum: ["merge", "squash", "rebase"], description: "Metode penggabungan, default adalah merge" },
        },
        required: ["number"],
    },
    description: "Menggabungkan Pull Request. Sebelum menggabungkan, disarankan menggunakan \"Lihat PR\" untuk memastikan tidak ada konflik; jika pengguna tidak memohon secara spesifik, tanyakan terlebih dahulu sebelum menggabungkan.",
    schemaLines: [
        "  Parameter:",
        "    · number (wajib) — Nomor PR",
        "    · method (opsional) — merge (default) / squash / rebase",
        '  Panggil: [执行动作:合并PR({"number":12})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const number = typeof args.number === "number" ? args.number : 0;
        if (number <= 0) return "Nomor (Nomor PR) tidak ada.";
        const method = args.method === "squash" || args.method === "rebase" ? args.method : "merge";
        const result = await mergeQaPullRequest(gate.config, { number, method }, context?.signal);
        if (!result.merged) return `Gagal menggabungkan: ${result.message || "PR mungkin memiliki konflik atau sudah ditutup"} . Anda dapat menggunakan "Lihat PR" untuk memeriksa status.`;
        return `✓ PR #${number} Digabungkan ( ${method} ), commit penggabungan ${result.sha?.slice(0, 10) ?? ""}。`;
    },
};

const githubSyncUpstreamTool: QaTool = {
    name: "Sinkronkan pembaruan resmi",
    nativeName: "sync_fork_with_upstream",
    parameters: {
        type: "object",
        properties: {
            branch: { type: "string", description: "Cabang yang akan disinkronkan, secara default menggunakan cabang default repositori yang terhubung" },
        },
    },
    description:
        "Menggabungkan commit terbaru dari repositori resmi (hulu) ke fork yang terhubung saat ini (setara dengan Sinkronkan fork di halaman web GitHub)."
        + "Selesai dalam satu klik jika tidak ada konflik, perubahan pengguna sendiri tetap dipertahankan; jika ada konflik dengan perubahan resmi, GitHub akan menolak, dan fork tidak akan berubah. Tangani sesuai panduan yang dikembalikan."
        + "Hanya berlaku jika repositori yang terhubung adalah fork dari proyek resmi.",
    schemaLines: [
        "  Parameter:",
        "    · branch (opsional) — Cabang yang akan disinkronkan, secara default menggunakan cabang default",
        '  Panggil: [执行动作:同步官方更新({})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const branch = typeof args.branch === "string" && args.branch.trim()
            ? args.branch.trim()
            : (gate.config.branch || "main");
        const result = await syncQaForkWithUpstream(gate.config, branch, context?.signal);
        if (result.ok) {
            const how = result.mergeType === "fast-forward" ? "Fast-forward" : result.mergeType === "merge" ? "Commit penggabungan" : (result.mergeType || "Sudah yang terbaru");
            return `✓ Pembaruan resmi berhasil disinkronkan ke ${branch}（${how}${result.baseBranch ? `, hulu ${result.baseBranch}` : ""} ). Perubahan pengguna tetap dipertahankan; platform deployment akan membangun ulang secara otomatis.`;
        }
        if (result.conflict) {
            return [
                `Sinkronisasi ditolak oleh GitHub: ${branch} Ada konflik dengan perubahan resmi terbaru, fork tetap utuh dan tidak diubah.`,
                "Urutan penanganan yang disarankan:",
                "1. Pertama, kontribusikan perubahan valid pengguna ke versi resmi — \"Bandingkan versi resmi\" → \"Kirim kontribusi bersama\" (jalur penggabungan tidak terpengaruh oleh konflik);",
                "2. Setelah resmi diterima dan digabungkan, perubahan masuk ke jalur utama, fork pengguna dapat langsung diatur ulang ke versi resmi (pilih discard commits di Sync fork web GitHub), dan konflik akan hilang dengan sendirinya;",
                "3. Jika perubahan hanya untuk penggunaan pribadi dan tidak ingin dikontribusikan, konflik harus diselesaikan secara manual secara lokal, yang di luar kemampuan Xiaofang, beri tahu pengguna apa adanya.",
            ].join("\n");
        }
        return `Sinkronisasi gagal: ${result.message} Penyebab umum: Repositori yang terhubung bukan fork dari proyek resmi, nama cabang tidak ada, atau izin token tidak cukup.`;
    },
};

const githubIssueUpdateTool: QaTool = {
    name: "Perbarui Issue",
    nativeName: "update_issue",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "Nomor issue" },
            comment: { type: "string", description: "Konten komentar tambahan" },
            state: { type: "string", enum: ["closed", "open"], description: "closed=Tutup, open=Buka kembali" },
        },
        required: ["number"],
    },
    description: "Tambahkan komentar, tutup, atau buka kembali issue. Berikan setidaknya comment / state.",
    schemaLines: [
        "  Parameter:",
        "    · number (wajib) — Nomor issue",
        "    · comment (opsional) — Konten komentar tambahan",
        "    · state (opsional) — closed (tutup) / open (buka kembali)",
        '  Pemanggilan: [Eksekusi aksi:Perbarui Issue({"number":41,"comment":"Diperbaiki di v2","state":"closed"})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const number = typeof args.number === "number" ? args.number : 0;
        if (number <= 0) return "Nomor (nomor issue) tidak ada.";
        const comment = typeof args.comment === "string" && args.comment.trim() ? args.comment.trim() : undefined;
        const state = args.state === "closed" || args.state === "open" ? args.state : undefined;
        if (!comment && !state) return "Berikan setidaknya comment atau state.";
        await updateQaIssue(gate.config, { number, comment, state }, context?.signal);
        const did = [comment ? "Dikomentari" : "", state === "closed" ? "Ditutup" : state === "open" ? "Dibuka kembali" : ""].filter(Boolean).join("、");
        return `✓ Issue #${number} ${did}。`;
    },
};

const GITHUB_TOOLS: QaTool[] = [
    githubTreeTool,
    githubReadTool,
    githubSearchTool,
    githubHistoryTool,
    githubBranchListTool,
    githubPullReadTool,
    githubIssueReadTool,
];
const GITHUB_WRITE_TOOLS: QaTool[] = [
    githubBranchTool,
    githubBranchDeleteTool,
    githubStageFileTool,
    githubCommitTool,
    githubPullCreateTool,
    githubPullMergeTool,
    githubIssueUpdateTool,
];

// ── 注册表与执行入口 ──────────────────────────────────

// ── 反馈闭环工具 ──

let feedbackSeq = 0;

const feedbackTool: QaTool = {
    name: "Catat umpan balik",
    nativeName: "record_feedback",
    parameters: {
        type: "object",
        properties: {
            kind: { type: "string", enum: ["feature", "bug", "other"], description: "Jenis umpan balik" },
            title: { type: "string", description: "Judul singkat" },
            detail: { type: "string", description: "Deskripsi detail; untuk bug, harap sertakan langkah reproduksi dan perilaku yang diharapkan" },
        },
        required: ["kind", "title", "detail"],
    },
    description:
        "Ketika pengguna mengajukan permintaan fitur inti atau bug tingkat produk yang tidak dapat Anda tangani secara langsung (memerlukan perubahan kode aplikasi utama, bukan repositori pengguna sendiri atau pengaturan lokal), rangkum menjadi tiket umpan balik terstruktur untuk disimpan; jika repositori GitHub terhubung dan memiliki izin menulis, issue akan dibuat secara bersamaan.",
    schemaLines: [
        "  Parameter:",
        "    · kind (wajib) — feature (saran fitur) / bug (laporan masalah) / other",
        "    · title (wajib) — Judul singkat",
        "    · detail (wajib) — Deskripsi detail; untuk bug, harap sertakan langkah reproduksi dan perilaku yang diharapkan",
        '  Pemanggilan: [Eksekusi aksi:Catat umpan balik({"kind":"feature","title":"Ingin obrolan grup mendukung penarikan pesan","detail":"…"})]',
    ],
    async run(args, context) {
        const kind = args.kind === "bug" || args.kind === "other" ? args.kind : "feature";
        const title = typeof args.title === "string" ? args.title.trim() : "";
        const detail = typeof args.detail === "string" ? args.detail.trim() : "";
        if (!title || !detail) return "Title atau detail tidak ada.";
        feedbackSeq += 1;
        const ticket: QaFeedbackTicket = {
            id: `fb-${Date.now().toString(36)}-${feedbackSeq}`,
            ts: Date.now(),
            kind: kind as QaFeedbackTicket["kind"],
            title,
            detail,
            environment: captureQaEnvironment(),
        };
        saveQaFeedbackTicket(ticket);

        // 优雅降级：连了 GitHub 且有写权限就开 issue；否则仅本地留存
        const config = loadQaGithubConfig();
        if (config?.token) {
            try {
                const issue = await createQaIssue(
                    config,
                    { title: `[${ticket.kind}] ${title}`, body: formatQaFeedbackMarkdown(ticket), labels: ["Umpan balik Workshop"] },
                    context?.signal,
                );
                updateQaFeedbackTicket(ticket.id, { issueUrl: issue.htmlUrl });
                return `✓ Umpan balik berhasil dicatat dan issue # dibuat ${issue.number}：${issue.htmlUrl} Beri tahu pengguna bahwa telah dikirim, beserta tautan issue.`;
            } catch (error) {
                return `Umpan balik berhasil dicatat secara lokal " ${title} ". Gagal mencoba membuat issue GitHub: ${error instanceof Error ? error.message : String(error)} Minta pengguna untuk memeriksa izin tulis PAT di "Repositori" nanti.`;
            }
        }
        return `✓ Umpan balik berhasil dicatat secara lokal " ${title} ". Saat ini tidak ada repositori GitHub yang dapat ditulis yang terhubung, umpan balik disimpan sementara di perangkat lokal (pengguna dapat menyalin konten umpan balik dan mengirimkannya ke pengembang bila perlu). Beri tahu pengguna bahwa telah dicatat.`;
    },
};

// ── 统一 CRUD 工具集 ─────────────────────────────────
// 主流 agent 形态：内容与仓库统一寻址（type + name/path + field），每个动作只有
// 一个入口——清单 / 读取 / 写入(append 分段) / 编辑(find/replace) / 发布，再加
// 归类后的辅助工具。旧工具全部保留为隐藏别名（仍可执行，兼容旧会话回放与弱模型
// 记忆里的旧指令），但不再出现在系统提示里。

function contentToolByNative(native: string): QaTool {
    const tool = QA_CONTENT_TOOLS.find((t) => t.nativeName === native);
    if (!tool) throw new Error(`Alat konten hilang: ${native}`);
    return tool;
}

const listTool: QaTool = {
    name: "Daftar",
    nativeName: "list_items",
    parameters: {
        type: "object",
        properties: {
            scope: { type: "string", enum: ["local", "repo"], description: "local=isi lokal (default); repo=file tree dari repositori yang terhubung" },
            filter: { type: "string", description: "scope=saat repo, filter berdasarkan kata kunci jalur" },
        },
    },
    description:
        "Lihat apa yang ada. scope=local (default): APP kustom lokal, draf game/teater, konten uji lokal, status dua area staging; scope=repo: file tree dari repositori GitHub yang terhubung (bisa filter jalur).",
    schemaLines: [
        "  Parameter:",
        "    · scope (opsional) — local (default, konten lokal & area staging) / repo (file tree repositori)",
        "    · filter (opsional) — file tree repo difilter berdasarkan kata kunci jalur",
        '  Panggil: [Jalankan Aksi: Daftar({})] atau [Jalankan Aksi: Daftar({"scope":"repo","filter":"chat"})]',
    ],
    async run(args, context) {
        if (args.scope === "repo") return githubTreeTool.run({ filter: args.filter }, context);
        const local = await contentToolByNative("list_local_content").run({}, context);
        return `${local}\n${getAppStagingNote()} \nKomit perubahan ke area staging: ${commitStaging().size === 0 ? "(Kosong)" : commitStagingSummary()}`;
    },
};

const readTool: QaTool = {
    name: "Baca",
    nativeName: "read_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "Jenis konten" },
            name: { type: "string", description: "app/game/theater: nama APP / judul game / nama arsip teater" },
            path: { type: "string", description: "repo: jalur file repositori; app: baca file paket area staging aplikasi (untuk verifikasi progres saat penulisan bertahap)" },
            page: { type: "number", description: "Paginasi saat konten/file staging lokal panjang, default halaman 1 (halaman terakhir bisa lihat bagian akhir)" },
            start: { type: "number", description: "repo: baris awal" },
            end: { type: "number", description: "repo: akhir baris" },
        },
        required: ["type"],
    },
    description:
        "Baca kode sumber lengkap dan field dari sebuah konten: APP/game/teater lokal gunakan type+name (bisa paginasi); file repositori gunakan type=repo + path (bisa tentukan rentang baris start/end, jika ada perubahan staging yang belum dikomit, versi staging yang akan dibaca); file paket area staging aplikasi gunakan type=app + path. Baca sebelum mengubah/melanjutkan, bertindaklah berdasarkan konten asli.",
    schemaLines: [
        "  Parameter:",
        "    · type (wajib) — app / game / theater / repo",
        "    · name — nama konten lokal (untuk konten terinstal type=app/game/theater)",
        "    · path — jalur file repo (type=repo) / jalur file paket area staging aplikasi (type=app, verifikasi progres saat penulisan bertahap)",
        "    · page (opsional) — paginasi konten/file staging lokal; start/end (opsional) — rentang baris file repo",
        '  Panggil: [Jalankan Aksi: Baca({"type":"game","name":"Gomoku"})] atau [Jalankan Aksi: Baca({"type":"app","path":"index.html","page":2})]',
    ],
    async run(args, context) {
        if (args.type === "repo") {
            // 提交暂存区的工作副本优先：分段写入/编辑过的文件，续写要基于暂存版本而不是仓库旧版
            const path = typeof args.path === "string" ? args.path.trim().replace(/^\.?\//, "") : "";
            const staged = path ? commitStaging().get(path) : undefined;
            if (staged != null) {
                const lines = staged.split("\n");
                const start = typeof args.start === "number" ? Math.max(1, args.start) : 1;
                const end = typeof args.end === "number" ? Math.min(lines.length, args.end) : lines.length;
                const numbered = lines.slice(start - 1, end).map((line, i) => `${start + i}\t${line}`).join("\n");
                const body = `${path} (Versi belum dikomit di area staging, total ${lines.length} baris, menampilkan ${start}-${Math.min(end, lines.length)}）：\n${numbered}`;
                const limit = getQaPageChars();
                return body.length > limit ? `${body.slice(0, limit)} \n…(dipotong, lanjutkan membaca menggunakan rentang nomor baris start/end)` : body;
            }
            return githubReadTool.run({ path: args.path, start: args.start, end: args.end }, context);
        }
        if (args.type === "app" && typeof args.path === "string" && args.path.trim()) {
            return readStagedAppFile(args.path, args.page, args.start, args.end);
        }
        const result = await contentToolByNative("read_local_content").run({ type: args.type, name: args.name, page: args.page }, context);
        if (args.type === "app" && result.startsWith("没有找到名为") && !getAppStagingNote().includes("（暂存区为空）")) {
            return `${result}\n${getAppStagingNote()} ——File area staging belum diinstal, gunakan parameter path untuk membacanya (misal {"type":"app","path":"index.html"}).`;
        }
        return result;
    },
};

const writeTool: QaTool = {
    name: "Tulis",
    nativeName: "write_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "Target penulisan" },
            name: { type: "string", description: "game/theater: judul draf (akan buat baru jika belum ada)" },
            path: { type: "string", description: "app: jalur dalam paket (misal index.html / manifest.json); repo: jalur file repo" },
            field: { type: "string", description: "game/theater：字段名。game 默认 gameHtml（还有 pickerHtml/roleSlots/subtitle/synopsis/playNote/tags）；theater 默认 openingHtml（还有 aiInstruction/outputContract/renderRules/renderCss/memorySummaryPrompt/subtitle/synopsis/storyText/tags）" },
            content: { type: "string", description: "Konten (roleSlots/renderRules dikirim sebagai teks array JSON)" },
            append: { type: "boolean", description: "true=tambahkan ke akhir konten yang sudah ada——file besar dibagi jadi beberapa putaran penulisan, setiap bagian berakhir natural, tidak akan terpotong oleh batas output" },
            base64: { type: "boolean", description: "Hanya app: content adalah biner base64 (seperti ikon)" },
        },
        required: ["type", "content"],
    },
    description:
        "Tulis konten (buat baru atau timpa seluruhnya, append=true untuk penambahan bertahap): app menulis ke area staging aplikasi berdasarkan path dalam paket (aplikasi file tunggal cukup index.html; paket lengkap tambah manifest.json); game/theater menulis draf berdasarkan name+field (bisa ditulis bertahap per field); repo menulis ke area staging komit berdasarkan path. File besar wajib menggunakan append bertahap, gunakan \"Publikasikan\" setelah selesai.",
    schemaLines: [
        "  Parameter:",
        "    · type (wajib) — app (area staging, dengan path) / game / theater (draf, dengan name+field) / repo (area staging komit, dengan path)",
        "    · name / path — lihat penjelasan type; field (opsional) — game default gameHtml, theater default openingHtml",
        "    · content (wajib) — konten; append (opsional) — true=tambahkan (file besar dibagi per putaran)",
        '  Panggil: [Jalankan Aksi: Tulis({"type":"game","name":"Gomoku","content":"<!doctype html>…","append":true})]',
    ],
    async run(args, context) {
        if (args.type === "repo") return githubStageFileTool.run({ path: args.path, content: args.content, append: args.append, clear: args.clear }, context);
        if (args.type === "app") return contentToolByNative("stage_app_file").run({ path: args.path, content: args.content, append: args.append, base64: args.base64 }, context);
        return workbenchWriteLocal(args as Record<string, unknown>);
    },
};

const editTool: QaTool = {
    name: "sunting",
    nativeName: "edit_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "Target edit" },
            name: { type: "string", description: "app: nama aplikasi terinstal; game/theater: judul (otomatis diubah ke draf lalu diedit saat uji lokal)" },
            path: { type: "string", description: "app: jalur file staging; repo: jalur file repo" },
            field: { type: "string", description: "game/theater: nama field, game default gameHtml, theater default openingHtml" },
            find: { type: "string", description: "Fragmen teks asli yang akan diganti (harus unik, sertakan konteks yang cukup; spasi dan baris baru harus persis sama dengan aslinya)" },
            replace: { type: "string", description: "Fragmen baru setelah diganti" },
            all: { type: "boolean", description: "true=ganti semua kecocokan (default mewajibkan kecocokan unik)" },
        },
        required: ["type", "find", "replace"],
    },
    description:
        "Cara utama untuk mengubah konten yang sudah ada (penggantian potongan find/replace): hanya keluarkan potongan yang diubah, hemat token dan tidak akan terpotong oleh batas output, jangan pernah menulis ulang file besar secara keseluruhan. Dapat diubah: APP terinstal (name), file sementara aplikasi (path), field draf game/teater (name+field), file repo (type=repo + path, perubahan masuk ke area staging commit, baru dikirim saat \"publikasi\"). Baca dan verifikasi teks asli terlebih dahulu sebelum mengubah.",
    schemaLines: [
        "  Parameter:",
        "    · type (wajib) — app / game / theater / repo",
        "    · name / path / field — tentukan target, lihat deskripsi parameter",
        "    · find (wajib) / replace (wajib) / all (opsional) — potongan teks asli harus unik, all=true ganti semua",
        '  Panggil: [Jalankan Aksi:edit({"type":"game","name":"Gomoku","find":"const SIZE = 15","replace":"const SIZE = 19"})]',
    ],
    async run(args, context) {
        if (args.type === "repo") {
            const config = loadQaGithubConfig();
            if (!config) return "Belum terhubung ke repositori GitHub.";
            const path = typeof args.path === "string" ? args.path.trim().replace(/^\.?\//, "") : "";
            if (!path) return "Mengedit repo memerlukan path (jalur file repo).";
            const find = typeof args.find === "string" ? args.find : "";
            const replace = typeof args.replace === "string" ? args.replace : "";
            if (!find) return "Kurang find (potongan teks asli yang akan diganti).";
            let base = commitStaging().get(path);
            const fromStaging = base != null;
            if (base == null) {
                try {
                    base = (await readQaGithubFile(config, path, context?.signal)).text;
                } catch (error) {
                    return `Membaca ${path} Gagal: ${error instanceof Error ? error.message : String(error)} . Untuk file baru, gunakan "tulis" type=repo.`;
                }
            }
            const count = base.split(find).length - 1;
            if (count === 0) return `File ${path} : potongan find tidak ditemukan. Gunakan "baca" type=repo terlebih dahulu untuk memverifikasi teks asli (spasi dan baris baru harus persis sama).`;
            if (count > 1 && args.all !== true) return `File ${path} : Fragmen find cocok di ${count} tempat. Perpanjang fragmen agar unik, atau tambahkan all:true untuk mengganti semua.`;
            const next = args.all === true ? base.split(find).join(replace) : base.replace(find, replace);
            commitStaging().set(path, next);
            persistCommitStaging();
            return `✓ Telah diganti ${path} dari ${args.all === true ? count : 1} tempat dan ditahap ( ${fromStaging ? "Berdasarkan konten ter-staging" : "Berdasarkan konten repo saat ini"} , sekarang ${next.length.toLocaleString()} karakter). Setelah semua modifikasi siap, gunakan "publikasi" type=repo untuk mengirim.`;
        }
        return workbenchEditLocal(args as Record<string, unknown>, context);
    },
};

const publishTool: QaTool = {
    name: "melepaskan",
    nativeName: "publish_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "Target publikasi" },
            name: { type: "string", description: "Nama aplikasi untuk satu file app; game/theater: judul draf" },
            message: { type: "string", description: "repo: pesan commit (wajib)" },
            branch: { type: "string", description: "repo: cabang target, default cabang default repo, akan otomatis dibuat jika tidak ada" },
            deletes: { type: "array", items: { type: "string" }, description: "repo: jalur file yang akan dihapus" },
            description: { type: "string", description: "app: ringkasan singkat" },
            permissions: { type: "array", items: { type: "string" }, description: "app: menimpa set izin default" },
            clear: { type: "boolean", description: "true=jangan publikasikan, hanya kosongkan area staging yang sesuai (app/repo)" },
        },
        required: ["type"],
    },
    description:
        "把写好的内容落地：app=用应用暂存区组包安装到桌面（有 manifest.json 走完整包，只有 index.html 时配 name 走单文件）；game/theater=把草稿装进本机测试（游戏大厅/黑市剧场）；repo=把提交暂存区的全部修改提交到仓库（需 message，确认模式会先给用户确认）。app/game 发布前会做结构体检（文档收尾位置、script 配平、内联脚本语法试编译），不过会返回具体问题——按提示「编辑」修复后重新发布即可。",
    schemaLines: [
        "  Parameter:",
        "    · type (wajib) — app / game / theater / repo",
        "    · name — nama app file tunggal / judul draf game, theater",
        "    · message (repo wajib) / branch / deletes — pesan commit, cabang target, jalur yang akan dihapus",
        "    · clear (opsional) — true=hanya kosongkan area staging yang sesuai",
        '  Panggil: [Jalankan Aksi:publikasi({"type":"game","name":"Gomoku"})] atau [Jalankan Aksi:publikasi({"type":"repo","message":"perbaiki skor"})]',
    ],
    async run(args, context) {
        if (args.type === "repo") {
            if (args.clear === true) {
                commitStaging().clear();
                persistCommitStaging();
                return "✓ Area staging commit telah dikosongkan.";
            }
            const deletes = Array.isArray(args.deletes) ? args.deletes : [];
            if (commitStaging().size === 0 && deletes.length === 0) return "Area staging commit kosong, dan tidak ada deletes. Gunakan \"tulis\" atau \"edit\" type=repo terlebih dahulu untuk memodifikasi file.";
            const message = typeof args.message === "string" ? args.message.trim() : "";
            if (!message) return "Mempublikasikan repo memerlukan message (pesan commit).";
            const files = [...commitStaging().keys()].map((path) => ({ path, fromStaged: true }));
            return githubCommitTool.run({ message, branch: args.branch, files, deletes: deletes.length ? deletes : undefined }, context);
        }
        return workbenchPublishLocal(args as Record<string, unknown>, context);
    },
};

const diagnoseTool: QaTool = {
    name: "Pemeriksaan kesehatan lingkungan",
    nativeName: "env_check",
    parameters: {
        type: "object",
        properties: {
            scope: { type: "string", enum: ["api", "storage", "errors", "device"], description: "Apa yang diperiksa: api=konektivitas LLM API; storage=penggunaan penyimpanan browser; errors=pengumpulan error runtime (lihat cakupan dalam deskripsi alat); device=perangkat dan lingkungan eksekusi" },
            name: { type: "string", description: "scope=api hanya menguji konfigurasi dengan nama tertentu" },
        },
        required: ["scope"],
    },
    description:
        "Periksa apakah lingkungan eksekusi itu sendiri sehat: api=uji satu per satu konektivitas LLM API yang dikonfigurasi secara nyata; storage=kuota dan penggunaan penyimpanan; device=browser/viewport/PWA/izin notifikasi; errors=error runtime yang dikumpulkan pada sesi ini (halaman host + iframe game/teater tes lokal) dan snapshot permintaan LLM. Ini hanya melihat lingkungan, tidak menganalisis kode konten apa pun—jika fungsi suatu APP/game salah, gunakan \"baca\" untuk melihat sumbernya.",
    schemaLines: [
        "  Parameter:",
        "    · scope (wajib) — api / storage / errors / device",
        "    · name (opsional) — scope=api hanya uji konfigurasi dengan nama tersebut",
        '  Panggil: [Jalankan Aksi:pemeriksaan kesehatan lingkungan({"scope":"api"})]',
    ],
    async run(args, context) {
        if (args.scope === "api") return apiCheckTool.run({ name: args.name }, context);
        if (args.scope === "storage") return storageReportTool.run({}, context);
        if (args.scope === "errors") return errorLogTool.run({}, context);
        if (args.scope === "device") return deviceInfoTool.run({}, context);
        return "scope harus berupa salah satu dari api / storage / errors / device.";
    },
};

// 「诊断」旧名别名：改名「环境体检」前的会话回放/弱模型旧指令仍可执行（隐藏，不进提示词）
const diagnoseLegacyAliasTool: QaTool = {
    name: "Diagnosis",
    nativeName: "run_diagnostics",
    parameters: diagnoseTool.parameters,
    description: diagnoseTool.description,
    schemaLines: diagnoseTool.schemaLines,
    run: (args, context) => diagnoseTool.run(args, context),
};

const repoQueryTool: QaTool = {
    name: "Kueri repo",
    nativeName: "repo_query",
    parameters: {
        type: "object",
        properties: {
            kind: { type: "string", enum: ["commits", "branches", "pulls", "issues"], description: "Cari apa, default commits" },
            sha: { type: "string", description: "commits: Lihat detail perubahan commit (termasuk diff)" },
            number: { type: "number", description: "pulls/issues: Nomor, kosongkan untuk menampilkan daftar" },
            state: { type: "string", enum: ["open", "closed", "all"], description: "Filter status daftar pulls/issues, default open" },
            branch: { type: "string", description: "commits: Filter berdasarkan branch" },
            path: { type: "string", description: "commits: Hanya lihat riwayat file ini" },
            limit: { type: "number", description: "commits: Jumlah, default 10" },
        },
    },
    description:
        "Cek status repositori: kind=commits (default) lihat riwayat commit atau diff commit tertentu (sha); branches untuk daftar branch; pulls untuk daftar PR atau lihat detail (number); issues untuk daftar issue atau lihat detail dan komentar (number).",
    schemaLines: [
        "  Parameter:",
        "    · kind (opsional) — commits (default) / branches / pulls / issues",
        "    · sha / number / state / branch / path / limit — digunakan sesuai kind",
        '  Panggil: [执行动作:仓库查询({"kind":"pulls"})] atau [执行动作:仓库查询({"sha":"abc123"})]',
    ],
    async run(args, context) {
        const kind = typeof args.kind === "string" ? args.kind : "";
        if (kind === "branches") return githubBranchListTool.run({}, context);
        if (kind === "pulls") return githubPullReadTool.run({ number: args.number, state: args.state }, context);
        if (kind === "issues") return githubIssueReadTool.run({ number: args.number, state: args.state }, context);
        return githubHistoryTool.run({ sha: args.sha, branch: args.branch, path: args.path, limit: args.limit }, context);
    },
};

const branchOpsTool: QaTool = {
    name: "Kelola Branch",
    nativeName: "branch_ops",
    parameters: {
        type: "object",
        properties: {
            action: { type: "string", enum: ["create", "delete"], description: "create=Buat branch baru; delete=Hapus branch" },
            name: { type: "string", description: "Nama branch" },
            from: { type: "string", description: "create: Branch asal untuk dicabang, default menggunakan branch konfigurasi/default repo" },
        },
        required: ["action", "name"],
    },
    description:
        "Kelola branch repositori: create untuk membuat (jika sudah ada tidak error, lalu submit dengan branch parameter saat \"publikasi\" type=repo); delete untuk menghapus (branch default dan branch kerja workshop dilindungi).",
    schemaLines: [
        "  Parameter:",
        "    · action (wajib) — create / delete",
        "    · name (wajib) — Nama branch; from (opsional) — Branch sumber saat create",
        '  Panggil: [执行动作:分支管理({"action":"create","name":"feature/dark-mode"})]',
    ],
    async run(args, context) {
        if (args.action === "delete") return githubBranchDeleteTool.run({ name: args.name }, context);
        if (args.action === "create") return githubBranchTool.run({ name: args.name, from: args.from }, context);
        return "action harus berupa create / delete.";
    },
};

// ── 注册表 ───────────────────────────────────────────

// 旧工具分组（隐藏别名：仍可执行，不进系统提示）
const BASE_TOOLS: QaTool[] = [apiCheckTool, storageReportTool, errorLogTool, deviceInfoTool, feedbackTool, faqTool, ...QA_CONTENT_TOOLS];

// 暴露给模型的统一工具集
const UNIFIED_BASE_TOOLS: QaTool[] = [
    listTool,
    readTool,
    writeTool,
    editTool,
    publishTool,
    contentToolByNative("read_creation_guide"),
    faqTool,
    contentToolByNative("export_local_content"),
    // 共同建设：贡献改动给官方仓库（读侧公共接口，提交走集市中转，与「连接仓库」无关）
    contentToolByNative("compare_with_official"),
    contentToolByNative("read_contrib_diff"),
    contentToolByNative("submit_contribution"),
    diagnoseTool,
    feedbackTool,
];
const UNIFIED_GITHUB_READ_TOOLS: QaTool[] = [githubSearchTool, repoQueryTool];
const UNIFIED_GITHUB_WRITE_TOOLS: QaTool[] = [branchOpsTool, githubPullCreateTool, githubPullMergeTool, githubIssueUpdateTool, githubSyncUpstreamTool];

/** 当前可用工具集：统一 CRUD + 辅助 + （已连接仓库）查询 + （有 PAT）写入 + （已连接角色电脑）工作机。 */
export function getQaTools(): QaTool[] {
    const config = loadQaGithubConfig();
    const tools = [...UNIFIED_BASE_TOOLS];
    if (config) tools.push(...UNIFIED_GITHUB_READ_TOOLS);
    if (config?.token) tools.push(...UNIFIED_GITHUB_WRITE_TOOLS);
    if (isWorkshopComputerEnabled()) tools.push(...QA_COMPUTER_TOOLS);
    return tools;
}

// 全量注册表（store 里用于工具名映射与执行查找）：统一工具 + 全部旧工具隐藏别名，
// Set 去重（部分工具两边都在）
export const QA_TOOLS: QaTool[] = [...new Set([
    ...UNIFIED_BASE_TOOLS,
    ...UNIFIED_GITHUB_READ_TOOLS,
    ...UNIFIED_GITHUB_WRITE_TOOLS,
    ...QA_COMPUTER_TOOLS,
    ...QA_COMPUTER_ALIAS_TOOLS,
    diagnoseLegacyAliasTool,
    ...BASE_TOOLS,
    ...GITHUB_TOOLS,
    ...GITHUB_WRITE_TOOLS,
])];

// ── 原生工具协议（function calling）────────────────────

export type QaNativeToolDefinition = { name: string; description: string; parameters: Record<string, unknown> };

/** 当前可用工具的原生定义（供请求体 tools 字段用）。 */
export function getQaNativeToolDefinitions(): QaNativeToolDefinition[] {
    return getQaTools().map((tool) => ({
        name: tool.nativeName,
        description: tool.description,
        parameters: tool.parameters,
    }));
}

/** 原生英文名 → 中文工具名（执行与 UI 展示都用中文名）。 */
export function buildQaNativeNameMap(): Map<string, string> {
    return new Map(QA_TOOLS.map((tool) => [tool.nativeName, tool.name]));
}

export function buildQaToolsPrompt(): string {
    const tools = getQaTools();
    const lines: string[] = [];
    lines.push("===== Alat Anda =====");
    lines.push("Triage masalah pengguna terlebih dahulu, lalu pilih alat, jangan menebak-nebak atau menjalankan semua alat satu per satu:");
    lines.push("· Perilaku APP/game/teater itu sendiri salah (antarmuka tidak muncul, tombol tidak merespons, data salah) → Ini adalah masalah kode, \"baca\" kode sumbernya untuk menemukan logika, tidak ada kaitannya dengan lingkungan;");
    lines.push("· Masalah lingkungan (API tidak bisa terhubung, penyimpanan penuh, seluruh halaman error/crash, kompatibilitas perangkat) → \"Pemeriksaan lingkungan\" sesuai scope;");
    lines.push("· Masalah penggunaan produk (bagaimana cara menggunakan fitur, di mana pengaturannya) → \"Dokumen Tanya Jawab\".");
    lines.push("Alat yang tersedia:");
    lines.push("");
    for (const tool of tools) {
        lines.push(`【${tool.name}】${tool.description}`);
        lines.push(...tool.schemaLines);
        lines.push("");
    }
    lines.push("===== Aturan Panggilan =====");
    lines.push('· Tindakan eksekusi: Gunakan format [执行动作:nama_alat({"parameter":"nilai"})], gunakan [执行动作:nama_alat({})] jika tidak ada parameter');
    lines.push("· Dapat memanggil beberapa alat dalam satu balasan; setelah memanggil, tunggu sistem mengembalikan hasil alat sebelum melanjutkan analisis");
    lines.push("· Jika tidak yakin dengan masalah produk, gunakan \"Dokumen Tanya Jawab\" untuk mencari berdasarkan kata kunci terlebih dahulu; jika tidak ditemukan di dokumen dan repositori terhubung, baru cari kode sumber; jika tetap tidak ada kesimpulan, jelaskan apa adanya");
    lines.push("· Saat menjawab masalah kode, gunakan \"Daftar\" scope=repo atau \"Cari kode repositori\" untuk menemukan lokasi terlebih dahulu, lalu gunakan \"Baca\" type=repo untuk melihat implementasi spesifik, dan jawab berdasarkan kode yang sebenarnya");
    lines.push("· Ketika pengguna menginginkan APP/game mini/teater baru: Pertama-tama gunakan \"Panduan Pembuatan\" untuk membaca instruksi pembuatan tipe terkait (bisa dipaginasi), gunakan \"Tulis\" untuk menulis konten (file besar yang mungkin melebihi anggaran output dibagi menjadi append), setelah selesai \"Publikasikan\" untuk memasangnya ke perangkat lokal, dan terakhir beri tahu pengguna di mana harus membukanya; nama yang sama akan memperbarui. Protokol/API/materi deklarasi yang diperlukan untuk pembuatan harus merujuk pada \"Panduan Pembuatan\", jangan mencari \"Dokumen Tanya Jawab\" — itu untuk menjawab pertanyaan pengguna");
    lines.push("· Mengubah konten yang sudah ada (lokal atau repositori) harus selalu \"Dibaca\" untuk memeriksa teks asli terlebih dahulu, lalu gunakan \"Edit\" find/replace untuk hanya mengubah bagian tertentu, jangan pernah menulis ulang seluruh file besar; setelah mengubah konten lokal, \"Publikasikan\" ulang agar berlaku");
    lines.push("· Setelah menerima hasil alat, jelaskan kesimpulan dan saran kepada pengguna dengan bahasa yang natural, jangan mencantumkan daftar mentah-mentah");
    lines.push("· Balas langsung dengan teks jika tidak memerlukan alat");
    return lines.join("\n");
}

/**
 * 工具行副标题：从参数里提炼一句人能看懂的摘要（统一工具名太泛，"读取/写入"
 * 不带参数没有信息量）。规则通用，旧工具的 title/query/path 也能覆盖。
 * 例：读取 → repo:lib/chat-engine.ts 1-80行；写入 → app:index.html 3.2k字·追加。
 */
export function formatQaToolSubtitle(name: string, args?: Record<string, unknown>): string {
    void name;
    if (!args || typeof args !== "object") return "";
    const str = (v: unknown): string => (typeof v === "string" && v.trim() ? v.trim() : "");
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const clipText = (v: string, max: number): string => (v.length > max ? `${v.slice(0, max)}…` : v);

    const kind = str(args.type) || str(args.scope) || str(args.kind) || str(args.action);
    const target = str(args.path) || str(args.name) || str(args.title);
    const field = str(args.field);
    const parts: string[] = [];
    if (kind && target) parts.push(`${kind}:${clipText(target, 36)}${field ? `·${field}` : ""}`);
    else if (kind) parts.push(kind + (field ? `·${field}` : ""));
    else if (target) parts.push(clipText(target, 36) + (field ? `·${field}` : ""));

    const query = str(args.query) || (!target ? str(args.find) : "");
    if (query) parts.push(clipText(query, 24));
    const sha = str(args.sha);
    if (sha) parts.push(sha.slice(0, 8));
    const number = num(args.number);
    if (number != null) parts.push(`#${number}`);
    const page = num(args.page);
    if (page != null && page > 1) parts.push(`Bab ${page} Halaman`);
    const start = num(args.start);
    const end = num(args.end);
    if (start != null || end != null) parts.push(`${start ?? 1}-${end ?? ""} Baris`);

    const contentLen = typeof args.content === "string" ? args.content.length : 0;
    if (contentLen > 0) {
        const size = contentLen >= 1000 ? `${(contentLen / 1000).toFixed(1)}k` : String(contentLen);
        parts.push(`${size} kata ${args.append === true ? "· Tambah" : ""}`);
    } else if (args.append === true) {
        parts.push("Tambahkan");
    }
    if (args.fromDraft === true) parts.push("Dari draf");
    if (args.fromStaged === true) parts.push("Dari staging");
    if (args.clear === true) parts.push("Jernih");
    const message = str(args.message);
    if (message) parts.push(clipText(message, 20));
    return parts.join(" ");
}

export async function runQaToolCall(call: ToolCall, context?: QaToolContext): Promise<QaToolRunResult> {
    const tool = QA_TOOLS.find((t) => t.name === call.name);
    if (!tool) {
        return { name: call.name, success: false, resultForModel: `Alat tidak dikenal " ${call.name} ". Alat yang tersedia: ${getQaTools().map((t) => t.name).join("、")}` };
    }
    try {
        const result = await tool.run(call.args ?? {}, context);
        return { name: call.name, success: true, resultForModel: result };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { name: call.name, success: false, resultForModel: `Gagal mengeksekusi alat: ${message.slice(0, 300)}` };
    }
}
