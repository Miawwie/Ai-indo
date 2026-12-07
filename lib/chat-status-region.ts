// lib/chat-status-region.ts
// 自定义状态栏（状态区）：会话级配置 + 默认预设宏解析。
//
// 机制：默认预设的「内心想法」章节改为宏 {{statusRegionSection}}（主动消息示例行
// 对应 {{statusRegionExampleLine}}），按本模块的会话配置解析：
//   native（默认）→ 原章节文本，字节级等于历史版本，所有存量用户无感；
//   off           → 空，整节从提示词消失，AI 自然不再输出 [内心]；
//   custom        → 「## 状态栏」+ 契约整段正文（契约自带【逻辑】【格式】与包裹要求）。
// 只有包含宏的预设（默认预设天生包含；社区预设作者可自愿声明）支持自定义——
// 不含宏的预设完全不受本机制影响，聊天信息页的入口会置灰。
//
// 渲染侧配套：custom 模式下生成的消息盖 statusRegionMode 戳，折叠区不再画
// 便利贴容器，改由用户的渲染代码（沙盒 iframe，AI 壳内原文经 window.STATUS_RAW
// 与 {{RAW}} 注入）接管。原生时期的消息永远按原生渲染，切换可逆。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type StatusRegionMode = "native" | "off" | "custom";

/** 解析变体：单聊与群聊的 native 原文不同，自定义挡群聊还要补"每人各出一份"的规则 */
export type StatusRegionVariant = "single" | "group";

export type StatusRegionConfig = {
    mode: StatusRegionMode;
    /** 输出契约：告诉 AI [状态栏] 壳内输出什么（custom 模式生效） */
    contract: string;
    /** 输出渲染：完整 HTML（可含 JS），沙盒 iframe 执行，接管折叠区绘制 */
    renderHtml: string;
    /** 预览用示例数据（[状态栏] 壳内原文的样例）。只用于编辑弹窗里的实时预览，
     *  不参与提示词，也不影响渲染。小卷写入契约时一并给出，否则预览会拿默认样例
     *  去套新契约的字段，显示成空白或错乱。缺省为空表示用内置样例。 */
    previewRaw?: string;
};

const STORAGE_KEY = "ai_phone_chat_status_region_v1";

/** 配置被外部改写（小卷工具）后广播，已打开的聊天信息页据此刷新，
 *  否则面板的状态只在挂载时初始化一次，会停在旧值——写了但前台看不见。 */
export const STATUS_REGION_UPDATED_EVENT = "chat-status-region-updated";
registerKvMigration(STORAGE_KEY);

/** 状态栏方案库在 css-scheme-storage 里的 target 键（负载=契约+渲染+示例数据 JSON） */
export const STATUS_REGION_SCHEME_TARGET = "chat_status_region";

export const STATUS_REGION_SECTION_MACRO = "{{statusRegionSection}}";
export const STATUS_REGION_EXAMPLE_MACRO = "{{statusRegionExampleLine}}";
export const STATUS_REGION_COMPOSITION_MACRO = "{{statusRegionComposition}}";
export const STATUS_REGION_FULL_EXAMPLE_MACRO = "{{statusRegionFullExample}}";

/** 原「## 状态数值」+「## 内心想法」章节原文——native 挡解析值，必须与历史版本逐字一致。
 *  状态数值也归入状态区：关闭原生后 [好感度:X] 等标签一并从提示词移除（好感度等会话状态随之停更）。 */
export const NATIVE_STATUS_REGION_SECTION = [
    "## Nilai Status",
    "[Logika] Berdasarkan status saat ini {{state}}, naikkan atau turunkan secara real-time sesuai fluktuasi emosi dalam dialog ronde ini (rentang 0-100).",
    "[Format] [Afinitas:X][Keinginan Memiliki:X][Nilai Kecemasan:X]",
    "[Contoh] [Afinitas:85][Keinginan Memiliki:60][Nilai Kecemasan:45]",
    "",
    "## Pikiran Batin",
    "[Logika] Mencerminkan aktivitas psikologis nyata, subteks, atau fluktuasi emosi karakter sebelum membalas.",
    "[Format] [Batin]Isi subteks batin di sini[/Batin]",
].join("\n");

