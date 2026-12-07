import type { Prompt } from "./settings-types";
import { CONTENT_APP_LABELS } from "./settings-types";
import {
    CHECKPHONE_TAG_PROFILES,
    getCheckPhonePromptSecondaryTagLabel,
} from "./checkphone-config";

const EXTRA_TAG_LABELS: Record<string, string> = {
    adventure: "Petualangan",
    add_friend: "Tambah Teman",
    dwelling: "Tempat Peristirahatan",
    offline: "Offline",
    followup: "Kirim Susulan",
    timed_wake: "Inisiatif Nanti",
    period_care: "Perhatian Menstruasi",
    text: "Teks",
    voice: "Suara",
    video: "Video",
    post: "Posting",
    generate: "menghasilkan",
    comment: "Komentar",
    reply: "membalas",
    npc: "Interaksi NPC",
    npc_reply: "Balasan NPC",
    layout: "Tata Letak",
    full: "Lengkap",
    items: "Item",
    entries: "Pembuatan Buku Harian",
    explore: "Eksplorasi",
    annotate: "Tanda",
    discuss: "Diskusi",
    activity: "Jelajahi dan Berinteraksi dengan Karakter",
    reaction: "Reaksi Catatan Pengguna",
    mention: "Balasan @Penyebutan",
    manifest: "Daftar",
    notes: "Catatan",
    notewall: "Dinding memo",
    notewall_reply: "Balasan Dinding Catatan",
    interview_magazine: "Wawancara",
    cocreate: "Kreasi bersama",
    action: "Aksi",
    tool: "alat",
    host: "Pemandu Acara",
    answer: "Jawaban Karakter",
    article: "Buat Majalah",
    archive: "Akhiri bab",
    write: "Pembuatan Teks Utama",
};

export type TagProfile = {
    id: string;
    label: string;
    tags: string[];
};

export type TagMinorProfile = TagProfile;

export type TagGroupProfile = {
    id: string;
    label: string;
    tags: string[];
    minors: TagMinorProfile[];
};

const commonMinor = (majorId: string, tags: string[]): TagMinorProfile => ({
    id: `${majorId}_common`,
    label: "Umum",
    tags,
});

const profile = (majorId: string, minorId: string, minorLabel: string, tags: string[]): TagMinorProfile => ({
    id: `${majorId}_${minorId}`,
    label: minorLabel,
    tags,
});

