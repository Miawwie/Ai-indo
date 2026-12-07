"use client";

import { useEffect, useRef, useState } from "react";

import "./verify.css";

const QUERY_CODE_KEY = "float_verify_query_code";

type StatusResult = {
  status: "pending" | "approved" | "rejected";
  activationCode: string | null;
  note: string | null;
};

export default function VerifyPage() {
  const [tab, setTab] = useState<"apply" | "check">("apply");
  const [contact, setContact] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [queryCode, setQueryCode] = useState("");
  const [checkCode, setCheckCode] = useState("");
  const [statusResult, setStatusResult] = useState<StatusResult | null>(null);
  const [copied, setCopied] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function copyText(text: string, key: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      setCopied(key);
      setTimeout(() => setCopied(current => (current === key ? "" : current)), 1800);
    } catch {
      setError("Penyalinan gagal, tekan dan tahan untuk menyalin secara manual.");
    }
  }

  useEffect(() => {
    document.title = "Float · Aplikasi untuk kualifikasi beta internal";
    try {
      const saved = window.localStorage.getItem(QUERY_CODE_KEY) || "";
      if (saved) {
        setCheckCode(saved);
        setTab("check");
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  function pickFile(picked: File | null) {
    setError("");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (!picked) { setFile(null); setPreviewUrl(""); return; }
    if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(picked.type)) {
      setError("Hanya gambar JPG, PNG, dan WebP yang didukung."); return;
    }
    if (picked.size > 4 * 1024 * 1024) {
      setError("Gambar terlalu besar, harap kompres menjadi kurang dari 4MB sebelum diunggah."); return;
    }
    setFile(picked);
    setPreviewUrl(URL.createObjectURL(picked));
  }

  async function submit() {
    if (busy) return;
    setError("");
    if (!contact.trim()) { setError("Silakan isi nama panggilan Xiaohongshu Anda."); return; }
    if (!file) { setError("Silakan unggah gambar pendukung."); return; }
    setBusy(true);
    try {
      const formData = new FormData();
      formData.set("contact", contact.trim());
      formData.set("file", file);
      const response = await fetch("/api/verify/submit", { method: "POST", body: formData });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Pengiriman gagal, coba lagi nanti.");
      setQueryCode(data.queryCode);
      setCheckCode(data.queryCode);
      try { window.localStorage.setItem(QUERY_CODE_KEY, data.queryCode); } catch { /* ignore */ }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pengiriman gagal, coba lagi nanti.");
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    if (busy) return;
    setError("");
    setStatusResult(null);
    const code = checkCode.trim().toUpperCase();
    if (!code) { setError("Silakan masukkan kode kueri."); return; }
    setBusy(true);
    try {
      const response = await fetch(`/api/verify/status?code=${encodeURIComponent(code)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Kueri gagal, coba lagi nanti.");
      setStatusResult({ status: data.status, activationCode: data.activationCode, note: data.note });
      try { window.localStorage.setItem(QUERY_CODE_KEY, code); } catch { /* ignore */ }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kueri gagal, coba lagi nanti.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="vr-root">
      <div className="vr-brand">Float</div>
      <div className="vr-brand-sub">Permohonan untuk kualifikasi pengujian internal · Verifikasi Dewasa</div>

      <section className="vr-card">
        <div className="vr-tabs">
          <button type="button" className={`vr-tab${tab === "apply" ? " on" : ""}`} onClick={() => { setTab("apply"); setError(""); }}>Kirim lamaran</button>
          <button type="button" className={`vr-tab${tab === "check" ? " on" : ""}`} onClick={() => { setTab("check"); setError(""); }}>Kemajuan kueri</button>
        </div>

        {error ? <div className="vr-error">{error}</div> : null}

        {tab === "apply" ? (
          queryCode ? (
            <div>
              <div className="vr-code-box">
                <div className="vr-code-label">Kode permintaan Anda · Pastikan untuk menyimpannya</div>
                <div className="vr-code-value">{queryCode}</div>
                <button type="button" className="vr-copy-btn" onClick={() => copyText(queryCode, "query")}>
                  {copied === "query" ? "✓ Disalin" : "Salin kode kueri"}
                </button>
              </div>
              <div className="vr-warn">
                ⚠️ Kode kueri digunakan untuk menerima kode aktivasi{" "}<b>kredensial unik</b>{" "}, mohon segera{" "}<b>Salin dan kirim ke diri Anda sendiri</b>{" "}(Atau ambil tangkapan layar dan simpan). Jika Anda lupa kode kueri, Anda tidak akan dapat memeriksa hasil peninjauan dan harus mengirim ulang permohonan.
              </div>
              <div className="vr-note">
                Setelah peninjauan selesai, kembali ke "Kemajuan Kueri" di halaman ini dan masukkan kode kueri untuk menerima kode aktivasi. Kode kueri telah disimpan secara otomatis di browser saat ini, tetapi setelah mengganti perangkat atau mengosongkan cache, Anda hanya dapat mengambilnya dengan menyimpannya sendiri.
              </div>
              <button type="button" className="vr-btn ghost" onClick={() => { setTab("check"); setStatusResult(null); }}>
                Periksa kemajuannya
              </button>
            </div>
          ) : (
            <div>
              <div className="vr-note">
                Untuk memenuhi persyaratan rating konten, aplikasi ini hanya terbuka untuk orang dewasa untuk pengujian internal. Silakan unggah gambar yang membuktikan bahwa Anda sudah dewasa (seperti tanggal lahir di bagian dokumen).{" "}<b>Harap blokir informasi yang tidak berhubungan dengan usia (nama, nomor ID, alamat, dll.)</b>{" "}, setelah peninjauan selesai, gambar akan segera dihapus tanpa penyimpanan apa pun.
              </div>
              <label className="vr-field">
                <span>Nama panggilan Xiaohongshu (untuk memudahkan identifikasi selama peninjauan)</span>
                <input
                  type="text"
                  value={contact}
                  onChange={event => setContact(event.target.value)}
                  placeholder="Isi nama panggilan Xiaohongshu Anda"
                  maxLength={120}
                />
              </label>
              <div className="vr-field">
                <span>Gambar sertifikat dewasa (JPG/PNG/WebP, ≤ 4MB)</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: "none" }}
                  onChange={event => pickFile(event.target.files?.[0] ?? null)}
                />
                {previewUrl ? (
                  <img src={previewUrl} alt="Pratinjau" className="vr-preview" onClick={() => fileInputRef.current?.click()} />
                ) : (
                  <div className="vr-pick" onClick={() => fileInputRef.current?.click()}>
                    Klik untuk memilih gambar
                  </div>
                )}
              </div>
              <button type="button" className="vr-btn" disabled={busy} onClick={submit}>
                {busy ? "Mengirimkan…" : "Kirim lamaran"}
              </button>
            </div>
          )
        ) : (
          <div>
            <label className="vr-field">
              <span>Kode kueri</span>
              <input
                type="text"
                value={checkCode}
                onChange={event => setCheckCode(event.target.value)}
                placeholder="VR-XXXXXXXX"
                maxLength={16}
              />
            </label>
            <button type="button" className="vr-btn" disabled={busy} onClick={check}>
              {busy ? "Bertanya…" : "Pertanyaan"}
            </button>
            {statusResult ? (
              statusResult.status === "approved" ? (
                <div className="vr-status approved">
                  Ulasan lulus 🎉{" "}
                  <div className="vr-code-box" style={{ margin: "12px 0 0" }}>
                    <div className="vr-code-label">kode aktivasi Anda</div>
                    <div className="vr-code-value">{statusResult.activationCode}</div>
                    <button type="button" className="vr-copy-btn"
                      onClick={() => copyText(statusResult.activationCode || "", "activation")}>
                      {copied === "activation" ? "✓ Disalin" : "Salin kode aktivasi"}
                    </button>
                  </div>
                  <div style={{ marginTop: 10, fontSize: 12.5 }}>Kembali ke halaman login dan isi saat mendaftar.</div>
                </div>
              ) : statusResult.status === "rejected" ? (
                <div className="vr-status rejected">
                  Permohonan tidak disetujui.{" "}
                  {statusResult.note ? <div style={{ marginTop: 6 }}>alasan:{" "}{statusResult.note}</div> : null}
                  <div style={{ marginTop: 6, fontSize: 12.5 }}>Jika Anda memiliki pertanyaan, Anda dapat menghubungi penulis di grup atau mengirimkan kembali lamaran Anda.</div>
                </div>
              ) : (
                <div className="vr-status pending">Dalam peninjauan cepat...</div>
              )
            ) : null}
          </div>
        )}
      </section>

      <a className="vr-back" href="/">← Kembali ke halaman login</a>
      <div className="vr-footer">FLOAT · LIMITED BETA</div>
    </main>
  );
}
