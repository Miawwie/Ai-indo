"use client";

// 独家特调 · 材料预览：那几类"要眼见为实"的材料，编辑器与详情页共用同一套试穿——
// 小票喂示例数据渲染，装饰套在样例正文上，尾调进沙盒跑，滤网拿样文试洗，
// 机括摆进一块假的对局画面里，界面能拖能点、钩子能当场跑一遍看它还回来什么。

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, Copy, Play, X } from "lucide-react";
import { MixProseView, type MixProseDialogue } from "./prose-view";
import { MixRichText } from "./rich-text";
import { MixTicketFrame } from "./ticket-frame";
import { MixMechanismInline, MixMechanismPanel, sendMixDialogue } from "./mechanism-panel";
import { primeMixAudio } from "@/lib/mixology/audio-player";
import { scopeMixCss } from "@/lib/mixology/css-scope";
import { MIX_HOOK_LABELS, type MixHook } from "@/lib/mixology/mechanism-protocol";
import { disposeMixSandboxesForMaterial, runMixHook } from "@/lib/mixology/mechanism-runtime";
import { disposeMixTrusted, ensureMixTrusted, runMixTrustedHook, sendMixTrustedDialogue, type MixTrustedHost } from "@/lib/mixology/trusted-runtime";
import { MixTrustedSlot } from "./trusted-slot";
import { applyMixFilterRules } from "@/lib/mixology/prose";
import { MIX_CRAFT_PROMPTS } from "@/lib/mixology/crafting-guides";
import { MIX_KIND_LABELS, mixEncoreRenderHtml, type MixDialogueButton, type MixFilterRule, type MixMaterial, type MixMaterialKind, type MixPanelLayout, type MixState } from "@/lib/mixology/types";

/** 装饰预览用的样例正文：覆盖五种正文标记，方便作者一眼看全 */
const GARNISH_SAMPLE = [
    "[Minimarket · Sepuluh menit sebelum tutup]",
    "Ia merapikan tusuk sikut oden baris terakhir, mendongak dan melihatmu masih berdiri di pintu dan belum pergi.",
    "\"Bawa payudara?\" Bukan kalimat tanya, tapi pernyataan. *Setiap kali selalu seperti ini, pura-pura tidak tahu padahal tahu.*",
    "Hujan di luar membuat seluruh jalan basah berkilau, ~hanya lampu ini yang masih terjaga~.",
].join("\n");

export type MixPreviewTarget =
    | { kind: "ticket"; html: string; raw: string }
    | { kind: "garnish"; css: string }
    | { kind: "encore"; html: string; raw?: string }
    | { kind: "canvas"; html: string; cover?: string }
    | { kind: "filter"; rules: MixFilterRule[] }
    | { kind: "mechanism"; name: string; html: string; layout: MixPanelLayout; script: string; connectors?: string[]; dialogueButton?: MixDialogueButton; trusted?: boolean };

/**
 * 预览内容本体：各类材料的"眼见为实"。
 * guide=false 是详情页（看别人的作品）：收掉「先去某个框里写」这类写作指引——
 * 看的人手边没有编辑器，那些话只会让人摸不着头脑。
 */