/** 群聊「### 状态值与内心」章节原文——群聊 native 挡的解析值，必须与历史版本逐字一致。
 *  与单聊那份不同：群聊要求每个发言角色在自己的 [角色名]: 块内各输出一份，且互不混用。 */
export const NATIVE_STATUS_REGION_SECTION_GROUP = [
    "### Nilai Status dan Batin",
    "【Format】",
    "Setiap karakter yang berbicara di ronde ini harus terlebih dahulu mengeluarkan nilai status dan pikiran batin mereka, dan harus ditempatkan di blok [Nama Karakter]: yang sama untuk karakter tersebut.",
    "Blok karakter yang sama hanya menulis awalan [Nama Karakter]: sekali; jangan memisah nilai status/batin secara terpisah menjadi blok karakter, dan jangan ulangi [Nama Karakter]: sebelum isi teks.",
    "[Nama Karakter]: [Afinitas:X][Keinginan Memiliki:X][Nilai Kecemasan:X]",
    "[Batin] Pikiran asli yang tidak diucapkan karakter ini pada saat ini [/Batin]",
    "Isi pesan",
    "【Aturan】",
    "- Nilai status mewarisi current_state dari karakter <member> tersebut, dan diperbarui berdasarkan interaksi obrolan grup ronde ini.",
    "- Nilai status karakter yang berbeda tidak dicampur; siapa pun yang berbicara, hanya keluarkan status dan batin mereka sendiri.",
    "- Karakter yang tidak berbicara tidak perlu mengeluarkan status atau batin.",
    "- Karakter yang sama hanya perlu mengeluarkan satu nilai status dan satu batin dalam ronde yang sama, pesan selanjutnya dapat dipisahkan dengan baris kosong.",
].join("\n");

/** 主动消息类条目里的静默输出格式原文（静默行+状态值行+内心行整块归宏） */
export const NATIVE_STATUS_REGION_EXAMPLE_LINE = [
    "Jika memutuskan untuk diam, keluarkan dalam format berikut:",
    "[Afinitas:X][Keinginan Memiliki:X][Kecemasan:X]",
    "[Batin] Semua pikiran batinmu ditulis di sini. [/Batin]",
].join("\n");

/** 文字聊天模式开头的【输出构成】行原文 */
export const NATIVE_STATUS_REGION_COMPOSITION =
    "[Komposisi Output] Format output terdiri dari empat bagian: nilai status, pikiran batin, pesan obrolan, aksi media kaya (opsional).";

/** 「## 完整示例」里的状态值+内心两行原文 */
export const NATIVE_STATUS_REGION_FULL_EXAMPLE = [
    "[Afinitas:72][Keinginan Memiliki:25][Kecemasan:15]",
    "[Batin] Menunggu {{user}} sepanjang malam, balasannya sangat dingin, hatinya agak sesak. [/Batin]",
].join("\n");

export const DEFAULT_STATUS_REGION_CONFIG: StatusRegionConfig = {
    mode: "native",
    contract: "",
    renderHtml: "",
    previewRaw: "",
};

function loadAll(): Record<string, StatusRegionConfig> {
    if (typeof window === "undefined") return {};
    try {
        const parsed = JSON.parse(kvGet(STORAGE_KEY) || "{}") as unknown;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed as Record<string, StatusRegionConfig>
            : {};
    } catch {
        return {};
    }
}

export function getStatusRegionConfig(sessionId: string): StatusRegionConfig {
    const raw = loadAll()[sessionId];
    if (!raw || typeof raw !== "object") return { ...DEFAULT_STATUS_REGION_CONFIG };
    const mode = raw.mode === "off" || raw.mode === "custom" ? raw.mode : "native";
    return {
        mode,
        contract: typeof raw.contract === "string" ? raw.contract : "",
        renderHtml: typeof raw.renderHtml === "string" ? raw.renderHtml : "",
        previewRaw: typeof raw.previewRaw === "string" ? raw.previewRaw : "",
    };
}

