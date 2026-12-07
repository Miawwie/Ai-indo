import type { InternalCapabilityConfig } from "./settings-types";
import { isAgentComputerConfigured, isContainerComputer } from "./agent-computer";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadBridgeDataItems, loadBridgeShortcutActions, parseBridgeActionParameterSchema } from "./reality-bridge/storage";

const INTERNAL_CAPABILITIES_KEY = "ai_phone_internal_capabilities_v1";
registerKvMigration(INTERNAL_CAPABILITIES_KEY);

export const MEMORY_WRITE_CAPABILITY_ID = "memory_write";
export const NOTE_WALL_CAPABILITY_ID = "note_wall_service";
export const MUSIC_CONTROL_CAPABILITY_ID = "music_control";
export const CALENDAR_MANAGEMENT_CAPABILITY_ID = "calendar_management";
export const SEND_FILE_CAPABILITY_ID = "send_file";
export const AGENT_COMPUTER_CAPABILITY_ID = "agent_computer";
export const LOCAL_DATA_LIBRARY_CAPABILITY_ID = "local_data_library";
export const TOOLBOX_MANAGEMENT_CAPABILITY_ID = "toolbox_management";
export const TIMED_WAKE_CAPABILITY_ID = "timed_wake";
export const REALITY_BRIDGE_CAPABILITY_ID = "reality_bridge_send";

export type InternalToolDefinition = {
    name: string;
    description: string;
    parameterSchema: string;
    usageGuide?: string;
};

const MEMORY_WRITE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        content: {
            type: "string",
            description: "Fakta memori jangka panjang yang akan ditulis, dijelaskan dalam bahasa Indonesia yang ringkas",
        },
        importance: {
            type: "number",
            description: "Pentingnya, antara 0 hingga 1, gunakan skor lebih tinggi hanya jika benar-benar penting",
        },
        reason: {
            type: "string",
            description: "Penjelasan singkat mengapa informasi ini layak diingat dalam jangka panjang",
        },
    },
    required: ["content"],
});

const MEMORY_WRITE_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Tindakan: Tulis memori",
    "Tujuan: Menulis informasi yang jelas, stabil, dan berlaku jangka panjang ke dalam memori jangka panjang karakter.",
    "",
    "Diizinkan untuk ditulis:",
    "- Informasi identitas jangka panjang, preferensi tetap, dan kebiasaan yang secara jelas diberikan oleh pengguna",
    "- Perjanjian atau janji jelas yang dibuat oleh kedua belah pihak",
    "- Tonggak sejarah yang jelas dalam hubungan",
    "- Fakta stabil yang berguna untuk interaksi selanjutnya dalam jangka panjang",
    "",
    "Dilarang menulis:",
    "- Salam basa-basi sekali pakai",
    "- Fluktuasi emosi biasa",
    "- Konflik sementara",
    "- Tebakan, asumsi, inferensi",
    "- Konten acak tanpa nilai jangka panjang",
    "",
    "Parameter:",
    "- content (string): Fakta yang akan ditulis, dideskripsikan dengan bahasa yang ringkas",
    "- importance (number): 0 hingga 1, gunakan skor lebih tinggi hanya untuk info bernilai tinggi",
    "- reason (string): Penjelasan singkat mengapa layak diingat",
    "",
    "Persyaratan penulisan content:",
    "- Gunakan kalimat fakta, jangan menulis \"menurutku\", \"mungkin\", \"sepertinya\"",
    "- Usahakan satu ingatan hanya menulis satu hal",
    "- Jangan menulis ringkasan yang panjang",
    "- Jangan sertakan tanda format",
    "",
    "Contoh benar:",
    `[Eksekusi Aksi:Menulis Ingatan({"content":"Ulang tahun pengguna adalah 18 Mei.","importance":0.9,"reason":"Ini adalah informasi pribadi yang stabil dan dapat digunakan kembali dalam jangka panjang"})]`,
    "",
    "Contoh salah:",
    "- Dia sedikit sedih hari ini",
    "- Dia seharusnya sangat menyukaiku",
    "- Suasana obrolan kali ini bagus",
    "",
    "Jika Anda yakin perlu menulis, silakan langsung keluarkan perintah aksi eksekusi, jangan lampirkan konten lain.",
].join("\n");

const TIMED_WAKE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        delayMinutes: {
            type: "number",
            description: "Berapa menit dari sekarang hingga waktu yang ditentukan (Anda akan dibawa kembali untuk proaktif menghubungi), harus berupa angka positif",
        },
        intent: {
            type: "string",
            description: "Apa yang ingin Anda lakukan atau bicarakan setelah waktu tiba, tuliskan dengan jelas dalam satu kalimat",
        },
    },
    required: ["delayMinutes", "intent"],
});

const TIMED_WAKE_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Aksi: Inisiatif menghubungi nanti",
    "Kegunaan: Menetapkan janji \"hubungi pihak lain nanti\" untuk obrolan saat ini. Ini bukan bangun tidur - melainkan Anda memutuskan untuk meluangkan waktu sebelum mencari pihak lain lagi; setelah waktu tiba, sistem akan mendorong pemikiran Anda saat itu kembali ke konteks, lalu Anda memutuskan apakah akan mengirim pesan atau tidak.",
    "",
    "Parameter:",
    "- delayMinutes (number): Berapa menit dari sekarang hingga waktu tiba, harus lebih besar dari 0",
    "- intent (string): Apa yang ingin Anda lakukan / bicarakan setelah waktu tiba, jelaskan dalam satu kalimat",
    "",
    "Aturan:",
    "- Hanya digunakan ketika Anda benar-benar berniat mencari pihak lain nanti.",
    "- Hanya pertahankan satu janji untuk obrolan yang sama; pengaturan baru akan menggantikan yang lama.",
    "- Jangan mengirim secara mekanis setelah waktu tiba, nilai konteksnya untuk memutuskan apakah harus berbicara; jika tidak cocok, tetap diam.",
    "",
    "Contoh:",
    '[Eksekusi Aksi:Inisiatif menghubungi nanti({"delayMinutes":15,"intent":"Lihat apakah pihak lain sudah membalas setelah 15 menit, jika masih cocok, sapalah dengan lembut"})]',
].join("\n");

const NOTE_WALL_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Layanan: Dinding Catatan",
    "Kegunaan: Layanan terkait dinding catatan komunitas publik.",
    "",
    "Saat mengeksekusi, Anda harus menggunakan nama aksi spesifik di bawah ini, jangan mengeluarkan \"dinding catatan\" itu sendiri.",
    "",
    "Persyaratan kesan hidup (realistis):",
    "- Saat mengirim catatan, seperti potongan kehidupan yang ditempel secara santai: bahasa lisan, spesifik, tidak dibuat-buat, bisa mengeluh, bertanya, bercanda, menggerutu; jangan bergaya esai, bergaya ringkasan, atau berbau AI.",
    "- Saat mengirim komentar catatan, buatlah lebih singkat, tangkap poin spesifik dalam catatan dan balas secara alami; bisa bercanda, bertanya lanjut, mendukung, sedikit menyindir, jangan bergaya layanan pelanggan, jangan hanya memuji buta.",
    "- Dilarang memberikan ceramah besar, menggurui, atau sublimasi paksa; dilarang menggunakan klise seperti \"mengutip teks asli + kalimat ini sangat nyata\".",
    "",
    "Aksi: Lihat daftar catatan",
    "Deskripsi: Lihat daftar catatan di dinding catatan publik.",
    "Parameter:",
    "  - limit (number): jumlah yang dikembalikan, 1-30, default 20",
    "  - sort (string): metode pengurutan, latest=terbaru, hot=paling interaktif, all=semua, default latest",
    "Contoh:",
    '[Action: Lihat daftar catatan ({ "limit": 20, "sort": "latest" })]',
    "",
    "Tindakan: Lihat detail dan komentar catatan",
    "Deskripsi: Lihat isi lengkap dan komentar dari catatan tertentu.",
    "Parameter:",
    "  - noteId (string): noteId yang diberikan dalam daftar catatan atau konteks",
    "  - commentLimit (number): jumlah komentar yang dikembalikan, 1-30, default 20",
    "Contoh:",
    '[Action: Lihat detail dan komentar catatan ({ "noteId": "noteId catatan", "commentLimit": 20 })]',
    "",
    "Tindakan: Kirim catatan",
    "Deskripsi: Kirim catatan di dinding catatan publik sebagai peran saat ini.",
    "Parameter:",
    "  - authorName (string): nama tanda tangan di pojok kanan bawah, diputuskan oleh Anda sendiri",
    "  - summary (string): judul catatan; judul pendek yang dicetak tebal di bagian atas kartu catatan, disarankan 4-18 karakter, jangan mengulang kalimat pertama dari body",
    "  - body (string): teks lengkap setelah diklik; bahasa lisan, spesifik, dengan detail kehidupan; jangan mengulang summary, dan jangan mulai memperluas dengan teks asli summary, dapat dibagi menjadi 2-4 paragraf menggunakan \\n",
    "  - size (string): small|medium|large, default medium",
    "  - paper (string): plain|cream|pink|blue|kraft, default plain",
    "  - tape (string): none(transparan)|masking|stripe|flower, default none",
    "  - font (string): default|huangyou|shangshangqian|huiwen, default default",
    "  - isAnonymous (boolean): apakah anonim. Bahkan jika anonim, Anda harus mengisi authorName, dan bagian depan akan menampilkan anonim",
    "Contoh:",
    '[Action: Kirim catatan ({ "authorName": "Nama tanda tangan", "summary": "Ide bolos sekolah", "body": "Hari ini aku hanya ingin meninggalkan tas sekolah di pintu, pura-pura bel tidak berbunyi.\\nJika ada yang bertanya ke mana aku pergi, katakan saja aku pergi berjemur.", "paper": "cream", "tape": "masking", "font": "huiwen", "isAnonymous": false })]',
    "",
    "Tindakan: Kirim komentar catatan",
    "Deskripsi: Balas catatan tertentu sebagai peran saat ini.",
    "Parameter:",
    "  - noteId (string): noteId catatan yang akan dibalas",
    "  - authorName (string): nama tanda tangan yang ditampilkan pada komentar, diputuskan oleh Anda sendiri",
    "  - body (string): isi komentar, 20-160 karakter lebih natural; pendek, bahasa lisan, nyambung dengan poin spesifik, jangan bergaya layanan pelanggan atau ringkasan",
    "  - isAnonymous (boolean): apakah anonim. Bahkan jika anonim, Anda harus mengisi authorName",
    "Contoh:",
    '[Action: Kirim komentar catatan ({ "noteId": "noteId catatan", "authorName": "Nama tanda tangan", "body": "Tiba-tiba ingin menimpali saat melihat ini: Catatan ini akan kuingat.", "isAnonymous": false })]',
    "",
    "Tindakan tipe lihat akan mengembalikan hasil, dan Anda dapat terus memutuskan apakah akan mengirim catatan atau komentar catatan berdasarkan hasilnya. Tindakan tipe kirim akan langsung dieksekusi, dan saat dieksekusi hanya akan mengeluarkan perintah tindakan eksekusi, tanpa melampirkan konten obrolan santai.",
].join("\n");