function MixPreviewBody({ target, guide = true }: { target: MixPreviewTarget; guide?: boolean }) {
    return (
        <>
        {target.kind === "ticket" ? (
            target.raw.trim() ? (
                <>
                    <div className="mix-detail-label">Efek render dengan "Pratinjau Data Contoh"</div>
                    <div className="mix-ticket-wrap" style={{ marginTop: 8 }}>
                        <MixTicketFrame html={target.html} raw={target.raw} />
                    </div>
                </>
            ) : guide ? (
                <div className="mix-comment-empty">
                    Tulis beberapa baris contoh di "Pratinjau Data Contoh" terlebih dahulu,{" "}
                    <br />
                    {" "}kamu bisa melihat bagaimana struk dirender di sini.
                </div>
            ) : (
                <div className="mix-comment-empty">Pembuat tidak meninggalkan pratinjau data contoh, struk ini hanya dapat dilihat efeknya setelah masuk ke dalam permainan.</div>
            )
        ) : null}

        {target.kind === "garnish" ? (
            <>
                <div className="mix-detail-label">Efek yang diterapkan pada contoh permainan</div>
                {/* 试穿也走同一套收口，所见即对局里的实际效果。舞台带标题栏与输入栏——
                    外观管的是整个对局画面，只摆正文会让人以为部件类不生效 */}
                <div className="mix-garnish-stage mix-garnish-scope">
                    <style>{scopeMixCss(target.css)}</style>
                    <div className="mix-game-header" style={{ marginTop: 0 }}>
                        <span className="mix-icon-btn" aria-hidden="true"><ChevronLeft size={18} /></span>
                        <div className="mix-game-title">Coba panggung</div>
                        <span className="mix-icon-btn" aria-hidden="true"><Play size={14} /></span>
                    </div>
                    <MixProseView text={GARNISH_SAMPLE} />
                    <div className="mix-user-turn">
                        <div className="mix-user-bubble">Aku mengulurkan payung, "Pulang bersama?"</div>
                    </div>
                    <div className="mix-game-inputbar" style={{ pointerEvents: "none" }}>
                        <div className="mix-game-input" style={{ opacity: 0.75 }}>Kirim pesan...</div>
                        <span className="mix-send-btn"><Play size={14} /></span>
                    </div>
                </div>
                {guide ? <>
                <div className="mix-detail-label" style={{ marginTop: 14 }}>Nama kelas resmi yang tersedia</div>
                <div className="mix-detail-value" data-code="true">
                    {[
                        "── Kelas Semantik Teks ──",
                        ".mix-prose    Wadah teks (default 14px / tinggi baris 1.75)",
                        ".mix-para     Paragraf biasa (default indentasi baris pertama 2em, jika tidak ingin indentasi gunakan text-indent: 0)",
                        ".mix-scene    Baris transisi adegan ([])",
                        ".mix-dialogue Dialog (「」)",
                        ".mix-thought  Suara hati (* *)",
                        ".mix-accent   Penekanan (~ ~)",
                        ".mix-narration Narasi",
                        "",
                        ",── Kelas Komponen Antarmuka ──",
                        ".mix-game        Akar layar permainan (body / html / :root juga setara dengannya)",
                        ".mix-game-bg     Lapisan latar belakang sampul",
                        ".mix-game-header Bilah judul atas (bisa ganti baju tidak bisa disembunyikan: tombol kembali ada di dalamnya)",
                        ".mix-game-title  Teks judul",
                        ".mix-icon-btn    Tombol ikon (di kedua sisi bilah judul dan bilah input)",
                        ".mix-game-scroll Area gulir dialog",
                        ".mix-user-turn / .mix-user-bubble  Giliran pemain / gelembung pemain",
                        ".mix-assistant-turn Wadah balasan AI setiap giliran",
                        ".mix-turn-act    Tombol kecil salin/urung/edit di sudut pesan",
                        ".mix-game-inputbar Bilah input bawah",
                        ".mix-game-input  Kotak input",
                        ".mix-send-btn    Tombol kirim",
                        ".mix-state-bar / .mix-state-chip Bar status / Chip memori nilai",
                        ".mix-ticket-wrap Wadah kartu bilah status",
                        ".mix-encore-inline Wadah teater mini",
                        ".mix-game-thinking Indikator sedang menghasilkan",
                        "",
                        "Gaya hanya berlaku di dalam layar pertandingan, tidak memengaruhi halaman lain aplikasi",
                    ].join("\n")}
                </div>
                </> : null}
            </>
        ) : null}

        {target.kind === "filter" ? <MixFilterStage rules={target.rules} /> : null}

        {target.kind === "canvas" ? (
            <>
                <div className="mix-detail-label">Efek yang diletakkan di atas kedok sampul</div>
                <div
                    className="mix-canvas-stage"
                    style={target.cover ? { backgroundImage: `url(${target.cover})` } : undefined}
                >
                    <div className="mix-canvas-stage-body">
                        <MixRichText text={target.html} />
                    </div>
                </div>
            </>
        ) : null}

        {target.kind === "mechanism" ? <MixMechanismStage target={target} /> : null}

        {target.kind === "encore" ? (
            <>
                <div className="mix-detail-label">{target.raw?.trim() ? "Efek render dengan \"Pratinjau Data Contoh\"" : "Efek berjalan dari sketsa statis"}</div>
                <div style={{ marginTop: 8, borderRadius: 12, overflow: "hidden", background: "rgba(255,255,255,0.03)" }}>
                    <MixTicketFrame html={target.html} raw={target.raw ?? ""} />
                </div>
            </>
        ) : null}
        </>
    );
}


/** 滤网试洗的默认样文：星号加长破折号，最常见的两类清洗对象 */
const FILTER_SAMPLE = "**Dia berhenti sejenak**——「Hmm... Lembur juga hari ini?」";

/**
 * 滤网试洗：贴一段样文，即时看全部规则跑完的结果。
 * 与编辑器里的「试跑」同口径：不分模式、按顺序全部跑一遍，写错的正则自动作废。
 */
function MixFilterStage({ rules }: { rules: MixFilterRule[] }) {
    const [sample, setSample] = useState(FILTER_SAMPLE);
    const result = useMemo(
        () => applyMixFilterRules(applyMixFilterRules(sample, rules, "context"), rules, "display"),
        [sample, rules],
    );
    return (
        <>
            <div className="mix-detail-label">Tempelkan contoh teks untuk melihat hasil setelah aturan dijalankan</div>
            <textarea
                className="mix-textarea"
                style={{ minHeight: 72, marginTop: 8 }}
                value={sample}
                onChange={(e) => setSample(e.target.value)}
            />
            {sample ? <div className="mix-filter-result">{result || "(Semua telah dikosongkan)"}</div> : null}
        </>
    );
}

