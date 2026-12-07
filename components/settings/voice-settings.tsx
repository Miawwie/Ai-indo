"use client";

import { useState, useEffect, useRef, useCallback, useContext } from "react";
import { Plus, Play, Pause, AlertCircle, RefreshCw, FileEdit, Trash2, X, Check, Upload, List } from "lucide-react";
import { SettingsContext } from "../phone-settings-app";
import type { VoiceApiConfig } from "@/lib/settings-types";
import { loadVoiceConfigs, saveVoiceConfigs } from "@/lib/settings-storage";
import { synthesizeSpeech } from "@/lib/tts-service";
import { ConfirmDialog } from "@/components/ui/modal";
import { Toggle, Input } from "@/components/ui/form";
import { Alert } from "@/components/ui/feedback";

const SUPPORTED_VOICE_PROVIDERS = new Set(["Minimax", "OpenAI"]);
const MINIMAX_BASE_URL_OPTIONS = [
    { id: "cn", label: "Versi Domestik", baseUrl: "https://api.minimaxi.com/v1" },
    { id: "global", label: "Versi Luar Negeri", baseUrl: "https://api.minimax.io/v1" },
];
const DEFAULT_MINIMAX_BASE_URL = MINIMAX_BASE_URL_OPTIONS[0].baseUrl;
const GLOBAL_MINIMAX_BASE_URL = MINIMAX_BASE_URL_OPTIONS[1].baseUrl;
const MINIMAX_SPEED_MIN = 0.5;
const MINIMAX_SPEED_MAX = 2.0;
const MINIMAX_SPEED_STEP = 0.1;
const DEFAULT_SPEECH_SPEED = 1.0;
// Minimax voice_setting.pitch：半音，官方范围 ±12，0 为原声
const MINIMAX_PITCH_MIN = -12;
const MINIMAX_PITCH_MAX = 12;
const MINIMAX_PITCH_STEP = 1;
const DEFAULT_SPEECH_PITCH = 0;
const VOICE_PROVIDER_OPTIONS = [
    { value: "OpenAI", label: "OpenAI TTS" },
    { value: "MinimaxCN", label: "Suara Minimax Versi Domestik" },
    { value: "MinimaxGlobal", label: "Suara Minimax Versi Luar Negeri" },
];

const DEFAULT_VOICE_CONFIGS: VoiceApiConfig[] = [
    {
        id: "default-minimax-tts",
        name: "Suara Minimax",
        provider: "Minimax",
        apiKey: "",
        baseUrl: DEFAULT_MINIMAX_BASE_URL,
        model: "speech-2.8-turbo",
        defaultVoice: "male-qn-qingse",
        speechSpeed: DEFAULT_SPEECH_SPEED,
        speechPitch: DEFAULT_SPEECH_PITCH,
        enableSTT: true,
        enableTTS: true,
    }
];

const DEFAULT_MINIMAX_MODELS = [
    { id: "speech-2.8-hd", name: "speech-2.8-hd" },
    { id: "speech-2.8-turbo", name: "speech-2.8-turbo" },
    { id: "speech-2.6-hd", name: "speech-2.6-hd" },
    { id: "speech-2.6-turbo", name: "speech-2.6-turbo" },
    { id: "speech-02-hd", name: "speech-02-hd" },
    { id: "speech-02-turbo", name: "speech-02-turbo" },
    { id: "speech-01-hd", name: "speech-01-hd" },
    { id: "speech-01-turbo", name: "speech-01-turbo (Kecepatan cepat/Hemat biaya)" },
];

const MINIMAX_LANGUAGE_OPTIONS = [
    { value: "", label: "Tidak ditentukan (Pertahankan default)" },
    { value: "auto", label: "Deteksi Otomatis" },
    { value: "Chinese", label: "Mandarin" },
    { value: "Chinese,Yue", label: "Kanton" },
    { value: "English", label: "Inggris" },
    { value: "Arabic", label: "Arab" },
    { value: "Russian", label: "Rusia" },
    { value: "Spanish", label: "Spanyol" },
    { value: "French", label: "Prancis" },
    { value: "Portuguese", label: "Bahasa Portugis" },
    { value: "German", label: "Bahasa Jerman" },
    { value: "Turkish", label: "Bahasa Turki" },
    { value: "Dutch", label: "Bahasa Belanda" },
    { value: "Ukrainian", label: "Bahasa Ukraina" },
    { value: "Vietnamese", label: "Bahasa Vietnam" },
    { value: "Indonesian", label: "Bahasa Indonesia" },
    { value: "Japanese", label: "Bahasa Jepang" },
    { value: "Italian", label: "Bahasa Italia" },
    { value: "Korean", label: "Bahasa Korea" },
    { value: "Thai", label: "Bahasa Thai" },
    { value: "Polish", label: "Bahasa Polandia" },
    { value: "Romanian", label: "Bahasa Rumania" },
    { value: "Greek", label: "Bahasa Yunani" },
    { value: "Czech", label: "Bahasa Cheska" },
    { value: "Finnish", label: "Bahasa Finlandia" },
    { value: "Hindi", label: "Bahasa Hindi" },
    { value: "Bulgarian", label: "Bahasa Bulgaria" },
    { value: "Danish", label: "Bahasa Denmark" },
    { value: "Hebrew", label: "Bahasa Ibrani" },
    { value: "Malay", label: "Bahasa Melayu" },
    { value: "Persian", label: "Bahasa Persia" },
    { value: "Slovak", label: "Bahasa Slovak" },
    { value: "Swedish", label: "Bahasa Swedia" },
    { value: "Croatian", label: "Bahasa Kroasia" },
    { value: "Filipino", label: "Bahasa Filipina" },
    { value: "Hungarian", label: "Bahasa Hungaria" },
    { value: "Norwegian", label: "Bahasa Norwegia" },
    { value: "Slovenian", label: "Bahasa Slovenia" },
    { value: "Catalan", label: "Bahasa Katalan" },
    { value: "Nynorsk", label: "Bahasa Norwegia Nynorsk" },
    { value: "Tamil", label: "Bahasa Tamil" },
    { value: "Afrikaans", label: "Bahasa Afrikaans" },
];

