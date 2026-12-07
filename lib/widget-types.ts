export type WidgetType =
  | "music"
  | "calendar"
  | "clock"
  | "photo"
  | "loveNote"
  | "interviewMagazine"
  | "kaomoji"
  | "mascot"
  | "kawaiiMusicPlayer"
  | "iosMenu"
  | "mySpace"
  | "socialPost"
  | "coupleChat"
  | "moodPill"
  | "vinylRecord"
  | "receiptTask"
  | "ticketStub"
  | "postCard"
  | "profileCard"
  | (string & {});

export type DIYTemplateSlot = {
  id: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
};

export type DIYWidgetTemplate = {
  id: string; // e.g., "diy-17012345"
  name: string;
  size: WidgetSize;
  mode: "image" | "code";
  bgAssetId?: string; // IndexedDB ID for PNG
  slots?: DIYTemplateSlot[];
  htmlString?: string;
};

export type WidgetSize =
  | "1x1"
  | "1x2"
  | "1x4"
  | "2x1"
  | "2x2"
  | "2x3"
  | "2x4"
  | "3x2"
  | "3x3"
  | "3x4"
  | "4x2"
  | "4x3"
  | "4x4"
  | "5x4"
  | "6x4";

export type WidgetInstance = {
  id: string;
  type: WidgetType;
  size: WidgetSize;
  page: number;
  row: number; // 1-based grid row
  col: number; // 1-based grid column
  config?: Record<string, unknown>;
};

export type WidgetCatalogEntry = {
  type: WidgetType;
  name: string;
  desc: string;
  size: WidgetSize;
  /** Whether the widget uses standard global rendering (glass, shadows) or handles its own physical shape entirely */
  track?: "freestyle";
};

/** How many grid cells a widget size occupies: [rows, cols] */
export const WIDGET_SIZE_CELLS: Record<WidgetSize, [number, number]> = {
  "1x1": [1, 1],
  "1x2": [1, 2],
  "2x1": [2, 1],
  "2x2": [2, 2],
  "1x4": [1, 4],
  "2x3": [2, 3],
  "3x2": [3, 2],
  "3x3": [3, 3],
  "2x4": [2, 4],
  "3x4": [3, 4],
  "4x2": [4, 2],
  "4x3": [4, 3],
  "4x4": [4, 4],
  "5x4": [5, 4],
  "6x4": [6, 4],
};