/** 机括试摆用的假对局：正文与角色名都写死，只是给面板一个真实比例的舞台 */
const MECH_SAMPLE = [
    "【Bar setelah jam tutup】",
    "Dia meletakkan cangkir terakhir secara terbalik di rak tanpa menoleh.",
    "「Hari ini kamu sedikit bicara。」",
].join("\n");
const MECH_CHAR = "Cheng Jibai";
const MECH_USER = "Alan";
/** 试跑钩子时喂进去的示例文本 */
const MECH_SAY = "Aku mendorong cangkir itu kembali, 「Hari ini aku tidak ingin bicara。」";
const MECH_REPLY = "【Bar】\nDia tidak menjawab, hanya meredupkan lampu dua tingkat.\n「Kalau begitu, duduk saja。」";
/** 试摆用的假对局 id：与真对局的沙盒互不相干 */
const MECH_SESSION = "mixpreview";
const MECH_MATERIAL = "mixpreview-mech";

function short(value: string, max = 220): string {
    const text = value.replace(/\s+/g, " ").trim();
    return text.length > max ? text.slice(0, max) + "…" : text;
}

/**
 * 机括试摆。
 * 上半是一块按对局画面比例画的舞台，面板就按它自己写的摆放落在上面——能拖、能点、
 * 界面调 mix.setStore / mix.say 都当真处理，作者看得见它到底落在哪、有多大。
 * 下半是钩子试跑：喂一份示例数据进沙盒跑一遍，把还回来的东西原样摊开。
 * 存储是同一份——钩子写完界面立刻能看见，这正是机括两半配合的样子。
 */