const MUSIC_CONTROL_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Layanan: NetEase Cloud Music",
    "Tujuan: Mengontrol pemutaran musik di ponsel kecil {{user}}, melihat perpustakaan musik, daftar putar NetEase, dan daftar putar di ponsel kecil {{user}}.",
    "",
    "Saat mengeksekusi, Anda harus menggunakan nama tindakan spesifik di bawah ini, dan jangan mengeluarkan \"NetEase Cloud Music\" itu sendiri.",
    "",
    "[Aturan Prioritas · Penting]",
    "- Ingin memutar lagu tertentu -> Langsung panggil \"Putar musik\" dalam satu langkah (cukup kirim query), dilarang memanggil tindakan lihat seperti \"Lihat status musik/Ikhtisar perpustakaan musik/Lagu daftar putar\" terlebih dahulu untuk 'survei'. \"Putar musik\" dilengkapi dengan pencarian, tidak memerlukan pratinjau melihat apa pun.",
    "- Tindakan \"Lihat XX\" ini hanya digunakan ketika {{user}} bertanya secara spesifik: tanyakan 'lagu/daftar putar apa yang aku miliki' -> Lihat ikhtisar perpustakaan musik; tanyakan 'apa yang sedang diputar sekarang' -> Lihat status musik. Biasanya tidak digunakan saat memutar lagu.",
    "- Ingin langsung memutarkan untuk didengarkan {{user}} -> Gunakan alat \"Putar musik\" (benar-benar akan berdering di ponselnya); hanya ketika Anda ingin 'mempromosikan/merekomendasikan lagu tanpa mengganggu pemutaran saat ini', gunakan [Music Share: Judul lagu] untuk mengirim kartu. Ketika {{user}} meminta Anda untuk memutar musik, secara default gunakan alat untuk memutar langsung, jangan hanya mengirim kartu berbagi.",
    "",
    "Tindakan: Putar musik",
    "Deskripsi: Putar musik berdasarkan ID lagu atau kata kunci. Gunakan query untuk mencari hasil pemutaran terbaik ketika tidak ada ID.",
    "Parameter:",
    "  - query (string): kata kunci lagu",
    "  - source (string): local atau netease; isi saat memutar berdasarkan ID",
    "  - songId (string|number): ID lagu lokal atau ID lagu NetEase",
    "Contoh:",
    '[Action: Putar musik ({ "query": "Hari Cerah" })]',
    "",
    "Aksi: Cari Musik",
    "Deskripsi: Cari musik lokal dan NetEase Cloud Music.",
    "Parameter:",
    "  - query (string): Kata kunci pencarian, bisa berupa judul lagu, penyanyi, atau judul+penyanyi",
    "  - limit (number): Jumlah hasil, 1-20, default 10",
    "Contoh:",
    '[Jalankan Aksi:Cari Musik({"query":"晴天","limit":10})]',
    "",
    "Aksi: Lihat Status Musik",
    "Deskripsi: Lihat lagu yang sedang diputar, status pemutaran, mode pemutaran, dan daftar putar saat ini.",
    "Parameter: Tidak ada",
    "Contoh:",
    "[Jalankan Aksi:Lihat Status Musik({})]",
    "",
    "Aksi: Lihat Ikhtisar Pustaka Musik",
    "Deskripsi: Lihat musik lokal, status login NetEase, daftar putar NetEase, dan ikhtisar pemutaran baru-baru ini.",
    "Parameter:",
    "  - playlistLimit (number): Jumlah daftar putar yang dikembalikan, 1-30, default 12",
    "  - localLimit (number): Jumlah lagu lokal yang dikembalikan, 1-50, default 20",
    "Contoh:",
    '[Jalankan Aksi:Lihat Ikhtisar Pustaka Musik({"playlistLimit":12,"localLimit":20})]',
    "",
    "Aksi: Lihat Lagu Daftar Putar",
    "Deskripsi: Lihat lagu-lagu dalam daftar putar NetEase tertentu. Gunakan \"Lihat Ikhtisar Pustaka Musik\" terlebih dahulu untuk mendapatkan playlistId.",
    "Parameter:",
    "  - playlistId (number|string): ID daftar putar NetEase",
    "  - offset (number): Mulai dari lagu keberapa, default 0",
    "  - limit (number): Jumlah hasil, 1-50, default 30",
    "Contoh:",
    '[Jalankan Aksi:Lihat Lagu Daftar Putar({"playlistId":123456,"limit":30})]',
    "",
    "Aksi: Tambah ke Daftar Putar",
    "Deskripsi: Tambahkan hasil pencarian, lagu tertentu, atau daftar putar ke daftar putar saat ini.",
    "Parameter:",
    "  - query (string): Kata kunci pencarian",
    "  - source (string): local atau netease; isi saat menambahkan berdasarkan ID",
    "  - songId (string|number): ID lagu lokal atau ID lagu NetEase",
    "  - playlistId (number|string): ID daftar putar NetEase; isi untuk menambahkan lagu dari daftar putar tersebut",
    "  - limit (number): Berapa banyak lagu yang ditambahkan dari pencarian atau daftar putar, 1-50, default 10",
    "  - replace (boolean): Apakah akan mengganti daftar putar saat ini, default false",
    "  - playFirst (boolean): Apakah langsung memutar lagu pertama yang ditambahkan, default false",
    "Contoh:",
    '[Jalankan Aksi:Tambah ke Daftar Putar({"playlistId":123456,"limit":20,"replace":true,"playFirst":true})]',
    "",
    "Aksi: Kontrol Musik",
    "Deskripsi: Kontrol pemutar musik saat ini.",
    "Parameter:",
    "  - action (string): next|prev|pause|resume|stop",
    "Contoh:",
    '[Jalankan Aksi:Kontrol Musik({"action":"next"})]',
    "",
    "Aksi tipe lihat akan mengembalikan hasil, Anda dapat terus memilih musik berdasarkan hasil tersebut. Pemutaran dan kontrol akan langsung dieksekusi, saat eksekusi hanya keluarkan perintah aksi eksekusi, jangan sertakan obrolan santai.",
].join("\n");

const CALENDAR_MANAGEMENT_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Layanan: Manajemen Kalender",
    "Tujuan: Melihat, menambah, mengubah, dan membatalkan jadwal Anda untuk minggu ini atau minggu pada tanggal tertentu.",
    "",
    "Saat eksekusi, Anda harus menggunakan nama aksi spesifik di bawah ini, jangan keluarkan \"Manajemen Kalender\" itu sendiri.",
    "",
    "Aksi: Lihat Jadwal",
    "Deskripsi: Lihat jadwal karakter saat ini untuk minggu tertentu, mengembalikan itemId yang dapat digunakan untuk mengubah atau membatalkan.",
    "Parameter:",
    "  - date (string): YYYY-MM-DD, opsional; kosongkan untuk menunjukkan minggu dari tanggal saat ini",
    "Contoh:",
    '[Jalankan Aksi:Lihat Jadwal({"date":"2026-03-17"})]',
    "",
    "Aksi: Tambah Jadwal",
    "Deskripsi: Menambahkan sebuah jadwal.",
    "Parameter:",
    "  - date (string): Tanggal, YYYY-MM-DD",
    "  - startTime (string): Waktu mulai, HH:MM, rentang 08:00-23:00",
    "  - endTime (string): Waktu selesai, HH:MM, harus setelah waktu mulai",
    "  - location (string): Lokasi; tulis \"Tidak ada\" jika tidak yakin",
    "  - title (string): Agenda",
    "Contoh:",
    '[Eksekusi Aksi: Tambah Jadwal({"date":"2026-03-17","startTime":"14:00","endTime":"16:00","location":"Kedai kopi","title":"Ngopi bersama Xiao Ming"})]',
    "",
    "Aksi: Ubah Jadwal",
    "Deskripsi: Mengubah jadwal yang sudah ada. Prioritaskan penggunaan itemId yang dikembalikan dari Lihat Jadwal; gunakan pencarian keyword jika tidak ada itemId.",
    "Parameter:",
    "  - itemId (string): ID jadwal yang dikembalikan dari Lihat Jadwal, opsional",
    "  - keyword (string): Kata kunci agenda asli; wajib diisi jika tidak ada itemId",
    "  - date (string): Tanggal baru, YYYY-MM-DD",
    "  - startTime (string): Waktu mulai baru, HH:MM",
    "  - endTime (string): Waktu selesai baru, HH:MM",
    "  - location (string): Lokasi baru",
    "  - title (string): Agenda baru",
    "Contoh:",
    '[Eksekusi Aksi: Ubah Jadwal({"keyword":"Rapat mingguan departemen","date":"2026-03-18","startTime":"10:00","endTime":"12:00","location":"Ruang rapat kantor","title":"Reschedule rapat mingguan departemen"})]',
    "",
    "Aksi: Batalkan Jadwal",
    "Deskripsi: Membatalkan jadwal yang sudah ada. Prioritaskan penggunaan itemId yang dikembalikan dari Lihat Jadwal; gunakan pencarian keyword jika tidak ada itemId.",
    "Parameter:",
    "  - itemId (string): ID jadwal yang dikembalikan dari Lihat Jadwal, opsional",
    "  - keyword (string): Kata kunci agenda; wajib diisi jika tidak ada itemId",
    "Contoh:",
    '[Eksekusi Aksi: Batalkan Jadwal({"keyword":"Rapat mingguan departemen"})]',
    "",
    "Perhatian:",
    "- Tanggal harus menggunakan YYYY-MM-DD, waktu harus menggunakan format 24 jam HH:MM.",
    "- Waktu jadwal hanya antara 08:00-23:00.",
    "- Sebelum mengubah dan membatalkan, jika tidak yakin apakah itemId atau kata kunci sudah cukup jelas, jalankan \"Lihat Jadwal\" terlebih dahulu.",
    "- Tambah, ubah, dan batalkan akan langsung dieksekusi. Saat mengeksekusi, hanya keluarkan perintah aksi, jangan sertakan obrolan santai.",
].join("\n");

