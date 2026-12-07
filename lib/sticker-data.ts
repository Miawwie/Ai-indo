/**
 * Built-in sticker pack data.
 * Each sticker has a name (for AI matching via [表情:name]) and a URL.
 * Built-in packs use emoji as the default display; stickerUrl can point to
 * packaged image assets when a pack provides dedicated files.
 */

import { loadCustomStickers } from "./custom-sticker-storage";

export interface StickerItem {
    name: string;
    emoji: string;     // fallback emoji display
    stickerUrl?: string; // real sticker image path (optional)
}

export const STICKER_PACKS: { name: string; stickers: StickerItem[] }[] = [
    {
        name: "Emotikon klasik",
        stickers: [
            { name: "Menutup muka", emoji: "🤦" },
            { name: "Tertawa diam-diam", emoji: "🤭" },
            { name: "Menangis", emoji: "😭" },
            { name: "Malu", emoji: "😊" },
            { name: "Melamun", emoji: "😶" },
            { name: "Bangga", emoji: "😏" },
            { name: "Keringat", emoji: "😅" },
            { name: "Sayang", emoji: "😘" },
            { name: "Cinta", emoji: "❤️" },
            { name: "Hata", emoji: "💔" },
            { name: "Peluk", emoji: "🤗" },
            { name: "Hela nafas", emoji: "😮‍💨" },
            { name: "Sedih", emoji: "🥺" },
            { name: "Hehehe", emoji: "😁" },
            { name: "Semangat", emoji: "💪" },
            { name: "OK", emoji: "👌" },
            { name: "Hati", emoji: "🫰" },
            { name: "Tepuk tangan", emoji: "👏" },
            { name: "Kepalan", emoji: "✊" },
            { name: "Mawar", emoji: "🌹" },
            { name: "Sampai jumpa", emoji: "👋" },
            { name: "Matahari", emoji: "☀️" },
            { name: "Bulan", emoji: "🌙" },
            { name: "Kue", emoji: "🎂" },
            { name: "Hadiah", emoji: "🎁" },
            { name: "Kopi", emoji: "☕" },
            { name: "Bir", emoji: "🍺" },
            { name: "Perayaan", emoji: "🎉" },
            { name: "Api", emoji: "🔥" },
            { name: "Petir", emoji: "⚡" },
            { name: "Berpikir", emoji: "🤔" },
            { name: "Senyum", emoji: "😊" },
            { name: "Tertawa nangis", emoji: "😂" },
            { name: "Senyum nakal", emoji: "😈" },
            { name: "Putar mata", emoji: "🙄" },
            { name: "Bisu", emoji: "😑" },
            { name: "Marah", emoji: "😤" },
            { name: "Terkejut", emoji: "😲" },
            { name: "Takut", emoji: "😨" },
            { name: "Cemberut", emoji: "😒" },
            { name: "Genit", emoji: "😍" },
            { name: "Pamer gigi", emoji: "😬" },
            { name: "Julur lidah", emoji: "😛" },
            { name: "Canggung", emoji: "😓" },
            { name: "Tidur", emoji: "😴" },
            { name: "Keren", emoji: "😎" },
            { name: "Sial", emoji: "😩" },
            { name: "Muntah", emoji: "🤮" },
            { name: "Nakal", emoji: "😜" },
            { name: "Tertawa lebar", emoji: "😆" },
            { name: "Sedih", emoji: "😢" },
            { name: "Kebingungan", emoji: "❓" },
            { name: "Ssst", emoji: "🤫" },
            { name: "Pusing", emoji: "😵" },
            { name: "Berjuang", emoji: "💪" },
            { name: "Kasihan", emoji: "🥹" },
            { name: "Kuat", emoji: "👍" },
            { name: "Lemah", emoji: "👎" },
            { name: "Jabat tangan", emoji: "🤝" },
            { name: "Menang", emoji: "✌️" },
            { name: "Kepalkan tangan", emoji: "🙏" },
            { name: "Menggoda", emoji: "😏" },
            { name: "Bibir", emoji: "💋" },
            { name: "Semangka", emoji: "🍉" },
            { name: "Nasi", emoji: "🍚" },
            { name: "Kepala babi", emoji: "🐷" },
            { name: "Anjing", emoji: "🐶" },
            { name: "Kucing", emoji: "🐱" },
            { name: "Tengkorak", emoji: "💀" },
            { name: "Hantu", emoji: "👻" },
        ],
    },
];

/**
 * Find a sticker by name (for AI [表情:name] matching).
 * Returns the emoji fallback if no real stickerUrl.
 */
export function findStickerByName(name: string): StickerItem | undefined {
    for (const pack of STICKER_PACKS) {
        const found = pack.stickers.find(s => s.name === name);
        if (found) return found;
    }
    return undefined;
}

/**
 * 校验表情包名称是否可用：内置表情或任一给定角色的自定义表情包中存在该名称。
 * 用于「丢弃角色输出的无效表情包」开关。
 */
export function isKnownStickerLabel(label: string, characterIds: (string | undefined)[]): boolean {
    const name = (label || "").trim();
    if (!name) return false;
    if (findStickerByName(name)) return true;
    for (const cid of characterIds) {
        if (!cid) continue;
        if (loadCustomStickers(cid).some(s => (s.name || "").trim() === name)) return true;
    }
    return false;
}