function MixMechanismStage({ target }: { target: Extract<MixPreviewTarget, { kind: "mechanism" }> }) {
    /**
     * 舞台按对局画面的真实长宽比来画。写死一个比例的话，同一份百分比摆放在这里和在
     * 对局里落到的位置就不是一回事——「预览和实际不一样」多半出在这。
     */
    const shellRef = useRef<HTMLDivElement | null>(null);
    const [ratio, setRatio] = useState("9 / 19.5");
    useEffect(() => {
        const app = shellRef.current?.closest(".mixology-app") ?? (typeof document !== "undefined" ? document.querySelector(".mixology-app") : null);
        const rect = app?.getBoundingClientRect();
        if (rect?.width && rect.height) setRatio(`${Math.round(rect.width)} / ${Math.round(rect.height)}`);
    }, []);
    const [store, setStore] = useState<Record<string, string>>({});
    const [state, setState] = useState<MixState>({});
    const [box, setBox] = useState<Partial<MixPanelLayout> | null>(null);
    const [said, setSaid] = useState<string[]>([]);
    // 对白按钮试点：声明了 dialogueButton 的机括，示例正文里每句对白后也画按钮，点了真递进界面
    const [marks, setMarks] = useState<Record<string, string>>({});
    // 代码里 mix.dialogueButton 登记的按钮（材料上填的旧写法也认）
    const [runtimeButton, setRuntimeButton] = useState<MixDialogueButton | null>(null);
    const handleDialogueButton = useCallback((_id: string, button: MixDialogueButton | null) => setRuntimeButton(button), []);
    const dialogue = useMemo<MixProseDialogue | undefined>(() => {
        const button = runtimeButton ?? target.dialogueButton;
        if (!button?.icon || !(target.html.trim() || (target.trusted && target.script.trim()))) return undefined;
        return {
            actions: [{ key: MECH_MATERIAL, icon: button.icon, title: button.title || target.name }],
            states: marks,
            idPrefix: "preview:",
            onTap: (_key, segmentId, text) => {
                primeMixAudio();
                if (target.trusted) sendMixTrustedDialogue(MECH_SESSION, MECH_MATERIAL, { id: segmentId, text, turnId: "preview" });
                else sendMixDialogue(MECH_MATERIAL, { id: segmentId, text, turnId: "preview" });
            },
        };
    }, [runtimeButton, target.dialogueButton, target.html, target.name, target.trusted, target.script, marks]);
    const [turn, setTurn] = useState(0);
    const [running, setRunning] = useState<MixHook | "">("");
    const [result, setResult] = useState<{ hook: MixHook; lines: string[] } | null>(null);

    // 代码改了就把旧沙盒收掉，否则跑的还是上一版
    useEffect(() => {
        disposeMixSandboxesForMaterial(MECH_MATERIAL);
        return () => disposeMixSandboxesForMaterial(MECH_MATERIAL);
    }, [target.script]);

    const layout = useMemo(() => ({ ...target.layout, ...(box ?? {}) }), [target.layout, box]);

    const fire = useCallback(async (hook: MixHook) => {
        if (!target.script.trim()) return;
        setRunning(hook);
        const payload = {
            hook,
            turnCount: turn,
            state,
            store,
            charName: MECH_CHAR,
            userName: MECH_USER,
            text: hook === "beforeSend" ? MECH_SAY : hook === "afterReply" ? MECH_REPLY : undefined,
            raw: hook === "rawReply" ? `[Bilah Status]\nKepercayaan: 61\nLokasi: Bar\n[/Bilah Status]\n\n ${MECH_REPLY}` : undefined,
            lastReply: hook === "beforeSend" ? MECH_REPLY : undefined,
            ticketRaw: hook === "afterReply" ? "Kepercayaan: 61\nLokasi: Bar" : undefined,
            encoreRaw: undefined,
        };
        const out = target.trusted
            ? await runMixTrustedHook(MECH_SESSION, MECH_MATERIAL, hook, payload)
            : await runMixHook(MECH_SESSION, MECH_MATERIAL, target.script, hook, payload);
        const lines: string[] = [];
        if (typeof out.text === "string") lines.push(`Penulisan ulang teks utama\n ${short(out.text, 400)}`);
        if (typeof out.raw === "string") lines.push(`Penulisan ulang teks asli (sebelum pemecahan)\n ${short(out.raw, 400)}`);
        if (typeof out.lastReply === "string") lines.push(`Penulisan ulang assistant terakhir\n ${short(out.lastReply, 400)}`);
        if (out.note) lines.push(`Pemberitahuan sementara · ${out.note.length} Karakter\n ${short(out.note, 600)}`);
        if (out.state) lines.push(`Nilai yang diingat · ${Object.entries(out.state).map(([k, v]) => `${k}=${v}`).join("、")}`);
        if (out.store) {
            lines.push(`Penyimpanan · ${Object.entries(out.store).map(([k, v]) => `${k}（${v.length} karakter)`).join("、") || "Telah dikosongkan"}`);
            setStore(out.store);
        }
        if (out.state) setState((prev) => ({ ...prev, ...out.state }));
        if (!lines.length) lines.push("Tidak ada respons.");
        setResult({ hook, lines });
        setRunning("");
        if (hook === "afterReply") setTurn((n) => n + 1);
    }, [target.script, target.trusted, turn, state, store]);

    const trusted = target.trusted === true && target.script.trim().length > 0;
    const hasPanel = trusted || target.html.trim().length > 0;
    const headless = !trusted && target.layout.slot === "hidden";
    const [toasts, setToasts] = useState<string[]>([]);
    const pushToast = useCallback((text: string) => setToasts((prev) => [...prev.slice(-2), text]), []);

    // 信任模式：在假舞台上真跑一遍代码——坑位挂到舞台的正文与下方，钩子按钮直接调它登记的函数
    const stateRef = useRef(state); stateRef.current = state;
    const storeRef = useRef(store); storeRef.current = store;
    const trustedHost = useMemo<MixTrustedHost>(() => ({
        getState: () => stateRef.current,
        getStore: () => storeRef.current,
        setStore: (_id, next) => setStore(next),
        setState: (patch) => setState((prev) => ({ ...prev, ...patch })),
        say: (text) => setSaid((prev) => [...prev.slice(-2), text]),
        toast: pushToast,
        mark: (_id, id, st) => setMarks((prev) => { const key = `${MECH_MATERIAL}|${id}`; const next = { ...prev }; if (st) next[key] = st; else delete next[key]; return next; }),
        dialogueButton: (_id, button) => setRuntimeButton(button),
        call: async () => { throw new Error("Jangan sesuaikan konektor di uji tata letak, coba lagi saat masuk ke pertandingan."); },
        play: () => pushToast("Jangan putar audio di uji tata letak, coba lagi saat masuk ke pertandingan."),
        stop: () => undefined,
        charName: () => MECH_CHAR,
        userName: () => MECH_USER,
    }), [pushToast]);
    useEffect(() => {
        if (!trusted) return;
        ensureMixTrusted(MECH_SESSION, {
            id: MECH_MATERIAL, kind: "mechanism", name: target.name || "Mekanisme", script: target.script,
            connectors: target.connectors, dialogueButton: target.dialogueButton, trusted: true,
            createdAt: 0, updatedAt: Date.now(),
        }, trustedHost);
        return () => disposeMixTrusted(MECH_SESSION);
    }, [trusted, target.script, target.name, target.connectors, target.dialogueButton, trustedHost]);

    return (
        <>
            {hasPanel ? (
            <>
            <div className="mix-detail-label">Antarmuka</div>
            <div className="mix-mech-stage" ref={shellRef} style={{ aspectRatio: ratio }}>
                <div className="mix-mech-bar">{MECH_CHAR}</div>
                <div className="mix-mech-prose" data-turn="preview">
                    <MixProseView text={MECH_SAMPLE} dialogue={dialogue} />
                    {trusted ? (
                        <>
                            <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="prose" turnId="preview" text={MECH_SAMPLE} index={0} state={state} store={store} charName={MECH_CHAR} userName={MECH_USER}
                                target={() => shellRef.current?.querySelector<HTMLElement>('[data-turn="preview"] .mix-prose') ?? null} />
                            <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="turn" turnId="preview" text={MECH_SAMPLE} index={0} state={state} store={store} charName={MECH_CHAR} userName={MECH_USER} />
                            <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="bottom" state={state} store={store} charName={MECH_CHAR} userName={MECH_USER} />
                        </>
                    ) : null}
                </div>
                <div className="mix-mech-input" />
                <div className="mix-panel-layer">
                    {trusted ? (
                        <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="float" state={state} store={store} charName={MECH_CHAR} userName={MECH_USER} className="mix-trusted-float" />
                    ) : null}
                    {target.html.trim() && headless ? (
                        <div hidden aria-hidden="true">
                            <MixMechanismInline
                                materialId={MECH_MATERIAL}
                                name={target.name || "Mekanisme"}
                                html={target.html}
                                state={state}
                                store={store}
                                onStore={(_id, next) => setStore(next)}
                                onState={(patch) => setState((prev) => ({ ...prev, ...patch }))}
                                onSay={(text) => setSaid((prev) => [...prev.slice(-2), text])}
                                connectors={target.connectors}
                                onDialogueButton={handleDialogueButton}
                                onMark={(_id, id, st) => setMarks((prev) => {
                                    const key = `${MECH_MATERIAL}|${id}`;
                                    const next = { ...prev };
                                    if (st) next[key] = st; else delete next[key];
                                    return next;
                                })}
                                onToast={pushToast}
                            />
                        </div>
                    ) : null}
                    {target.html.trim() && !headless ? (
                        <MixMechanismPanel
                            materialId={MECH_MATERIAL}
                            name={target.name || "Mekanisme"}
                            layout={layout}
                            html={target.html}
                            state={state}
                            store={store}
                            onStore={(_id, next) => setStore(next)}
                            onState={(patch) => setState((prev) => ({ ...prev, ...patch }))}
                            onSay={(text) => setSaid((prev) => [...prev.slice(-2), text])}
                            onBox={(_id, next) => setBox(next)}
                            connectors={target.connectors}
                                onDialogueButton={handleDialogueButton}
                            onMark={(_id, id, state) => setMarks((prev) => {
                                const key = `${MECH_MATERIAL}|${id}`;
                                const next = { ...prev };
                                if (state) next[key] = state; else delete next[key];
                                return next;
                            })}
                            onToast={pushToast}
                        />
                    ) : null}
                </div>
            </div>
            {box ? (
                <div className="mix-mech-hint">
                    Telah digeser · <button type="button" className="mix-mech-reset" onClick={() => setBox(null)}>Kembalikan</button>
                </div>
            ) : null}
            {headless ? <div className="mix-mech-hint">Mekanisme tanpa antarmuka: Panel tidak digambar, klik tombol di belakang dialog contoh untuk menguji reaksinya</div> : null}
            {trusted ? <div className="mix-mech-hint">Mode kepercayaan: Kode telah dieksekusi di panggung ini, slot tergantung pada teks utama contoh; konektor dan audio baru benar-benar dipanggil saat masuk pertandingan</div> : null}
            {toasts.length ? <div className="mix-mech-hint">Petunjuk mekanisme:{" "}{toasts[toasts.length - 1]}</div> : null}
            </>
            ) : null}

            <div className="mix-detail-label" style={hasPanel ? { marginTop: 14 } : undefined}>Kait · Ke- {turn} Putaran</div>
            <div className="mix-dock-row">
                {(Object.keys(MIX_HOOK_LABELS) as MixHook[]).map((hook) => (
                    <button
                        type="button"
                        className="mix-dock-chip"
                        key={hook}
                        disabled={!target.script.trim() || Boolean(running)}
                        data-on={result?.hook === hook ? "true" : undefined}
                        onClick={() => void fire(hook)}
                    >
                        {running === hook ? "Menjalankan..." : MIX_HOOK_LABELS[hook]}
                    </button>
                ))}
                <button type="button" className="mix-dock-chip" onClick={() => { setStore({}); setState({}); setSaid([]); setTurn(0); setResult(null); }}>
                    Setel Ulang
                </button>
            </div>
            {!target.script.trim() ? <div className="mix-mech-hint">Logika pengait belum ditulis.</div> : null}
            {result ? (
                <div className="mix-detail-value" data-code="true">
                    {result.lines.join("\n\n")}
                </div>
            ) : null}

            {Object.keys(store).length || Object.keys(state).length || said.length ? (
                <>
                    <div className="mix-detail-label" style={{ marginTop: 14 }}>Status saat ini</div>
                    <div className="mix-detail-value" data-code="true">
                        {[
                            `Penyimpanan · ${Object.keys(store).length ? Object.entries(store).map(([k, v]) => `${k} = ${short(v, 90)}`).join("\n     ") : "Kosong"}`,
                            `Nilai yang diingat · ${Object.keys(state).length ? Object.entries(state).map(([k, v]) => `${k}=${v}`).join("、") : "Kosong"}`,
                            said.length ? `Disebutkan di antarmuka · ${said.map((t) => short(t, 90)).join("\n     ")}` : "",
                        ].filter(Boolean).join("\n")}
                    </div>
                </>
            ) : null}
        </>
    );
}

