"use client";

// 独家特调 · 共享 UI 小件：材料卡 / 种类图标 / 详情字段渲染。
// 酒柜（本地）与酒单/大厅（官网）两边共用，保持一套视觉语言。

import { useEffect, useState, type ReactNode } from "react";
import {
    BookOpen,
    CircleUserRound,
    Cog,
    Feather,
    Filter,
    Flame,
    GlassWater,
    Music4,
    ReceiptText,
    ScrollText,
    Sparkles,
    UserRound, ListChecks } from "lucide-react";
import type { MixCharacterCard, MixMaterial, MixMaterialKind } from "@/lib/mixology/types";
import { isMixCardFreeform } from "@/lib/mixology/card-freeform";
import { findMixConnector } from "@/lib/mixology/storage";
import { MIX_KIND_LABELS, MIX_PANEL_DEFAULT_LAYOUT, mixEncoreRenderHtml, mixKindHasCover, mixKindRunsActiveCode, mixPanelLayoutOf, mixPanelLayoutSummary, normalizeMixTags } from "@/lib/mixology/types";
import { applyMixMacros, MIX_DEFAULT_USER_NAME } from "@/lib/mixology/assembler";
import { MixPreviewInline } from "./mixology-preview";
import { MixRichText } from "./rich-text";

const KIND_ICONS: Record<MixMaterialKind, typeof UserRound> = {
    character: UserRound,
    persona: CircleUserRound,
    preface: ScrollText,
    base: BookOpen,
    flavor: Feather,
    glass: GlassWater,
    strength: Flame,
    ticket: ReceiptText,
    garnish: Sparkles,
    encore: Music4,
    checklist: ListChecks,
    filter: Filter,
    mechanism: Cog,
};

export function KindGlyph({ kind, size = 26 }: { kind: MixMaterialKind; size?: number }) {
    const Icon = KIND_ICONS[kind];
    return <Icon size={size} strokeWidth={1.6} />;
}

/**
 * 作者小头像：没有头像就用名字首字的圆片。线上详情、酒柜详情、创作者资料入口共用。
 * name 必须传"旁边实际显示的那个名字"（自己没起笔名就是「我」，别人没署名就是「匿名调酒师」），
 * 圆片里的字才不会和名字对不上。
 */
export function AuthorAvatar({ name, avatar, size = 32 }: { name?: string; avatar?: string; size?: number }) {
    const display = (name ?? "").trim() || "SAYA";
    if (avatar) {
        // eslint-disable-next-line @next/next/no-img-element
        return <img className="mix-avatar" src={avatar} alt={display} style={{ width: size, height: size }} />;
    }
    return <span className="mix-avatar-fallback" style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}>{display.slice(0, 1)}</span>;
}

