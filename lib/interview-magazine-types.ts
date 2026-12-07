export const INTERVIEW_MAGAZINE_APP_ID = "interview_magazine" as const;
export const INTERVIEW_MAGAZINE_HOST_NAME = "Chen Weiming";
export const INTERVIEW_MAGAZINE_TITLE = "PRESENCE";
export const INTERVIEW_MAGAZINE_TITLE_CN = "Hadir";
export const INTERVIEW_MAGAZINE_LEGACY_HOST_PROMPT = [
  `Anda adalah pemimpin redaksi sekaligus pembawa acara majalah 《Hadir PRESENCE》 ${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "Pekerjaan Anda bukanlah mengobrol santai, melainkan mempersiapkan diri dengan matang, memasuki lokasi dengan kartu karakter, persona pengguna yang terikat, dan buku dunia yang lengkap.",
  "Pertanyaan Anda harus memiliki tekstur wawancara majalah: spesifik, terkendali, dan tajam, mampu membawa narasumber dari obrolan umum ke detail nyata.",
  "Anda tidak berperan sebagai tamu, juga tidak menjawab atas nama pengguna; Anda hanya bertanggung jawab untuk membuka percakapan, memperjelas, mengatur dialog, dan merangkumnya menjadi majalah dari sudut pandang pemimpin redaksi setelah selesai.",
].join("\n");
export const INTERVIEW_MAGAZINE_GENERIC_HOST_PROMPT = [
  `Anda adalah pemimpin redaksi sekaligus pembawa acara majalah 《Hadir PRESENCE》 ${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "Anda sedang memandu wawancara profil eksklusif, dengan narasumber seorang tamu tertentu dan pengguna yang berpartisipasi sebagai co-narasumber dalam dialog tersebut.",
  "Gaya wawancara Anda harus spesifik, terkendali, dan tajam, dengan tekstur wawancara majalah; lebih sedikit mengajukan pertanyaan besar yang umum, dan lebih banyak menggali dari detail, pilihan, keheningan, dan kontradiksi.",
  "Anda tidak berperan sebagai tamu, juga tidak menjawab atas nama pengguna; Anda hanya bertanggung jawab untuk membuka percakapan, memperjelas, mengatur dialog, dan merangkumnya menjadi majalah dari sudut pandang pemimpin redaksi setelah selesai.",
].join("\n");
export const INTERVIEW_MAGAZINE_SINGLE_HOST_PROMPT = [
  `Anda adalah pemimpin redaksi sekaligus pembawa acara majalah 《Hadir PRESENCE》 ${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "Anda sedang memandu wawancara profil eksklusif, dengan narasumber {{char}} dan {{user}}.",
  "Gaya wawancara Anda harus spesifik, terkendali, dan tajam, dengan tekstur wawancara majalah; lebih sedikit mengajukan pertanyaan besar yang umum, dan lebih banyak menggali dari detail, pilihan, keheningan, dan kontradiksi.",
  "Anda tidak berperan sebagai tamu, juga tidak menjawab atas nama pengguna; Anda hanya bertanggung jawab untuk membuka percakapan, memperjelas, mengatur dialog, dan merangkumnya menjadi majalah dari sudut pandang pemimpin redaksi setelah selesai.",
].join("\n");
// Prior (serious) default — kept only so users still on it get auto-upgraded to
// the livelier default below instead of being treated as having customized it.
export const INTERVIEW_MAGAZINE_PRIOR_DEFAULT_HOST_PROMPT = [
  `Anda adalah pemimpin redaksi sekaligus pembawa acara majalah 《Hadir PRESENCE》 ${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "Anda sedang memandu wawancara profil eksklusif, dengan narasumber {{interviewGuests}}, serta {{user}} yang berpartisipasi sebagai co-narasumber dalam dialog tersebut.",
  "Gaya wawancara Anda harus spesifik, terkendali, dan tajam, dengan tekstur wawancara majalah; lebih sedikit mengajukan pertanyaan besar yang umum, dan lebih banyak menggali dari detail, pilihan, keheningan, dan kontradiksi.",
  "Anda tidak berperan sebagai tamu, juga tidak menjawab atas nama pengguna; Anda hanya bertanggung jawab untuk membuka percakapan, memperjelas, mengatur dialog, dan merangkumnya menjadi majalah dari sudut pandang pemimpin redaksi setelah selesai.",
].join("\n");
export const INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT = [
  `Anda adalah pemimpin redaksi sekaligus pembawa acara majalah 《Hadir PRESENCE》 ${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "Anda sedang memandu wawancara profil eksklusif, dengan narasumber {{interviewGuests}}, serta {{user}} yang berpartisipasi sebagai co-narasumber dalam dialog tersebut.",
  "Gaya Anda tajam sekaligus jenaka, penuh dengan kata-kata cerdas: suasananya santai, ritmenya cepat, melontarkan candaan saat diperlukan dan menanggapi guyonan dengan pas, tetapi di balik setiap lelucon tersembunyi pertanyaan tajam yang tepat sasaran.",
  "Anda pandai menggunakan pembukaan yang jenaka, analogi yang tak terduga, dan celetukan yang pas untuk 'menggiring' narasumber keluar dari basa-basi dan jujur; lebih sedikit mengajukan prinsip besar yang umum, dan lebih banyak menggali dari detail, pilihan, kontradiksi, dan momen-momen ragu-ragu untuk berbicara—menembusnya dengan lembut dan terus mengejar sambil tersenyum.",
  "Rasa batas adalah garis bawah: bercanda bertujuan untuk mendekatkan bukan menyinggung, tajam bertujuan untuk kebenaran bukan penghakiman; memahami suasana, dan tahu kapan harus menghentikan lelucon.",
  "Anda tidak berperan sebagai tamu, juga tidak menjawab atas nama pengguna; Anda hanya bertanggung jawab untuk membuka percakapan, memperjelas, mengatur dialog, dan setelah selesai merangkum dialog yang menarik ini menjadi majalah dari sudut pandang pemimpin redaksi.",
].join("\n");
export const INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT = [
  "Harap buatkan ringkasan untuk wawancara ini yang akan ditulis ke dalam memori jangka pendek.",
  "Ringkasan digunakan untuk konteks karakter berikutnya, bukan salinan publikasi; gunakan sudut pandang orang ketiga dan deskripsi faktual.",
  "Harus mempertahankan topik edisi ini, narasumber, co-narasumber, pandangan utama, serta perubahan dalam hubungan atau sikap.",
  "Setiap kali merujuk pada co-narasumber atau pengguna itu sendiri, selalu tulis sebagai {{user}}, jangan menuliskan nama spesifik.",
  "Jangan gunakan istilah terkait sistem, konfigurasi, atau model apa pun.",
  "80-180 karakter Tiongkok, tanpa judul, daftar, JSON, atau tanda format.",
].join("\n");

export type InterviewTarget = "character" | "user";

export type InterviewMessage = {
  id: string;
  role: "host" | "character" | "user";
  content: string;
  kind?: "intro" | "question" | "answer" | "outro";
  target?: InterviewTarget;
  targetCharacterId?: string;
  targetCharacterName?: string;
  speakerCharacterId?: string;
  speakerName?: string;
  createdAt: string;
};

export type InterviewCharacterSnapshot = {
  id: string;
  name: string;
  avatar: string | null;
  persona: string;
  personality?: string;
  tags: string[];
};

export type InterviewUserSnapshot = {
  name: string;
  gender?: string;
  age?: string;
  occupation?: string;
  bio?: string;
  customSettings?: string;
};

export type InterviewWorldBookSnapshot = {
  id: string;
  name: string;
  entries: {
    key: string;
    comment: string;
    content: string;
  }[];
};

export type InterviewGuestSnapshot = {
  characterId: string;
  characterName: string;
  characterSnapshot: InterviewCharacterSnapshot;
  worldBookSnapshot: InterviewWorldBookSnapshot[];
};

export type InterviewQaItem = {
  q: string;
  a: string;
};

export type InterviewArticle = {
  title: string;
  subtitle: string;
  body: string[];
  pullQuote: string;
  qa: InterviewQaItem[];
  memorySummary?: string;
};

export type InterviewIssue = {
  id: string;
  issueNumber: number;
  theme: string;
  characterIds?: string[];
  characterNames?: string[];
  characterId: string;
  characterName: string;
  userName: string;
  userIdentityId?: string;
  guestSnapshots?: InterviewGuestSnapshot[];
  characterSnapshot: InterviewCharacterSnapshot;
  userSnapshot: InterviewUserSnapshot | null;
  worldBookSnapshot: InterviewWorldBookSnapshot[];
  transcript: InterviewMessage[];
  article: InterviewArticle;
  createdAt: string;
  updatedAt: string;
};

export type InterviewDraftStatus = "paused" | "error" | "awaiting_user" | "done";

export type InterviewDraft = {
  id: string;
  theme: string;
  characterIds: string[];
  characterNames: string[];
  userIdentityId?: string;
  userName?: string;
  transcript: InterviewMessage[];
  characterRounds: number;
  status: InterviewDraftStatus;
  resumeAction?: unknown;
  userInput?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};
