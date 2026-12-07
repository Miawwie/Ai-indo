"use client";

// 管理中心（仅管理员可见）：举报队列 / 应用审核 / 用户管理。
// 依赖 docs/moderation-supabase.sql（role 列 + content_reports 表）。

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Search, ShieldCheck } from "lucide-react";

import { ConfirmDialog } from "../ui/modal";
import { Toggle } from "../ui/form";
import { fetchReports, moderationApi, type ContentReport } from "@/lib/moderation-client";
import { fetchCustomAppMarketAdminItems, reviewCustomAppMarketItem } from "@/lib/custom-app-market-client";
import type { CustomAppMarketItem } from "@/lib/custom-app-market-types";
import {
  approveShareClaim,
  approveShareSubmission,
  canManageShareRepo,
  fetchAutoApprove,
  setAutoApprove,
  fetchClaimProofFiles,
  fetchShareSubmissionFiles,
  listShareSubmissions,
  parseShareClaim,
  rejectShareSubmission,
  type ShareSubmission,
  type ShareSubmissionFile,
} from "@/lib/resource-hub-review";

const TYPE_LABELS: Record<string, string> = {
  market_app: "Aplikasi Pasar",
  game: "Game",
  game_comment: "Ulasan Game",
  online_doc: "Konten Cloud Online",
  online_room: "Ruang Online",
};

type Tab = "reports" | "review" | "share" | "users";

type FoundUser = { id: string; username: string; displayName: string; status: string };