export const CONTENT_SCOPE_TAG_GROUPS: TagGroupProfile[] = [
    {
        id: "universal",
        label: "Umum",
        tags: [],
        minors: [{ id: "universal_common", label: "Umum", tags: [] }],
    },
    {
        id: "chat",
        label: "mengobrol",
        tags: ["chat"],
        minors: [
            commonMinor("chat", ["chat"]),
            profile("chat", "text", "Teks", ["chat", "text"]),
            profile("chat", "voice", "Suara", ["chat", "voice"]),
            profile("chat", "video", "Video", ["chat", "video"]),
            profile("chat", "offline", "Offline", ["chat", "offline"]),
            profile("chat", "followup", "Kirim Susulan", ["chat", "followup"]),
            profile("chat", "timed_wake", "Inisiatif Nanti", ["chat", "timed_wake"]),
            profile("chat", "period_care", "Perhatian Menstruasi", ["chat", "period_care"]),
        ],
    },
    {
        id: "moments",
        label: "Momen",
        tags: ["moments"],
        minors: [
            commonMinor("moments", ["moments"]),
            profile("moments", "post", "Posting", ["moments", "post"]),
            profile("moments", "comment", "Komentar", ["moments", "comment"]),
            profile("moments", "reply", "membalas", ["moments", "reply"]),
            profile("moments", "npc", "Interaksi NPC", ["moments", "npc"]),
            profile("moments", "npc_reply", "Balasan NPC", ["moments", "npc_reply"]),
        ],
    },
    {
        id: "group_chat",
        label: "obrolan grup",
        tags: ["group_chat"],
        minors: [
            commonMinor("group_chat", ["group_chat"]),
            profile("group_chat", "text", "Teks", ["group_chat", "text"]),
            profile("group_chat", "offline", "Offline", ["group_chat", "offline"]),
        ],
    },
    {
        id: "diary",
        label: "Catatan",
        tags: ["diary"],
        minors: [
            commonMinor("diary", ["diary"]),
            profile("diary", "entries", "Pembuatan Buku Harian", ["diary", "entries"]),
            profile("diary", "notewall", "Pembuatan Dinding Catatan", ["diary", "notewall"]),
            profile("diary", "notewall_reply", "Balasan Dinding Catatan", ["diary", "notewall_reply"]),
        ],
    },
    {
        id: "xiaohongshu",
        label: "Xiaohongshu",
        tags: ["xiaohongshu"],
        minors: [
            commonMinor("xiaohongshu", ["xiaohongshu"]),
            profile("xiaohongshu", "activity", "Jelajahi dan Berinteraksi dengan Karakter", ["xiaohongshu", "activity"]),
            profile("xiaohongshu", "reaction", "Reaksi Catatan Pengguna", ["xiaohongshu", "reaction"]),
            profile("xiaohongshu", "comment", "Balasan Komentar", ["xiaohongshu", "comment"]),
            profile("xiaohongshu", "mention", "Balasan @Penyebutan", ["xiaohongshu", "mention"]),
        ],
    },
    { id: "story", label: "Cerita", tags: ["story"], minors: [commonMinor("story", ["story"])] },
    { id: "vn", label: "Gulungan", tags: ["vn"], minors: [commonMinor("vn", ["vn"])] },
    { id: "calendar", label: "Kalender", tags: ["calendar"], minors: [commonMinor("calendar", ["calendar"])] },
    { id: "adventure", label: "Petualangan", tags: ["adventure"], minors: [commonMinor("adventure", ["adventure"])] },
    { id: "game", label: "Game", tags: ["game"], minors: [commonMinor("game", ["game"])] },
    { id: "add_friend", label: "Tambah Teman", tags: ["add_friend"], minors: [commonMinor("add_friend", ["add_friend"])] },
    {
        id: "checkphone",
        label: "Periksa ponsel",
        tags: ["checkphone"],
        minors: CHECKPHONE_TAG_PROFILES.map((item) => ({
            id: item.id,
            label: item.tags.length > 1 ? resolveContentTagLabel(item.tags[1]) : "Umum",
            tags: item.tags,
        })),
    },
    {
        id: "dwelling",
        label: "Tempat Peristirahatan",
        tags: ["dwelling"],
        minors: [
            commonMinor("dwelling", ["dwelling"]),
            profile("dwelling", "full", "Tata Letak Lengkap", ["dwelling", "full"]),
            profile("dwelling", "items", "Tata Letak Item", ["dwelling", "items"]),
            profile("dwelling", "explore", "Eksplorasi", ["dwelling", "explore"]),
        ],
    },
    {
        id: "reading",
        label: "Baca",
        tags: ["reading"],
        minors: [
            commonMinor("reading", ["reading"]),
            profile("reading", "annotate", "Tanda", ["reading", "annotate"]),
            profile("reading", "discuss", "Diskusi", ["reading", "discuss"]),
        ],
    },
    {
        id: "interview_magazine",
        label: "Wawancara",
        tags: ["interview_magazine"],
        minors: [
            commonMinor("interview_magazine", ["interview_magazine"]),
            profile("interview_magazine", "answer", "Jawaban Karakter", ["interview_magazine", "answer"]),
            profile("interview_magazine", "article", "Buat Majalah", ["interview_magazine", "article"]),
        ],
    },
    {
        id: "cocreate",
        label: "Kreasi bersama",
        tags: ["cocreate"],
        minors: [
            commonMinor("cocreate", ["cocreate"]),
            profile("cocreate", "write", "Pembuatan Teks Utama", ["cocreate", "write"]),
            profile("cocreate", "discuss", "Diskusi", ["cocreate", "discuss"]),
            profile("cocreate", "action", "Aksi yang Dapat Dieksekusi", ["cocreate", "action"]),
        ],
    },
];

export const CONTENT_SCOPE_TAG_PROFILES: TagProfile[] = [
    ...CONTENT_SCOPE_TAG_GROUPS.flatMap((group) => group.minors.map((minor) => ({
        id: minor.id,
        label: minor.tags.length === 0 ? "Umum (Semua Fitur)" : `${group.label}${minor.tags.length > 1 ? ` · ${minor.label}` : ""}`,
        tags: minor.tags,
    }))),
];

