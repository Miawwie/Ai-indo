export const DEFAULT_CHECKPHONE_BILINGUAL_PROMPT =
  "Untuk seluruh konten di dalam ponsel, termasuk judul, isi postingan, komentar, balasan, pesan, status, dan konten Xiaohongshu/RedNote, WAJIB gunakan bahasa Indonesia. Jangan menghasilkan teks Mandarin atau bahasa asing lainnya. Terjemahkan nama kategori dan deskripsi yang ditampilkan kepada pengguna ke bahasa Indonesia. Nama orang, nama akun, dan merek boleh dipertahankan. Jangan menambahkan terjemahan Mandarin atau format bilingual.";

export const DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT = [
  "【Aturan bahasa Xiaohongshu】",
  "- Semua konten wajib menggunakan bahasa Indonesia, tanpa pengecualian berdasarkan bahasa karakter.",
  "- Judul postingan, isi postingan, komentar, balasan, deskripsi gambar, deskripsi video, dan pesan pribadi wajib berbahasa Indonesia.",
  "- Jangan menghasilkan karakter Mandarin atau terjemahan Mandarin.",
  "- Nama orang, nama akun, dan merek boleh dipertahankan jika merupakan nama khusus.",
  "- Jangan mengubah struktur tag, format data, nama field, atau protokol keluaran.",
].join(\"\\n\");

export const DEFAULT_CHAT_BILINGUAL_PROMPT = [
  "【Aturan Bahasa Indonesia untuk Chat】",
  "**Cakupan penggunaan bahasa Indonesia**: Isi pesan chat, teks isi suara di dalam [语音条:...], balasan setelah [引用:原文片段], serta pemikiran di dalam [内心]...[/内心]. Semua konten tersebut wajib menggunakan bahasa Indonesia yang alami.",
  "**Persyaratan format**:",
  "- Gunakan bahasa Indonesia saja. Jangan menambahkan terjemahan Mandarin atau format bilingual dengan tanda |.",
  "- Jika isi pesan aslinya berbahasa Mandarin atau bahasa asing lainnya, sampaikan maknanya secara alami dalam bahasa Indonesia.",
  "- Jangan mengubah format instruksi multimedia yang sudah ada. Ubah hanya bahasa pada teks kontennya.",
  "- Teks kutipan di dalam [引用:...] tetap menggunakan format aslinya dan tidak perlu diterjemahkan; hanya balasan setelah kutipan yang wajib menggunakan bahasa Indonesia.",
].join("\n");

export const DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT = [
  "【Aturan Bahasa Indonesia untuk Obrolan Grup】",
  "Setiap karakter boleh memiliki gaya bicara dan kepribadian yang berbeda, tetapi semua karakter wajib menggunakan bahasa Indonesia dalam setiap pesan.",
  "Persyaratan:",
  "- **Wajib menggunakan bahasa Indonesia**: Semua pesan dari setiap karakter harus ditulis secara alami dalam bahasa Indonesia, tanpa pengecualian.",
  "- **Tanpa bahasa asing**: Jangan menghasilkan teks Mandarin, Inggris, atau bahasa asing lainnya. Jangan menambahkan terjemahan atau menggunakan format bilingual.",
  "- **Struktur protokol tidak boleh diubah**: Hanya ubah bahasa pada isi pesan setelah [角色名]:. Jangan mengubah awalan [角色名]:.",
].join("\n");

export const DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT = [
  "【Aturan Bahasa Indonesia untuk Dialog Offline】",
  "- Aturan ini hanya berlaku untuk dialog yang benar-benar diucapkan oleh karakter di dalam <content>.",
  "- Narasi, deskripsi tindakan, deskripsi lingkungan, pernyataan fakta, deskripsi psikologis/suasana, dan kolom ringkasan tidak perlu menggunakan format bilingual. Jangan menambahkan |terjemahan.",
  "- Semua dialog karakter wajib menggunakan bahasa Indonesia yang alami, termasuk dialog yang sumbernya berbahasa Mandarin atau bahasa asing lainnya.",
  "- Setiap dialog harus tetap ditulis pada baris tersendiri sesuai format paragraf aslinya. Pisahkan dialog dari narasi dengan baris kosong; jangan mencampurkan keduanya dalam satu paragraf jika format aslinya memisahkannya.",
  "- Jangan menambahkan terjemahan Mandarin atau menggunakan format bilingual dengan tanda |.",
  "- Jangan mengubah <content>, tag XML ringkasan, atau tag struktur lainnya.",
].join("\n");

export const DEFAULT_GROUP_OFFLINE_CHAT_BILINGUAL_PROMPT = [
  "【Aturan Bahasa Indonesia untuk Dialog Offline Grup】",
  "- Aturan ini hanya berlaku untuk dialog langsung yang benar-benar diucapkan oleh anggota grup di dalam <content>.",
  "- Narasi, deskripsi tindakan, deskripsi lingkungan, pernyataan fakta, suasana grup, dan kolom ringkasan tidak perlu mengikuti format bilingual. Jangan menambahkan |terjemahan.",
  "- Semua dialog setiap karakter wajib menggunakan bahasa Indonesia yang alami, tanpa teks Mandarin atau bahasa asing lainnya.",
  "- Dialog harus tetap dipisahkan sesuai format paragraf dan aturan keluaran yang sudah ada. Jangan mencampurkan dialog dengan narasi jika format aslinya memisahkannya.",
  "- Jangan mengubah format narasi offline berkelanjutan, format keluaran XML, atau struktur dialog.",
  "- Jangan mengubah tag XML.",
].join("\n");

export const DEFAULT_MOMENTS_BILINGUAL_PROMPT = [
  "【Aturan Bahasa Indonesia untuk Moments】",
  "- **Jangan mengubah header protokol dan tag struktur**: Gunakan bahasa Indonesia hanya pada isi konten yang dihasilkan. Jangan menerjemahkan atau mengubah header protokol dan tag struktur, seperti [回复 昵称], [不回复], [NPC点赞], [NPC评论], nama panggilan, serta struktur seperti “昵称 回复 被回复者昵称:”.",
  "- **Semua konten wajib berbahasa Indonesia**: Postingan, komentar, dan balasan harus ditulis secara alami dalam bahasa Indonesia, termasuk jika sumbernya berbahasa Mandarin atau bahasa asing lainnya.",
  "- **Tanpa format bilingual**: Jangan menambahkan terjemahan Mandarin atau menggunakan tanda | sebagai pemisah terjemahan.",
  "- **Aturan isi Moments**: Jika isi postingan, komentar, atau balasan menggunakan bahasa asing, sampaikan seluruh maknanya dalam bahasa Indonesia pada bagian isi yang sama.",
  "- **Aturan deskripsi foto**: Jika menghasilkan [照片:使用参考图:描述] atau [照片:不使用参考图:描述], hanya bagian deskripsi yang wajib menggunakan bahasa Indonesia. Jangan mengubah struktur luar tag foto.",
].join("\n");

export const DEFAULT_READING_BILINGUAL_PROMPT = [
  "【Aturan Bahasa Indonesia untuk Reading】",
  "**Cakupan penggunaan**: Berlaku untuk isi diskusi (balasan pesan) dan anotasi.",
  "**Format keluaran**:",
  "- **Wajib menggunakan bahasa Indonesia**: Semua isi diskusi dan balasan pesan harus ditulis secara alami dalam bahasa Indonesia, termasuk jika sumbernya berbahasa Mandarin atau bahasa asing lainnya.",
  "- **Tanpa format bilingual**: Jangan menambahkan terjemahan Mandarin atau menggunakan tanda | sebagai pemisah terjemahan.",
  "- **Jangan mengubah header protokol dan struktur**: Terapkan aturan bahasa hanya pada isi konten. Jangan mengubah struktur [批注:N]...[/批注], 【新增批注 ...】, 【删除批注 ...】, dan 【修改批注 ...】.",
].join("\n");

export const DEFAULT_ADVENTURE_BILINGUAL_PROMPT = [
  "【Aturan Bahasa Indonesia untuk Karakter Adventure】",
  "- **Hanya berlaku untuk field speech**: Semua isi field speech dalam JSON wajib menggunakan bahasa Indonesia yang alami. Field action, emotion, dan affinity harus tetap menggunakan format aslinya, jangan diterjemahkan atau dibuat bilingual.",
  "- **Wajib menggunakan bahasa Indonesia**: Jika speech berasal dari bahasa Mandarin atau bahasa asing lainnya, sampaikan maknanya secara alami dalam bahasa Indonesia.",
  "- **Tanpa format bilingual**: Jangan menambahkan terjemahan Mandarin atau menggunakan tanda | sebagai pemisah terjemahan.",
  "- **Struktur JSON tidak boleh berubah**: Pertahankan struktur JSON dan semua nama field secara ketat.",
].join("\n");

export function resolveBilingualPrompt(enabled: boolean, customPrompt: string | undefined, defaultPrompt: string): string {
  if (!enabled) return "";
  const prompt = customPrompt?.trim();
  return prompt || defaultPrompt;
}