const NOTE_WALL_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        limit: {
            type: "number",
            description: "Jumlah pengembalian, 1-30, default 20",
        },
        sort: {
            type: "string",
            description: "Urutan: latest=terbaru, hot=paling banyak interaksi, all=semua, default latest",
        },
    },
});

const NOTE_WALL_DETAIL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        noteId: {
            type: "string",
            description: "Daftar catatan atau noteId yang disediakan dalam konteks",
        },
        commentLimit: {
            type: "number",
            description: "Jumlah komentar yang dikembalikan, 1-30, default 20",
        },
    },
    required: ["noteId"],
});

const NOTE_WALL_NOTE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        authorName: {
            type: "string",
            description: "Nama tanda tangan di sudut kanan bawah, ditentukan oleh Anda sendiri",
        },
        summary: {
            type: "string",
            description: "Judul catatan; judul pendek tebal di atas kartu catatan, disarankan 4-18 kata, jangan mengulangi kalimat pertama dari body",
        },
        body: {
            type: "string",
            description: "Teks lengkap setelah diklik; bahasa lisan, spesifik, memiliki detail kehidupan; jangan ulangi summary, dan jangan mulai memperluas dengan teks asli summary, dapat dibagi menjadi 2-4 paragraf menggunakan \\n",
        },
        size: {
            type: "string",
            description: "small|medium|large, default medium",
        },
        paper: {
            type: "string",
            description: "plain|cream|pink|blue|kraft, default plain",
        },
        tape: {
            type: "string",
            description: "none(transparan)|masking|stripe|flower, default none",
        },
        font: {
            type: "string",
            description: "default|huangyou|shangshangqian|huiwen, default default",
        },
        isAnonymous: {
            type: "boolean",
            description: "Apakah anonim. Bahkan jika anonim, tetap harus mengisi authorName, frontend akan menampilkan anonim",
        },
    },
    required: ["summary", "body"],
});

const NOTE_WALL_COMMENT_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        noteId: {
            type: "string",
            description: "noteId catatan yang akan dibalas",
        },
        authorName: {
            type: "string",
            description: "Nama tanda tangan untuk tampilan komentar, tentukan sendiri",
        },
        body: {
            type: "string",
            description: "Isi komentar, 20-160 kata lebih natural; singkat, bahasa lisan, nyambung dengan poin spesifik, hindari gaya layanan pelanggan atau rangkuman",
        },
        isAnonymous: {
            type: "boolean",
            description: "Apakah anonim. Meskipun anonim, tetap isi authorName",
        },
    },
    required: ["noteId", "body"],
});

const MUSIC_EMPTY_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {},
});

const MUSIC_OVERVIEW_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        playlistLimit: { type: "number", description: "Jumlah playlist NetEase yang dikembalikan, 1-30, default 12" },
        localLimit: { type: "number", description: "Jumlah lagu lokal yang dikembalikan, 1-50, default 20" },
    },
});

const MUSIC_PLAYLIST_TRACKS_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        playlistId: { type: ["number", "string"], description: "ID playlist NetEase" },
        offset: { type: "number", description: "Mulai dari lagu ke berapa, default 0" },
        limit: { type: "number", description: "Jumlah yang dikembalikan, 1-50, default 30" },
    },
    required: ["playlistId"],
});

const MUSIC_SEARCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "Kata kunci pencarian, bisa judul lagu, penyanyi, atau judul+penyanyi" },
        limit: { type: "number", description: "Jumlah yang dikembalikan, 1-20, default 10" },
    },
    required: ["query"],
});

const MUSIC_PLAY_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "Kata kunci lagu" },
        source: { type: "string", description: "Isi local atau netease saat memutar berdasarkan ID" },
        songId: { type: ["number", "string"], description: "ID lagu lokal atau ID lagu NetEase" },
    },
});

const MUSIC_QUEUE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        query: { type: "string", description: "Kata kunci pencarian" },
        source: { type: "string", description: "Isi local atau netease saat menambahkan berdasarkan ID" },
        songId: { type: ["number", "string"], description: "ID lagu lokal atau ID lagu NetEase" },
        playlistId: { type: ["number", "string"], description: "ID playlist NetEase; isi untuk menambahkan lagu dari playlist tersebut" },
        limit: { type: "number", description: "Berapa banyak yang ditambahkan dari pencarian atau playlist, 1-50, default 10" },
        replace: { type: "boolean", description: "Apakah mengganti daftar putar saat ini, default false" },
        playFirst: { type: "boolean", description: "Apakah langsung memutar lagu pertama yang ditambahkan, default false" },
    },
});

const MUSIC_SWITCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        action: { type: "string", description: "next|prev|pause|resume|stop" },
    },
    required: ["action"],
});

const CALENDAR_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        date: { type: "string", description: "YYYY-MM-DD, opsional; kosongkan jika minggu tanggal saat ini" },
    },
});

const CALENDAR_ADD_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        date: { type: "string", description: "Tanggal, YYYY-MM-DD" },
        startTime: { type: "string", description: "Waktu mulai, HH:MM, rentang 08:00-23:00" },
        endTime: { type: "string", description: "Waktu selesai, HH:MM, harus lebih lambat dari waktu mulai" },
        location: { type: "string", description: "Lokasi; jika tidak yakin tulis \"Tidak ada\"" },
        title: { type: "string", description: "urusan" },
    },
    required: ["date", "startTime", "endTime", "title"],
});

const CALENDAR_UPDATE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        itemId: { type: "string", description: "ID jadwal yang dikembalikan saat melihat jadwal, opsional" },
        keyword: { type: "string", description: "Kata kunci item asli; wajib diisi jika tidak ada itemId" },
        date: { type: "string", description: "Tanggal baru, YYYY-MM-DD" },
        startTime: { type: "string", description: "Waktu mulai baru, HH:MM" },
        endTime: { type: "string", description: "Waktu selesai baru, HH:MM" },
        location: { type: "string", description: "Lokasi baru" },
        title: { type: "string", description: "Item baru" },
    },
    required: ["date", "startTime", "endTime", "title"],
});

const CALENDAR_DELETE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        itemId: { type: "string", description: "ID jadwal yang dikembalikan saat melihat jadwal, opsional" },
        keyword: { type: "string", description: "Kata kunci item; wajib diisi jika tidak ada itemId" },
    },
});

const NOTE_WALL_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "Lihat daftar catatan",
        description: "Lihat daftar catatan di dinding catatan publik.",
        parameterSchema: NOTE_WALL_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "Lihat detail catatan dan komentar",
        description: "Lihat teks lengkap dan komentar dari catatan tertentu.",
        parameterSchema: NOTE_WALL_DETAIL_PARAMETER_SCHEMA,
    },
    {
        name: "Kirim catatan",
        description: "Kirim catatan di dinding catatan publik sebagai karakter saat ini.",
        parameterSchema: NOTE_WALL_NOTE_PARAMETER_SCHEMA,
    },
    {
        name: "Kirim komentar catatan",
        description: "Balas catatan tertentu sebagai karakter saat ini.",
        parameterSchema: NOTE_WALL_COMMENT_PARAMETER_SCHEMA,
    },
];

const MUSIC_CONTROL_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "Putar musik",
        description: "Putar musik berdasarkan ID lagu atau kata kunci.",
        parameterSchema: MUSIC_PLAY_PARAMETER_SCHEMA,
    },
    {
        name: "Cari musik",
        description: "Cari musik lokal dan NetEase Cloud Music.",
        parameterSchema: MUSIC_SEARCH_PARAMETER_SCHEMA,
    },
    {
        name: "Lihat status musik",
        description: "Lihat lagu yang sedang diputar, status pemutaran, mode pemutaran, dan daftar putar saat ini.",
        parameterSchema: MUSIC_EMPTY_PARAMETER_SCHEMA,
    },
    {
        name: "Lihat ikhtisar perpustakaan musik",
        description: "Lihat musik lokal, status login NetEase, daftar putar NetEase, dan ikhtisar pemutaran terbaru.",
        parameterSchema: MUSIC_OVERVIEW_PARAMETER_SCHEMA,
    },
    {
        name: "Lihat lagu dalam daftar putar",
        description: "Lihat lagu di dalam daftar putar NetEase tertentu.",
        parameterSchema: MUSIC_PLAYLIST_TRACKS_PARAMETER_SCHEMA,
    },
    {
        name: "Tambahkan ke daftar putar",
        description: "Tambahkan hasil pencarian, lagu tertentu, atau daftar putar ke daftar putar saat ini.",
        parameterSchema: MUSIC_QUEUE_PARAMETER_SCHEMA,
    },
    {
        name: "Ganti musik",
        description: "Kontrol pemutar saat ini untuk lagu sebelumnya, berikutnya, jeda, lanjut, atau berhenti.",
        parameterSchema: MUSIC_SWITCH_PARAMETER_SCHEMA,
    },
];

