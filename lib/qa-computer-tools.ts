// 工坊的「电脑」工具：小坊的云端工作机（用户自部署的 agent-computer Worker）。
// 只在设置里连接了角色电脑、且「小坊使用」开关打开时才注入（getQaTools 里按 isWorkshopComputerEnabled 判断），
// 未配置时这些工具对模型完全不可见。
// 小坊固定使用 workshop 工作区，与各角色的电脑相互隔离。
//
// 暴露给模型的只有两个工具（电脑文件 + 电脑执行命令），控制提示词体积；
// 早期的四个单操作工具保留为隐藏别名（可执行、不进提示词），旧调用不报错。

import {
    WORKSHOP_WORKSPACE,
    agentComputerRequest,
    isContainerComputer,
} from "./agent-computer";

// 与 qa-agent-tools 的 QaTool 结构保持一致（避免循环依赖，重复声明最小形状）
type QaComputerTool = {
    name: string;
    nativeName: string;
    description: string;
    schemaLines: string[];
    parameters: Record<string, unknown>;
    run: (args: Record<string, unknown>) => Promise<string>;
};

// ── 文件卡标记：op=send 的结果里携带，工坊 UI 解析后渲染可保存的文件卡 ──
// 标记随工具结果持久化，刷新后卡片仍在；内容按需从工作机拉取，不占存储。

export type QaFileCardInfo = { workspace: string; path: string; name: string };

const QA_FILE_MARKER_RE = /\n?\[\[qa-file:(\{.*?\})\]\]/;

export function parseQaFileMarker(result: string): { text: string; file: QaFileCardInfo | null } {
    const match = result.match(QA_FILE_MARKER_RE);
    if (!match) return { text: result, file: null };
    try {
        const parsed = JSON.parse(match[1]) as QaFileCardInfo;
        if (parsed && typeof parsed.workspace === "string" && typeof parsed.path === "string" && typeof parsed.name === "string") {
            return { text: result.replace(QA_FILE_MARKER_RE, ""), file: parsed };
        }
    } catch { /* 落回原文 */ }
    return { text: result, file: null };
}

function text(value: unknown, max = 4000): string {
    return typeof value === "string" ? value.slice(0, max).trim() : "";
}

// ── 四种文件操作的实现（统一工具与隐藏别名共用）──

async function runList(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path) || "/";
    const data = await agentComputerRequest<{ entries: Array<{ name: string; dir: boolean }> }>(
        "list", WORKSHOP_WORKSPACE, { path });
    if (!data.entries.length) return `${path} adalah direktori kosong.`;
    return `${path} di bawah ${data.entries.length} item:\n` + data.entries
        .map(entry => `  ${entry.dir ? "📁" : "📄"} ${entry.name}`)
        .join("\n");
}

async function runRead(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "Kurang path.";
    const maxChars = typeof args.maxChars === "number" ? args.maxChars : undefined;
    const data = await agentComputerRequest<{ content: string; truncated: boolean }>(
        "read", WORKSHOP_WORKSPACE, { path, ...(maxChars ? { maxChars } : {}) });
    return `${path} isi dari:\n ${data.content}${data.truncated ? "\n...(file terlalu panjang dan dipotong, gunakan maxChars untuk menyesuaikan)" : ""}`;
}

async function runWrite(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "Kurang path.";
    const content = typeof args.content === "string" ? args.content : "";
    await agentComputerRequest("write", WORKSHOP_WORKSPACE, { path, content });
    return `✓ Telah ditulis ${path}（${content.length} karakter).`;
}

async function runDelete(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "Kurang path.";
    await agentComputerRequest("delete", WORKSHOP_WORKSPACE, { path });
    return `✓ Telah dihapus ${path}。`;
}

async function runSend(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "Kurang path.";
    const name = path.split("/").pop() || path;
    // lastIndexOf 无斜杠时返回 -1，slice(0,-1) 会把末位字符切掉——必须先判界
    const slashIndex = path.lastIndexOf("/");
    const parent = slashIndex <= 0 ? "/" : path.slice(0, slashIndex);
    const data = await agentComputerRequest<{ entries: Array<{ name: string; dir: boolean }> }>(
        "list", WORKSHOP_WORKSPACE, { path: parent });
    const hit = data.entries.find(entry => entry.name === name && !entry.dir);
    if (!hit) return `${path} tidak ada atau bukan file (gunakan op=list terlebih dahulu untuk konfirmasi jalur).`;
    const marker = `\n[[qa-file:${JSON.stringify({ workspace: WORKSHOP_WORKSPACE, path, name })}]]`;
    return `✓ Telah menyerahkan ${name} kepada pengguna: Kartu file muncul dalam percakapan, pengguna dapat pratinjau dan menyimpan. ${marker}`;
}

// ── 暴露给模型的统一工具 ──

