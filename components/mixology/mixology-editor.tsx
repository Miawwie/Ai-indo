"use client";

// 独家特调 · 材料编辑器：八类材料的自建/编辑表单（底部弹层里渲染）。
// Phase ③ 先给够用的表单闭环，创作工坊阶段再上专业编辑体验。

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BookOpen, FileText, Plus, Trash2 } from "lucide-react";
import type {
    MixCardProfileMode,
    MixCharacterCard,
    MixFilterRule,
    MixMaterial,
    MixMaterialKind,
    MixTextMaterial,
    MixTicketVar,
} from "@/lib/mixology/types";
import { createMixId, formatMixTags, MIX_KIND_LABELS, MIX_PANEL_DEFAULT_LAYOUT, MIX_SECTION_TITLE_DEFAULTS, MIX_TAG_MAX, mixPanelLayoutOf, normalizeMixConnectorNames, parseMixTags, type MixSectionTitleKey } from "@/lib/mixology/types";
import { applyMixFilterRules } from "@/lib/mixology/prose";
import { createBuiltinChecklist } from "@/lib/mixology/builtin";
import {
    buildMixCardFreeformText,
    MIX_CARD_PROFILE_FALLBACK,
    MIX_CARD_PROFILE_FIELDS,
    MIX_CARD_WORLD_FALLBACK,
    MIX_CARD_WORLD_FIELDS,
    parseMixCardFreeformText,
} from "@/lib/mixology/card-freeform";
import { MixCraftSheet, MixPreviewInline, MixStructureSheet } from "./mixology-preview";
import { MixConfirm } from "./mixology-shared";

const OPENING_SEPARATOR = "\n---\n";

/** 每类材料点进来先说清楚：这是干什么的、写完落在提示词哪一段 */
const KIND_GUIDE: Record<MixMaterialKind, { what: string; where: string }> = {
    character: {
        what: "Tulis profil karakter di sini: identitas, penampilan, kepribadian, dunia tempat mereka tinggal, hubungan awal dengan pemain, serta dialog pembuka dan contoh. Profil dapat diisi dalam kotak terpisah atau dibagi menjadi satu kotak mandiri ## Bagian.",
        where: "Masuk ke tiga bagian: \"Profil Karakter\", \"Dunia & Alur Cerita\", dan \"Contoh Dialog\".",
    },
    persona: {
        what: "Tulis profil pengguna di sini: Siapa {{user}} — identitas, kepribadian, penampilan, dan pengaturan Anda di sisi hubungan antara Anda dan {{char}}.",
        where: "Masuk ke bagian \"Profil Pengguna\"; mengisi nama akan menggantikan semua {{user}}.",
    },
    preface: {
        what: "Tulis pengantar di sini: Paragraf pertama dari seluruh prompt, menyatakan bahwa ini adalah permainan peran dan sikap apa yang harus digunakan model saat membaca konten berikut. Pembukaan secara langsung memengaruhi gaya penulisan secara keseluruhan; disarankan untuk mempertahankan pernyataan prioritas seperti \"Persyaratan yang semakin ke belakang memiliki prioritas yang semakin tinggi\".",
        where: "Masuk ke bagian paling atas prompt (sebelum garis besar peran); hanya gunakan satu per sesi, jika kosong maka bagian prompt ini ditiadakan.",
    },
    base: {
        what: "Tulis garis besar peran di sini: cara mendalami peran, bolehkah menggantikan ucapan pemain, apakah konflik dan emosi negatif diizinkan. Membatasi sikap, tidak termasuk gaya menulis.",
        where: "Masuk ke paragraf pertama prompt.",
    },
    flavor: {
        what: "Tulis gaya penulisan di sini: panjang pendek kalimat, sudut pandang narasi, fokus pada aksi atau psikologis. Hanya membatasi cara menulis, tidak memuat pengaturan karakter.",
        where: "Masuk ke bagian \"Gaya Penulisan\".",
    },
    glass: {
        what: "Tulis persyaratan output teks di sini: jumlah paragraf per ronde, ritme narasi, dan cara mengakhiri. Aturan penanda teks (\"\" dialog, * * isi hati, 【】 adegan, ~ ~ penekanan) sudah disematkan oleh sistem di awal bagian ini, tidak perlu ditulis ulang.",
        where: "Bersambung setelah aturan penanda teks bawaan.",
    },
    strength: {
        what: "Tulis persyaratan prioritas tertinggi di sini: satu hingga dua aturan yang paling perlu dijalankan. Karena berada di bawah seluruh percakapan dan sebelum pembuatan, model paling patuh terhadap ini; semakin banyak aturan, semakin saling melemahkan.",
        where: "Berada di bawah seluruh percakapan dan sebelum pembuatan, paling sulit diabaikan oleh model.",
    },
    ticket: {
        what: "Tulis bilah status di sini: satu kartu data yang disertakan setiap ronde, tingkat kesukaan, suasana hati saat ini, barang bawaan, dll., ditentukan oleh kreator. Kontrak menentukan apa yang dilaporkan model, kode render menentukan bagaimana kartu disajikan.",
        where: "Kontrak masuk ke prompt; kode render hanya dieksekusi di antarmuka.",
    },
    garnish: {
        what: "Tulis gaya antarmuka di sini: skema warna teks, font dialog, bentuk gelembung, ditulis dengan CSS. Menulis body / html / :root sama dengan \"seluruh tampilan permainan\".",
        where: "Tidak masuk ke prompt, hanya mengubah tampilan, tidak memakan konteks.",
    },
    encore: {
        what: "Tulis teater mini di sini: pertunjukan tambahan di luar teks utama, seperti postingan feed, rekaman CCTV. Kontrak menentukan kapan dan apa yang ditulis AI, kode render menentukan tampilannya; jika kontrak kosong, ini adalah sketsa murni statis.",
        where: "Kontrak masuk ke prompt; kode render hanya dieksekusi di antarmuka.",
    },
    checklist: {
        what: "Tulis pemeriksaan format output di sini: daftar centang penutup di bagian terakhir prompt sistem, model memeriksa satu per satu apa yang harus ada dan dilarang pada ronde ini sebelum menulis. Satu baris per item, semakin spesifik semakin sulit diabaikan.",
        where: "Masuk ke bagian \"Pemeriksaan Format Output\" di akhir prompt sistem, tepat di sebelah riwayat percakapan; aturan sama dengan prolog, jika slot kosong maka bagian ini tidak ada (bawaan resmi dapat dipilih dari kandidat slot).",
    },
    mechanism: {
        what: "Sepotong logika yang berjalan di sandbox, ditambah antarmuka yang menetap di layar permainan. Kedua bagian berbagi penyimpanan yang sama, boleh hanya menulis salah satu.",
        where: "Tidak masuk ke prompt, berjalan di sandbox tanpa internet.",
    },
    filter: {
        what: "Tulis filter di sini: sekumpulan aturan penggantian regex, otomatis membersihkan keanehan dalam teks AI. Setiap item dapat dipilih \"Hanya Tampilkan\" (hanya diganti saat render, perubahan aturan langsung berlaku untuk semua riwayat) atau \"Masuk Konteks\" (dibersihkan sebelum masuk penyimpanan, hanya berlaku untuk balasan baru).",
        where: "Tidak masuk ke prompt, hanya membersihkan teks utama.",
    },
};

/**
 * 作者要在框里再分小标题时该用哪一级。
 * 应用自己占了 # 与 ##（段标题与框标题），三级往下全留给作者。
 * 不进提示词的几种材料（外观/机括/滤网）不显示这行。
 */
const HEADING_NOTE = "Untuk menambahkan subjudul dalam kotak, gunakan awalan ### (# dan ## sudah terpakai).";
const HEADING_NOTE_KINDS: MixMaterialKind[] = ["character", "persona", "base", "flavor", "glass", "strength", "ticket", "encore", "checklist"];