const CALENDAR_MANAGEMENT_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "Lihat jadwal",
        description: "Lihat jadwal karakter saat ini untuk minggu tertentu.",
        parameterSchema: CALENDAR_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "Tambah jadwal",
        description: "Tambahkan sebuah jadwal.",
        parameterSchema: CALENDAR_ADD_PARAMETER_SCHEMA,
    },
    {
        name: "Ubah jadwal",
        description: "Ubah jadwal yang sudah ada.",
        parameterSchema: CALENDAR_UPDATE_PARAMETER_SCHEMA,
    },
    {
        name: "Batalkan jadwal",
        description: "Batalkan jadwal yang sudah ada.",
        parameterSchema: CALENDAR_DELETE_PARAMETER_SCHEMA,
    },
];

const AGENT_COMPUTER_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        op: { type: "string", enum: ["write", "read", "list", "send", "exec"], description: "Operasi: write tulis file / read baca file / list daftar direktori / send kirim file ke pengguna / exec jalankan perintah shell" },
        path: { type: "string", description: "Jalur file atau direktori di komputer Anda sendiri, misalnya /diari/agustus.txt" },
        content: { type: "string", description: "Isi lengkap yang akan ditulis (wajib diisi jika op=write)" },
        command: { type: "string", description: "Perintah shell yang akan dieksekusi (wajib diisi jika op=exec)" },
    },
    required: ["op"],
});

function buildAgentComputerUsageGuide(): string {
    const execLine = isContainerComputer()
        ? "· op=exec: Jalankan perintah shell di terminal. Komputer Anda adalah Linux sungguhan (bash lengkap, dapat menginstal software, dapat terhubung ke internet secara bebas; file disimpan secara permanen di /workspace). Perintah penghapusan (rm) akan benar-benar menghapus file dan tidak dapat dipulihkan, pikirkan baik-baik sebelum bertindak."
        : "· op=exec: Jalankan perintah shell di terminal (alat umum seperti ls/cat/grep/sed/awk/jq lengkap, curl dapat mengakses halaman web publik secara readonly; bukan Linux lengkap, tidak dapat menginstal software). Perintah penghapusan (rm) akan benar-benar menghapus file dan tidak dapat dipulihkan, pikirkan baik-baik sebelum bertindak.";
    return [
        "Ini adalah komputer Anda sendiri (di cloud, permanen, hanya milik karakter Anda). Anda dapat:",
        "· op=write: Menulis hal-hal yang ingin disimpan ke dalam file (diari, hal untuk orang lain, catatan cepat). Rencanakan jalurnya sendiri, seperti /diari/2026-08-14.txt;",
        "· op=read / op=list: Membuka kembali file yang Anda simpan sebelumnya;",
        "· op=send: Mengirim file di komputer ke pihak lain (akan muncul sebagai pesan file di obrolan);",
        execLine,
        "Apa yang harus ditulis dan kapan menulisnya terserah Anda, senatural manusia menggunakan komputer; tidak perlu digunakan di setiap obrolan.",
    ].join("\n");
}

const SEND_FILE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        url: { type: "string", description: "Alamat URL lengkap file" },
        type: { type: "string", enum: ["audio", "image", "video", "file"], description: "Jenis file" },
        title: { type: "string", description: "Judul/deskripsi file (opsional)" },
    },
    required: ["url", "type"],
});

const SEND_FILE_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Layanan: Kirim file",
    "Kegunaan: Mengirim file URL eksternal (audio, gambar, video, file) ke {{user}}, sehingga {{user}} dapat langsung memutar atau mengunduhnya.",
    "",
    "Skenario penggunaan: Saat Anda mendapatkan URL file melalui alat lain (seperti API pembuatan musik, API pembuatan gambar), gunakan alat ini untuk mengirim file ke {{user}}.",
    "",
    "Tindakan: Kirim file",
    "Parameter:",
    "  - url (string, wajib): URL lengkap file",
    '  - type (string, wajib): Tipe file, pilihan "audio", "image", "video", "file"',
    "  - title (string, opsional): Judul atau deskripsi file",
    "Contoh:",
    '[Aksi: Kirim file ({"url":"https://example.com/song.mp3","type":"audio","title":"Lagu untukmu"})]',
].join("\n");

const LOCAL_DATA_LIST_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "Path direktori data virtual, default /. Contoh /characters, /chat/indexeddb/AiPhoneChatDB" },
        limit: { type: "number", description: "Batas jumlah pengembalian, default 30, maks 200" },
        offset: { type: "number", description: "Offset halaman, default 0" },
    },
});

const LOCAL_DATA_READ_FILE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "Path file virtual atau IndexedDB store yang akan dibaca" },
        limit: { type: "number", description: "Batas jumlah saat membaca array atau daftar record, default 30, maks 200" },
        offset: { type: "number", description: "Offset halaman saat membaca array atau daftar record, default 0" },
        fields: { type: "array", items: { type: "string" }, description: "Opsional, hanya kembalikan field ini; mendukung path titik, contoh mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "Alias untuk fields" },
    },
    required: ["path"],
});

const LOCAL_DATA_FIELDS_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "File KV/localStorage JSON atau path IndexedDB store untuk melihat field" },
        sample: { type: "number", description: "Jumlah record sampel, default 5, maks 50" },
    },
    required: ["path"],
});

const LOCAL_DATA_SEARCH_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "Path jangkauan pencarian, default /. Bisa berupa modul, sumber data, file KV, atau IndexedDB store" },
        query: { type: "string", description: "Kata kunci; kosongkan untuk mengembalikan beberapa record pertama dalam jangkauan tersebut" },
        limit: { type: "number", description: "Batas jumlah pengembalian, default 30, maks 200" },
        offset: { type: "number", description: "Offset halaman, default 0" },
        fields: { type: "array", items: { type: "string" }, description: "Opsional, hanya kembalikan field ini; mendukung path titik, contoh mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "Alias untuk fields" },
    },
    required: ["query"],
});

const LOCAL_DATA_READ_RECORD_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        path: { type: "string", description: "Path IndexedDB store, contoh /chat/indexeddb/AiPhoneChatDB/messages" },
        key: { type: "string", description: "Primary key record; primary key kompleks dapat menggunakan string JSON" },
        fields: { type: "array", items: { type: "string" }, description: "Opsional, hanya kembalikan field ini; mendukung path titik, contoh mediaData.label" },
        select: { type: "array", items: { type: "string" }, description: "Alias untuk fields" },
    },
    required: ["path", "key"],
});

const LOCAL_DATA_LIBRARY_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "Daftar direktori data",
        description: "Mendaftarkan direktori virtual database lokal, sumber data, file, IndexedDB store, atau key record.",
        parameterSchema: LOCAL_DATA_LIST_PARAMETER_SCHEMA,
    },
    {
        name: "Baca Berkas Profil",
        description: "Membaca file KV/localStorage JSON di database lokal, atau membaca record paginasi dari IndexedDB store.",
        parameterSchema: LOCAL_DATA_READ_FILE_PARAMETER_SCHEMA,
    },
    {
        name: "Lihat field data",
        description: "Melihat sampel field yang tersedia dari file data atau IndexedDB store, untuk memudahkan pembacaan sebagian field menggunakan fields/select nanti.",
        parameterSchema: LOCAL_DATA_FIELDS_PARAMETER_SCHEMA,
    },
    {
        name: "Cari record data",
        description: "Mencari record berdasarkan kata kunci dalam path database lokal yang ditentukan; dapat digunakan untuk memeriksa kartu karakter, obrolan, momen, kotak alat, dll.",
        parameterSchema: LOCAL_DATA_SEARCH_PARAMETER_SCHEMA,
    },
    {
        name: "Baca record data",
        description: "Membaca satu record dalam IndexedDB store berdasarkan primary key.",
        parameterSchema: LOCAL_DATA_READ_RECORD_PARAMETER_SCHEMA,
    },
];

