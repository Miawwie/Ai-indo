"use client";

import { useState } from "react";
import { BookOpenText, LocateFixed, Minus, Plus, Repeat2, Rocket, RotateCcw, Settings } from "lucide-react";
import { ContentDialog } from "@/components/ui/modal";
import { Toggle } from "@/components/ui/form";
import {
    loadReadingInteractionConfig,
    saveReadingInteractionConfig,
    type ReadingInteractionConfig,
    type ReadingParagraphMode,
    type ReadingViewMode,
} from "@/lib/reading-storage";

const PARAGRAPH_MODE_OPTIONS: { value: ReadingParagraphMode; label: string; desc: string }[] = [
    { value: "auto", label: "otomatis", desc: "Deteksi otomatis format paragraf buku (Disarankan)" },
    { value: "blank", label: "Baris Kosong", desc: "Ada baris kosong di antara paragraf (Format ekspor standar)" },
    { value: "indent", label: "Indensi Awal Paragraf", desc: "Setiap paragraf diindensi dengan spasi full-width, tanpa baris kosong" },
    { value: "line", label: "Satu Paragraf Per Baris", desc: "Pemisahan paragraf murni dengan enter/newline (tanpa baris kosong, tanpa indensi)" },
];

const TXT_ENCODING_OPTIONS: { value: NonNullable<ReadingInteractionConfig["txtEncoding"]>; label: string; desc: string }[] = [
    { value: "auto", label: "otomatis", desc: "Deteksi otomatis pengkodean file (Disarankan)" },
    { value: "utf-8", label: "UTF-8", desc: "Pengkodean standar modern, default untuk sebagian besar file" },
    { value: "gb18030", label: "GB18030", desc: "Kumpulan lengkap standar nasional Tiongkok (termasuk GBK/GB2312)" },
    { value: "gbk", label: "GBK", desc: "Pengkodean umum Mandarin Sederhana" },
    { value: "big5", label: "Big5", desc: "Pengkodean umum Mandarin Tradisional" },
    { value: "utf-16le", label: "UTF-16LE", desc: "Notepad Windows dapat menyimpan pengkodean ini" },
    { value: "utf-16be", label: "UTF-16BE", desc: "UTF-16 Big Endian" },
];

const VIEW_MODE_OPTIONS: { value: ReadingViewMode; label: string; desc: string }[] = [
    { value: "page", label: "Pembalikan Halaman", desc: "Satu layar satu halaman, klik kiri/kanan atau usap untuk membalik halaman" },
    { value: "scroll", label: "Gulir", desc: "Membaca gulir berkelanjutan, usap ke atas dan ke bawah untuk membaca" },
];

const RETRY_MIN = 0;
const RETRY_MAX = 5;

type Props = {
    onClose: () => void;
};