const MINIMAX_PREVIEW_TEXT: Record<string, string> = {
    Chinese: "Halo, senang berkenalan dengan Anda. Ini adalah sampel audio Mandarin.",
    "Chinese,Yue": "Halo semuanya, saya sedang berbicara dengan Anda dalam bahasa Kanton, senang berkenalan dengan Anda.",
    English: "Hello, it is nice to meet you. This is an English voice preview.",
    Arabic: "مرحبا، سعيد بلقائك. هذا اختبار صوتي باللغة العربية.",
    Russian: "Здравствуйте, приятно познакомиться. Это пример русской речи.",
    Spanish: "Hola, mucho gusto. Esta es una prueba de voz en español.",
    French: "Bonjour, enchanté de vous rencontrer. Ceci est un aperçu de la voix française.",
    Portuguese: "Olá, prazer em conhecer você. Esta é uma prévia de voz em português.",
    German: "Hallo, schön Sie kennenzulernen. Dies ist eine deutsche Sprachprobe.",
    Turkish: "Merhaba, tanıştığımıza memnun oldum. Bu bir Türkçe ses denemesidir.",
    Dutch: "Hallo, leuk u te ontmoeten. Dit is een Nederlandse stemtest.",
    Ukrainian: "Вітаю, приємно познайомитися. Це приклад українського мовлення.",
    Vietnamese: "Xin chào, rất vui được gặp bạn. Đây là bản nghe thử tiếng Việt.",
    Indonesian: "Halo, senang bertemu dengan Anda. Ini adalah contoh suara bahasa Indonesia.",
    Japanese: "こんにちは、はじめまして。これは日本語の音声サンプルです。",
    Italian: "Ciao, piacere di conoscerti. Questa è una prova vocale in italiano.",
    Korean: "안녕하세요, 만나서 반갑습니다. 한국어 음성 미리 듣기입니다.",
    Thai: "สวัสดี ยินดีที่ได้รู้จัก นี่คือตัวอย่างเสียงภาษาไทย",
    Polish: "Dzień dobry, miło mi cię poznać. To jest polska próbka głosu.",
    Romanian: "Bună, îmi pare bine să vă cunosc. Aceasta este o mostră de voce în limba română.",
    Greek: "Γεια σας, χαίρομαι που σας γνωρίζω. Αυτό είναι ένα δείγμα ελληνικής φωνής.",
    Czech: "Dobrý den, těší mě. Toto je ukázka českého hlasu.",
    Finnish: "Hei, hauska tavata. Tämä on suomenkielinen ääninäyte.",
    Hindi: "नमस्ते, आपसे मिलकर खुशी हुई। यह हिंदी आवाज़ का नमूना है।",
    Bulgarian: "Здравейте, приятно ми е да се запознаем. Това е пример за български глас.",
    Danish: "Hej, rart at møde dig. Dette er en dansk stemmeprøve.",
    Hebrew: "שלום, נעים להכיר. זוהי דוגמת קול בעברית.",
    Malay: "Helo, gembira bertemu dengan anda. Ini ialah contoh suara bahasa Melayu.",
    Persian: "سلام، از آشنایی با شما خوشحالم. این یک نمونه صدای فارسی است.",
    Slovak: "Dobrý deň, teší ma. Toto je ukážka slovenského hlasu.",
    Swedish: "Hej, trevligt att träffas. Det här är ett svenskt röstprov.",
    Croatian: "Pozdrav, drago mi je. Ovo je primjer hrvatskog glasa.",
    Filipino: "Kumusta, ikinagagalak kitang makilala. Ito ay halimbawa ng boses sa Filipino.",
    Hungarian: "Üdvözlöm, örülök, hogy találkoztunk. Ez egy magyar hangminta.",
    Norwegian: "Hei, hyggelig å møte deg. Dette er en norsk stemmeprøve.",
    Slovenian: "Pozdravljeni, veseli me. To je primer slovenskega glasu.",
    Catalan: "Hola, encantat de conèixer-te. Aquesta és una mostra de veu en català.",
    Nynorsk: "Hei, hyggeleg å møte deg. Dette er ei nynorsk stemmeprøve.",
    Tamil: "வணக்கம், உங்களைச் சந்தித்ததில் மகிழ்ச்சி. இது ஒரு தமிழ் குரல் மாதிரி.",
    Afrikaans: "Hallo, aangename kennis. Dit is 'n Afrikaanse stemvoorbeeld.",
};

const DEFAULT_MINIMAX_VOICES = [
    { id: "male-qn-qingse", name: "青涩青年音 (male-qn-qingse)" },
    { id: "female-shaonv", name: "少女音 (female-shaonv)" },
    { id: "female-yujie", name: "御姐音 (female-yujie)" },
    { id: "male-qn-badao", name: "霸道青年音 (male-qn-badao)" },
    { id: "Wise_Woman", name: "Suara Wanita Cerdas (Wise_Woman)" },
    { id: "Friendly_Person", name: "Orang Ramah (Friendly_Person)" },
    { id: "Calm_Woman", name: "Suara Wanita Tenang (Calm_Woman)" },
    { id: "Cantonese_GentleLady", name: "Wanita Lembut Kanton (Cantonese_GentleLady)" },
    { id: "Cantonese_PlayfulMan", name: "Pria Ceria Kanton (Cantonese_PlayfulMan)" },
    { id: "Cantonese_CuteGirl", name: "Gadis Imut Kanton (Cantonese_CuteGirl)" },
    { id: "Cantonese_KindWoman", name: "Wanita Baik Kanton (Cantonese_KindWoman)" },
];