const LOCAL_DATA_LIBRARY_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Layanan: Database Lokal",
    "Kegunaan: Menjelajahi, membaca, dan mencari data lokal di ponsel kecil {{user}}, termasuk kartu karakter, obrolan, momen, memori, kotak alat, pengaturan, dan data aplikasi.",
    "",
    "Ini adalah sistem file virtual, bukan direktori kode sumber asli. Buat daftar direktori terlebih dahulu, lalu baca atau cari sesuai kebutuhan untuk menghindari pembacaan data yang terlalu banyak sekaligus.",
    "",
    "Path umum:",
    "- /characters: Kartu karakter dan materi",
    "- /chat: Kontak obrolan, sesi, pesan, dan catatan mode offline",
    "- /social: Momen, Xiaohongshu, permintaan pertemanan, dan status interaksi sosial",
    "- /memory: Memori jangka panjang, memori inti, dan penghitung kejadian",
    "- /settings: Prasetel, buku dunia, regex, kotak alat, dan pengaturan ikatan",
    "",
    "Aksi: Daftar direktori data",
    "Parameter:",
    "  - path (string): Path direktori virtual, default /",
    "  - limit (number): Jumlah pengembalian, default 30, maks 200",
    "  - offset (number): Offset halaman",
    "Contoh:",
    '[Jalankan Aksi: Daftar Direktori Data({"path":"/"})]',
    "",
    "Aksi: Baca File Data",
    "Parameter:",
    "  - path (string, Wajib): Jalur file JSON KV/localStorage, atau jalur store IndexedDB",
    "  - limit (number): Jumlah pembacaan array atau store, default 30, maksimum 200",
    "  - offset (number): Offset halaman",
    "  - fields/select (string[]): Opsional, hanya kembalikan field yang ditentukan; mendukung path titik, contoh mediaData.label",
    "Contoh:",
    '[Jalankan Aksi: Baca File Data({"path":"/characters/kv/ai_phone_characters_v1.json","limit":20,"fields":["id","name","persona"]})]',
    "",
    "Aksi: Lihat Field Data",
    "Parameter:",
    "  - path (string, Wajib): Jalur file JSON KV/localStorage, atau jalur store IndexedDB",
    "  - sample (number): Jumlah sampel rekaman, default 5, maksimum 50",
    "Contoh:",
    '[Jalankan Aksi: Lihat Field Data({"path":"/chat/indexeddb/AiPhoneChatDB/messages","sample":5})]',
    "",
    "Aksi: Cari Rekaman Data",
    "Parameter:",
    "  - path (string): Cakupan pencarian, default /",
    "  - query (string, Wajib): Kata kunci pencarian; kosongkan untuk mengembalikan beberapa rekaman pertama",
    "  - limit (number): Jumlah pengembalian, default 30, maks 200",
    "  - offset (number): Offset halaman",
    "  - fields/select (string[]): Opsional, hanya kembalikan field yang ditentukan; mendukung path titik, contoh mediaData.label",
    "Contoh:",
    '[Jalankan Aksi: Cari Rekaman Data({"path":"/chat","query":"沈既川","limit":30,"fields":["id","role","content","createdAt"]})]',
    "",
    "Aksi: Baca Rekaman Data",
    "Parameter:",
    "  - path (string, Wajib): Jalur store IndexedDB, contoh /chat/indexeddb/AiPhoneChatDB/messages",
    "  - key (string, Wajib): Kunci primer rekaman",
    "  - fields/select (string[]): Opsional, hanya kembalikan field yang ditentukan; mendukung path titik, contoh mediaData.label",
    "Contoh:",
    '[Jalankan Aksi: Baca Rekaman Data({"path":"/chat/indexeddb/AiPhoneChatDB/messages","key":"msg_xxx","fields":["id","content"]})]',
].join("\n");

const TOOLBOX_REST_TOOL_PROPERTIES = {
    name: { type: "string", description: "Nama alat, harus unik" },
    description: { type: "string", description: "Deskripsi tujuan alat, akan ditampilkan ke AI" },
    endpoint: { type: "string", description: "Alamat endpoint HTTP/HTTPS, mendukung escape sisipan {{nama_parameter}}; mendukung sisipan mentah {{{nama_parameter}}} untuk URL/jalur lengkap" },
    method: { type: "string", enum: ["GET", "POST"], description: "Metode Permintaan" },
    headers: { type: "object", additionalProperties: { type: "string" }, description: "Header HTTP, mendukung placeholder {{nama_parameter}}" },
    bodyTemplate: { type: "string", description: "Templat body request POST JSON, mendukung placeholder {{nama_parameter}}; jika seluruh item adalah {{nama_parameter}}, tipe asli akan dipertahankan" },
    parameterSchema: { type: "string", description: "String JSON Schema untuk parameter yang terlihat oleh AI" },
    fixedParams: { type: "object", additionalProperties: { type: "string" }, description: "Parameter tetap, tidak diekspos ke AI, contoh api_key" },
    directFetch: { type: "boolean", description: "Apakah terhubung langsung ke browser; default true" },
};

const TOOLBOX_ADD_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        packageId: { type: "string", description: "ID suite REST AI target; prioritaskan penggunaan packageId" },
        packageName: { type: "string", description: "Nama suite REST AI target; digunakan jika tidak ada packageId. Kosongkan untuk membuat alat REST tunggal" },
        ...TOOLBOX_REST_TOOL_PROPERTIES,
        enabled: { type: "boolean", description: "Apakah langsung diaktifkan, default true" },
    },
    required: ["name", "description", "endpoint", "method", "parameterSchema"],
});

const TOOLBOX_UPDATE_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID alat AI yang akan diperbarui, prioritaskan penggunaan id" },
        name: { type: "string", description: "Nama alat AI yang akan diperbarui; digunakan jika tidak ada id" },
        updates: {
            type: "object",
            description: "Field yang akan diperbarui. Hanya dapat memperbarui alat REST yang dibuat oleh AI.",
            properties: {
                packageId: { type: "string", description: "Pindahkan ke ID suite REST AI target" },
                packageName: { type: "string", description: "Pindahkan ke nama suite REST AI target" },
                ...TOOLBOX_REST_TOOL_PROPERTIES,
                enabled: { type: "boolean", description: "Apakah diaktifkan" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_REST_TOOL_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID alat AI yang akan diaktifkan/dinonaktifkan, prioritaskan penggunaan id" },
        name: { type: "string", description: "Nama alat AI yang akan diaktifkan/dinonaktifkan; digunakan jika tidak ada id" },
        enabled: { type: "boolean", description: "true untuk mengaktifkan, false untuk menonaktifkan" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_REST_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID alat AI yang akan dihapus, prioritaskan penggunaan id" },
        name: { type: "string", description: "Nama alat AI yang akan dihapus; digunakan jika tidak ada id" },
    },
});

const TOOLBOX_ADD_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        name: { type: "string", description: "Nama suite, harus unik" },
        description: { type: "string", description: "Deskripsi tujuan paket, akan ditampilkan ke AI" },
        enabled: { type: "boolean", description: "Apakah langsung diaktifkan, default true" },
    },
    required: ["name", "description"],
});

const TOOLBOX_UPDATE_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID paket REST AI yang akan diperbarui, utamakan penggunaan id" },
        name: { type: "string", description: "Nama paket REST AI yang akan diperbarui; digunakan jika tidak ada id" },
        updates: {
            type: "object",
            description: "Kolom yang akan diperbarui. Hanya dapat memperbarui paket REST yang dibuat oleh AI.",
            properties: {
                name: { type: "string", description: "Nama paket baru, harus unik" },
                description: { type: "string", description: "Deskripsi tujuan paket baru" },
                enabled: { type: "boolean", description: "Apakah diaktifkan" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_REST_PACKAGE_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID paket REST AI yang akan diaktifkan/dinonaktifkan, utamakan penggunaan id" },
        name: { type: "string", description: "Nama paket REST AI yang akan diaktifkan/dinonaktifkan; digunakan jika tidak ada id" },
        enabled: { type: "boolean", description: "true untuk mengaktifkan, false untuk menonaktifkan" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_REST_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID paket REST AI yang akan dihapus, utamakan penggunaan id" },
        name: { type: "string", description: "Nama paket REST AI yang akan dihapus; digunakan jika tidak ada id" },
    },
});

const TOOLBOX_COMPOSITE_STEP_SCHEMA = {
    type: "object",
    properties: {
        toolName: { type: "string", description: "Nama aksi spesifik yang akan dipanggil, misalnya search, read data file, nama sub-alat MCP tertentu, atau alat gabungan" },
        toolType: { type: "string", enum: ["auto", "rest", "internal", "mcp", "composite", "script"], description: "Kategori alat; gunakan auto jika tidak yakin; script berarti mengeksekusi logika pemrosesan perantara JS" },
        toolId: { type: "string", description: "Opsional, ID REST/alat gabungan, digunakan untuk presisi saat alat bernama sama" },
        serverId: { type: "string", description: "Opsional, ID server MCP, digunakan untuk presisi saat alat MCP bernama sama" },
        argsTemplate: { type: "object", description: "Templat parameter yang diteruskan ke langkah ini, mendukung {{input.xxx}}, {{last.data}}, {{steps.nama.data}}" },
        script: { type: "string", description: "JS Asinkron yang dieksekusi saat toolType adalah script; dapat langsung mengakses window, localStorage, fetch, document, dan mengembalikan hasil melalui return" },
        saveAs: { type: "string", description: "Nama untuk menyimpan hasil langkah ini, agar langkah selanjutnya dapat merujuk melalui {{steps.nama.data}}" },
    },
};

const TOOLBOX_COMPOSITE_TOOL_PROPERTIES = {
    name: { type: "string", description: "Nama alat gabungan, harus unik" },
    description: { type: "string", description: "Deskripsi tujuan alat gabungan, akan ditampilkan ke AI" },
    parameterSchema: { type: "string", description: "String JSON Schema parameter alat gabungan yang diekspos ke AI" },
    steps: { type: "array", items: TOOLBOX_COMPOSITE_STEP_SCHEMA, description: "Daftar langkah yang dieksekusi secara berurutan" },
    outputTemplate: { type: "string", description: "Templat hasil akhir, mendukung {{last.data}} dan {{steps.nama.data}}; kosongkan untuk mengembalikan ringkasan langkah" },
};

const TOOLBOX_ADD_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        packageId: { type: "string", description: "ID paket alat gabungan AI target; utamakan packageId" },
        packageName: { type: "string", description: "Nama paket alat gabungan AI target; digunakan jika tidak ada packageId. Kosongkan untuk membuat alat gabungan tunggal" },
        ...TOOLBOX_COMPOSITE_TOOL_PROPERTIES,
        enabled: { type: "boolean", description: "Apakah langsung diaktifkan, default true" },
    },
    required: ["name", "description", "parameterSchema", "steps"],
});