export function formatMixTime(ts: number): string {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * 卡面上的标签：只占一行，装不下的用省略号收掉——完整标签在详情弹窗里看。
 * 用行内 span 而不是 inline-block，text-overflow 才能在裁到一半的标签上落省略号。
 */
function TagLine({ tags, className }: { tags?: string[]; className: string }) {
    // 规整一遍再渲染：导入的 JSON 里什么都可能有，别让脏数据把卡片渲染搞崩
    const list = normalizeMixTags(tags);
    if (!list.length) return null;
    return (
        <div className={className}>
            {list.map((tag) => (
                <span className="mix-tag" key={tag}>{tag}</span>
            ))}
        </div>
    );
}

/**
 * 详情弹窗里的完整标签：换行摊开，不省略。
 * 不带「标签」小标题——标签自己长得就像标签，再加一行字反而多余。
 */
export function MixTagList({ tags }: { tags?: string[] }) {
    const list = normalizeMixTags(tags);
    if (!list.length) return null;
    return (
        <div className="mix-detail-field">
            <div className="mix-tag-list">
                {list.map((tag) => (
                    <span className="mix-tag" key={tag}>{tag}</span>
                ))}
            </div>
        </div>
    );
}

/** 瀑布卡：本地酒柜与在线酒单共用（stats 行只有在线卡传） */
export function MatCard({
    kind,
    name,
    hook,
    tags,
    cover,
    preview,
    badge,
    author,
    stats,
    onClick,
}: {
    kind: MixMaterialKind;
    name: string;
    hook?: string;
    tags?: string[];
    cover?: string;
    /** 没配封面时压在占位纹上的自动封面（材料自己的渲染缩样）；渲染不出内容就露出占位纹 */
    preview?: ReactNode;
    badge?: string;
    author?: string;
    stats?: string;
    onClick: () => void;
}) {
    // 封面加载不出来（云端遗留的旧值、桶里的对象没了）就当没有封面：
    // 退回自动缩样或占位图标。不兜这一下的话，卡面会是一块什么都没有的空白。
    const [coverBroken, setCoverBroken] = useState(false);
    useEffect(() => { setCoverBroken(false); }, [cover]);
    const shownCover = cover && !coverBroken ? cover : "";
    // 卡型只看种类，不看有没有配图——否则同一类里配了图的高、没配图的矮，
    // 双列瀑布会参差。视觉类（角色卡/小票/装饰/尾调）一律海报式（缺图时用
    // 同尺寸的占位面），纯文本类（基底/文风/杯型/苦精）一律单列横条。
    // 小票/尾调的静态封面就是渲染缩样（收起状态原样拍的那张）：卡片高度随图走、
    // 不裁不放大，和酒柜实时缩样长一个样。角色卡等配图封面仍走固定比例海报裁满。
    const flowCover = Boolean(shownCover) && (kind === "ticket" || kind === "encore");
    const liveCover = !shownCover && Boolean(preview);
    // 缩样卡（实时缩样 / 渲染缩略图）的封面本身就是要看的内容，作者标签不压在上面，
    // 挪到下面文字区的名字上方；配图海报仍压在图的左上角
    const authorInline = author && (flowCover || liveCover);
    if (mixKindHasCover(kind)) {
        return (
            <div className="mix-mat-card" data-kind={kind} data-poster="true" data-live={liveCover ? "true" : undefined} data-flow={flowCover ? "true" : undefined} onClick={onClick}>
                {shownCover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="mix-mat-cover" src={shownCover} alt={name} onError={() => setCoverBroken(true)} />
                ) : preview ? (
                    // 自动封面走文档流：卡片高度=缩样实际高度，不垫占位纹（透明缩样底下不透图标）
                    <div className="mix-poster-flow" aria-hidden="true">{preview}</div>
                ) : (
                    <div className="mix-poster-blank"><KindGlyph kind={kind} size={42} /></div>
                )}
                {author && !authorInline ? <div className="mix-poster-author">@{author}</div> : null}
                {badge ? <div className="mix-poster-badge">{badge}</div> : null}
                <div className="mix-poster-veil">
                    {authorInline ? <div className="mix-poster-author" data-inline="true">@{author}</div> : null}
                    <div className="mix-poster-name">{name}</div>
                    {hook ? <div className="mix-poster-hook">{hook}</div> : null}
                    <TagLine tags={tags} className="mix-poster-tags" />
                    {stats ? <div className="mix-poster-stats">{stats}</div> : null}
                </div>
            </div>
        );
    }

    return (
        <div className="mix-mat-row" data-kind={kind} onClick={onClick}>
            <div className="mix-mat-row-glyph"><KindGlyph kind={kind} size={22} /></div>
            <div className="mix-mat-info">
                <div className="mix-mat-name">
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
                    {badge ? <span className="mix-mat-badge">{badge}</span> : null}
                    {/* 带可执行逻辑的种类：点开之前就让人看见 */}
                    {mixKindRunsActiveCode(kind) ? <span className="mix-mat-badge" data-tone="code">Mengandung logika yang dapat dieksekusi</span> : null}
                </div>
                {hook ? <div className="mix-mat-hook">{hook}</div> : null}
                <TagLine tags={tags} className="mix-mat-tags" />
                {author || stats ? (
                    <div className="mix-mat-author">{[author ? `@${author}` : null, stats].filter(Boolean).join(" · ")}</div>
                ) : null}
            </div>
        </div>
    );
}