export function saveStatusRegionConfig(sessionId: string, config: StatusRegionConfig): void {
    if (typeof window === "undefined") return;
    const all = loadAll();
    if (config.mode === "native" && !config.contract.trim() && !config.renderHtml.trim()) {
        delete all[sessionId];
    } else {
        all[sessionId] = config;
    }
    kvSet(STORAGE_KEY, JSON.stringify(all));
}

/** custom 是否真正生效（契约与渲染都要有内容，缺一回退 native 行为） */
export function isCustomStatusRegionActive(config: StatusRegionConfig): boolean {
    return config.mode === "custom" && !!config.contract.trim() && !!config.renderHtml.trim();
}

/** {{statusRegionSection}} 的解析值。
 *  variant=group 时用群聊那份 native 原文；custom 挡额外补一条"每个发言角色各出一份"的群规则，
 *  否则模型会只在整轮输出里给一个状态栏。 */
export function resolveStatusRegionSection(
    config: StatusRegionConfig,
    variant: StatusRegionVariant = "single",
): string {
    if (config.mode === "off") return "";
    if (isCustomStatusRegionActive(config)) {
        // 契约即「## 状态栏」章节的整个正文（含【逻辑】【格式】与 [状态栏] 包裹要求），不再套固定信封
        const body = "## Bilah Status\n" + config.contract.trim();
        if (variant !== "group") return body;
        return [
            body,
            "",
            "[Suplemen Obrolan Grup] Setiap karakter yang berbicara pada ronde ini harus mengeluarkan satu salinan sesuai kontrak di atas di dalam blok [Nama Karakter]: mereka dan sebelum teks isi",
            "[Bilateral Status]...[/Bilateral Status]; data dari karakter yang berbeda tidak dicampur, karakter yang tidak berbicara tidak mengeluarkannya.",
            "Di bawah ini jika ada [Contoh Lengkap], di mana setiap baris [Afinitas:X][Keinginan Memiliki:X][Kecemasan:X] dan [Batin]...[/Batin] dari setiap karakter",
            "Semuanya digantikan oleh [Bilah Status]...[/Bilah Status] dari kontrak ini.",
        ].join("\n");
    }
    return variant === "group" ? NATIVE_STATUS_REGION_SECTION_GROUP : NATIVE_STATUS_REGION_SECTION;
}

/** {{statusRegionExampleLine}} 的解析值（主动消息类条目的静默输出格式块） */
export function resolveStatusRegionExampleLine(config: StatusRegionConfig): string {
    if (config.mode === "off") return "Jika memutuskan untuk diam, jangan keluarkan konten apa pun.";
    if (isCustomStatusRegionActive(config)) {
        return "Jika memutuskan untuk diam, keluarkan dalam format berikut:\n[Bilah Status] (Keluaran sesuai kontrak bilah status) [/Bilah Status]";
    }
    return NATIVE_STATUS_REGION_EXAMPLE_LINE;
}

/** {{statusRegionComposition}} 的解析值（文字聊天模式的【输出构成】行） */
export function resolveStatusRegionComposition(config: StatusRegionConfig): string {
    if (config.mode === "off") return "[Komposisi Output] Format output terdiri dari dua bagian: pesan obrolan, aksi media kaya (opsional).";
    if (isCustomStatusRegionActive(config)) {
        return "[Komposisi Output] Format output terdiri dari tiga bagian: bilah status, pesan obrolan, aksi media kaya (opsional).";
    }
    return NATIVE_STATUS_REGION_COMPOSITION;
}

/** {{statusRegionFullExample}} 的解析值（「## 完整示例」里的状态值+内心行） */
export function resolveStatusRegionFullExample(config: StatusRegionConfig): string {
    if (config.mode === "off") return "";
    if (isCustomStatusRegionActive(config)) return "[Bilah Status] (Keluaran sesuai kontrak bilah status) [/Bilah Status]";
    return NATIVE_STATUS_REGION_FULL_EXAMPLE;
}

/** 预设是否声明了状态区宏（聊天信息页自定义入口的可用性判定） */
export function presetSupportsStatusRegion(presetPromptTexts: string[]): boolean {
    return presetPromptTexts.some(text => text.includes(STATUS_REGION_SECTION_MACRO));
}