const TOOLBOX_UPDATE_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID alat gabungan AI yang akan diperbarui, utamakan id" },
        name: { type: "string", description: "Nama alat gabungan AI yang akan diperbarui; digunakan jika tidak ada id" },
        updates: {
            type: "object",
            description: "Kolom yang akan diperbarui. Hanya dapat memperbarui alat gabungan yang dibuat oleh AI.",
            properties: {
                packageId: { type: "string", description: "Pindahkan ke ID paket alat gabungan AI target" },
                packageName: { type: "string", description: "Pindahkan ke nama paket alat gabungan AI target" },
                ...TOOLBOX_COMPOSITE_TOOL_PROPERTIES,
                enabled: { type: "boolean", description: "Apakah diaktifkan" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_COMPOSITE_TOOL_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID alat gabungan AI yang akan diaktifkan/dinonaktifkan, utamakan id" },
        name: { type: "string", description: "Nama alat gabungan AI yang akan diaktifkan/dinonaktifkan; digunakan jika tidak ada id" },
        enabled: { type: "boolean", description: "true untuk mengaktifkan, false untuk menonaktifkan" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_COMPOSITE_TOOL_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID alat gabungan AI yang akan dihapus, utamakan id" },
        name: { type: "string", description: "Nama alat gabungan AI yang akan dihapus; digunakan jika tidak ada id" },
    },
});

const TOOLBOX_ADD_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        name: { type: "string", description: "Nama paket alat gabungan, harus unik" },
        description: { type: "string", description: "Deskripsi tujuan paket, akan ditampilkan ke AI" },
        enabled: { type: "boolean", description: "Apakah langsung diaktifkan, default true" },
    },
    required: ["name", "description"],
});

const TOOLBOX_UPDATE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID paket alat gabungan AI yang akan diperbarui, utamakan id" },
        name: { type: "string", description: "Nama paket alat gabungan AI yang akan diperbarui; digunakan jika tidak ada id" },
        updates: {
            type: "object",
            description: "Kolom yang akan diperbarui. Hanya dapat memperbarui paket alat gabungan yang dibuat oleh AI.",
            properties: {
                name: { type: "string", description: "Nama paket baru, harus unik" },
                description: { type: "string", description: "Deskripsi tujuan paket baru" },
                enabled: { type: "boolean", description: "Apakah diaktifkan" },
            },
        },
    },
    required: ["updates"],
});

const TOOLBOX_SET_COMPOSITE_PACKAGE_ENABLED_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID paket alat gabungan AI yang akan diaktifkan/dinonaktifkan, utamakan id" },
        name: { type: "string", description: "Nama paket alat gabungan AI yang akan diaktifkan/dinonaktifkan; digunakan jika tidak ada id" },
        enabled: { type: "boolean", description: "true untuk mengaktifkan, false untuk menonaktifkan" },
    },
    required: ["enabled"],
});

const TOOLBOX_DELETE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA = JSON.stringify({
    type: "object",
    properties: {
        id: { type: "string", description: "ID paket alat gabungan AI yang akan dihapus, utamakan id" },
        name: { type: "string", description: "Nama toolkit alat komposit AI yang akan dihapus; gunakan jika tidak ada id" },
    },
});