const DEFAULT_OPENAI_VOICES = [
    { id: "alloy", name: "Alloy" },
    { id: "echo", name: "Echo" },
    { id: "fable", name: "Fable" },
    { id: "onyx", name: "Onyx" },
    { id: "nova", name: "Nova" },
    { id: "shimmer", name: "Shimmer" },
];

type VoiceOption = { id: string; name: string; createdAt?: number };

function uniqueOptions(options: VoiceOption[]): VoiceOption[] {
    const seen = new Set<string>();
    return options.filter(option => {
        if (!option.id || seen.has(option.id)) return false;
        seen.add(option.id);
        return true;
    });
}

function defaultVoiceOptions(provider: string): VoiceOption[] {
    return provider === "OpenAI" ? DEFAULT_OPENAI_VOICES : DEFAULT_MINIMAX_VOICES;
}

function voiceOptionsForConfig(config: VoiceApiConfig, fetchedVoices: Record<string, VoiceOption[]>): VoiceOption[] {
    return uniqueOptions([
        ...(fetchedVoices[config.id] || []),
        ...(config.customVoices || []),
        ...defaultVoiceOptions(config.provider),
    ]);
}

function normalizeVoiceConfigs(configs: VoiceApiConfig[]): VoiceApiConfig[] {
    return configs
        .filter(config => SUPPORTED_VOICE_PROVIDERS.has(config.provider))
        .map(config => {
            if (config.provider !== "Minimax") return config;
            const baseUrl = MINIMAX_BASE_URL_OPTIONS.some(option => option.baseUrl === config.baseUrl)
                ? config.baseUrl
                : DEFAULT_MINIMAX_BASE_URL;
            const speechSpeed = typeof config.speechSpeed === "number" && Number.isFinite(config.speechSpeed)
                ? Math.min(MINIMAX_SPEED_MAX, Math.max(MINIMAX_SPEED_MIN, config.speechSpeed))
                : DEFAULT_SPEECH_SPEED;
            const speechPitch = typeof config.speechPitch === "number" && Number.isFinite(config.speechPitch)
                ? Math.min(MINIMAX_PITCH_MAX, Math.max(MINIMAX_PITCH_MIN, Math.round(config.speechPitch)))
                : DEFAULT_SPEECH_PITCH;
            return { ...config, baseUrl, speechSpeed, speechPitch };
        });
}

function makeCloneVoiceId(config: VoiceApiConfig): string {
    const seed = (config.name || config.defaultVoice || "voice")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 24) || "voice";
    return `${seed}_${Date.now().toString(36)}`.slice(0, 64);
}

function providerSelectValue(config: VoiceApiConfig): string {
    if (config.provider === "OpenAI") return "OpenAI";
    return config.baseUrl === GLOBAL_MINIMAX_BASE_URL ? "MinimaxGlobal" : "MinimaxCN";
}