/** 阅读交互设置：导入段落划分 / 阅读模式 / 自动批注失败静默重试次数 */
export function ReadingInteractionDialog({ onClose }: Props) {
    const [config, setConfig] = useState<ReadingInteractionConfig>(() => loadReadingInteractionConfig());
    const [saving, setSaving] = useState(false);

    const handleSave = () => {
        setSaving(true);
        saveReadingInteractionConfig(config);
        setSaving(false);
        // 阅读器保持挂载，通过事件让它在下次显示时同步新配置
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("reading-interaction-config-changed"));
        }
        onClose();
    };

    const setRetry = (delta: number) => {
        setConfig((prev) => ({
            ...prev,
            annotationRetryCount: Math.max(RETRY_MIN, Math.min(RETRY_MAX, prev.annotationRetryCount + delta)),
        }));
    };

    return (
        <ContentDialog
            title="Pengaturan Baca"
            confirmLabel={saving ? "Menyimpan..." : "Simpan"}
            cancelLabel="Batal"
            onConfirm={handleSave}
            onCancel={onClose}
        >
            <div className="reading-settings-grid">
                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Settings size={15} />
                        <span>Impor Pemisahan Paragraf</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>Cara membagi paragraf saat mengimpor novel TXT. Jika salah pilih, dapat diimpor ulang agar berlaku setelah impor.</span>
                    </p>
                    <div className="reading-option-grid">
                        {PARAGRAPH_MODE_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`reading-option-card ${config.paragraphMode === opt.value ? "is-active" : ""}`}
                                onClick={() => setConfig((prev) => ({ ...prev, paragraphMode: opt.value }))}
                            >
                                <span className="reading-option-card-label">{opt.label}</span>
                                <span className="reading-option-card-desc">{opt.desc}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Settings size={15} />
                        <span>Pengkodean Impor TXT</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>Pengodean mana yang digunakan untuk mengurai saat mengimpor novel TXT. Deteksi otomatis umumnya sudah cukup; jika deteksi otomatis gagal pada beberapa TXT yang menyebabkan teks rusak/garble, Anda dapat menentukan pengkodean sebenarnya secara manual lalu mengimpor ulang.</span>
                    </p>
                    <div className="reading-option-grid">
                        {TXT_ENCODING_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`reading-option-card ${config.txtEncoding === opt.value ? "is-active" : ""}`}
                                onClick={() => setConfig((prev) => ({ ...prev, txtEncoding: opt.value }))}
                            >
                                <span className="reading-option-card-label">{opt.label}</span>
                                <span className="reading-option-card-desc">{opt.desc}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <BookOpenText size={15} />
                        <span>Mode Baca</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>Berlaku setelah beralih dan membuka kembali buku.</span>
                    </p>
                    <div className="reading-option-grid reading-option-grid--two">
                        {VIEW_MODE_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`reading-option-card ${config.readingMode === opt.value ? "is-active" : ""}`}
                                onClick={() => setConfig((prev) => ({ ...prev, readingMode: opt.value }))}
                            >
                                <span className="reading-option-card-label">{opt.label}</span>
                                <span className="reading-option-card-desc">{opt.desc}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Repeat2 size={15} />
                        <span>Coba lagi anotasi otomatis yang gagal</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>Jumlah percobaan senyap saat gagal menghasilkan, baru beri tahu kesalahan setelah semuanya gagal.</span>
                    </p>
                    <div className="reading-retry-row">
                        <button
                            type="button"
                            className="reading-retry-btn"
                            onClick={() => setRetry(-1)}
                            disabled={config.annotationRetryCount <= RETRY_MIN}
                            aria-label="Kurangi percobaan ulang"
                        >
                            <Minus size={15} strokeWidth={2} />
                        </button>
                        <span className="reading-retry-value">
                            {config.annotationRetryCount}
                            <em>kali</em>
                        </span>
                        <button
                            type="button"
                            className="reading-retry-btn"
                            onClick={() => setRetry(1)}
                            disabled={config.annotationRetryCount >= RETRY_MAX}
                            aria-label="Tambah percobaan ulang"
                        >
                            <Plus size={15} strokeWidth={2} />
                        </button>
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Rocket size={15} />
                        <span>Pra-generasi anotasi</span>
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">
                            Pra-anotasi TXT
                        </span>
                        <Toggle
                            checked={config.autoAnnotatePrefetch === true}
                            onChange={(next) => setConfig((prev) => ({ ...prev, autoAnnotatePrefetch: next }))}
                        />
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">
                            Pra-anotasi PDF
                        </span>
                        <Toggle
                            checked={config.autoAnnotatePrefetchPdf === true}
                            onChange={(next) => setConfig((prev) => ({ ...prev, autoAnnotatePrefetchPdf: next }))}
                        />
                    </div>
                    {(config.autoAnnotatePrefetch || config.autoAnnotatePrefetchPdf) && (
                        <>
                            <div className="reading-settings-inline-note">
                                <span>Mulai pra-generasi batch berikutnya saat membaca seberapa banyak dari batch saat ini</span>
                                <span>{Math.round((config.annotationPrefetchThreshold ?? 2 / 3) * 100)}%</span>
                            </div>
                            <input
                                type="range"
                                className="w-full my-1"
                                min={0.05}
                                max={0.95}
                                step={0.05}
                                value={config.annotationPrefetchThreshold ?? 2 / 3}
                                onChange={(e) => setConfig((prev) => ({ ...prev, annotationPrefetchThreshold: Number(e.target.value) }))}
                            />
                            <p className="reading-settings-inline-note">
                                <span>Semakin rendah persentasenya, semakin awal pra-generasi batch berikutnya dimulai—jika disetel sangat rendah (mis. 5%), begitu mulai membaca batch saat ini, anotasi batch berikutnya sudah/sedang dihasilkan, sehingga membaca tanpa menunggu. Default 2/3.</span>
                            </p>
                        </>
                    )}
                    <p className="reading-settings-inline-note">
                        <span>Pra-anotasi TXT dibagi per paragraf, pra-anotasi PDF dibagi per halaman, ukuran batch konsisten dengan anotasi otomatis (dapat disesuaikan di dialog anotasi). Memanfaatkan waktu membaca batch sebelumnya untuk menghasilkan batch berikutnya, tanpa anotasi berulang.</span>
                    </p>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <LocateFixed size={15} />
                        <span>Jendela obrolan mengapung</span>
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">
                            Gulir otomatis ke pesan terbaru saat diperluas
                        </span>
                        <Toggle
                            checked={config.chatAutoScrollOnOpen !== false}
                            onChange={(next) => setConfig((prev) => ({ ...prev, chatAutoScrollOnOpen: next }))}
                        />
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>Gulir otomatis ke pesan terbaru saat jendela diskusi dibuka; setelah dibuka, Anda dapat bebas menggulir ke atas/bawah untuk menyela tanpa ditarik kembali.</span>
                    </p>
                    <p className="reading-settings-inline-note">
                        <span>Klik di sini untuk mengembalikan bola/bilah mengapung ke posisi default jika diseret ke luar layar dan tidak dapat berinteraksi.</span>
                    </p>
                    <button
                        type="button"
                        className="reading-reset-float-btn"
                        onClick={() => {
                            if (typeof window !== "undefined") {
                                window.dispatchEvent(new CustomEvent("reading-chat-float-reset"));
                            }
                        }}
                    >
                        <RotateCcw size={15} strokeWidth={2} />
                        {" "}Atur ulang posisi bola mengapung
                    </button>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Settings size={15} />
                        <span>Pendaran PDF</span>
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">Pramuat halaman berikutnya</span>
                        <Toggle
                            checked={config.pdfPreloadEnabled !== false}
                            onChange={(next) => setConfig((prev) => ({ ...prev, pdfPreloadEnabled: next }))}
                        />
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>Jika diaktifkan, saat membaca PDF, halaman setelah halaman saat ini akan dirender terlebih dahulu untuk pengguliran yang lebih mulus; jika dimatikan, hanya halaman di dalam layar yang dirender.</span>
                    </p>
                    <div className="reading-settings-inline-note">
                        <span>Rasio zum halaman</span>
                        <span>{Math.round((config.pdfZoom ?? 1) * 100)}%</span>
                    </div>
                    <input
                        type="range"
                        className="w-full my-1"
                        min={0.5}
                        max={2}
                        step={0.05}
                        value={config.pdfZoom ?? 1}
                        onChange={(e) => setConfig((prev) => ({ ...prev, pdfZoom: Number(e.target.value) }))}
                    />
                    <div className="reading-settings-inline-note">
                        <span>Jumlah halaman yang dirender sekaligus (beberapa halaman sebelum dan sesudah halaman saat ini)</span>
                        <span>{config.pdfPreloadRadius ?? 3} Halaman</span>
                    </div>
                    <input
                        type="range"
                        className="w-full my-1"
                        min={1}
                        max={8}
                        step={1}
                        value={config.pdfPreloadRadius ?? 3}
                        onChange={(e) => setConfig((prev) => ({ ...prev, pdfPreloadRadius: Number(e.target.value) }))}
                    />
                    <p className="reading-settings-inline-note">
                        <span>Petunjuk: Jika jumlah halaman yang dirender terlalu sedikit, menggulir ke halaman yang belum dirender akan memicu render berulang, menyebabkan kedipan dan jeda; menaikkan dan mengaktifkan pramuat dapat meredakannya. Meningkatkan rasio zum membuat satu halaman lebih mendekati satu layar.</span>
                    </p>
                </section>
            </div>
        </ContentDialog>
    );
}