const LEGACY_TAG_MIGRATIONS = new Map<string, string[]>([
    [JSON.stringify(["chat", "chat-text"]), ["chat", "text"]],
    [JSON.stringify(["chat", "chat-voice"]), ["chat", "voice"]],
    [JSON.stringify(["chat", "chat-video"]), ["chat", "video"]],
    [JSON.stringify(["moments_npc"]), ["moments", "npc"]],
    [JSON.stringify(["Momen", "Balasan NPC"]), ["moments", "npc_reply"]],
    [JSON.stringify(["diary", "entries_generate"]), ["diary", "entries"]],
    [JSON.stringify(["diary", "notewall_generate"]), ["diary", "notewall"]],
    [JSON.stringify(["xiaohongshu", "character_activity"]), ["xiaohongshu", "activity"]],
    [JSON.stringify(["xiaohongshu", "user_post_reaction"]), ["xiaohongshu", "reaction"]],
    [JSON.stringify(["xiaohongshu", "comment_reply"]), ["xiaohongshu", "comment"]],
    [JSON.stringify(["xiaohongshu", "mention_reply"]), ["xiaohongshu", "mention"]],
    [JSON.stringify(["dwelling", "layout_full"]), ["dwelling", "full"]],
    [JSON.stringify(["dwelling", "layout_items"]), ["dwelling", "items"]],
    [JSON.stringify(["interview_magazine", "character_answer"]), ["interview_magazine", "answer"]],
]);

export function normalizePromptScopeTags(tags: unknown): string[] | undefined {
    const normalized = normalizeTags(tags);
    if (!normalized) return undefined;
    const migrated = LEGACY_TAG_MIGRATIONS.get(JSON.stringify(normalized));
    return migrated ? [...migrated] : normalized;
}

export function normalizeTags(tags: unknown): string[] | undefined {
    if (!Array.isArray(tags)) return undefined;
    const normalized = Array.from(
        new Set(
            tags
                .map((tag) => String(tag).trim())
                .filter(Boolean),
        ),
    );
    return normalized.length > 0 ? normalized : undefined;
}

export function areTagsEqual(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

export function resolveContentTagLabel(tag: string): string {
    return EXTRA_TAG_LABELS[tag]
        ?? getCheckPhonePromptSecondaryTagLabel(tag)
        ?? CONTENT_APP_LABELS[tag as keyof typeof CONTENT_APP_LABELS]
        ?? tag;
}

export function getPromptTags(prompt: Pick<Prompt, "tags" | "featureTag" | "followUpOnly">): string[] {
    const normalizedTags = normalizePromptScopeTags(prompt.tags);
    if (normalizedTags) return normalizedTags;
    const tags: string[] = [];
    if (prompt.featureTag) tags.push(prompt.featureTag);
    if (prompt.followUpOnly) tags.push("followup");
    return tags;
}

export function getTagProfileId(tags: string[], profiles: TagProfile[] = CONTENT_SCOPE_TAG_PROFILES): string {
    const matched = profiles.find((profile) => areTagsEqual(profile.tags, tags));
    return matched?.id ?? "__custom__";
}

export function getTagsLabel(tags: string[], profiles: TagProfile[] = CONTENT_SCOPE_TAG_PROFILES): string {
    if (tags.length === 0) return "Umum";
    const matched = profiles.find((profile) => areTagsEqual(profile.tags, tags));
    if (matched) return matched.label;
    return tags.map((tag) => resolveContentTagLabel(tag)).join(" · ");
}

export function matchesActiveTags(requiredTags: string[] | null | undefined, activeTags: string[]): boolean {
    if (!requiredTags || requiredTags.length === 0) return true;
    return requiredTags.every((tag) => activeTags.includes(tag));
}

export function filterTagScopedItems<T extends { tags?: string[] }>(items: T[], activeTags: string[]): T[] {
    return items.filter((item) => matchesActiveTags(item.tags, activeTags));
}

export function getActiveAppTags(
    appId: string,
    options?: { appTags?: string[]; followUpCount?: number },
): string[] {
    if (options?.appTags) return [...options.appTags];
    return [appId, ...((options?.followUpCount ?? 0) > 0 ? ["followup"] : [])];
}
