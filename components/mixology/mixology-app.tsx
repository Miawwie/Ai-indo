"use client";

// 独家特调 · App 主壳：酒材/配方（官网在线共享页）/ 吧台（单槽轮盘调配）/
// 酒柜（十类材料 TAG + 瀑布与列表）/ 对局（酒局记录）。
// 视觉：近黑 + 紫罗兰 + 琥珀金的暗色酒吧质感，见 styles/mixology.css。

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
    Archive, ChevronLeft, Copy, Download, GlassWater, ImageDown, Martini, MoreHorizontal, Pencil, Play, Plug, Plus, RefreshCw, Share2, SlidersHorizontal, Trash2, Upload, Users, Wine, X } from "lucide-react";
import {
    clearMixMaterialPublished,
    clearMixRecipePublished,
    deleteMixMaterial,
    deleteMixRecipe,
    deleteMixSession,
    getMixBuiltin,
    getMixMaterial,
    isMixBuiltinId,
    listMixPickables,
    MIX_CABINET_UPDATED_EVENT,
    loadMixCabinet,
    loadMixProfile,
    loadMixRecipes,
    loadMixSessions,
    markMixMaterialSynced,
    markMixRecipeSynced,
    saveMixMaterial,
    saveMixProfile,
    saveMixRecipe,
    type MixProfile,
} from "@/lib/mixology/storage";
import { mixRoundCount, runMixSessionStart, startMixSession } from "@/lib/mixology/engine";
import { disposeMixSandboxesForMaterial } from "@/lib/mixology/mechanism-runtime";
import { mixKindRunsActiveCode } from "@/lib/mixology/types";
import {
    createMixId,
    MIX_KIND_LABELS,
    MIX_KIND_SECTION_LABELS,
    MIX_SLOT_ORDER,
    mixCloudState,
    mixKindHasCover,
    type MixCharacterCard,
    type MixMaterial,
    type MixMaterialKind,
    type MixRecipe,
    type MixSession,
    mixSlotEntries,
    mixSlotFirstId,
    type MixSlotEntry,
} from "@/lib/mixology/types";
import { fetchCurrentAccount } from "@/lib/account-client";
import { MixHallGoneError, shareHallMaterial, shareHallRecipe, updateHallMaterial, updateHallRecipe } from "@/lib/mixology/hall-client";
import { exportMixMaterial, exportMixMaterialPng, exportMixRecipeFile, importMixRecipePack, mixTrustedMechanismNames, parseMixMaterialsFromJson, parseMixMaterialsFromPng, parseMixRecipeFile } from "@/lib/mixology/transfer";
import { MixMaterialEditor } from "./mixology-editor";
import { MixMatAutoCover, mixMatHasAutoCover } from "./mixology-preview";
import { MixologyGame } from "./mixology-game";
import { CommentThread, MixologyHall } from "./mixology-hall";
import { AuthorAvatar, KindGlyph, MatCard, MaterialDetail, MixConfirm, MixTagList, SealedNote, formatMixTime } from "./mixology-shared";
import { MixConnectorSheet } from "./connector-sheet";
import { MixSlotEditor } from "./slot-editor";
import { describeMixCondition } from "@/lib/mixology/state";

