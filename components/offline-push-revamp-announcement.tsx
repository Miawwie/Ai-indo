"use client";

import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";

import { kvGet, kvSet } from "@/lib/kv-db";

const NOTICE_KEY = "offline_push_revamp_notice_2026_08_v1";

export function OfflinePushRevampAnnouncement() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (kvGet(NOTICE_KEY) === "acknowledged") return;
    const timer = window.setTimeout(() => setOpen(true), 420);
    return () => window.clearTimeout(timer);
  }, []);

  if (!open) return null;

  const acknowledge = () => {
    kvSet(NOTICE_KEY, "acknowledged");
    setOpen(false);
  };

  return (
    <div className="modal-overlay" data-ui="modal">
      <section
        className="modal-dialog offline-push-revamp-notice"
        data-ui="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="offline-push-revamp-title"
        aria-describedby="offline-push-revamp-description"
      >
        <div className="offline-push-revamp-icon" aria-hidden="true">
          <BellRing size={23} strokeWidth={1.8} />
        </div>
        <div className="modal-header">
          <h2 className="modal-title" id="offline-push-revamp-title">Pemberitahuan Penyesuaian Layanan Push Offline</h2>
        </div>
        <div className="modal-body" id="offline-push-revamp-description">
          <p>
            Lonjakan trafik server dari push offline dan pesan terjadwal baru-baru ini telah melampaui kuota cloud bersama situs ini, yang dapat menyebabkan keterlambatan balasan offline atau kegagalan pengiriman pesan terjadwal tepat waktu.
          </p>
          <p>
            Untuk memulihkan stabilitas dan mencegah kehabisan kuota bersama lagi, layanan push offline sedang diubah untuk mendukung deployment ke Supabase Anda sendiri. Chat online biasa dan data lokal tidak terpengaruh.
          </p>
        </div>
        <div className="modal-footer offline-push-revamp-actions">
          <button type="button" className="ui-btn ui-btn-primary" onClick={acknowledge} autoFocus>
            Jadi begitu
          </button>
        </div>
      </section>
    </div>
  );
}
