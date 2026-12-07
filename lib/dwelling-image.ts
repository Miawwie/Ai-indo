import type { DwellingRoom } from "./dwelling-storage";
import { loadDwellingImageEnabled } from "./dwelling-storage";
import { loadImageGenerationSettings } from "./settings-storage";
import { generateImageFromConfiguredApi } from "./image-generation-service";

// ── Availability ──────────────────────────────

export type DwellingImageAvailability = {
    /** 全局生图配置齐全且已开启 */
    configured: boolean;
    /** 栖所独立生图开关 */
    dwellingEnabled: boolean;
    /** 二者同时满足才真正生图 */
    available: boolean;
};

export function getDwellingImageAvailability(): DwellingImageAvailability {
    const s = loadImageGenerationSettings();
    const configured = Boolean(s.enabled && s.apiKey.trim() && s.baseUrl.trim() && s.model.trim());
    const dwellingEnabled = loadDwellingImageEnabled();
    return { configured, dwellingEnabled, available: configured && dwellingEnabled };
}

// ── Room image generation ─────────────────────

/** 统一风格后缀：保证各房间图色调一致、匹配栖所暗色 UI */
const DWELLING_IMAGE_STYLE_SUFFIX =
    "Fotografi interior sinematik, bidikan sudut lebar ke seluruh ruangan, cahaya redup low-key, lapisan cahaya dan bayangan yang kaya, suasana tenang dan berkelas, komposisi sederhana dan bersih, tidak ada orang, hewan, atau teks dalam gambar, detail tekstur asli";

function buildRoomImagePrompt(room: DwellingRoom): string {
    const labels = (room.furniture || []).map(f => f.label).filter(Boolean);
    const base = room.imagePrompt?.trim()
        || `${room.name} adalah pemandangan interior, ${labels.join("、")} didistribusikan secara alami di dalam bingkai`;
    const mustLine = labels.length
        ? `Furnitur berikut harus muncul secara bersamaan di dalam bingkai, semuanya wajib: ${labels.join("、")} ; gunakan sudut pandang lebar yang dapat melihat seluruh ruangan, dilarang mengambil bidikan close-up dari bagian furnitur tertentu saja.`
        : "";
    const details = (room.furniture || [])
        .map(f => {
            const names = (f.items || []).map(i => i.name).filter(Boolean).slice(0, 3);
            return names.length ? `${f.label} di atas ${names.join("、")}` : "";
        })
        .filter(Boolean)
        .join("；");
    const detailLine = details
        ? `Referensi detail gambar (pilih presentasi alami dengan rasa visual, objek kecil hanya perlu disarankan secara samar, jangan munculkan teks, huruf, atau angka yang dapat dibaca di dalam gambar): ${details}。`
        : "";
    return `${base}。${mustLine}${detailLine}${DWELLING_IMAGE_STYLE_SUFFIX}`;
}

export type DwellingRoomImageResult = { assetId: string | null; error?: string };

const inflightByRoom = new Map<string, Promise<DwellingRoomImageResult>>();

function roomKey(characterId: string, roomId: string) { return `${characterId}_${roomId}`; }

export function isDwellingRoomImageGenerating(characterId: string, roomId: string): boolean {
    return inflightByRoom.has(roomKey(characterId, roomId));
}

/** 生图请求硬超时兜底：网络切换/切后台可能让请求永远挂起（用户随时可手动停止） */
const ROOM_IMAGE_TIMEOUT_MS = 600_000;

/** 用户主动停止时的错误标记（UI 据此显示"已停止"而非"失败"） */
export const DWELLING_IMAGE_CANCELED_ERROR = "Pembuatan dihentikan";

const inflightControllers = new Map<string, { controller: AbortController; userCanceled: boolean }>();

/** 手动停止某个房间的生图请求 */
export function cancelDwellingRoomImage(characterId: string, roomId: string): void {
    const entry = inflightControllers.get(roomKey(characterId, roomId));
    if (entry) {
        entry.userCanceled = true;
        entry.controller.abort();
    }
}

/**
 * 为房间生成主视觉图。图像 blob 由 generateImageFromConfiguredApi 存入媒体库，
 * 返回 mediaRef（assetId）；把它写回布局并保存由调用方负责。
 * 同一房间的并发调用会合并到同一次请求。
 */
export async function generateDwellingRoomImage(
    characterId: string,
    room: DwellingRoom,
): Promise<DwellingRoomImageResult> {
    const key = roomKey(characterId, room.id);
    const existing = inflightByRoom.get(key);
    if (existing) return existing;

    const run = (async (): Promise<DwellingRoomImageResult> => {
        const controller = new AbortController();
        const entry = { controller, userCanceled: false };
        inflightControllers.set(key, entry);
        const timer = setTimeout(() => controller.abort(), ROOM_IMAGE_TIMEOUT_MS);
        try {
            const availability = getDwellingImageAvailability();
            if (!availability.available) return { assetId: null, error: "Pembuatan gambar dinonaktifkan" };
            const result = await generateImageFromConfiguredApi({
                description: buildRoomImagePrompt(room),
                signal: controller.signal,
            });
            if (!result) return { assetId: null, error: "Pembuatan gambar belum dikonfigurasi atau dinonaktifkan" };
            return { assetId: result.mediaRef };
        } catch (e) {
            if (controller.signal.aborted) {
                return { assetId: null, error: entry.userCanceled ? DWELLING_IMAGE_CANCELED_ERROR : "Waktu pembuatan habis, silakan coba lagi" };
            }
            const msg = e instanceof Error ? e.message : "Pembuatan gagal";
            return { assetId: null, error: msg };
        } finally {
            clearTimeout(timer);
            inflightByRoom.delete(key);
            inflightControllers.delete(key);
        }
    })();

    inflightByRoom.set(key, run);
    return run;
}