/** 确认弹窗：分享/删除/下架这类不可撤销或对外的操作统一走它 */
export function MixConfirm({
    title,
    body,
    confirmText = "OK",
    tone,
    onConfirm,
    onCancel,
}: {
    title: string;
    body?: ReactNode;
    confirmText?: string;
    tone?: "danger";
    onConfirm: () => void;
    onCancel: () => void;
}) {
    return (
        <div className="mix-confirm-mask" onClick={onCancel}>
            <div className="mix-confirm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
                <div className="mix-confirm-title">{title}</div>
                {body ? <div className="mix-confirm-body">{body}</div> : null}
                <div className="mix-confirm-actions">
                    <button type="button" className="mix-confirm-btn" onClick={onCancel}>Batal</button>
                    <button type="button" className="mix-confirm-btn" data-tone={tone ?? "primary"} onClick={onConfirm}>{confirmText}</button>
                </div>
            </div>
        </div>
    );
}

/**
 * 是否封存：只有「从酒单/大厅拿来的别人的角色卡」需要藏正文。
 * 基底、文风、输出格式这些是技法，互相看得见对社区更好，一律照常展示。
 */
export function isSealedMaterial(material: { kind: string; imported?: boolean }): boolean {
    return Boolean(material.imported) && material.kind === "character";
}

/**
 * 别人的角色卡：设定正文不摊开，只留作者写给读者看的那两栏
 *（与应用市场、游戏大厅同规矩）。
 */
export function SealedNote({ hook, canvas, charName }: { hook?: string; canvas?: string; charName?: string }) {
    if (canvas?.trim()) {
        // 详情页没有对局，{{user}} 没有名字可用，退回默认的「你」
        const filled = applyMixMacros(canvas, charName ?? "", MIX_DEFAULT_USER_NAME, undefined, { escapeHtml: true });
        return <div className="mix-canvas-block"><MixRichText text={filled} /></div>;
    }
    return <DetailField label="Deskripsi singkat" value={hook} />;
}

export function DetailField({ label, value, code }: { label: string; value?: string; code?: boolean }) {
    if (!value?.trim()) return null;
    return (
        <div className="mix-detail-field">
            <div className="mix-detail-label">{label}</div>
            <div className="mix-detail-value" data-code={code ? "true" : undefined}>{value}</div>
        </div>
    );
}