/** 取一个能代表"内容变了"的键：用来给刷新做去抖，避免每敲一个字就重建沙盒 */
function previewKey(target: MixPreviewTarget): string {
    switch (target.kind) {
        case "ticket": return `t${target.html}${target.raw}`;
        case "garnish": return `g${target.css}`;
        case "encore": return `e${target.html}${target.raw ?? ""}`;
        case "canvas": return `c${target.html}${target.cover ?? ""}`;
        case "filter": return `f${JSON.stringify(target.rules)}`;
        case "mechanism": return `m${target.html}${target.script}${JSON.stringify(target.layout)}${(target.connectors ?? []).join(",")}${JSON.stringify(target.dialogueButton ?? null)}`;
    }
}

/**
 * 就地展开的预览：按钮点一下在下面直接铺开，不再弹窗。
 * 弹窗盖在整页上，作者一边改一边看时得反复开关，还容易根本没注意到它弹出来了。
 */
export function MixPreviewInline({
    label,
    target,
    disabled,
    guide,
}: {
    label: string;
    target: MixPreviewTarget;
    disabled?: boolean;
    /** false = 详情页语境：预览里不出现"先去某个框里写"这类编辑器指引 */
    guide?: boolean;
}) {
    const [open, setOpen] = useState(false);
    // 展开后是一直看得见的，若每次按键都重建 srcDoc，iframe 会不停闪。
    // 停手 400ms 再跟上：既是活的预览，也不闪。
    const [shown, setShown] = useState<MixPreviewTarget | null>(null);
    const latest = useRef(target);
    latest.current = target;
    const panelRef = useRef<HTMLDivElement | null>(null);
    const key = previewKey(target);

    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => setShown(latest.current), 400);
        return () => window.clearTimeout(timer);
    }, [open, key]);

    // 按钮可能正好在视口最下缘，展开的东西在屏幕外——那又变成"没注意到"了
    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => {
            panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 60);
        return () => window.clearTimeout(timer);
    }, [open]);

    // 内容被清空时收起，免得留一块空面板
    useEffect(() => {
        if (disabled && open) setOpen(false);
    }, [disabled, open]);

    return (
        <div className="mix-preview-inline">
            <button
                type="button"
                className="mix-pill-btn"
                data-open={open ? "true" : undefined}
                aria-expanded={open}
                onClick={() => {
                    if (!open) setShown(latest.current);
                    setOpen((prev) => !prev);
                }}
                disabled={disabled}
            >
                <Play size={13} style={{ verticalAlign: "-2px" }} /> {label}
                <ChevronDown size={13} className="mix-preview-caret" style={{ verticalAlign: "-2px" }} />
            </button>
            {open && shown ? (
                <div className="mix-preview-panel" ref={panelRef}>
                    <MixPreviewBody target={shown} guide={guide} />
                </div>
            ) : null}
        </div>
    );
}

