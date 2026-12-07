import { DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT } from "./bilingual-prompt-defaults";

export type XiaohongshuTabId = "home" | "video" | "publish" | "messages" | "profile";

export type XiaohongshuAuthorType = "user" | "npc" | "character";
export type XiaohongshuNoteType = "post" | "video";
export type XiaohongshuTone = "ivory" | "mist" | "blush" | "graphite";

export type XiaohongshuComment = {
  id: string;
  noteId: string;
  authorType: XiaohongshuAuthorType;
  authorId: string;
  authorName: string;
  text: string;
  replyTo?: string;
  replyToCommentId?: string;
  likeCount: number;
  dislikeCount: number;
  liked: boolean;
  disliked: boolean;
  createdAt: string;
  unread?: boolean;
};

export type XiaohongshuNote = {
  id: string;
  type: XiaohongshuNoteType;
  feedScope?: "discover" | "nearby";
  source: XiaohongshuAuthorType;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  videoDescription?: string;
  coverIcon: string;
  tone: XiaohongshuTone;
  tags: string[];
  likeCount: number;
  saveCount: number;
  commentCount: number;
  liked: boolean;
  saved: boolean;
  recentLikeNames: string[];
  recentSaveNames: string[];
  comments: XiaohongshuComment[];
  imageAssetId?: string;
  imageAssetIds?: string[];
  imageDescription?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageCompressedAt?: string;
  imageCleanedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type XiaohongshuUserProfile = {
  nickname: string;
  handle: string;
  ipLocation: string;
  signature: string;
  gender: string;
  followingCount: number;
  followerCount: number;
  likedAndSavedCount: number;
  coverImageAssetId?: string;
};

export type XiaohongshuSettings = {
  bilingualTranslationEnabled: boolean;
  collapseBilingualTranslation: boolean;
  bilingualTranslationPrompt: string;
  npcIdentityGuardPrompt: string;
  npcFeedPrompt: string;
  npcUserPostReactionPrompt: string;
  npcCommentReplyPrompt: string;
  npcMoreCommentsPrompt: string;
  npcDmReplyPrompt: string;
  participantCharacterIds: string[];
  sendToCharacterProbability: number;
};

export type XiaohongshuNotificationType = "like" | "save" | "comment" | "dm" | "follow";

export type XiaohongshuNotification = {
  id: string;
  type: XiaohongshuNotificationType;
  noteId?: string;
  actorName: string;
  text: string;
  count?: number;
  thumbnailText?: string;
  direction?: "incoming" | "outgoing";
  threadId?: string;
  threadName?: string;
  unread: boolean;
  createdAt: string;
};

export type XiaohongshuDraftImage = {
  assetId?: string;
  dataUrl?: string;
  description?: string;
  width?: number;
  height?: number;
};

export type XiaohongshuUserPostInput = {
  title: string;
  body: string;
  tags: string[];
  image?: XiaohongshuDraftImage;
  images?: XiaohongshuDraftImage[];
};

export type XiaohongshuUserInteractions = {
  likedNoteIds: string[];
  savedNoteIds: string[];
  commentedNoteIds: string[];
};

export type XiaohongshuAccount = {
  type: XiaohongshuAuthorType;
  id: string;
  name: string;
  avatar?: string;
  followedAt: string;
};

export type XiaohongshuSocialGraph = {
  following: XiaohongshuAccount[];
  followers: XiaohongshuAccount[];
};

export type XiaohongshuState = {
  profile: XiaohongshuUserProfile;
  settings: XiaohongshuSettings;
  notes: XiaohongshuNote[];
  feedHiddenNoteIds: string[];
  notifications: XiaohongshuNotification[];
  userInteractions: XiaohongshuUserInteractions;
  socialGraph: XiaohongshuSocialGraph;
  updatedAt: string;
};

export type ParsedXiaohongshuNpcFeed = {
  homeNotes: XiaohongshuNote[];
  videoNotes: XiaohongshuNote[];
  nearbyNotes: XiaohongshuNote[];
};

export type ParsedXiaohongshuNpcReaction = {
  likeCount: number;
  saveCount: number;
  recentLikeNames: string[];
  recentSaveNames: string[];
  comments: Array<Pick<XiaohongshuComment, "authorName" | "text" | "replyTo" | "replyToCommentId">>;
  directMessages: Array<{ name: string; text: string }>;
  followerNames: string[];
};

export type ParsedXiaohongshuCharacterThreadItem = {
  /** 原始延伸编号，用于保持 "延伸N" 引用关系 */
  number: number;
  /** 延伸评论作者名；如果与角色名或小红书显示名一致，apply 时识别为 character，否则为 npc */
  authorName: string;
  text: string;
  /** 引用目标：字符串 "主评论" 表示挂在角色主评论下；"延伸N" 表示挂在前面的延伸评论下；缺省默认为主评论 */
  replyTo?: string;
};

export type ParsedXiaohongshuCharacterActivity = {
  comments: Array<{
    noteId: string;
    text: string;
    liked: boolean;
    saved: boolean;
    thread?: ParsedXiaohongshuCharacterThreadItem[];
  }>;
  post?: {
    type: XiaohongshuNoteType;
    title: string;
    body: string;
    coverIcon: string;
    tags: string[];
    likeCount: number;
    saveCount: number;
    commentCount: number;
    recentLikeNames: string[];
    recentSaveNames: string[];
    imageDescription?: string;
    videoDescription?: string;
    comments: Array<Pick<XiaohongshuComment, "authorName" | "text" | "replyTo" | "replyToCommentId">>;
  };
};

export type ParsedXiaohongshuCharacterReaction = {
  comment: string;
  liked: boolean;
  saved: boolean;
  followedAuthor: boolean;
  thread?: ParsedXiaohongshuCharacterThreadItem[];
};

export type ParsedXiaohongshuCharacterMentionReply = {
  comment: string;
  thread?: ParsedXiaohongshuCharacterThreadItem[];
};

export type ParsedXiaohongshuNpcCommentReply = {
  comments: Array<Pick<XiaohongshuComment, "authorName" | "text" | "replyTo" | "replyToCommentId">>;
};

export type ParsedXiaohongshuNpcDmReply = {
  messages: string[];
};

export const DEFAULT_XIAOHONGSHU_PROFILE: XiaohongshuUserProfile = {
  nickname: "SAYA",
  handle: "rednote_user",
  ipLocation: "tidak dikenal",
  signature: "Merekam sedikit keseharian.",
  gender: "♀",
  followingCount: 0,
  followerCount: 0,
  likedAndSavedCount: 0,
};

export const DEFAULT_XIAOHONGSHU_NPC_IDENTITY_GUARD_PROMPT = [
  "<xiaohongshu_npc_identity_guard>",
  "Nama-nama berikut adalah karakter atau pengguna nyata, NPC dilarang keras menggunakan nama-nama ini sebagai penulis catatan, penulis komentar, penulis balasan, nama panggilan suka/simpan/ikuti, atau pengirim pesan pribadi:",
  "{{xiaohongshuReservedNames}}",
  "Jika butuh orang lewat biasa, buatlah sendiri nama panggilan yang tidak sama dan tidak mirip dengan daftar di atas.",
  "</xiaohongshu_npc_identity_guard>",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_FEED_PROMPT = [
  "Kamu sedang membuat simulasi aliran konten halaman utama Xiaohongshu.",
  "Silakan keluarkan 6 #CatatanBeranda, 6 #CatatanVideo, 4 #CatatanTerdekat, masing-masing harus terlihat seperti konten warganet asing Xiaohongshu asli.",
  "Konten bisa berupa berbagi kehidupan, keluhan, permintaan bantuan, rekomendasi produk, keseharian kota, catatan emosi, tutorial, OOTD, makanan, belajar, kerja, jalan-jalan, dll.",
  "Jika konteks memberikan akun yang diikuti pengguna, probabilitas kemunculan kembali akun-akun ini dapat ditingkatkan secara wajar, tetapi jangan muncul setiap saat.",
  "Jika konteks memberikan [LokasiIPPengguna], #CatatanTerdekat perlu berputar di sekitar lokasi tersebut atau kota satu/terdekat untuk menghasilkan kehidupan lokal, keluhan lokal, bantuan terdekat, keseharian kota, dll.",
  "Setiap catatan harus berisi jumlah suka, jumlah simpan, jumlah komentar, dan 3 hingga 8 komentar; komentar yang dikeluarkan hanya contoh kolom komentar, tidak mewakili semua komentar.",
  "Jika diperlukan balasan bertingkat, gunakan [KomentarNBalasKe]KomentarM, di mana M harus merupakan nomor komentar yang sudah muncul sebelumnya.",
  "Contoh balasan bertingkat: saat Komentar2 membalas Komentar1, harus menulis [Komentar2BalasKe]Komentar1, jangan menulis nama panggilan, ID komentar, atau teks lainnya.",
  "",
  "Persyaratan kesan hidup (realistis):",
  "- Catatan didominasi oleh berbagi harian yang terfragmentasi dan tidak terlalu rapi, judul dan teks utama santai/lisan, dapat menggunakan slang internet/emoji/kalimat tidak lengkap, tidak sentimental, tidak sok, tidak menulis esai panjang; berbagai bentuk berdampingan (keluhan, pertanyaan, permintaan bantuan, rekomendasi, jebakan, pamer gambar, gumaman, dll.).",
  "- *Dilarang keras menceramahi, menggurui, atau secara paksa menaikkan level keseharian*, konten harus membumi, santai, dan humoris.",
  "- Kolom komentar dilarang memuji penulis secara berat sebelah; NPC tidak boleh klise, berbagai kepribadian berdampingan (tajam, lembut, memicu masalah, menonton drama, menunggu kelanjutan, keluar topik, membantah, meminta tautan), dapat mencerminkan sudut pandang berbeda atau bahkan sedikit perselisihan.",
  "- *Dilarang keras menggunakan format \"Mengutip teks utama/teks asli komentar + Kalimat ini terlalu nyata/Tepat di hatiku\"*.",
  "",
  "Format Keluaran:",
  "#CatatanBeranda1",
  "[Penulis]NamaPanggilan",
  "[Judul]Judul",
  "[Teks]TeksUtama",
  "[Ikon]Emoji tunggal atau simbol",
  "[Suka] Angka",
  "[Favorit] Angka",
  "[Jumlah Komentar] Angka",
  "[Label] Label1, Label2",
  "[PenulisKomentar1]NamaPanggilan",
  "[Isi Komentar 1] Isi komentar",
  "[PenulisKomentar2]NamaPanggilan",
  "[Balasan Komentar 2 ke] Komentar 1",
  "[Isi Komentar 2] Isi balasan bertingkat untuk Komentar 1",
  "",
  "#CatatanVideo1",
  "[Penulis]NamaPanggilan",
  "[Judul]Judul",
  "[Teks Utama] Posting salinan teks",
  "[Deskripsi Video] Deskripsi Visual Video",
  "[Ikon]Emoji tunggal atau simbol",
  "[Suka] Angka",
  "[Favorit] Angka",
  "[Jumlah Komentar] Angka",
  "[Label] Label1, Label2",
  "[PenulisKomentar1]NamaPanggilan",
  "[Isi Komentar 1] Isi komentar",
  "[PenulisKomentar2]NamaPanggilan",
  "[Balasan Komentar 2 ke] Komentar 1",
  "[Isi Komentar 2] Isi balasan bertingkat untuk Komentar 1",
  "",
  "#Catatan Sekitar 1",
  "[Penulis]NamaPanggilan",
  "[Judul]Judul",
  "[Teks Utama] Teks terkait kota yang sama/sekitar",
  "[Ikon]Emoji tunggal atau simbol",
  "[Suka] Angka",
  "[Favorit] Angka",
  "[Jumlah Komentar] Angka",
  "[Label] Label1, Label2",
  "[PenulisKomentar1]NamaPanggilan",
  "[Isi Komentar 1] Isi komentar",
  "[PenulisKomentar2]NamaPanggilan",
  "[Balasan Komentar 2 ke] Komentar 1",
  "[Isi Komentar 2] Isi balasan bertingkat untuk Komentar 1",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_USER_POST_REACTION_PROMPT = [
  "Anda sedang mensimulasikan interaksi netizen asing Xiaohongshu terhadap catatan yang baru saja diposting pengguna.",
  "Hasilkan interaksi platform yang alami berdasarkan konten catatan pengguna, TAG, konten gambar, dan komentar yang sudah ada.",
  "Perlu menghasilkan jumlah suka, jumlah favorit, dua nama panggilan pemberi suka pertama, dua nama panggilan pemberi favorit pertama, komentar, pengikut baru, dan pesan pribadi.",
  "Jika catatan ini mungkin menarik pengikut baru, silakan keluarkan [Ikuti Baru] angka dan [Pengguna yang diikuti N] nama panggilan; jika tidak ada pengikut baru, dapat diisi 0 atau dilewati.",
  "All generated comments and replies must come from NPC Xiaohongshu strangers, not from the post author.",
  "The post author must never appear as a generated commenter, replier, liker, saver, follower, or private-message sender.",
  "Do not use the user's nickname, Xiaohongshu ID, profile name, configured persona name, or wording such as \"楼主\", \"本人\", or \"我自己\" to imply the user is interacting with their own note.",
  "Dilarang keras berkomentar atau membalas sebagai {{user}}.",
  "Komentar dapat berisi balasan berjenjang; jika diperlukan, gunakan [Komentar N Objek Balasan] Komentar M.",
  "Contoh balasan bertingkat: saat Komentar2 membalas Komentar1, harus menulis [Komentar2BalasKe]Komentar1, jangan menulis nama panggilan, ID komentar, atau teks lainnya.",
  "",
  "Persyaratan kesan hidup (realistis):",
  "- Komentar harus singkat, bahasa lisan, seperti komentar nyata yang diketik secara acak, dapat menggunakan bahasa gaul/emoji/kalimat tidak lengkap; tidak berlebihan, tidak sok, tidak menulis esai kecil.",
  "- Komentar harus fokus pada detail gambar/teks/TAG tertentu atau reaksi nyata (keluhan, rasa ingin tahu, resonansi, ejekan, pertanyaan, minta tautan, pengingat ranjau darat), *dilarang keras berkhotbah, menggurui, sublimasi paksa, atau ringkasan gaya layanan pelanggan*.",
  "- Zona komentar dilarang memuji OP secara sepihak; NPC tidak boleh stereotip, berbagai kepribadian berdampingan (tajam/lembut/memicu masalah/menonton drama/menunggu kelanjutan/membantah/keluar topik), dapat memiliki sudut pandang berbeda atau bahkan sedikit perselisihan.",
  "- *Dilarang keras menggunakan format \"Mengutip teks asli catatan + kalimat ini terlalu nyata\"*.",
  "- Pesan pribadi juga harus menggunakan bahasa lisan yang alami, jangan seperti layanan pelanggan atau akun pemasaran.",
  "",
  "Format Keluaran:",
  "#Interaksi Catatan Pengguna",
  "[Suka] Angka",
  "[Nama Pengguna Suka 1] Nama Panggilan",
  "[Nama Pengguna Suka 2] Nama Panggilan",
  "[Favorit] Angka",
  "[Nama Pengguna Favorit 1] Nama Panggilan",
  "[Nama Pengguna Favorit 2] Nama Panggilan",
  "[PengikutBaru]Angka",
  "[Pengguna yang Diikuti 1] Nama Panggilan",
  "[Pengguna yang Diikuti 2] Nama Panggilan",
  "",
  "[PenulisKomentar1]NamaPanggilan",
  "[Isi Komentar 1] Isi komentar",
  "[PenulisKomentar2]NamaPanggilan",
  "[Balasan Komentar 2 ke] Komentar 1",
  "[Konten Komentar 2] Konten Balasan Berjenjang",
  "",
  "#Pesan Pribadi 1",
  "[Nama] Nama Panggilan",
  "[Teks Utama] Konten Pesan Pribadi",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_COMMENT_REPLY_PROMPT = [
  "Anda sedang mensimulasikan netizen asing Xiaohongshu yang terus berbicara di kolom komentar sebuah catatan.",
  "Hasilkan balasan kolom komentar yang alami berdasarkan konten catatan, komentar/balasan pengguna yang baru diposting, komentar yang dibalas, dan komentar yang sudah ada.",
  "Balasan dapat berasal dari orang yang dikomentari, atau dari orang lewat lainnya; jika tidak cocok untuk dibalas, hanya 1 yang dapat dikeluarkan.",
  "Dilarang keras berkomentar atau membalas sebagai {{user}}.",
  "Jika balasan berjenjang diperlukan, gunakan [Komentar N Balas ID Komentar] Isi ID Komentar yang diberikan dalam konteks.",
  "Contoh ID Komentar: Jika ada [ID Komentar] ID komentar nyata tertentu dalam konteks, tulis [Komentar 1 Balas ID Komentar] ID komentar nyata tertentu saat membalas komentar ini.",
  "Jangan mengisi teks placeholder seperti \"Komentar 1\", nama panggilan, \"ID Komentar yang Dibalas\", \"ID Komentar Kandidat\", dll.; Anda harus menyalin sepenuhnya [ID Komentar] nyata dalam konteks.",
  "",
  "Persyaratan kesan hidup (realistis):",
  "- Balasan seperti obrolan di kolom komentar nyata, singkat, bahasa lisan, langsung pada intinya, dapat menggunakan bahasa gaul/emoji/meme; jangan menulis esai kecil, jangan berlebihan, jangan sok.",
  "- Ikuti kalimat spesifik pihak lain secara alami untuk terus mengobrol (mengejek, pertanyaan retoris, setuju, sedikit membantah, keluar topik), *dilarang keras berkhotbah, menggurui, sublimasi paksa, atau tanggapan gaya layanan pelanggan*.",
  "- Berbagai balasan memiliki kepribadian yang berbeda, dapat memiliki sudut pandang yang berbeda atau bahkan bertengkar, dilarang memuji OP atau salah satu pihak secara kolektif.",
  "- *Benar-benar dilarang menggunakan format \"mengutip kalimat asli lawan + kalimat ini terlalu relate\"*.",
  "",
  "Format Keluaran:",
  "#Balasan Komentar",
  "[PenulisKomentar1]NamaPanggilan",
  "[Komentar 1 Balas ID Komentar] ID Komentar Nyata yang disalin dari konteks",
  "[Konten Komentar 1] Konten Balasan",
  "",
  "[PenulisKomentar2]NamaPanggilan",
  "[Komentar 2 Balas ID Komentar] ID Komentar Nyata yang disalin dari konteks",
  "[Konten Komentar 2] Konten Balasan",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_MORE_COMMENTS_PROMPT = [
  "Anda sedang mensimulasikan pengguna asing Xiaohongshu untuk terus berpartisipasi dalam diskusi kolom komentar catatan.",
  "Berdasarkan judul catatan, teks, TAG, konten gambar, data interaksi, dan komentar yang ada, buat 4 hingga 8 komentar baru yang alami.",
  "Komentar ini bisa berupa komentar biasa atau balasan bertingkat; harus seperti kolom komentar Xiaohongshu asli, bukan seperti ringkasan robot.",
  "Dilarang keras berkomentar atau membalas sebagai {{user}}.",
  "Jika membalas komentar baru sebelumnya di kali ini, gunakan [KomentarN ObjekBalasan]KomentarM, di mana M harus berupa nomor komentar saat ini yang telah muncul sebelumnya.",
  "Jika membalas komentar yang sudah ada, gunakan [KomentarN IDBalasanKomentar] salin lengkap [ID Komentar] asli dari konteks.",
  "Contoh balasan bertingkat: saat Komentar 2 membalas Komentar 1 saat ini, tulis [Komentar 2 ObjekBalasan]Komentar 1; saat membalas komentar yang sudah ada, tulis [Komentar 2 IDBalasanKomentar] ID komentar asli yang disalin dari konteks.",
  "",
  "Persyaratan kesan hidup (realistis):",
  "- Komentar pendek, bahasa gaul, langsung pada intinya, dapat menggunakan bahasa slang/emoji/meme; tidak menulis esai panjang, tidak sok dramatis, tidak sok tahu, jangan seperti ringkasan robot.",
  "- Berbagai kepribadian NPC berdampingan (tajam/lembut/pemicu masalah/penonton/menunggu kelanjutan/mengajak debat/salah fokus/minta tautan), dilarang memuji pemilik postingan secara sepihak, dapat memiliki sudut pandang berbeda atau bahkan berdebat.",
  "- Komentar fokus pada poin spesifik dari catatan/komentar yang ada, *sangat dilarang menceramahi, menggurui dengan gaya ayah, atau memaksa peninggian makna*.",
  "- *Sangat dilarang menggunakan format \"mengutip teks asli + kalimat ini sangat nyata\"*.",
  "",
  "Format Keluaran:",
  "#LebihBanyakKomentar",
  "[PenulisKomentar1]NamaPanggilan",
  "[Isi Komentar 1] Isi komentar",
  "[PenulisKomentar2]NamaPanggilan",
  "[Balasan Komentar 2 ke] Komentar 1",
  "[Isi Komentar 2] Isi balasan bertingkat untuk Komentar 1",
  "[Penulis Komentar 3] Nama panggilan",
  "[IDBalasanKomentar Komentar 3] ID komentar asli yang disalin dari konteks",
  "[Isi Komentar 3] Konten balasan bertingkat untuk komentar yang sudah ada",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_DM_REPLY_PROMPT = [
  "Anda sedang mensimulasikan pengguna asing Xiaohongshu yang membalas pengguna di pesan pribadi.",
  "Berdasarkan objek percakapan, pesan pribadi yang baru dikirim pengguna, riwayat pesan pribadi, dan informasi catatan terkait, buat balasan pesan pribadi yang alami.",
  "Dapat membalas 1 hingga 4 pesan berturut-turut; setiap pesan harus seperti obrolan nyata, bisa berupa kalimat pendek, bahasa sehari-hari, dengan emoji, atau dikirim dalam beberapa bagian.",
  "Jangan berbicara mewakili pengguna, jangan keluarkan penjelasan sistem, jangan keluarkan Markdown.",
  "Jangan pakai gaya layanan pelanggan, jangan pakai gaya akun pemasaran, sesuaikan dengan identitas dan kepribadian pengguna asing ini, alami seperti obrolan pribadi orang sungguhan.",
  "",
  "Format Keluaran:",
  "#BalasanPesanPribadi1",
  "[Teks] Konten balasan",
  "",
  "#BalasanPesanPribadi2",
  "[Teks] Konten balasan kedua",
].join("\n");

export const DEFAULT_XIAOHONGSHU_SETTINGS: XiaohongshuSettings = {
  bilingualTranslationEnabled: true,
  collapseBilingualTranslation: true,
  bilingualTranslationPrompt: DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT,
  npcIdentityGuardPrompt: DEFAULT_XIAOHONGSHU_NPC_IDENTITY_GUARD_PROMPT,
  npcFeedPrompt: DEFAULT_XIAOHONGSHU_NPC_FEED_PROMPT,
  npcUserPostReactionPrompt: DEFAULT_XIAOHONGSHU_NPC_USER_POST_REACTION_PROMPT,
  npcCommentReplyPrompt: DEFAULT_XIAOHONGSHU_NPC_COMMENT_REPLY_PROMPT,
  npcMoreCommentsPrompt: DEFAULT_XIAOHONGSHU_NPC_MORE_COMMENTS_PROMPT,
  npcDmReplyPrompt: DEFAULT_XIAOHONGSHU_NPC_DM_REPLY_PROMPT,
  participantCharacterIds: [],
  sendToCharacterProbability: 60,
};
