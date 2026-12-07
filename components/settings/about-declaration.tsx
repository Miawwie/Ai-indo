"use client";

import { Info, ShieldAlert, Github } from "lucide-react";
import { typeset } from "@/lib/cjk-typeset";

const AI_CONTENT_TEXT = typeset("Semua dialog karakter dan konten dinamis dalam aplikasi ini dibuat secara otomatis oleh model kecerdasan buatan. Konten yang dihasilkan tidak mewakili posisi dan pandangan platform ini, juga tidak sesuai dengan orang atau peristiwa nyata di dunia nyata. Pengguna harus membedakannya sendiri dan menanggung risiko penggunaan.");
const PRIVACY_TEXT = typeset("Data sensitif seperti buku harian, riwayat obrolan, dan prasetel identitas Anda disimpan secara default di browser lokal (LocalStorage/IndexedDB). Membersihkan cache browser dapat menyebabkan kehilangan data, harap buat cadangan dengan benar.");
const DEPLOY_TEXT = typeset("Proyek ini hanya untuk penggunaan pribadi dan teman serta keluarga, repositori GitHub adalah xiaolongbao0709/ai-virtual-phone. Jika Anda tidak menerapkan sendiri dari repositori GitHub ini, tetapi masuk dari ponsel kecil atau situs web lain, maka Anda telah ditipu, silakan buka repositori untuk menerapkan sendiri, jangan gunakan situs web orang lain yang tidak sah.");
const REPO_URL = typeset("https://github.com/xiaolongbao0709/ai-virtual-phone");

export function AboutDeclaration() {
    return (
        <div className="flex flex-col gap-5 h-full">
            <p className="card-section-label m-0 mx-2">Sangkalan</p>

            <div className="g-card">
                <div className="flex items-start gap-3">
                    <ShieldAlert size={20} className="shrink-0 mt-0.5 text-[var(--c-warning)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">Pernyataan Konten Buatan AI</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{AI_CONTENT_TEXT}</span>
                    </div>
                </div>
                <div className="ui-row-divider !mx-0" />
                <div className="flex items-start gap-3">
                    <Info size={20} className="shrink-0 mt-0.5 text-[var(--c-icon-active)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">Privasi & Keamanan Data</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{PRIVACY_TEXT}</span>
                    </div>
                </div>
            </div>

            <p className="card-section-label m-0 mx-2">Informasi Terkait</p>

            <div className="g-card">
                <div className="flex items-start gap-3">
                    <Github size={20} className="shrink-0 mt-0.5 text-[var(--c-icon-rose)]" />
                    <div className="flex flex-col gap-2 min-w-0">
                        <span className="menu-label font-semibold">Pernyataan Penggunaan & Penerapan</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">{DEPLOY_TEXT}</span>
                        <a
                            href={REPO_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="menu-desc ts-13 !mt-0 break-all underline text-[var(--c-icon-active)]"
                        >
                            {REPO_URL}
                        </a>
                    </div>
                </div>
            </div>

        </div>
    );
}