// ── 提示词结构速查 ──
// 让作者知道自己写的东西最终落在提示词的哪一段、和别的材料怎么排队。

const STRUCTURE_ROWS: { section: string; from: string; kind?: string }[] = [
    { section: "(Deskripsi pembuka)", from: "Materi prakata (satu per babak), menyatakan bahwa ini adalah permainan peran, makin ke belakang makin tinggi prioritasnya; jika tidak diatur, bagian ini tidak ada (item resmi pabrik dapat dipilih di kandidat slot)", kind: "preface" },
    { section: "# Kerangka Utama Peran", from: "Basis (satu ## untuk setiap item saat menumpuk beberapa, judul menggunakan nama materi)", kind: "base" },
    { section: "# Informasi Karakter", from: "Kartu karakter. Saat mengisi per kotak, satu ## untuk setiap kotak: Nama karakter / Informasi dasar / Kepribadian / Penampilan / Latar belakang; Saat satu kotak, ## Nama karakter + teks asli dari kotak \"Informasi Karakter\"", kind: "character" },
    { section: "# Profil Pengguna", from: "Topeng, satu ## untuk setiap kotak: Nama / Persona pengguna (bagian ini ada jika diisi)", kind: "persona" },
    { section: "# Dunia & Alur", from: "Kartu karakter. Saat mengisi per kotak, satu ## untuk setiap kotak: Pandangan dunia / Pemahaman awal tentang {{user}} / Hubungan & identitas / Alur saat ini / Pengaturan tambahan; Saat satu kotak, ini adalah teks asli dari kotak \"Dunia & Alur\"", kind: "character" },
    { section: "# Gaya Penulisan", from: "Rasa (satu ## untuk setiap item saat menumpuk beberapa, judul menggunakan nama materi)", kind: "flavor" },
    { section: "# Persyaratan Output Teks", from: "Dua ##: Aturan markup teks bawaan (di depan) + konten cangkir (di belakang)", kind: "glass" },
    { section: "# Bilah Status", from: "Penjelasan format di depan, \"Kontrak Output\" dari tiket kecil adalah satu ##, cangkangnya adalah [Bilah Status]...[/Bilic Status]", kind: "ticket" },
    { section: "# Teater Mini", from: "Penjelasan format di depan, \"Kontrak Output\" dari nada penutup adalah satu ##, cangkangnya adalah [Teater Mini]...[/Teater Mini]", kind: "encore" },
    { section: "# Contoh Percakapan", from: "Kartu karakter: Contoh percakapan", kind: "character" },
    { section: "# Pemeriksaan Format Output", from: "Periksa materi (gabungkan secara berurutan jika menumpuk beberapa); jika tidak dipasang, bagian ini tidak ada (item resmi pabrik dapat dipilih di kandidat slot)", kind: "checklist" },
];