export const WIDGET_CATALOG: WidgetCatalogEntry[] = [
  // 2×4 wide
  { type: "music", name: "Pemutar Musik", desc: "Sampul + Judul Lagu + Kontrol Pemutaran", size: "2x4" },
  { type: "interviewMagazine", name: "Kutipan Langsung", desc: "Foto + Kartu Halaman Kutipan Wawancara", size: "2x4" },
  // 2×2
  { type: "calendar", name: "Kalender", desc: "Tampilan Bulan + Sorot Hari Ini", size: "2x2" },
  { type: "clock", name: "Jam + Tanggal", desc: "Jam Besar + Tanggal & Hari", size: "2x2" },
  { type: "photo", name: "Bingkai Foto", desc: "Letakkan satu foto, ketuk untuk ganti", size: "2x2" },
  { type: "loveNote", name: "Catatan Cinta", desc: "Kata-kata manis acak", size: "2x2" },
  { type: "mascot", name: "asisten AI", desc: "Buat AI peliharaan desktop, ketuk untuk panggil", size: "2x2" },
  // 🌸 Kawaii Aesthetic Series
  { type: "kawaiiMusicPlayer", name: "Cantik & Imut · Pemutar Musik", desc: "Komponen pemutar musik gaya cahaya lembut", size: "2x4" },
  { type: "mySpace", name: "Kartu Nama My Space", desc: "Halaman profil pribadi putih minimalis", size: "3x4" },
  { type: "socialPost", name: "Pembaruan Micro Space", desc: "Postingan sosial gambar besar mengambang", size: "4x4" },
  { type: "largeTime", name: "Jam digital besar minimalis", desc: "Waktu dan tanggal digital gambar besar", size: "2x4" },
  // 🍏 iOS System Mimicry
  { type: "iosMenu", name: "Menu Aksi iOS", desc: "Replika jendela aksi sorot asli iOS", size: "1x4" },
  // 💬 Message & Chat
  { type: "coupleChat", name: "Bisikan", desc: "Simulasi obrolan gelembung ganda, berisi gelombang hati otomatis", size: "2x4" },
  { type: "moodPill", name: "Gelembung Suasana Hati Mengambang", desc: "Label teks mengambang minimalis dan dekorasi emoji", size: "1x4" },
  // 🪪 Objects & Badges
  { type: "vinylRecord", name: "Piringan Hitam", desc: "Dekorasi musik piringan hitam minimalis berputar", size: "2x2" },
  // 🎨 Freestyle & Analog Designs (Custom physics rendering)
  { type: "receiptTask", name: "Bebas · Struk Belanja", desc: "Struk robek bergerigi murni", size: "3x2", track: "freestyle" },
  { type: "ticketStub", name: "Bebas · Tiket Bioskop", desc: "Tiket murni berlubang asimetris", size: "2x4", track: "freestyle" },
  { type: "postCard", name: "Bebas · Kartu Y2K", desc: "Bingkai pajangan seni bebas sepenuhnya", size: "2x4", track: "freestyle" },
  { type: "cameraFrame", name: "Bebas · Jendela Bidik Kamera", desc: "Jendela bidik transparan dengan bingkai UI", size: "4x3", track: "freestyle" },
  { type: "colorPickerFrame", name: "Bebas · Pemilih Warna Bingkai", desc: "Pemilih Warna Piring Putih Minimalis Bingkai Transparan", size: "2x2", track: "freestyle" },
  { type: "freestyleFrame18", name: "Bebas · Gelembung Abu-abu", desc: "Stiker Gelembung Obrolan Mendatar", size: "2x4", track: "freestyle" },
  { type: "freestyleFrame4", name: "Bebas · Bingkai Lebar", desc: "Bingkai Lebar Rasio 2x4", size: "2x4", track: "freestyle" },
  { type: "freestyleFrame31", name: "Bebas · Bingkai Geser Samping", desc: "Kotak Persegi dengan Bilah Geser Samping", size: "2x2", track: "freestyle" },
  { type: "freestyleFrame33", name: "Bebas · Bingkai Vertikal Besar", desc: "Bingkai Besar Rasio 3x4", size: "3x4", track: "freestyle" },
  { type: "freestyleFrame36", name: "Bebas · Selotip Mendatar", desc: "Film Pemisah Mendatar Sederhana", size: "1x4", track: "freestyle" },
  { type: "freestyleFrame49", name: "Bebas · Bingkai Persegi", desc: "Bingkai Reguler Rasio 2x2", size: "2x2", track: "freestyle" },
  { type: "freestyleFrame54", name: "Bebas · Papan Nama Avatar", desc: "Papan Nama 1x4 dengan Kolom Avatar Kanan", size: "1x4", track: "freestyle" },
  { type: "freestyleFrame68", name: "Bebas · Perhatian Cuaca", desc: "Kotak 2x4 dengan UI Tata Letak Cuaca", size: "2x4", track: "freestyle" },
  { type: "freestyleFrame72", name: "Bebas · Kolase 4 Gambar", desc: "Bingkai 4x4 dengan 4 Gambar yang Dapat Diganti", size: "4x4", track: "freestyle" },
  { type: "freestyleFrame88", name: "Bebas · Kaset Musik", desc: "Kotak 2x3 dengan Lubang Album", size: "2x3", track: "freestyle" },
  { type: "freestyleFrame90", name: "Bebas · Ruang Pribadi", desc: "Kartu Profil 2x4 dengan Banyak Gambar yang Dapat Diganti", size: "2x4", track: "freestyle" },
  { type: "profileCard", name: "Bebas · Kartu Nama Beranda", desc: "Kartu Nama Profil dengan Gambar Latar + Kartu Putih + Avatar Mengambang", size: "4x4", track: "freestyle" },
];

export const GRID_ROWS = 6;
export const GRID_COLS = 4;
