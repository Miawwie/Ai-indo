// lib/mixology/mascot-tools.ts
// 独家特调 · 小卷工具执行器：桌面助手直写酒柜与配方。
//
// 与酒柜界面同一套存储与规矩：官方出厂件与入柜导入的别人的作品不可修改，
// 导入的角色卡正文封存（工具也只回元信息）；删除刻意不提供——小卷只建不拆，
// 拆东西让用户自己在酒柜里做（那里有确认弹窗）。
// 每类材料的写作规格通过「读取制作说明」按需取（与人用的委托词同源派生），
// 这里只做字段校验：校验口径向导入器（transfer.ts）与编辑器看齐，报错给到能改的粒度。

import type { ToolResult } from "../tool-executor";
import {
    MIX_KIND_LABELS,
    MIX_SLOT_ORDER,
    createMixId,
    mixPanelLayoutSummary,
    normalizeMixPanelLayout,
    normalizeMixTags,
    type MixCharacterCard,
    type MixCondition,
    type MixFilterRule,
    type MixMaterial,
    type MixMaterialKind,
    type MixSlotEntry,
    type MixTicketVar,
    normalizeMixConnectorNames,
    normalizeMixDialogueButton,
    MIX_CONNECTOR_NAME_RE,
} from "./types";
import {
    MIX_CABINET_UPDATED_EVENT,
    getMixMaterial,
    isMixBuiltinId,
    listMixBuiltins,
    loadMixCabinet,
    loadMixRecipes,
    saveMixMaterial,
    saveMixRecipe,
    findMixConnector,
    loadMixConnectors,
    saveMixConnector,
    deleteMixConnector,
} from "./storage";
import { MIX_CONNECTOR_KEY_PLACEHOLDER, MIX_CONNECTOR_PRESETS, parseMixConnectorHeaders } from "./connectors";

import { buildMixCraftSpec } from "./crafting-guides";
import { isMixCardFreeform, MIX_CARD_FIELD_KEYS, normalizeMixCardProfile } from "./card-freeform";
import { normalizePartCondition } from "./hall-parts";

/** 写库成功后通知已打开的特调 App 重读列表，否则界面要等用户自己操作才刷新 */
function broadcastCabinetUpdated(): void {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(MIX_CABINET_UPDATED_EVENT));
}

/** 是否封存：与酒柜界面的 isSealedMaterial（mixology-shared.tsx）同一条规矩——
 *  只有「从酒材页拿来的别人的角色卡」藏正文。不从组件层 import，免得把 UI 拖进 lib。 */
function isSealed(material: MixMaterial): boolean {
    return Boolean(material.imported) && material.kind === "character";
}

const KIND_SET = new Set<string>(MIX_SLOT_ORDER);

function asKind(value: unknown): MixMaterialKind | null {
    return typeof value === "string" && KIND_SET.has(value) ? (value as MixMaterialKind) : null;
}

function text(value: unknown): string {
    return typeof value === "string" ? value : "";
}

/** 来源标注：官方出厂 / 入柜导入 / 自建 */
function originOf(material: MixMaterial): string {
    if (isMixBuiltinId(material.id)) return "Resmi";
    return material.imported ? "Impor (karya orang lain, tidak dapat dimodifikasi)" : "Buat sendiri";
}

// ── 列出酒柜 ─────────────────────────────────────────

export function mixToolListCabinet(args: Record<string, unknown>): ToolResult {
    const NAME = "Daftar Lemari Minuman";
    const kindArg = args.kind === undefined || args.kind === "" ? null : asKind(args.kind);
    if (args.kind !== undefined && args.kind !== "" && !kindArg) {
        return { name: NAME, success: false, error: `Jenis bahan tidak dikenal: ${String(args.kind)} . Opsional: ${MIX_SLOT_ORDER.join(" / ")}` };
    }
    const cabinet = loadMixCabinet().filter((m) => !kindArg || m.kind === kindArg);
    const builtins = (kindArg ? listMixBuiltins(kindArg) : listMixBuiltins()).slice();
    const lines: string[] = [];
    lines.push(`Total kabinet wine ${cabinet.length} Item ${kindArg ? `「${MIX_KIND_LABELS[kindArg]}」` : "bahan"} , komponen resmi pabrik ${builtins.length} buah.`);
    for (const m of [...cabinet].sort((a, b) => b.updatedAt - a.updatedAt)) {
        lines.push(`· [${m.id}] ${MIX_KIND_LABELS[m.kind]}「${m.name}」（${originOf(m)}）${m.hook ? ` — ${m.hook.slice(0, 40)}` : ""}`);
    }
    for (const m of builtins) {
        lines.push(`· [${m.id}] ${MIX_KIND_LABELS[m.kind]}「${m.name} " (Resmi)`);
    }
    const recipes = loadMixRecipes();
    if (!kindArg && recipes.length) {
        lines.push(`Resep yang ada ${recipes.length} gelas: ${recipes.map((r) => `「${r.name}」`).join("、")}`);
    }
    return { name: NAME, success: true, data: lines.join("\n") };
}

// ── 读取材料 ─────────────────────────────────────────

