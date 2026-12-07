"use client";

import { useEffect, useState } from "react";

import { VERIFY_APPLICATIONS_CLOSED_MESSAGE } from "@/lib/verification-availability";

const QUERY_CODE_KEY = "float_verify_query_code";

type StatusResult = {
  status: "pending" | "approved" | "rejected";
  activationCode: string | null;
  note: string | null;
};

export function VerificationApplicationsClosed() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkCode, setCheckCode] = useState("");
  const [statusResult, setStatusResult] = useState<StatusResult | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    document.title = "Float · Permintaan Kelayakan";
    try {
      setCheckCode(window.localStorage.getItem(QUERY_CODE_KEY) || "");
    } catch { /* ignore */ }
  }, []);

  async function copyActivationCode() {
    const code = statusResult?.activationCode || "";
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Penyalinan gagal, tekan dan tahan untuk menyalin secara manual.");
    }
  }

  async function check() {
    if (busy) return;
    setError("");
    setStatusResult(null);
    const code = checkCode.trim().toUpperCase();
    if (!code) {
      setError("Silakan masukkan kode kueri.");
      return;
    }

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
      <div className="vr-brand-sub">Akses pertanyaan kelayakan · Verifikasi Dewasa</div>

      <section className="vr-card">
        <div className="vr-note">{VERIFY_APPLICATIONS_CLOSED_MESSAGE}</div>
        {error ? <div className="vr-error">{error}</div> : null}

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
          {busy ? "Bertanya…" : "Kemajuan kueri"}
        </button>

        {statusResult ? (
          statusResult.status === "approved" ? (
            <div className="vr-status approved">
              Ulasan lulus 🎉{" "}
              <div className="vr-code-box" style={{ margin: "12px 0 0" }}>
                <div className="vr-code-label">kode aktivasi Anda</div>
                <div className="vr-code-value">{statusResult.activationCode}</div>
                <button type="button" className="vr-copy-btn" onClick={copyActivationCode}>
                  {copied ? "✓ Disalin" : "Salin kode aktivasi"}
                </button>
              </div>
              <div style={{ marginTop: 10, fontSize: 12.5 }}>Kembali ke halaman login dan isi saat mengaktifkan akun Anda.</div>
            </div>
          ) : statusResult.status === "rejected" ? (
            <div className="vr-status rejected">
              Permohonan tidak disetujui.{" "}
              {statusResult.note ? <div style={{ marginTop: 6 }}>alasan:{" "}{statusResult.note}</div> : null}
            </div>
          ) : (
            <div className="vr-status pending">Sedang ditinjau...</div>
          )
        ) : null}
      </section>

      <a className="vr-back" href="/">← Kembali ke halaman login</a>
      <div className="vr-footer">FLOAT · ACCESS STATUS</div>
    </main>
  );
}
