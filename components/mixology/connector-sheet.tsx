"use client";

// 独家特调 · 连接器管理（酒柜页头部打开的底部弹层）。
// 连接器是玩家自己的外部接口配置：名字、地址、请求头（密钥在这）、请求体模板。
// 机括材料只声明名字，界面里 mix.call(名字, 参数) 由宿主代调（见 lib/mixology/connectors）。
// 不是材料：不进酒柜列表、不导出、不上大厅，永远只留在本机。

import { useEffect, useState } from "react";
import { Plug, Trash2, X } from "lucide-react";
import type { MixConnector, MixConnectorResponse } from "@/lib/mixology/types";
import { createMixId, MIX_CONNECTOR_NAME_RE } from "@/lib/mixology/types";
import { deleteMixConnector, loadMixConnectors, MIX_CONNECTORS_UPDATED_EVENT, saveMixConnector } from "@/lib/mixology/storage";
import {
    formatMixConnectorHeaders,
    MIX_CONNECTOR_PRESETS,
    normalizeMixConnectorParams,
    parseMixConnectorHeaders,
    runMixConnector,
} from "@/lib/mixology/connectors";
import { MixConfirm } from "./mixology-shared";

type Draft = {
    id: string;
    name: string;
    note: string;
    url: string;
    method: "POST" | "GET";
    headersText: string;
    body: string;
    response: MixConnectorResponse;
    preset?: string;
    createdAt: number;
};

function draftOf(connector?: MixConnector): Draft {
    return {
        id: connector?.id ?? createMixId("mixconn"),
        name: connector?.name ?? "",
        note: connector?.note ?? "",
        url: connector?.url ?? "",
        method: connector?.method ?? "POST",
        headersText: formatMixConnectorHeaders(connector?.headers),
        body: connector?.body ?? "",
        response: connector?.response ?? "json",
        preset: connector?.preset,
        createdAt: connector?.createdAt ?? Date.now(),
    };
}

/** 请求头里像密钥的值打码显示：列表页别把密钥亮出来 */
function maskSecrets(headers: Record<string, string>): string {
    return Object.entries(headers)
        .filter(([key]) => /authorization|key|token|secret/i.test(key))
        .map(([key, value]) => `${key}: ${value.length > 10 ? `${value.slice(0, 6)}…${value.slice(-3)}` : "•••"}`)
        .join(" · ");
}