export function MixStructureSheet({ highlight, onClose }: { highlight?: string; onClose: () => void }) {
    return (
        <div className="mix-sheet-mask" onClick={onClose}>
            <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="mix-sheet-head">
                    <div className="mix-sheet-title">Struktur Prompt</div>
                    <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="penutup"><X size={18} /></button>
                </div>
                <div className="mix-sheet-body">
                    <div className="mix-struct-note">
                        <b>Judul kotak di editor adalah judul di prompt.</b>{" "}Kotak yang tidak diisi akan hilang seluruhnya; teks di dalam <code>{"{{char}}"}</code> / <code>{"{{user}}"}</code> akan diganti dengan nama karakter dan nama yang Anda isi. Judul # di berbagai bagian di bawah dapat ditulis ulang seluruhnya di "Judul Bagian Kustom" dari materi prakata (referensi silang ikut berubah), yang ditampilkan di sini adalah judul default.
                    </div>

                    <div className="mix-detail-label" style={{ marginTop: 14 }}>Prompt sistem (sebelum riwayat percakapan)</div>
                    <div className="mix-struct-list">
                        {STRUCTURE_ROWS.map((row) => (
                            <div className="mix-struct-row" data-on={highlight && row.kind === highlight ? "true" : undefined} key={row.section}>
                                <div className="mix-struct-section">{row.section}</div>
                                <div className="mix-struct-from">← {row.from}</div>
                            </div>
                        ))}
                    </div>

                    <div className="mix-struct-divider">［ Riwayat Percakapan ］</div>

                    <div className="mix-struct-list">
                        <div className="mix-struct-row" data-on={highlight === "strength" ? "true" : undefined}>
                            <div className="mix-struct-section">【Persyaratan Prioritas Tertinggi】</div>
                            <div className="mix-struct-from">← Angostura (satu-satunya bagian yang diletakkan setelah riwayat, paling dekat dengan generasi, paling sulit dilupakan)</div>
                        </div>
                    </div>

                    <div className="mix-struct-divider">［ Generasi Babak Ini ］</div>

                    <div className="mix-detail-label" style={{ marginTop: 16 }}>Bagian yang tidak masuk ke prompt</div>
                    <div className="mix-struct-note" data-on={highlight === "filter" ? "true" : undefined}>
                        <b>Tampilan</b>{" "}CSS, kode render untuk{" "}<b>tiket kecil & nada penutup,</b>{" "}dari{" "}<b>Kanvas Pembuka</b>、<b>Filter</b>{" "}Aturan hanya berlaku di antarmuka, sepanjang apa pun tidak memakan konteks.{" "}<b>Dialog Pembuka</b>{" "}Dikirim terpisah sebagai pesan karakter pertama dalam game, tidak ada di prompt sistem.
                    </div>
                </div>
            </div>
        </div>
    );
}

// ── 制作说明 ──
// 每类材料一份写好的委托词：复制发给任意 AI，末尾补一句自己的想法，
// 拿回来的内容按【框名】逐段贴回编辑器。文案本体在 lib/mixology/crafting-guides.ts。