/** 按 id 或名字找材料；名字重名时列出候选让模型带 id 再来 */
function findMaterial(args: Record<string, unknown>): { ok?: MixMaterial; err?: string } {
    const id = text(args.id).trim();
    if (id) {
        const m = getMixMaterial(id);
        return m ? { ok: m } : { err: `Tidak ada bahan dengan id ${id} .` };
    }
    const name = text(args.name).trim();
    if (!name) return { err: "Harap kirimkan id atau name." };
    const all = [...loadMixCabinet(), ...listMixBuiltins()];
    const hits = all.filter((m) => m.name === name);
    if (hits.length === 0) return { err: `Tidak ada bahan bernama " ${name} " di kabinet wine. Anda dapat menggunakan "Lihat kabinet wine" untuk memeriksa.` };
    if (hits.length > 1) return { err: `Ya ${hits.length} bahan semuanya bernama " ${name}」：${hits.map((m) => `[${m.id}] ${MIX_KIND_LABELS[m.kind]}`).join("、")} . Harap sertakan id saat memanggil.` };
    return { ok: hits[0] };
}

function describeMaterial(material: MixMaterial): string {
    const lines: string[] = [];
    lines.push(`[${material.id}] ${MIX_KIND_LABELS[material.kind]}「${material.name}」（${originOf(material)}）`);
    if (material.hook) lines.push(`Pengantar singkat: ${material.hook}`);
    if (material.tags?.length) lines.push(`Label: ${material.tags.join("、")}`);
    const field = (label: string, value: string | undefined) => {
        if (value?.trim()) lines.push(`【${label}】\n${value}`);
    };
    switch (material.kind) {
        case "character": {
            const c = material as MixCharacterCard;
            if (isMixCardFreeform(c)) {
                // 一框式：两段正文原样给出（## 小节是作者自己排的），改它要用 profileText / worldText
                lines.push("Cara penulisan profil: Satu kotak (profileMode = freeform; untuk mengubah profil, kirimkan seluruh teks profileText / worldText)");
                field("Profil Karakter", c.profileText); field("Dunia & Alur Cerita", c.worldText);
            } else {
                field("Informasi Dasar", c.baseInfo); field("karakter", c.personality); field("Penampilan", c.appearance);
                field("Latar Belakang", c.background); field("Pandangan Dunia", c.worldview); field("Kognisi Awal", c.cognition);
                field("Hubungan & Identitas", c.relations); field("Alur Cerita Saat Ini", c.plot); field("Pengaturan Tambahan", c.extra);
            }
            c.openings.forEach((o, i) => field(`Dialog Pembuka ${i + 1}`, o));
            if (c.examples?.length) field("Contoh Dialog", c.examples.map((e) => `${e.role}：${e.text}`).join("\n"));
            field("Kanvas Pembuka", c.canvas);
            break;
        }
        case "persona":
            field("Nama Anda", material.userName); field("Persona Pengguna", material.content);
            break;
        case "ticket":
            field("kontrak ekspor", material.contract); field("Kode Render", material.renderHtml);
            field("Data Contoh Pratinjau", material.previewRaw);
            field("Riwayat Pengembalian", material.historyFeed === "all" ? "all (kembalikan semua putaran)" : material.historyFeed === "none" ? "none (tidak dikembalikan sama sekali)" : undefined);
            if (material.vars?.length) field("Variabel yang diingat", material.vars.map((v) => `${v.name}${v.initial ? `＝${v.initial}` : ""}`).join("、"));
            break;
        case "garnish":
            field("CSS Tampilan", material.css);
            break;
        case "encore":
            field("kontrak ekspor", material.contract); field("Kode Render", material.renderHtml ?? material.html);
            field("Data Contoh Pratinjau", material.previewRaw);
            field("Riwayat Pengembalian", material.historyFeed === "all" ? "all (kembalikan semua putaran)" : material.historyFeed === "none" ? "none (tidak dikembalikan sama sekali)" : undefined);
            break;
        case "filter":
            field("Aturan pembersihan", material.rules.map((r, i) => `${i + 1}. /${r.find}/ → ${r.replace || "(Hapus)"}（${r.mode === "display" ? "Hanya Tampilan" : "Masuk Konteks"}）`).join("\n"));
            break;
        case "mechanism":
            if (material.trusted) lines.push("Cara jalankan: Mode Trusted (trusted = true, kode dieksekusi langsung di halaman game, gunakan mix.slot / mix.on untuk mendaftarkan slot dan hook)");
            field(material.trusted ? "Kode" : "Logika kait (hook)", material.script); field("Kode antarmuka", material.panelHtml);
            field("Tata letak", material.layout ? mixPanelLayoutSummary(material.layout) : undefined);
            if (material.dialogueButton?.icon) field("Tombol Dialog", `${material.dialogueButton.icon}${material.dialogueButton.title ? ` ${material.dialogueButton.title}` : ""}`);
            if (material.connectors?.length) {
                field("Konektor yang diperlukan", material.connectors.map((n) => `${n}${findMixConnector(n) ? "(Telah dikonfigurasi di perangkat lokal pengguna)" : "(Belum dikonfigurasi di perangkat lokal, buat di \"Konektor\" pada rak minuman)"}`).join("\n"));
            }
            break;
        default:
            field(`${MIX_KIND_LABELS[material.kind]} Konten`, (material as { content?: string }).content);
    }
    return lines.join("\n");
}

export function mixToolReadMaterial(args: Record<string, unknown>): ToolResult {
    const NAME = "Baca Bahan";
    const r = findMaterial(args);
    if (!r.ok) return { name: NAME, success: false, error: r.err };
    if (isSealed(r.ok)) {
        return {
            name: NAME, success: true,
            data: `[${r.ok.id} \] Kartu peran " ${r.ok.name} " adalah karya orang lain yang dimasukkan ke rak dari halaman bahan minuman, teks isi disegel (aturan sama dengan antarmuka rak minuman), tidak dapat dibaca atau dimodifikasi. ${r.ok.hook ? `\nPengenalan singkat: ${r.ok.hook}` : ""}`,
        };
    }
    return { name: NAME, success: true, data: describeMaterial(r.ok) };
}