const computerFilesTool: QaComputerTool = {
    name: "File komputer",
    nativeName: "computer_files",
    description:
        "Mengoperasikan file di mesin kerja (komputer cloud): op=list untuk mencantumkan direktori / read untuk membaca file / write untuk menulis file (menimpa seluruh file, direktori induk dibuat otomatis) / delete untuk menghapus (rekursif, tidak dapat dipulihkan jika dihapus) / send untuk menyerahkan file kepada pengguna (kartu file yang dapat dipratinjau dan disimpan akan muncul dalam percakapan, gunakan untuk mengirimkan hasil)."
        + "Hard disk bersifat permanen, cocok untuk menyimpan skrip, hasil antara, dan file yang akan dikirim.",
    schemaLines: [
        "  Parameter:",
        "    · op (wajib) — list / read / write / delete / send",
        "    · path — Jalur file atau direktori (list default ke /)",
        "    · content — Isi lengkap yang akan ditulis (wajib untuk op=write)",
        "    · maxChars (opsional) — Batas atas pembacaan (op=read)",
        '  Memanggil: [Jalankan Aksi:File Komputer({"op":"write","path":"/notes.md","content":"…"})]',
    ],
    parameters: {
        type: "object",
        properties: {
            op: { type: "string", enum: ["list", "read", "write", "delete", "send"], description: "Jenis operasi" },
            path: { type: "string", description: "Jalur file atau direktori" },
            content: { type: "string", description: "Isi tulisan (wajib untuk op=write)" },
            maxChars: { type: "number", description: "Batas baca (op=read)" },
        },
        required: ["op"],
    },
    async run(args) {
        switch (text(args.op, 20)) {
            case "list": return runList(args);
            case "read": return runRead(args);
            case "write": return runWrite(args);
            case "delete": return runDelete(args);
            case "send": return runSend(args);
            default: return "op harus berupa salah satu dari list / read / write / delete / send.";
        }
    },
};

const computerExecTool: QaComputerTool = {
    name: "Jalankan perintah komputer",
    nativeName: "computer_exec",
    // 描述按连接测试探到的模式动态措辞：容器 = 真 Linux；否则 = 内嵌工具集
    get description() {
        if (isContainerComputer()) {
            return "Jalankan perintah shell di mesin kerja. Mesin kerja adalah kontainer Linux sungguhan: bash lengkap, dapat menginstal software via npm/pip, jaringan berfungsi penuh (curl tanpa batas metode),"
                + "Hard disk dipasang di /workspace (penyimpanan permanen). Cocok untuk menjalankan skrip, menginstal alat, menghasilkan dokumen, dan tugas nyata lainnya.";
        }
        return "Jalankan perintah shell di mesin kerja. Dilengkapi perangkat POSIX bawaan: ls/cat/grep/sed/awk/find/sort/wc/xargs, jq/sqlite3/yq, tar/gzip, curl (hanya baca GET/HEAD), dll.,"
            + "Mendukung pipe/pengalihan/loop/fungsi. Bukan Linux lengkap: tidak ada perintah sistem seperti ps/top, tidak dapat menginstal paket (npm/pip tidak tersedia), tidak dapat menjalankan biner sembarang."
            + "Catatan: Komputer mode dasar tidak memiliki shell (akan mengembalikan pemberitahuan yang jelas), gunakan \"File Komputer\" sebagai gantinya untuk menyelesaikan tugas.";
    },
    schemaLines: [
        "  Parameter:",
        "    · command (wajib) — Perintah yang akan dijalankan",
        '  Memanggil: [Jalankan Aksi:Jalankan Perintah Komputer({"command":"ls /"})]',
    ],
    parameters: {
        type: "object",
        properties: {
            command: { type: "string", description: "Perintah shell" },
        },
        required: ["command"],
    },
    async run(args) {
        const command = text(args.command);
        if (!command) return "Kurang command.";
        try {
            const data = await agentComputerRequest<{ exitCode: number; stdout: string; stderr: string }>(
                "exec", WORKSHOP_WORKSPACE, { command });
            const parts = [`$ ${command}`, `Kode keluar: ${data.exitCode}`];
            if (data.stdout) parts.push(`stdout：\n${data.stdout}`);
            if (data.stderr) parts.push(`stderr：\n${data.stderr}`);
            if (!data.stdout && !data.stderr) parts.push("(Tidak ada output)");
            return parts.join("\n");
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (/shell 不可用|execution backend/i.test(message)) {
                return "Mesin kerja ini berada dalam mode dasar (tidak ada shell) dan tidak dapat menjalankan perintah. Harap gunakan \"File Komputer\" untuk menyelesaikan tugas. Jika perlu menghitung atau mengonversi, lakukan sendiri dalam obcatan lalu tulis kembali ke file.";
            }
            throw err;
        }
    },
};

export const QA_COMPUTER_TOOLS = [computerFilesTool, computerExecTool];

// ── 隐藏别名（可执行、不进提示词）：兼容早期的四个单操作工具名 ──

function alias(name: string, nativeName: string, run: (args: Record<string, unknown>) => Promise<string>): QaComputerTool {
    return {
        name,
        nativeName,
        description: `(Alias tersembunyi) Setara dengan operasi terkait dari File Komputer`,
        schemaLines: [],
        parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, maxChars: { type: "number" } } },
        run,
    };
}

export const QA_COMPUTER_ALIAS_TOOLS = [
    alias("Daftar direktori komputer", "computer_list_dir", runList),
    alias("Baca file komputer", "computer_read_file", runRead),
    alias("Tulis file komputer", "computer_write_file", runWrite),
    alias("Hapus file komputer", "computer_delete", runDelete),
];