export function MixCraftSheet({ kind, onClose }: { kind: MixMaterialKind; onClose: () => void }) {
    const prompt = MIX_CRAFT_PROMPTS[kind];
    const [copied, setCopied] = useState(false);

    const copy = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(prompt);
        } catch {
            // 剪贴板 API 不可用（旧内核 / 非安全上下文）：退回选区复制
            const box = document.createElement("textarea");
            box.value = prompt;
            box.style.position = "fixed";
            box.style.opacity = "0";
            document.body.appendChild(box);
            box.select();
            try { document.execCommand("copy"); } finally { box.remove(); }
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    }, [prompt]);

    return (
        <div className="mix-sheet-mask" onClick={onClose}>
            <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="mix-sheet-head">
                    <div className="mix-sheet-title">Instruksi pembuatan untuk AI · {MIX_KIND_LABELS[kind]}</div>
                    <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="penutup"><X size={18} /></button>
                </div>
                <div className="mix-sheet-body">
                    <div className="mix-struct-note">
                        Berikut adalah{" "}<b>instruksi</b>{" "}yang sudah dibuat: Salin seluruh bagian dan kirim ke AI mana pun (Doubao, DeepSeek, ChatGPT), tambahkan ide Anda di bagian akhir{" "}<b>[Ide Saya]</b>{" "}dan AI akan menghasilkan konten per bagian sesuai kotak editor, cukup salin kembali per kotak.
                    </div>
                    <button type="button" className="mix-craft-copy" data-done={copied ? "true" : undefined} onClick={() => void copy()}>
                        {copied ? <Check size={14} /> : <Copy size={14} />}
                        {copied ? "Berhasil disalin, kirim ke AI sekarang" : "Salin Instruksi"}
                    </button>
                    <div className="mix-craft-text">{prompt}</div>
                </div>
            </div>
        </div>
    );
}

/**
 * 半宽缩样容器：内容按两倍宽渲染再 scale(0.5)，视觉上等于手机全宽比例。
 * transform 不改布局高度，这里用 ResizeObserver 量内层实际高度、给外层
 * 一半——卡片高度就跟着渲染内容走，矮小票出矮卡，长装饰出长卡。
 */
function HalfScale({ children }: { children: ReactNode }) {
    const innerRef = useRef<HTMLDivElement | null>(null);
    const [height, setHeight] = useState(120);
    useEffect(() => {
        const el = innerRef.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(() => setHeight(Math.max(60, Math.ceil(el.offsetHeight / 2))));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return (
        <div style={{ position: "relative", height, overflow: "hidden" }}>
            <div ref={innerRef} style={{ position: "absolute", top: 0, left: 0, width: "200%", transform: "scale(0.5)", transformOrigin: "0 0" }}>
                {children}
            </div>
        </div>
    );
}

/**
 * 瀑布卡的自动封面：没配封面的小票/装饰/尾调，用自己的渲染效果缩样当海报——
 * 这几类材料"长什么样"本来就该由渲染代码说话，不必再让作者传一张图。
 * 卡片高度跟随缩样实际高度（HalfScale 量高）；渲染不出来（缺示例数据、
 * 缺代码）时返回 null。角色卡除外：它的封面是人物立绘，画布缩样代替不了。
 */
/** 这件材料能不能渲染出自动封面：MatCard 据此决定走缩样流还是占位纹 */
export function mixMatHasAutoCover(material: MixMaterial): boolean {
    if (material.kind === "ticket") return Boolean(material.renderHtml?.trim() && material.previewRaw?.trim());
    if (material.kind === "encore") {
        if (!mixEncoreRenderHtml(material).trim()) return false;
        return !(material.contract?.trim() && !material.previewRaw?.trim());
    }
    if (material.kind === "garnish") return Boolean(material.css.trim());
    return false;
}

export function MixMatAutoCover({ material }: { material: MixMaterial }) {
    if (material.kind === "ticket") {
        const html = material.renderHtml?.trim() ?? "";
        const raw = material.previewRaw?.trim() ?? "";
        if (!html || !raw) return null;
        return <HalfScale><MixTicketFrame html={html} raw={raw} /></HalfScale>;
    }
    if (material.kind === "encore") {
        const html = mixEncoreRenderHtml(material).trim();
        if (!html) return null;
        const raw = material.previewRaw?.trim() ?? "";
        // AI 供稿型没留示例数据就渲染不出内容，别摆一张空壳
        if (material.contract?.trim() && !raw) return null;
        return <HalfScale><MixTicketFrame html={html} raw={raw} /></HalfScale>;
    }
    if (material.kind === "garnish") {
        if (!material.css.trim()) return null;
        return (
            <HalfScale>
                <div className="mix-garnish-stage mix-garnish-scope" style={{ margin: 0, border: "none", borderRadius: 0 }}>
                    <style>{scopeMixCss(material.css)}</style>
                    <MixProseView text={GARNISH_SAMPLE} />
                </div>
            </HalfScale>
        );
    }
    return null;
}