// ── 读取制作说明 ─────────────────────────────────────

export function mixToolReadCraftSpec(args: Record<string, unknown>): ToolResult {
    const NAME = "Baca Petunjuk Pembuatan";
    const kind = asKind(args.kind);
    if (!kind) return { name: NAME, success: false, error: `Harap teruskan jenis bahan kind. Opsional: ${MIX_SLOT_ORDER.join(" / ")}` };
    return { name: NAME, success: true, data: buildMixCraftSpec(kind) };
}

// ── 创建 / 更新材料 ──────────────────────────────────

type FieldSpec = { key: string; kinds: MixMaterialKind[] };
/** 各 kind 允许写入的正文字段（元信息 name/hook/tags 全类通用，单独处理） */
const CONTENT_FIELDS: FieldSpec[] = [
    { key: "content", kinds: ["persona", "preface", "base", "flavor", "glass", "strength", "checklist"] },
    // 序言可整套覆写各分段标题（对象 {base:"…",character:"…",…}，留空键用默认）
    { key: "sectionTitles", kinds: ["preface"] },
    { key: "userName", kinds: ["persona"] },
    { key: "baseInfo", kinds: ["character"] },
    { key: "personality", kinds: ["character"] },
    { key: "appearance", kinds: ["character"] },
    { key: "background", kinds: ["character"] },
    { key: "worldview", kinds: ["character"] },
    { key: "cognition", kinds: ["character"] },
    { key: "relations", kinds: ["character"] },
    { key: "plot", kinds: ["character"] },
    { key: "extra", kinds: ["character"] },
    // 一框式资料：profileMode="freeform" 时两段正文各一个字段，上面九个分框字段不再使用
    { key: "profileMode", kinds: ["character"] },
    { key: "profileText", kinds: ["character"] },
    { key: "worldText", kinds: ["character"] },
    { key: "canvas", kinds: ["character"] },
    { key: "openings", kinds: ["character"] },
    { key: "examples", kinds: ["character"] },
    { key: "contract", kinds: ["ticket", "encore"] },
    { key: "renderHtml", kinds: ["ticket", "encore"] },
    { key: "previewRaw", kinds: ["ticket", "encore"] },
    { key: "historyFeed", kinds: ["ticket", "encore"] },
    { key: "vars", kinds: ["ticket"] },
    { key: "css", kinds: ["garnish"] },
    { key: "rules", kinds: ["filter"] },
    { key: "script", kinds: ["mechanism"] },
    { key: "panelHtml", kinds: ["mechanism"] },
    { key: "layout", kinds: ["mechanism"] },
    // 界面要用的连接器名字（字符串数组）；mix.call 只放行声明过的
    { key: "connectors", kinds: ["mechanism"] },
    // 对白按钮（旧写法，仍认）：{icon, title}。新写法是界面代码里 window.mix.dialogueButton({icon,title}) 登记
    { key: "dialogueButton", kinds: ["mechanism"] },
    // 信任模式：代码直接在页面里跑（不进沙盒）
    { key: "trusted", kinds: ["mechanism"] },
];

function normalizeOpenings(value: unknown): string[] | { err: string } {
    if (!Array.isArray(value)) return { err: "openings harus berupa susunan string, setiap elemen adalah satu kalimat pembuka." };
    const list = value.filter((o): o is string => typeof o === "string" && Boolean(o.trim())).map((o) => o.trim());
    return list;
}

function normalizeExamples(value: unknown): { role: "user" | "char"; text: string }[] | { err: string } {
    if (!Array.isArray(value)) return { err: 'examples harus berupa array, elemen berbentuk {"role":"user"|"char","text":"…"}.' };
    const out: { role: "user" | "char"; text: string }[] = [];
    for (const item of value) {
        const role = (item as Record<string, unknown>)?.role;
        const t = (item as Record<string, unknown>)?.text;
        if ((role !== "user" && role !== "char") || typeof t !== "string" || !t.trim()) {
            return { err: 'Ada elemen tidak sah di examples: role hanya boleh "user" atau "char", text tidak boleh kosong.' };
        }
        out.push({ role, text: t.trim() });
    }
    return out;
}

function normalizeVars(value: unknown): MixTicketVar[] | { err: string } {
    if (!Array.isArray(value)) return { err: 'vars harus berupa array, elemen berbentuk {"name":"Afinitas","initial":"50"}.' };
    const out: MixTicketVar[] = [];
    for (const item of value) {
        const name = text((item as Record<string, unknown>)?.name).trim();
        if (!name) return { err: "Ada elemen yang kurang name di vars." };
        const initial = text((item as Record<string, unknown>)?.initial).trim();
        out.push(initial ? { name, initial } : { name });
    }
    return out;
}

function normalizeRules(value: unknown): MixFilterRule[] | { err: string } {
    if (!Array.isArray(value) || value.length === 0) return { err: 'rules harus berupa array tidak kosong, elemen berbentuk {"find":"…","replace":"…","mode":"display"|"context"}.' };
    const out: MixFilterRule[] = [];
    for (const [i, item] of value.entries()) {
        const record = item as Record<string, unknown>;
        const find = text(record?.find);
        const mode = record?.mode;
        if (!find.trim()) return { err: `Bab ${i + 1} aturan kurang find.` };
        if (mode !== "display" && mode !== "context") return { err: `Bab ${i + 1} mode aturan harus "display" (hanya tampil) atau "context" (masuk konteks).` };
        try {
            new RegExp(find, "g");
        } catch {
            return { err: `Bab ${i + 1} Kompilasi regex aturan gagal: ${find} (jangan sertakan delimiter garis miring atau backtick).` };
        }
        out.push({ find, replace: text(record?.replace), mode });
    }
    return out;
}

