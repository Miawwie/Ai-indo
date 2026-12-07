// 自定义 APP 权限的中文文案（应用市场详情、安装确认、运行器菜单等共用）。
// 单一来源，避免多处各抄一份导致漂移。
// 注意：这里必须覆盖 CustomAppPermission 全集——没有文案的权限会在安装弹窗
// 显示英文原串，用户无法理解自己在授权什么。

export const PERMISSION_LABELS: Record<string, string> = {
  "app.data.read": "Membaca data privat APP ini",
  "app.data.write": "Menulis data privat APP ini",
  "app.assets.read": "Membaca file sumber daya APP ini",
  "app.manifest.read": "Membaca informasi manifest APP ini",
  "ai.generate": "Memanggil model untuk menghasilkan konten",
  "ai.generateImage": "Memanggil model untuk menghasilkan gambar",
  "ai.chat": "Memanggil model percakapan secara bebas",
  "ai.embed": "Memanggil model penyematan vektor",
  "ai.classify": "Memanggil model klasifikasi teks",
  "network.fetch": "Mengakses server eksternal melalui internet (APP dapat mengirim data yang dibaca)",
  "voice.tts": "Memanggil sintesis suara (menggunakan kuota suara Anda)",
  "voice.stt": "Menggunakan pengenalan suara",
  "voice.clone": "Kloning suara (menggunakan kuota suara Anda)",
  "voice.readProfiles": "Membaca daftar konfigurasi suara (tanpa kunci rahasia)",
  "user.profile.read": "Membaca nama panggilan dan avatar pengguna",
  "user.persona.read": "Membaca persona pengguna",
  "user.preferences.read": "Membaca pengaturan preferensi pengguna",
  "chat.read": "Membaca pesan obrolan",
  "chat.read.background": "Memantau pesan obrolan di latar belakang",
  "chat.write": "Menulis riwayat obrolan",
  "chat.sendMessage": "Mengirim pesan obrolan atas nama pengguna",
  "chat.sendCard": "Mengirim kartu APP ke ruang obrolan",
  "chat.requestReply": "Meminta karakter membalas di ruang obrolan",
  "chat.contacts.write": "Mengubah status kontak obrolan",
  "chat.tools": "Menggunakan alat obrolan dalam pembuatan",
  "characters.read": "Membaca informasi dasar karakter",
  "characters.state.read": "Membaca status karakter",
  "characters.state.write": "Mengubah status karakter",
  "characters.relations.read": "Membaca hubungan karakter",
  "calendar.read": "Membaca agenda kalender",
  "calendar.write": "Menulis agenda kalender",
  "world.read": "Membaca buku dunia",
  "world.write": "Menulis buku dunia",
  "world.activate": "Mengaktifkan/menonaktifkan entri buku dunia",
  "memory.readCore": "Membaca memori inti",
  "memory.readLongTerm": "Membaca memori jangka panjang",
  "memory.readShortTerm": "Membaca memori jangka pendek",
  "memory.search": "Mencari memori",
  "memory.write": "Menulis memori",
  "memory.suggest": "Mengirimkan saran memori",
  "media.pick": "Memilih gambar atau file lokal",
  "media.save": "Menyimpan file secara lokal",
  "geo.read": "Mendapatkan lokasi Anda saat ini",
  "geo.watch": "Terus mendapatkan lokasi Anda saat APP dibuka",
  "notifications.read": "Membaca notifikasi APP ini",
  "notifications.write": "Menulis notifikasi dan titik merah desktop",
  "tasks.schedule": "Membuat tugas terjadwal di latar belakang",
  "ui.toast": "Menampilkan tips",
  "ui.notification": "Menampilkan notifikasi",
  "ui.sms": "Memicu antarmuka SMS",
  "ui.call": "Memicu antarmuka panggilan",
  "wallet.read": "Membaca saldo dompet",
  "wallet.pay": "Membayar dari dompet",
  "bridge.send": "Kirim data kembali ke Pintasan iPhone melalui Jembatan Realitas",
  "bridge.read": "Baca snapshot status ponsel dari Jembatan Realitas",
  "online.play": "Multipemain online (terhubung secara real-time dengan pemain lain, nama panggilan Anda akan ditampilkan kepada pemain di ruangan yang sama)",
};

export function permissionLabel(permission: string): string {
  return PERMISSION_LABELS[permission] ?? permission;
}

type ManifestWithNetwork = {
  network?: { allowedDomains?: string[] } | null;
} | null | undefined;

// network.fetch 是唯一能把 APP 读到的数据送出设备的通道，安装/详情页必须
// 把 manifest 声明的目标域名亮出来，让用户知道数据会流向哪里。
export function permissionLabelWithContext(permission: string, manifest?: ManifestWithNetwork): string {
  if (permission === "network.fetch") {
    const domains = (manifest?.network?.allowedDomains ?? [])
      .map(domain => String(domain ?? "").trim())
      .filter(Boolean);
    if (domains.length > 0) {
      return `Akses internet: ${domains.join("、")} (APP dapat mengirim data yang dibaca ke server ini)`;
    }
  }
  return permissionLabel(permission);
}