export function ModerationCenter({ onNotice }: { onNotice?: (msg: string) => void }) {
  const [tab, setTab] = useState<Tab>("reports");
  const notice = useCallback((msg: string) => onNotice?.(msg), [onNotice]);

  // ── 举报队列 ──
  const [reportStatus, setReportStatus] = useState<"pending" | "resolved" | "dismissed">("pending");
  const [reports, setReports] = useState<ContentReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [confirmAction, setConfirmAction] = useState<{ kind: "takedown" | "ban"; report: ContentReport } | null>(null);

  const loadReports = useCallback(async (status: "pending" | "resolved" | "dismissed") => {
    setReportsLoading(true);
    try {
      setReports(await fetchReports(status));
    } catch (err) {
      notice(err instanceof Error ? err.message : "Gagal Memuat Daftar Laporan");
    } finally {
      setReportsLoading(false);
    }
  }, [notice]);

  useEffect(() => {
    if (tab === "reports") void loadReports(reportStatus);
  }, [tab, reportStatus, loadReports]);

  const runReportAction = async (report: ContentReport, body: Record<string, unknown>, successText: string) => {
    setBusyIds(current => ({ ...current, [report.id]: true }));
    try {
      await moderationApi(body);
      notice(successText);
      await loadReports(reportStatus);
    } catch (err) {
      notice(err instanceof Error ? err.message : "Operasi gagal");
    } finally {
      setBusyIds(current => {
        const next = { ...current };
        delete next[report.id];
        return next;
      });
    }
  };

  // ── 应用审核 ──
  const [reviewItems, setReviewItems] = useState<CustomAppMarketItem[]>([]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewBusyIds, setReviewBusyIds] = useState<Record<string, boolean>>({});

  const loadReviewItems = useCallback(async () => {
    setReviewLoading(true);
    try {
      setReviewItems(await fetchCustomAppMarketAdminItems({ adminKey: "", view: "pending" }));
    } catch (err) {
      notice(err instanceof Error ? err.message : "Gagal Memuat Daftar Moderasi (biasanya kosong jika moderasi sebelum terbit dinonaktifkan)");
      setReviewItems([]);
    } finally {
      setReviewLoading(false);
    }
  }, [notice]);

  useEffect(() => {
    if (tab === "review") void loadReviewItems();
  }, [tab, loadReviewItems]);

  const reviewApp = async (item: CustomAppMarketItem, action: "approve" | "reject") => {
    setReviewBusyIds(current => ({ ...current, [item.id]: true }));
    try {
      await reviewCustomAppMarketItem({ adminKey: "", id: item.id, action });
      notice(action === "approve" ? `Disetujui " ${item.name}」` : `Ditolak " ${item.name}」`);
      await loadReviewItems();
    } catch (err) {
      notice(err instanceof Error ? err.message : "Operasi Moderasi Gagal");
    } finally {
      setReviewBusyIds(current => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
    }
  };

  // ── 集市审核（share 仓库待审投稿；权限由 GitHub 服务端裁决）──
  const [shareItems, setShareItems] = useState<ShareSubmission[]>([]);
  const [shareLoading, setShareLoading] = useState(false);
  // 记录正在进行的动作，按钮上好显示「上架中…/拒绝中…」
  const [shareBusy, setShareBusy] = useState<Record<number, "approve" | "reject">>({});
  const [shareExpanded, setShareExpanded] = useState<number | null>(null);
  const [shareFiles, setShareFiles] = useState<Record<number, ShareSubmissionFile[] | "loading">>({});
  const [shareRejectFor, setShareRejectFor] = useState<number | null>(null);
  const [shareRejectReason, setShareRejectReason] = useState("");
  // 自动审核：开关存在资源仓库里，只有对仓库有写权限的人才改得动
  const [autoApprove, setAutoApproveState] = useState(false);
  const [canManageRepo, setCanManageRepo] = useState(false);
  const [autoApproveBusy, setAutoApproveBusy] = useState(false);

  const loadShareItems = useCallback(async () => {
    setShareLoading(true);
    try {
      setShareItems(await listShareSubmissions());
    } catch (err) {
      notice(err instanceof Error ? err.message : "Gagal Memuat Daftar Kiriman");
      setShareItems([]);
    } finally {
      setShareLoading(false);
    }
  }, [notice]);

  useEffect(() => {
    if (tab === "share") void loadShareItems();
  }, [tab, loadShareItems]);

  useEffect(() => {
    if (tab !== "share") return;
    let cancelled = false;
    void (async () => {
      const [manage, auto] = await Promise.all([
        canManageShareRepo(),
        fetchAutoApprove().catch(() => false),
      ]);
      if (cancelled) return;
      setCanManageRepo(manage);
      setAutoApproveState(auto);
    })();
    return () => { cancelled = true; };
  }, [tab]);

  const toggleAutoApprove = async (next: boolean) => {
    setAutoApproveBusy(true);
    try {
      await setAutoApprove(next);
      setAutoApproveState(next);
      onNotice?.(next ? "Moderasi otomatis diaktifkan: Kiriman baru akan langsung diterbitkan" : "Moderasi otomatis dinonaktifkan: Kiriman baru masuk antrean untuk ditinjau manual");
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "Tidak dapat mengubah sakelar ini (memerlukan izin tulis repositori sumber daya)");
    } finally {
      setAutoApproveBusy(false);
    }
  };

  const toggleShareDetail = async (item: ShareSubmission) => {
    if (shareExpanded === item.number) { setShareExpanded(null); return; }
    setShareExpanded(item.number);
    if (!shareFiles[item.number]) {
      setShareFiles(current => ({ ...current, [item.number]: "loading" }));
      try {
        // 找回申请的证明材料在私有保管库里，走专用读取；普通投稿读 PR 文件
        const claim = parseShareClaim(item);
        const files = claim
          ? await fetchClaimProofFiles(item.number, claim)
          : await fetchShareSubmissionFiles(item.number);
        setShareFiles(current => ({ ...current, [item.number]: files }));
      } catch (err) {
        notice(err instanceof Error ? err.message : "Gagal memuat konten");
        setShareFiles(current => { const next = { ...current }; delete next[item.number]; return next; });
      }
    }
  };

  const runShareAction = async (item: ShareSubmission, action: "approve" | "reject", reason?: string) => {
    setShareBusy(current => ({ ...current, [item.number]: action }));
    try {
      if (action === "approve") {
        // 找回申请是特殊 PR：通过=改写 .owner 并关闭，绝不合并（证明材料不进仓库）
        const claim = parseShareClaim(item);
        if (claim) {
          await approveShareClaim(item.number, claim);
          notice(`Permohonan pemulihan disetujui, kepemilikan " ${claim.entryPath.split("/").pop()} " telah ditautkan ulang ke ${claim.nickname}`);
        } else {
          await approveShareSubmission(item.number);
          notice(`" telah diterbitkan ( ${item.title} ) (terlihat di pasar setelah cache CDN diperbarui)`);
        }
      } else {
        await rejectShareSubmission(item.number, reason);
        notice(`" ditolak ( ${item.title}」`);
      }
      setShareExpanded(null);
      setShareRejectFor(null);
      setShareRejectReason("");
      await loadShareItems();
    } catch (err) {
      notice(err instanceof Error ? err.message : "Operasi gagal");
    } finally {
      setShareBusy(current => { const next = { ...current }; delete next[item.number]; return next; });
    }
  };

  // ── 用户管理 ──
  const [userQuery, setUserQuery] = useState("");
  const [foundUser, setFoundUser] = useState<FoundUser | null>(null);
  const [userSearched, setUserSearched] = useState(false);
  const [userBusy, setUserBusy] = useState(false);

  const searchUser = async () => {
    const username = userQuery.trim();
    if (!username) return;
    setUserBusy(true);
    try {
      const data = await moderationApi({ action: "findUser", username });
      setFoundUser((data.user as FoundUser | null) ?? null);
      setUserSearched(true);
    } catch (err) {
      notice(err instanceof Error ? err.message : "Kueri gagal");
    } finally {
      setUserBusy(false);
    }
  };

  const toggleBan = async (user: FoundUser) => {
    setUserBusy(true);
    try {
      const banning = user.status !== "disabled";
      await moderationApi({ action: banning ? "banUser" : "unbanUser", userId: user.id });
      notice(banning ? `Diblokir @ ${user.username} (tidak dapat masuk lagi)` : `Dibuka blokirnya @ ${user.username}`);
      setFoundUser({ ...user, status: banning ? "disabled" : "active" });
    } catch (err) {
      notice(err instanceof Error ? err.message : "Operasi gagal");
    } finally {
      setUserBusy(false);
    }
  };

  const cardStyle: React.CSSProperties = {
    background: "var(--surface-card, rgba(255,255,255,.65))",
    border: "1px solid var(--border-soft, rgba(0,0,0,.06))",
    borderRadius: 14,
    padding: "12px 14px",
    marginBottom: 10,
    fontSize: 13,
    lineHeight: 1.6,
  };
  const subStyle: React.CSSProperties = { color: "var(--text-tertiary, #8a8f98)", fontSize: 11.5 };
  const btnStyle: React.CSSProperties = {
    border: "1px solid var(--border-soft, rgba(0,0,0,.1))",
    background: "none",
    borderRadius: 999,
    padding: "5px 12px",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
    color: "inherit",
  };
  const dangerBtn: React.CSSProperties = { ...btnStyle, color: "var(--c-danger, #d9534f)", borderColor: "rgba(217,83,79,.4)" };
  const segStyle = (active: boolean): React.CSSProperties => ({
    ...btnStyle,
    border: "none",
    background: active ? "var(--c-ink, #17181c)" : "var(--surface-inset, rgba(0,0,0,.05))",
    color: active ? "#fff" : "inherit",
  });

  return (
    <div style={{ padding: "4px 2px 24px" }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <button type="button" style={segStyle(tab === "reports")} onClick={() => setTab("reports")}>Antrean laporan</button>
        <button type="button" style={segStyle(tab === "review")} onClick={() => setTab("review")}>Tinjauan aplikasi</button>
        <button type="button" style={segStyle(tab === "share")} onClick={() => setTab("share")}>Tinjauan pasar</button>
        <button type="button" style={segStyle(tab === "users")} onClick={() => setTab("users")}>Manajemen pengguna</button>
      </div>

      {tab === "reports" ? (
        <div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 12 }}>
            {(["pending", "resolved", "dismissed"] as const).map(status => (
              <button key={status} type="button" style={segStyle(reportStatus === status)} onClick={() => setReportStatus(status)}>
                {status === "pending" ? "Tertunda" : status === "resolved" ? "Diproses" : "Ditolak"}
              </button>
            ))}
            <button type="button" style={{ ...btnStyle, marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => void loadReports(reportStatus)}>
              <RefreshCw size={12} />{" "}menyegarkan
            </button>
          </div>
          {reportsLoading ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> Memuat...</p> : null}
          {!reportsLoading && reports.length === 0 ? <p style={subStyle}>Tidak ada{" "}{reportStatus === "pending" ? "yang tertunda" : ""}{" "}laporan.</p> : null}
          {reports.map(report => (
            <div key={report.id} style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <strong style={{ fontSize: 12.5 }}>[{TYPE_LABELS[report.contentType] ?? report.contentType}] {report.contentOwnerName || "Penulis tidak dikenal"}</strong>
                <span style={subStyle}>{new Date(report.createdAt).toLocaleString()}</span>
              </div>
              <div style={{ margin: "4px 0", wordBreak: "break-all" }}>{report.contentPreview || "(Tidak ada ringkasan konten)"}</div>
              <div style={subStyle}>Pelapor:{" "}{report.reporterName}{report.reason ? ` · Alasan: ${report.reason}` : ""}</div>
              {report.status === "pending" ? (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button type="button" style={dangerBtn} disabled={busyIds[report.id]} onClick={() => setConfirmAction({ kind: "takedown", report })}>Hapus konten</button>
                  {report.contentOwnerId ? (
                    <button type="button" style={dangerBtn} disabled={busyIds[report.id]} onClick={() => setConfirmAction({ kind: "ban", report })}>Blokir penulis</button>
                  ) : null}
                  <button
                    type="button"
                    style={btnStyle}
                    disabled={busyIds[report.id]}
                    onClick={() => void runReportAction(report, { action: "dismiss", reportId: report.id }, "Laporan ditolak")}
                  >Tolak</button>
                </div>
              ) : (
                <div style={{ ...subStyle, marginTop: 6 }}>
                  <ShieldCheck size={12} style={{ verticalAlign: -2 }} /> {report.resolution || report.status}{report.handledBy ? ` · ${report.handledBy}` : ""}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {tab === "review" ? (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <span style={subStyle}>Aplikasi pasar yang menunggu peninjauan (memerlukan variabel lingkungan APP_MARKET_REVIEW_ENABLED=true untuk mengaktifkan tinjauan sebelum publikasi)</span>
            <button type="button" style={{ ...btnStyle, display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => void loadReviewItems()}><RefreshCw size={12} />{" "}menyegarkan</button>
          </div>
          {reviewLoading ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> Memuat...</p> : null}
          {!reviewLoading && reviewItems.length === 0 ? <p style={subStyle}>Tidak ada aplikasi yang menunggu peninjauan.</p> : null}
          {reviewItems.map(item => (
            <div key={item.id} style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <strong>{item.name} <span style={subStyle}>v{item.version}</span></strong>
                <span style={subStyle}>{item.authorName}</span>
              </div>
              <div style={{ margin: "4px 0" }}>{item.description || "(Tidak ada deskripsi)"}</div>
              <div style={subStyle}>Izin:{" "}{item.permissions.length > 0 ? item.permissions.join(", ") : "Tidak ada"}</div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button type="button" style={btnStyle} disabled={reviewBusyIds[item.id]} onClick={() => void reviewApp(item, "approve")}>lulus</button>
                <button type="button" style={dangerBtn} disabled={reviewBusyIds[item.id]} onClick={() => void reviewApp(item, "reject")}>Tolak</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "share" ? (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <span style={subStyle}>Kiriman yang menunggu peninjauan (setuju = terbitkan) dan permohonan pemulihan (setuju = tautkan ulang kepemilikan, bukti ada di "Lihat Konten")</span>
            <button type="button" style={{ ...btnStyle, display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => void loadShareItems()}><RefreshCw size={12} />{" "}menyegarkan</button>
          </div>
          {canManageRepo ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", marginBottom: 12, borderRadius: 12, background: "var(--surface-inset, rgba(0,0,0,.03))" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Tinjauan otomatis</div>
                <div style={{ ...subStyle, marginTop: 2 }}>
                  Setelah diaktifkan, kiriman baru akan langsung diterbitkan dan tidak lagi mengantre. Apa pun yang diunggah orang akan langsung dipublikasikan, hanya dapat diturunkan setelahnya.
                </div>
              </div>
              {autoApproveBusy
                ? <Loader2 size={16} className="animate-spin" />
                : <Toggle checked={autoApprove} onChange={next => void toggleAutoApprove(next)} />}
            </div>
          ) : null}
          {shareLoading ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> Memuat...</p> : null}
          {!shareLoading && shareItems.length === 0 ? <p style={subStyle}>Tidak ada kiriman yang menunggu peninjauan.</p> : null}
          {shareItems.map(item => {
            const files = shareFiles[item.number];
            const expanded = shareExpanded === item.number;
            return (
              <div key={item.number} style={cardStyle}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: 12.5 }}>{item.title}</strong>
                  <span style={subStyle}>{new Date(item.createdAt).toLocaleString()}</span>
                </div>
                <div style={subStyle}>Kirim akun:{" "}{item.author}</div>
                {item.body ? <div style={{ margin: "4px 0", whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 12 }}>{item.body}</div> : null}

                {expanded && files === "loading" ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> Memuat konten...</p> : null}
                {expanded && Array.isArray(files) ? (
                  <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                    {files.map(file => (
                      <div key={file.path} style={{ border: "1px solid var(--border-soft, rgba(0,0,0,.08))", borderRadius: 10, padding: "6px 8px" }}>
                        <div style={{ fontSize: 11.5, fontWeight: 600, wordBreak: "break-all" }}>{file.path}</div>
                        {file.imageDataUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={file.imageDataUrl} alt="" style={{ maxWidth: "100%", maxHeight: 220, borderRadius: 6, marginTop: 4 }} />
                        ) : null}
                        {file.textPreview ? (
                          <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 11, maxHeight: 180, overflowY: "auto", fontFamily: "inherit" }}>{file.textPreview}</pre>
                        ) : null}
                        {file.note ? <div style={subStyle}>{file.note}</div> : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {shareRejectFor === item.number ? (
                  <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                    <input
                      value={shareRejectReason}
                      onChange={event => setShareRejectReason(event.target.value)}
                      placeholder="Alasan penolakan (opsional, dapat dilihat kontributor)"
                      style={{ flex: 1, minWidth: 0, border: "1px solid var(--border-soft, rgba(0,0,0,.1))", borderRadius: 10, padding: "6px 10px", fontSize: 12, background: "var(--surface-inset, rgba(0,0,0,.03))", color: "inherit", outline: "none" }}
                    />
                    <button type="button" style={dangerBtn} disabled={!!shareBusy[item.number]} onClick={() => void runShareAction(item, "reject", shareRejectReason)}>
                      {shareBusy[item.number] === "reject"
                        ? <><Loader2 size={12} className="animate-spin" style={{ verticalAlign: -2 }} /> Menolak...</>
                        : "Konfirmasi penolakan"}
                    </button>
                    <button type="button" style={btnStyle} onClick={() => { setShareRejectFor(null); setShareRejectReason(""); }}>Batal</button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button type="button" style={btnStyle} disabled={!!shareBusy[item.number]} onClick={() => void toggleShareDetail(item)}>
                      {expanded ? "Tutup konten" : "Lihat konten"}
                    </button>
                    <button type="button" style={btnStyle} disabled={!!shareBusy[item.number]} onClick={() => void runShareAction(item, "approve")}>
                      {shareBusy[item.number] === "approve"
                        ? <><Loader2 size={12} className="animate-spin" style={{ verticalAlign: -2 }} /> Pengolahan…</>
                        : parseShareClaim(item) ? "Setujui pemulihan" : "Setujui dan publikasikan"}
                    </button>
                    <button type="button" style={dangerBtn} disabled={!!shareBusy[item.number]} onClick={() => setShareRejectFor(item.number)}>menolak</button>
                  </div>
                )}
              </div>
            );
          })}
          <p style={{ ...subStyle, marginTop: 8 }}>Perlu dikonfigurasi di Marketplace Sumber Daya (Bilah Judul ⚙) dengan Token GitHub yang memiliki izin tulis repositori; izin divalidasi oleh server GitHub.</p>
        </div>
      ) : null}

      {tab === "users" ? (
        <div>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input
              value={userQuery}
              onChange={event => setUserQuery(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") void searchUser(); }}
              placeholder="Masukkan nama pengguna untuk pencarian tepat"
              style={{ flex: 1, minWidth: 0, border: "1px solid var(--border-soft, rgba(0,0,0,.1))", borderRadius: 12, padding: "8px 12px", fontSize: 13, background: "var(--surface-inset, rgba(0,0,0,.03))", color: "inherit", outline: "none" }}
            />
            <button type="button" style={{ ...btnStyle, display: "inline-flex", alignItems: "center", gap: 4 }} disabled={userBusy} onClick={() => void searchUser()}>
              <Search size={13} />{" "}Cari
            </button>
          </div>
          {userSearched && !foundUser ? <p style={subStyle}>Nama pengguna tidak ditemukan.</p> : null}
          {foundUser ? (
            <div style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div>
                  <strong>{foundUser.displayName || foundUser.username}</strong>
                  <div style={subStyle}>@{foundUser.username} · {foundUser.status === "disabled" ? "Diblokir" : "Normal"}</div>
                </div>
                <button type="button" style={foundUser.status === "disabled" ? btnStyle : dangerBtn} disabled={userBusy} onClick={() => void toggleBan(foundUser)}>
                  {foundUser.status === "disabled" ? "Buka blokir" : "Blokir"}
                </button>
              </div>
            </div>
          ) : null}
          <p style={{ ...subStyle, marginTop: 8 }}>Setelah diblokir, akun tidak dapat masuk, publikasi dan daring akan dinonaktifkan; membuka blokir akan memulihkannya. Akun admin tidak dapat diblokir.</p>
        </div>
      ) : null}

      {confirmAction ? (
        <ConfirmDialog
          title={confirmAction.kind === "takedown" ? "Hapus konten" : "Blokir penulis"}
          message={confirmAction.kind === "takedown"
            ? `Konfirmasi penghapusan ${TYPE_LABELS[confirmAction.report.contentType] ?? "Konten"} ? Operasi ini akan berlaku untuk semua pengguna.`
            : `Konfirmasi pemblokiran penulis " ${confirmAction.report.contentOwnerName || confirmAction.report.contentOwnerId} "? Akun ini tidak akan dapat masuk.`}
          variant="danger"
          onConfirm={() => {
            const target = confirmAction;
            setConfirmAction(null);
            if (target.kind === "takedown") {
              void runReportAction(target.report, { action: "takedown", reportId: target.report.id }, "Telah diturunkan dan ditutup");
            } else {
              void runReportAction(target.report, { action: "banUser", userId: target.report.contentOwnerId }, `Sudah diblokir ${target.report.contentOwnerName || "Penulis ini"}`);
            }
          }}
          onCancel={() => setConfirmAction(null)}
        />
      ) : null}
    </div>
  );
}