/** 头像统一压成 192px JPEG dataURL 的小圆图，随发布上云也不占地方 */
async function readAvatarFile(file: File): Promise<string> {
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
    const size = 192;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const scale = Math.max(size / img.width, size / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    canvas.getContext("2d")?.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    return canvas.toDataURL("image/jpeg", 0.85);
}

type MixTab = "menu" | "hall" | "bar" | "cabinet" | "games";

// ── 主组件 ──

export function MixologyApp({ onClose }: { onClose: () => void }) {
    const [tab, setTab] = useState<MixTab>("bar");
    const [cabinet, setCabinet] = useState<MixMaterial[]>(() => loadMixCabinet());
    const [recipes, setRecipes] = useState<MixRecipe[]>(() => loadMixRecipes());
    const [sessions, setSessions] = useState<MixSession[]>(() => loadMixSessions());
    const [cabinetKind, setCabinetKind] = useState<MixMaterialKind>("character");
    // 酒材/配方页手动刷新：令牌触发子组件重拉，loading 驱动头部图标旋转
    const [hallReload, setHallReload] = useState(0);
    const [hallLoading, setHallLoading] = useState(false);
    // 大厅（全部）/ 我的发布：头部刷新按钮左侧的滑动切换，两个在线页共用
    const [hallScope, setHallScope] = useState<"all" | "mine">("all");
    // 酒材页当前 TAG：状态在壳层，TAG 行渲染在滚动容器之外（真固定，不随橡皮筋回弹）
    const [hallKind, setHallKind] = useState<MixMaterialKind>("character");
    // 自己的账号 id：酒柜详情里的评论区用它判断"哪条评论可删"
    const [myId, setMyId] = useState("");
    // 创作者资料：发布到酒材/配方页时的署名与头像（酒柜头部可编辑）
    const [profile, setProfile] = useState<MixProfile>(() => loadMixProfile());
    const [profileOpen, setProfileOpen] = useState(false);
    // 连接器管理：玩家自己的外部接口配置（机括 mix.call 用），酒柜页头部打开
    const [connectorsOpen, setConnectorsOpen] = useState(false);
    const [profileName, setProfileName] = useState("");
    const [profileAvatar, setProfileAvatar] = useState("");
    const avatarFileRef = useRef<HTMLInputElement | null>(null);
    const [detail, setDetail] = useState<MixMaterial | null>(null);
    const [editor, setEditor] = useState<{ kind: MixMaterialKind; initial?: MixMaterial } | null>(null);
    const [barTab, setBarTab] = useState<"create" | "mine">("create");
    const [recipeMenu, setRecipeMenu] = useState<MixRecipe | null>(null);
    const [confirm, setConfirm] = useState<{
        title: string;
        body?: ReactNode;
        confirmText: string;
        tone?: "danger";
        run: () => void;
    } | null>(null);
    const [barSlots, setBarSlots] = useState<Partial<Record<MixMaterialKind, MixSlotEntry[]>>>({});
    /**
     * 吧台的"改搭配存回原杯"模式：装载导入配方时记下原杯，存杯直接覆写它
     * （保留 imported 标记与署名）。导入的配方内容动不了，但用哪件材料随便换。
     */
    const [barEditing, setBarEditing] = useState<MixRecipe | null>(null);
    const [slotPicker, setSlotPicker] = useState<MixMaterialKind | null>(null);
    const [slotEditor, setSlotEditor] = useState<MixMaterialKind | null>(null);
    const [nameSheetOpen, setNameSheetOpen] = useState(false);
    const [recipeName, setRecipeName] = useState("");
    const [openingPicker, setOpeningPicker] = useState<MixRecipe | null>(null);
    const [playing, setPlaying] = useState<string | null>(null);
    const [toast, setToast] = useState("");
    const [wheelIndex, setWheelIndex] = useState(0);
    const wheelRef = useRef<HTMLDivElement | null>(null);
    const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = useCallback((message: string) => {
        setToast(message);
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(""), 2200);
    }, []);

    /** 常驻型 toast：上传这类要等一会儿的动作挂着不消失，结束时用定时 toast 顶掉 */
    const showStickyToast = useCallback((message: string) => {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = null;
        setToast(message);
    }, []);

    useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

    useEffect(() => {
        let cancelled = false;
        void fetchCurrentAccount()
            .then((res) => { if (!cancelled && res.account) setMyId(res.account.id); })
            .catch(() => { /* 未登录/自部署：匿名浏览态 */ });
        return () => { cancelled = true; };
    }, []);

    const refresh = useCallback(() => {
        setCabinet(loadMixCabinet());
        setRecipes(loadMixRecipes());
        setSessions(loadMixSessions());
    }, []);

    // 小卷工具直写酒柜/配方后广播这个事件——不监听的话，App 开着时
    // 助手替用户建好的材料要等下一次自发操作才会出现在列表里
    useEffect(() => {
        const onExternalUpdate = () => refresh();
        window.addEventListener(MIX_CABINET_UPDATED_EVENT, onExternalUpdate);
        return () => window.removeEventListener(MIX_CABINET_UPDATED_EVENT, onExternalUpdate);
    }, [refresh]);

    /**
     * 从酒材页/大厅点「编辑」进来：那边已经把自己的作品取回本地了，
     * 这里负责切到酒柜、切到它所在的 TAG，并直接打开编辑页（仍带着云端关联）。
     */
    const openLocalEditor = useCallback((materialId: string) => {
        const material = getMixMaterial(materialId);
        if (!material) { showToast("Materi tidak ditemukan."); return; }
        refresh();
        setTab("cabinet");
        setCabinetKind(material.kind);
        setEditor({ kind: material.kind, initial: material });
    }, [refresh, showToast]);

    const cabinetFiltered = useMemo(
        () => cabinet.filter((m) => m.kind === cabinetKind),
        [cabinet, cabinetKind],
    );

    /** 吧台每格已放的材料实体（一格可能叠了多件，按顺序取全） */
    const slotMaterials = useMemo(() => {
        const map: Partial<Record<MixMaterialKind, MixMaterial[]>> = {};
        for (const kind of MIX_SLOT_ORDER) {
            const list: MixMaterial[] = [];
            for (const entry of mixSlotEntries(barSlots, kind)) {
                const found = getMixBuiltin(entry.materialId) ?? cabinet.find((m) => m.id === entry.materialId) ?? null;
                if (found && found.kind === kind) list.push(found);
            }
            if (list.length) map[kind] = list;
        }
        return map;
    }, [barSlots, cabinet]);

    /** 本杯小票里勾了「记住」的项：变量条件的可选项就是这些 */
    const barVarNames = useMemo(() => {
        const names: string[] = [];
        for (const material of slotMaterials.ticket ?? []) {
            if (material.kind !== "ticket") continue;
            for (const item of material.vars ?? []) {
                const name = item.name.trim();
                if (name && !names.includes(name)) names.push(name);
            }
        }
        return names;
    }, [slotMaterials]);

    const handleWheelScroll = useCallback(() => {
        const el = wheelRef.current;
        if (!el) return;
        const center = el.scrollLeft + el.clientWidth / 2;
        let best = 0;
        let bestDist = Infinity;
        Array.from(el.children).forEach((child, i) => {
            const c = child as HTMLElement;
            const mid = c.offsetLeft + c.offsetWidth / 2;
            const dist = Math.abs(mid - center);
            if (dist < bestDist) { bestDist = dist; best = i; }
        });
        setWheelIndex(best);
    }, []);

    const handleBrew = () => {
        if (!mixSlotEntries(barSlots, "character").length) {
            showToast("Pilih kartu karakter untuk slot pertama terlebih dahulu.");
            return;
        }
        // 存回原杯模式：不弹起名，直接覆写被装载的那杯（imported 与署名原样保留）
        if (barEditing) {
            saveMixRecipe({ ...barEditing, slots: { ...barSlots }, updatedAt: Date.now() });
            setBarSlots({});
            setBarEditing(null);
            refresh();
            setBarTab("mine");
            showToast(`「${barEditing.name} " telah diperbarui.`);
            return;
        }
        const character = slotMaterials.character?.[0];
        setRecipeName(character ? `${character.name} Racikan Khusus` : "Racikan Khusus Saya");
        setNameSheetOpen(true);
    };

    const handleSaveRecipe = () => {
        const name = recipeName.trim();
        if (!name) {
            showToast("Beri nama untuk racikan khusus ini.");
            return;
        }
        const recipe: MixRecipe = {
            id: createMixId("mixrec"),
            name,
            slots: { ...barSlots },
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
        saveMixRecipe(recipe);
        setNameSheetOpen(false);
        setBarSlots({});
        refresh();
        setBarTab("mine");
        showToast(`「${name} " telah masuk ke rencana.`);
    };

    const handleStartRecipe = (recipe: MixRecipe) => {
        const characterId = mixSlotFirstId(recipe.slots, "character");
        const card = characterId ? getMixMaterial(characterId) : null;
        if (!card || card.kind !== "character") {
            showToast("Kartu karakter untuk racikan ini sudah tidak ada di lemari minuman.");
            return;
        }
        if (card.openings.length > 1) {
            setOpeningPicker(recipe);
            return;
        }
        startWithOpening(recipe, 0);
    };

    const startWithOpening = (recipe: MixRecipe, openingIndex: number) => {
        try {
            const session = startMixSession(recipe, { openingIndex });
            // 开局钩子在后台补一笔（初始化机括的存储与记住的值），不挡跳转
            void runMixSessionStart(session.id);
            setOpeningPicker(null);
            refresh();
            setPlaying(session.id);
        } catch (error) {
            showToast(error instanceof Error ? error.message : "Gagal memulai permainan");
        }
    };

    const [sharing, setSharing] = useState(false);
    const importFileRef = useRef<HTMLInputElement | null>(null);
    const editorFileRef = useRef<HTMLInputElement | null>(null);
    // 换 key 强制重挂编辑器：表单各字段只在挂载时按 initial 初始化一次
    const [editorSeq, setEditorSeq] = useState(0);

    /**
     * 编辑器里的「上传替换」：用文件内容替掉表单，但身份与云端关联留在原件上——
     * id 不变，保存后覆盖同一条；已上架的那条也还认得它，点更新仍是覆盖而不是另发。
     */
    const handleEditorReplace = async (file: File | undefined) => {
        if (!file || !editor) return;
        try {
            const isPng = file.type === "image/png" || /\.png$/i.test(file.name);
            const materials = isPng
                ? parseMixMaterialsFromPng(await file.arrayBuffer())
                : parseMixMaterialsFromJson(await file.text());
            // 一件都认不出时解析函数自己会抛错，所以走到这里 materials 一定非空
            const picked = materials.find((m) => m.kind === editor.kind);
            if (!picked) {
                const kinds = [...new Set(materials.map((m) => MIX_KIND_LABELS[m.kind]))];
                showToast(`Tidak ada di dalam file ini ${MIX_KIND_LABELS[editor.kind]} , hanya ada ${kinds.join("、")}。`);
                return;
            }
            const keep = editor.initial;
            const apply = () => {
                setEditor({
                    kind: editor.kind,
                    initial: keep
                        ? {
                            ...picked,
                            id: keep.id,
                            createdAt: keep.createdAt,
                            publishedId: keep.publishedId,
                            publishedAt: keep.publishedAt,
                            author: keep.author,
                            authorAvatar: keep.authorAvatar,
                        } as MixMaterial
                        : picked,
                });
                setEditorSeq((n) => n + 1);
                showToast(`Formulir telah diubah ke konten " ${picked.name} ", belum disimpan.`);
            };
            // 编辑器里上传的文件带信任模式：和酒柜导入同一道明示，别让这条路绕过去
            if (picked.kind === "mechanism" && picked.trusted === true) {
                setConfirm({
                    title: "File ini adalah skill mode terpercaya",
                    body: <>「{picked.name}{" "}" kodenya{" "}<b>akan langsung berjalan di halaman pertandingan tanpa masuk ke sandbox</b>{" "}: Dapat menggambar ke teks utama, terhubung ke internet, dan membaca/menulis data di ponsel kecil ini.{" "}<br />{" "}Muat hanya jika Anda mempercayai sumbernya.</>,
                    confirmText: "Saya tahu, memuat",
                    run: apply,
                });
                return;
            }
            apply();
        } catch (error) {
            showToast(error instanceof Error ? error.message : "Gagal memuat");
        }
    };

    const handleImportFile = async (file: File | undefined) => {
        if (!file) return;
        try {
            const isPng = file.type === "image/png" || /\.png$/i.test(file.name);
            if (!isPng) {
                // 配方文件（整杯打包）：配方与材料按他人作品落库——搭配可换、内容不可改、不能发布
                const pack = parseMixRecipeFile(await file.text());
                if (pack) {
                    const finishPack = () => {
                        showToast(importMixRecipePack(pack));
                        refresh();
                    };
                    // 整杯打包里夹着信任模式的机括：和单件导入一样，入柜前明示
                    const trustedInPack = mixTrustedMechanismNames(pack.materials);
                    if (trustedInPack.length) {
                        setConfirm({
                            title: "Resep ini memiliki mekanisme mode tepercaya",
                            body: <>{trustedInPack.map((n) => `「${n}」`).join("、")}{" "}dari kode{" "}<b>akan langsung berjalan di halaman pertandingan tanpa masuk ke sandbox</b>{" "}: Dapat menggambar ke teks utama, terhubung ke internet, dan membaca/menulis data di ponsel kecil ini.{" "}<br />{" "}Impor hanya jika Anda memercayai sumbernya.</>,
                            confirmText: "Saya tahu, impor",
                            run: finishPack,
                        });
                        return;
                    }
                    finishPack();
                    return;
                }
            }
            const materials = isPng
                ? parseMixMaterialsFromPng(await file.arrayBuffer())
                : parseMixMaterialsFromJson(await file.text());
            const finish = () => {
                materials.forEach(saveMixMaterial);
                refresh();
                showToast(materials.length > 1 ? `Berhasil diimpor ${materials.length} item material.` : `「${materials[0].name} 」telah dimasukkan ke lemari.`);
            };
            // 文件里带信任模式的机括：入柜前明示（它不进沙盒，能碰本机数据）
            const trustedOnes = mixTrustedMechanismNames(materials);
            if (trustedOnes.length) {
                setConfirm({
                    title: "File tersebut memiliki mekanisme mode tepercaya",
                    body: <>{trustedOnes.map((n) => `「${n}」`).join("、")}{" "}dari kode{" "}<b>akan langsung berjalan di halaman pertandingan tanpa masuk ke sandbox</b>{" "}: Dapat menggambar ke teks utama, terhubung ke internet, dan membaca/menulis data di ponsel kecil ini.{" "}<br />{" "}Impor hanya jika Anda memercayai sumbernya.</>,
                    confirmText: "Saya tahu, impor",
                    run: finish,
                });
                return;
            }
            finish();
        } catch (error) {
            showToast(error instanceof Error ? error.message : "Impor gagal");
        }
    };

    const handleShareMaterial = async (material: MixMaterial) => {
        if (sharing) return;
        setSharing(true);
        showStickyToast(`「${material.name} 」sedang diunggah…`);
        try {
            if (material.publishedId) {
                await updateHallMaterial(material.publishedId, material);
                markMixMaterialSynced(material.id, material.publishedId);
                refresh();
                showToast(`" di halaman bahan ${material.name} 」telah diperbarui.`);
            } else {
                const entry = await shareHallMaterial(material);
                // 记住线上身份，之后改了本地就能推更新，也不会重复发布出一堆同名卡
                markMixMaterialSynced(material.id, entry.id);
                refresh();
                showToast(`「${material.name} 」telah dibagikan ke halaman bahan.`);
            }
        } catch (error) {
            if (error instanceof MixHallGoneError) {
                clearMixMaterialPublished(material.id);
                refresh();
                showToast("Telah dihapus dari halaman bahan, Anda dapat membagikannya lagi.");
            } else {
                showToast(error instanceof Error ? error.message : "Gagal membagikan");
            }
        } finally {
            setSharing(false);
        }
    };

    /**
     * 配方分享计划：配方线上只存"槽位引用"，材料各自以酒材页条目为身份。
     * - 官方出厂件：人人本地都有，builtin 引用，不上架；
     * - 从酒材页入柜的别人材料（id 就是线上 id）：直接引用；
     * - 自己的材料：没上架的要先上架（toPublish），改过没同步的要先推更新（toSync）；
     * - 旧版"随配方连料入柜"的材料线上没有条目，没法引用（blockers）。
     */
    const planShareRecipe = (recipe: MixRecipe) => {
        // 保留「条目 ↔ 材料」的配对：分享出去时顺序与生效条件都要跟着走
        const pairs = MIX_SLOT_ORDER
            .flatMap((k) => mixSlotEntries(recipe.slots, k)
                .map((entry) => {
                    const material = getMixBuiltin(entry.materialId) ?? cabinet.find((m) => m.id === entry.materialId) ?? null;
                    return material ? { entry, material } : null;
                }))
            .filter((pair): pair is { entry: MixSlotEntry; material: MixMaterial } => Boolean(pair));
        const materials = pairs.map((pair) => pair.material);
        const character = materials.find((m) => m.kind === "character");
        const own = materials.filter((m) => !isMixBuiltinId(m.id) && !m.imported);
        return {
            pairs,
            materials,
            character: character && character.kind === "character" ? character : null,
            toPublish: own.filter((m) => !m.publishedId),
            toSync: own.filter((m) => mixCloudState(m) === "dirty"),
            blockers: materials.filter((m) => m.imported && !m.id.startsWith("mxi_")),
        };
    };

    const handleShareRecipe = async (recipe: MixRecipe) => {
        if (sharing) return;
        const plan = planShareRecipe(recipe);
        if (!plan.character) {
            showToast("Koktail khusus ini kekurangan kartu karakter dan tidak dapat dibagikan.");
            return;
        }
        setSharing(true);
        showStickyToast(`「${recipe.name} 」sedang diunggah…`);
        try {
            // 第一步：把自己的材料推上云端——没上架的上架，改过的同步（云端丢失就重新上架）
            for (const material of plan.materials) {
                if (isMixBuiltinId(material.id) || material.imported) continue;
                if (!material.publishedId || mixCloudState(material) === "dirty") {
                    showStickyToast(`「${material.name} 」sedang diunggah…`);
                }
                if (!material.publishedId) {
                    const entry = await shareHallMaterial(material);
                    markMixMaterialSynced(material.id, entry.id);
                } else if (mixCloudState(material) === "dirty") {
                    try {
                        await updateHallMaterial(material.publishedId, material);
                        markMixMaterialSynced(material.id, material.publishedId);
                    } catch (error) {
                        if (!(error instanceof MixHallGoneError)) throw error;
                        const entry = await shareHallMaterial(material);
                        markMixMaterialSynced(material.id, entry.id);
                    }
                }
            }
            // 第二步：拿到最新的 publishedId 映射，拼出引用数组
            const fresh = loadMixCabinet();
            // 顺序 = pairs 的顺序（按槽位、格内自上而下），生效条件随件带上
            const parts = plan.pairs.map(({ entry, material }) => {
                const when = entry.when;
                const base = isMixBuiltinId(material.id)
                    ? { id: material.id, kind: material.kind, name: material.name, builtin: true as const }
                    : material.imported
                        ? { id: material.id, kind: material.kind, name: material.name }
                        : { id: fresh.find((m) => m.id === material.id)?.publishedId ?? material.publishedId ?? material.id, kind: material.kind, name: material.name };
                return when ? { ...base, when } : base;
            });
            showStickyToast(`「${recipe.name} 」Resep sedang diunggah…`);
            const character = plan.character;
            const input = {
                name: recipe.name,
                cover: character.cover ?? "",
                charName: character.charName,
                partNames: plan.materials.filter((m) => m.kind !== "character").map((m) => m.name).slice(0, 8),
                parts,
            };
            if (recipe.publishedId) {
                await updateHallRecipe(recipe.publishedId, input);
                markMixRecipeSynced(recipe.id, recipe.publishedId);
                refresh();
                showToast(`" di halaman resep ${recipe.name} 」telah diperbarui, bahan telah disinkronkan.`);
            } else {
                const entry = await shareHallRecipe(input);
                markMixRecipeSynced(recipe.id, entry.id);
                refresh();
                showToast(`「${recipe.name} 」telah dibagikan ke halaman resep.`);
            }
        } catch (error) {
            if (error instanceof MixHallGoneError) {
                clearMixRecipePublished(recipe.id);
                refresh();
                showToast("Telah dihapus dari halaman resep, Anda dapat membagikannya lagi.");
            } else {
                refresh(); // 材料可能已部分上架成功，把徽章刷出来
                showToast(error instanceof Error ? error.message : "Gagal membagikan");
            }
        } finally {
            setSharing(false);
        }
    };

    const handleDeleteMaterial = (material: MixMaterial) => {
        if (!deleteMixMaterial(material.id)) {
            showToast("Item resmi pabrik tidak dapat dihapus.");
            return;
        }
        setDetail(null);
        refresh();
        showToast(`「${material.name} 」telah dikeluarkan dari lemari.`);
    };

    // ── 对局画面全屏接管 ──
    if (playing) {
        return (
            <div className="mixology-app">
                <MixologyGame
                    sessionId={playing}
                    onBack={() => { setPlaying(null); refresh(); }}
                    onToast={showToast}
                />
                {confirm ? (
                <MixConfirm
                    title={confirm.title}
                    body={confirm.body}
                    confirmText={confirm.confirmText}
                    tone={confirm.tone}
                    onConfirm={() => { const run = confirm.run; setConfirm(null); run(); }}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}

            {toast ? <div className="mix-toast">{toast}</div> : null}
            </div>
        );
    }

    const openingCardId = openingPicker ? mixSlotFirstId(openingPicker.slots, "character") : undefined;
    const openingCard = openingCardId ? getMixMaterial(openingCardId) : null;

    // 酒柜详情里的评论区：自己发布过的（publishedId）或从酒材页整件入柜的
    // （imported 且 id 就是线上 id，前缀 mxi_）能对上线上条目；随配方连料入柜的
    // 材料 id 是作者本地 id，线上没有对应条目，不显示评论区。
    const detailHallId = detail
        ? detail.publishedId ?? (detail.imported && detail.id.startsWith("mxi_") ? detail.id : null)
        : null;

    return (
        <div className="mixology-app">
            <div className="mix-header">
                <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="penutup"><ChevronLeft size={20} /></button>
                <div className="mix-header-title">Eksklusif{" "}<em>Racikan Khusus</em></div>
                {tab === "cabinet" ? (
                    <>
                        <button
                            type="button"
                            className="mix-profile-chip"
                            onClick={() => {
                                setProfileName(profile.name ?? "");
                                setProfileAvatar(profile.avatar ?? "");
                                setProfileOpen(true);
                            }}
                            title="Profil Kreator: Tanda tangan dan avatar saat mempublikasikan ke halaman bahan/resep"
                        >
                            <AuthorAvatar name={profile.name || "SAYA"} avatar={profile.avatar} size={32} />
                            <span className="mix-profile-name">{profile.name || "Buat nama pena"}</span>
                            <Pencil size={12} />
                        </button>
                        <button type="button" className="mix-icon-btn" onClick={() => setConnectorsOpen(true)} aria-label="Konektor" title="Konektor: Antarmuka eksternal untuk mekanisme"><Plug size={17} /></button>
                        <button type="button" className="mix-icon-btn" onClick={() => importFileRef.current?.click()} aria-label="Impor bahan" title="Impor dari file"><Upload size={17} /></button>
                    </>
                ) : null}
                {tab === "menu" || tab === "hall" ? (
                    <>
                        <div className="mix-scope-toggle" role="tablist" aria-label="Alihkan jangkauan">
                            <button type="button" data-active={hallScope === "all" ? "true" : undefined} onClick={() => setHallScope("all")}>Lobi</button>
                            <button type="button" data-active={hallScope === "mine" ? "true" : undefined} onClick={() => setHallScope("mine")}>Rilisan saya</button>
                        </div>
                        <button
                            type="button"
                            className="mix-icon-btn"
                            onClick={() => setHallReload((n) => n + 1)}
                            disabled={hallLoading}
                            aria-label="menyegarkan"
                            title="menyegarkan"
                        >
                            <RefreshCw size={17} className={hallLoading ? "mix-spin" : undefined} />
                        </button>
                    </>
                ) : null}
            </div>

            {/* TAG 行在滚动容器之外：真固定，橡皮筋回弹只作用下面的内容区 */}
            {tab === "menu" || tab === "cabinet" ? (
                <div className="mix-topbar">
                    <div className="mix-chip-row">
                        {MIX_SLOT_ORDER.map((kind) => {
                            const active = (tab === "menu" ? hallKind : cabinetKind) === kind;
                            return (
                                <button
                                    type="button"
                                    className="mix-chip"
                                    data-two-line="true"
                                    data-active={active ? "true" : undefined}
                                    onClick={() => (tab === "menu" ? setHallKind(kind) : setCabinetKind(kind))}
                                    key={kind}
                                >
                                    <span>{MIX_KIND_LABELS[kind]}</span>
                                    <small>{MIX_KIND_SECTION_LABELS[kind]}</small>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ) : null}

            <div className="mix-body" data-fill={tab === "bar" && barTab === "create" ? "true" : undefined}>
                {tab === "menu" ? (
                    <MixologyHall mode="menu" kind={hallKind} scope={hallScope} onToast={showToast} onImported={refresh} reloadToken={hallReload} onLoadingChange={setHallLoading} onEditLocal={openLocalEditor} />
                ) : null}

                {tab === "hall" ? (
                    <MixologyHall mode="hall" scope={hallScope} onToast={showToast} onImported={refresh} reloadToken={hallReload} onLoadingChange={setHallLoading} onEditLocal={openLocalEditor} />
                ) : null}

                {tab === "bar" ? (
                    <>
                        <div className="mix-subtabs">
                            <button type="button" data-active={barTab === "create" ? "true" : undefined} onClick={() => setBarTab("create")}>Buat resep</button>
                            <button type="button" data-active={barTab === "mine" ? "true" : undefined} onClick={() => setBarTab("mine")}>
                                Resep saya{" "}{recipes.length ? ` · ${recipes.length}` : ""}
                            </button>
                        </div>
                    {barTab === "create" ? (
                    <div className="mix-bar-stage" data-centered="true">
                        {barEditing ? (
                            <div className="mix-bar-hint" style={{ color: "var(--mix-gold)" }}>
                                Sedang mengubah kombinasi "{" "}{barEditing.name}{" "}", menyimpan akan mengembalikannya ke gelas ini ·{" "}{" "}
                                <span style={{ textDecoration: "underline", cursor: "pointer" }} onClick={() => { setBarEditing(null); setBarSlots({}); }}>Batalkan</span>
                            </div>
                        ) : null}
                        <div className="mix-bar-hint">Geser ke kiri/kanan untuk beralih slot · Ketuk slot untuk memilih bahan · Satu kotak dapat menumpuk beberapa item</div>
                        <div className="mix-wheel" ref={wheelRef} onScroll={handleWheelScroll}>
                            {MIX_SLOT_ORDER.map((kind) => {
                                const stack = slotMaterials[kind] ?? [];
                                const chosen = stack[0];
                                const extra = stack.length - 1;
                                return (
                                    <div
                                        className="mix-slot"
                                        data-filled={chosen ? "true" : undefined}
                                        key={kind}
                                        // 空格子直接进选料（少点一下）；已有料的进这一格的编辑，能叠、能排序、能设条件
                                        onClick={() => (chosen ? setSlotEditor(kind) : setSlotPicker(kind))}
                                    >
                                        <div className="mix-slot-kind">
                                            <b>{MIX_KIND_LABELS[kind]}</b>
                                            {kind === "character"
                                                ? <i className="mix-slot-required">Wajib</i>
                                                : <i>Opsional</i>}
                                        </div>
                                        <div className="mix-slot-body">
                                            {chosen ? (
                                                <>
                                                    {chosen.kind === "character" && chosen.cover ? (
                                                        // eslint-disable-next-line @next/next/no-img-element
                                                        <img className="mix-slot-cover" src={chosen.cover} alt={chosen.name} />
                                                    ) : (
                                                        <div className="mix-slot-glyph"><KindGlyph kind={kind} size={34} /></div>
                                                    )}
                                                    <div className="mix-slot-name">{chosen.name}{extra > 0 ? ` +${extra}` : ""}</div>
                                                    {stack.length > 1 ? (
                                                        <div className="mix-slot-stack">
                                                            {mixSlotEntries(barSlots, kind).map((entry, i) => {
                                                                const mat = stack[i];
                                                                if (!mat) return null;
                                                                return (
                                                                    <span className="mix-slot-stack-item" key={`${entry.materialId}-${i}`}>
                                                                        {mat.name}
                                                                        <i>{describeMixCondition(entry.when)}</i>
                                                                    </span>
                                                                );
                                                            })}
                                                        </div>
                                                    ) : chosen.hook ? (
                                                        <div className="mix-slot-hook">{chosen.hook}</div>
                                                    ) : null}
                                                    {stack.length === 1 && mixSlotEntries(barSlots, kind)[0]?.when ? (
                                                        <div className="mix-slot-when">{describeMixCondition(mixSlotEntries(barSlots, kind)[0].when)}</div>
                                                    ) : null}
                                                </>
                                            ) : (
                                                <>
                                                    <div className="mix-slot-plus"><Plus size={26} /></div>
                                                    <div className="mix-slot-empty-text">Pilih satu dari lemari{" "}{MIX_KIND_LABELS[kind]}</div>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        <div className="mix-wheel-dots">
                            {MIX_SLOT_ORDER.map((kind, i) => (
                                <span className="mix-wheel-dot" data-active={i === wheelIndex ? "true" : undefined} key={kind} />
                            ))}
                        </div>
                        <button type="button" className="mix-brew-btn" onClick={handleBrew} disabled={!mixSlotEntries(barSlots, "character").length}>
                            <Martini size={17} />{" "}RACIK
                        </button>
                    </div>
                    ) : recipes.length === 0 ? (
                            <div className="mix-empty" style={{ paddingTop: 70 }}>
                                <Wine size={32} strokeWidth={1.4} />
                                {" "}Belum ada racikan khusus yang disimpan—{" "}
                                <br />
                                {" "}Buka "Buat Resep", lengkapi bahannya, lalu ketuk "Racik".
                            </div>
                        ) : (
                            recipes.map((recipe) => {
                                const recipeCardId = mixSlotFirstId(recipe.slots, "character");
                                const card = recipeCardId ? cabinet.find((m) => m.id === recipeCardId) : null;
                                const parts = MIX_SLOT_ORDER
                                    .filter((k) => k !== "character")
                                    .flatMap((k) => mixSlotEntries(recipe.slots, k)
                                        .map((entry) => (getMixBuiltin(entry.materialId) ?? cabinet.find((m) => m.id === entry.materialId))?.name))
                                    .filter(Boolean);
                                // 配方的云端徽章：自己改过搭配、或任一自有材料没上架/没同步，都算"有未上架修改"
                                const cloudBadge = (() => {
                                    if (recipe.imported || !recipe.publishedId) return null;
                                    const partsDirty = MIX_SLOT_ORDER.some((k) => mixSlotEntries(recipe.slots, k).some((entry) => {
                                        if (isMixBuiltinId(entry.materialId)) return false;
                                        const m = cabinet.find((x) => x.id === entry.materialId);
                                        return Boolean(m) && !m!.imported && mixCloudState(m!) !== "synced";
                                    }));
                                    return mixCloudState(recipe) === "dirty" || partsDirty ? "Ada perubahan yang belum dirilis" : "Sudah ada di rak";
                                })();
                                return (
                                    <div className="mix-recipe-card" key={recipe.id}>
                                        {card?.cover ? <div className="mix-recipe-bg" style={{ backgroundImage: `url(${card.cover})` }} /> : null}
                                        <div className="mix-recipe-main">
                                            <div className="mix-recipe-name">
                                                {recipe.name}
                                                {cloudBadge ? <span className="mix-cloud-badge" data-dirty={cloudBadge === "已上架" ? undefined : "true"}>{cloudBadge}</span> : null}
                                            </div>
                                            <div className="mix-recipe-parts">
                                                {card ? card.name : "(Kartu karakter hilang)"}
                                                {parts.length ? ` · ${parts.join(" · ")}` : " · Gelas polos"}
                                            </div>
                                        </div>
                                        <div className="mix-recipe-actions">
                                            <button
                                                type="button"
                                                className="mix-round-btn"
                                                data-tone="gold"
                                                onClick={() => handleStartRecipe(recipe)}
                                                aria-label="Mulai permainan"
                                                title="Mulai"
                                            >
                                                <Play size={17} fill="currentColor" />
                                            </button>
                                            <button
                                                type="button"
                                                className="mix-round-btn"
                                                onClick={() => setRecipeMenu(recipe)}
                                                aria-label="Lebih banyak tindakan"
                                                title="Lagi"
                                            >
                                                <MoreHorizontal size={18} />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </>
                ) : null}

                {tab === "cabinet" ? (
                    <>
                        {cabinetFiltered.length === 0 ? (
                            <div className="mix-empty">
                                <Archive size={32} strokeWidth={1.4} />
                                {" "}Kotak ini masih kosong—{" "}
                                <br />
                                {" "}Ketuk ＋ di kanan bawah untuk membuat sendiri{" "}{MIX_KIND_LABELS[cabinetKind]}。
                            </div>
                        ) : (
                            <div className={mixKindHasCover(cabinetKind) ? "mix-waterfall" : "mix-mat-list"}>
                                {cabinetFiltered.map((material) => (
                                    <MatCard
                                        kind={material.kind}
                                        name={material.name}
                                        hook={material.hook}
                                        tags={material.tags}
                                        cover={material.kind === "character" ? material.cover : undefined}
                                        preview={mixMatHasAutoCover(material) ? <MixMatAutoCover material={material} /> : undefined}
                                        badge={isMixBuiltinId(material.id)
                                            ? "Resmi"
                                            : material.imported || mixCloudState(material) === "local"
                                                ? undefined
                                                : mixCloudState(material) === "dirty" ? "Ada perubahan yang belum dirilis" : "Sudah ada di rak"}
                                        author={!isMixBuiltinId(material.id) ? material.author : undefined}
                                        onClick={() => setDetail(material)}
                                        key={material.id}
                                    />
                                ))}
                            </div>
                        )}
                    </>
                ) : null}

                {tab === "games" ? (
                    <>
                        <div className="mix-section-title" style={{ marginTop: 14 }}>Sesi minum{" "}<small>{sessions.length ? `${sessions.length} Sesi` : ""}</small></div>
                        {sessions.length === 0 ? (
                            <div className="mix-empty">
                                <Martini size={32} strokeWidth={1.4} />
                                {" "}Belum pernah mulai sesi—{" "}
                                <br />
                                {" "}Pergi ke bar untuk meracik segelas, lalu ketuk "Mulai".
                            </div>
                        ) : (
                            sessions.map((session) => {
                                const sessionCardId = mixSlotFirstId(session.recipe.slots, "character");
                                const card = sessionCardId ? cabinet.find((m) => m.id === sessionCardId) : null;
                                return (
                                    <div className="mix-session-row" key={session.id} onClick={() => setPlaying(session.id)}>
                                        {card?.cover ? (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img className="mix-session-ava" src={card.cover} alt={session.charName} />
                                        ) : (
                                            <div className="mix-session-ava-fallback">{session.charName.slice(0, 1)}</div>
                                        )}
                                        <div className="mix-session-info">
                                            <div className="mix-session-name">{session.charName} · {session.recipe.name}</div>
                                            <div className="mix-session-sub">{mixRoundCount(session.turns)} Ronde · {formatMixTime(session.updatedAt)}</div>
                                        </div>
                                        <button
                                            type="button"
                                            className="mix-icon-btn"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setConfirm({
                                                    title: "Hapus sesi minum ini?",
                                                    body: <>「{session.charName} · {session.recipe.name}{" "}" milik {mixRoundCount(session.turns)} ronde percakapan akan hilang bersama-sama dan tidak dapat dipulihkan.</>,
                                                    confirmText: "Hapus",
                                                    tone: "danger",
                                                    run: () => { deleteMixSession(session.id); refresh(); },
                                                });
                                            }}
                                            aria-label="Hapus sesi"
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </>
                ) : null}
            </div>

            {/* 悬浮创建按钮：必须在滚动容器之外，否则列表滚动后按钮会跟着内容坐标漂移 */}
            {tab === "cabinet" ? (
                <button
                    type="button"
                    className="mix-fab"
                    onClick={() => setEditor({ kind: cabinetKind })}
                    aria-label={`Buat sendiri ${MIX_KIND_LABELS[cabinetKind]}`}
                    title={`Buat sendiri ${MIX_KIND_LABELS[cabinetKind]}`}
                >
                    <Plus size={24} />
                </button>
            ) : null}

            <div className="mix-nav">
                <button type="button" className="mix-nav-btn" data-active={tab === "menu" ? "true" : undefined} onClick={() => setTab("menu")}>
                    <Wine size={19} strokeWidth={1.8} />{" "}Bahan minuman
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "hall" ? "true" : undefined} onClick={() => setTab("hall")}>
                    <Users size={19} strokeWidth={1.8} />{" "}Resep
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "bar" ? "true" : undefined} onClick={() => setTab("bar")}>
                    <Martini size={19} strokeWidth={1.8} />{" "}Bar
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "cabinet" ? "true" : undefined} onClick={() => setTab("cabinet")}>
                    <Archive size={19} strokeWidth={1.8} />{" "}Lemari minuman
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "games" ? "true" : undefined} onClick={() => setTab("games")}>
                    <GlassWater size={19} strokeWidth={1.8} />{" "}Sesi
                </button>
            </div>

            {/* 材料详情 */}
            {detail ? (
                <div className="mix-sheet-mask" onClick={() => setDetail(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        {detail.kind === "character" && detail.cover ? (
                            <div className="mix-sheet-backdrop" style={{ backgroundImage: `url(${detail.cover})` }} />
                        ) : null}
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">
                                {detail.name}
                                {isMixBuiltinId(detail.id) ? <span className="mix-mat-badge" style={{ marginLeft: 6 }}>Resmi</span> : null}
                                {!isMixBuiltinId(detail.id) && !detail.imported && mixCloudState(detail) !== "local" ? (
                                    <span className="mix-cloud-badge" data-dirty={mixCloudState(detail) === "dirty" ? "true" : undefined}>
                                        {mixCloudState(detail) === "dirty" ? "Ada perubahan yang belum dirilis" : "Sudah ada di rak"}
                                    </span>
                                ) : null}
                            </div>
                            {!detail.imported ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => {
                                        // 复制＝断开云端关联的新件：基于原件继续改，不影响已上架的版本
                                        const { publishedId: _p, publishedAt: _a, imported: _i, ...rest } = detail;
                                        const now = Date.now();
                                        const dup = { ...rest, id: createMixId("mixmat"), name: `${detail.name} Salinan`, createdAt: now, updatedAt: now } as MixMaterial;
                                        saveMixMaterial(dup);
                                        setDetail(null);
                                        refresh();
                                        showToast(`Telah disalin sebagai " ${dup.name} ", tidak terikat dengan cloud.`);
                                    }}
                                    aria-label="Salin (tidak terikat cloud)"
                                    title="Salin (tidak terikat cloud)"
                                >
                                    <Copy size={16} />
                                </button>
                            ) : null}
                            {/* 导入的别人的作品（全部种类）：不能导出、不能编辑、不能二次发布——只能删除或入柜再取。
                                与应用市场同规矩；正文封存仅角色卡（isSealedMaterial），但操作限制对所有导入件生效 */}
                            {!detail.imported ? (
                                <>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => { void exportMixMaterial(detail).catch((err) => showToast(err instanceof Error ? err.message : "Ekspor gagal")); }}
                                        aria-label="Ekspor JSON"
                                        title="Ekspor JSON"
                                    >
                                        <Download size={16} />
                                    </button>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => { void exportMixMaterialPng(detail).catch((err) => showToast(err instanceof Error ? err.message : "Ekspor gagal")); }}
                                        aria-label="Ekspor kartu PNG"
                                        title="Ekspor kartu PNG (gambar adalah kartu)"
                                    >
                                        <ImageDown size={16} />
                                    </button>
                                </>
                            ) : null}
                            {/* 官方件不可改：想改就复制一份自建的——进酒柜、直接打开编辑器 */}
                            {isMixBuiltinId(detail.id) ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => {
                                        const now = Date.now();
                                        const copy = {
                                            ...detail,
                                            id: createMixId("mixmat"),
                                            name: `${detail.name.replace(/^官方\s*·\s*/, "")} Salinan`,
                                            author: undefined,
                                            tags: (detail.tags ?? []).filter((t) => t !== "官方"),
                                            publishedId: undefined,
                                            publishedAt: undefined,
                                            imported: undefined,
                                            createdAt: now,
                                            updatedAt: now,
                                        } as MixMaterial;
                                        saveMixMaterial(copy);
                                        refresh();
                                        setDetail(null);
                                        setEditor({ kind: copy.kind, initial: copy });
                                        showToast(`Telah disalin sebagai bahan buatan sendiri " ${copy.name} ", dapat diubah sesuka hati.`);
                                    }}
                                    aria-label="Salin sebagai buatan sendiri"
                                    title="Salin sebagai buatan sendiri: dapatkan salinan yang dapat diedit"
                                >
                                    <Copy size={16} />
                                </button>
                            ) : null}
                            {!isMixBuiltinId(detail.id) && !detail.imported ? (
                                <>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => setConfirm(detail.publishedId ? {
                                            title: "Perbarui versi di halaman bahan minuman?",
                                            body: <>Akan mengganti konten "{" "}{detail.name}{" "}" di halaman bahan minuman dengan yang sekarang.{" "}<br />{" "}Jumlah suka, penyimpanan di lemari, dan komentar akan tetap dipertahankan.</>,
                                            confirmText: "memperbarui",
                                            run: () => { const t = detail; setDetail(null); void handleShareMaterial(t); },
                                        } : {
                                            title: mixKindRunsActiveCode(detail.kind) ? "Kirim mekanisme ini?" : "Bagikan ke halaman bahan?",
                                            body: mixKindRunsActiveCode(detail.kind) ? (
                                                <>「{detail.name}{" "}」 akan muncul di halaman bahan, orang lain dapat mengunduhnya{" "}<b>Kodenya akan dijalankan setiap giliran dalam pertandingan lawan</b>{" "}—dapat menulis ulang pesan yang dikirim lawan, teks yang dilihat, dan berbicara atas nama mereka.{" "}<br />{" "}Pastikan kode ini ditulis sendiri dan kamu tahu apa fungsinya.</>
                                            ) : (
                                                <>「{detail.name}{" "}」 akan muncul di halaman bahan,{" "}<b>Orang lain dapat melihat isi lengkapnya</b>{" "}dan menambahkannya ke rak minuman mereka sendiri.{" "}<br />{" "}Jangan bagikan jika tidak ingin dipublikasikan.</>
                                            ),
                                            confirmText: "Bagikan",
                                            run: () => { const t = detail; setDetail(null); void handleShareMaterial(t); },
                                        })}
                                        disabled={sharing}
                                        aria-label={detail.publishedId ? "Perbarui versi di halaman bahan" : "Bagikan ke halaman bahan"}
                                        title={detail.publishedId ? "Perbarui versi di halaman bahan" : "Bagikan ke halaman bahan"}
                                    >
                                        {detail.publishedId ? <RefreshCw size={16} /> : <Share2 size={16} />}
                                    </button>
                                    <button type="button" className="mix-icon-btn" onClick={() => { setEditor({ kind: detail.kind, initial: detail }); setDetail(null); }} aria-label="sunting"><Pencil size={16} /></button>
                                </>
                            ) : null}
                            {!isMixBuiltinId(detail.id) ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => setConfirm({
                                        title: "Hapus bahan ini?",
                                        body: <>
                                            「{detail.name}{" "}」 akan dihapus dari rak minuman, racikan khusus yang menggunakannya akan kekurangan satu bahan.{" "}
                                            <br />
                                            {detail.imported ? "Kamu bisa menambahkannya lagi dari halaman bahan nanti." : "Langkah ini tidak dapat dibatalkan, hanya menghapus lokal, versi yang sudah diunggah tidak terpengaruh."}
                                        </>,
                                        confirmText: "Hapus",
                                        tone: "danger",
                                        run: () => handleDeleteMaterial(detail),
                                    })}
                                    aria-label="Hapus"
                                >
                                    <Trash2 size={16} />
                                </button>
                            ) : null}
                            <button type="button" className="mix-icon-btn" onClick={() => setDetail(null)} aria-label="penutup"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-author-row" style={{ marginTop: 2 }}>
                                {detail.imported ? (
                                    <>
                                        <AuthorAvatar name={detail.author || "Bartender anonim"} avatar={detail.authorAvatar} />
                                        <span className="mix-author-name">@{detail.author || "Bartender anonim"}</span>
                                    </>
                                ) : (
                                    <>
                                        <AuthorAvatar name={profile.name || "SAYA"} avatar={profile.avatar} />
                                        <span className="mix-author-name">{profile.name || "SAYA"}</span>
                                        <span className="mix-mat-stats">Menggunakan profil kreator saat menerbitkan</span>
                                    </>
                                )}
                            </div>
                            <MixTagList tags={detail.tags} />
                            {/* 与酒材页同一套展示：角色卡点开看门面（画布/一句话介绍），设定正文进「编辑」看 */}
                            {detail.kind === "character" ? (
                                <SealedNote hook={detail.hook} canvas={(detail as MixCharacterCard).canvas} charName={(detail as MixCharacterCard).charName} />
                            ) : (
                                <MaterialDetail material={detail} />
                            )}
                            {detailHallId ? (
                                <CommentThread
                                    type="material"
                                    targetId={detailHallId}
                                    myId={myId}
                                    onToast={showToast}
                                    onCountChange={() => { /* 酒柜不落地线上评论数 */ }}
                                    requestConfirm={setConfirm}
                                />
                            ) : null}
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 创作者资料编辑 */}
            {connectorsOpen ? <MixConnectorSheet onClose={() => setConnectorsOpen(false)} onToast={showToast} /> : null}
            {profileOpen ? (
                <div className="mix-sheet-mask" onClick={() => setProfileOpen(false)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">Profil Kreator</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setProfileOpen(false)} aria-label="penutup"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-struct-note" style={{ marginTop: 4 }}>
                                Saat menerbitkan atau memperbarui ke halaman bahan/resep, avatar dan nama pena di sini akan ditampilkan. Kosongkan untuk menggunakan nama akun.
                            </div>
                            <label className="mix-form-label">Avatar</label>
                            <div className="mix-cover-picker">
                                <AuthorAvatar name={profileName || profile.name || "SAYA"} avatar={profileAvatar} size={88} />
                                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                    <button type="button" className="mix-pill-btn" onClick={() => avatarFileRef.current?.click()}>Pilih gambar</button>
                                    {profileAvatar ? (
                                        <button type="button" className="mix-pill-btn" data-tone="ghost" onClick={() => setProfileAvatar("")}>Menghapus</button>
                                    ) : null}
                                </div>
                                <input
                                    ref={avatarFileRef}
                                    type="file"
                                    accept="image/*"
                                    style={{ display: "none" }}
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        e.target.value = "";
                                        if (!file) return;
                                        void readAvatarFile(file)
                                            .then(setProfileAvatar)
                                            .catch(() => showToast("Gagal memuat avatar, coba gambar lain."));
                                    }}
                                />
                            </div>
                            <label className="mix-form-label">Nama pena</label>
                            <input
                                className="mix-input"
                                value={profileName}
                                onChange={(e) => setProfileName(e.target.value)}
                                placeholder="Nama pena saat menerbitkan, kosongkan untuk menggunakan nama akun."
                                maxLength={24}
                            />
                            <div className="mix-form-footer">
                                <button type="button" className="mix-ghost-btn" onClick={() => setProfileOpen(false)}>Batal</button>
                                <button
                                    type="button"
                                    className="mix-brew-btn"
                                    onClick={() => {
                                        const next: MixProfile = { name: profileName.trim() || undefined, avatar: profileAvatar || undefined };
                                        saveMixProfile(next);
                                        setProfile(next);
                                        setProfileOpen(false);
                                        showToast("Profil kreator disimpan, pembaruan berikutnya akan menggunakannya.");
                                    }}
                                >
                                    Simpan
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 编辑器 */}
            {editor ? (
                <div className="mix-sheet-mask">
                    <div className="mix-sheet" style={{ maxHeight: "92%" }}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">{editor.initial ? "sunting" : "Buat sendiri"}{MIX_KIND_LABELS[editor.kind]}</div>
                            {/* 上传替换：改现成的件时先问一声，表单里已经有内容了 */}
                            <button
                                type="button"
                                className="mix-icon-btn"
                                onClick={() => {
                                    if (!editor.initial) { editorFileRef.current?.click(); return; }
                                    setConfirm({
                                        title: "Ganti isi formulir dengan file?",
                                        body: <>Akan mengganti konten "{" "}{editor.initial.name}{" "}」 isi saat ini akan sepenuhnya diganti dengan yang ada di file (bisa berupa kartu JSON atau PNG).{" "}<br />{" "}Belum disimpan setelah diganti, tutup langsung jika tidak sesuai.{" "}<br />{" "}Tautan yang sudah diunggah tidak akan hilang, klik perbarui setelah menyimpan akan menimpa entri yang sama.</>,
                                        confirmText: "Pilih file",
                                        run: () => editorFileRef.current?.click(),
                                    });
                                }}
                                aria-label="Unggah untuk mengganti"
                                title="Unggah file untuk mengganti isi formulir (Kartu JSON / PNG)"
                            >
                                <Upload size={17} />
                            </button>
                            <button type="button" className="mix-icon-btn" onClick={() => setEditor(null)} aria-label="penutup"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <MixMaterialEditor
                                key={`${editor.kind}-${editorSeq}`}
                                kind={editor.kind}
                                initial={editor.initial}
                                onSave={(material) => {
                                    // 编辑器不经手发布记账字段，保存时从原件带回来，别把云端关联弄丢；
                                    // updatedAt 会被重打，所以保存后自然进入"有未上架修改"态
                                    saveMixMaterial(editor.initial?.publishedId
                                        ? { ...material, publishedId: editor.initial.publishedId, publishedAt: editor.initial.publishedAt }
                                        : material);
                                    // 机括改完，正在跑的沙盒里还是老代码——收掉，下次调用重建
                                    if (material.kind === "mechanism") disposeMixSandboxesForMaterial(material.id);
                                    setEditor(null);
                                    refresh();
                                    showToast(`「${material.name} 」telah dimasukkan ke lemari.`);
                                }}
                                onCancel={() => setEditor(null)}
                            />
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 吧台选材 */}
            {slotEditor ? (
                <MixSlotEditor
                    kind={slotEditor}
                    entries={mixSlotEntries(barSlots, slotEditor)}
                    resolve={(id) => getMixBuiltin(id) ?? cabinet.find((m) => m.id === id) ?? null}
                    varNames={barVarNames}
                    onChange={(next) => setBarSlots((prev) => {
                        const merged = { ...prev };
                        if (next.length) merged[slotEditor] = next;
                        else delete merged[slotEditor];
                        return merged;
                    })}
                    onPickMore={() => setSlotPicker(slotEditor)}
                    onClose={() => setSlotEditor(null)}
                />
            ) : null}

            {slotPicker ? (
                <div className="mix-sheet-mask" onClick={() => setSlotPicker(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">Pilih satu{" "}{MIX_KIND_LABELS[slotPicker]}</div>
                            {slotPicker !== "character" && mixSlotEntries(barSlots, slotPicker).length ? (
                                <button
                                    type="button"
                                    className="mix-pill-btn"
                                    data-tone="ghost"
                                    onClick={() => {
                                        setBarSlots((prev) => {
                                            const next = { ...prev };
                                            delete next[slotPicker];
                                            return next;
                                        });
                                        setSlotPicker(null);
                                    }}
                                >
                                    Jangan tambah bahan ini
                                </button>
                            ) : null}
                            <button type="button" className="mix-icon-btn" onClick={() => setSlotPicker(null)} aria-label="penutup"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            {listMixPickables(slotPicker).length === 0 ? (
                                <div className="mix-empty">
                                    <Archive size={30} strokeWidth={1.4} />
                                    {" "}Belum ada di rak minuman{" "}{MIX_KIND_LABELS[slotPicker]}——
                                    <br />
                                    {" "}Pergi ke halaman rak minuman dan klik ＋ untuk membuat sendiri.
                                </div>
                            ) : (
                                <div className={mixKindHasCover(slotPicker) ? "mix-waterfall" : "mix-mat-list"}>
                                    {listMixPickables(slotPicker).map((material) => (
                                        <MatCard
                                            kind={material.kind}
                                            name={material.name}
                                            hook={material.hook}
                                            tags={material.tags}
                                            cover={material.kind === "character" ? material.cover : undefined}
                                            preview={mixMatHasAutoCover(material) ? <MixMatAutoCover material={material} /> : undefined}
                                            badge={isMixBuiltinId(material.id) ? "Resmi" : undefined}
                                            onClick={() => {
                                                const add = () => {
                                                    setBarSlots((prev) => {
                                                        const current = mixSlotEntries(prev, slotPicker);
                                                        // 已经在这一格里就不重复加
                                                        if (current.some((e) => e.materialId === material.id)) return prev;
                                                        return { ...prev, [slotPicker]: [...current, { materialId: material.id }] };
                                                    });
                                                    setSlotPicker(null);
                                                };
                                                // 信任模式的机括不进沙盒：装进配方前让人知道自己在装什么（与插件安装同一规矩）
                                                if (material.kind === "mechanism" && material.trusted) {
                                                    setConfirm({
                                                        title: "Mekanisme ini adalah mode tepercaya",
                                                        body: <>「{material.name}{" "}" kodenya{" "}<b>Berjalan langsung di halaman pertandingan, tidak masuk ke sandbox</b>{" "}: Dapat menggambar ke dalam teks, terhubung ke internet sendiri, dan membaca/menulis data di ponsel kecil ini.{" "}<br />{" "}Pasang hanya jika kamu mempercayai kreator dan tahu apa fungsinya.</>,
                                                        confirmText: "Saya tahu, muat masuk",
                                                        run: add,
                                                    });
                                                    return;
                                                }
                                                add();
                                            }}
                                            key={material.id}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 命名并保存特调 */}
            {nameSheetOpen ? (
                <div className="mix-sheet-mask" onClick={() => setNameSheetOpen(false)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">Beri nama racikan khusus ini</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setNameSheetOpen(false)} aria-label="penutup"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <input className="mix-input" value={recipeName} onChange={(e) => setRecipeName(e.target.value)} placeholder="Nama racikan" />
                            <div className="mix-detail-label" style={{ margin: "12px 2px 6px" }}>Gelas ini berisi</div>
                            <div className="mix-detail-value">
                                {MIX_SLOT_ORDER.filter((k) => slotMaterials[k]?.length)
                                    .map((k) => `${MIX_KIND_LABELS[k]} · ${(slotMaterials[k] ?? []).map((m) => m.name).join(" + ")}`)
                                    .join("\n")}
                            </div>
                            <div className="mix-form-footer">
                                <button type="button" className="mix-ghost-btn" onClick={() => setNameSheetOpen(false)}>Nanti dulu</button>
                                <button type="button" className="mix-brew-btn" onClick={handleSaveRecipe}>Simpan resep</button>
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 特调更多操作 */}
            {recipeMenu ? (
                <div className="mix-sheet-mask" onClick={() => setRecipeMenu(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">{recipeMenu.name}</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setRecipeMenu(null)} aria-label="penutup"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-author-row" style={{ margin: "2px 0 8px" }}>
                                {recipeMenu.imported ? (
                                    <>
                                        <AuthorAvatar name={recipeMenu.author || "Bartender anonim"} avatar={recipeMenu.authorAvatar} />
                                        <span className="mix-author-name">@{recipeMenu.author || "Bartender anonim"}</span>
                                    </>
                                ) : (
                                    <>
                                        <AuthorAvatar name={profile.name || "SAYA"} avatar={profile.avatar} />
                                        <span className="mix-author-name">{profile.name || "SAYA"}</span>
                                        <span className="mix-mat-stats">Menggunakan profil kreator saat menerbitkan</span>
                                    </>
                                )}
                            </div>
                            <button
                                type="button"
                                className="mix-action-row"
                                onClick={() => {
                                    setBarSlots({ ...recipeMenu.slots });
                                    // 导入的配方：进"存回原杯"模式——材料内容动不了，但换用哪件随便
                                    setBarEditing(recipeMenu.imported ? recipeMenu : null);
                                    setBarTab("create");
                                    setRecipeMenu(null);
                                    showToast(recipeMenu.imported ? "Dikembalikan ke bar — ubah bahan lalu klik simpan untuk langsung menyimpannya ke gelas ini." : "Dikembalikan ke bar, dapat disesuaikan.");
                                }}
                            >
                                <SlidersHorizontal size={17} />
                                <span>Muat ke bar{" "}<i>{recipeMenu.imported ? "Bahan mana yang dapat diubah untuk menyimpan kembali ke gelas ini" : "Kembalikan bahan gelas ini ke slot, ubah lalu simpan"}</i></span>
                            </button>
                            {recipeMenu.imported ? null : (
                            <button
                                type="button"
                                className="mix-action-row"
                                onClick={() => {
                                    const target = recipeMenu;
                                    setRecipeMenu(null);
                                    void exportMixRecipeFile(target)
                                        .then(() => showToast("File resep diekspor: Seluruh gelas dikemas, termasuk semua bahan tidak resmi yang dikutip."))
                                        .catch((error) => showToast(error instanceof Error ? error.message : "Ekspor gagal"));
                                }}
                            >
                                <Download size={17} />
                                <span>Ekspor file{" "}<i>Kemas seluruh gelas ke dalam JSON, dapat dikirim ke pasar sumber daya atau dibagikan secara pribadi</i></span>
                            </button>
                            )}
                            {recipeMenu.imported ? null : (
                            <button
                                type="button"
                                className="mix-action-row"
                                onClick={() => {
                                    const { publishedId: _p, publishedAt: _a, imported: _i, ...rest } = recipeMenu;
                                    const now = Date.now();
                                    const dup: MixRecipe = { ...rest, id: createMixId("mixrec"), name: `${recipeMenu.name} Salinan`, createdAt: now, updatedAt: now };
                                    saveMixRecipe(dup);
                                    setRecipeMenu(null);
                                    refresh();
                                    showToast(`Telah disalin sebagai " ${dup.name} ", tidak terikat dengan cloud.`);
                                }}
                            >
                                <Copy size={17} />
                                <span>Salin resep{" "}<i>Buat gelas baru yang tidak terikat dengan cloud, lanjutkan modifikasi berdasarkan itu</i></span>
                            </button>
                            )}
                            {recipeMenu.imported ? null : (
                            <button
                                type="button"
                                className="mix-action-row"
                                disabled={sharing}
                                onClick={() => {
                                    const target = recipeMenu;
                                    const plan = planShareRecipe(target);
                                    if (!plan.character) {
                                        showToast("Koktail khusus ini kekurangan kartu karakter dan tidak dapat dibagikan.");
                                        return;
                                    }
                                    if (plan.blockers.length > 0) {
                                        showToast(`「${plan.blockers[0].name} " adalah bahan yang diimpor dengan resep versi lama, tidak ada entri di cloud, ganti dengan versi di halaman bahan sebelum dibagikan.`);
                                        return;
                                    }
                                    setRecipeMenu(null);
                                    const syncNotes = (
                                        <>
                                            {plan.toPublish.length > 0 ? (
                                                <><br /><b>{plan.toPublish.length} Bahan rasa akan terlebih dahulu dicantumkan di halaman bahan</b>{" "}(Konten lengkap bersifat publik dan dapat disimpan ke lemari secara terpisah):{" "}{plan.toPublish.map((m) => m.name).join("、")}。</>
                                            ) : null}
                                            {plan.toSync.length > 0 ? (
                                                <><br />{plan.toSync.length} Modifikasi lokal dari bahan rasa yang terdaftar akan disinkronkan ke cloud:{" "}{plan.toSync.map((m) => m.name).join("、")}。</>
                                            ) : null}
                                        </>
                                    );
                                    setConfirm(target.publishedId ? {
                                        title: "Perbarui versi di halaman resep?",
                                        body: <>Akan mengganti konten "{" "}{target.name}{" "}" kombinasi pada halaman resep digantikan dengan yang sekarang.{" "}<br />{" "}Jumlah suka, penyimpanan di lemari, dan komentar akan tetap dipertahankan.{" "}{syncNotes}</>,
                                        confirmText: "memperbarui",
                                        run: () => void handleShareRecipe(target),
                                    } : {
                                        title: "Bagikan ke halaman resep?",
                                        body: <>「{target.name}{" "}" yang dipublikasikan adalah{" "}<b>Kombinasi dan referensi</b>{" "}, konten bahan tunduk pada entri masing-masing di halaman bahan, orang lain dapat memasukkan bahan ke lemari dengan satu klik.{" "}{syncNotes}</>,
                                        confirmText: "Bagikan",
                                        run: () => void handleShareRecipe(target),
                                    });
                                }}
                            >
                                {recipeMenu.publishedId ? <RefreshCw size={17} /> : <Share2 size={17} />}
                                <span>
                                    {recipeMenu.publishedId ? "Perbarui versi di halaman resep" : "Bagikan ke halaman resep"}
                                    <i>{recipeMenu.publishedId ? "Ganti versi lama di halaman resep dengan yang sekarang, data sosial disimpan" : "Terbitkan bersama dengan bahannya, orang lain dapat memasukkan bahan ke lemari"}</i>
                                </span>
                            </button>
                            )}
                            <button
                                type="button"
                                className="mix-action-row"
                                data-tone="danger"
                                onClick={() => {
                                    const target = recipeMenu;
                                    setRecipeMenu(null);
                                    setConfirm({
                                        title: "Hapus racikan khusus ini?",
                                        body: <>Hanya hapus "{" "}{target.name}{" "}" kombinasi ini, bahan di dalamnya masih ada di lemari minuman.</>,
                                        confirmText: "Hapus",
                                        tone: "danger",
                                        run: () => {
                                            deleteMixRecipe(target.id);
                                            refresh();
                                            showToast("Racikan khusus ini telah dibuang.");
                                        },
                                    });
                                }}
                            >
                                <Trash2 size={17} />
                                <span>Hapus gelas ini{" "}<i>Bahan masih ada di lemari minuman, hanya hapus resepnya saja</i></span>
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 开场白选择 */}
            {openingPicker && openingCard?.kind === "character" ? (
                <div className="mix-sheet-mask" onClick={() => setOpeningPicker(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">Pilih adegan pembuka</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setOpeningPicker(null)} aria-label="penutup"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            {(openingCard as MixCharacterCard).openings.map((opening, i) => (
                                <button type="button" className="mix-opening-option" key={i} onClick={() => startWithOpening(openingPicker, i)}>
                                    {opening.length > 120 ? `${opening.slice(0, 120)}…` : opening}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            ) : null}

            <input
                ref={importFileRef}
                type="file"
                accept="application/json,.json,image/png,.png"
                style={{ display: "none" }}
                onChange={(e) => { void handleImportFile(e.target.files?.[0]); e.target.value = ""; }}
            />

            {/* 编辑器里的上传替换用的是另一个 input：它不入柜，只替表单 */}
            <input
                ref={editorFileRef}
                type="file"
                accept="application/json,.json,image/png,.png"
                style={{ display: "none" }}
                onChange={(e) => { void handleEditorReplace(e.target.files?.[0]); e.target.value = ""; }}
            />

            {confirm ? (
                <MixConfirm
                    title={confirm.title}
                    body={confirm.body}
                    confirmText={confirm.confirmText}
                    tone={confirm.tone}
                    onConfirm={() => { const run = confirm.run; setConfirm(null); run(); }}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}

            {toast ? <div className="mix-toast">{toast}</div> : null}
        </div>
    );
}