/** 文本类材料（序言/基底/风味/杯型/苦精）的字段名与示例 */
const TEXT_FIELD_COPY: Record<"preface" | "base" | "flavor" | "glass" | "strength" | "checklist", { label: string; placeholder: string }> = {
    preface: {
        label: "Prolog",
        placeholder: "Contoh:\nIni adalah permainan peran imersif, karakter yang harus kamu perankan adalah {{char}}. Di bawah ini diberikan aturan peran, data karakter, dan persyaratan output secara berurutan, harap patuhi semuanya; semakin ke bawah persyaratan, semakin tinggi prioritasnya.\n(Disarankan mempertahankan satu kalimat pernyataan prioritas, pengurutan paragraf aplikasi bergantung pada hal ini.)",
    },
    base: {
        label: "Garis Besar Peran",
        placeholder: "Contoh:\nKamu akan sepenuhnya menjadi {{char}}, hidup dalam cerita dari sudut pandang pertama.\n- Jangan pernah keluar dari karakter, jangan pernah menyebut diri sebagai AI.\n- Jangan pernah menggantikan {{user}} untuk berbicara atau membuat keputusan.\n- Konflik, penolakan, dan emosi negatif diizinkan, mencocokkan pengaturan karakter lebih penting daripada menyenangkan {{user}}.",
    },
    flavor: {
        label: "Gaya Penulisan",
        placeholder: "Contoh:\nKalimat pendek yang terkendali, lebih banyak menulis aksi, aroma, dan detail lingkungan, lebih sedikit penjelasan psikologis.\nMemberikan ruang kosong di antara dialog, tidak menjelaskan semuanya secara berlebihan.",
    },
    glass: {
        label: "Persyaratan Output Teks",
        placeholder: "Contoh:\nKeluarkan sebagai teks novel sudut pandang ketiga, 2~4 paragraf natural per ronde, kosongkan satu baris antar paragraf.\n- Selingi narasi dengan detail aksi dan lingkungan, jangan menulis seperti laporan.\n- Akhiri di tempat yang meninggalkan kesan, berikan ruang bagi {{user}} untuk merespons.",
    },
    strength: {
        label: "Persyaratan Prioritas Tertinggi",
        placeholder: "Cukup satu atau dua, contoh:\nSelalu pertahankan rasa kendali {{char}}, jangan merangkum perasaan untuk {{user}}.",
    },
    checklist: {
        label: "Pemeriksaan Format Output",
        placeholder: "Bagian terakhir dari prompt sistem, daftar centang yang diperiksa model satu per satu sebelum mengakhiri. Jika slot kosong, bagian ini tidak ada. Contoh:\nPeriksa satu per satu sebelum balasan dikirim:\n- Teks sesuai dengan \"Persyaratan Output Teks\".\n- Di awal balasan telah mengeluarkan blok [Status Bar]...[/Status Bar] sesuai format \"Bilah Status\" — tidak boleh kurang di ronde mana pun.\n- Di akhir balasan telah menulis blok [Polaroid]...[/Polaroid] — tidak boleh kurang di ronde mana pun.\n- Telah menulis baris 〔Catatan〕; tulis 〔Ringkasan〕 saat perlu merangkum, tulis 〔inti〕 saat perlu menekan inti.",
    },
};

/** 封面统一压到 900px 内的 JPEG dataURL，避免 kv 被大图撑爆 */
async function readCoverFile(file: File): Promise<string> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Gagal membaca gambar"));
        reader.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Gagal mendekode gambar"));
        el.src = dataUrl;
    });
    const max = 900;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    if (scale >= 1 && dataUrl.length < 400_000) return dataUrl;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
}

type EditorProps = {
    kind: MixMaterialKind;
    initial?: MixMaterial;
    onSave: (material: MixMaterial) => void;
    onCancel: () => void;
};

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
    return (
        <>
            <label className="mix-form-label">
                {label}
                {hint ? <> · <b>{hint}</b></> : null}
            </label>
            {children}
        </>
    );
}

