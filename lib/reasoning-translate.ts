/**
 * 思维链翻译：调用绑定的「思维链翻译 API」（未设置时回退全局默认 API）
 * 把思考过程文本翻译成简体中文。带内存级缓存，避免重复请求计费。
 */
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";

const TRANSLATE_INSTRUCTION = [
    "Kamu adalah seorang penerjemah profesional. Terjemahkan teks dalam 【Konten yang Akan Diterjemahkan】 berikut secara setia ke dalam Bahasa Indonesia yang natural dan idiomatis.",
    "",
    "Aturan Besi (paling penting, pelanggaran berarti gagal):",
    "- Ini adalah \"terjemahan\", bukan \"penulisan ulang\", \"penulisan lanjutan\", atau \"pertunjukan\". Terjemahkan persis seperti arti aslinya, kalimat demi kalimat.",
    "- Konten yang akan diterjemahkan sering kali merupakan proses pemikiran analitis AI (misalnya \"Pengguna mengirim gambar, saya harus merespons secara natural...\"). Kamu harus menerjemahkan analisis ini secara apa adanya, dilarang keras mengubahnya menjadi dialog karakter atau monolog batin, dilarang keras menambahkan emosi, tindakan, ekspresi, kata penegas, atau dialog yang tidak ada di teks asli (seperti \"terekek\", \"memiringkan kepala\", \"sayang\", dll. yang tidak tertulis di aslinya tidak boleh ditambahkan).",
    "- Hanya keluarkan terjemahannya saja, jangan mengulang persyaratan di atas, jangan mengurangi, jangan memperluas, jangan berasumsi sendiri, jangan menjelaskan, jangan berkomentar.",
    "",
    "Persyaratan Ekspresi:",
    "- Gunakan bahasa yang natural, hindari nuansa terjemahan yang kaku (struktur kalimat kebarat-baratan), tetapi jangan menyimpang, menambah, atau mengurangi arti asli demi \"agar terdengar natural\".",
    "- Nama orang, sebutan, dan nama proper tetap menggunakan terjemahan asli atau yang sudah ada dalam konteks, jangan membuat nama terjemahan baru.",
    "- Pertahankan struktur paragraf dan format Markdown aslinya (tebal, daftar, dll.).",
].join("\n");

/** 把指令和原文合并成一条 user 消息：有些模型对 system 服从度低，内联更可靠 */
function buildTranslateUserMessage(text: string): string {
    return `${TRANSLATE_INSTRUCTION} \n\n【Konten yang Akan Diterjemahkan】\n"""\n ${text}\n"""`;
}

const cache = new Map<string, string>();
const CACHE_MAX = 50;

export async function translateReasoningText(
    text: string,
    options?: { signal?: AbortSignal },
): Promise<{ content?: string; error?: string }> {
    const trimmed = (text || "").trim();
    if (!trimmed) return { error: "Tidak ada konten yang dapat diterjemahkan" };

    const cached = cache.get(trimmed);
    if (cached) return { content: cached };

    const apiConfig = resolveAuxiliaryApiConfig("reasoningTranslateApiConfigId");
    if (!apiConfig) {
        return { error: "Harap atur API terjemahan chain of thought di Pengaturan → Konfigurasi Pengikatan → API Bantuan terlebih dahulu (atau atur API default global)" };
    }

    // 默认 90 秒超时，避免请求挂死导致调用方一直处于「翻译中」状态
    const controller = options?.signal ? null : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), 90_000) : null;
    try {
        const result = await simpleLLMCall(apiConfig, [
            { role: "user", content: buildTranslateUserMessage(trimmed) },
        ], { temperature: 0.2, signal: options?.signal ?? controller?.signal });

        if (!result.content?.trim()) {
            return { error: result.error || "Terjemahan gagal, coba lagi" };
        }

        if (cache.size >= CACHE_MAX) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(trimmed, result.content.trim());
        return { content: result.content.trim() };
    } catch (e) {
        if (controller?.signal.aborted) return { error: "Terjemahan waktu habis, silakan coba lagi" };
        return { error: e instanceof Error ? e.message : "Terjemahan gagal, coba lagi" };
    } finally {
        if (timer) clearTimeout(timer);
    }
}