export function MaterialDetail({ material }: { material: MixMaterial }) {
    if (material.kind === "character") {
        const card = material as MixCharacterCard;
        return (
            <>
                <DetailField label="Deskripsi singkat" value={card.hook} />
                {isMixCardFreeform(card) ? (
                    // 一框式：两段正文各一块，作者自己排的 ## 小节原样展示
                    <>
                        <DetailField label="Profil Karakter" value={card.profileText} />
                        <DetailField label="Dunia & Alur Cerita" value={card.worldText} />
                    </>
                ) : (
                    <>
                        <DetailField label="Informasi Dasar" value={card.baseInfo} />
                        <DetailField label="karakter" value={card.personality} />
                        <DetailField label="Penampilan" value={card.appearance} />
                        <DetailField label="Latar Belakang" value={card.background} />
                        <DetailField label="Pandangan Dunia" value={card.worldview} />
                        <DetailField label="Kognisi Awal" value={card.cognition} />
                        <DetailField label="Hubungan & Identitas" value={card.relations} />
                        <DetailField label="Alur Cerita Saat Ini" value={card.plot} />
                        <DetailField label="Pengaturan Tambahan" value={card.extra} />
                    </>
                )}
                <DetailField label="Dialog Pembuka" value={card.openings.map((o, i) => `${card.openings.length > 1 ? `〔${i + 1}〕` : ""}${o}`).join("\n\n")} />
            </>
        );
    }
    if (material.kind === "persona") {
        return (
            <>
                <DetailField label="Deskripsi singkat" value={material.hook} />
                <DetailField label="Nama Anda" value={material.userName} />
                <DetailField label="Persona Pengguna" value={material.content} />
            </>
        );
    }
    if (material.kind === "ticket") {
        return (
            <>
                <DetailField label="Deskripsi singkat" value={material.hook} />
                {/* 详情页先看效果再看字段：用作者留的示例数据就地渲染一遍 */}
                <MixPreviewInline
                    label="Pratinjau struk"
                    guide={false}
                    target={{ kind: "ticket", html: material.renderHtml, raw: material.previewRaw ?? "" }}
                    disabled={!material.renderHtml?.trim()}
                />
                <DetailField label="kontrak ekspor" value={material.contract} />
                <DetailField label="Kode Render" value={material.renderHtml} code />
            </>
        );
    }
    if (material.kind === "garnish") {
        return (
            <>
                <DetailField label="Deskripsi singkat" value={material.hook} />
                <MixPreviewInline
                    label="Coba pratinjau"
                    guide={false}
                    target={{ kind: "garnish", css: material.css }}
                    disabled={!material.css?.trim()}
                />
                <DetailField label="CSS Tampilan" value={material.css} code />
            </>
        );
    }
    if (material.kind === "encore") {
        const encoreHtml = mixEncoreRenderHtml(material);
        return (
            <>
                <DetailField label="Deskripsi singkat" value={material.hook} />
                <MixPreviewInline
                    label="Jalankan"
                    guide={false}
                    target={{ kind: "encore", html: encoreHtml, raw: material.previewRaw }}
                    disabled={!encoreHtml.trim()}
                />
                <DetailField label="kontrak ekspor" value={material.contract} />
                <DetailField label="Kode Render" value={encoreHtml} code />
            </>
        );
    }
    if (material.kind === "filter") {
        return (
            <>
                <DetailField label="Deskripsi singkat" value={material.hook} />
                <MixPreviewInline
                    label="Aturan Uji Coba"
                    guide={false}
                    target={{ kind: "filter", rules: material.rules }}
                    disabled={!material.rules.length}
                />
                <DetailField
                    label={`Aturan Pembersihan · ${material.rules.length} mengupas`}
                    value={material.rules
                        .map((r, i) => `${i + 1}.（${r.mode === "display" ? "Hanya Tampilan" : "Masuk Konteks"}）/${r.find}/ → ${r.replace || "(Hapus)"}`)
                        .join("\n")}
                    code
                />
            </>
        );
    }
    if (material.kind === "mechanism") {
        const layout = mixPanelLayoutOf(material);
        return (
            <>
                <DetailField label="Deskripsi singkat" value={material.hook} />
                {/* 试摆跑在与编辑器同一块假对局舞台上：界面能拖能点，钩子能当场跑一遍 */}
                <MixPreviewInline
                    label="Coba pasang"
                    guide={false}
                    target={{
                        kind: "mechanism",
                        name: material.name,
                        html: material.panelHtml ?? "",
                        layout: layout ?? MIX_PANEL_DEFAULT_LAYOUT,
                        script: material.script ?? "",
                        connectors: material.connectors,
                        dialogueButton: material.dialogueButton,
                        trusted: material.trusted,
                    }}
                    disabled={!material.panelHtml?.trim() && !material.script?.trim()}
                />
                {material.trusted ? (
                    <DetailField label="Mode eksekusi" value="信任模式：代码直接在对局页面里运行（不进沙盒），能画进正文、能联网、也能碰到本机数据。只在信任作者时装。" />
                ) : null}
                {material.dialogueButton?.icon ? (
                    <DetailField label="Tombol Dialog" value={`${material.dialogueButton.icon}${material.dialogueButton.title ? `　${material.dialogueButton.title}` : ""} (Satu di setiap akhir dialog, klik untuk maju ke antarmuka berikutnya)`} />
                ) : null}
                {material.connectors?.length ? (
                    <DetailField
                        label="Konektor yang diperlukan"
                        value={material.connectors.map((name) => `${name}${findMixConnector(name) ? "(Perangkat ini dikonfigurasi)" : "(Perangkat ini tidak dikonfigurasi, buat di \"Konektor\" lemari minuman)"}`).join("\n")}
                    />
                ) : null}
                <DetailField label="Logika kait (hook)" value={material.script} code />
                {layout ? <DetailField label="Tata Letak Antarmuka" value={mixPanelLayoutSummary(layout)} /> : null}
                <DetailField label="Kode antarmuka" value={material.panelHtml} code />
            </>
        );
    }
    return (
        <>
            <DetailField label="Deskripsi singkat" value={material.hook} />
            <DetailField label={`${MIX_KIND_LABELS[material.kind]} Konten`} value={material.content} />
        </>
    );
}