export function VoiceSettings() {
    const { setSubpageRightAction } = useContext(SettingsContext);
    const [configs, setConfigs] = useState<VoiceApiConfig[]>([]);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [isNewConfig, setIsNewConfig] = useState(false);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
    const [cloneTargetId, setCloneTargetId] = useState<string | null>(null);
    const [cloneVoiceId, setCloneVoiceId] = useState("");
    const [cloneFile, setCloneFile] = useState<File | null>(null);
    const [cloneError, setCloneError] = useState("");
    const [isCloning, setIsCloning] = useState(false);
    const [manualModelIds, setManualModelIds] = useState<Record<string, boolean>>({});
    const [manualVoiceIds, setManualVoiceIds] = useState<Record<string, boolean>>({});
    const [isLoaded, setIsLoaded] = useState(false);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    // Fetching states for Voices
    const [isFetching, setIsFetching] = useState<Record<string, boolean>>({});
    const [fetchedVoices, setFetchedVoices] = useState<Record<string, VoiceOption[]>>({});
    const [fetchError, setFetchError] = useState<Record<string, string>>({});

    // Load from localStorage on mount
    useEffect(() => {
        const stored = loadVoiceConfigs();
        const loaded = normalizeVoiceConfigs(stored);
        if (loaded.length > 0) {
            setConfigs(loaded);
            if (loaded.length !== stored.length) saveVoiceConfigs(loaded);
        } else {
            setConfigs(DEFAULT_VOICE_CONFIGS);
            saveVoiceConfigs(DEFAULT_VOICE_CONFIGS);
        }
        setIsLoaded(true);
    }, []);

    const persist = useCallback((newConfigs: VoiceApiConfig[]) => {
        setConfigs(newConfigs);
        saveVoiceConfigs(newConfigs);
    }, []);

    const addConfig = useCallback(() => {
        const newConfig: VoiceApiConfig = {
            id: `voice-${Date.now()}`,
            name: "Konfigurasi Suara Baru",
            provider: "Minimax",
            apiKey: "",
            baseUrl: DEFAULT_MINIMAX_BASE_URL,
            region: "",
            model: "speech-2.8-turbo",
            defaultVoice: "male-qn-qingse",
            speechSpeed: DEFAULT_SPEECH_SPEED,
            enableSTT: true,
            enableTTS: true,
        };
        persist([...configs, newConfig]);
        setIsNewConfig(true);
        setEditingId(newConfig.id);
    }, [configs, persist]);

    useEffect(() => {
        setSubpageRightAction("voice",
            <button
                onClick={addConfig}
                className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
            >
                <Plus size={15} strokeWidth={1.8} />
                <span>Tambah Skema Suara</span>
            </button>
        );
        return () => setSubpageRightAction("voice", null);
    }, [addConfig, setSubpageRightAction]);

    const updateConfig = (id: string, updates: Partial<VoiceApiConfig>) => {
        persist(configs.map(c => c.id === id ? { ...c, ...updates } : c));
    };

    const updateProvider = (id: string, providerOption: string) => {
        const current = configs.find(c => c.id === id);
        if (providerOption === "OpenAI") {
            updateConfig(id, {
                provider: "OpenAI",
                baseUrl: "https://api.openai.com/v1",
                model: "tts-1",
                defaultVoice: "alloy",
            });
            setManualModelIds(prev => ({ ...prev, [id]: true }));
            setManualVoiceIds(prev => ({ ...prev, [id]: false }));
            return;
        }
        const wasMinimax = current?.provider === "Minimax";
        updateConfig(id, {
            provider: "Minimax",
            baseUrl: providerOption === "MinimaxGlobal" ? GLOBAL_MINIMAX_BASE_URL : DEFAULT_MINIMAX_BASE_URL,
            model: wasMinimax ? (current?.model || "speech-2.8-turbo") : "speech-2.8-turbo",
            defaultVoice: wasMinimax ? (current?.defaultVoice || "male-qn-qingse") : "male-qn-qingse",
            speechSpeed: wasMinimax ? (current?.speechSpeed ?? DEFAULT_SPEECH_SPEED) : DEFAULT_SPEECH_SPEED,
        });
        if (!wasMinimax) {
            setManualModelIds(prev => ({ ...prev, [id]: false }));
            setManualVoiceIds(prev => ({ ...prev, [id]: false }));
        }
    };

    const removeConfig = (id: string) => {
        persist(configs.filter(c => c.id !== id));

        // Cleanup states
        const newFetchedVoices = { ...fetchedVoices };
        delete newFetchedVoices[id];
        setFetchedVoices(newFetchedVoices);

        const newFetchError = { ...fetchError };
        delete newFetchError[id];
        setFetchError(newFetchError);

        setManualModelIds(prev => {
            const next = { ...prev };
            delete next[id];
            return next;
        });
        setManualVoiceIds(prev => {
            const next = { ...prev };
            delete next[id];
            return next;
        });
    };

    const openCloneModal = (config: VoiceApiConfig) => {
        setCloneTargetId(config.id);
        setCloneVoiceId(makeCloneVoiceId(config));
        setCloneFile(null);
        setCloneError("");
        setIsCloning(false);
    };

    const closeCloneModal = () => {
        if (isCloning) return;
        setCloneTargetId(null);
        setCloneVoiceId("");
        setCloneFile(null);
        setCloneError("");
    };

    const submitClone = async () => {
        const config = configs.find(c => c.id === cloneTargetId);
        if (!config) return;
        setCloneError("");
        const voiceId = cloneVoiceId.trim();
        if (!config.apiKey.trim()) {
            setCloneError("Harap isi Kunci API Minimax terlebih dahulu");
            return;
        }
        if (!voiceId || !/^[A-Za-z0-9_-]{4,64}$/.test(voiceId)) {
            setCloneError("Voice ID hanya boleh berisi huruf, angka, garis bawah, dan tanda hubung, panjang 4-64");
            return;
        }
        if (!cloneFile) {
            setCloneError("Harap unggah file audio");
            return;
        }

        if (cloneFile.size > 20 * 1024 * 1024) {
            setCloneError("File audio melebihi 20MB, harap kompres sebelum mencoba (cukup suara jernih sekitar 30 detik)");
            return;
        }

        setIsCloning(true);
        try {
            // 浏览器直连 MiniMax(和 TTS 同路),不走服务端中转:
            // 避开 Netlify 函数 ~6MB 请求体和 10s 超时限制,本地 dev 也不依赖出网代理。
            const base = (config.baseUrl || DEFAULT_MINIMAX_BASE_URL).replace(/\/$/, "");
            const auth = { Authorization: `Bearer ${config.apiKey.trim()}` };
            const readBaseRespError = (payload: Record<string, unknown> | null): string | null => {
                const baseResp = (payload?.base_resp ?? {}) as Record<string, unknown>;
                const code = baseResp.status_code ?? payload?.status_code;
                const message = String(baseResp.status_msg || payload?.status_msg || "");
                if (typeof code === "number" && code !== 0) return message || `status_code=${code}`;
                if (typeof code === "string" && code && code !== "0") return message || `status_code=${code}`;
                return null;
            };
            const parseJson = (text: string): Record<string, unknown> | null => {
                try { return JSON.parse(text) as Record<string, unknown>; } catch { return null; }
            };

            // 1) 上传克隆样本
            const uploadForm = new FormData();
            uploadForm.set("purpose", "voice_clone");
            uploadForm.set("file", cloneFile, cloneFile.name || "voice-sample.mp3");
            const uploadResponse = await fetch(`${base}/files/upload`, { method: "POST", headers: auth, body: uploadForm });
            const uploadText = await uploadResponse.text();
            const uploadData = parseJson(uploadText);
            const uploadError = readBaseRespError(uploadData);
            if (!uploadResponse.ok || uploadError) {
                throw new Error(uploadError || `Gagal mengunggah sampel (HTTP ${uploadResponse.status}) ${uploadText.slice(0, 200)}`);
            }
            const fileRecord = (uploadData?.file ?? {}) as Record<string, unknown>;
            const fileId = fileRecord.file_id ?? uploadData?.file_id ?? uploadData?.id;
            if (fileId === undefined || fileId === null || fileId === "") {
                throw new Error(`Tidak ada file_id dalam hasil unggahan: ${uploadText.slice(0, 200)}`);
            }

            // 2) 发起克隆
            const cloneResponse = await fetch(`${base}/voice_clone`, {
                method: "POST",
                headers: { ...auth, "Content-Type": "application/json" },
                body: JSON.stringify({ file_id: fileId, voice_id: voiceId }),
            });
            const cloneText = await cloneResponse.text();
            const cloneData = parseJson(cloneText);
            const cloneRespError = readBaseRespError(cloneData);
            if (!cloneResponse.ok || cloneRespError) {
                throw new Error(cloneRespError || `Gagal mengklon (HTTP ${cloneResponse.status}) ${cloneText.slice(0, 200)}`);
            }
            const nextVoiceId = voiceId;
            const clonedVoice: VoiceOption = {
                id: nextVoiceId,
                name: `suara klon ( ${nextVoiceId})`,
                createdAt: Date.now(),
            };
            updateConfig(config.id, {
                defaultVoice: nextVoiceId,
                customVoices: uniqueOptions([clonedVoice, ...(config.customVoices || [])]),
            });
            setFetchedVoices(prev => {
                const current = prev[config.id] || [];
                return {
                    ...prev,
                    [config.id]: uniqueOptions([clonedVoice, ...current]),
                };
            });
            setCloneTargetId(null);
            setCloneVoiceId("");
            setCloneFile(null);
            setCloneError("");
            setManualVoiceIds(prev => ({ ...prev, [config.id]: false }));
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            setCloneError(msg);
        } finally {
            setIsCloning(false);
        }
    };

    const fetchVoices = async (config: VoiceApiConfig) => {
        setIsFetching(prev => ({ ...prev, [config.id]: true }));
        setFetchError(prev => ({ ...prev, [config.id]: "" }));

        try {
            if (config.provider === "Minimax") {
                if (!config.apiKey.trim()) {
                    setFetchedVoices(prev => ({ ...prev, [config.id]: config.customVoices || [] }));
                    setFetchError(prev => ({ ...prev, [config.id]: "Isi Kunci API untuk menyinkronkan suara yang dikloning akun" }));
                    return;
                }
                const response = await fetch("/api/voice/minimax-voices", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        apiKey: config.apiKey,
                        baseUrl: config.baseUrl || DEFAULT_MINIMAX_BASE_URL,
                    }),
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) {
                    throw new Error(data.message || data.error || `Gagal menyinkronkan ( ${response.status})`);
                }
                const clonedVoices = Array.isArray(data.voices) ? data.voices as VoiceOption[] : [];
                const nextCustomVoices = uniqueOptions([...clonedVoices, ...(config.customVoices || [])]);
                updateConfig(config.id, { customVoices: nextCustomVoices });
                setFetchedVoices(prev => ({ ...prev, [config.id]: nextCustomVoices }));

            } else if (config.provider === "OpenAI") {
                setFetchedVoices(prev => ({ ...prev, [config.id]: DEFAULT_OPENAI_VOICES }));
            } else {
                throw new Error("Penyedia ini tidak mendukung pengambilan daftar model untuk saat ini");
            }
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            setFetchError(prev => ({ ...prev, [config.id]: msg }));
            setFetchedVoices(prev => ({ ...prev, [config.id]: [] }));
        } finally {
            setIsFetching(prev => ({ ...prev, [config.id]: false }));
        }
    };

    const togglePreview = async (config: VoiceApiConfig) => {
        if (playingVoiceId === config.id) {
            if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current = null;
            }
            setPlayingVoiceId(null);
            return;
        }

        if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current = null;
        }

        setPlayingVoiceId(config.id);

        try {
            const previewText = config.provider === "Minimax" && config.languageBoost
                ? MINIMAX_PREVIEW_TEXT[config.languageBoost] || "Halo, senang berkenalan dengan Anda. Ini adalah pratinjau suara."
                : "Halo, saya sekarang adalah" + (config.defaultVoice || "bawaan") + "Suara. Senang berkenalan dengan Anda.";
            const blob = await synthesizeSpeech(
                previewText,
                config,
            );
            if (!blob) throw new Error("Konfigurasi suara saat ini tidak mengembalikan audio nyata");
            const url = URL.createObjectURL(blob);

            const audio = new Audio(url);
            audioRef.current = audio;
            audio.onended = () => {
                setPlayingVoiceId(null);
                audioRef.current = null;
                URL.revokeObjectURL(url);
            };
            audio.onerror = () => {
                setPlayingVoiceId(null);
                audioRef.current = null;
                URL.revokeObjectURL(url);
            };
            await audio.play();
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            alert(`Uji suara gagal: ${msg}`);
            setPlayingVoiceId(null);
        }
    };

    if (!isLoaded) return null;

    return (
        <div className="flex flex-col gap-6">
            <div className="flex items-center">
                <h2 className="m-0 mx-2 ts-28 font-bold italic leading-none text-black">Voice API</h2>
            </div>

            {configs.length === 0 ? (
                <div className="ui-empty">
                    <div className="ui-icon-circle">
                        <Play size={24} />
                    </div>
                    <span className="menu-label font-semibold">Tidak ada konfigurasi suara</span>
                    <span className="menu-desc max-w-[240px]">
                        Konfigurasikan API suara untuk mengaktifkan panggilan suara dan pemutaran balasan.
                    </span>
                    <button onClick={addConfig} className="ui-btn ui-btn-primary rounded-[20px] mt-2">
                        <Plus size={16} /> Tambah konfigurasi
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-3">
                    {configs.map(config => (
                        <div
                            key={config.id}
                            className="ui-config-card min-w-0 cursor-pointer"
                            style={{ aspectRatio: "3 / 2", padding: "12px", justifyContent: "space-between" }}
                            role="button"
                            tabIndex={0}
                            aria-label={`Sunting ${config.name || config.provider}`}
                            onClick={() => setEditingId(config.id)}
                            onKeyDown={(event) => {
                                if (event.target !== event.currentTarget) return;
                                if (event.key === "Enter" || event.key === " ") {
                                    event.preventDefault();
                                    setEditingId(config.id);
                                }
                            }}
                        >
                            <div className="min-w-0 flex flex-col gap-1">
                                <span className="truncate text-[calc(14.4px*var(--app-text-scale,1))] font-bold leading-tight text-[var(--c-text-title)]">{config.name || config.provider}</span>
                                <span className="menu-desc truncate">{config.defaultVoice || config.model || config.provider || "Suara belum disetel"}</span>
                            </div>
                            <div className="flex gap-2 shrink-0 items-center justify-end">
                                <button
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setEditingId(config.id);
                                    }}
                                    className="ui-link-btn"
                                >
                                    <FileEdit size={18} />
                                </button>
                                <button
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setConfirmDeleteId(config.id);
                                    }}
                                    className="ui-link-btn"
                                    data-variant="danger"
                                >
                                    <Trash2 size={18} />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {editingId && (
                <div className="modal-overlay modal-overlay-bottom">
                    <div className="modal-sheet" data-ui="modal-sheet">
                        <div className="modal-header" data-ui="modal-header">
                            <button onClick={() => { if (isNewConfig && editingId) removeConfig(editingId); setIsNewConfig(false); setEditingId(null); }} className="modal-header-btn modal-header-btn-muted"><X size={18} /></button>
                            <span className="modal-header-title">{isNewConfig ? "Tambah Konfigurasi Suara" : "Edit Konfigurasi Suara"}</span>
                            <button onClick={() => { setIsNewConfig(false); setEditingId(null); }} className="modal-header-btn modal-header-btn-action"><Check size={18} /></button>
                        </div>

                        <div className="modal-body hide-scrollbar pb-10" data-ui="modal-body">
                            {(() => {
                                const config = configs.find(c => c.id === editingId);
                                if (!config) return null;
                                return (
                                    <div className="flex flex-col gap-4">
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">Nama Konfigurasi (Name)</label>
                                            <Input
                                                type="text"
                                                value={config.name || ""}
                                                onChange={(e) => updateConfig(config.id, { name: e.target.value })}
                                                placeholder="Contoh: Asisten suara saya"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">Penyedia (Provider)</label>
                                            <select
                                                value={providerSelectValue(config)}
                                                onChange={(e) => updateProvider(config.id, e.target.value)}
                                                className="ui-select"
                                            >
                                                {VOICE_PROVIDER_OPTIONS.map(option => (
                                                    <option key={option.value} value={option.value}>{option.label}</option>
                                                ))}
                                            </select>
                                        </div>

                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">API Key</label>
                                            <Input
                                                type="password"
                                                value={config.apiKey}
                                                onChange={(e) => updateConfig(config.id, { apiKey: e.target.value })}
                                                placeholder="Masukkan kunci..."
                                            />
                                        </div>
                                        {config.provider === "OpenAI" && (
                                            <>
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc ml-1">Alamat Antarmuka (Base URL)</label>
                                                    <Input
                                                        type="text"
                                                        value={config.baseUrl || ""}
                                                        onChange={(e) => updateConfig(config.id, { baseUrl: e.target.value })}
                                                        placeholder="https://api.openai.com/v1"
                                                    />
                                                </div>
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc ml-1">Model Suara (TTS Model)</label>
                                                    {manualModelIds[config.id] ? (
                                                        <div className="flex gap-2">
                                                            <Input
                                                                type="text"
                                                                value={config.model || ""}
                                                                onChange={(e) => updateConfig(config.id, { model: e.target.value })}
                                                                placeholder="Masukkan ID model secara manual"
                                                                className="flex-1"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => setManualModelIds(prev => ({ ...prev, [config.id]: false }))}
                                                                className="ui-icon-btn"
                                                                aria-label="Kembali ke pilihan dropdown model"
                                                                title="Kembali ke pilihan dropdown model"
                                                            >
                                                                <List size={20} />
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <select
                                                            value={config.model === "tts-1" || config.model === "tts-1-hd" ? config.model : "__manual__"}
                                                            onChange={(e) => {
                                                                if (e.target.value === "__manual__") {
                                                                    setManualModelIds(prev => ({ ...prev, [config.id]: true }));
                                                                    return;
                                                                }
                                                                updateConfig(config.id, { model: e.target.value });
                                                            }}
                                                            className="ui-select"
                                                        >
                                                            <option value="tts-1">tts-1</option>
                                                            <option value="tts-1-hd">tts-1-hd</option>
                                                            <option value="__manual__">Masukkan secara manual...</option>
                                                        </select>
                                                    )}
                                                </div>
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc ml-1">Model Pengenalan (STT Model)</label>
                                                    <Input
                                                        type="text"
                                                        value={config.sttModel || ""}
                                                        onChange={(e) => updateConfig(config.id, { sttModel: e.target.value })}
                                                        placeholder="whisper-1 (kosongkan untuk menggunakan default)"
                                                    />
                                                    <span className="menu-desc ml-1">Panggilan "Tekan untuk Bicara" menggunakan ini untuk mengubah rekaman menjadi teks (berlaku untuk perangkat non-iOS), menggunakan alamat antarmuka dan kunci yang sama</span>
                                                </div>
                                            </>
                                        )}

                                        {config.provider === "Minimax" && (
                                            <>
                                                <div className="flex flex-col gap-1">
                                                    <div className="flex items-center justify-between px-1">
                                                        <label className="menu-desc">Kecepatan Bicara (Speed)</label>
                                                        <span className="menu-label font-medium">{(config.speechSpeed ?? DEFAULT_SPEECH_SPEED).toFixed(1)}×</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min={MINIMAX_SPEED_MIN}
                                                        max={MINIMAX_SPEED_MAX}
                                                        step={MINIMAX_SPEED_STEP}
                                                        value={config.speechSpeed ?? DEFAULT_SPEECH_SPEED}
                                                        onChange={(e) => updateConfig(config.id, { speechSpeed: Number(e.target.value) })}
                                                        className="w-full accent-black"
                                                        aria-label="Kecepatan Minimax"
                                                    />
                                                    <div className="relative h-4 px-1 text-xs text-gray-500" aria-hidden="true">
                                                        <span className="absolute left-1 whitespace-nowrap">{MINIMAX_SPEED_MIN.toFixed(1)}×</span>
                                                        <span className="absolute whitespace-nowrap" style={{ left: "33.333%", transform: "translateX(-50%)" }}>1.0× Default</span>
                                                        <span className="absolute right-1 whitespace-nowrap">{MINIMAX_SPEED_MAX.toFixed(1)}×</span>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-1 -mt-1">
                                                    <div className="flex items-center justify-between px-1">
                                                        <label className="menu-desc">Nada (Pitch)</label>
                                                        <span className="menu-label font-medium">{config.speechPitch ?? DEFAULT_SPEECH_PITCH}</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min={MINIMAX_PITCH_MIN}
                                                        max={MINIMAX_PITCH_MAX}
                                                        step={MINIMAX_PITCH_STEP}
                                                        value={config.speechPitch ?? DEFAULT_SPEECH_PITCH}
                                                        onChange={(e) => updateConfig(config.id, { speechPitch: Number(e.target.value) })}
                                                        className="w-full accent-black"
                                                        aria-label="Nada Minimax"
                                                    />
                                                    <div className="relative h-4 px-1 text-xs text-gray-500" aria-hidden="true">
                                                        <span className="absolute left-1 whitespace-nowrap">{MINIMAX_PITCH_MIN}</span>
                                                        <span className="absolute whitespace-nowrap" style={{ left: "50%", transform: "translateX(-50%)" }}>0 Default</span>
                                                        <span className="absolute right-1 whitespace-nowrap">+{MINIMAX_PITCH_MAX}</span>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-1 mt-1">
                                                    <label className="menu-desc ml-1">Bahasa Baca</label>
                                                    <select
                                                        value={config.languageBoost || ""}
                                                        onChange={(e) => updateConfig(config.id, { languageBoost: e.target.value || undefined })}
                                                        className="ui-select"
                                                    >
                                                        {MINIMAX_LANGUAGE_OPTIONS.map(option => (
                                                            <option key={option.value || "default"} value={option.value}>{option.label}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc ml-1">Model Suara (TTS Model)</label>
                                                    <div className="flex flex-col gap-2">
                                                        {manualModelIds[config.id] ? (
                                                            <div className="flex gap-2">
                                                                <Input
                                                                    type="text"
                                                                    value={config.model || ""}
                                                                    onChange={(e) => updateConfig(config.id, { model: e.target.value })}
                                                                    placeholder="Masukkan ID model secara manual"
                                                                    className="flex-1"
                                                                />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setManualModelIds(prev => ({ ...prev, [config.id]: false }))}
                                                                    className="ui-icon-btn"
                                                                    aria-label="Kembali ke pilihan dropdown model"
                                                                    title="Kembali ke pilihan dropdown model"
                                                                >
                                                                    <List size={20} />
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <select
                                                                value={DEFAULT_MINIMAX_MODELS.some(m => m.id === config.model) ? config.model : "__manual__"}
                                                                onChange={(e) => {
                                                                    if (e.target.value === "__manual__") {
                                                                        setManualModelIds(prev => ({ ...prev, [config.id]: true }));
                                                                        return;
                                                                    }
                                                                    updateConfig(config.id, { model: e.target.value });
                                                                }}
                                                                className="ui-select"
                                                            >
                                                                {DEFAULT_MINIMAX_MODELS.map(model => (
                                                                    <option key={model.id} value={model.id}>{model.name}</option>
                                                                ))}
                                                                <option value="__manual__">Masukkan secara manual...</option>
                                                            </select>
                                                        )}
                                                    </div>
                                                </div>
                                            </>
                                        )}

                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">Voice ID Default atau Custom Voice ID</label>
                                            <div className="flex flex-col gap-2">
                                                <div className="flex gap-2">
                                                    {manualVoiceIds[config.id] ? (
                                                        <>
                                                            <Input
                                                                type="text"
                                                                value={config.defaultVoice}
                                                                onChange={(e) => updateConfig(config.id, { defaultVoice: e.target.value })}
                                                                placeholder={config.provider === "OpenAI" ? "alloy" : "male-qn-qingse atau Voice ID kloning"}
                                                                className="flex-1"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => setManualVoiceIds(prev => ({ ...prev, [config.id]: false }))}
                                                                className="ui-icon-btn"
                                                                aria-label="Kembali ke pilihan dropdown suara"
                                                                title="Kembali ke pilihan dropdown suara"
                                                            >
                                                                <List size={20} />
                                                            </button>
                                                        </>
                                                    ) : (
                                                        (() => {
                                                            const options = voiceOptionsForConfig(config, fetchedVoices);
                                                            return (
                                                                <select
                                                                    value={options.some(v => v.id === config.defaultVoice) ? config.defaultVoice : "__manual__"}
                                                                    onChange={(e) => {
                                                                        if (e.target.value === "__manual__") {
                                                                            setManualVoiceIds(prev => ({ ...prev, [config.id]: true }));
                                                                            return;
                                                                        }
                                                                        updateConfig(config.id, { defaultVoice: e.target.value });
                                                                    }}
                                                                    className="ui-select flex-1"
                                                                >
                                                                    {options.map(v => (
                                                                        <option key={v.id} value={v.id}>{v.name}</option>
                                                                    ))}
                                                                    <option value="__manual__">Masukkan secara manual...</option>
                                                                </select>
                                                            );
                                                        })()
                                                    )}
                                                    <button
                                                        onClick={() => togglePreview(config)}
                                                        className="ui-icon-btn"
                                                        data-active={playingVoiceId === config.id}
                                                    >
                                                        {playingVoiceId === config.id ? <Pause size={20} /> : <Play size={20} />}
                                                    </button>
                                                </div>

                                                <div className="flex gap-2 mt-0.5">
                                                    <button
                                                        onClick={() => fetchVoices(config)}
                                                        disabled={isFetching[config.id]}
                                                        className="ui-btn ui-btn ui-btn-soft-action w-full"
                                                    >
                                                        <RefreshCw size={16} className={isFetching[config.id] ? "animate-spin" : ""} />
                                                        {isFetching[config.id] ? "Menyelaraskan..." : config.provider === "Minimax" ? "Sinkronkan daftar suara" : "Tampilkan suara default"}
                                                    </button>
                                                    {config.provider === "Minimax" && (
                                                        <button
                                                            onClick={() => openCloneModal(config)}
                                                            disabled={!config.apiKey.trim()}
                                                            className="ui-btn ui-btn-soft-action w-full"
                                                        >
                                                            <Upload size={16} />
                                                            {" "}Unggah audio untuk klon suara
                                                        </button>
                                                    )}
                                                </div>

                                                {fetchError[config.id] && (
                                                    <Alert variant="danger">
                                                        <AlertCircle size={14} />
                                                        {fetchError[config.id]}
                                                    </Alert>
                                                )}
                                            </div>
                                        </div>

                                        <div className="ui-toggle-row">
                                            <span className="menu-label font-medium">Aktifkan Text-to-Speech (TTS)</span>
                                            <Toggle checked={config.enableTTS} onChange={(v) => updateConfig(config.id, { enableTTS: v })} />
                                        </div>
                                    </div>
                                )
                            })()}
                        </div>
                    </div>
                </div>
            )}

            {cloneTargetId && (() => {
                const config = configs.find(c => c.id === cloneTargetId);
                if (!config) return null;
                return (
                    <div className="modal-overlay">
                        <div className="modal-expand" data-ui="modal-dialog" style={{ width: "min(420px, calc(100% - 32px))", maxHeight: "82%" }}>
                            <div className="modal-header" data-ui="modal-header">
                                <button onClick={closeCloneModal} disabled={isCloning} className="modal-header-btn modal-header-btn-muted"><X size={18} /></button>
                                <span className="modal-header-title">Klon suara Minimax</span>
                                <button onClick={submitClone} disabled={isCloning} className="modal-header-btn modal-header-btn-action"><Check size={18} /></button>
                            </div>

                            <div className="modal-body hide-scrollbar" data-ui="modal-body">
                                <div className="flex flex-col gap-4">
                                    <div className="flex flex-col gap-1">
                                        <label className="menu-desc ml-1">Voice ID baru</label>
                                        <Input
                                            type="text"
                                            value={cloneVoiceId}
                                            onChange={(e) => setCloneVoiceId(e.target.value)}
                                            placeholder="Contoh voice_xxx"
                                            disabled={isCloning}
                                        />
                                    </div>
                                    <div className="flex flex-col gap-1">
                                        <label className="menu-desc ml-1">Sampel audio</label>
                                        <input
                                            type="file"
                                            accept="audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/wav,.mp3,.m4a,.wav"
                                            onChange={(e) => setCloneFile(e.target.files?.[0] || null)}
                                            disabled={isCloning}
                                            className="ui-input"
                                        />
                                        <span className="menu-desc ml-1">Disarankan mengunggah audio 10-30 detik dengan suara jernih dan sedikit noise latar belakang.</span>
                                        <span className="ml-1 text-xs font-medium text-red-500">
                                            Penggunaan pertama klon suara akan mengenakan biaya token Minimax sebesar 9.9 Yuan (termasuk pratinjau).
                                        </span>
                                    </div>

                                    {cloneError && (
                                        <Alert variant="danger">
                                            <AlertCircle size={14} />
                                            {cloneError}
                                        </Alert>
                                    )}

                                    <button
                                        type="button"
                                        onClick={submitClone}
                                        disabled={isCloning}
                                        className="ui-btn ui-btn-primary w-full"
                                    >
                                        {isCloning ? <RefreshCw size={16} className="animate-spin" /> : <Upload size={16} />}
                                        {isCloning ? "Sedang mengklon..." : "Mulai klon dan tulis Voice ID"}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {confirmDeleteId && (
                <ConfirmDialog
                    title="Konfirmasi Hapus?"
                    message="Konfigurasi tidak dapat dipulihkan setelah dihapus. Lanjutkan?"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="Konfirmasikan penghapusan"
                    cancelLabel="Batal"
                    onConfirm={() => {
                        removeConfig(confirmDeleteId);
                        setConfirmDeleteId(null);
                    }}
                    onCancel={() => setConfirmDeleteId(null)}
                />
            )}
        </div>
    );
}
