"use client";

// 全屏特效管理：底部全宽弹层，两个 Tab——「表情雨」自定义触发词规则；
// 「全屏特效」内置玩法（烟花/爱心/礼花/炸弹/骰子）。全局配置，所有会话共用。

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import {
    BUILTIN_SCREEN_EFFECTS,
    createChatScreenEffectRule,
    loadBuiltinScreenEffectSettings,
    loadChatScreenEffectRules,
    resetChatScreenEffectRules,
    saveBuiltinScreenEffectSettings,
    saveChatScreenEffectRules,
    type BuiltinScreenEffectSetting,
    type BuiltinScreenEffectType,
    type ChatScreenEffectRule,
} from "@/lib/chat-screen-effects";
import { ChatScreenEffectOverlay, type ActiveScreenEffect } from "./chat-screen-effect";

export function ScreenEffectSettingsModal({ onClose }: { onClose: () => void }) {
    const [tab, setTab] = useState<"rain" | "builtin">("rain");
    const [rules, setRules] = useState<ChatScreenEffectRule[]>(() => loadChatScreenEffectRules());
    const [builtins, setBuiltins] = useState<Record<BuiltinScreenEffectType, BuiltinScreenEffectSetting>>(
        () => loadBuiltinScreenEffectSettings(),
    );
    const [preview, setPreview] = useState<ActiveScreenEffect | null>(null);

    const updateRules = (next: ChatScreenEffectRule[]) => {
        setRules(next);
        saveChatScreenEffectRules(next);
    };
    const patchRule = (id: string, patch: Partial<ChatScreenEffectRule>) => {
        updateRules(rules.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)));
    };
    const patchBuiltin = (type: BuiltinScreenEffectType, patch: Partial<BuiltinScreenEffectSetting>) => {
        const next = { ...builtins, [type]: { ...builtins[type], ...patch } };
        setBuiltins(next);
        saveBuiltinScreenEffectSettings(next);
    };
    const playPreview = (effect: ActiveScreenEffect["effect"], emojis: string) => {
        setPreview({ runId: `preview_${Date.now()}`, effect, emojis });
    };

    return (
        <div className="modal-overlay modal-overlay-bottom" onClick={onClose}>
            <div className="modal-sheet screen-fx-sheet" onClick={e => e.stopPropagation()}>
                <span className="screen-fx-grabber" aria-hidden="true" />
                <div className="screen-fx-titles">
                    <h2 className="screen-fx-title">efek layar penuh</h2>
                    <p className="screen-fx-subtitle">Jika pesan berisi kata pemicu, maka pesan tersebut akan diputar secara otomatis dan umum untuk semua percakapan.</p>
                </div>

                <div className="screen-fx-tabs" role="tablist">
                    <button role="tab" aria-selected={tab === "rain"} {...(tab === "rain" ? { "data-active": "" } : {})} onClick={() => setTab("rain")}>
                        hujan emotikon
                    </button>
                    <button role="tab" aria-selected={tab === "builtin"} {...(tab === "builtin" ? { "data-active": "" } : {})} onClick={() => setTab("builtin")}>
                        efek layar penuh
                    </button>
                </div>

                <div className="screen-fx-list">
                    {tab === "rain" ? (
                        <>
                            <p className="screen-fx-note">Beberapa kata pemicu dapat dipisahkan dengan koma, dan pukulan pertama dilakukan dari atas ke bawah.</p>
                            {rules.length === 0 && <p className="screen-fx-note">Belum ada aturan, klik tombol di bawah untuk menambahkan</p>}
                            {rules.map(rule => (
                                <div key={rule.id} className="screen-fx-card" {...(rule.enabled ? { "data-enabled": "" } : {})}>
                                    <label className="screen-fx-field">
                                        <span>kata pemicu</span>
                                        <input
                                            type="text"
                                            value={rule.keyword}
                                            onChange={e => patchRule(rule.id, { keyword: e.target.value.slice(0, 60) })}
                                            placeholder="Seperti: selamat ulang tahun"
                                        />
                                    </label>
                                    <label className="screen-fx-field">
                                        <span>keberadaan emotikon</span>
                                        <input
                                            type="text"
                                            value={rule.emojis}
                                            onChange={e => patchRule(rule.id, { emojis: e.target.value.slice(0, 16) })}
                                            placeholder="Seperti: 🎂🎉"
                                        />
                                    </label>
                                    <div className="screen-fx-card-actions">
                                        <button className="screen-fx-pill-btn" onClick={() => playPreview("emoji_rain", rule.emojis)}>
                                            Pratinjau
                                        </button>
                                        <button className="screen-fx-icon-btn" aria-label="hapus aturan" onClick={() => updateRules(rules.filter(r => r.id !== rule.id))}>
                                            <Trash2 size={17} />
                                        </button>
                                        <Toggle checked={rule.enabled} onChange={c => patchRule(rule.id, { enabled: c })} />
                                    </div>
                                </div>
                            ))}
                            <button className="screen-fx-add-btn" onClick={() => updateRules([...rules, createChatScreenEffectRule()])}>
                                <Plus size={17} /> Tambahkan aturan
                            </button>
                        </>
                    ) : (
                        <>
                            <p className="screen-fx-note">Klik Kirim di kolom "Efek Khusus" pada panel emotikon, atau kirim pesan terpisah yang hanya berisi ikon yang akan dipicu; ikon tidak akan terpicu jika diapit di dalam teks.</p>
                            {BUILTIN_SCREEN_EFFECTS.map(effect => (
                                <div key={effect.type} className="screen-fx-card" {...(builtins[effect.type].enabled ? { "data-enabled": "" } : {})}>
                                    <div className="screen-fx-card-row">
                                        <span className="screen-fx-icon">{effect.icon}</span>
                                        <span className="screen-fx-name">{effect.name}</span>
                                        <button className="screen-fx-pill-btn" onClick={() => playPreview(effect.type, "")}>
                                            Pratinjau
                                        </button>
                                        <Toggle
                                            checked={builtins[effect.type].enabled}
                                            onChange={c => patchBuiltin(effect.type, { enabled: c })}
                                        />
                                    </div>
                                </div>
                            ))}
                        </>
                    )}
                </div>

                <div className="screen-fx-footer">
                    {tab === "rain" && (
                        <button className="screen-fx-reset-link" onClick={() => setRules(resetChatScreenEffectRules())}>
                            Kembalikan aturan default
                        </button>
                    )}
                    <button className="screen-fx-cta" onClick={onClose}>Menyelesaikan</button>
                </div>
            </div>
            <ChatScreenEffectOverlay active={preview} onDone={() => setPreview(null)} />
        </div>
    );
}