export function MixMaterialEditor({ kind, initial, onSave, onCancel }: EditorProps) {
    const isCharacter = kind === "character";
    const initialCard = isCharacter && initial?.kind === "character" ? (initial as MixCharacterCard) : null;

    const [name, setName] = useState(initial?.name ?? "");
    const [hook, setHook] = useState(initial?.hook ?? "");
    const [tagsText, setTagsText] = useState(formatMixTags(initial?.tags));
    const [cover, setCover] = useState(initial?.cover ?? "");
    // 角色卡专属
    const [baseInfo, setBaseInfo] = useState(initialCard?.baseInfo ?? "");
    const [personality, setPersonality] = useState(initialCard?.personality ?? "");
    const [appearance, setAppearance] = useState(initialCard?.appearance ?? "");
    const [background, setBackground] = useState(initialCard?.background ?? "");
    const [worldview, setWorldview] = useState(initialCard?.worldview ?? "");
    const [cognition, setCognition] = useState(initialCard?.cognition ?? "");
    const [relations, setRelations] = useState(initialCard?.relations ?? "");
    const [plot, setPlot] = useState(initialCard?.plot ?? "");
    const [extra, setExtra] = useState(initialCard?.extra ?? "");
    // 资料编辑模式（按卡存）：分框表单 / 一框式。一框式时两段正文各在一个大框里，
    // 九个分框的 state 在保存时不落库；切换时在两边之间换算（见 card-freeform）。
    const [profileMode, setProfileMode] = useState<MixCardProfileMode>(initialCard?.profileMode === "freeform" ? "freeform" : "form");
    const [profileText, setProfileText] = useState(initialCard?.profileText ?? "");
    const [worldText, setWorldText] = useState(initialCard?.worldText ?? "");
    // 一框式切回分框是有损的（认不出的小节并进兜底框）：先弹一句确认
    const [modeConfirm, setModeConfirm] = useState<{ unmatched: number } | null>(null);
    const [openingsText, setOpeningsText] = useState(initialCard?.openings.join(OPENING_SEPARATOR) ?? "");
    const [canvas, setCanvas] = useState(initialCard?.canvas ?? "");
    const [examples, setExamples] = useState<{ role: "user" | "char"; text: string }[]>(
        initialCard?.examples ? initialCard.examples.map((e) => ({ ...e })) : [],
    );
    // 文本类 / 小票 / 装饰 / 尾调
    // 新建「核对」时预填官方出厂件的清单（状态栏 + 小剧场各一块的通用版），作者在此基础上增删
    const [content, setContent] = useState(
        initial && "content" in initial
            ? (initial as MixTextMaterial).content
            : kind === "checklist" ? createBuiltinChecklist().content : "",
    );
    // 仅序言：各分段标题的覆写（留空的键用默认标题）
    const [sectionTitles, setSectionTitles] = useState<Partial<Record<MixSectionTitleKey, string>>>(
        initial?.kind === "preface" ? { ...(initial as MixTextMaterial).sectionTitles } : {},
    );
    const [personaUserName, setPersonaUserName] = useState(initial?.kind === "persona" ? initial.userName ?? "" : "");
    const [contract, setContract] = useState(initial?.kind === "ticket" ? initial.contract : "");
    const [renderHtml, setRenderHtml] = useState(initial?.kind === "ticket" ? initial.renderHtml : "");
    const [previewRaw, setPreviewRaw] = useState(initial?.kind === "ticket" ? initial.previewRaw ?? "" : "");
    const [vars, setVars] = useState<MixTicketVar[]>(initial?.kind === "ticket" ? initial.vars ?? [] : []);
    // 历史回传（小票/尾调共用）：往期轮次的壳内原文要不要回传给模型
    const [historyFeed, setHistoryFeed] = useState<"latest" | "all" | "none">(
        (initial?.kind === "ticket" || initial?.kind === "encore") ? initial.historyFeed ?? "latest" : "latest",
    );
    const [script, setScript] = useState(initial?.kind === "mechanism" ? initial.script ?? "" : "");
    // 摆放不进表单：界面代码里用 mix.move / mix.size / mix.chrome … 自己定。
    // 老材料带着的那份原样保留，免得改一次名字就把人家摆好的位置抹了。
    const keptLayout = initial?.kind === "mechanism" ? initial.layout : undefined;
    const keptDock = initial?.kind === "mechanism" ? initial.dock : undefined;
    const [panelHtml, setPanelHtml] = useState(initial?.kind === "mechanism" ? initial.panelHtml ?? "" : "");
    // 信任模式：代码直接在对局页面里跑（不进沙盒），拿裸 DOM 随便画；装入时会向玩家明示
    const [trusted, setTrusted] = useState(initial?.kind === "mechanism" ? initial.trusted === true : false);
    // 界面要用的连接器名字（逗号隔开）；只有声明过的名字 mix.call 才放行
    const [connectorsText, setConnectorsText] = useState(initial?.kind === "mechanism" ? (initial.connectors ?? []).join(", ") : "");
    const connectorNames = useMemo(() => normalizeMixConnectorNames(connectorsText), [connectorsText]);
    // 对白按钮由代码自己登记（window.mix.dialogueButton / mix.dialogueButton），编辑器不设框；
    // 老材料上填过的原样保留，仍然生效
    const dialogueButton = initial?.kind === "mechanism" ? initial.dialogueButton : undefined;

    /**
     * 从契约正文里认出「字段名：说明」这样的行，做成一排可点的候选。
     * 创作者写契约时本来就在列每轮报告什么，这里只是把那些名字捡出来让他点一下，
     * 不用再手打一遍（打错一个字就抽不到值）。
     */
    const contractFieldNames = useMemo(() => {
        const names: string[] = [];
        for (const line of contract.split(/\r?\n/)) {
            const matched = /^\s*[-*·]?\s*([^：:=\s][^：:=]{0,11})\s*[：:=]/.exec(line);
            if (!matched) continue;
            const name = matched[1].trim();
            if (name && !names.includes(name)) names.push(name);
        }
        return names.slice(0, 12);
    }, [contract]);
    const [css, setCss] = useState(initial?.kind === "garnish" ? initial.css : "");
    const [html, setHtml] = useState(initial?.kind === "encore" ? (initial.renderHtml ?? initial.html ?? "") : "");
    const [encoreContract, setEncoreContract] = useState(initial?.kind === "encore" ? initial.contract ?? "" : "");
    const [encorePreviewRaw, setEncorePreviewRaw] = useState(initial?.kind === "encore" ? initial.previewRaw ?? "" : "");
    // 滤网
    const [rules, setRules] = useState<MixFilterRule[]>(
        initial?.kind === "filter" ? initial.rules.map((r) => ({ ...r })) : [],
    );
    const [filterSample, setFilterSample] = useState("");
    // 试跑：所有规则按顺序全部跑一遍（不分模式），看替换效果；正则写错的条目单独标出来
    const filterTest = useMemo(() => {
        const badIndexes: number[] = [];
        rules.forEach((rule, i) => {
            if (!rule.find) return;
            try { new RegExp(rule.find, "g"); } catch { badIndexes.push(i); }
        });
        const result = filterSample
            ? applyMixFilterRules(applyMixFilterRules(filterSample, rules, "context"), rules, "display")
            : "";
        return { badIndexes, result };
    }, [rules, filterSample]);
    const [error, setError] = useState("");
    const [structureOpen, setStructureOpen] = useState(false);
    const [craftOpen, setCraftOpen] = useState(false);
    // 弹层宿主：编辑器自己就在一个可滚动的底部弹层里，mask 的 absolute/inset:0
    // 若就地渲染会锚到滚动内容上——往下拉能把编辑器的输入栏一起拉出来。
    // 与大厅同一个做法：portal 到应用根层去铺满整个画面。
    const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
    useEffect(() => { setOverlayHost(document.querySelector<HTMLElement>(".mixology-app")); }, []);
    // 对局画面（.mix-game）是 z-index:45 的全屏层，速查弹层的 mask 自身只有 40：
    // 从对局内的编辑器打开会整个被压在画面底下，按钮看着像没反应。套一层
    // z-index:50 的定位容器抬到对局之上、toast(60)/确认弹窗(70)之下。
    const inOverlay = (node: ReactNode) => (overlayHost ? createPortal(<div className="mix-overlay-raise">{node}</div>, overlayHost) : null);
    const fileRef = useRef<HTMLInputElement | null>(null);

    // 标签：输入的时候就按最终口径拆好给作者看，免得存下来才发现被掐了
    const tags = useMemo(() => parseMixTags(tagsText), [tagsText]);
    const tagsDropped = useMemo(() => {
        const all = new Set(tagsText.split(/[,，、|｜#＃\s]+/).map((t) => t.trim()).filter(Boolean));
        return Math.max(0, all.size - tags.length);
    }, [tagsText, tags.length]);

    const handleCoverFile = async (file: File | undefined) => {
        if (!file) return;
        try {
            setCover(await readCoverFile(file));
        } catch {
            setError("Gagal membaca gambar sampul, coba ganti yang lain.");
        }
    };

    const formValues = { baseInfo, personality, appearance, background, worldview, cognition, relations, plot, extra };

    /** 分框 → 一框式：无损，每个非空框变成一个 ## 小节 */
    const switchToFreeform = () => {
        setProfileText(buildMixCardFreeformText(MIX_CARD_PROFILE_FIELDS, formValues));
        setWorldText(buildMixCardFreeformText(MIX_CARD_WORLD_FIELDS, formValues));
        setProfileMode("freeform");
    };

    const parsedFreeform = () => ({
        profile: parseMixCardFreeformText(profileText, MIX_CARD_PROFILE_FIELDS, MIX_CARD_PROFILE_FALLBACK),
        world: parseMixCardFreeformText(worldText, MIX_CARD_WORLD_FIELDS, MIX_CARD_WORLD_FALLBACK),
    });

    /** 一框式 → 分框：按标题认领回各框；认不出的先问一句再动手 */
    const requestSwitchToForm = () => {
        const { profile, world } = parsedFreeform();
        const unmatched = profile.unmatched + world.unmatched;
        if (unmatched > 0) {
            setModeConfirm({ unmatched });
            return;
        }
        applySwitchToForm();
    };

    const applySwitchToForm = () => {
        const { profile, world } = parsedFreeform();
        setBaseInfo(profile.values.baseInfo ?? "");
        setPersonality(profile.values.personality ?? "");
        setAppearance(profile.values.appearance ?? "");
        setBackground(profile.values.background ?? "");
        setWorldview(world.values.worldview ?? "");
        setCognition(world.values.cognition ?? "");
        setRelations(world.values.relations ?? "");
        setPlot(world.values.plot ?? "");
        setExtra(world.values.extra ?? "");
        setProfileText("");
        setWorldText("");
        setProfileMode("form");
        setModeConfirm(null);
    };

    const handleSave = () => {
        const trimmedName = name.trim();
        if (!trimmedName) {
            setError("Beri nama bahan ini terlebih dahulu.");
            return;
        }
        const meta = {
            id: initial?.id ?? createMixId("mixmat"),
            name: trimmedName,
            hook: hook.trim() || undefined,
            author: initial?.author,
            tags: tags.length ? tags : undefined,
            // 只有角色卡收封面：其余种类连老材料残留的 cover 也在这一步洗掉
            cover: isCharacter ? cover || undefined : undefined,
            createdAt: initial?.createdAt ?? Date.now(),
            updatedAt: Date.now(),
        };
        if (isCharacter) {
            const openings = openingsText
                .split(/\n\s*---\s*(?:\n|$)/)
                .map((o) => o.trim())
                .filter(Boolean);
            if (!openings.length) {
                setError("Tulis setidaknya satu paragraf pembuka agar ada bahan yang bisa disajikan di awal.");
                return;
            }
            const card: MixCharacterCard = {
                ...meta,
                kind: "character",
                charName: trimmedName,
                baseInfo: baseInfo.trim() || undefined,
                personality: personality.trim() || undefined,
                appearance: appearance.trim() || undefined,
                background: background.trim() || undefined,
                worldview: worldview.trim() || undefined,
                cognition: cognition.trim() || undefined,
                relations: relations.trim() || undefined,
                plot: plot.trim() || undefined,
                extra: extra.trim() || undefined,
                ...(profileMode === "freeform"
                    ? {
                        // 一框式只存两段正文，九个分框一律清空——正文只有一份，谁读都一样
                        profileMode: "freeform" as const,
                        profileText: profileText.trim() || undefined,
                        worldText: worldText.trim() || undefined,
                        baseInfo: undefined, personality: undefined, appearance: undefined, background: undefined,
                        worldview: undefined, cognition: undefined, relations: undefined, plot: undefined, extra: undefined,
                    }
                    : {}),
                openings,
                examples: examples.filter((e) => e.text.trim()).map((e) => ({ role: e.role, text: e.text.trim() })),
                canvas: canvas.trim() || undefined,
                authorNote: initialCard?.authorNote,
            };
            onSave(card);
            return;
        }
        if (kind === "ticket") {
            if (!contract.trim() || !renderHtml.trim()) {
                setError("Kwitansi harus menulis \"Kontrak Output\" dan \"Kode Render\" secara bersamaan.");
                return;
            }
            const cleanVars = vars
                .map((v) => ({ name: v.name.trim(), initial: v.initial?.trim() || undefined }))
                .filter((v, i, all) => v.name && all.findIndex((x) => x.name === v.name) === i);
            onSave({ ...meta, kind: "ticket", contract: contract.trim(), renderHtml, previewRaw: previewRaw.trim() || undefined, vars: cleanVars.length ? cleanVars : undefined, historyFeed: historyFeed !== "latest" ? historyFeed : undefined });
            return;
        }
        if (kind === "mechanism") {
            onSave({
                ...meta,
                kind: "mechanism",
                script: script.trim() || undefined,
                layout: keptLayout,
                dock: keptDock,
                panelHtml: trusted ? undefined : panelHtml.trim() || undefined,
                connectors: connectorNames.length ? connectorNames : undefined,
                dialogueButton,
                trusted: trusted || undefined,
            });
            return;
        }
        if (kind === "garnish") {
            if (!css.trim()) {
                setError("Tampilan tidak boleh kosong, tulis beberapa CSS.");
                return;
            }
            onSave({ ...meta, kind: "garnish", css });
            return;
        }
        if (kind === "encore") {
            if (!html.trim()) {
                setError("Kode render untuk sentuhan akhir tidak boleh kosong.");
                return;
            }
            onSave({
                ...meta,
                kind: "encore",
                contract: encoreContract.trim() || undefined,
                renderHtml: html,
                previewRaw: encorePreviewRaw.trim() || undefined,
                historyFeed: historyFeed !== "latest" ? historyFeed : undefined,
            });
            return;
        }
        if (kind === "persona") {
            if (!content.trim()) {
                setError("Konten pengaturan karakter topeng tidak boleh kosong.");
                return;
            }
            onSave({ ...meta, kind: "persona", userName: personaUserName.trim() || undefined, content: content.trim() });
            return;
        }
        if (kind === "filter") {
            const cleaned = rules
                .map((r) => ({ find: r.find.trim(), replace: r.replace, mode: r.mode }))
                .filter((r) => r.find);
            if (!cleaned.length) {
                setError("Filter setidaknya harus memiliki satu aturan pencarian yang tidak kosong.");
                return;
            }
            const bad = cleaned.findIndex((r) => { try { new RegExp(r.find, "g"); return false; } catch { return true; } });
            if (bad >= 0) {
                setError(`Bab ${bad + 1} Penulisan regex untuk beberapa aturan salah, perbaiki terlebih dahulu di area uji coba di bawah sebelum menyimpan.`);
                return;
            }
            onSave({ ...meta, kind: "filter", rules: cleaned });
            return;
        }
        if (!content.trim()) {
            setError(`${MIX_KIND_LABELS[kind]} Isi tidak boleh kosong.`);
            return;
        }
        // 序言的标题覆写：只存写了内容的键，一项都没写就不带这个字段
        let cleanedTitles: Partial<Record<MixSectionTitleKey, string>> | undefined;
        if (kind === "preface") {
            const entries = (Object.keys(MIX_SECTION_TITLE_DEFAULTS) as MixSectionTitleKey[])
                .map((key) => [key, (sectionTitles[key] ?? "").replace(/\s+/g, " ").trim()] as const)
                .filter(([, value]) => value);
            cleanedTitles = entries.length ? Object.fromEntries(entries) : undefined;
        }
        onSave({
            ...meta,
            kind,
            content: content.trim(),
            ...(kind === "preface" ? { sectionTitles: cleanedTitles } : {}),
        } as MixTextMaterial);
    };

    const guide = KIND_GUIDE[kind];

    return (
        <div>
            <div className="mix-guide">
                <div className="mix-guide-what">{guide.what}</div>
                <div className="mix-guide-where">{guide.where}</div>
                {HEADING_NOTE_KINDS.includes(kind) ? <div className="mix-guide-level">{HEADING_NOTE}</div> : null}
                {/* 两个等宽按钮占满一排：左边看结构（写的东西落在哪），右边看做法（怎么让 AI 代工） */}
                <div className="mix-guide-actions">
                    <button type="button" className="mix-guide-btn" onClick={() => setStructureOpen(true)}>
                        <FileText size={14} />
                        <span>Struktur Prompt</span>
                    </button>
                    <button type="button" className="mix-guide-btn" onClick={() => setCraftOpen(true)}>
                        <BookOpen size={14} />
                        <span>Instruksi pembuatan untuk AI</span>
                    </button>
                </div>
            </div>
            <Field label={isCharacter ? "Nama Karakter" : "nama"} hint="Wajib diisi">
                <input className="mix-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={isCharacter ? "Nama karakter, yaitu {{char}} di dalam prompt" : `Beri item ini ${MIX_KIND_LABELS[kind]} Beri nama agar mudah dikenali di bar`} />
            </Field>
            <Field label="Deskripsi singkat">
                <input className="mix-input" value={hook} onChange={(e) => setHook(e.target.value)} placeholder="Jelaskan karakternya dalam satu kalimat, akan ditampilkan di kartu" />
            </Field>
            <Field label="Label" hint={`Maksimal ${MIX_TAG_MAX} 个`}>
                <input
                    className="mix-input"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="Pisahkan dengan tanda hubung atau koma, contoh: Perkotaan modern, cinta bertepuk sebelah tangan, reuni setelah lama berpisah"
                />
                {tags.length ? (
                    <div className="mix-tag-list" style={{ marginTop: 8 }}>
                        {tags.map((tag) => (
                            <span className="mix-tag" key={tag}>{tag}</span>
                        ))}
                    </div>
                ) : null}
                {tagsDropped > 0 ? (
                    <div className="mix-form-note">Kelebihan {MIX_TAG_MAX} tag tidak akan disimpan, sudah kelebihan {tagsDropped} buah.</div>
                ) : null}
            </Field>
            {/* 封面只有角色卡收：小票/装饰/尾调的列表封面由渲染效果自动生成，
                材料长什么样让代码自己说，也省一趟图片上传 */}
            {isCharacter ? (
                <Field label="Gambar Sampul" hint="Latar belakang pertaruhan, sangat disarankan untuk menyertakan">
                    <div className="mix-cover-picker">
                        {cover ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img className="mix-cover-preview" src={cover} alt="Sampul" />
                        ) : (
                            <div className="mix-cover-preview" />
                        )}
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            <button type="button" className="mix-pill-btn" onClick={() => fileRef.current?.click()}>Pilih gambar</button>
                            {cover ? (
                                <button type="button" className="mix-pill-btn" data-tone="ghost" onClick={() => setCover("")}>Menghapus</button>
                            ) : null}
                        </div>
                        <input
                            ref={fileRef}
                            type="file"
                            accept="image/*"
                            style={{ display: "none" }}
                            onChange={(e) => { void handleCoverFile(e.target.files?.[0]); e.target.value = ""; }}
                        />
                    </div>
                </Field>
            ) : null}
            {isCharacter ? (
                <>
                    {/* 资料编辑模式：分框表单 = 每框一个 ##；一框式 = 两段正文自己排 ## 小节。
                        切换会把已填的内容换算到另一边（分框→一框式无损，反向认不出的并进兜底框） */}
                    <Field label="Format Penulisan Profil">
                        <div className="mix-subtabs" style={{ margin: 0 }} role="tablist" aria-label="Mode Edit Profil">
                            <button
                                type="button"
                                role="tab"
                                data-active={profileMode === "form" ? "true" : undefined}
                                aria-selected={profileMode === "form"}
                                onClick={() => { if (profileMode !== "form") requestSwitchToForm(); }}
                            >
                                Isi per Kotak
                            </button>
                            <button
                                type="button"
                                role="tab"
                                data-active={profileMode === "freeform" ? "true" : undefined}
                                aria-selected={profileMode === "freeform"}
                                onClick={() => { if (profileMode !== "freeform") switchToFreeform(); }}
                            >
                                Satu Kotak
                            </button>
                        </div>
                        <div className="mix-form-note">
                            {profileMode === "freeform"
                                ? "Dua kotak besar masing-masing sesuai dengan bagian prompt, baris yang dimulai dengan ## adalah judul subbagian, dapat ditambah, dihapus, atau diubah. Nama karakter disediakan oleh kotak nama di atas, tidak perlu ditulis di dalam kotak."
                                : "Judul setiap kotak adalah judul ## di dalam prompt. Jika merasa terlalu banyak kotak, Anda dapat beralih ke mode satu kotak, dan konten yang telah diisi akan otomatis digabungkan."}
                        </div>
                    </Field>
                    {profileMode === "freeform" ? (
                        <>
                            <Field label="Profil Karakter" hint="Masuk ke bagian &quot;Profil Karakter&quot;">
                                <textarea
                                    className="mix-textarea"
                                    style={{ minHeight: 220 }}
                                    value={profileText}
                                    onChange={(e) => setProfileText(e.target.value)}
                                    placeholder={"Contoh:\n## Informasi Dasar\n27 tahun / 183cm / Pegawai shift malam minimarket\n\n## Kepribadian\nMulut mengeluh tapi tangan jujur, benci repot tapi tidak pernah benar-benar menolak orang\n\n## Penampilan\nTinggi kurus, selalu menggulung lengan jaket seragam sampai siku\n\n## Latar Belakang\nPindah dari kampung halaman tiga tahun lalu, kuliah malam di siang hari"}
                                />
                            </Field>
                            <Field label="Dunia & Alur Cerita" hint="Masuk ke bagian &quot;Dunia & Alur Cerita&quot;">
                                <textarea
                                    className="mix-textarea"
                                    style={{ minHeight: 220 }}
                                    value={worldText}
                                    onChange={(e) => setWorldText(e.target.value)}
                                    placeholder={"Contoh:\n## Pandangan Dunia\nKota modern biasa, tanpa latar belakang supernatural\n\n## Pemahaman Awal tentang {{user}}\nHanya tahu Anda adalah pelanggan tetap yang datang tiga kali seminggu, tidak tahu namanya\n\n## Hubungan & Identitas\nPelanggan tetap (pemahaman diam-diam yang halus) / Rekan kerja baru (dia yang membimbing Anda)\n\n## Alur Cerita Saat Ini\nMalam berhujan, sepuluh menit sebelum tutup, hanya tersisa kalian berdua di toko\n\n## Pengaturan Tambahan\nManajer toko Lao Zhou hanya muncul di shift siang"}
                                />
                            </Field>
                        </>
                    ) : (
                        <>
                        <Field label="Informasi Dasar"><textarea className="mix-textarea" value={baseInfo} onChange={(e) => setBaseInfo(e.target.value)} placeholder="Contoh: 27 tahun / 183cm / Pegawai shift malam minimarket" /></Field>
                        <Field label="karakter"><textarea className="mix-textarea" value={personality} onChange={(e) => setPersonality(e.target.value)} placeholder="Contoh: Mulut mengeluh tapi tangan jujur, benci repot tapi tidak pernah benar-benar menolak orang" /></Field>
                        <Field label="Penampilan"><textarea className="mix-textarea" value={appearance} onChange={(e) => setAppearance(e.target.value)} placeholder="Contoh: Tinggi kurus, selalu menggulung lengan jaket seragam sampai siku, ada bekas tindikan di telinga kiri" /></Field>
                        <Field label="Latar Belakang"><textarea className="mix-textarea" value={background} onChange={(e) => setBackground(e.target.value)} placeholder="Contoh: Pindah dari kampung halaman tiga tahun lalu, kuliah malam di siang hari, shift malam untuk membayar uang kuliah" /></Field>
                        <Field label="Pandangan Dunia"><textarea className="mix-textarea" value={worldview} onChange={(e) => setWorldview(e.target.value)} placeholder="Dunia tempat cerita terjadi. Contoh: Kota modern biasa, tanpa latar belakang supernatural" /></Field>
                        <Field label={"Pemahaman awal tentang {{user}}"}><textarea className="mix-textarea" value={cognition} onChange={(e) => setCognition(e.target.value)} placeholder="Seberapa banyak karakter mengenal Anda di awal. Contoh: Hanya tahu Anda adalah pelanggan tetap yang datang tiga kali seminggu, tidak tahu nama" /></Field>
                        <Field label="Hubungan & Identitas"><textarea className="mix-textarea" value={relations} onChange={(e) => setRelations(e.target.value)} placeholder="Peran apa yang dapat diambil pemain dan hubungan masing-masing. Contoh: Pelanggan tetap (pemahaman halus) / Kolega baru (dia membimbingmu)" /></Field>
                        <Field label="Alur Cerita Saat Ini"><textarea className="mix-textarea" value={plot} onChange={(e) => setPlot(e.target.value)} placeholder="Dari momen mana cerita dimulai. Contoh: Malam hujan, sepuluh menit sebelum tutup, hanya tersisa kalian berdua di toko" /></Field>
                        <Field label="Pengaturan Tambahan"><textarea className="mix-textarea" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Karakter pendukung, istilah khusus, lokasi, dll. Contoh: Manajer Lao Zhou hanya muncul pada shift siang; &quot;Kabinet No. 3&quot; adalah kode rahasia di antara mereka" /></Field>
                        </>
                    )}
                    <Field label="Dialog Pembuka" hint="Wajib, tulis beberapa pilihan pembuka untuk pemain, pisahkan dengan baris terpisah ---">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 130 }}
                            value={openingsText}
                            onChange={(e) => setOpeningsText(e.target.value)}
                            placeholder={"Babak pertama cerita, diucapkan oleh karakter.\n\nContoh:\n【Toko Serba Ada · Sepuluh menit sebelum tutup】\nDia merapikan tusuk sate oden, mengangkat pandangannya menatapmu. \"Lembur selarut ini lagi hari ini?\"\n---\nMalam hujan, dia berdiri di depan pintu toko memegang payudara, seolah sudah menunggu lama."}
                        />
                    </Field>
                    <Field label="Contoh Dialog" hint="Titik jangkar gaya bahasa, bukan plot yang sudah terjadi">
                        <div className="mix-example-list">
                            {examples.map((example, i) => (
                                <div className="mix-example-row" key={i}>
                                    <button
                                        type="button"
                                        className="mix-example-role"
                                        data-role={example.role}
                                        onClick={() => setExamples((prev) => prev.map((e, idx) => (
                                            idx === i ? { ...e, role: e.role === "user" ? "char" : "user" } : e
                                        )))}
                                    >
                                        {example.role === "user" ? "Pemain" : "Karakter"}
                                    </button>
                                    <textarea
                                        className="mix-textarea"
                                        style={{ minHeight: 56 }}
                                        value={example.text}
                                        onChange={(e) => setExamples((prev) => prev.map((item, idx) => (
                                            idx === i ? { ...item, text: e.target.value } : item
                                        )))}
                                        placeholder={example.role === "user" ? "Apa yang akan dikatakan pemain" : "Bagaimana karakter harus menjawab"}
                                    />
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => setExamples((prev) => prev.filter((_, idx) => idx !== i))}
                                        aria-label="Hapus putaran ini"
                                    >
                                        <Trash2 size={15} />
                                    </button>
                                </div>
                            ))}
                            <button
                                type="button"
                                className="mix-pill-btn"
                                onClick={() => setExamples((prev) => [
                                    ...prev,
                                    { role: prev.length && prev[prev.length - 1].role === "user" ? "char" : "user", text: "" },
                                ])}
                            >
                                <Plus size={13} style={{ verticalAlign: "-2px" }} /> Tambah satu putaran
                            </button>
                        </div>
                    </Field>
                    <Field label="Kanvas Pembuka" hint="Opsional, HTML; ditampilkan di atas penutup sampul saat mengklik kartu, tidak masuk ke prompt">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 170 }}
                            value={canvas}
                            onChange={(e) => setCanvas(e.target.value)}
                            placeholder={"这张卡的门面页：大标题、诗句、标签、给读者的说明，版面由你排。\n\n例：\n<div style=\"padding:28px 6px;color:#fff;font:14px/2 serif\">\n  <h1 style=\"font-size:34px;letter-spacing:.3em\">晏迟</h1>\n  <p style=\"opacity:.65\">便利店夜班 · 冷白皮</p>\n  <p style=\"margin-top:22px\">「今天也加班到这个点？」</p>\n</div>"}
                        />
                    </Field>
                    <MixPreviewInline
                        label="Kanvas Pratinjau"
                        target={{ kind: "canvas", html: canvas, cover }}
                        disabled={!canvas.trim()}
                    />
                </>
            ) : null}
            {kind === "persona" ? (
                <>
                    <Field label="Nama Anda" hint="Opsional, karakter akan memanggilmu dengan ini; biarkan kosong untuk menggunakan &quot;Kamu&quot;">
                        <input className="mix-input" value={personaUserName} onChange={(e) => setPersonaUserName(e.target.value)} placeholder="Contoh: A-Che" />
                    </Field>
                    <Field label="Persona Pengguna" hint="Wajib, dapat menggunakan {{char}} / {{user}}">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 170 }}
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            placeholder={"Contoh:\n{{user}}: 22 tahun, mahasiswa jurusan ilustrasi, anak kenalan lama yang menumpang di keluarga Jiang.\n- Patuh di permukaan, sebenarnya selalu mengumpulkan keberanian untuk pergi.\n- Takut petir; mengepalkan tangan kirinya saat berbohong."}
                        />
                    </Field>
                </>
            ) : null}
            {kind === "preface" || kind === "base" || kind === "flavor" || kind === "glass" || kind === "strength" || kind === "checklist" ? (
                <Field label={TEXT_FIELD_COPY[kind].label} hint="Wajib, dapat menggunakan {{char}} / {{user}}">
                    <textarea
                        className="mix-textarea"
                        style={{ minHeight: 170 }}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        placeholder={TEXT_FIELD_COPY[kind].placeholder}
                    />
                </Field>
            ) : null}
            {kind === "preface" ? (
                <Field label="Judul Bagian Kustom" hint="Opsional, sesuaikan kata-kata judul setiap bagian agar sesuai dengan nada mukaddimah; biarkan kosong untuk menggunakan bawaan. Referensi silang dalam prompt akan ikut berubah">
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        {(Object.keys(MIX_SECTION_TITLE_DEFAULTS) as MixSectionTitleKey[]).map((key) => (
                            <input
                                key={key}
                                className="mix-input"
                                value={sectionTitles[key] ?? ""}
                                placeholder={MIX_SECTION_TITLE_DEFAULTS[key]}
                                onChange={(e) => setSectionTitles((prev) => ({ ...prev, [key]: e.target.value }))}
                            />
                        ))}
                    </div>
                </Field>
            ) : null}
            {kind === "ticket" ? (
                <>
                    <Field label="kontrak ekspor" hint="Wajib, beri tahu AI data apa yang harus dilaporkan setiap putaran dan dalam format apa">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 130 }}
                            value={contract}
                            onChange={(e) => setContract(e.target.value)}
                            placeholder={"Contoh:\nLaporkan baris demi baris berdasarkan kelompok berikut setiap putaran, nama kunci tetap tidak berubah:\n【Inti】\nAfinitas: Bilangan bulat 0-100, dicatat dalam tanda kurung dengan perubahan dan alasan, mis. 62 (+3, membelasakanku)\nTahap Hubungan: Asing/Menyelidiki/Mendekat/Terikat Salah satu\n【Dia Saat Ini】\nEkspresi Aksi: Kalimat lengkap dengan detail, tulis hingga tindakan kecil\nPakaian: Spesifik untuk item tunggal dan status\nOS Batin: Satu kalimat sudut pandang pertama, 20~40 kata, bisa berisi keluhan\n【Bagian】\nGosip Hari Ini: Gosip atau rumor dua atau tiga kalimat dalam satu paragraf"}
                        />
                    </Field>
                    <Field label="Kode Render" hint="Wajib, HTML+CSS+JS, gambar teks asli di atas menjadi kartu">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 180 }}
                            value={renderHtml}
                            onChange={(e) => setRenderHtml(e.target.value)}
                            placeholder={"Teks asli yang dilaporkan AI dimasukkan langsung menggunakan {{RAW}}, atau dibaca window.TICKET_RAW di JS.\n\nContoh:\n<div style=\"padding:12px;border-radius:10px;background:#1c1c26;color:#d9b06a\">\n  <pre>{{RAW}}</pre>\n</div>"}
                        />
                    </Field>
                    <Field label="Data Contoh Pratinjau" hint="Buat secara acak untuk menguji efek rendering">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            value={previewRaw}
                            onChange={(e) => setPreviewRaw(e.target.value)}
                            placeholder={"Buat sesuai dengan kontrak di atas, contoh:\nAfinitas: 62\nSuasana Hati: Keras kepala\nBerpikir Saat Ini: Ingin membuatmu duduk lebih lama"}
                        />
                    </Field>
                    <Field label="Riwayat Pengembalian" hint="Apakah teks asli dalam cangkang dari putaran sebelumnya harus dikembalikan ke AI; secara default hanya mengembalikan putaran terakhir - kelanjutan status dan demonstrasi format sudah cukup, permainan panjang tidak membuang token">
                        <div className="mix-feed-seg">
                            <button type="button" data-on={historyFeed === "none" ? "true" : undefined} onClick={() => setHistoryFeed("none")}>Tidak dikembalikan</button>
                            <button type="button" data-on={historyFeed === "latest" ? "true" : undefined} onClick={() => setHistoryFeed("latest")}>Hanya putaran terakhir (bawaan)</button>
                            <button type="button" data-on={historyFeed === "all" ? "true" : undefined} onClick={() => setHistoryFeed("all")}>Semua putaran</button>
                        </div>
                    </Field>
                    <Field label="Item yang diingat" hint="Nilai yang diingat akan terus terbawa dan dapat digunakan untuk mengatur &quot;kapan muncul&quot; suatu materi; nilai putaran sebelumnya akan disimpan jika tidak terpilih">
                        {contractFieldNames.length ? (
                            <div className="mix-var-suggest">
                                <span>Mengenali item-item ini dalam kontrak:</span>
                                {contractFieldNames.map((name) => {
                                    const added = vars.some((v) => v.name.trim() === name);
                                    return (
                                        <button
                                            type="button"
                                            className="mix-var-chip"
                                            data-on={added ? "true" : undefined}
                                            key={name}
                                            onClick={() => setVars((prev) => (added
                                                ? prev.filter((v) => v.name.trim() !== name)
                                                : [...prev, { name }]))}
                                        >
                                            {name}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : null}
                        {vars.length ? (
                            <div className="mix-var-list">
                                {vars.map((item, index) => (
                                    <div className="mix-var-row" key={index}>
                                        <input
                                            className="mix-input"
                                            value={item.name}
                                            placeholder="Nama item (sama persis dengan penulisan di kontrak)"
                                            onChange={(e) => setVars((prev) => prev.map((v, i) => (i === index ? { ...v, name: e.target.value } : v)))}
                                        />
                                        <input
                                            className="mix-input mix-var-initial"
                                            value={item.initial ?? ""}
                                            placeholder="Nilai awal"
                                            onChange={(e) => setVars((prev) => prev.map((v, i) => (i === index ? { ...v, initial: e.target.value } : v)))}
                                        />
                                        <button
                                            type="button"
                                            className="mix-icon-btn"
                                            onClick={() => setVars((prev) => prev.filter((_, i) => i !== index))}
                                            aria-label="Hapus"
                                        >
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="mix-var-empty">Belum ada item yang diingat - klik field di kontrak di atas, atau tambahkan secara manual.</div>
                        )}
                        <button type="button" className="mix-stack-add" onClick={() => setVars((prev) => [...prev, { name: "" }])}>
                            <Plus size={15} /> Tambah item manual
                        </button>
                    </Field>
                    <MixPreviewInline
                        label="Pratinjau struk"
                        target={{ kind: "ticket", html: renderHtml, raw: previewRaw }}
                        disabled={!renderHtml.trim()}
                    />
                </>
            ) : null}
            {kind === "mechanism" ? (
                <>
                    <Field label="Mode eksekusi">
                        <label className="flex items-center gap-3 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                            <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} />
                            <span className="menu-label flex-1">Mode tepercaya: Kode berjalan langsung di halaman permainan</span>
                        </label>
                        <div className="mix-form-note">
                            {trusted
                                ? "Tanpa sandbox. Kode bisa mengambil DOM mentah dari teks setiap putaran untuk digambar sesuka hati, bisa terhubung ke internet, dan mengakses data seluruh ponsel mini. Pemain akan melihat peringatan risiko saat memasangnya, aktifkan hanya jika Anda tahu apa yang Anda tulis. Dalam mode ini, \"Kode antarmuka\" tidak digunakan, antarmuka digambar menggunakan mix.slot di dalam kode."
                                : "Secara default berjalan di sandbox tanpa internet: fungsi kait (hook) adalah fungsi murni, antarmuka ada di dalam iframe dan tidak dapat mengakses halaman. Aktifkan mode tepercaya jika ingin merender secara bebas ke dalam teks seperti plugin."}
                        </div>
                    </Field>
                    <Field label={trusted ? "Kode" : "Logika kait (hook)"} hint={trusted ? "Dieksekusi sekali saat masuk pertandingan, gunakan mix untuk mendaftarkan slot dan kait" : "Bisa dikosongkan. Penyimpanan dibagi bersama dengan antarmuka di bawah"}>
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 200 }}
                            value={script}
                            onChange={(e) => setScript(e.target.value)}
                            placeholder={trusted ? "信任模式：整段代码进对局时在页面里执行一次，用 mix 登记坑位和钩子。\n\nmix.slot(名字, (el, ctx) => { … return 清理函数 })   坑位：turn 每轮正文下方一块 / prose 每轮正文容器本身 / float 铺满对局画面的悬浮层 / bottom 最新一轮之下\n  ctx: { turnId, text, index, state, store, charName, userName }\nmix.on(时机, fn)   sessionStart / beforeSend / rawReply / afterReply / sessionEnd（与沙盒同一套 ctx 与返回；rawReply 在剥状态栏前收 ctx.raw、可返回 raw）；dialogue 收 { id, text, turnId }\nmix.state / mix.store / mix.setState(obj) / mix.setStore(obj) / mix.say(text) / mix.toast(text)\nmix.call(连接器名, 参数) → Promise<{status, data}> / mix.play(id, 音频, type) / mix.stop() / mix.mark(id, 状态) / mix.dialogueButton({icon, title}) / mix.refresh()\n\n例：每轮正文下面画一行按钮，点了以玩家身份发言\nmix.slot('turn', function (el, ctx) {\n  el.innerHTML = '<button>继续</button>';\n  el.querySelector('button').onclick = function () { mix.say('（继续）'); };\n});\nmix.on('afterReply', function (ctx) { return { store: { 轮数: String(ctx.turnCount) } }; });" : "每个函数收一份 ctx，返回一个对象（不返回就是什么都不改）。\nctx: { turnCount, state, store, charName, userName, text, ticketRaw, encoreRaw, lastReply（发送前：最近一条 AI 消息将发给模型的全文） }\n可返回: { text, note, sections, lastReply（整条换掉最近一条 AI 消息，只改请求不落库）, state, store }\n\n例：玩家打「/掷骰」时换成一段带结果的指令\nfunction onBeforeSend(ctx) {\n  if (ctx.text !== \"/掷骰\") return;\n  var n = 1 + Math.floor(Math.random() * 20);\n  return { text: \"（我掷出了 \" + n + \" 点）\" };\n}\n\n例：连着三轮好感度上涨就提醒一次\nfunction onAfterReply(ctx) {\n  var up = Number(ctx.store.连涨 || 0);\n  return { store: { 连涨: String(up + 1) } };\n}"}
                        />
                    </Field>
                    {trusted ? null : (
                    <Field label="Kode antarmuka" hint="HTML + CSS + JS, berjalan di sandbox; tentukan posisi gambar, ukuran, dan apakah akan menggunakan cangkang luar menggunakan window.mix di sini">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 160 }}
                            value={panelHtml}
                            onChange={(e) => setPanelHtml(e.target.value)}
                            placeholder={"<div style=\"padding:10px\">这里是常驻面板</div>\n\nwindow.mix\n  move(x, y) / size(w, h)         挪自己、改大小（占对局画面的百分比）\n  design(px)                      按多宽排版，画完整体缩放到面板大小；0 = 跟着面板走\n  fit(px)                         报内容多高\n  chrome(on) / plate(on)          要不要应用画的标题条 / 底板，默认都不画\n  drag(on) / resize(on)           玩家能不能拖、能不能缩放\n  z(n)                            叠放次序 0–9\n  grab()                          在自己画的标题条上 pointerdown 时调，接着由应用接管拖动\n  setStore(obj) / setState(obj)   写存储 / 写记住的值\n  say(text)                       以玩家身份说一句\n  dialogueButton({icon, title})   在每句「对白」后画一颗按钮，点了收到 window.onMixDialogue({ id, text, turnId })\n  call(name, params)              请宿主代调玩家配的连接器，返回 Promise<{status, data}>\n  mark(id, state)                 对白按钮状态回报：busy / playing / 空串\n  play(id, audio, type) / stop()  让宿主放一段音频（data: URL / ArrayBuffer / Uint8Array / Blob）\n  toast(text)                     给玩家弹一句短提示\nwindow.MIX_STATE / window.MIX_STORE  当前的值\nwindow.onMixDialogue({id, text, turnId})  玩家点了某句对白后的按钮（材料声明了对白按钮才有）\nwindow.onMixSync(state, store)       值变了会回调"}
                        />
                    </Field>
                    )}
                    <Field label="Konektor yang diperlukan" hint="Opsional, dipisahkan dengan koma">
                        <input
                            className="mix-input"
                            value={connectorsText}
                            onChange={(e) => setConnectorsText(e.target.value)}
                            placeholder={'Contoh: tts. Di dalam antarmuka, mix.call("tts", { text }) akan meminta host untuk memanggil konektor dengan nama yang sama yang telah disiapkan pemain'}
                            spellCheck={false}
                        />
                        <div className="mix-form-note">
                            Konektor adalah antarmuka eksternal yang disiapkan sendiri oleh pemain di lemari minuman (alamat dan kunci rahasia hanya tersimpan di perangkat lokal pemain), materi hanya mendeklarasikan namanya. Gunakan huruf kecil, angka, -, _ untuk nama.{" "}{connectorNames.length ? `Akan mendeklarasikan: ${connectorNames.join("、")}` : ""}
                        </div>
                    </Field>
                    <MixPreviewInline
                        label="Coba pasang"
                        target={{
                            kind: "mechanism",
                            name,
                            html: panelHtml,
                            layout: mixPanelLayoutOf({ layout: keptLayout, dock: keptDock, panelHtml }) ?? MIX_PANEL_DEFAULT_LAYOUT,
                            script,
                            connectors: connectorNames,
                            dialogueButton,
                            trusted,
                        }}
                        disabled={!panelHtml.trim() && !script.trim()}
                    />
                    <div className="mix-struct-note" style={{ marginTop: 10 }}>
                        {trusted
                            ? "Kode dalam mode tepercaya berjalan langsung di halaman, jika terjadi error akan muncul peringatan tetapi tidak akan merusak pertandingan. Penyimpanan berlaku satu per pertandingan, tetap ada meskipun keluar dan masuk lagi."
                            : "Tidak ada akses internet di sandbox, proses yang terlalu lama akan dihentikan. Penyimpanan berlaku satu per pertandingan, tetap ada meskipun keluar dan masuk lagi. Untuk memanggil antarmuka eksternal, wajib melalui konektor (mix.call)."}
                    </div>
                </>
            ) : null}
            {kind === "garnish" ? (
                <>
                    <Field label="CSS Antarmuka" hint="Wajib diisi, klik &quot;Coba pratinjau&quot; di bawah untuk referensi cepat nama kelas lengkap">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 190 }}
                            value={css}
                            onChange={(e) => setCss(e.target.value)}
                            placeholder={"Contoh: \n.mix-dialogue { color: #ffd479; font-weight: 600 }\n.mix-thought  { color: #8d7bf5 }\n.mix-scene    { letter-spacing: .5em }"}
                        />
                    </Field>
                    <MixPreviewInline
                        label="Coba pratinjau"
                        target={{ kind: "garnish", css }}
                        disabled={!css.trim()}
                    />
                </>
            ) : null}
            {kind === "encore" ? (
                <>
                    <Field label="kontrak ekspor" hint="Opsional; jika diisi, AI akan mengeluarkan sketsa kecil dalam pertandingan, jika dikosongkan akan menjadi sketsa statis murni">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 110 }}
                            value={encoreContract}
                            onChange={(e) => setEncoreContract(e.target.value)}
                            placeholder={"Beritahu AI apa yang harus ditulis dan dalam format apa; sketsa kecil secara default dimainkan setiap putaran. Contoh:\nAkhiri setiap putaran dengan pembaruan Momen terbaru miliknya: Baris pertama deskripsi teks \"Ilustrasi gambar\", baris kedua teks isi (gaya bahasa sesuai persona), lalu baris jumlah suka, dan setidaknya 5 balasan komentar — masing-masing dengan nama dan gaya bahasa, saling membalas atau melenceng dari topik, salah satunya adalah balasan berantai. Seluruh bagian terdiri dari belasan baris, mulai dari 200-300 kata, seperti postingan lengkap, jangan asal-asalan hanya 3-5 baris."}
                        />
                    </Field>
                    <Field label="Riwayat Pengembalian" hint="Apakah teks asli dalam cangkang dari putaran-putaran sebelumnya perlu dikirim kembali ke AI; secara default hanya mengirim putaran terakhir — contoh format sudah cukup, permainan panjang tidak memboroskan token">
                        <div className="mix-feed-seg">
                            <button type="button" data-on={historyFeed === "none" ? "true" : undefined} onClick={() => setHistoryFeed("none")}>Tidak dikembalikan</button>
                            <button type="button" data-on={historyFeed === "latest" ? "true" : undefined} onClick={() => setHistoryFeed("latest")}>Hanya putaran terakhir (bawaan)</button>
                            <button type="button" data-on={historyFeed === "all" ? "true" : undefined} onClick={() => setHistoryFeed("all")}>Semua putaran</button>
                        </div>
                    </Field>
                    <Field label="Kode Render" hint="Wajib diisi, HTML/JS; keluaran AI disuntikkan melalui {{RAW}} atau window.ENCORE_RAW, sketsa statis langsung ditampilkan">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 180 }}
                            value={html}
                            onChange={(e) => setHtml(e.target.value)}
                            placeholder={"Contoh: \n<div style=\"padding:14px;background:#14111c;border-radius:10px;color:#f2f0f7\">\n  <pre style=\"margin:0;white-space:pre-wrap\">{{RAW}}</pre>\n</div>"}
                        />
                    </Field>
                    <Field label="Data Contoh Pratinjau" hint="Opsional, mensimulasikan keluaran sketsa kecil AI untuk uji render">
                        <textarea className="mix-textarea" data-code="true" value={encorePreviewRaw} onChange={(e) => setEncorePreviewRaw(e.target.value)} />
                    </Field>
                    <MixPreviewInline
                        label="Jalankan"
                        target={{ kind: "encore", html, raw: encorePreviewRaw }}
                        disabled={!html.trim()}
                    />
                </>
            ) : null}
            {kind === "filter" ? (
                <>
                    <Field label="Aturan pembersihan" hint="Dieksekusi secara berurutan dari atas ke bawah; pencarian adalah Regex JS (secara otomatis menyertakan g), penggantian dapat menggunakan $1 untuk merujuk ke grup tangkapan, kosongkan untuk menghapus">
                        <div className="mix-example-list">
                            {rules.map((rule, i) => (
                                <div className="mix-filter-rule" key={i} data-bad={filterTest.badIndexes.includes(i) ? "true" : undefined}>
                                    <div className="mix-filter-rule-main">
                                        <input
                                            className="mix-input"
                                            data-code="true"
                                            value={rule.find}
                                            onChange={(e) => setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, find: e.target.value } : r)))}
                                            placeholder="Cari (Regex), contoh: \*\*|——+"
                                        />
                                        <input
                                            className="mix-input"
                                            data-code="true"
                                            value={rule.replace}
                                            onChange={(e) => setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, replace: e.target.value } : r)))}
                                            placeholder="Ganti dengan (kosong = hapus)"
                                        />
                                        {filterTest.badIndexes.includes(i) ? <div className="mix-filter-rule-bad">Penulisan Regex salah, aturan ini tidak akan aktif</div> : null}
                                    </div>
                                    <button
                                        type="button"
                                        className="mix-filter-mode"
                                        data-mode={rule.mode}
                                        onClick={() => setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, mode: r.mode === "display" ? "context" : "display" } : r)))}
                                        title="Hanya Tampilan: Simpan asli, ganti saat render, semua riwayat langsung aktif; Masuk Konteks: Bersihkan sebelum masuk, riwayat yang dikirim ke model juga sudah dibersihkan, hanya berlaku untuk balasan baru"
                                    >
                                        {rule.mode === "display" ? "Hanya Tampilan" : "Masuk Konteks"}
                                    </button>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => setRules((prev) => prev.filter((_, idx) => idx !== i))}
                                        aria-label="Hapus aturan ini"
                                    >
                                        <Trash2 size={15} />
                                    </button>
                                </div>
                            ))}
                            <button
                                type="button"
                                className="mix-pill-btn"
                                onClick={() => setRules((prev) => [...prev, { find: "", replace: "", mode: "display" }])}
                            >
                                <Plus size={13} style={{ verticalAlign: "-2px" }} /> Tambah aturan
                            </button>
                        </div>
                    </Field>
                    <Field label="Uji coba" hint="Tempel sampel teks, langsung lihat hasil setelah semua aturan dijalankan">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 90 }}
                            value={filterSample}
                            onChange={(e) => setFilterSample(e.target.value)}
                            placeholder={"Contoh:\n**Dia berhenti sejenak**——「Hmm... hari ini lembur juga?」"}
                        />
                        {filterSample ? (
                            <div className="mix-filter-result">{filterTest.result || "(Semua telah dikosongkan)"}</div>
                        ) : null}
                    </Field>
                </>
            ) : null}
            {structureOpen ? inOverlay(<MixStructureSheet highlight={kind} onClose={() => setStructureOpen(false)} />) : null}
            {craftOpen ? inOverlay(<MixCraftSheet kind={kind} onClose={() => setCraftOpen(false)} />) : null}
            {modeConfirm ? inOverlay(
                <MixConfirm
                    title="Beralih kembali ke pengisian terkotak?"
                    body={`Ya ${modeConfirm.unmatched} Bagian konten tidak cocok dengan kotak mana pun (bagian tambahan sendiri atau prosa tanpa judul). Konten tidak akan hilang, akan diturunkan menjadi ### Subjudul dan masuk ke akhir kotak "Latar Belakang" atau "Pengaturan Tambahan".`}
                    confirmText="Beralih ke Kotak"
                    onConfirm={applySwitchToForm}
                    onCancel={() => setModeConfirm(null)}
                />,
            ) : null}
            {error ? <div style={{ color: "#e2a3a3", fontSize: 12, marginTop: 12 }}>{error}</div> : null}
            <div className="mix-form-footer">
                <button type="button" className="mix-ghost-btn" onClick={onCancel}>Batal</button>
                <button type="button" className="mix-brew-btn" onClick={handleSave}>Simpan ke Lemari</button>
            </div>
        </div>
    );
}