export function MixConnectorSheet({ onClose, onToast }: { onClose: () => void; onToast: (message: string) => void }) {
    const [list, setList] = useState<MixConnector[]>(() => loadMixConnectors());
    const [draft, setDraft] = useState<Draft | null>(null);
    const [error, setError] = useState("");
    const [removing, setRemoving] = useState<MixConnector | null>(null);
    // 试调用：参数 JSON + 结果摘要
    const [testParams, setTestParams] = useState('{ "text": "你好，这是一次连接器测试。" }');
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState("");

    useEffect(() => {
        const refresh = () => setList(loadMixConnectors());
        window.addEventListener(MIX_CONNECTORS_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(MIX_CONNECTORS_UPDATED_EVENT, refresh);
    }, []);

    const openEditor = (connector?: MixConnector) => {
        setDraft(draftOf(connector));
        setError("");
        setTestResult("");
    };

    const applyPreset = (presetId: string) => {
        const preset = MIX_CONNECTOR_PRESETS.find((p) => p.id === presetId);
        if (!preset || !draft) return;
        const built = preset.build();
        setDraft({
            ...draft,
            name: draft.name || built.name,
            note: built.note ?? "",
            url: built.url,
            method: built.method,
            headersText: formatMixConnectorHeaders(built.headers),
            body: built.body,
            response: built.response,
            preset: preset.id,
        });
        setError("");
    };

    const toConnector = (): MixConnector | { err: string } => {
        if (!draft) return { err: "Tidak ada konektor yang sedang diedit." };
        const name = draft.name.trim().toLowerCase();
        if (!MIX_CONNECTOR_NAME_RE.test(name)) return { err: "Nama hanya boleh menggunakan huruf kecil, angka, - dan _, diawali huruf atau angka, maksimal 32 karakter." };
        const url = draft.url.trim();
        try {
            const parsed = new URL(url.replace(/\{\{[^}]*\}\}/g, "x"));
            if (!/^https?:$/.test(parsed.protocol)) throw new Error("bad");
        } catch {
            return { err: "Alamat harus berupa tautan http(s) yang lengkap." };
        }
        return {
            id: draft.id,
            name,
            note: draft.note.trim() || undefined,
            url,
            method: draft.method,
            headers: parseMixConnectorHeaders(draft.headersText),
            body: draft.body,
            response: draft.response,
            preset: draft.preset,
            createdAt: draft.createdAt,
            updatedAt: Date.now(),
        };
    };

    const handleSave = () => {
        const connector = toConnector();
        if ("err" in connector) { setError(connector.err); return; }
        const clash = list.find((c) => c.name === connector.name && c.id !== connector.id);
        saveMixConnector(connector);
        setList(loadMixConnectors());
        setDraft(null);
        onToast(clash ? `「${connector.name} " telah disimpan, menggantikan yang lama dengan nama sama.` : `Konektor " ${connector.name} " telah disimpan.`);
    };

    const handleTest = async () => {
        const connector = toConnector();
        if ("err" in connector) { setError(connector.err); return; }
        let params: unknown;
        try {
            params = JSON.parse(testParams || "{}");
        } catch {
            setError("Parameter uji coba bukan JSON yang valid.");
            return;
        }
        const normalized = normalizeMixConnectorParams(params);
        if ("err" in normalized) { setError(normalized.err); return; }
        setError("");
        setTesting(true);
        setTestResult("Memuat...");
        try {
            const result = await runMixConnector(connector, normalized.params);
            if (!result.ok) { setTestResult(`Gagal: ${result.error}`); return; }
            const preview = typeof result.data === "string"
                ? result.data.slice(0, 300)
                : JSON.stringify(result.data).slice(0, 300);
            setTestResult(`HTTP ${result.status} · ${preview}${preview.length >= 300 ? "…" : ""}`);
        } finally {
            setTesting(false);
        }
    };

    return (
        <div className="mix-sheet-mask" onClick={onClose}>
            <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="mix-sheet-head">
                    <div className="mix-sheet-title">{draft ? (list.some((c) => c.id === draft.id) ? "Edit Konektor" : "Konektor Baru") : "Konektor"}</div>
                    <button type="button" className="mix-icon-btn" onClick={draft ? () => setDraft(null) : onClose} aria-label={draft ? "kembali" : "penutup"}><X size={18} /></button>
                </div>
                <div className="mix-sheet-body">
                    {!draft ? (
                        <>
                            <div className="mix-struct-note" style={{ marginTop: 4 }}>
                                Konektor adalah antarmuka eksternal Anda (alamat, kunci, templat bodi hanya disimpan secara lokal). Mekanisme hanya mendeklarasikan nama yang digunakan, aplikasi mengirimkan permintaan saat diklik, mekanisme tidak dapat mengakses kunci, dan data hanya dikirim ke alamat yang Anda masukkan.
                            </div>
                            {list.length ? (
                                <div className="mix-conn-list">
                                    {list.map((connector) => (
                                        <button type="button" className="mix-conn-row" key={connector.id} onClick={() => openEditor(connector)}>
                                            <span className="mix-conn-icon"><Plug size={15} /></span>
                                            <span className="mix-conn-main">
                                                <span className="mix-conn-name">{connector.name}</span>
                                                <span className="mix-conn-sub">{connector.note || connector.url}</span>
                                                {maskSecrets(connector.headers) ? <span className="mix-conn-sub">{maskSecrets(connector.headers)}</span> : null}
                                            </span>
                                            <span
                                                role="button"
                                                tabIndex={0}
                                                className="mix-icon-btn"
                                                aria-label={`Hapus Konektor ${connector.name}`}
                                                onClick={(e) => { e.stopPropagation(); setRemoving(connector); }}
                                                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); setRemoving(connector); } }}
                                            >
                                                <Trash2 size={15} />
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            ) : (
                                <div className="mix-empty" style={{ padding: "26px 0" }}>Belum ada konektor. Mekanisme resmi "Baca" memerlukan tts, gunakan preset di bawah untuk membuat dengan satu klik.</div>
                            )}
                            <div className="mix-conn-actions">
                                <button type="button" className="mix-pill-btn" onClick={() => openEditor()}>Tulis sendiri</button>
                                {MIX_CONNECTOR_PRESETS.map((preset) => (
                                    <button
                                        type="button"
                                        className="mix-pill-btn"
                                        data-tone="gold"
                                        key={preset.id}
                                        onClick={() => {
                                            const built = preset.build();
                                            setDraft({ ...draftOf(), name: built.name, note: built.note ?? "", url: built.url, method: built.method, headersText: formatMixConnectorHeaders(built.headers), body: built.body, response: built.response, preset: preset.id });
                                            setError("");
                                            setTestResult("");
                                        }}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="mix-conn-actions" style={{ marginTop: 4 }}>
                                {MIX_CONNECTOR_PRESETS.map((preset) => (
                                    <button type="button" className="mix-pill-btn" data-tone={draft.preset === preset.id ? "gold" : "ghost"} key={preset.id} onClick={() => applyPreset(preset.id)}>
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                            {draft.preset ? (
                                <div className="mix-form-note">{MIX_CONNECTOR_PRESETS.find((p) => p.id === draft.preset)?.note}</div>
                            ) : null}
                            <label className="mix-form-label">Nama · <b>Dicari oleh mekanisme</b></label>
                            <input className="mix-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Contoh: tts (huruf kecil, angka, -, _)" spellCheck={false} autoCapitalize="none" />
                            <label className="mix-form-label">Komentar</label>
                            <input className="mix-input" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="Keterangan untuk diri sendiri, opsional" />
                            <label className="mix-form-label">Alamat · <b>Wajib diisi</b></label>
                            <input className="mix-input" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://…" spellCheck={false} autoCapitalize="none" />
                            <div className="mix-conn-two">
                                <label className="mix-conn-field">
                                    <span className="mix-form-label">Metode</span>
                                    <select className="mix-input" value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value === "GET" ? "GET" : "POST" })}>
                                        <option value="POST">POST</option>
                                        <option value="GET">GET</option>
                                    </select>
                                </label>
                                <label className="mix-conn-field">
                                    <span className="mix-form-label">Format respons untuk mekanisme</span>
                                    <select className="mix-input" value={draft.response} onChange={(e) => setDraft({ ...draft, response: (e.target.value as MixConnectorResponse) })}>
                                        <option value="json">JSON (urai ke objek)</option>
                                        <option value="text">Teks</option>
                                        <option value="blob">Biner (audio/gambar, ubah ke data: URL)</option>
                                    </select>
                                </label>
                            </div>
                            <label className="mix-form-label">Header Permintaan · <b>Tulis kunci rahasia di sini</b></label>
                            <textarea
                                className="mix-textarea"
                                data-code="true"
                                style={{ minHeight: 80 }}
                                value={draft.headersText}
                                onChange={(e) => setDraft({ ...draft, headersText: e.target.value })}
                                placeholder={"Satu per baris \"Nama: Nilai\", mis:\nContent-Type: application/json\nAuthorization: Bearer sk-…"}
                                spellCheck={false}
                                autoCapitalize="none"
                            />
                            {draft.method === "POST" ? (
                                <>
                                    <label className="mix-form-label">Templat Body Permintaan</label>
                                    <textarea
                                        className="mix-textarea"
                                        data-code="true"
                                        style={{ minHeight: 150 }}
                                        value={draft.body}
                                        onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                                        placeholder={'{{参数名}} akan diganti dengan parameter dari mix.call, {{参数名|默认值}} untuk nilai default. Jika templat berupa JSON, string yang dimasukkan akan di-escape otomatis.\nMis: { "text": "{{text}}", "voice": "{{voice|default}}" }'}
                                        spellCheck={false}
                                        autoCapitalize="none"
                                    />
                                </>
                            ) : (
                                <div className="mix-form-note">GET tidak memiliki body; tulis parameter di URL, mis: https://api.example.com/say?text{" "}{"={{text}}"}</div>
                            )}
                            <label className="mix-form-label">Uji Panggilan · <b>JSON Parameter</b></label>
                            <textarea
                                className="mix-textarea"
                                data-code="true"
                                style={{ minHeight: 56 }}
                                value={testParams}
                                onChange={(e) => setTestParams(e.target.value)}
                                spellCheck={false}
                                autoCapitalize="none"
                            />
                            <div className="mix-conn-actions">
                                <button type="button" className="mix-pill-btn" data-tone="ghost" onClick={() => void handleTest()} disabled={testing}>{testing ? "Memuat..." : "Coba Kirim Sekali"}</button>
                                <button type="button" className="mix-pill-btn" onClick={handleSave}>Simpan</button>
                            </div>
                            {testResult ? <div className="mix-form-note" style={{ wordBreak: "break-all" }}>{testResult}</div> : null}
                            {error ? <div className="mix-form-error">{error}</div> : null}
                            <div className="mix-struct-note" style={{ marginTop: 10 }}>
                                API harus mengizinkan CORS, jika tidak permintaan akan gagal. Kunci hanya disimpan secara lokal, tidak ikut diekspor, dan tidak akan diunggah ke lobi.
                            </div>
                        </>
                    )}
                </div>
            </div>
            {removing ? (
                <MixConfirm
                    title={`Hapus konektor " ${removing.name}」？`}
                    body="Skill yang menggunakannya akan memunculkan error &quot;Konektor tidak ditemukan di perangkat ini&quot; saat dipanggil."
                    confirmText="Hapus"
                    tone="danger"
                    onConfirm={() => { deleteMixConnector(removing.id); setList(loadMixConnectors()); setRemoving(null); }}
                    onCancel={() => setRemoving(null)}
                />
            ) : null}
        </div>
    );
}
