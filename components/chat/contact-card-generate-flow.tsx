"use client";

// 名片「现场建档」流程：AI 推荐了一个档案库里没有的人 → 弹窗确认 →
// 按名字+聊天语境生成人设 → 可编辑预览 → 确认写入（与角色 app 生成配角
// 共用 materializeSupportingCharacter 落库）。

import { useState } from "react";
import {
    generateNamedSupportingCharacter,
    materializeSupportingCharacter,
    type GeneratedSupportingCharacter,
} from "@/lib/npc-generator";
import { buildChatContextExcerpt, resolveContactCard } from "@/lib/contact-card";
import { Loader2 } from "lucide-react";

type FlowStep = "confirm" | "generating" | "preview";

export function ContactCardGenerateFlow({
    recommenderCharacterId,
    recommenderName,
    contactName,
    sessionId,
    messageId,
    onClose,
    onCreated,
}: {
    recommenderCharacterId: string;
    recommenderName: string;
    contactName: string;
    sessionId: string;
    messageId: string;
    onClose: () => void;
    /** 写入完成（或发现已存在档案）后回调，气泡借此刷新解析状态 */
    onCreated: () => void;
}) {
    const [step, setStep] = useState<FlowStep>("confirm");
    const [draft, setDraft] = useState<GeneratedSupportingCharacter | null>(null);
    const [error, setError] = useState("");

    const patch = (partial: Partial<GeneratedSupportingCharacter>) => {
        setDraft(prev => (prev ? { ...prev, ...partial } : prev));
    };

    async function handleGenerate() {
        setStep("generating");
        setError("");
        try {
            const chatContext = buildChatContextExcerpt(sessionId, messageId, recommenderName);
            const generated = await generateNamedSupportingCharacter(recommenderCharacterId, contactName, chatContext);
            setDraft(generated);
            setStep("preview");
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setStep(draft ? "preview" : "confirm");
        }
    }

    function handleConfirmWrite() {
        if (!draft) return;
        // 防重：写入前再查一次（用户可能刚好手动建了同名角色）
        const existing = resolveContactCard(recommenderCharacterId, contactName);
        if (!existing.character) {
            materializeSupportingCharacter(draft, recommenderCharacterId, { allowAutoPost: false });
        }
        onCreated();
        onClose();
    }

    return (
        <div className="modal-overlay" onClick={step === "generating" ? undefined : onClose}>
            <div className="modal-dialog contact-card-flow-dialog" onClick={e => e.stopPropagation()}>
                {step === "confirm" && (
                    <>
                        <div className="ts-16 font-semibold text-center text-[var(--c-text)]">Hasilkan profil peran</div>
                        <p className="ts-13 text-[var(--c-text)] opacity-80 leading-relaxed">
                            Tidak ada"{" "}{contactName}{" "}”. Menurut{" "}{recommenderName}{" "}Konteks rekomendasi, buat profil untuk TA?
                        </p>
                        <p className="ts-11 text-[var(--c-text)] opacity-50 leading-relaxed">
                            Setelah pembuatan, Anda dapat mengedit dan mengonfirmasi; setelah menulis ke arsip, Anda dapat menambahkan TA sebagai teman.
                        </p>
                        {error && <p className="ts-12" style={{ color: "var(--c-danger, #d33)" }}>{error}</p>}
                        <div className="flex gap-3 w-full">
                            <button className="ui-btn ui-btn-ghost flex-1" onClick={onClose}>Batal</button>
                            <button className="ui-btn ui-btn-success flex-1" onClick={handleGenerate}>Menghasilkan karakter</button>
                        </div>
                    </>
                )}

                {step === "generating" && (
                    <>
                        <div className="ts-16 font-semibold text-center text-[var(--c-text)]">Hasilkan profil peran</div>
                        <div className="flex flex-col items-center gap-3 py-6">
                            <Loader2 size={26} className="animate-spin" style={{ color: "var(--c-icon)" }} />
                            <span className="ts-12 text-[var(--c-text)] opacity-60">Berdasarkan konteks obrolan, "{" "}{contactName}{" "}"Membangkitkan karakter...</span>
                        </div>
                    </>
                )}

                {step === "preview" && draft && (
                    <>
                        <div className="ts-16 font-semibold text-center text-[var(--c-text)]">mengonfirmasi"{" "}{contactName}{" "}"file</div>
                        <div className="contact-card-flow-fields">
                            <label className="contact-card-flow-label">Desain karakter (kartu karakter lengkap)</label>
                            <textarea
                                className="ui-input contact-card-flow-textarea"
                                style={{ minHeight: 140 }}
                                value={draft.persona}
                                onChange={e => patch({ persona: e.target.value })}
                            />
                            <label className="contact-card-flow-label">karakter</label>
                            <input
                                className="ui-input"
                                value={draft.personality}
                                onChange={e => patch({ personality: e.target.value })}
                            />
                            <label className="contact-card-flow-label">Desain karakter sederhana (disuntikkan ke karakter di dunia yang sama)</label>
                            <textarea
                                className="ui-input contact-card-flow-textarea"
                                style={{ minHeight: 72 }}
                                value={draft.briefPersona}
                                onChange={e => patch({ briefPersona: e.target.value })}
                            />
                            <div className="flex gap-2">
                                <div className="flex-1 flex flex-col gap-1">
                                    <label className="contact-card-flow-label">TA adalah{" "}{recommenderName}{" "}dari</label>
                                    <input className="ui-input" value={draft.relationLabel} onChange={e => patch({ relationLabel: e.target.value })} />
                                </div>
                                <div className="flex-1 flex flex-col gap-1">
                                    <label className="contact-card-flow-label">{recommenderName}{" "}Itu TA</label>
                                    <input className="ui-input" value={draft.reverseRelationLabel} onChange={e => patch({ reverseRelationLabel: e.target.value })} />
                                </div>
                            </div>
                        </div>
                        {error && <p className="ts-12" style={{ color: "var(--c-danger, #d33)" }}>{error}</p>}
                        <div className="flex gap-3 w-full">
                            <button className="ui-btn ui-btn-ghost flex-1" onClick={onClose}>Batal</button>
                            <button className="ui-btn ui-btn-outline flex-1" onClick={handleGenerate}>Diperbarui</button>
                            <button
                                className="ui-btn ui-btn-success flex-1"
                                disabled={!draft.persona.trim()}
                                onClick={handleConfirmWrite}
                            >
                                tulis berkas
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
