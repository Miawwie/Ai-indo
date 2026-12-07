export type MusicChatSharePayload = {
    type: "music";
    title: string;
    artist: string;
};

export type XiaohongshuNoteChatSharePayload = {
    type: "xiaohongshu_note";
    authorName: string;
    title: string;
    body: string;
    description?: string;
    noteType: "post" | "video";
    tags?: string[];
    imageAssetId?: string;
    coverIcon?: string;
    tone?: string;
};

export type ChatSharePayload = MusicChatSharePayload | XiaohongshuNoteChatSharePayload;

function compactShareText(value: string | undefined, fallback: string): string {
    const text = (value || "").replace(/\s+/g, " ").trim();
    return text || fallback;
}

export function formatXiaohongshuShareForPrompt(input: {
    author?: string;
    title?: string;
    body?: string;
    description?: string;
}): string {
    const author = compactShareText(input.author, "Penulis tidak dikenal");
    const title = compactShareText(input.title, "Tanpa judul");
    const body = compactShareText(input.body, "Tanpa konten isi");
    const description = compactShareText(input.description, "");
    return `membagikan sebuah postingan Xiaohongshu, penulis: ${author} , judul: ${title} , isi: ${body} , deskripsi gambar/video: ${description || "Tidak ada"}`;
}