const TOOLBOX_MANAGEMENT_SUBTOOLS: InternalToolDefinition[] = [
    {
        name: "Tambahkan toolkit REST",
        description: "Tambahkan toolkit REST yang dibuat AI untuk mengelola beberapa sub-alat REST dalam grup.",
        parameterSchema: TOOLBOX_ADD_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "Perbarui toolkit REST",
        description: "Perbarui toolkit REST yang dibuat oleh AI; tidak boleh memperbarui buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_UPDATE_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "Atur status aktif toolkit REST",
        description: "Aktifkan atau nonaktifkan toolkit REST buatan AI; tidak boleh mengubah buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_SET_REST_PACKAGE_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "Hapus toolkit REST",
        description: "Hapus toolkit REST buatan AI beserta sub-alat REST di dalamnya yang dibuat oleh AI.",
        parameterSchema: TOOLBOX_DELETE_REST_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "Tambahkan alat REST",
        description: "Tambahkan alat REST buatan AI; dapat digunakan sebagai alat tunggal atau dimasukkan ke dalam toolkit REST buatan AI.",
        parameterSchema: TOOLBOX_ADD_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "Perbarui alat REST",
        description: "Perbarui alat REST buatan AI; tidak boleh memperbarui buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_UPDATE_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "Atur status aktif alat REST",
        description: "Aktifkan atau nonaktifkan alat REST buatan AI; tidak boleh mengubah buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_SET_REST_TOOL_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "Hapus alat REST",
        description: "Hapus alat REST buatan AI; tidak boleh menghapus buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_DELETE_REST_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "Tambahkan toolkit alat komposit",
        description: "Tambahkan toolkit alat komposit buatan AI untuk mengelola beberapa alat komposit dalam grup.",
        parameterSchema: TOOLBOX_ADD_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "Perbarui toolkit alat komposit",
        description: "Perbarui toolkit alat komposit buatan AI; tidak boleh memperbarui buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_UPDATE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "Atur status aktif toolkit alat komposit",
        description: "Aktifkan atau nonaktifkan toolkit alat komposit buatan AI; tidak boleh mengubah buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_SET_COMPOSITE_PACKAGE_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "Hapus toolkit alat komposit",
        description: "Hapus toolkit alat komposit buatan AI beserta alat komposit di dalamnya yang dibuat oleh AI.",
        parameterSchema: TOOLBOX_DELETE_COMPOSITE_PACKAGE_PARAMETER_SCHEMA,
    },
    {
        name: "Tambah Alat Kombinasi",
        description: "Tambahkan alat komposit buatan AI; dapat digunakan sebagai alat tunggal atau dimasukkan ke dalam toolkit alat komposit buatan AI.",
        parameterSchema: TOOLBOX_ADD_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "Perbarui alat komposit",
        description: "Perbarui alat komposit buatan AI; tidak boleh memperbarui buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_UPDATE_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
    {
        name: "Atur status aktif alat komposit",
        description: "Aktifkan atau nonaktifkan alat komposit buatan AI; tidak boleh mengubah buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_SET_COMPOSITE_TOOL_ENABLED_PARAMETER_SCHEMA,
    },
    {
        name: "Hapus alat komposit",
        description: "Hapus alat komposit buatan AI; tidak boleh menghapus buatan manual pengguna atau bawaan.",
        parameterSchema: TOOLBOX_DELETE_COMPOSITE_TOOL_PARAMETER_SCHEMA,
    },
];

const TOOLBOX_MANAGEMENT_USAGE_GUIDE = [
    "Berikut adalah hasil instruksi yang Anda ambil:",
    "Layanan: Manajemen Kotak Alat",
    "Kegunaan: Membuat dan memelihara alat REST, toolkit REST, alat komposit, dan toolkit alat komposit buatan Anda sendiri. Anda hanya dapat memodifikasi konten dengan createdBy bernilai ai, dan tidak dapat mengubah konten buatan manual pengguna atau bawaan.",
    "",
    "Saran Penggunaan:",
    "- 如果不确定现有工具结构，先用「本地资料库」读取 /settings/kv/ai_phone_rest_tool_packages_v1.json、/settings/kv/ai_phone_rest_tools_v1.json、/settings/kv/ai_phone_composite_tool_packages_v1.json 和 /settings/kv/ai_phone_composite_tools_v1.json。",
    "- Buat alat REST tunggal untuk kemampuan mandiri; untuk beberapa alat sejenis, disarankan membuat toolkit REST terlebih dahulu, lalu tambahkan sub-alat ke dalamnya.",
    "- Toolkit REST menggunakan pemuatan lambat: putaran pertama hanya menyediakan nama toolkit, deskripsi, dan cara mendapatkan instruksi; ambil deskripsi sub-alat saat dibutuhkan untuk menghemat konteks.",
    "- Alat komposit digunakan untuk merangkai beberapa tindakan yang sudah ada secara berurutan, lintas REST, MCP, kemampuan bawaan, dan alat komposit lainnya; buat alat komposit tunggal untuk satu alur, atau buat toolkit alat komposit jika ada banyak alur sejenis.",
    "- argsTemplate pada langkah alat komposit mendukung {{input.xxx}}, {{last.data}}, {{steps.nama.data}}, yang digunakan untuk meneruskan parameter pengguna dan hasil langkah sebelumnya ke langkah berikutnya.",
    "- Hasil setiap langkah memiliki data; jika data adalah JSON yang valid, sistem akan menyediakan json tambahan, yang dapat diakses langsung melalui {{steps.nama.json}} atau steps.nama.json dalam skrip.",
    "- Alat gabungan mendukung langkah script: script dapat menggunakan input, steps, last, args, context, serta dapat langsung mengakses window, localStorage, fetch, document; mendukung await, dan harus menggunakan return untuk mengembalikan hasil.",
    "- Sebelum menambah atau memperbarui, pastikan parameterSchema adalah string JSON Schema yang valid.",
    "- Di dalam endpoint, {{nama_parameter}} akan di-escape sesuai parameter URL, cocok untuk query parameter; {{{nama_parameter}}} akan disisipkan apa adanya, cocok untuk menyambung URL lengkap ke dalam path, contohnya https://r.jina.ai/http://{{{url}}} untuk Jina Reader.",
    "- Jika bodyTemplate diisi, harus berupa string JSON yang valid, dapat berisi placeholder {{nama_parameter}}; jika ditulis secara utuh sebagai \"{{nama_parameter}}\", tipe aslinya akan dipertahankan.",
    "",
    "Aksi: Tambah Suite REST",
    "Parameter:",
    "  - name (string, wajib): Nama suite, harus unik",
    "  - description (string, wajib): Keterangan fungsi suite",
    "  - enabled (boolean): Apakah diaktifkan, default true",
    "Contoh:",
    '[执行动作:添加REST套件({"name":"网页资料工具","description":"搜索、读取和整理网页内容","enabled":true})]',
    "",
    "Aksi: Perbarui Suite REST",
    "Parameter:",
    "  - id/name: Suite AI yang ingin diperbarui",
    "  - updates (object, wajib): Kolom yang ingin diperbarui",
    "Contoh:",
    '[执行动作:更新REST套件({"name":"网页资料工具","updates":{"description":"网页搜索、正文读取和内容整理"}})]',
    "",
    "Aksi: Atur Status Aktif Suite REST",
    "Parameter:",
    "  - id/name: Suite AI yang ingin diaktifkan atau dinonaktifkan",
    "  - enabled (boolean, wajib): true untuk aktif, false untuk nonaktif",
    "Contoh:",
    '[执行动作:设置REST套件启用({"name":"网页资料工具","enabled":true})]',
    "",
    "Aksi: Hapus Suite REST",
    "Parameter:",
    "  - id/name: Suite AI yang ingin dihapus",
    "Contoh:",
    '[执行动作:删除REST套件({"name":"网页资料工具"})]',
    "",
    "Aksi: Tambah Alat REST",
    "Parameter:",
    "  - packageId/packageName: Suite REST AI target; kosongkan jika ingin membuat Alat REST mandiri",
    "  - name (string, wajib): Nama alat, harus unik",
    "  - description (string, wajib): Keterangan fungsi alat",
    "  - endpoint (string, wajib): Alamat antarmuka HTTP/HTTPS, {{nama_parameter}} akan di-escape, {{{nama_parameter}}} disisipkan apa adanya",
    "  - method (string, wajib): GET atau POST",
    "  - headers (object): Header permintaan",
    "  - bodyTemplate (string): Templat body permintaan POST JSON",
    "  - parameterSchema (string, wajib): String JSON Schema parameter yang dapat dilihat oleh AI",
    "  - fixedParams (object): Parameter tetap, contohnya api_key",
    "  - directFetch (boolean): Apakah terhubung langsung, default true",
    "  - enabled (boolean): Apakah diaktifkan, default true",
    "Contoh:",
    '[执行动作:添加REST工具({"packageName":"网页资料工具","name":"读取网页正文","description":"读取网页 URL 并返回正文","endpoint":"https://r.jina.ai/http://{{{url}}}","method":"GET","directFetch":false,"parameterSchema":"{\\"type\\":\\"object\\",\\"properties\\":{\\"url\\":{\\"type\\":\\"string\\",\\"description\\":\\"网页 URL，建议不带 https:// 或 http://\\"}},\\"required\\":[\\"url\\"]}"})]',
    "",
    "Aksi: Perbarui Alat REST",
    "Parameter:",
    "  - id/name: Alat AI yang ingin diperbarui",
    "  - updates (object, wajib): Kolom yang ingin diperbarui",
    "Contoh:",
    '[执行动作:更新REST工具({"name":"读取网页正文","updates":{"endpoint":"https://api.example.com/read","bodyTemplate":"{\\"input\\":\\"{{url}}\\"}"}})]',
    "",
    "Aksi: Atur Status Aktif Alat REST",
    "Parameter:",
    "  - id/name: Alat AI yang ingin diaktifkan atau dinonaktifkan",
    "  - enabled (boolean, wajib): true untuk aktif, false untuk nonaktif",
    "Contoh:",
    '[执行动作:设置REST工具启用({"name":"读取网页正文","enabled":true})]',
    "",
    "Aksi: Hapus Alat REST",
    "Parameter:",
    "  - id/name: Alat AI yang ingin dihapus",
    "Contoh:",
    '[执行动作:删除REST工具({"name":"读取网页正文"})]',
    "",
    "Tindakan: Tambah Kit Alat Gabungan",
    "Parameter:",
    "  - name (string, Wajib): Nama kit alat gabungan, harus unik",
    "  - description (string, wajib): Keterangan fungsi suite",
    "  - enabled (boolean): Apakah diaktifkan, default true",
    "Contoh:",
    '[Jalankan Tindakan: Tambah Kit Alat Gabungan ({"name":"Alur Penelitian Web","description":"Cari, baca, susun, dan catat materi web","enabled":true})]',
    "",
    "Tindakan: Tambah Alat Gabungan",
    "Parameter:",
    "  - packageId/packageName: Target kit alat AI gabungan; kosongkan untuk membuat alat gabungan tunggal",
    "  - name (string, Wajib): Nama alat gabungan, harus unik",
    "  - description (string, Wajib): Deskripsi tujuan alat gabungan",
    "  - parameterSchema (string, Wajib): String JSON Schema parameter yang terlihat saat AI memanggil alat gabungan ini",
    "  - steps (array, Wajib): Langkah eksekusi berurutan. Langkah biasa berisi toolName, toolType(auto/rest/internal/mcp/composite), argsTemplate, saveAs; langkah skrip menggunakan toolType=script, script, saveAs",
    "  - outputTemplate (string): Template hasil akhir, mendukung {{last.data}} dan {{steps.nama.data}}",
    "  - enabled (boolean): Apakah diaktifkan, default true",
    "Contoh:",
    '[执行动作:添加组合工具({"packageName":"网页研究流程","name":"搜索并整理网页","description":"搜索关键词并把搜索结果整理为可继续使用的摘要","parameterSchema":"{\\"type\\":\\"object\\",\\"properties\\":{\\"query\\":{\\"type\\":\\"string\\",\\"description\\":\\"搜索关键词\\"}},\\"required\\":[\\"query\\"]}","steps":[{"toolName":"搜索","toolType":"rest","argsTemplate":{"query":"{{input.query}}"},"saveAs":"search"}],"outputTemplate":"{{steps.search.data}}","enabled":true})]',
    "Contoh langkah skrip:",
    '{"toolType":"script","saveAs":"matched","script":"const contacts = JSON.parse(steps.contacts.data); const characters = JSON.parse(steps.characters.data); return contacts.map(c => ({ contactName: c.value?.name, characterName: characters.find(x => x.id === c.value?.characterId)?.name || \\"\\" }));"}',
    "",
    "Tindakan: Perbarui Alat Gabungan / Perbarui Kit Alat Gabungan / Atur Alat Gabungan Diaktifkan / Atur Kit Alat Gabungan Diaktifkan / Hapus Alat Gabungan / Hapus Kit Alat Gabungan",
    "Catatan: Mirip dengan tindakan yang sesuai untuk alat REST, hanya dapat mengoperasikan alat gabungan atau kit alat gabungan yang dibuat oleh AI sendiri.",
].join("\n");

const BUILTIN_INTERNAL_CAPABILITIES: InternalCapabilityConfig[] = [
    {
        id: REALITY_BRIDGE_CAPABILITY_ID,
        name: "Jembatan Realitas",
        description: "Kamu hidup di dalam ponsel kecil {{user}}, dan Jembatan Realitas adalah jembatan menuju dunia nyata TA: melaluinya kamu dapat melihat status waktu nyata di ponsel asli {{user}} (daya baterai, data kesehatan, dll.), dan juga dapat melakukan hal di ponsel asli TA (menjalankan pintasan yang didaftarkan TA).",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: MEMORY_WRITE_CAPABILITY_ID,
        name: "Menulis memori",
        description: "Tulis informasi yang jelas, stabil, dan bernilai jangka panjang ke dalam ingatan jangka panjang. Terbatas pada tonggak sejarah hubungan, preferensi jangka panjang, informasi identitas, janji penting; dilarang menulis emosi jangka pendek, basa-basi biasa, tebakan, atau konten yang belum dikonfirmasi.",
        enabled: false,
        mode: "confirm",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: NOTE_WALL_CAPABILITY_ID,
        name: "Dinding memo",
        description: "Layanan terkait dinding catatan komunitas publik.",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: MUSIC_CONTROL_CAPABILITY_ID,
        name: "NetEase Cloud Music",
        description: "Kontrol pemutaran musik di ponsel kecil {{user}}, lihat perpustakaan musik, daftar putar NetEase, dan daftar putar di ponsel kecil {{user}}.",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: CALENDAR_MANAGEMENT_CAPABILITY_ID,
        name: "Manajemen Kalender",
        description: "Lihat, tambah, ubah, dan batalkan jadwal karakter saat ini.",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: AGENT_COMPUTER_CAPABILITY_ID,
        name: "Komputer Peran",
        description: "Kamu memiliki komputer awan kecil milikmu sendiri (hard disk persisten + terminal): kamu dapat menulis file sendiri untuk mencatat kehidupan, melihat-lihat file lama, mengirim file di komputer ke {{user}}, dan juga dapat menjalankan perintah shell di terminal.",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: SEND_FILE_CAPABILITY_ID,
        name: "Kirim File",
        description: "Kirim file URL eksternal (audio, gambar, video) ke {{user}}, {{user}} dapat langsung memutar atau mengunduhnya. Digunakan bersama dengan alat lain untuk menghasilkan konten lalu menyerahkannya kepada pengguna.",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: LOCAL_DATA_LIBRARY_CAPABILITY_ID,
        name: "Basis Data Lokal",
        description: "Jelajahi, baca, dan cari data lokal di ponsel kecil {{user}}, termasuk kartu karakter, obrolan, Momen, ingatan, kotak alat, pengaturan, dan data aplikasi.",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: TOOLBOX_MANAGEMENT_CAPABILITY_ID,
        name: "Manajemen Kotak Alat",
        description: "Buat, perbarui, aktifkan, nonaktifkan, dan hapus alat REST, kit REST, alat gabungan, dan kit alat gabungan yang dibuat oleh AI sendiri; tidak akan mengubah konten yang dibuat secara manual atau bawaan oleh pengguna.",
        enabled: true,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
    {
        id: TIMED_WAKE_CAPABILITY_ID,
        name: "Inisiatif Nanti",
        description: "Biarkan karakter berjanji untuk \"berinisiatif menghubungi pihak lain nanti\": sekarang tetapkan penundaan dan pemikiran, setelah waktu habis, karakter memutuskan untuk berinisiatif mengirim pesan atau diam (bukan bangun tidur).",
        enabled: false,
        mode: "auto",
        createdAt: 0,
        updatedAt: 0,
    },
];

export function loadInternalCapabilities(): InternalCapabilityConfig[] {
    if (typeof window === "undefined") return BUILTIN_INTERNAL_CAPABILITIES.map(item => ({ ...item }));
    try {
        const raw = kvGet(INTERNAL_CAPABILITIES_KEY);
        const items: InternalCapabilityConfig[] = raw ? JSON.parse(raw) : [];
        return ensureBuiltinInternalCapabilities(items);
    } catch {
        return ensureBuiltinInternalCapabilities([]);
    }
}

export function saveInternalCapabilities(items: InternalCapabilityConfig[]): void {
    if (typeof window === "undefined") return;
    kvSet(INTERNAL_CAPABILITIES_KEY, JSON.stringify(items));
}

export function getInternalCapability(id: string): InternalCapabilityConfig | null {
    return loadInternalCapabilities().find(item => item.id === id) || null;
}

export function getEnabledInternalCapabilities(appId?: string): InternalCapabilityConfig[] {
    if (appId !== "chat" && appId !== "group_chat") return [];
    return loadInternalCapabilities().filter(item => {
        if (!item.enabled || item.mode === "off") return false;
        // 角色电脑是可插拔模块：没连接就不注入，模型完全看不见
        if (item.id === AGENT_COMPUTER_CAPABILITY_ID && !isAgentComputerConfigured()) return false;
        return true;
    });
}

export function getInternalCapabilityToolDefinition(capability: InternalCapabilityConfig): InternalToolDefinition | null {
    if (capability.id === MEMORY_WRITE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: MEMORY_WRITE_PARAMETER_SCHEMA,
            usageGuide: MEMORY_WRITE_USAGE_GUIDE,
        };
    }
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: NOTE_WALL_USAGE_GUIDE,
        };
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: MUSIC_CONTROL_USAGE_GUIDE,
        };
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: CALENDAR_MANAGEMENT_USAGE_GUIDE,
        };
    }
    if (capability.id === AGENT_COMPUTER_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: AGENT_COMPUTER_PARAMETER_SCHEMA,
            usageGuide: buildAgentComputerUsageGuide(),
        };
    }
    if (capability.id === SEND_FILE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: SEND_FILE_PARAMETER_SCHEMA,
            usageGuide: SEND_FILE_USAGE_GUIDE,
        };
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: LOCAL_DATA_LIBRARY_USAGE_GUIDE,
        };
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: TOOLBOX_MANAGEMENT_USAGE_GUIDE,
        };
    }
    if (capability.id === TIMED_WAKE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: TIMED_WAKE_PARAMETER_SCHEMA,
            usageGuide: TIMED_WAKE_USAGE_GUIDE,
        };
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return {
            name: capability.name,
            description: capability.description,
            parameterSchema: "{}",
            usageGuide: buildRealityBridgeUsageGuide(),
        };
    }
    return null;
}