/** 把工具参数里的正文字段并进材料对象；返回错误信息或 null */
function applyContentFields(target: Record<string, unknown>, kind: MixMaterialKind, args: Record<string, unknown>): string | null {
    for (const spec of CONTENT_FIELDS) {
        if (args[spec.key] === undefined) continue;
        if (!spec.kinds.includes(kind)) {
            return `Kolom ${spec.key} Tidak termasuk ${MIX_KIND_LABELS[kind]} (Ini termasuk: ${spec.kinds.map((k) => MIX_KIND_LABELS[k]).join("/")}）。`;
        }
        switch (spec.key) {
            case "openings": {
                const r = normalizeOpenings(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.openings = r;
                break;
            }
            case "examples": {
                const r = normalizeExamples(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.examples = r;
                break;
            }
            case "vars": {
                const r = normalizeVars(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.vars = r;
                break;
            }
            case "rules": {
                const r = normalizeRules(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.rules = r;
                break;
            }
            case "layout": {
                const normalized = normalizeMixPanelLayout(args[spec.key]);
                if (!normalized) return 'layout harus berupa objek tata letak, seperti {"slot":"inputbar-left","icon":"🎲","autoHeight":true}.';
                target.layout = normalized;
                break;
            }
            case "trusted": {
                const v = args[spec.key];
                if (v !== true && v !== false) return "trusted hanya boleh true (Mode Trusted: kode berjalan langsung di halaman) atau false (Sandbox).";
                if (v) target.trusted = true; else delete target.trusted;
                break;
            }
            case "dialogueButton": {
                const raw = args[spec.key];
                if (raw === null || raw === "" || raw === false) { delete target.dialogueButton; break; }
                const button = normalizeMixDialogueButton(raw);
                if (!button) return 'dialogueButton harus {"icon":"🔊","title":"Bacakan kalimat ini"} (icon wajib, satu-dua emoji atau karakter tunggal); teruskan null untuk membatalkan.';
                target.dialogueButton = button;
                break;
            }
            case "connectors": {
                const names = normalizeMixConnectorNames(args[spec.key]);
                if (Array.isArray(args[spec.key]) && (args[spec.key] as unknown[]).length && !names.length) {
                    return "connectors harus berupa array nama, nama hanya boleh menggunakan huruf kecil, angka, -, _ (seperti [\"tts\"]).";
                }
                if (names.length) target.connectors = names;
                else delete target.connectors;
                break;
            }
            case "historyFeed": {
                const v = args[spec.key];
                if (v !== "latest" && v !== "all" && v !== "none") return 'historyFeed hanya boleh "latest" (hanya kirim balik ronde terbaru, default), "all" (kirim balik semua ronde) atau "none" (tidak kirim balik sama sekali).';
                if (v === "latest") delete target.historyFeed;
                else target.historyFeed = v;
                break;
            }
            case "profileMode": {
                const v = args[spec.key];
                if (v !== "form" && v !== "freeform") return 'profileMode hanya boleh "form" (isian terkotak, default) atau "freeform" (satu kotak: profil peran / teks isi dunia & plot).';
                target.profileMode = v;
                break;
            }
            default: {
                const value = args[spec.key];
                if (typeof value !== "string") return `Kolom ${spec.key} Harus berupa string.`;
                target[spec.key] = value;
            }
        }
    }
    if (kind === "character") {
        // 资料模式归一：传了整段正文而没说模式，就视为改用一框式；
        // 一框式的卡再传分框字段会被静默忽略，所以直接拒绝并指路。
        const gaveText = args.profileText !== undefined || args.worldText !== undefined;
        if (gaveText && args.profileMode === undefined && target.profileMode !== "freeform") target.profileMode = "freeform";
        const gaveFields = MIX_CARD_FIELD_KEYS.filter((key) => args[key] !== undefined);
        if (target.profileMode === "freeform" && gaveFields.length) {
            return `Data kartu ini berformat satu kotak, ${gaveFields.join("/")} Kolom terkotak ini tidak akan aktif. Ubah dan teruskan profileText (seluruh teks profil) / worldText (seluruh teks dunia & plot), atau teruskan profileMode:"form" untuk beralih kembali ke terkotak lalu ubah.`;
        }
        Object.assign(target, normalizeMixCardProfile(target as unknown as MixCharacterCard));
        for (const key of [...MIX_CARD_FIELD_KEYS, "profileMode", "profileText", "worldText"] as const) {
            if (target[key] === undefined) delete target[key];
        }
    }
    return null;
}

/** 封面来源校验：图床/远端 URL 或 dataURL，别的（本地路径、编造的短串）拒收 */
function normalizeCover(value: unknown): string | { err: string } {
    const cover = text(value).trim();
    if (/^https?:\/\//.test(cover) || cover.startsWith("data:image/")) return cover;
    return { err: "cover harus berupa alamat gambar http(s) (dapat menggunakan suite pemrosesan gambar untuk mengunggah ke server gambar) atau dataURL yang diawali dengan data:image/." };
}

/**
 * 质量提示：不拦保存，但把偏薄的地方点出来写进成功返回——
 * 使用指南要求小卷看到质量提示必须跟进补足，这是防偷懒的软引导侧。
 */
function qualityHints(material: Record<string, unknown>, kind: MixMaterialKind): string {
    if (kind === "ticket") {
        const contract = typeof material.contract === "string" ? material.contract.trim().length : 0;
        if (contract > 0 && contract < 300)
            return `\nTips Kualitas (disarankan menggunakan Perbarui Bahan untuk melengkapi):\n- Kontrak output hanya ${contract} karakter, tidak cukup untuk mendukung status bar yang hidup — seluruh kartu biasanya 6~10 item, item deskripsi wajib berupa kalimat lengkap dengan detail, dilengkapi satu atau dua subbagian teks panjang (lihat persyaratan volume informasi dalam instruksi pembuatan)`;
        return "";
    }
    if (kind === "encore") {
        const contract = typeof material.contract === "string" ? material.contract.trim().length : 0;
        if (contract > 0 && contract < 300)
            return `\nTips Kualitas (disarankan menggunakan Perbarui Bahan untuk melengkapi):\n- Kontrak output hanya ${contract} karakter — teater mini adalah camilan untuk dibaca pemain saat menunggu generasi, kontrak harus mendorong volume konten setiap ronde ke tingkat karya mikro (utas postingan sosial yang lengkap/satu babak drama pendek yang utuh, mulai dari belasan baris hingga dua atau tiga ratus kata, lihat instruksi pembuatan), pertunjukan tambahan tiga atau lima baris sama saja dengan tidak tampil`;
        return "";
    }
    if (kind !== "character") return "";
    const hints: string[] = [];
    const len = (key: string) => (typeof material[key] === "string" ? (material[key] as string).trim().length : 0);
    const openings = Array.isArray(material.openings) ? material.openings.length : 0;
    if (openings < 2) hints.push("Hanya ada satu kalimat pembuka, tulis 2~3 titik masuk berbeda sesuai spesifikasi untuk dipilih pemain");
    if (Array.isArray(material.openings)) {
        const thin = (material.openings as unknown[]).filter((o) => typeof o === "string" && o.trim().length > 0 && o.trim().length < 300).length;
        if (thin > 0) hints.push(`Ya ${thin} kalimat pembuka kurang dari 300 kata — masing-masing mulai dari 400-500 kata, latar, tindakan, dialog, dan isi hati membentangkan satu babak utuh, dan ditulis menggunakan tanda teks (dialog "…", suara hati *…*, baris latar 【】)`);
    }
    const examples = Array.isArray(material.examples) ? material.examples.length : 0;
    if (examples < 6) hints.push(`Dialog contoh hanya ${Math.floor(examples / 2)} ronde, disarankan ditambah menjadi 3~5 ronde untuk mengunci gaya penulisan`);
    const canvas = len("canvas");
    if (!canvas) hints.push("Tidak ada kanvas pembuka — tambahkan halaman sampul lengkap sesuai \"Spesifikasi Pembuatan Kanvas\"");
    else if (canvas < 6000) hints.push(`Kanvas pembuka hanya ${canvas} Karakter kurang mendalam--kanvas adalah halaman depan panjang beberapa layar (biasanya 4-5 modul, modul dapat dilipat/diklik untuk menyembunyikan konten), buat setiap modul lebih mendalam, jangan disingkat menjadi kartu informasi`);
    if (material.profileMode === "freeform") {
        // 一框式看整段：两段各自的体量约等于分框时四五个框的总和
        for (const [key, label] of [["profileText", "Profil Karakter"], ["worldText", "Dunia & Alur Cerita"]] as const) {
            if (len(key) === 0) hints.push(`${label} Masih kosong`);
            else if (len(key) < 240) hints.push(`${label} Terlalu tipis ( ${len(key)} karakter), gunakan subbagian ## untuk menulis kepribadian/latar belakang/pandangan dunia/hubungan, dll., masing-masing didukung oleh detail spesifik`);
        }
    } else {
        for (const [key, label] of [["personality", "karakter"], ["background", "Latar Belakang"], ["worldview", "Pandangan Dunia"], ["relations", "Hubungan & Identitas"]] as const) {
            if (len(key) === 0) hints.push(`${label} Masih kosong`);
            else if (len(key) < 60) hints.push(`${label} Terlalu tipis ( ${len(key)} karakter), didukung oleh detail perilaku spesifik`);
        }
    }
    return hints.length ? `\nPetunjuk kualitas (disarankan menggunakan Perbarui Bahan untuk melengkapi):\n- ${hints.join("\n- ")}` : "";
}

/** 成品校验：与导入器/编辑器同口径，缺什么说什么 */
function validateMaterial(material: Record<string, unknown>, kind: MixMaterialKind): string | null {
    const has = (key: string) => typeof material[key] === "string" && (material[key] as string).trim().length > 0;
    switch (kind) {
        case "character":
            if (!Array.isArray(material.openings) || material.openings.length === 0) return "Kartu karakter memerlukan setidaknya satu ucapan pembuka (openings), jika tidak, permainan tidak dapat dimulai.";
            return null;
        case "persona": case "preface": case "base": case "flavor": case "glass": case "strength": case "checklist":
            if (!has("content")) return `${MIX_KIND_LABELS[kind]} Kurang konten (content).`;
            return null;
        case "ticket":
            if (!has("contract")) return "Keluaran struk kurang kontrak (contract).";
            if (!has("renderHtml")) return "Struk kurang kode render (renderHtml).";
            return null;
        case "garnish":
            if (!has("css")) return "Tampilan kurang CSS (css).";
            return null;
        case "encore":
            if (!has("renderHtml")) return "Nada penutup kurang kode render (renderHtml).";
            return null;
        case "filter":
            if (!Array.isArray(material.rules) || material.rules.length === 0) return "Filter memerlukan setidaknya satu aturan (rules).";
            return null;
        case "mechanism":
            if (material.trusted === true && !has("script")) return "Mekanisme mode kepercayaan harus memiliki script (kode dieksekusi di halaman, gunakan mix.slot / mix.on untuk mendaftarkan slot dan hook).";
            if (!has("script") && !has("panelHtml")) return "Logika hook mekanisme (script) dan kode antarmuka (panelHtml) harus ditulis setidaknya satu.";
            return null;
    }
}

export function mixToolCreateMaterial(args: Record<string, unknown>): ToolResult {
    const NAME = "Buat Bahan";
    const kind = asKind(args.kind);
    if (!kind) return { name: NAME, success: false, error: `Harap teruskan jenis bahan kind. Opsional: ${MIX_SLOT_ORDER.join(" / ")}` };
    const name = text(args.name).trim();
    if (!name) return { name: NAME, success: false, error: "Harap berikan nama bahan name." };

    const now = Date.now();
    const material: Record<string, unknown> = { id: createMixId("mixmat"), kind, name, createdAt: now, updatedAt: now };
    if (kind === "character") {
        material.charName = text(args.charName).trim() || name;
        material.openings = [];
    }
    const hook = text(args.hook).trim();
    if (hook) material.hook = hook;
    const tags = normalizeMixTags(args.tags);
    if (tags.length) material.tags = tags;
    if (args.cover !== undefined) {
        // 封面只有角色卡收：其余种类的列表封面由渲染效果自动生成，不落库、也不上传
        if (kind !== "character") return { name: NAME, success: false, error: "Hanya kartu karakter yang memerlukan cover--sampul daftar untuk struk/dekorasi/nada penutup dihasilkan secara otomatis oleh efek render, gambar sampul tidak diterima." };
        const cover = normalizeCover(args.cover);
        if (typeof cover !== "string") return { name: NAME, success: false, error: cover.err };
        material.cover = cover;
    }

    const fieldErr = applyContentFields(material, kind, args);
    if (fieldErr) return { name: NAME, success: false, error: fieldErr };
    const invalid = validateMaterial(material, kind);
    if (invalid) return { name: NAME, success: false, error: invalid };

    saveMixMaterial(material as unknown as MixMaterial);
    broadcastCabinetUpdated();
    return {
        name: NAME, success: true,
        data: `Telah memasukkan ${MIX_KIND_LABELS[kind]}「${name} 」ke rak anggur (id: ${material.id} ). Pengguna dapat melihat detail dan prabayar efek di rak anggur Aplikasi Special Blend, lalu pergi ke bar untuk meracik pembukaan khusus. ${qualityHints(material, kind)}`,
    };
}

export function mixToolUpdateMaterial(args: Record<string, unknown>): ToolResult {
    const NAME = "Perbarui Bahan";
    const r = findMaterial(args);
    if (!r.ok) return { name: NAME, success: false, error: r.err };
    const existing = r.ok;
    if (isMixBuiltinId(existing.id)) return { name: NAME, success: false, error: "Barang pabrik resmi tidak dapat diubah. Anda dapat merujuknya untuk membuat bahan baru." };
    if (existing.imported) return { name: NAME, success: false, error: "Karya orang lain yang diimpor ke rak tidak dapat diubah (aturan sama dengan antarmuka rak anggur). Anda dapat membuat bahan sendiri." };
    if (args.kind !== undefined && asKind(args.kind) !== existing.kind) {
        return { name: NAME, success: false, error: `Jenis bahan tidak dapat diubah (ini adalah ${MIX_KIND_LABELS[existing.kind]} ). Untuk mengganti jenis, buat baru.` };
    }

    const next: Record<string, unknown> = { ...existing };
    const changed: string[] = [];
    const newName = text(args.name).trim();
    if (newName && newName !== existing.name) {
        next.name = newName;
        if (existing.kind === "character") next.charName = text(args.charName).trim() || newName;
        changed.push("name");
    } else if (existing.kind === "character" && text(args.charName).trim()) {
        next.charName = text(args.charName).trim();
        changed.push("charName");
    }
    if (args.hook !== undefined) { next.hook = text(args.hook).trim(); changed.push("hook"); }
    if (args.tags !== undefined) { next.tags = normalizeMixTags(args.tags); changed.push("tags"); }
    if (args.cover !== undefined) {
        if (existing.kind !== "character") return { name: NAME, success: false, error: "Hanya kartu karakter yang memerlukan cover--sampul daftar untuk struk/dekorasi/nada penutup dihasilkan secara otomatis oleh efek render, gambar sampul tidak diterima." };
        const cover = normalizeCover(args.cover);
        if (typeof cover !== "string") return { name: NAME, success: false, error: cover.err };
        next.cover = cover;
        changed.push("cover");
    }

    const before = JSON.stringify(next);
    const fieldErr = applyContentFields(next, existing.kind, args);
    if (fieldErr) return { name: NAME, success: false, error: fieldErr };
    for (const spec of CONTENT_FIELDS) {
        if (args[spec.key] !== undefined && spec.kinds.includes(existing.kind)) changed.push(spec.key);
    }
    if (!changed.length && before === JSON.stringify(next)) {
        return { name: NAME, success: false, error: "Tidak ada bidang yang dikirim untuk diubah." };
    }
    const invalid = validateMaterial(next, existing.kind);
    if (invalid) return { name: NAME, success: false, error: invalid };

    saveMixMaterial(next as unknown as MixMaterial);
    broadcastCabinetUpdated();
    return { name: NAME, success: true, data: `diperbarui ${MIX_KIND_LABELS[existing.kind]}「${next.name} 」dari: ${[...new Set(changed)].join("、")}。${qualityHints(next, existing.kind)}` };
}

// ── 保存配方 ─────────────────────────────────────────

const SINGLE_KINDS: MixMaterialKind[] = ["character", "persona", "preface"];

export function mixToolSaveRecipe(args: Record<string, unknown>): ToolResult {
    const NAME = "Simpan Resep";
    const name = text(args.name).trim();
    if (!name) return { name: NAME, success: false, error: "Beri nama pada racikan khusus ini (name)." };
    const slotsArg = args.slots;
    if (!Array.isArray(slotsArg) || slotsArg.length === 0) {
        return { name: NAME, success: false, error: 'slots harus berupa array non-kosong, elemen berbentuk {"kind":"character","material":"nama atau id bahan","when":{…kondisi aktif opsional}}。' };
    }

    const slots: Partial<Record<MixMaterialKind, MixSlotEntry[]>> = {};
    const picked: string[] = [];
    for (const [i, item] of slotsArg.entries()) {
        const record = item as Record<string, unknown>;
        const kind = asKind(record?.kind);
        if (!kind) return { name: NAME, success: false, error: `Bab ${i + 1} jenis slot tidak valid. Pilihan: ${MIX_SLOT_ORDER.join(" / ")}` };
        const ref = text(record?.material).trim();
        if (!ref) return { name: NAME, success: false, error: `Bab ${i + 1} slot kurang material (nama atau id bahan).` };
        const found = findMaterial({ id: ref, name: ref });
        const material = found.ok ?? findMaterial({ name: ref }).ok;
        if (!material) return { name: NAME, success: false, error: `Bab ${i + 1} slot: ${found.err ?? `Tidak dapat menemukan「 ${ref}」`}` };
        if (material.kind !== kind) {
            return { name: NAME, success: false, error: `Bab ${i + 1} slot:「 ${material.name} 」adalah ${MIX_KIND_LABELS[material.kind]} bukan ${MIX_KIND_LABELS[kind]}。` };
        }
        const entries = slots[kind] ?? (slots[kind] = []);
        if (SINGLE_KINDS.includes(kind) && entries.length >= 1) {
            return { name: NAME, success: false, error: `${MIX_KIND_LABELS[kind]} Slot hanya menampung 1 item.` };
        }
        const entry: MixSlotEntry = { materialId: material.id };
        if (record?.when !== undefined && !SINGLE_KINDS.includes(kind)) {
            const when = normalizePartCondition(record.when);
            if (!when) {
                return { name: NAME, success: false, error: `Bab ${i + 1} Kondisi aktif slot tidak valid. Mendukung: {"type":"turn","after":N} / {"type":"var","name":"…","op":">=","value":"…"} / {"type":"keyword","words":["…"],"within":N} / {"type":"chance","percent":N}。` };
            }
            entry.when = when as MixCondition;
        }
        entries.push(entry);
        picked.push(`${MIX_KIND_LABELS[kind]}「${material.name}」`);
    }
    if (!slots.character?.length) return { name: NAME, success: false, error: "Resep harus memiliki kartu karakter, jika tidak, permainan tidak dapat dimulai." };

    const existing = loadMixRecipes().find((r) => r.name === name && !r.imported);
    const now = Date.now();
    saveMixRecipe({
        ...(existing ?? { id: createMixId("mixrec"), createdAt: now, updatedAt: now }),
        name,
        slots,
        imported: undefined,
    });
    broadcastCabinetUpdated();
    return {
        name: NAME, success: true,
        data: `${existing ? "diperbarui" : "Berhasil meracik"} Racikan spesial「 ${name}」：${picked.join(" + ")} Pengguna dapat memilihnya untuk memulai dari bar di aplikasi Eksklusif.`,
    };
}

// ── 连接器 ──────────────────────────────────────────
// 连接器是用户自己的外部接口配置（机括界面用 mix.call 请宿主代调）。
// 小卷可以替用户把连接器建好（预设一键、或自己写地址与模板），但密钥留占位——
// 密钥不该经过对话与模型，用户到酒柜「连接器」里粘上即可。

/** 请求头里的密钥打码：只告诉模型有没有、是不是还留着占位，不回真实值 */
function describeConnectorHeaders(headers: Record<string, string>): string {
    return Object.entries(headers)
        .map(([key, value]) => {
            const secret = /authorization|key|token|secret/i.test(key);
            if (!secret) return `${key}: ${value}`;
            return `${key}: ${value.includes(MIX_CONNECTOR_KEY_PLACEHOLDER) ? "(Kunci masih placeholder, menunggu diisi pengguna)" : "(Sudah diisi, tidak ditampilkan)"}`;
        })
        .join("；");
}

export function mixToolListConnectors(): ToolResult {
    const NAME = "Daftar Konektor";
    const list = loadMixConnectors();
    const lines: string[] = [];
    lines.push(`Konektor Lokal ${list.length} karakter.`);
    for (const c of list) {
        lines.push(`· ${c.name}${c.note ? `（${c.note}）` : ""} — ${c.method} ${c.url} , merespons ${c.response}${c.preset ? `, prasetel ${c.preset}` : ""}`);
        if (Object.keys(c.headers).length) lines.push(`　Header Permintaan: ${describeConnectorHeaders(c.headers)}`);
    }
    lines.push(`Prasetel yang tersedia: ${MIX_CONNECTOR_PRESETS.map((p) => `${p.id}（${p.label}）`).join("、")}。`);
    lines.push("Mekanisme resmi \"Baca\" memerlukan konektor bernama tts: pasang, dan setiap dialog dalam permainan akan memiliki ikon speaker di belakangnya, klik untuk membacanya.");
    return { name: NAME, success: true, data: lines.join("\n") };
}

type HeadersArg = { headers: Record<string, string> } | { err: string };
function normalizeHeadersArg(value: unknown): HeadersArg {
    if (value === undefined) return { headers: {} };
    if (typeof value === "string") return { headers: parseMixConnectorHeaders(value) };
    if (!value || typeof value !== "object" || Array.isArray(value)) return { err: 'headers harus berupa objek {"nama":"nilai"} atau teks "nama: nilai" per baris.' };
    const out: Record<string, string> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        const name = key.trim();
        if (!name) continue;
        if (typeof raw !== "string") return { err: `Header ${name} harus berupa string.` };
        out[name] = raw;
    }
    return { headers: out };
}

export function mixToolSaveConnector(args: Record<string, unknown>): ToolResult {
    const NAME = "Buat Konektor";
    const presetId = text(args.preset).trim();
    const preset = presetId ? MIX_CONNECTOR_PRESETS.find((p) => p.id === presetId) : null;
    if (presetId && !preset) {
        return { name: NAME, success: false, error: `Tidak ada ${presetId} prasetel. Tersedia: ${MIX_CONNECTOR_PRESETS.map((p) => p.id).join(" / ")}` };
    }
    const built = preset?.build();
    const name = (text(args.name).trim() || built?.name || "").toLowerCase();
    if (!MIX_CONNECTOR_NAME_RE.test(name)) {
        return { name: NAME, success: false, error: "name hanya boleh menggunakan huruf kecil, angka, -, _, diawali huruf atau angka, maksimal 32 karakter (misal tts)." };
    }
    const url = text(args.url).trim() || built?.url || "";
    try {
        const parsed = new URL(url.replace(/\{\{[^}]*\}\}/g, "x"));
        if (!/^https?:$/.test(parsed.protocol)) throw new Error("bad");
    } catch {
        return { name: NAME, success: false, error: "url harus berupa alamat http(s) lengkap (bisa dikosongkan jika menggunakan prasetel)." };
    }
    const headersArg = normalizeHeadersArg(args.headers);
    if ("err" in headersArg) return { name: NAME, success: false, error: headersArg.err };
    const headers = Object.keys(headersArg.headers).length ? headersArg.headers : built?.headers ?? {};
    const method = args.method === "GET" ? "GET" : args.method === "POST" || args.method === undefined ? (built?.method ?? "POST") : null;
    if (!method) return { name: NAME, success: false, error: 'method hanya boleh "POST" atau "GET".' };
    const response = args.response === undefined ? (built?.response ?? "json") : args.response;
    if (response !== "json" && response !== "text" && response !== "blob") {
        return { name: NAME, success: false, error: 'response hanya boleh "json" (diurai menjadi objek), "text", atau "blob" (biner ke data: URL).' };
    }
    const body = args.body === undefined ? (built?.body ?? "") : text(args.body);
    if (method === "POST" && !body.trim() && !preset) {
        return { name: NAME, success: false, error: "Konektor POST memerlukan templat body permintaan (placeholder {{nama_parameter}}, bisa ditulis {{nama_parameter|nilai_bawaan}})." };
    }

    const existing = findMixConnector(name);
    if (existing && args.overwrite !== true) {
        return { name: NAME, success: false, error: `Sudah ada konektor bernama " ${name} ". Untuk menimpa, kirimkan overwrite: true; untuk mempertahankan, gunakan nama lain.` };
    }
    const note = text(args.note).trim() || built?.note;
    saveMixConnector({
        id: existing?.id ?? createMixId("mixconn"),
        name,
        note: note || undefined,
        url,
        method,
        headers,
        body,
        response,
        preset: preset?.id ?? existing?.preset,
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
    });
    const placeholder = Object.values(headers).some((v) => v.includes(MIX_CONNECTOR_KEY_PLACEHOLDER));
    return {
        name: NAME, success: true,
        data: `Konektor " ${name} " telah ${existing ? "memperbarui" : "membuat"}（${method} ${url}）。`
            + (placeholder
                ? "\nKunci masih berupa placeholder: ingatkan pengguna untuk pergi ke Eksklusif → Rak Anggur → sudut kanan atas \"Konektor\" → buka yang ini, ganti \"kunci_anda\" di header permintaan dengan API Key mereka sendiri dan simpan (bisa klik \"Coba kirim\" untuk memverifikasi). Jangan meminta kunci dari pengguna, kunci tidak melewati obrolan."
                : "\nPengguna dapat pergi ke Eksklusif → Rak Anggur → \"Konektor\" untuk melihat atau mencoba memanggil."),
    };
}

export function mixToolDeleteConnector(args: Record<string, unknown>): ToolResult {
    const NAME = "Hapus Konektor";
    const name = text(args.name).trim().toLowerCase();
    const existing = name ? findMixConnector(name) : null;
    if (!existing) return { name: NAME, success: false, error: `Tidak ada konektor lokal bernama " ${name || "(Kosong)"} ". Anda dapat menggunakan Daftar Konektor terlebih dahulu.` };
    deleteMixConnector(existing.id);
    return { name: NAME, success: true, data: `Konektor " ${name} " telah dihapus. Saat panggilan mekanisme yang menggunakannya, pengguna akan diminta untuk membuatnya kembali.` };
}