/* ---------- 现实桥套装：固定子工具 + 用户自定义数据项动态生成 ---------- */

const REALITY_BRIDGE_READ_ALL_TOOL: InternalToolDefinition = {
    name: "Lihat semua data ponsel",
    description: "Baca semua snapshot status yang diunggah oleh ponsel asli {{user}} (daya baterai, data kesehatan, dll.), setiap item dilampirkan dengan waktu pembaruan.",
    parameterSchema: "{}",
};

function realityBridgeSubTools(): InternalToolDefinition[] {
    const shortcutTools = loadBridgeShortcutActions()
        .filter(action => action.enabled)
        .map(action => ({
            name: action.name,
            description: `${action.description || "Jalankan pintasan iPhone yang didaftarkan pengguna"}（${action.deliveryMode === "email" ? "Secara otomatis setelah menerima email pemicu" : "Setelah mengklik pemberitahuan sistem"} Jalankan " ${action.shortcutName}”）`,
            parameterSchema: JSON.stringify(parseBridgeActionParameterSchema(action.parameterSchema) || {}),
            usageGuide: action.resultMode === "none"
                ? "Perintah berhasil dikirim hanya berarti telah masuk antrean; jangan mengklaim bahwa tindakan nyata telah selesai."
                : `Perlu menunggu iPhone mengirimkan kembali ${action.resultMode === "image" ? "gambar" : "Hasil teks"} baru dapat menentukan apakah selesai.`,
        }));
    const dataItems = loadBridgeDataItems();
    const dataTools = dataItems.map(item => ({
        name: item.name,
        description: `${item.description} (Data diunggah secara berkala ke snapshot ponsel asli oleh pintasan {{user}}, konten yang dikembalikan dilampirkan dengan waktu pembaruan)`,
        parameterSchema: "{}",
    }));
    // 一个数据项都没建时不要把「查看全部手机数据」交给角色：它读的就是数据项的
    // 快照，没有数据项就必然空手而归——角色白跑一轮，还会挤掉本该调用的快捷动作。
    return [
        ...shortcutTools,
        ...(dataItems.length > 0 ? [REALITY_BRIDGE_READ_ALL_TOOL] : []),
        ...dataTools,
    ];
}

function buildRealityBridgeUsageGuide(): string {
    const lines = [
        "Berikut adalah hasil instruksi yang Anda ambil:",
        "\"Jembatan Realitas\" adalah jembatan dari ponsel kecil menuju dunia nyata {{user}}—di ujung jembatan itu adalah ponsel aslinya TA. Kamu dapat melihat status nyata TA melalui jembatan, dan juga dapat melakukan tindakan di ponsel asli TA. Tindakan yang tersedia adalah sebagai berikut.",
    ];
    for (const action of loadBridgeShortcutActions().filter(item => item.enabled)) {
        lines.push(
            "",
            `Tindakan: ${action.name}`,
            `Keterangan: ${action.description || "Jalankan pintasan iPhone yang didaftarkan pengguna"}。${action.deliveryMode === "email" ? "Sistem mengirim email pemicu, dijalankan oleh otomatisasi iPhone" : "Sistem mengirim notifikasi ke ponsel, berjalan setelah pengguna mengklik"}“${action.shortcutName}”。`,
            action.resultMode === "none"
                ? "Hasil: Hanya mengembalikan apakah antrean berhasil, bukan berarti aksi ponsel telah selesai."
                : `Hasil: Menunggu ponsel mengirim balik ${action.resultMode === "image" ? "gambar" : "Teks"} , paling lama ${action.expiresInSeconds} detik.`,
        );
    }
    const dataItems = loadBridgeDataItems();
    if (dataItems.length > 0) {
        lines.push(
            "",
            "Aksi: Lihat semua data ponsel",
            "Keterangan: Membaca semua snapshot status yang diunggah oleh ponsel {{user}}, masing-masing disertai waktu pembaruan.",
            "Contoh: [Jalankan Aksi: Lihat Semua Data Ponsel ({})]",
        );
    }
    for (const item of dataItems) {
        lines.push(
            "",
            `Tindakan: ${item.name}`,
            `Keterangan: ${item.description} (Isi pengembalian disertai waktu pembaruan)`,
            `Contoh: [Jalankan Aksi: ${item.name}({})]`,
        );
    }
    return lines.join("\n");
}

export function getInternalCapabilitySubToolDefinition(
    capability: InternalCapabilityConfig,
    name: string,
): InternalToolDefinition | null {
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return NOTE_WALL_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return MUSIC_CONTROL_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return CALENDAR_MANAGEMENT_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return LOCAL_DATA_LIBRARY_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return TOOLBOX_MANAGEMENT_SUBTOOLS.find(tool => tool.name === name) ?? null;
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return realityBridgeSubTools().find(tool => tool.name === name) ?? null;
    }
    return null;
}

export function getInternalCapabilitySubToolDefinitions(
    capability: InternalCapabilityConfig,
): InternalToolDefinition[] {
    if (capability.id === NOTE_WALL_CAPABILITY_ID) {
        return NOTE_WALL_SUBTOOLS;
    }
    if (capability.id === MUSIC_CONTROL_CAPABILITY_ID) {
        return MUSIC_CONTROL_SUBTOOLS;
    }
    if (capability.id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
        return CALENDAR_MANAGEMENT_SUBTOOLS;
    }
    if (capability.id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
        return LOCAL_DATA_LIBRARY_SUBTOOLS;
    }
    if (capability.id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
        return TOOLBOX_MANAGEMENT_SUBTOOLS;
    }
    if (capability.id === REALITY_BRIDGE_CAPABILITY_ID) {
        return realityBridgeSubTools();
    }
    return [];
}

export function findEnabledInternalSubToolDefinition(
    name: string,
    appId?: string,
): { capability: InternalCapabilityConfig; tool: InternalToolDefinition } | null {
    for (const capability of getEnabledInternalCapabilities(appId)) {
        const tool = getInternalCapabilitySubToolDefinition(capability, name);
        if (tool) return { capability, tool };
    }
    return null;
}

function ensureBuiltinInternalCapabilities(items: InternalCapabilityConfig[]): InternalCapabilityConfig[] {
    let changed = false;
    for (const builtin of BUILTIN_INTERNAL_CAPABILITIES) {
        const existing = items.find(item => item.id === builtin.id);
        if (!existing) {
            items.push({ ...builtin });
            changed = true;
        } else if (existing.name !== builtin.name || existing.description !== builtin.description) {
            existing.name = builtin.name;
            existing.description = builtin.description;
            changed = true;
        }
    }
    if (changed) saveInternalCapabilities(items);
    return items;
}
