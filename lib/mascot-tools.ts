// lib/mascot-tools.ts
// 小卷工具系统：7 个套件 + 36 个细粒度工具，支持文本协议和原生协议双轨。
//
// 套件设计（默认只暴露 loader，按需展开）：
//   - 角色卡套件 (character_pack)     — 3 个子工具
//   - 世界书套件 (worldbook_pack)     — 5 个子工具
//   - 预设套件 (preset_pack)          — 5 个子工具
//   - 正则套件 (regex_pack)           — 5 个子工具
//   - CSS套件 (css_pack)              — 3 个子工具
//   - 图像处理套件 (image_pack)       — 10 个子工具
//   - 导航工具 (navigate)             — 1 个独立工具（直接暴露）

import type { LlmToolDefinition } from "./llm-provider-adapter";
import type { ToolCall, ToolResult } from "./tool-executor";
import type { MascotPageContext } from "./mascot-context";
import type { Prompt } from "./settings-types";
import { CHARACTER_CARD_PROMPT, CHARACTER_WORLD_PROMPT, WORLDBOOK_PROMPT, PRESET_PROMPT, GENERAL_PRESET_PROMPT, REGEX_PROMPT, CSS_PROMPT, WIDGET_PROMPT, MIXOLOGY_PROMPT } from "./mascot-prompts";
import {
    buildCssAssetNineSliceCss,
    calibrateCssAssetNineSlice,
    convertCssAsset,
    createCssAssetFromGeneratedImage,
    cropCssAsset,
    importUserImageAsCssAsset,
    listOrReadCssAssets,
    listUserUploadedImages,
    removeCssAssetBackground,
    uploadCssAssetToImageHost,
    type CssAssetUserImageHistoryMessage,
} from "./css-asset-tools";

// ── 通用类型 ────────────────────────────────────────────

export type MascotSubTool = {
    name: string;
    description: string;
    parameterSchema: Record<string, unknown>;
};

export type MascotToolPackage = {
    id: string;
    label: string;
    description: string;
    subTools: MascotSubTool[];
    usageGuide?: string; // 文本协议下，展开时额外的写作指南
};

// ── 工具参数 Schema 定义 ────────────────────────────────

// ── CSS 工具 ──
const CSS_LOCATION_ENUM = ["chat_app", "chat_session", "mascot_chat", "story", "music", "calendar"];

const SESSION_NAME_DESC = "(Hanya digunakan saat location=chat_session atau story) Nama sesi: Ruang obrolan diisi dengan nama karakter/nama catatan/nama grup; sesi cerita diisi dengan nama karakter/judul. Jika tidak diteruskan, sesi yang sedang dibuka di halaman saat ini akan digunakan; jika tidak ada sesi yang dibuka di halaman saat ini, alat akan mengembalikan daftar sesi opsional untuk Anda konfirmasi. mascot_chat tidak perlu diteruskan.";

const READ_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "Posisi CSS; jika tidak diteruskan, kembalikan ikhtisar status semua posisi" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    additionalProperties: false,
};

const OVERWRITE_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "Posisi CSS" },
        css: { type: "string", description: "Konten CSS lengkap baru, akan menggantikan semua CSS di posisi tersebut" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    required: ["location", "css"],
    additionalProperties: false,
};

const CLEAR_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "Posisi CSS" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    required: ["location"],
    additionalProperties: false,
};

// ── 图像处理工具 ──
const IMAGE_ASSET_KIND_ENUM = ["bubble", "icon", "texture", "background", "misc"];

const GENERATE_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        description: { type: "string", description: "Deskripsi materi gambar yang akan dihasilkan. Materi yang digunakan untuk CSS harus memperjelas tujuan, warna, dan kecenderungan ukuran. Saat membuat gelembung/ikon, jangan meminta latar belakang transparan; Anda harus meminta latar belakang putih murni/solid white background, tidak ada papan catur transparan/checkerboard, tidak ada teks contoh/tanda air, sisakan ruang kosong di sekitar subjek, lalu gunakan \"Hapus Latar Belakang Transparan\" untuk membuatnya transparan. Saat membuat gelembung sembilan kotak (9-grid), dekorasi penting harus dekat dengan empat sudut atau ekor, menghindari bagian tengah horizontal atas/bawah, tengah vertikal kiri/kanan, dan area peregangan tengah." },
        kind: { type: "string", enum: IMAGE_ASSET_KIND_ENUM, description: "Jenis materi: bubble=gelembung obrolan, icon=ikon, texture=tekstur, background=latar belakang, misc=lainnya" },
        label: { type: "string", description: "Nama materi, untuk memudahkan pembacaan/pemotongan/pengunggahan selanjutnya" },
        characterId: { type: "string", description: "Opsional: Teruskan ID karakter saat menggunakan gambar referensi karakter" },
        useReferenceImage: { type: "boolean", description: "Apakah akan menggunakan gambar referensi karakter; jika tidak yakin, jangan teruskan true" },
    },
    required: ["description"],
    additionalProperties: false,
};

const LIST_USER_IMAGES_SCHEMA = {
    type: "object",
    properties: {
        limit: { type: "number", description: "Berapa banyak gambar pengguna terbaru yang akan dikembalikan, default 12, maksimum 20" },
    },
    additionalProperties: false,
};

const IMPORT_USER_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        sourceImageId: { type: "string", description: "ID gambar pengguna, diperoleh dari \"Daftar Gambar Pengguna\"; jika tidak diteruskan, default mengimpor user_image_1" },
        messageOffset: { type: "number", description: "Opsional: Pesan pengguna dengan gambar ke-berapa, 0=terbaru; abaikan saat meneruskan sourceImageId" },
        imageIndex: { type: "number", description: "Opsional: Gambar ke-berapa dalam pesan yang sama, 0=gambar pertama; abaikan saat meneruskan sourceImageId" },
        kind: { type: "string", enum: IMAGE_ASSET_KIND_ENUM, description: "Jenis materi: bubble=gelembung obrolan, icon=ikon, texture=tekstur, background=latar belakang, misc=lainnya" },
        label: { type: "string", description: "Nama materi setelah diimpor" },
    },
    additionalProperties: false,
};

const CROP_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "ID materi, diperoleh dari hasil \"Hasilkan Materi Gambar\" atau \"Daftar Materi Baca\"" },
        cropMode: { type: "string", enum: ["coordinates", "auto_trim"], description: "coordinates=Potong berdasarkan koordinat; auto_trim=Potong otomatis tepi transparan/mendekati warna murni" },
        unit: { type: "string", enum: ["pixel", "percent"], description: "Satuan koordinat; default pixel. percent berarti persentase 0-100" },
        x: { type: "number", description: "Sudut kiri atas x dari kotak potong; digunakan dalam mode coordinates" },
        y: { type: "number", description: "Sudut kiri atas y dari kotak potong; digunakan dalam mode coordinates" },
        width: { type: "number", description: "Lebar kotak potong; digunakan dalam mode coordinates" },
        height: { type: "number", description: "Tinggi kotak potong; digunakan dalam mode coordinates" },
        padding: { type: "number", description: "Margin tambahan area pangkas dalam piksel; umum digunakan 2-12 saat auto_trim" },
        tolerance: { type: "number", description: "Toleransi tepi auto_trim, 0-255; default 18, dapat dinaikkan jika tepi latar belakang kurang bersih" },
        outputWidth: { type: "number", description: "Opsional: Lebar output. Jika tidak diisi, menggunakan lebar pangkas" },
        outputHeight: { type: "number", description: "Opsional: Tinggi output. Jika tidak diisi, menggunakan tinggi pangkas" },
        label: { type: "string", description: "Nama aset baru" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const REMOVE_IMAGE_BACKGROUND_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "ID aset" },
        tolerance: { type: "number", description: "Toleransi warna latar, 0-255; default 36 untuk latar putih/abu-abu muda, dapat dinaikkan ke 45-70 jika masih ada tepi putih" },
        feather: { type: "number", description: "Jari-jari pelunakan tepi, 0-4; default 2, digunakan untuk mengurangi gerigi tepi putih" },
        backgroundColor: { type: "string", description: "Opsional: Tentukan warna latar yang ingin dihapus, misalnya #ffffff; jika tidak diisi, otomatis mengambil warna rata-rata keempat sudut" },
        format: { type: "string", enum: ["png", "webp"], description: "Format output; default png, mempertahankan transparansi" },
        label: { type: "string", description: "Nama aset baru" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const CONVERT_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "ID aset" },
        format: { type: "string", enum: ["webp", "png", "jpeg"], description: "Format output; aset CSS diprioritaskan webp" },
        quality: { type: "number", description: "Kualitas gambar, 0.1-1; berlaku untuk webp/jpeg, default 0.82" },
        maxWidth: { type: "number", description: "Lebar maksimum; jika tidak diisi, tidak memperbesar atau memperkecil" },
        maxHeight: { type: "number", description: "Tinggi maksimum; jika tidak diisi, tidak memperbesar atau memperkecil" },
        label: { type: "string", description: "Nama aset baru" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const NINE_SLICE_CSS_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "ID aset; jika aset telah diunggah ke image hosting, publicUrl akan otomatis digunakan" },
        url: { type: "string", description: "Opsional: Kirim URL gambar secara langsung; assetId dapat dikosongkan jika URL diisi" },
        selector: { type: "string", description: "Selektor CSS untuk menerapkan 9-slice, default .chat-bubble-role-assistant; gelembung pengguna biasanya menggunakan .chat-bubble-role-user" },
        sliceTop: { type: "number", description: "Piksel potongan atas 9-slice; harus menggunakan nilai kembalian dari 'Kalibrasi 9-slice'" },
        sliceRight: { type: "number", description: "Piksel potongan kanan 9-slice; harus menggunakan nilai kembalian dari 'Kalibrasi 9-slice'" },
        sliceBottom: { type: "number", description: "Piksel potongan bawah 9-slice; harus menggunakan nilai kembalian dari 'Kalibrasi 9-slice'" },
        sliceLeft: { type: "number", description: "Piksel potongan kiri 9-slice; harus menggunakan nilai kembalian dari 'Kalibrasi 9-slice'" },
        displayTop: { type: "number", description: "Lebar area atas yang sebenarnya ditampilkan dalam piksel CSS; harus menggunakan nilai kembalian dari 'Kalibrasi 9-slice', bukan slice gambar sumber" },
        displayRight: { type: "number", description: "Lebar area kanan yang sebenarnya ditampilkan dalam piksel CSS; biasanya 12-48" },
        displayBottom: { type: "number", description: "Tinggi area bawah yang sebenarnya ditampilkan dalam piksel CSS; biasanya 14-56" },
        displayLeft: { type: "number", description: "Lebar area kiri yang sebenarnya ditampilkan dalam piksel CSS; biasanya 12-48" },
        paddingTop: { type: "number", description: "Jarak teks dari bagian atas bingkai gelembung, terpisah dari area perlindungan 9-slice; teks dapat masuk ke area perlindungan, harus menggunakan nilai kembalian 'Kalibrasi 9-slice'" },
        paddingRight: { type: "number", description: "Jarak teks dari bagian kanan bingkai gelembung, terpisah dari area perlindungan 9-slice; teks dapat masuk ke area perlindungan, harus menggunakan nilai kembalian 'Kalibrasi 9-slice'" },
        paddingBottom: { type: "number", description: "Jarak teks dari bagian bawah bingkai gelembung, terpisah dari area perlindungan 9-slice; teks dapat masuk ke area perlindungan, harus menggunakan nilai kembalian 'Kalibrasi 9-slice'" },
        paddingLeft: { type: "number", description: "Jarak teks dari bagian kiri bingkai gelembung, terpisah dari area perlindungan 9-slice; teks dapat masuk ke area perlindungan, harus menggunakan nilai kembalian 'Kalibrasi 9-slice'" },
        minWidth: { type: "number", description: "Lebar minimum area perlindungan kiri dan kanan; harus diteruskan jika ada nilai kembalian 'Kalibrasi 9-slice', untuk mencegah area perlindungan kiri dan kanan saling menekan" },
        minHeight: { type: "number", description: "Tinggi minimum area perlindungan atas dan bawah; harus diteruskan jika ada nilai kembalian 'Kalibrasi 9-slice', untuk mencegah area perlindungan atas dan bawah saling menekan" },
    },
    required: [
        "sliceTop",
        "sliceRight",
        "sliceBottom",
        "sliceLeft",
        "displayTop",
        "displayRight",
        "displayBottom",
        "displayLeft",
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft",
    ],
    additionalProperties: false,
};

const CALIBRATE_NINE_SLICE_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "ID aset untuk mengkalibrasi garis potong 9-slice" },
        selector: { type: "string", description: "Selektor CSS untuk menerapkan 9-slice, default .chat-bubble-role-assistant; gelembung pengguna biasanya menggunakan .chat-bubble-role-user" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const READ_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "Opsional: ID aset. Jika tidak diisi, mencantumkan 20 aset terbaru" },
    },
    additionalProperties: false,
};

const UPLOAD_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "ID aset" },
        filename: { type: "string", description: "Nama file unggahan, opsional" },
        expirationSeconds: { type: "number", description: "Detik kedaluwarsa ImgBB; 0=selamanya, 60-15552000=kedaluwarsa berjadwal. Jika tidak diisi, menggunakan nilai default halaman pengaturan" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

// ── 角色工具 ──
const READ_CHARACTER_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama peran; jika tidak diisi, mencantumkan semua peran" },
    },
    additionalProperties: false,
};

const CREATE_CHARACTER_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama lengkap peran" },
        persona: { type: "string", description: "Persona lengkap (markdown 7 bagian)" },
        personality: { type: "string", description: "Ringkasan kepribadian (80-200 kata)" },
        briefPersona: { type: "string", description: "Persona versi ringkas (opsional, 100-200 kata): Ditulis untuk karakter lain dalam dunia yang sama yang terhubung dengan karakter ini, agar saat mereka menyebut atau berinteraksi dengannya tidak OOC" },
    },
    required: ["name", "persona", "personality"],
    additionalProperties: false,
};

const UPDATE_CHARACTER_FIELD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama karakter yang ingin diubah" },
        field: { type: "string", enum: ["name", "persona", "personality", "briefPersona"], description: "Nama bidang" },
        value: { type: "string", description: "Nilai baru" },
    },
    required: ["name", "field", "value"],
    additionalProperties: false,
};

// ── 角色世界（世界卷宗）工具 ──
const LIST_CHARACTER_WORLDS_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const CREATE_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama draf dunia, contoh: Kota Modern / Dunia Xianxia" },
    },
    required: ["name"],
    additionalProperties: false,
};

const RENAME_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama draf dunia" },
        newName: { type: "string", description: "Nama draf dunia baru" },
    },
    required: ["name", "newName"],
    additionalProperties: false,
};

const UPDATE_CHARACTER_WORLD_DESC_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama draf dunia" },
        description: { type: "string", description: "Deskripsi pandangan dunia (akan memasukkan konteks untuk semua karakter di dunia)" },
    },
    required: ["name", "description"],
    additionalProperties: false,
};

const DELETE_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama draf dunia yang ingin dihapus (draf default tidak dapat dihapus)" },
    },
    required: ["name"],
    additionalProperties: false,
};

const MOVE_CHARACTER_TO_WORLD_SCHEMA = {
    type: "object",
    properties: {
        characterName: { type: "string", description: "Nama karakter, konfirmasi dengan \"Muat Karakter\"" },
        worldName: { type: "string", description: "Nama draf dunia target; karakter akan dipindahkan dari dunia asal dan bergabung ke dunia ini" },
    },
    required: ["characterName", "worldName"],
    additionalProperties: false,
};

const ADD_CHARACTER_RELATION_SCHEMA = {
    type: "object",
    properties: {
        worldName: { type: "string", description: "Nama draf dunia (kedua karakter harus sudah berada di dunia yang sama, jika belum gunakan \"Pindahkan Karakter ke Dunia\")" },
        fromCharacterName: { type: "string", description: "Nama karakter inisiator hubungan. Contoh: \"A adalah kakak B\" -> from=A" },
        toCharacterName: { type: "string", description: "Nama karakter penerima hubungan. Contoh: \"A adalah kakak B\" -> to=B" },
        label: { type: "string", description: "Label hubungan, mis: kakak / musuh bubuyutan / atasan / kekasih / teman masa kecil" },
    },
    required: ["worldName", "fromCharacterName", "toCharacterName", "label"],
    additionalProperties: false,
};

const DELETE_CHARACTER_RELATION_SCHEMA = {
    type: "object",
    properties: {
        worldName: { type: "string", description: "Nama draf dunia" },
        relationId: { type: "string", description: "ID hubungan (didapatkan dari hasil \"Daftar Draf Dunia\")" },
    },
    required: ["worldName", "relationId"],
    additionalProperties: false,
};

// ── 世界书工具 ──
const LIST_WORLDBOOKS_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama buku dunia; jika kosong, tampilkan semua buku dunia" },
    },
    additionalProperties: false,
};

const READ_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "Nama buku dunia" },
        entryComment: { type: "string", description: "Komentar entri (nama catatan)" },
    },
    required: ["worldbook", "entryComment"],
    additionalProperties: false,
};

const CREATE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "Nama buku dunia; akan dibuat otomatis jika belum ada" },
        comment: { type: "string", description: "Catatan entri (label yang terlihat oleh pengguna)" },
        key: { type: "string", description: "Kata kunci pemicu, pisahkan dengan koma jika banyak" },
        content: { type: "string", description: "Konten entri (disarankan dibungkus dengan tag XML)" },
        constant: { type: "boolean", description: "Apakah selalu aktif (true=selalu disuntikkan, false=pemicu kata kunci)" },
        position: { type: "string", enum: ["0", "1"], description: "0=sebelum deskripsi karakter, 1=setelah deskripsi karakter" },
    },
    required: ["worldbook", "comment", "key", "content"],
    additionalProperties: false,
};

const UPDATE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "Nama buku dunia" },
        entryUid: { type: "string", description: "UID entri (didapatkan dari hasil baca/daftar)" },
        field: { type: "string", enum: ["key", "content", "comment", "constant", "position"], description: "Kolom yang ingin diperbarui" },
        value: { type: "string", description: "Nilai baru (kolom boolean gunakan 'true'/'false', posisi gunakan '0'/'1')" },
    },
    required: ["worldbook", "entryUid", "field", "value"],
    additionalProperties: false,
};

const DELETE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "Nama buku dunia" },
        entryUid: { type: "string", description: "UID entri" },
    },
    required: ["worldbook", "entryUid"],
    additionalProperties: false,
};

// ── 预设工具 ──
const LIST_PRESETS_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const READ_PRESET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama prasetel" },
    },
    required: ["name"],
    additionalProperties: false,
};

const READ_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "ID prasetel (didapatkan dari hasil baca prasetel)" },
        promptIndex: { type: "number", description: "Indeks entri (didapatkan dari hasil baca prasetel, mulai dari 0)" },
    },
    required: ["presetId", "promptIndex"],
    additionalProperties: false,
};

const DUPLICATE_PRESET_SCHEMA = {
    type: "object",
    properties: {
        sourceName: { type: "string", description: "Nama prasetel sumber yang ingin disalin" },
        newName: { type: "string", description: "Nama baru salinan" },
        newDescription: { type: "string", description: "Deskripsi salinan (opsional, secara default menggunakan deskripsi prasetel sumber)" },
    },
    required: ["sourceName", "newName"],
    additionalProperties: false,
};

const CREATE_STORY_PRESET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama prasetel" },
        description: { type: "string", description: "Deskripsi prasetel" },
        prompts: {
            type: "array",
            description: "Daftar prompt, disusun sesuai urutan bagian. Setiap item minimal memiliki name; item marker (diawali ◇) cukup name; item biasa kirim name+content; peran assistant tambahkan role:'assistant'",
            items: {
                type: "object",
                properties: {
                    name: { type: "string", description: "Nama prompt (yang diawali ◇ akan dikenali sebagai marker)" },
                    role: { type: "string", enum: ["system", "user", "assistant"] },
                    content: { type: "string", description: "Konten prompt; marker tidak memerlukan content" },
                },
                required: ["name"],
            },
        },
    },
    required: ["name", "prompts"],
    additionalProperties: false,
};

const CLONE_BUILTIN_PRESET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama prasetel baru" },
        description: { type: "string", description: "Deskripsi prasetel baru (opsional, secara default kosong)" },
    },
    required: ["name"],
    additionalProperties: false,
};

const UPDATE_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "ID prasetel" },
        promptIndex: { type: "number", description: "Indeks prompt dalam array (mulai dari 0)" },
        field: { type: "string", enum: ["name", "role", "content", "identifier"], description: "Kolom yang ingin diperbarui" },
        value: { type: "string", description: "Nilai baru" },
    },
    required: ["presetId", "promptIndex", "field", "value"],
    additionalProperties: false,
};

const ADD_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "ID prasetel (didapatkan dari hasil baca prasetel)" },
        name: { type: "string", description: "Nama Prompt;◇ Awalan akan dikenali sebagai marker dan membersihkan konten" },
        role: { type: "string", enum: ["system", "user", "assistant"], description: "Peran, default system" },
        content: { type: "string", description: "Isi Prompt; item marker boleh dikosongkan" },
        identifier: { type: "string", description: "Identifier opsional; jika tidak diisi akan dibuat otomatis dan dihindari duplikatnya" },
        insertAfterIndex: { type: "number", description: "Opsional: disisipkan setelah promptIndex ini; jika tidak diisi akan ditambahkan ke akhir" },
        enabled: { type: "boolean", description: "Aktif atau tidak, default true" },
        tags: {
            type: "array",
            description: "Opsional: array label yang berlaku untuk preset umum; jangan isi jika tidak yakin",
            items: { type: "string" },
        },
    },
    required: ["presetId", "name"],
    additionalProperties: false,
};

const UPDATE_PRESET_INFO_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "ID prasetel" },
        name: { type: "string", description: "Nama preset baru (opsional)" },
        description: { type: "string", description: "Deskripsi preset baru (opsional)" },
    },
    required: ["presetId"],
    additionalProperties: false,
};

// ── 正则工具 ──
const LIST_REGEX_GROUPS_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const READ_REGEX_GROUP_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama grup regex" },
    },
    required: ["name"],
    additionalProperties: false,
};

const REGEX_RULE_OBJ = {
    type: "object",
    properties: {
        scriptName: { type: "string", description: "Nama aturan" },
        findRegex: { type: "string", description: "Cari regex (format /pattern/flags)" },
        replaceString: { type: "string", description: "String pengganti (mendukung grup tangkapan $0/$1, dll.)" },
        tags: {
            type: "array",
            items: { type: "string", enum: ["chat", "text", "group_chat", "story", "offline"] },
            description: "Wajib diisi ruang lingkup penerapan, pilih satu dari empat: Obrolan=[\"chat\",\"text\"]; Obrolan Grup=[\"group_chat\",\"text\"]; Mode Cerita/Alur=[\"story\"]; Offline=[\"offline\"]. Jangan dikosongkan.",
        },
        placement: { type: "array", items: { type: "number" }, description: "[1]=Input, [2]=Output (status bar/batin/nilai status di obrolan/grup/offline ada di sini), [5]=Buku Dunia, [6]=Chain of Thought/Penalaran (hanya didapat di mode cerita/scroll, obrolan tidak butuh)" },
        disabled: { type: "boolean" },
        markdownOnly: { type: "boolean", description: "Hanya berlaku pada lapisan tampilan, tidak memengaruhi penyimpanan" },
        promptOnly: { type: "boolean", description: "Hanya berlaku pada prompt, tidak memengaruhi tampilan" },
        historyOnly: { type: "boolean", description: "Hanya riwayat pesan (true=aturan ini hanya berlaku pada pesan riwayat obrolan, tidak menyentuh prompt sistem/preset/buku dunia). Dikombinasikan dengan posisi \"Input Pengguna\" + promptOnly, dapat secara tepat menghapus tag kustom dalam riwayat pesan (seperti <thinking>/<pixel-console>), dan tidak akan salah menghapus contoh batasan format di prompt sistem" },
        substituteRegex: { type: "string", enum: ["0", "1", "2"], description: "0=Jangan ganti 1=Penggantian asli 2=Ganti setelah di-escape makro (seperti {{user}})" },
        minDepth: { type: "number", description: "Kedalaman pesan minimum (opsional). Pesan terbaru depth=0, semakin lama semakin besar angkanya; -1=Tidak ada batasan kedalaman minimum, yaitu hanya melihat batas bawah rentang dari yang terbaru ke depan. Kosong=Tidak terbatas" },
        maxDepth: { type: "number", description: "Kedalaman pesan maksimum (opsional). 0=Hanya proses pesan terbaru; Kosong=Tidak terbatas (termasuk semantik ∞). Gunakan dengan minDepth saat hanya memproses beberapa pesan terbaru" },
    },
    required: ["scriptName", "findRegex", "replaceString"],
};

const CREATE_REGEX_GROUP_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama grup regex" },
        rules: { type: "array", items: REGEX_RULE_OBJ, description: "Daftar aturan" },
    },
    required: ["name", "rules"],
    additionalProperties: false,
};

const ADD_REGEX_RULE_SCHEMA = {
    type: "object",
    properties: {
        groupName: { type: "string", description: "Nama grup regex" },
        rule: REGEX_RULE_OBJ,
    },
    required: ["groupName", "rule"],
    additionalProperties: false,
};

const UPDATE_REGEX_RULE_SCHEMA = {
    type: "object",
    properties: {
        groupName: { type: "string", description: "Nama grup regex" },
        ruleId: { type: "string", description: "ID aturan" },
        updates: { ...REGEX_RULE_OBJ, required: [] as string[] },
    },
    required: ["groupName", "ruleId", "updates"],
    additionalProperties: false,
};

// ── 桌面组件工具 ──
const WIDGET_SIZE_ENUM = ["1x1", "1x2", "1x4", "2x1", "2x2", "2x3", "2x4", "3x2", "3x3", "3x4", "4x2", "4x3", "4x4", "5x4", "6x4"];

const LIST_WIDGET_CATALOG_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const READ_DESKTOP_LAYOUT_SCHEMA = {
    type: "object",
    properties: {
        page: { type: "number", description: "Nomor halaman desktop (mulai dari 1), default 1" },
    },
    additionalProperties: false,
};

const CREATE_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama komponen (ditampilkan di pemilih komponen)" },
        size: { type: "string", enum: WIDGET_SIZE_ENUM, description: "Ukuran, baris x kolom" },
        htmlString: { type: "string", description: "Dokumen HTML lengkap mandiri (inline semua CSS/JS)" },
        autoPlace: { type: "boolean", description: "Otomatis diletakkan di slot kosong desktop setelah dibuat, default true" },
        page: { type: "number", description: "Nomor halaman target untuk penempatan otomatis (mulai dari 1), default 1" },
    },
    required: ["name", "size", "htmlString"],
    additionalProperties: false,
};

const UPDATE_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        templateId: { type: "string", description: "ID template DIY (diawali diy-)" },
        name: { type: "string", description: "Nama komponen baru" },
        size: { type: "string", enum: WIDGET_SIZE_ENUM, description: "Ukuran baru; jika posisi instance desktop tidak muat ukuran baru, instance tersebut akan diturunkan dari desktop" },
        htmlString: { type: "string", description: "Dokumen HTML lengkap baru; instance desktop akan diperbarui secara langsung secara real-time" },
    },
    required: ["templateId"],
    additionalProperties: false,
};

const PREVIEW_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        templateId: { type: "string", description: "ID template DIY yang akan dipratinjau" },
    },
    required: ["templateId"],
    additionalProperties: false,
};

const PLACE_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        type: { type: "string", description: "Jenis komponen: ID template DIY (diawali diy-) atau nama jenis komponen bawaan (lihat direktori komponen)" },
        page: { type: "number", description: "Nomor halaman target (mulai dari 1), default 1" },
        row: { type: "number", description: "Baris awal (1-6); jika dikirim bersama col maka diletakkan secara presisi, jika tidak akan otomatis mencari slot kosong" },
        col: { type: "number", description: "Kolom awal (1-4)" },
    },
    required: ["type"],
    additionalProperties: false,
};

const REMOVE_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        widgetId: { type: "string", description: "ID instance komponen yang akan diturunkan dari desktop (bisa didapat dengan melihat tata letak desktop; khusus instance DIY)" },
        templateId: { type: "string", description: "ID template DIY yang akan dihapus; akan dihapus beserta semua instance desktopnya" },
    },
    additionalProperties: false,
};

// ── 导航工具 ──
const NAVIGATE_SCHEMA = {
    type: "object",
    properties: {
        page: { type: "string", enum: ["chat", "characters", "story", "vnmode", "moments", "calendar", "music", "resources", "settings"], description: "Nama Halaman" },
        subpage: { type: "string", enum: ["presets", "worldbook", "regex", "api", "voice", "binding", "data", "identity"], description: "Sub-halaman (hanya berlaku di bawah settings)" },
    },
    required: ["page"],
    additionalProperties: false,
};

const IMAGE_ASSET_USAGE_GUIDE = [
    "Image Processing Suite digunakan untuk membuat aset yang dapat digunakan kembali untuk tema CSS. Alur kerja yang direkomendasikan:",
    "1. Gunakan \"Buat Aset Gambar\" untuk mendapatkan ID aset dan pratinjau. Saat membuat gelembung/ikon, tulis plain solid white background / no checkerboard background / no sample text / no watermark / subject centered with margin di prompt pembuatan gambar, jangan tulis transparent background.",
    "2. 制作九宫格气泡时，生图提示词必须要求 decorative elements only near corners or the speech-tail area / keep the center and middle edges clean / avoid decorations in the top-center, bottom-center, left-middle, right-middle, and center stretch areas。猫头、蝴蝶结、花、爪子等大装饰不要放在横向或竖向中间。",
    "3. Model seperti Image 2 sering menggambar \"latar belakang transparan\" sebagai kotak-kotak pseudo-transparan: gunakan latar belakang putih untuk menghasilkan, lalu gunakan \"Hapus Latar Belakang Menjadi Transparan\" untuk mengubah latar belakang putih yang terhubung di tepi menjadi transparan, dan terakhir gunakan \"Pangkas Aset\" untuk memotong kanvas yang berlebih.",
    "4. Jika pengguna mengunggah aset yang sudah jadi, pertama-tama gunakan \"Daftar Gambar Pengguna\" untuk mengonfirmasi sourceImageId, lalu gunakan \"Impor Gambar Pengguna sebagai Aset\" untuk mengimpor ke perpustakaan aset.",
    "5. Jika gelembung/ikon memiliki tepi berlebih, utamakan penggunaan \"Pangkas Aset\" dengan cropMode=auto_trim; jika hasilnya kurang ideal, sesuaikan secara halus berdasarkan koordinat.",
    "6. Sebelum menulis ke CSS, gunakan \"Kompres & Konversi Aset\" untuk mengubah ke WebP dan batasi ukurannya untuk mengurangi beban pemuatan tema.",
    "7. Hanya ketika pengguna mengizinkan pengunggahan image hosting dan mengatur kunci ImgBB, gunakan \"Unggah ke Image Hosting\" untuk mendapatkan URL publik.",
    "8. Gelembung gambar tidak diizinkan untuk menebak parameter 9-grid secara otomatis. Saat gelembung gambar diperlukan, panggil \"Kalibrasi 9-Grid\" terlebih dahulu agar pengguna dapat menyeret garis potong secara manual di jendela pop-up; hasil kalibrasi akan mengembalikan slice/display/padding dan CSS.",
    "9. \"Buat CSS 9-Grid\" hanya menerima parameter lengkap yang telah dikalibrasi; akan gagal jika parameter kurang. Jangan gunakan rasio default sistem, jangan menebak parameter secara sembarangan.",
    "10. Jangan gunakan background-size: 100% 100% atau background-size: cover untuk langsung meregangkan seluruh gambar gelembung.",
    "11. Setelah berhasil mengunggah, Anda hanya akan mendapatkan URL image hosting; jangan tulis Kunci API atau delete_url ke dalam CSS.",
].join("\n");

// ── 套件定义 ────────────────────────────────────────────

// ── 线上聊天状态栏（自定义状态栏）──────────────────────
const STATUS_BAR_SESSION_DESC = "Nama Percakapan: Obrolan tunggal isi nama karakter/nama catatan, obrolan grup isi nama grup. Jika tidak diteruskan, gunakan percakapan yang sedang dibuka di halaman saat ini; jika tidak ada yang dibuka, alat akan mengembalikan daftar percakapan opsional.";

const READ_STATUS_BAR_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STATUS_BAR_SESSION_DESC },
    },
    required: [],
    additionalProperties: false,
};

const WRITE_STATUS_BAR_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STATUS_BAR_SESSION_DESC },
        contract: { type: "string", description: "Kontrak Output: Seluruh teks isi bagian \"Batas Status\". Harus berisi [Logika] [Format], dan dengan jelas meminta agar konten dibungkus secara keseluruhan dengan [Batas Status]...[/Batas Status]. Dilarang menggunakan makro {{char}}." },
        renderHtml: { type: "string", description: "Render Output: HTML lengkap (boleh berisi <style>/<script>), dieksekusi di iframe sandbox. Data diambil dari window.STATUS_RAW (string teks asli), atau disisipkan langsung dengan {{RAW}} (sudah di-escape HTML)." },
        previewRaw: { type: "string", description: "Data Contoh: Contoh sampel yang dibuat sesuai format kontrak, untuk pratinjau jendela pop-up editor. Jika tidak diberikan, pengguna yang membuka jendela pop-up akan melihat sampel default yang tidak sesuai dengan kontrak." },
    },
    required: ["contract", "renderHtml", "previewRaw"],
    additionalProperties: false,
};

const PREVIEW_STATUS_BAR_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STATUS_BAR_SESSION_DESC },
    },
    required: [],
    additionalProperties: false,
};

const STATUS_BAR_PROMPT = `线上聊天状态栏 = 让 AI 每轮在 [状态栏]...[/状态栏] 里吐一小段数据，
再由一段固定的 HTML 把它画成卡片（微博主页、心情面板、随身物品……随意）。
数据每轮变、画法不变，所以比"让 AI 每轮直接吐 HTML"省很多 token，长相也稳定。

===== 适用范围（务必先确认）=====
· 只适用于**线上聊天**：单聊 + 群聊，都支持。
· **不适用**：线下模式、剧情/漫卷、语音视频通话、朋友圈、查手机、小红书等。
  这些场景要做状态栏，只能用老办法（让 AI 输出 [状态栏]...[/状态栏]，再配 placement=[2] 的正则渲染）。
· 用户说"聊天状态栏"通常就是指这个；说"剧情里的状态栏"要走正则那条路，别用本套件。

===== 工作流（3 个工具）=====
1. 读取线上状态栏 —— 看该会话现在是什么模式、有没有已存在的契约/渲染。**改之前必读**，
   已有内容要先问用户是覆盖还是在原基础上改。
2. 写线上状态栏 —— 契约 + 渲染 + 示例数据一次写入，自动置为自定义模式并启用。
3. 预览线上状态栏 —— 弹窗里用示例数据跑一遍给用户看。写完建议顺手预览。

===== 契约怎么写（硬规则，违反会被工具拒绝）=====
· **必须出现成对的 [状态栏] 与 [/状态栏]**：既要在【格式】里画出成对标签，也要用一句话
  明确要求"按生成的内容整块用 [状态栏]...[/状态栏] 包裹输出"。
  漏了这条，AI 会把字段当成普通聊天消息发出来——这是最常见的翻车方式。
· **禁止使用 {{char}}**：群聊的输出格式条目是全群共享的，{{char}} 在那里会展开成
  全体成员名字的拼接（如"甲、乙、丙"）。一律用第二人称"你"。
· **只让 AI 吐数据，不要让它吐 HTML**。一行一个字段、用 = 分隔最稳，例如：
  心情=有点烦躁
  位置=公司楼下便利店
  多值字段用 | 分隔，重复字段（如多条评论）就重复写同一个键。
· 结构建议：【逻辑】说清这是什么场景、字段怎么取值、要不要跟着剧情变；
  【格式】给出完整的 [状态栏]...[/状态栏] 样板，字段用 <尖括号说明> 占位。
· 字段别贪多。群聊里每个发言角色都要各出一份，字段多了输出 token 会翻好几倍。

===== 渲染怎么写 =====
· 一段完整 HTML，可含 <style> 与 <script>，在沙盒 iframe 里跑（allow-scripts，无 same-origin，
  访问不到宿主也发不了网络请求，一切自包含）。
· 取数据两个口子：window.STATUS_RAW（原文字符串，JS 里 split 解析）；{{RAW}}（模板直插，
  已 HTML 转义，只能当纯文本用）。想按行解析就用前者。
· **不要用 100vh / 100dvh**：高度由外部自动测量，用视口单位会触发反馈环保护、把高度锁死。
· 深浅色都要能看：用 prefers-color-scheme 或半透明叠色，别写死一种背景。
· 解析要容错：字段缺失、顺序变化、数量不定都要不崩（AI 的输出不会每轮都完美）。

===== 示例数据 =====
· 必填。按自己写的契约格式编一份真实感的样例，字段要和契约完全对得上。
· 不给的话，用户打开编辑弹窗看到的是内置的默认样例（微博字段），和新契约对不上，
  预览会一片空白或错乱，用户会以为坏了。

===== 写完要告诉用户的 =====
· 已写入哪个会话，可在 聊天信息 → 自定义状态栏 里看到并继续手改。
· **启用后原生的好感度/占有欲/焦虑值会停止更新**（状态区整块被契约取代了）。
· 如果该会话之前用正则渲染过状态栏，两套会互相竞争，让用户二选一。`;


// ── 独家特调工具 ──
const MIX_KIND_ENUM = ["character", "persona", "preface", "base", "flavor", "glass", "strength", "ticket", "garnish", "encore", "checklist", "filter", "mechanism"];

const MIX_LIST_CABINET_SCHEMA = {
    type: "object",
    properties: {
        kind: { type: "string", enum: MIX_KIND_ENUM, description: "Opsional: Hanya tampilkan kategori materi ini. Jika tidak diteruskan, tampilkan semua (termasuk daftar resep)." },
    },
};

const MIX_READ_MATERIAL_SCHEMA = {
    type: "object",
    properties: {
        id: { type: "string", description: "ID materi (diutamakan, dapat diperiksa dengan mencantumkan lemari anggur)" },
        name: { type: "string", description: "Nama materi (digunakan saat tidak ada ID; nama yang sama akan mengembalikan daftar kandidat)" },
    },
};

const MIX_READ_CRAFT_SPEC_SCHEMA = {
    type: "object",
    properties: {
        kind: { type: "string", enum: MIX_KIND_ENUM, description: "Spesifikasi pembuatan materi kategori mana yang ingin dibaca" },
    },
    required: ["kind"],
};

/** 创建/更新共用的字段说明（按 kind 取用，执行器会校验字段归属） */
const MIX_MATERIAL_FIELDS = {
    hook: { type: "string", description: "Pengantar satu kalimat (teks pengait pada kartu daftar)" },
    cover: { type: "string", description: "Alamat gambar sampul, hanya diterima oleh kartu karakter: URL http(s) (saat pengguna mengirim gambar, dapat diperoleh melalui Image Processing Suite \"Impor Gambar Pengguna sebagai Aset -> Unggah ke Image Hosting\") atau data:image/ dataURL; sampul daftar jenis lainnya dibuat secara otomatis oleh efek rendering, jika diteruskan akan ditolak" },
    tags: { type: "array", items: { type: "string" }, description: "Array label, maksimal 8 kata pendek" },
    charName: { type: "string", description: "character: Nama karakter, jika tidak diteruskan secara default sama dengan name" },
    content: { type: "string", description: "persona/base/flavor/glass/strength: Teks isi" },
    userName: { type: "string", description: "persona: Nama Anda" },
    baseInfo: { type: "string", description: "character: Informasi dasar" },
    personality: { type: "string", description: "character: Kepribadian" },
    appearance: { type: "string", description: "character: Penampilan" },
    background: { type: "string", description: "character: Latar belakang" },
    worldview: { type: "string", description: "character: Pandangan dunia" },
    cognition: { type: "string", description: "character: Pemahaman awal terhadap {{user}}" },
    relations: { type: "string", description: "character: Hubungan dan identitas" },
    plot: { type: "string", description: "character: Alur cerita saat ini" },
    extra: { type: "string", description: "character: Pengaturan tambahan" },
    openings: { type: "array", items: { type: "string" }, description: "character: Array kalimat pembuka, setiap elemen adalah satu kalimat pembuka yang lengkap, minimal satu" },
    examples: {
        type: "array",
        items: { type: "object", properties: { role: { type: "string", enum: ["user", "char"] }, text: { type: "string" } }, required: ["role", "text"] },
        description: "character: Contoh dialog",
    },
    canvas: { type: "string", description: "character: HTML lengkap kanvas pembuka (spesifikasi lihat Baca Instruksi Pembuatan)" },
    contract: { type: "string", description: "ticket/encore: Kontrak output" },
    renderHtml: { type: "string", description: "ticket/encore: render kode HTML lengkap" },
    previewRaw: { type: "string", description: "ticket/encore: pratinjau contoh data (teks asli dalam shell, tanpa tag [Status Bar]/[Mini Teater])" },
    historyFeed: { type: "string", enum: ["latest", "all", "none"], description: "ticket/encore opsional: apakah teks asli putaran sebelumnya dalam shell perlu dikirim balik ke model. latest (default) hanya mengirim balik putaran terakhir, token tidak bertambah seiring putaran; all mengirim balik semuanya, hanya digunakan ketika kontrak perlu merujuk konten sebelumnya; none tidak dikirim balik sama sekali, murni tampilan, paling hemat token" },
    vars: {
        type: "array",
        items: { type: "object", properties: { name: { type: "string" }, initial: { type: "string" } }, required: ["name"] },
        description: "ticket: variabel yang harus diingat lintas putaran",
    },
    css: { type: "string", description: "garnish: CSS lengkap" },
    rules: {
        type: "array",
        items: { type: "object", properties: { find: { type: "string" }, replace: { type: "string" }, mode: { type: "string", enum: ["display", "context"] } }, required: ["find", "mode"] },
        description: "filter: susunan aturan pembersihan",
    },
    script: { type: "string", description: "mechanism: logika hook murni JS" },
    layout: {
        type: "object",
        description: "mechanism opsional: objek penempatan. slot mount: float (default mengambang bebas)/header/inputbar-left/inputbar-right (host menggambar tombol ikon untuk membuka/menutup panel, dilengkapi ikon satu atau dua emoji)/flow-top/flow-bottom (sebagai kartu tersemat masuk ke alur gulir)/hidden (tidak menggambar panel, hanya berjalan di latar belakang); x/y/w/h adalah persentase dari kanvas, autoHeight tinggi menyesuaikan konten",
    },
    panelHtml: { type: "string", description: "mechanism: HTML lengkap antarmuka permanen (tidak digunakan dalam mode tepercaya)" },
    trusted: { type: "boolean", description: "mechanism opsional: true = mode tepercaya, script dieksekusi langsung di halaman permainan (tidak masuk sandbox), gunakan mix.slot(posisi, (el, ctx)=>…) untuk mengambil DOM mentah dan menggambarnya ke teks utama (posisi turn/prose/float/bottom), mix.on(waktu, fn) untuk mendaftarkan hook; dapat melakukan fetch sendiri. Pengguna akan melihat peringatan risiko saat memasangnya. Hanya digunakan ketika pengguna secara eksplisit menginginkan \"render bebas ke teks utama\" atau memerlukan koneksi internet, selebihnya menggunakan sandbox" },
    dialogueButton: { type: "object", properties: { icon: { type: "string" }, title: { type: "string" } }, description: "mechanism 选填（旧写法，优先在界面代码里 window.mix.dialogueButton({icon,title}) 登记）：对白按钮 {icon, title}。icon 用内置名字 speaker/play/translate/note/bookmark/star/heart/quote/spark（画成特调同色系线性图标）。宿主在对局每句「对白」后画这颗图标，点击把这句递进界面 window.onMixDialogue({id, text, turnId})，界面可 mix.mark(id, 状态) 改图标、mix.play(id, 音频) 让宿主放、mix.toast(text) 提示。做「点一句念一句」这类玩法用它，需要有 panelHtml；不想画面板就 layout.slot 写 hidden" },
    connectors: { type: "array", items: { type: "string" }, description: "mechanism opsional: nama konektor yang akan digunakan antarmuka, seperti [\"tts\"]. Hanya nama yang dideklarasikan yang diizinkan oleh mix.call; konektor itu sendiri dibuat menggunakan Buat Konektor, dan pengguna mengisi kunci rahasia di \"Konektor\" Kabinet Minuman" },
};

const MIX_LIST_CONNECTORS_SCHEMA = { type: "object", properties: {} };

const MIX_SAVE_CONNECTOR_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama konektor, mesin menemukannya berdasarkan ini (huruf kecil/angka/_-/, seperti tts). Dapat dikosongkan saat menggunakan prasetél, secara default menggunakan nama prasetél" },
        preset: { type: "string", enum: ["minimax-cn", "minimax-global"], description: "Prasetél sekali klik: minimax-cn = Versi domestik suara MiniMax, minimax-global = Versi luar negeri. Jika prasetél diteruskan, url/headers/body/response akan terisi otomatis, kunci rahasia dibiarkan sebagai placeholder untuk diisi sendiri oleh pengguna" },
        url: { type: "string", description: "Alamat API, dapat berisi placeholder {{nama_parameter}}; dapat dikosongkan jika menggunakan prasetél" },
        method: { type: "string", enum: ["POST", "GET"], description: "Default POST" },
        headers: { type: "object", description: "Objek header permintaan. Tulis placeholder \"Kunci rahasia Anda\" untuk kunci, jangan meminta kunci rahasia asli dari pengguna, biarkan pengguna mengisi sendiri di \"Konektor\" Kabinet Minuman" },
        body: { type: "string", description: "Templat isi permintaan POST: {{nama_parameter}} akan digantikan dengan parameter yang dikirim oleh mix.call, dapat menulis {{nama_parameter|nilai_default}}; ketika templat adalah JSON, string yang dimasukkan akan dikanonisasi secara otomatis" },
        response: { type: "string", enum: ["json", "text", "blob"], description: "Format respons yang diberikan ke mesin: json diurai menjadi objek (default) / text string / blob biner diubah ke data: URL (audio, gambar)" },
        note: { type: "string", description: "Penjelasan singkat untuk pengguna" },
        overwrite: { type: "boolean", description: "Apakah akan menimpa jika konektor dengan nama yang sama sudah ada, default tidak menimpa" },
    },
};

const MIX_DELETE_CONNECTOR_SCHEMA = {
    type: "object",
    properties: { name: { type: "string", description: "Nama konektor yang akan dihapus" } },
    required: ["name"],
};

const MIX_CREATE_MATERIAL_SCHEMA = {
    type: "object",
    properties: {
        kind: { type: "string", enum: MIX_KIND_ENUM, description: "Jenis bahan" },
        name: { type: "string", description: "Nama bahan (sekaligus sebagai nama karakter saat bertipe character)" },
        ...MIX_MATERIAL_FIELDS,
    },
    required: ["kind", "name"],
};

const MIX_UPDATE_MATERIAL_SCHEMA = {
    type: "object",
    properties: {
        id: { type: "string", description: "ID bahan yang akan diperbarui (dapat dicek melalui baca bahan/daftar kabinet)" },
        name: { type: "string", description: "Opsional: Nama bahan baru" },
        ...MIX_MATERIAL_FIELDS,
    },
    required: ["id"],
};

const MIX_SAVE_RECIPE_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "Nama racikan khusus ini; jika sama dengan resep buatan sendiri yang sudah ada, akan ditimpa dan diperbarui" },
        slots: {
            type: "array",
            description: "Daftar slot. Wajib ada untuk kartu karakter; character/persona masing-masing 1 buah, sisanya maksimal 3 buah per jenis",
            items: {
                type: "object",
                properties: {
                    kind: { type: "string", enum: MIX_KIND_ENUM },
                    material: { type: "string", description: "Nama atau ID bahan" },
                    when: {
                        type: "object",
                        description: "Opsional: Kondisi aktif (character/persona tidak dapat disetel): {type:'turn',after:N} / {type:'var',name,op,value} / {type:'keyword',words:[…],within?} / {type:'chance',percent:N}",
                        properties: {
                            type: { type: "string", enum: ["turn", "var", "keyword", "chance"] },
                            after: { type: "number" }, name: { type: "string" }, op: { type: "string" },
                            value: { type: "string" }, words: { type: "array", items: { type: "string" } },
                            within: { type: "number" }, percent: { type: "number" },
                        },
                        required: ["type"],
                    },
                },
                required: ["kind", "material"],
            },
        },
    },
    required: ["name", "slots"],
};

export const MASCOT_TOOL_PACKAGES: MascotToolPackage[] = [
    {
        id: "css_pack",
        label: "Paket gaya CSS",
        description: "Melihat / Menimpa / Menghapus CSS kustom dari setiap halaman. Alur kerja: Pertama Baca CSS untuk mendapatkan konten saat ini dan selector yang tersedia, lalu gabungkan (konten lama yang ingin dipertahankan + bagian yang ingin diubah) menjadi konten baru yang lengkap, terakhir Timpa CSS untuk menulisnya kembali.",
        subTools: [
            { name: "Baca CSS", description: "Maca konten CSS saat ini di lokasi yang ditentukan + referensi selector/variabel yang tersedia di lokasi tersebut. Wajib dibaca sebelum memodifikasi. Mengembalikan ikhtisar status dari 5 lokasi saat Ketiadaan lokasi yang diteruskan.", parameterSchema: READ_CSS_SCHEMA },
            { name: "Timpa CSS", description: "Mengganti seluruh CSS di lokasi tersebut dengan konten baru. Memerlukan Qiejuan untuk menggabungkan sendiri (aturan lama yang dipertahankan + perubahan) menjadi konten lengkap sebelum menulis.", parameterSchema: OVERWRITE_CSS_SCHEMA },
            { name: "Hapus CSS", description: "Mengosongkan semua CSS kustom di lokasi yang ditentukan.", parameterSchema: CLEAR_CSS_SCHEMA },
        ],
        usageGuide: CSS_PROMPT,
    },
    {
        id: "image_pack",
        label: "Paket pemrosesan gambar",
        description: "Menghasilkan, mengimpor gambar pengguna, menghapus latar belakang menjadi transparan, memotong, mengompresi dan mengonversi, mencantumkan dan membaca, mengunggah, dan menghasilkan CSS kisi 3x3. Cocok untuk membuat bahan tema seperti gelembung obrolan, ikon, latar belakang tekstur, dll.",
        subTools: [
            { name: "Hasilkan materi gambar", description: "Memanggil antarmuka pembuatan gambar yang telah dikonfigurasi, menghasilkan materi yang dapat digunakan untuk CSS dan menyimpannya ke perpustakaan bahan lokal, mengembalikan ID bahan dan pratinjau.", parameterSchema: GENERATE_IMAGE_ASSET_SCHEMA },
            { name: "Daftar gambar pengguna", description: "Menampilkan gambar yang diunggah pengguna dalam obrolan Xiaojuan baru-baru ini, mengembalikan sourceImageId dan pratinjau, digunakan untuk memilih materi yang akan diimpor.", parameterSchema: LIST_USER_IMAGES_SCHEMA },
            { name: "Impor gambar pengguna sebagai materi", description: "Mengimpor gambar yang diunggah pengguna ke pustaka materi CSS, mengembalikan assetId, yang nantinya dapat dipotong, dihapus latar belakangnya, diunggah, dan ditulis kodenya dalam CSS.", parameterSchema: IMPORT_USER_IMAGE_ASSET_SCHEMA },
            { name: "Hapus latar belakang menjadi transparan", description: "Mengubah latar belakang putih/solid yang terhubung ke tepi luar gambar menjadi transparan, cocok untuk memproses gelembung/ikon latar belakang putih yang dihasilkan oleh Image 2.", parameterSchema: REMOVE_IMAGE_BACKGROUND_SCHEMA },
            { name: "Pangkas Bahan", description: "Menghasilkan materi baru yang telah dipotong berdasarkan ID materi. Mendukung pemotongan koordinat, serta pemotongan otomatis tepi transparan/warna solid.", parameterSchema: CROP_IMAGE_ASSET_SCHEMA },
            { name: "Kompres & Konversi Bahan", description: "Mengonversi materi ke format WebP/PNG/JPEG, dapat membatasi lebar/tinggi maksimum dan kualitas kompresi untuk menghasilkan ID materi baru.", parameterSchema: CONVERT_IMAGE_ASSET_SCHEMA },
            { name: "Daftar bahan yang dibaca", description: "Menampilkan materi terbaru saat assetId tidak diberikan; membaca detail materi tersebut dan mengembalikan pratinjau saat assetId diberikan.", parameterSchema: READ_IMAGE_ASSET_SCHEMA },
            { name: "Unggah ke Host Gambar", description: "Mengunggah materi ke server gambar ImgBB yang dikonfigurasi di halaman pengaturan, mengembalikan URL publik dan menyimpannya ke catatan materi.", parameterSchema: UPLOAD_IMAGE_ASSET_SCHEMA },
            { name: "Kalibrasi 9-grid", description: "Membuka jendela pop-up agar pengguna dapat menyeret garis potong 3x3 secara manual, dan mengembalikan parameter slice/display/padding yang tepat; gelembung gambar yang kompleks harus dikalibrasi menggunakan ini terlebih dahulu.", parameterSchema: CALIBRATE_NINE_SLICE_SCHEMA },
            { name: "Buat CSS 9-grid", description: "Menghasilkan CSS border-image 3x3 berdasarkan parameter slice/display/padding lengkap yang telah dikalibrasi; tidak menebak parameter secara otomatis.", parameterSchema: NINE_SLICE_CSS_SCHEMA },
        ],
        usageGuide: IMAGE_ASSET_USAGE_GUIDE,
    },
    {
        id: "character_pack",
        label: "Kit Kartu Karakter",
        description: "Membuat / Mengubah / Melihat kartu karakter. Karakter terdiri dari tiga field: name/persona/personality, dan dapat menulis briefPersona tambahan (untuk dilihat karakter terkait di dunia yang sama, mencegah OOC).",
        subTools: [
            { name: "Membaca karakter", description: "Menampilkan semua karakter saat name tidak diberikan; mengembalikan field lengkap saat name diberikan.", parameterSchema: READ_CHARACTER_SCHEMA },
            { name: "Membuat karakter", description: "Membuat kartu karakter baru. Persona harus berisi 7 bagian (Informasi Dasar/Penampilan/Pandangan Dunia/Kepribadian/Informasi Tambahan/Riwayat).", parameterSchema: CREATE_CHARACTER_SCHEMA },
            { name: "Memperbarui field karakter", description: "Mengubah satu field karakter tertentu (name/persona/personality).", parameterSchema: UPDATE_CHARACTER_FIELD_SCHEMA },
        ],
        usageGuide: CHARACTER_CARD_PROMPT,
    },
    {
        id: "character_world_pack",
        label: "Kit Dunia Karakter",
        description: "Mengelola berkas dunia \"Dunia Karakter\": membuat/mengubah nama/menghapus berkas dunia, memindahkan karakter ke dunia tertentu, membuat garis hubungan antar karakter (misal: A adalah kakak B). Garis hubungan akan disuntikkan ke konteks karakter terkait, dan karakter di dunia yang sama dapat melihat Momen satu sama lain.",
        subTools: [
            { name: "Daftar berkas dunia", description: "Menampilkan semua berkas dunia, termasuk daftar anggota, garis hubungan (dengan relationId), dan deskripsi pandangan dunia. Disarankan untuk melihat ini sebelum melakukan operasi.", parameterSchema: LIST_CHARACTER_WORLDS_SCHEMA },
            { name: "Membuat berkas dunia", description: "Membuat berkas dunia baru (misal: Kota Modern / Dunia Xianxia), awalnya kosong, lalu gunakan \"Pindahkan karakter ke dunia\" untuk memasukkan karakter ke dalamnya.", parameterSchema: CREATE_CHARACTER_WORLD_SCHEMA },
            { name: "Ubah nama berkas dunia", description: "Mengubah nama berkas dunia tertentu (dunia default tidak dapat diubah namanya).", parameterSchema: RENAME_CHARACTER_WORLD_SCHEMA },
            { name: "Perbarui deskripsi dunia", description: "Menulis atau mengubah deskripsi pandangan dunia dari berkas dunia tertentu, akan disuntikkan ke konteks semua karakter di dunia tersebut.", parameterSchema: UPDATE_CHARACTER_WORLD_DESC_SCHEMA },
            { name: "Hapus berkas dunia", description: "Menghapus berkas dunia tertentu (dunia default tidak dapat dihapus), anggotanya akan secara otomatis dikembalikan ke dunia default.", parameterSchema: DELETE_CHARACTER_WORLD_SCHEMA },
            { name: "Pindahkan karakter ke dunia", description: "Memindahkan karakter tertentu ke berkas dunia target; karakter akan otomatis keluar dari dunia asalnya.", parameterSchema: MOVE_CHARACTER_TO_WORLD_SCHEMA },
            { name: "Tambah hubungan", description: "Membuat garis hubungan antara dua karakter di dunia yang sama (misal: A adalah kakak B / musuh bubuyutan / atasan). Kedua karakter harus sudah berada di dunia yang sama.", parameterSchema: ADD_CHARACTER_RELATION_SCHEMA },
            { name: "Hapus hubungan", description: "Memutuskan garis hubungan tertentu, relationId diperoleh dari \"Daftar berkas dunia\".", parameterSchema: DELETE_CHARACTER_RELATION_SCHEMA },
        ],
        usageGuide: CHARACTER_WORLD_PROMPT,
    },
    {
        id: "worldbook_pack",
        label: "Kit Buku Dunia",
        description: "Mengelola buku dunia dan entrinya. Satu buku dunia berisi beberapa entri, setiap entri bisa bersifat permanen atau dipicu oleh kata kunci.",
        subTools: [
            { name: "Daftar buku dunia", description: "Menampilkan semua buku dunia saat name tidak diberikan; mengembalikan daftar entri buku dunia tersebut (termasuk uid) saat name diberikan.", parameterSchema: LIST_WORLDBOOKS_SCHEMA },
            { name: "Baca entri", description: "Membaca isi lengkap suatu entri.", parameterSchema: READ_WORLDBOOK_ENTRY_SCHEMA },
            { name: "Buat entri", description: "Membuat entri baru di worldbook. Jika worldbook yang ditentukan tidak ada, maka akan otomatis dibuat. Konten disarankan dibungkus dengan tag XML untuk memperkuat struktural.", parameterSchema: CREATE_WORLDBOOK_ENTRY_SCHEMA },
            { name: "Perbarui entri", description: "Memodifikasi bidang tertentu dari entri (key/content/comment/constant/position).", parameterSchema: UPDATE_WORLDBOOK_ENTRY_SCHEMA },
            { name: "Hapus entri", description: "Menghapus entri tertentu di worldbook.", parameterSchema: DELETE_WORLDBOOK_ENTRY_SCHEMA },
        ],
        usageGuide: WORLDBOOK_PROMPT,
    },
    {
        id: "preset_pack",
        label: "Kit Preset",
        description: "Mengelola preset LLM. Preset dibagi menjadi tipe cerita (story) dan tipe umum (general); tipe umum dikloning berdasarkan preset bawaan. Setiap preset berisi beberapa prompt yang digabungkan secara berurutan menjadi prompt sistem.",
        subTools: [
            { name: "Daftar Preset", description: "Mendaftarkan semua preset (termasuk tipe dan apakah bawaan).", parameterSchema: LIST_PRESETS_SCHEMA },
            { name: "Baca Preset", description: "Membaca daftar item dari preset tertentu (termasuk 100 kata pertama ringkasan promptIndex/name/tag/role/content dari setiap item). Tidak mengembalikan konten lengkap, total item mungkin ada puluhan untuk menghemat token. Untuk melihat detail item tertentu gunakan \"Baca Item Preset\".", parameterSchema: READ_PRESET_SCHEMA },
            { name: "Baca Item Preset", description: "Membaca isi lengkap dari satu prompt dalam preset tertentu (berdasarkan posisi promptIndex).", parameterSchema: READ_PRESET_PROMPT_SCHEMA },
            { name: "Buat prasetel cerita", description: "Membuat preset cerita kosong. Preset cerita tidak memiliki template bawaan, prompt harus diisi sendiri sesuai urutan 8 bagian (Kepribadian utama -> Pos penanda -> Panduan cerita -> Gaya penulisan -> Anti-rusak -> Tambahan -> Format output -> COT).", parameterSchema: CREATE_STORY_PRESET_SCHEMA },
            { name: "Klon prasetel bawaan", description: "Mengkloning preset baru berdasarkan preset umum bawaan sistem (berisi 70+ prompt mencakup semua mode aplikasi). Setelah kloning, biasanya gunakan \"Perbarui Item Preset\" untuk mengubah 1-5 item sesuai kebutuhan.", parameterSchema: CLONE_BUILTIN_PRESET_SCHEMA },
            { name: "Salin prasetel", description: "Menyalin secara mendalam preset yang sudah ada milik pengguna sebagai salinan (mempertahankan semua item + urutan + tag). Cocok untuk skenario \"membuat variasi berdasarkan preset XX yang sudah ada\", preset cerita/umum dapat disalin.", parameterSchema: DUPLICATE_PRESET_SCHEMA },
            { name: "Tambah entri prasetel", description: "Menambahkan atau menyisipkan satu prompt ke preset yang sudah ada, dan menyinkronkan prompt_order.", parameterSchema: ADD_PRESET_PROMPT_SCHEMA },
            { name: "Perbarui entri prasetel", description: "Memodifikasi bidang tunggal dari prompt tertentu dalam preset.", parameterSchema: UPDATE_PRESET_PROMPT_SCHEMA },
            { name: "Perbarui info prasetel", description: "Memodifikasi name atau description dari preset.", parameterSchema: UPDATE_PRESET_INFO_SCHEMA },
        ],
        usageGuide: `${PRESET_PROMPT} \n\n=== Aturan Tambahan Preset Tipe Umum (type=general) ===\n ${GENERAL_PRESET_PROMPT}`,
    },
    {
        id: "regex_pack",
        label: "Kit RegEx",
        description: "Mengelola grup aturan RegEx. Setiap grup berisi beberapa aturan, dan setiap aturan mendefinisikan pola cari/ganti serta rentang penerapan.",
        subTools: [
            { name: "Daftar Grup RegEx", description: "Mendaftarkan semua grup aturan RegEx beserta jumlah aturannya.", parameterSchema: LIST_REGEX_GROUPS_SCHEMA },
            { name: "Baca Grup RegEx", description: "Membaca semua aturan dari grup tertentu (termasuk rule id).", parameterSchema: READ_REGEX_GROUP_SCHEMA },
            { name: "Buat Grup RegEx", description: "Membuat grup aturan RegEx baru dan mengisi aturan.", parameterSchema: CREATE_REGEX_GROUP_SCHEMA },
            { name: "Tambah Aturan RegEx", description: "Menambahkan satu aturan ke grup yang sudah ada.", parameterSchema: ADD_REGEX_RULE_SCHEMA },
            { name: "Perbarui Aturan RegEx", description: "Memodifikasi bidang suatu aturan (cukup teruskan beberapa bidang di dalam updates).", parameterSchema: UPDATE_REGEX_RULE_SCHEMA },
        ],
        usageGuide: REGEX_PROMPT,
    },
    {
        id: "status_bar_pack",
        label: "Kit Bilah Status Obrolan Online",
        description: "Mengonfigurasi bilah status kustom untuk **obrolan online** (obrolan tunggal + grup): menulis kontrak output (data apa yang dikeluarkan AI di setiap giliran) + rendering output (bagaimana menggambar data menjadi kartu), langsung menulisnya ke sesi yang ditentukan dan mengaktifkannya, pengguna dapat terus mengubahnya secara manual di halaman informasi obrolan. Tidak berlaku untuk mode offline, cerita, panggilan, momen—skenario tersebut hanya dapat menggunakan cara lama [Bilah Status] + RegEx.",
        subTools: [
            { name: "Baca Bilah Status Online", description: "Membaca mode bilah status, kontrak, rendering, dan data contoh dari sesi tertentu saat ini. Harus dibaca sebelum mengubah. Gunakan sesi yang sedang dibuka jika nama sesi tidak diteruskan.", parameterSchema: READ_STATUS_BAR_SCHEMA },
            { name: "Tulis Bilah Status Online", description: "Menulis kontrak + rendering + data contoh ke sesi yang ditentukan dan mengaktifkannya (otomatis diatur ke mode kustom). Kontrak harus berisi [Bilah Status]/[/Bilah Status] yang berpasangan dan tidak boleh menggunakan {{char}}, jika tidak, alat akan menolak.", parameterSchema: WRITE_STATUS_BAR_SCHEMA },
            { name: "Pratinjau Status Bar Daring", description: "Pratinjau efek status bar yang ditulis dalam obrolan sebagai jendela pop-up (dirender dengan data contoh) tanpa meninggalkan obrolan.", parameterSchema: PREVIEW_STATUS_BAR_SCHEMA },
        ],
        usageGuide: STATUS_BAR_PROMPT,
    },
    {
        id: "widget_pack",
        label: "Kit Widget Layar Utama",
        description: "Buat / Perbarui / Pratinjau / Tempatkan widget layar utama DIY (HTML mandiri, rendering sandbox). Pembaruan langsung disinkronkan secara real-time di layar utama, cocok untuk iterasi cepat.",
        subTools: [
            { name: "Daftar Direktori Widget", description: "Daftar widget bawaan dan templat widget DIY (termasuk templateId, ukuran, mode).", parameterSchema: LIST_WIDGET_CATALOG_SCHEMA },
            { name: "Lihat Tata Letak Layar Utama", description: "Lihat status penggunaan grid 6x4 pada halaman tertentu dan daftar instance widget di halaman tersebut (termasuk ID instance).", parameterSchema: READ_DESKTOP_LAYOUT_SCHEMA },
            { name: "Buat Widget DIY", description: "Buat templat widget DIY baru dengan HTML lengkap, secara otomatis ditempatkan di slot kosong di layar utama secara default.", parameterSchema: CREATE_DIY_WIDGET_SCHEMA },
            { name: "Perbarui Widget DIY", description: "Ubah nama/ukuran/HTML templat DIY; instance di layar utama diperbarui secara real-time.", parameterSchema: UPDATE_DIY_WIDGET_SCHEMA },
            { name: "Pratinjau Widget DIY", description: "Pratinjau efek saat ini dari templat DIY tertentu dalam pop-up di obrolan tanpa meninggalkan obrolan.", parameterSchema: PREVIEW_DIY_WIDGET_SCHEMA },
            { name: "Tempatkan Widget", description: "Letakkan templat DIY atau widget bawaan ke layar utama; secara otomatis mencari slot kosong jika baris dan kolom tidak ditentukan.", parameterSchema: PLACE_WIDGET_SCHEMA },
            { name: "Hapus Widget DIY", description: "Singkirkan instance DIY dari layar utama, atau hapus templat DIY (beserta semua instance di layar utamanya).", parameterSchema: REMOVE_DIY_WIDGET_SCHEMA },
        ],
        usageGuide: WIDGET_PROMPT,
    },
    {
        id: "mixology_pack",
        label: "Kit Racikan Eksklusif",
        description: "Kelola bahan lemari minuman dan resep untuk App \"Racikan Eksklusif\" (peran roleplay bergaya mixology): pembuatan dan modifikasi 12 jenis bahan (kartu peran/topeng/prolog/dasar/rasa/bentuk gelas/bitter/struk/tampilan/catatan akhir/saringan/mekanisme), peracikan resep, serta konektor untuk antarmuka eksternal penyesuaian mekanisme. Sama sekali tidak terkait dengan kartu peran sistem obrolan. Anda harus membaca petunjuk pembuatan sebelum menulis bahan seperti kode.",
        subTools: [
            { name: "Daftar Lemari Minuman", description: "Daftar bahan lemari minuman dan komponen resmi pabrik (termasuk id/jenis/sumber), menyertakan daftar resep jika kind tidak diberikan.", parameterSchema: MIX_LIST_CABINET_SCHEMA },
            { name: "Baca Bahan", description: "Baca bidang lengkap suatu bahan berdasarkan id atau nama. Teks lengkap kartu peran orang lain yang diimpor akan disegel, hanya mengembalikan metadata.", parameterSchema: MIX_READ_MATERIAL_SCHEMA },
            { name: "Baca Petunjuk Pembuatan", description: "Dapatkan spesifikasi pembuatan lengkap untuk jenis bahan tertentu (batasan mekanisme + persyaratan kualitas + perbandingan bidang). Wajib dibaca sebelum membuat struk/catatan akhir/mekanisme/kartu peran dengan kanvas baru.", parameterSchema: MIX_READ_CRAFT_SPEC_SCHEMA },
            { name: "Buat Bahan", description: "Buat bahan baru ke dalam lemari. Bidang diambil berdasarkan jenis (lihat deskripsi setiap bidang), eksekutor akan memvalidasi berdasarkan jenis dan memberikan pesan kesalahan yang tepat.", parameterSchema: MIX_CREATE_MATERIAL_SCHEMA },
            { name: "Perbarui Bahan", description: "Ubah bahan buatan sendiri secara inkremental (hanya kirim bidang yang ingin diubah). Komponen resmi dan impor tidak dapat diubah.", parameterSchema: MIX_UPDATE_MATERIAL_SCHEMA },
            { name: "Simpan Resep", description: "Susun bahan lemari minuman/resmi ke dalam slot untuk membuat segelas racikan (dapat mengatur ketentuan aktivasi), pengguna dapat memilihnya di bar untuk memulai.", parameterSchema: MIX_SAVE_RECIPE_SCHEMA },
            { name: "Daftar Konektor", description: "Daftar konektor lokal pengguna (antarmuka eksternal untuk mix.call mekanisme: nama/alamat/apakah kunci rahasia telah diisi) dan preset yang tersedia. Nilai kunci rahasia tidak akan dikembalikan.", parameterSchema: MIX_LIST_CONNECTORS_SCHEMA },
            { name: "Buat Konektor", description: "Buat konektor untuk pengguna: kirim preset untuk menghasilkan dengan satu klik (seperti Suara MiniMax), atau berikan url/headers/body sendiri. Biarkan kunci rahasia sebagai placeholder, untuk diisi oleh pengguna di \"Konektor\" lemari minuman.", parameterSchema: MIX_SAVE_CONNECTOR_SCHEMA },
            { name: "Hapus Konektor", description: "Hapus konektor berdasarkan nama.", parameterSchema: MIX_DELETE_CONNECTOR_SCHEMA },
        ],
        usageGuide: MIXOLOGY_PROMPT,
    },
];

// 导航是独立工具（不在套件里），直接暴露
export const MASCOT_NAVIGATE_TOOL: MascotSubTool = {
    name: "Navigasi",
    description: "Beralih ke halaman tertentu di ponsel. subpage hanya berlaku ketika page=settings.",
    parameterSchema: NAVIGATE_SCHEMA,
};

// ── 文本协议下的工具列表渲染 ─────────────────────────────

/** 紧凑工具列表（每轮都注入到 system prompt） */
export function buildMascotToolsListPrompt(): string {
    const lines: string[] = [];
    lines.push("===== Alat Anda =====");
    lines.push("Berikut adalah alat yang dikelompokkan berdasarkan paket. Saat perlu menggunakan suatu paket, panggil dulu `perluas[nama_paket]` untuk mendapatkan deskripsi tindakan terperinci, lalu jalankan tindakan spesifik tersebut.");
    lines.push("");
    for (const pkg of MASCOT_TOOL_PACKAGES) {
        lines.push(`【${pkg.label}】${pkg.description}`);
    }
    // 导航工具不在套件里，schema 直接在这里展开（只一个工具，省得用 [获取指令] 再加载）
    lines.push("[Alat Independen] Navigasi — Lompat ke halaman yang ditentukan, dapat dipanggil secara langsung.");
    lines.push("  Parameter:");
    lines.push("    · page (wajib) — Nama halaman. Nilai opsional: chat / characters / story / vnmode / moments / calendar / music / resources / settings");
    lines.push("    · subpage (opsional) — Subhalaman (hanya berlaku jika page=settings). Nilai opsional: presets / worldbook / regex / api / voice / binding / data / identity");
    lines.push("  Panggilan: [jalankan_aksi:navigasi({\"page\":\"chat\"})] atau [jalankan_aksi:navigasi({\"page\":\"settings\",\"subpage\":\"presets\"})]");
    lines.push("");
    lines.push("===== Aturan Panggilan =====");
    lines.push("· Perluas paket: Gunakan format [dapatkan_perintah:nama_paket], misalnya [dapatkan_perintah:PaketGayaCSS]");
    lines.push("· Jalankan tindakan: Gunakan format [jalankan_aksi:nama_tindakan({\"parameter\":\"nilai\"})], misalnya [jalankan_aksi:bacaCSS({\"location\":\"chat_session\"})]");
    lines.push("· Paket yang diperluas secara bersamaan maksimal 2, jika lebih dari itu, yang terlama akan otomatis dihapus");
    lines.push("· Saat tidak butuh alat, balas langsung dengan teks, lakukan obrolan normal");
    lines.push("· Penting: Saat memanggil tindakan, **jangan mengulang** isi parameter tindakan dalam teks balasan (misalnya jangan menulis ulang teks lengkap persona), balas hanya dengan satu atau dua kalimat pendek yang menjelaskan apa yang sedang Anda lakukan");
    return lines.join("\n");
}

/** 套件展开后的详细 schema（用于 [获取指令] 响应） */
export function buildMascotPackageSchemaPrompt(packageLabel: string, protocol: "text" | "native" = "text"): string {
    const pkg = MASCOT_TOOL_PACKAGES.find(p => p.label === packageLabel || p.id === packageLabel);
    if (!pkg) return `(Paket tidak ditemukan: ${packageLabel}）`;

    const lines: string[] = [];
    lines.push(`【${pkg.label} 】Detail Tindakan`);
    lines.push(pkg.description);
    lines.push("");
    for (const tool of pkg.subTools) {
        lines.push(`◆ ${tool.name}`);
        lines.push(`  Keterangan: ${tool.description}`);
        const params = (tool.parameterSchema as Record<string, unknown>).properties as Record<string, Record<string, unknown>> | undefined;
        const required = (tool.parameterSchema as Record<string, unknown>).required as string[] | undefined;
        if (params && Object.keys(params).length > 0) {
            lines.push(`  Parameter:`);
            for (const [paramName, paramDef] of Object.entries(params)) {
                const isRequired = required?.includes(paramName) ? "Wajib diisi" : "Opsional";
                const enumStr = paramDef.enum ? `(Enum: ${(paramDef.enum as unknown[]).join("/")}）` : "";
                lines.push(`    · ${paramName} (${paramDef.type}, ${isRequired})${enumStr} — ${paramDef.description || ""}`);
            }
        } else {
            lines.push(`  Parameter: Tidak ada`);
        }
        // 文本协议下展示 [执行动作:...] 语法；原生协议下 LLM 已经能直接看 tool schema，不需要这一行
        if (protocol === "text") {
            lines.push(`  Panggilan: [jalankan_aksi: ${tool.name}(${formatExampleArgs(tool.parameterSchema)})]`);
        }
        lines.push("");
    }
    if (pkg.usageGuide) {
        lines.push("===== Panduan Menulis =====");
        lines.push(pkg.usageGuide);
    }
    return lines.join("\n");
}

function formatExampleArgs(schema: Record<string, unknown>): string {
    const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
    if (!props || Object.keys(props).length === 0) return "{}";
    const example: Record<string, unknown> = {};
    for (const [k, def] of Object.entries(props)) {
        if (def.enum && Array.isArray(def.enum)) example[k] = def.enum[0];
        else if (def.type === "string") example[k] = "...";
        else if (def.type === "number") example[k] = 0;
        else if (def.type === "boolean") example[k] = true;
        else if (def.type === "array") example[k] = [];
        else example[k] = null;
    }
    return JSON.stringify(example);
}

function numberOption(value: unknown, fallback: number): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
}


// ── 原生协议下的工具定义 ─────────────────────────────────

const MASCOT_NATIVE_TOOL_NAMES: Record<string, string> = {
    "导航": "mascot_navigate",
    "读取CSS": "mascot_read_css",
    "覆写CSS": "mascot_write_css",
    "清除CSS": "mascot_clear_css",
    "读取线上状态栏": "mascot_read_status_bar",
    "写线上状态栏": "mascot_write_status_bar",
    "预览线上状态栏": "mascot_preview_status_bar",
    "生成图像素材": "mascot_generate_css_asset",
    "列出用户图片": "mascot_list_user_images",
    "导入用户图片为素材": "mascot_import_user_image_asset",
    "去底透明": "mascot_remove_css_asset_background",
    "裁切素材": "mascot_crop_css_asset",
    "压缩转换素材": "mascot_convert_css_asset",
    "列出读取素材": "mascot_read_css_asset",
    "上传图床": "mascot_upload_css_asset",
    "校准九宫格": "mascot_calibrate_nine_slice",
    "列出酒柜": "mascot_mix_list_cabinet",
    "读取材料": "mascot_mix_read_material",
    "读取制作说明": "mascot_mix_read_craft_spec",
    "创建材料": "mascot_mix_create_material",
    "更新材料": "mascot_mix_update_material",
    "保存配方": "mascot_mix_save_recipe",
    "列出连接器": "mascot_mix_list_connectors",
    "创建连接器": "mascot_mix_save_connector",
    "删除连接器": "mascot_mix_delete_connector",
    "生成九宫格CSS": "mascot_build_nine_slice_css",
    "读取角色": "mascot_read_character",
    "创建角色": "mascot_create_character",
    "更新角色字段": "mascot_update_character_field",
    "列出世界卷宗": "mascot_list_character_worlds",
    "创建世界卷宗": "mascot_create_character_world",
    "重命名世界卷宗": "mascot_rename_character_world",
    "更新世界描述": "mascot_update_character_world_description",
    "删除世界卷宗": "mascot_delete_character_world",
    "移动角色到世界": "mascot_move_character_to_world",
    "添加关系": "mascot_add_character_relation",
    "删除关系": "mascot_delete_character_relation",
    "列出世界书": "mascot_list_worldbooks",
    "读取词条": "mascot_read_worldbook_entry",
    "创建词条": "mascot_create_worldbook_entry",
    "更新词条": "mascot_update_worldbook_entry",
    "删除词条": "mascot_delete_worldbook_entry",
    "列出预设": "mascot_list_presets",
    "读取预设": "mascot_read_preset",
    "读取预设条目": "mascot_read_preset_prompt",
    "创建剧情预设": "mascot_create_story_preset",
    "克隆内置预设": "mascot_clone_builtin_preset",
    "复制预设": "mascot_duplicate_preset",
    "添加预设条目": "mascot_add_preset_prompt",
    "更新预设条目": "mascot_update_preset_prompt",
    "更新预设信息": "mascot_update_preset_info",
    "列出正则组": "mascot_list_regex_groups",
    "读取正则组": "mascot_read_regex_group",
    "创建正则组": "mascot_create_regex_group",
    "添加正则规则": "mascot_add_regex_rule",
    "更新正则规则": "mascot_update_regex_rule",
    "列出组件目录": "mascot_list_widget_catalog",
    "查看桌面布局": "mascot_read_desktop_layout",
    "创建DIY组件": "mascot_create_diy_widget",
    "更新DIY组件": "mascot_update_diy_widget",
    "预览DIY组件": "mascot_preview_diy_widget",
    "摆放组件": "mascot_place_widget",
    "移除DIY组件": "mascot_remove_diy_widget",
};

const MASCOT_NATIVE_LOADER_NAMES: Record<string, string> = {
    css_pack: "mascot_load_css_pack",
    image_pack: "mascot_load_image_pack",
    character_pack: "mascot_load_character_pack",
    character_world_pack: "mascot_load_character_world_pack",
    worldbook_pack: "mascot_load_worldbook_pack",
    preset_pack: "mascot_load_preset_pack",
    regex_pack: "mascot_load_regex_pack",
    status_bar_pack: "mascot_load_status_bar_pack",
    widget_pack: "mascot_load_widget_pack",
    mixology_pack: "mascot_load_mixology_pack",
};

export function getMascotNativeToolName(displayName: string): string {
    const name = MASCOT_NATIVE_TOOL_NAMES[displayName];
    if (!name) throw new Error(`Missing mascot native tool alias: ${displayName}`);
    return name;
}

export function getMascotNativeLoaderName(packageId: string): string {
    const name = MASCOT_NATIVE_LOADER_NAMES[packageId];
    if (!name) throw new Error(`Missing mascot native loader alias: ${packageId}`);
    return name;
}

/** 根据已展开的套件 id，构建原生 LLM 工具定义列表 */
export function getMascotNativeToolDefinitions(expandedPackageIds: string[] = []): LlmToolDefinition[] {
    const defs: LlmToolDefinition[] = [];

    // 导航工具：始终暴露
    defs.push({
        name: getMascotNativeToolName(MASCOT_NAVIGATE_TOOL.name),
        description: MASCOT_NAVIGATE_TOOL.description,
        parameters: MASCOT_NAVIGATE_TOOL.parameterSchema,
    });

    // 每个套件先暴露一个 loader（除非已展开）
    const expanded = new Set(expandedPackageIds);
    for (const pkg of MASCOT_TOOL_PACKAGES) {
        if (expanded.has(pkg.id)) {
            // 已展开 → 暴露所有子工具
            for (const tool of pkg.subTools) {
                defs.push({
                    name: getMascotNativeToolName(tool.name),
                    description: tool.description,
                    parameters: tool.parameterSchema,
                });
            }
        } else {
            // 未展开 → 暴露 loader
            // 注：properties 故意带一个无意义可选字段，避免某些 provider（如 Gemini）把空 args 视为未初始化的 protobuf Struct 而拒绝。
            defs.push({
                name: getMascotNativeLoaderName(pkg.id),
                description: `Perluas penjelasan tindakan " ${pkg.label} '. ${pkg.description}`,
                parameters: {
                    type: "object",
                    properties: {
                        reason: { type: "string", description: "Opsional: Mengapa memperluas paket ini" },
                    },
                    additionalProperties: false,
                },
            });
        }
    }
    return defs;
}

/** 原生工具名 → 中文工具名映射（用于将 LLM 调用转回中文工具名执行） */
export function buildMascotNativeNameMap(): Map<string, string> {
    const map = new Map<string, string>();
    map.set(getMascotNativeToolName(MASCOT_NAVIGATE_TOOL.name), MASCOT_NAVIGATE_TOOL.name);
    for (const pkg of MASCOT_TOOL_PACKAGES) {
        map.set(getMascotNativeLoaderName(pkg.id), `_loader:${pkg.id}`);
        for (const tool of pkg.subTools) {
            map.set(getMascotNativeToolName(tool.name), tool.name);
        }
    }
    return map;
}

// ── 工具执行器 ────────────────────────────────────────

export type MascotToolContext = {
    pageContext: MascotPageContext;
    history?: CssAssetUserImageHistoryMessage[];
    /** 同一条用户消息触发的整轮任务共享，用于保证每个角色只备份一次。 */
    characterBackupIds?: Set<string>;
};

/** 执行小卷工具调用 */
export async function executeMascotToolCall(call: ToolCall, ctx: MascotToolContext): Promise<ToolResult> {
    try {
        switch (call.name) {
            // ─── CSS ───
            case "读取CSS": return await handleReadCss(call.args, ctx);
            case "覆写CSS": return await handleOverwriteCss(call.args, ctx);
            case "清除CSS": return await handleClearCss(call.args, ctx);
            // ─── 线上聊天状态栏 ───
            case "读取线上状态栏": return await handleReadStatusBar(call.args, ctx);
            case "写线上状态栏": return await handleWriteStatusBar(call.args, ctx);
            case "预览线上状态栏": return await handlePreviewStatusBar(call.args, ctx);

            // ─── 图像处理 ───
            case "生成图像素材": return await handleGenerateCssAsset(call.args);
            case "列出用户图片": return await handleListUserImages(call.args, ctx);
            case "导入用户图片为素材": return await handleImportUserImageAsAsset(call.args, ctx);
            case "去底透明": return await handleRemoveCssAssetBackground(call.args);
            case "裁切素材": return await handleCropCssAsset(call.args);
            case "压缩转换素材": return await handleConvertCssAsset(call.args);
            case "列出读取素材": return await handleListOrReadCssAssets(call.args);
            case "上传图床": return await handleUploadCssAsset(call.args);
            case "校准九宫格": return await handleCalibrateNineSlice(call.args);
            case "生成九宫格CSS": return await handleBuildNineSliceCss(call.args);

            // ─── 角色 ───
            case "读取角色": return await handleReadCharacter(call.args);
            case "创建角色": return await handleCreateCharacter(call.args);
            case "更新角色字段": return await handleUpdateCharacterField(call.args, ctx);

            // ─── 角色世界（世界卷宗）───
            case "列出世界卷宗": return await handleListCharacterWorlds();
            case "创建世界卷宗": return await handleCreateCharacterWorld(call.args);
            case "重命名世界卷宗": return await handleRenameCharacterWorld(call.args);
            case "更新世界描述": return await handleUpdateCharacterWorldDescription(call.args);
            case "删除世界卷宗": return await handleDeleteCharacterWorld(call.args);
            case "移动角色到世界": return await handleMoveCharacterToWorld(call.args);
            case "添加关系": return await handleAddCharacterRelation(call.args);
            case "删除关系": return await handleDeleteCharacterRelation(call.args);

            // ─── 世界书 ───
            case "列出世界书": return await handleListWorldbooks(call.args);
            case "读取词条": return await handleReadWorldbookEntry(call.args);
            case "创建词条": return await handleCreateWorldbookEntry(call.args);
            case "更新词条": return await handleUpdateWorldbookEntry(call.args);
            case "删除词条": return await handleDeleteWorldbookEntry(call.args);

            // ─── 预设 ───
            case "列出预设": return await handleListPresets();
            case "读取预设": return await handleReadPreset(call.args);
            case "读取预设条目": return await handleReadPresetPrompt(call.args);
            case "创建剧情预设": return await handleCreateStoryPreset(call.args);
            case "克隆内置预设": return await handleCloneBuiltinPreset(call.args);
            case "复制预设": return await handleDuplicatePreset(call.args);
            case "添加预设条目": return await handleAddPresetPrompt(call.args);
            case "更新预设条目": return await handleUpdatePresetPrompt(call.args);
            case "更新预设信息": return await handleUpdatePresetInfo(call.args);

            // ─── 正则 ───
            case "列出正则组": return await handleListRegexGroups();
            case "读取正则组": return await handleReadRegexGroup(call.args);
            case "创建正则组": return await handleCreateRegexGroup(call.args);
            case "添加正则规则": return await handleAddRegexRule(call.args);
            case "更新正则规则": return await handleUpdateRegexRule(call.args);

            // ─── 桌面组件 ───
            case "列出组件目录": return await handleListWidgetCatalog();
            case "查看桌面布局": return await handleReadDesktopLayout(call.args);
            case "创建DIY组件": return await handleCreateDiyWidget(call.args);
            case "更新DIY组件": return await handleUpdateDiyWidget(call.args);
            case "预览DIY组件": return await handlePreviewDiyWidget(call.args);
            case "摆放组件": return await handlePlaceWidget(call.args);
            case "移除DIY组件": return await handleRemoveDiyWidget(call.args);

            // ─── 独家特调 ───
            case "列出酒柜": case "读取材料": case "读取制作说明": case "创建材料": case "更新材料": case "保存配方":
            case "列出连接器": case "创建连接器": case "删除连接器": {
                const mix = await import("./mixology/mascot-tools");
                switch (call.name) {
                    case "列出酒柜": return mix.mixToolListCabinet(call.args);
                    case "读取材料": return mix.mixToolReadMaterial(call.args);
                    case "读取制作说明": return mix.mixToolReadCraftSpec(call.args);
                    case "创建材料": return mix.mixToolCreateMaterial(call.args);
                    case "更新材料": return mix.mixToolUpdateMaterial(call.args);
                    case "列出连接器": return mix.mixToolListConnectors();
                    case "创建连接器": return mix.mixToolSaveConnector(call.args);
                    case "删除连接器": return mix.mixToolDeleteConnector(call.args);
                    default: return mix.mixToolSaveRecipe(call.args);
                }
            }

            // ─── 导航 ───
            case "导航": return await handleNavigate(call.args);

            default:
                return { name: call.name, success: false, error: `Alat tidak dikenal: ${call.name}` };
        }
    } catch (err) {
        return { name: call.name, success: false, error: (err as Error).message };
    }
}

// ── Image Asset Handlers ───────────────────────

async function handleGenerateCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return createCssAssetFromGeneratedImage({
        description: typeof args.description === "string" ? args.description : "",
        kind: args.kind,
        label: typeof args.label === "string" ? args.label : undefined,
        characterId: typeof args.characterId === "string" ? args.characterId : undefined,
        useReferenceImage: args.useReferenceImage === true,
    });
}

async function handleListUserImages(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    return listUserUploadedImages({
        history: ctx.history,
        limit: typeof args.limit === "number" ? args.limit : undefined,
    });
}

async function handleImportUserImageAsAsset(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    return importUserImageAsCssAsset({
        history: ctx.history,
        sourceImageId: typeof args.sourceImageId === "string" ? args.sourceImageId : undefined,
        messageOffset: typeof args.messageOffset === "number" ? args.messageOffset : undefined,
        imageIndex: typeof args.imageIndex === "number" ? args.imageIndex : undefined,
        kind: args.kind,
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleCropCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return cropCssAsset({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        cropMode: args.cropMode === "auto_trim" ? "auto_trim" : "coordinates",
        unit: args.unit === "percent" ? "percent" : "pixel",
        x: typeof args.x === "number" ? args.x : undefined,
        y: typeof args.y === "number" ? args.y : undefined,
        width: typeof args.width === "number" ? args.width : undefined,
        height: typeof args.height === "number" ? args.height : undefined,
        padding: typeof args.padding === "number" ? args.padding : undefined,
        tolerance: typeof args.tolerance === "number" ? args.tolerance : undefined,
        outputWidth: typeof args.outputWidth === "number" ? args.outputWidth : undefined,
        outputHeight: typeof args.outputHeight === "number" ? args.outputHeight : undefined,
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleRemoveCssAssetBackground(args: Record<string, unknown>): Promise<ToolResult> {
    return removeCssAssetBackground({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        tolerance: typeof args.tolerance === "number" ? args.tolerance : undefined,
        feather: typeof args.feather === "number" ? args.feather : undefined,
        backgroundColor: typeof args.backgroundColor === "string" ? args.backgroundColor : undefined,
        format: args.format === "webp" ? "webp" : "png",
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleConvertCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return convertCssAsset({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        format: args.format === "png" || args.format === "jpeg" || args.format === "webp" ? args.format : undefined,
        quality: typeof args.quality === "number" ? args.quality : undefined,
        maxWidth: typeof args.maxWidth === "number" ? args.maxWidth : undefined,
        maxHeight: typeof args.maxHeight === "number" ? args.maxHeight : undefined,
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleListOrReadCssAssets(args: Record<string, unknown>): Promise<ToolResult> {
    return listOrReadCssAssets({
        assetId: typeof args.assetId === "string" ? args.assetId : undefined,
    });
}

async function handleCalibrateNineSlice(args: Record<string, unknown>): Promise<ToolResult> {
    return calibrateCssAssetNineSlice({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        selector: typeof args.selector === "string" ? args.selector : undefined,
    });
}

async function handleBuildNineSliceCss(args: Record<string, unknown>): Promise<ToolResult> {
    return buildCssAssetNineSliceCss({
        assetId: typeof args.assetId === "string" ? args.assetId : undefined,
        url: typeof args.url === "string" ? args.url : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        sliceTop: typeof args.sliceTop === "number" ? args.sliceTop : undefined,
        sliceRight: typeof args.sliceRight === "number" ? args.sliceRight : undefined,
        sliceBottom: typeof args.sliceBottom === "number" ? args.sliceBottom : undefined,
        sliceLeft: typeof args.sliceLeft === "number" ? args.sliceLeft : undefined,
        displayTop: typeof args.displayTop === "number" ? args.displayTop : undefined,
        displayRight: typeof args.displayRight === "number" ? args.displayRight : undefined,
        displayBottom: typeof args.displayBottom === "number" ? args.displayBottom : undefined,
        displayLeft: typeof args.displayLeft === "number" ? args.displayLeft : undefined,
        paddingTop: typeof args.paddingTop === "number" ? args.paddingTop : undefined,
        paddingRight: typeof args.paddingRight === "number" ? args.paddingRight : undefined,
        paddingBottom: typeof args.paddingBottom === "number" ? args.paddingBottom : undefined,
        paddingLeft: typeof args.paddingLeft === "number" ? args.paddingLeft : undefined,
        minWidth: typeof args.minWidth === "number" ? args.minWidth : undefined,
        minHeight: typeof args.minHeight === "number" ? args.minHeight : undefined,
    });
}

async function handleUploadCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return uploadCssAssetToImageHost({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        filename: typeof args.filename === "string" ? args.filename : undefined,
        expirationSeconds: typeof args.expirationSeconds === "number" ? args.expirationSeconds : undefined,
    });
}

// ── CSS Handlers ────────────────────────────────

const CSS_LOCATION_LABELS: Record<string, { label: string; storageKey?: string; needsSession?: "chat" | "story" }> = {
    chat_app: { label: "CSS Aplikasi Obrolan", storageKey: "chat-app-custom-css" },
    chat_session: { label: "CSS Ruang Obrolan Individual", needsSession: "chat" },
    mascot_chat: { label: "CSS Ruang Obrolan Asisten AI" },
    story: { label: "CSS Mode Cerita", needsSession: "story" },
    music: { label: "CSS Musik", storageKey: "music-custom-css" },
    calendar: { label: "CSS Kalender", storageKey: "calendar-custom-css" },
};

async function handleListCssLocations(): Promise<ToolResult> {
    const { kvGet } = await import("./kv-db");
    const { getMascotSettingsSnapshot } = await import("./mascot-settings");
    const lines: string[] = [];
    for (const [key, info] of Object.entries(CSS_LOCATION_LABELS)) {
        let status = "—";
        if (key === "mascot_chat") {
            status = getMascotSettingsSnapshot().chatCustomCSS ? "Sudah disetel" : "Kosong";
        } else if (info.storageKey) {
            const has = !!kvGet(info.storageKey);
            status = has ? "Sudah disetel" : "Kosong";
        } else {
            status = "Perlu dilihat di sesi terkait";
        }
        lines.push(`· ${key} — ${info.label}：${status}`);
    }
    return { name: "Daftar lokasi CSS", success: true, data: lines.join("\n") };
}

/** 根据用户传入的 sessionName 或当前页面 context 解析出 chat session id。
 *  返回 { sessionId, displayName } 或 { error, choices } */
async function resolveChatSession(sessionName: string | undefined, ctx: MascotToolContext): Promise<
    | { sessionId: string; displayName: string }
    | { error: string; choices?: string[] }
> {
    const { loadChatSessions } = await import("./chat-storage");
    const { loadCharacters } = await import("./character-storage");
    const sessions = loadChatSessions();
    if (sessions.length === 0) return { error: "Belum ada sesi obrolan, mulailah mengobrol dengan karakter terlebih dahulu sebelum mengubah CSS" };
    const chars = loadCharacters();
    const charNameById = new Map(chars.map((c) => [c.id, c.name || ""]));

    const buildDisplayName = (s: typeof sessions[number]): string => {
        if (s.isGroup) return s.groupName || "obrolan grup";
        return s.alias || charNameById.get(s.contactId) || s.contactId;
    };

    if (sessionName) {
        const lowered = sessionName.toLowerCase();
        const matched = sessions.find((s) => {
            const display = buildDisplayName(s).toLowerCase();
            return display === lowered || display.includes(lowered);
        });
        if (matched) return { sessionId: matched.id, displayName: buildDisplayName(matched) };
        const choices = sessions.map((s) => buildDisplayName(s));
        return { error: `Sesi obrolan yang cocok dengan " ${sessionName} " tidak ditemukan`, choices };
    }

    // 没传 sessionName：优先用当前页面的 sessionId
    const ctxSessionId = ctx.pageContext.fields.sessionId;
    if (ctxSessionId) {
        const session = sessions.find((s) => s.id === ctxSessionId);
        if (session) return { sessionId: session.id, displayName: buildDisplayName(session) };
    }
    // 没法定位 → 列出选项
    const choices = sessions.map((s) => buildDisplayName(s));
    return { error: "Harap gunakan sessionName untuk menentukan sesi obrolan mana yang akan dioperasikan", choices };
}

async function resolveStorySession(sessionName: string | undefined, ctx: MascotToolContext): Promise<
    | { sessionId: string; displayName: string }
    | { error: string; choices?: string[] }
> {
    const { loadStorySessions } = await import("./story-storage");
    const { loadCharacters } = await import("./character-storage");
    const sessions = loadStorySessions();
    if (sessions.length === 0) return { error: "Belum ada sesi cerita" };
    const chars = loadCharacters();
    const charNameById = new Map(chars.map((c) => [c.id, c.name || ""]));

    const buildDisplayName = (s: typeof sessions[number]): string => {
        return s.title || charNameById.get((s as Record<string, unknown>).characterId as string || "") || s.id;
    };

    if (sessionName) {
        const lowered = sessionName.toLowerCase();
        const matched = sessions.find((s) => buildDisplayName(s).toLowerCase().includes(lowered));
        if (matched) return { sessionId: matched.id, displayName: buildDisplayName(matched) };
        const choices = sessions.map((s) => buildDisplayName(s));
        return { error: `Sesi obrolan yang cocok dengan " ${sessionName} " sesi cerita`, choices };
    }

    const ctxSessionId = ctx.pageContext.fields.storySessionId || ctx.pageContext.fields.sessionId;
    if (ctxSessionId) {
        const session = sessions.find((s) => s.id === ctxSessionId);
        if (session) return { sessionId: session.id, displayName: buildDisplayName(session) };
    }
    const choices = sessions.map((s) => buildDisplayName(s));
    return { error: "Harap gunakan sessionName untuk menentukan sesi cerita mana yang akan dioperasikan", choices };
}

async function readCssAt(location: string, ctx: MascotToolContext, sessionName?: string): Promise<{ css: string; sessionId?: string; displayName?: string; note?: string; choices?: string[] }> {
    const { kvGet } = await import("./kv-db");
    if (location === "chat_app") return { css: kvGet("chat-app-custom-css") || "" };
    if (location === "mascot_chat") {
        const { getMascotSettingsSnapshot } = await import("./mascot-settings");
        const settings = getMascotSettingsSnapshot();
        return { css: settings.chatCustomCSS || "", displayName: settings.nickname || "asisten AI" };
    }
    if (location === "music") return { css: kvGet("music-custom-css") || "" };
    if (location === "calendar") return { css: kvGet("calendar-custom-css") || "" };
    if (location === "chat_session") {
        const resolved = await resolveChatSession(sessionName, ctx);
        if ("error" in resolved) return { css: "", note: resolved.error, choices: resolved.choices };
        try {
            const { loadChatSessions } = await import("./chat-storage");
            const session = loadChatSessions().find((s) => s.id === resolved.sessionId);
            return { css: (session as Record<string, unknown>)?.customCSS as string || "", sessionId: resolved.sessionId, displayName: resolved.displayName };
        } catch { return { css: "", sessionId: resolved.sessionId, displayName: resolved.displayName }; }
    }
    if (location === "story") {
        const resolved = await resolveStorySession(sessionName, ctx);
        if ("error" in resolved) return { css: "", note: resolved.error, choices: resolved.choices };
        try {
            const { loadStorySessions } = await import("./story-storage");
            const session = loadStorySessions().find((s) => s.id === resolved.sessionId);
            return { css: (session as Record<string, unknown>)?.customCSS as string || "", sessionId: resolved.sessionId, displayName: resolved.displayName };
        } catch { return { css: "", sessionId: resolved.sessionId, displayName: resolved.displayName }; }
    }
    throw new Error(`Lokasi CSS tidak dikenal: ${location}`);
}

async function handleReadCss(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const location = args.location as string;
    const sessionName = args.sessionName as string | undefined;
    if (!location) return await handleListCssLocations();
    if (!CSS_LOCATION_LABELS[location]) return { name: "Baca CSS", success: false, error: `Lokasi tidak dikenal: ${location}` };

    // 对 chat_session / story：sessionName 未传 + 当前页面也没打开对应会话 → 改为"发现模式"，返回会话列表（成功状态）
    if ((location === "chat_session" || location === "story") && !sessionName) {
        const ctxSessionId = location === "chat_session"
            ? ctx.pageContext.fields.sessionId
            : (ctx.pageContext.fields.storySessionId || ctx.pageContext.fields.sessionId);
        if (!ctxSessionId) {
            const resolved = location === "chat_session"
                ? await resolveChatSession(undefined, ctx)
                : await resolveStorySession(undefined, ctx);
            if ("error" in resolved && resolved.choices) {
                const parts = [
                    `Lokasi: ${location}（${CSS_LOCATION_LABELS[location].label}）`,
                    `Saat ini tidak ada sesi yang ditentukan, berikut adalah semua sesi yang dapat diubah:`,
                    ...resolved.choices.map((c) => `· ${c}`),
                    "",
                    `Konfirmasikan kepada pengguna sesi mana yang ingin diubah, lalu panggil kembali alat ini menggunakan parameter sessionName untuk membacanya.`,
                ];
                return { name: "Baca CSS", success: true, data: parts.join("\n") };
            }
            if ("error" in resolved) {
                return { name: "Baca CSS", success: false, error: resolved.error };
            }
        }
    }

    const result = await readCssAt(location, ctx, sessionName);
    // 传了 sessionName 但找不到匹配 → 真正的错误
    if (result.note && result.choices) {
        return {
            name: "Baca CSS",
            success: false,
            error: `${result.note} . Sesi opsional: ${result.choices.map((c) => `「${c}」`).join("、")}`,
        };
    }

    const cssExamples = await import("./css-examples");
    const refMap: Record<string, string> = {
        chat_app: cssExamples.CHAT_APP_CSS_EXAMPLE,
        chat_session: cssExamples.CHAT_SESSION_CSS_EXAMPLE,
        mascot_chat: cssExamples.CHAT_SESSION_CSS_EXAMPLE,
        story: cssExamples.STORY_CSS_EXAMPLE,
        music: cssExamples.MUSIC_CSS_EXAMPLE,
        calendar: cssExamples.CALENDAR_CSS_EXAMPLE,
    };
    const reference = refMap[location] || "";
    const parts: string[] = [];
    parts.push(`Lokasi: ${location}（${CSS_LOCATION_LABELS[location].label}）`);
    if (result.displayName) parts.push(`Sesi: ${result.displayName}`);
    if (result.note) parts.push(`Perhatian: ${result.note}`);
    parts.push(`\n=== CSS Saat Ini ===\n ${result.css || "(batal)"}`);
    parts.push(`\n=== Referensi Selector dan Variabel yang Tersedia ===\n ${reference}`);
    return { name: "Baca CSS", success: true, data: parts.join("\n") };
}

async function writeCssAt(location: string, css: string, ctx: MascotToolContext, sessionName?: string): Promise<{ displayName?: string }> {
    const { kvSet, kvRemove } = await import("./kv-db");
    const trimmed = css.trim();
    if (location === "chat_app") {
        if (trimmed) kvSet("chat-app-custom-css", trimmed); else kvRemove("chat-app-custom-css");
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
        return {};
    }
    if (location === "mascot_chat") {
        const { getMascotSettingsSnapshot, updateMascotSettings } = await import("./mascot-settings");
        updateMascotSettings({ chatCustomCSS: trimmed });
        return { displayName: getMascotSettingsSnapshot().nickname || "asisten AI" };
    }
    if (location === "music") {
        if (trimmed) kvSet("music-custom-css", trimmed); else kvRemove("music-custom-css");
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("music-css-change", { detail: trimmed }));
        return {};
    }
    if (location === "calendar") {
        if (trimmed) kvSet("calendar-custom-css", trimmed); else kvRemove("calendar-custom-css");
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("calendar-css-updated", { detail: trimmed }));
        return {};
    }
    if (location === "chat_session") {
        const resolved = await resolveChatSession(sessionName, ctx);
        if ("error" in resolved) {
            const err = new Error(`${resolved.error}${resolved.choices ? `. Sesi opsional: ${resolved.choices.map((c) => `「${c}」`).join("、")}` : ""}`);
            throw err;
        }
        const { loadChatSessions, saveChatSessions } = await import("./chat-storage");
        const sessions = loadChatSessions();
        const idx = sessions.findIndex((s) => s.id === resolved.sessionId);
        if (idx < 0) throw new Error("Sesi saat ini tidak ditemukan");
        (sessions[idx] as Record<string, unknown>).customCSS = trimmed;
        saveChatSessions(sessions);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-session-css-updated", { detail: { sessionId: resolved.sessionId, css: trimmed } }));
        return { displayName: resolved.displayName };
    }
    if (location === "story") {
        const resolved = await resolveStorySession(sessionName, ctx);
        if ("error" in resolved) {
            const err = new Error(`${resolved.error}${resolved.choices ? `. Sesi opsional: ${resolved.choices.map((c) => `「${c}」`).join("、")}` : ""}`);
            throw err;
        }
        const { updateStorySession } = await import("./story-storage");
        updateStorySession(resolved.sessionId, { customCSS: trimmed });
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("story-session-css-updated", { detail: { sessionId: resolved.sessionId, css: trimmed } }));
        return { displayName: resolved.displayName };
    }
    throw new Error(`Lokasi CSS tidak dikenal: ${location}`);
}


// ── 线上聊天状态栏 handlers ───────────────────────────
// 只覆盖「线上聊天」（单聊 + 群聊）。线下模式、剧情、通话、朋友圈都不走这套机制，
// 那些场景仍然只能用 [状态栏] + 正则的老办法。

async function statusBarSession(
    sessionName: string | undefined,
    ctx: MascotToolContext,
    toolName: string,
): Promise<{ err: ToolResult; ok?: undefined } | { ok: { sessionId: string; displayName: string }; err?: undefined }> {
    const resolved = await resolveChatSession(sessionName, ctx);
    if ("error" in resolved) {
        const hint = resolved.choices?.length ? `. Opsional: ${resolved.choices.join("、")}` : "";
        return { err: { name: toolName, success: false, error: resolved.error + hint } as ToolResult };
    }
    return { ok: resolved };
}

async function handleReadStatusBar(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "Baca Bilah Status Online";
    const r = await statusBarSession(args.sessionName as string | undefined, ctx, NAME);
    if (r.err) return r.err;
    const { sessionId, displayName } = r.ok;
    const { getStatusRegionConfig, isCustomStatusRegionActive } = await import("./chat-status-region");
    const cfg = getStatusRegionConfig(sessionId);
    const active = isCustomStatusRegionActive(cfg);
    const lines = [
        `Sesi: ${displayName}`,
        `Mode saat ini: ${cfg.mode === "custom" ? (active ? "Kustom (aktif)" : "Kustom (tidak aktif: kontrak atau render kosong)") : cfg.mode === "off" ? "Area status ditutup" : "Bilah status asli"}`,
        "",
        "[Kontrak Saat Ini]",
        cfg.contract.trim() || "(Kosong)",
        "",
        "[Render Saat Ini]",
        cfg.renderHtml.trim() || "(Kosong)",
        "",
        "[Contoh Data Saat Ini]",
        cfg.previewRaw?.trim() || "(Kosong, pop-up edit akan menggunakan contoh bawaan)",
    ];
    return { name: NAME, success: true, data: lines.join("\n") };
}

async function handleWriteStatusBar(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "Tulis Bilah Status Online";
    const contract = typeof args.contract === "string" ? args.contract.trim() : "";
    const renderHtml = typeof args.renderHtml === "string" ? args.renderHtml.trim() : "";
    const previewRaw = typeof args.previewRaw === "string" ? args.previewRaw.trim() : "";
    if (!contract) return { name: NAME, success: false, error: "contract tidak boleh kosong" };
    if (!renderHtml) return { name: NAME, success: false, error: "renderHtml tidak boleh kosong - jika kontrak atau render tidak ada, baris status kustom tidak akan aktif" };
    // 最常见也最致命的写法错误：契约没写包裹要求，AI 会把字段当普通消息发出来
    if (!contract.includes("[状态栏]") || !contract.includes("[/状态栏]")) {
        return { name: NAME, success: false, error: "Kontrak harus berisi [状态栏] dan [/状态栏]: Anda harus memberikan tag berpasangan di 【格式】 dan meminta AI dengan satu kalimat untuk membungkus seluruh konten secara utuh. Jika ini dilewati, AI akan mengirimkan field baris status sebagai pesan obrolan biasa." };
    }
    if (contract.includes("{{char}}")) {
        return { name: NAME, success: false, error: "Tidak bisa pakai {{char}} di dalam kontrak: di chat grup itu akan berubah jadi gabungan nama semua anggota (misal \"A, B, C\"). Gunakan kata ganti kedua \"kamu\"." };
    }
    const r = await statusBarSession(args.sessionName as string | undefined, ctx, NAME);
    if (r.err) return r.err;
    const { sessionId, displayName } = r.ok;
    const { saveStatusRegionConfig, STATUS_REGION_UPDATED_EVENT } = await import("./chat-status-region");
    saveStatusRegionConfig(sessionId, { mode: "custom", contract, renderHtml, previewRaw });
    // 广播：聊天信息页开着时同步刷新，用户立刻能在输入框里看到并继续手改
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(STATUS_REGION_UPDATED_EVENT, { detail: { sessionId } }));
    }
    return {
        name: NAME,
        success: true,
        data: `Sudah ditulis ke status online " ${displayName} " dan diaktifkan (kontrak ${contract.length} karakter, render ${renderHtml.length} karakter). Pengguna bisa melihat dan mengubahnya di Info Chat → Kustomisasi Status Bar. Catatan: Setelah diaktifkan, nilai status bawaan seperti level afeksi akan berhenti diperbarui.`,
    };
}

async function handlePreviewStatusBar(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "Pratinjau Status Bar Daring";
    const r = await statusBarSession(args.sessionName as string | undefined, ctx, NAME);
    if (r.err) return r.err;
    const { sessionId, displayName } = r.ok;
    const { getStatusRegionConfig } = await import("./chat-status-region");
    const cfg = getStatusRegionConfig(sessionId);
    if (!cfg.renderHtml.trim()) return { name: NAME, success: false, error: `「${displayName} " belum ada kode render, gunakan Tulis Status Online dulu` };
    const { requestStatusBarPreview } = await import("./mascot-events");
    const handled = requestStatusBarPreview({
        displayName,
        renderHtml: cfg.renderHtml,
        previewRaw: cfg.previewRaw || "",
    });
    if (!handled) return { name: NAME, success: false, error: "Pratinjau pop-up saat ini tidak tersedia (antarmuka peliharaan belum dimuat)" };
    return { name: NAME, success: true, data: `Pratinjau status bar " ${displayName} " telah dimunculkan, pengguna bisa langsung melihat hasilnya.` };
}

async function handleOverwriteCss(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const location = args.location as string;
    const css = args.css as string;
    const sessionName = args.sessionName as string | undefined;
    if (!location || !CSS_LOCATION_LABELS[location]) return { name: "Timpa CSS", success: false, error: `Lokasi tidak dikenal: ${location}` };
    const result = await writeCssAt(location, css, ctx, sessionName);
    return { name: "Timpa CSS", success: true, data: `CSS untuk ${location}${result.displayName ? `（${result.displayName}）` : ""} telah ditimpa, total ${css.length} karakter` };
}

async function handleClearCss(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const location = args.location as string;
    const sessionName = args.sessionName as string | undefined;
    if (!location || !CSS_LOCATION_LABELS[location]) return { name: "Hapus CSS", success: false, error: `Lokasi tidak dikenal: ${location}` };
    const result = await writeCssAt(location, "", ctx, sessionName);
    return { name: "Hapus CSS", success: true, data: `CSS ${location}${result.displayName ? `（${result.displayName}）` : ""} telah dihapus` };
}

// ── Character Handlers ──────────────────────────

async function handleReadCharacter(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadCharacters } = await import("./character-storage");
    const chars = loadCharacters();
    const name = args.name as string | undefined;
    if (!name) {
        if (chars.length === 0) return { name: "Membaca karakter", success: true, data: "(Tidak ada karakter)" };
        const lines = chars.map((c) => `· ${c.name || "(Tanpa nama)"} [id: ${c.id}]`);
        return { name: "Membaca karakter", success: true, data: `Total ${chars.length} karakter: \n ${lines.join("\n")}` };
    }
    const char = chars.find((c) => c.name === name);
    if (!char) return { name: "Membaca karakter", success: false, error: `Karakter tidak ditemukan: ${name}` };
    const parts: string[] = [];
    parts.push(`id: ${char.id}`);
    parts.push(`name: ${char.name || ""}`);
    parts.push(`personality: ${char.personality || ""}`);
    parts.push(`briefPersona: ${char.briefPersona || "(Belum disetel)"}`);
    parts.push(`persona:\n${char.persona || ""}`);
    return { name: "Membaca karakter", success: true, data: parts.join("\n") };
}

async function handleCreateCharacter(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadCharacters, saveCharacters } = await import("./character-storage");
    const chars = loadCharacters();
    if (chars.find((c) => c.name === args.name)) return { name: "Membuat karakter", success: false, error: "Karakter dengan nama yang sama sudah ada" };
    const now = new Date().toISOString();
    const briefPersona = typeof args.briefPersona === "string" ? args.briefPersona.trim() : "";
    const newChar = {
        id: `char_${Date.now()}`,
        name: args.name as string,
        avatar: null,
        persona: args.persona as string,
        personality: args.personality as string,
        briefPersona: briefPersona || undefined,
        briefPersonaUpdatedAt: briefPersona ? now : undefined,
        createdAt: now,
        updatedAt: now,
    };
    chars.push(newChar as typeof chars[number]);
    saveCharacters(chars);
    return { name: "Membuat karakter", success: true, data: `Karakter telah dibuat ${newChar.name} (${newChar.id})${briefPersona ? ", berisi persona sederhana" : ""}` };
}

async function handleUpdateCharacterField(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const { loadCharacters, saveCharacters } = await import("./character-storage");
    const { backupCharacterVersion, getCharacterCurrentVersion } = await import("./character-version-storage");
    const chars = loadCharacters();
    const idx = chars.findIndex((c) => c.name === args.name);
    if (idx < 0) return { name: "Memperbarui field karakter", success: false, error: `Karakter tidak ditemukan: ${args.name}` };
    const field = args.field as string;
    const value = args.value as string;
    const now = new Date().toISOString();
    const char = { ...chars[idx] } as Record<string, unknown>;
    if (field === "name" || field === "persona" || field === "personality") {
        char[field] = value;
    } else if (field === "briefPersona") {
        char.briefPersona = value;
        char.briefPersonaUpdatedAt = now;
    } else {
        return { name: "Memperbarui field karakter", success: false, error: `Field tidak didukung: ${field}` };
    }
    // 一条用户消息触发的整轮小卷任务中，同一角色只在第一次写入前备份。
    const backupIds = ctx.characterBackupIds ?? (ctx.characterBackupIds = new Set<string>());
    const didBackup = !backupIds.has(chars[idx].id);
    const nextVersion = didBackup
        ? backupCharacterVersion(chars[idx], "mascot", "Cadangan otomatis sebelum tugas Roll ini")
        : getCharacterCurrentVersion(chars[idx].id);
    backupIds.add(chars[idx].id);

    char.updatedAt = now;
    chars[idx] = char as typeof chars[number];
    saveCharacters(chars);
    return {
        name: "Memperbarui field karakter",
        success: true,
        data: `${didBackup ? "Pencadangan otomatis kartu lama telah dilakukan untuk tugas ini, dan" : "Tugas ini telah dicadangkan, lanjutkan"} Perbarui ${args.name} dari ${field} ; Versi saat ini V ${nextVersion}`,
    };
}

// ── Worldbook Handlers ──────────────────────────

async function handleListWorldbooks(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const name = args.name as string | undefined;
    if (!name) {
        if (books.length === 0) return { name: "Daftar buku dunia", success: true, data: "(Tidak ada worldbook)" };
        const lines = books.map((b) => `· ${b.name}（${b.entries?.length || 0} entri)`);
        return { name: "Daftar buku dunia", success: true, data: `Total ${books.length} buah worldbook:\n ${lines.join("\n")}` };
    }
    const book = books.find((b) => b.name === name);
    if (!book) return { name: "Daftar buku dunia", success: false, error: `Worldbook tidak ditemukan: ${name}` };
    if (!book.entries || book.entries.length === 0) return { name: "Daftar buku dunia", success: true, data: `Lorebook ${name} Belum ada entri` };
    const lines = book.entries.map((e) => `· [${e.uid}] ${e.comment || "(Tanpa catatan)"} — keys: ${e.key || "(Tidak ada)"} ${e.constant ? "[Permanen]" : ""} ${e.position === 0 ? "(Depan)" : "(Belakang)"}`);
    return { name: "Daftar buku dunia", success: true, data: `Lorebook ${name} Total ${book.entries.length} entri:\n ${lines.join("\n")}` };
}

async function handleReadWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const book = books.find((b) => b.name === args.worldbook);
    if (!book) return { name: "Baca entri", success: false, error: `Worldbook tidak ditemukan: ${args.worldbook}` };
    const entry = book.entries?.find((e) => e.comment === args.entryComment || e.uid === args.entryComment);
    if (!entry) return { name: "Baca entri", success: false, error: `Entri tidak ditemukan: ${args.entryComment}` };
    const parts: string[] = [];
    parts.push(`uid: ${entry.uid}`);
    parts.push(`comment: ${entry.comment || ""}`);
    parts.push(`key: ${entry.key || ""}`);
    parts.push(`constant: ${entry.constant}`);
    parts.push(`position: ${entry.position}`);
    parts.push(`content:\n${entry.content || ""}`);
    return { name: "Baca entri", success: true, data: parts.join("\n") };
}

async function handleCreateWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks, saveWorldBooks, createWorldBook } = await import("./settings-storage");
    const books = loadWorldBooks();
    let bookIdx = books.findIndex((b) => b.name === args.worldbook);
    if (bookIdx < 0) {
        const newBook = createWorldBook(args.worldbook as string);
        books.push(newBook);
        bookIdx = books.length - 1;
    }
    const book = { ...books[bookIdx] };
    const newEntry = {
        uid: `entry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        key: args.key as string,
        content: args.content as string,
        comment: args.comment as string,
        use_regex: false,
        disable: false,
        constant: (args.constant as boolean) ?? false,
        position: numberOption(args.position, 0),
        insertion_order: 100,
        role: 0,
    };
    book.entries = [...(book.entries || []), newEntry];
    book.updatedAt = Date.now();
    books[bookIdx] = book;
    saveWorldBooks(books);
    return { name: "Buat entri", success: true, data: `Telah membuat entri " ${args.worldbook} " di " ${args.comment}」(uid: ${newEntry.uid})` };
}

async function handleUpdateWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks, saveWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const bookIdx = books.findIndex((b) => b.name === args.worldbook);
    if (bookIdx < 0) return { name: "Perbarui entri", success: false, error: `Worldbook tidak ditemukan: ${args.worldbook}` };
    const book = { ...books[bookIdx] };
    const entries = [...(book.entries || [])];
    const entryIdx = entries.findIndex((e) => e.uid === args.entryUid);
    if (entryIdx < 0) return { name: "Perbarui entri", success: false, error: `UID entri tidak ditemukan: ${args.entryUid}` };
    const entry = { ...entries[entryIdx] };
    const field = args.field as string;
    const value = args.value as string;
    if (field === "key") entry.key = value;
    else if (field === "content") entry.content = value;
    else if (field === "comment") entry.comment = value;
    else if (field === "constant") entry.constant = value === "true";
    else if (field === "position") entry.position = parseInt(value, 10) || 0;
    else return { name: "Perbarui entri", success: false, error: `Field tidak didukung: ${field}` };
    entries[entryIdx] = entry;
    book.entries = entries;
    book.updatedAt = Date.now();
    books[bookIdx] = book;
    saveWorldBooks(books);
    return { name: "Perbarui entri", success: true, data: `Entri telah diperbarui ${args.entryUid} dari ${field}` };
}

async function handleDeleteWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks, saveWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const bookIdx = books.findIndex((b) => b.name === args.worldbook);
    if (bookIdx < 0) return { name: "Hapus entri", success: false, error: `Worldbook tidak ditemukan: ${args.worldbook}` };
    const book = { ...books[bookIdx] };
    const before = book.entries?.length || 0;
    book.entries = (book.entries || []).filter((e) => e.uid !== args.entryUid);
    if (book.entries.length === before) return { name: "Hapus entri", success: false, error: `UID entri tidak ditemukan: ${args.entryUid}` };
    book.updatedAt = Date.now();
    books[bookIdx] = book;
    saveWorldBooks(books);
    return { name: "Hapus entri", success: true, data: `Entri telah dihapus ${args.entryUid}` };
}

// ── 角色世界（世界卷宗）Handlers ───────────────

async function resolveCharacterIdByName(name: string): Promise<{ id: string; name: string } | null> {
    const { loadCharacters } = await import("./character-storage");
    const chars = loadCharacters();
    const exact = chars.find((c) => c.name === name);
    if (exact) return { id: exact.id, name: exact.name };
    const fuzzy = chars.find((c) => c.name && c.name.includes(name));
    if (fuzzy) return { id: fuzzy.id, name: fuzzy.name };
    return null;
}

async function resolveCharacterWorldIdByName(name: string): Promise<{ id: string; name: string; isDefault: boolean } | null> {
    const { loadCharacterWorldGroups, DEFAULT_CHARACTER_WORLD_ID } = await import("./character-world-storage");
    const groups = loadCharacterWorldGroups();
    const exact = groups.find((g) => g.name === name);
    if (exact) return { id: exact.id, name: exact.name, isDefault: exact.id === DEFAULT_CHARACTER_WORLD_ID };
    const fuzzy = groups.find((g) => g.name.includes(name));
    if (fuzzy) return { id: fuzzy.id, name: fuzzy.name, isDefault: fuzzy.id === DEFAULT_CHARACTER_WORLD_ID };
    return null;
}

async function handleListCharacterWorlds(): Promise<ToolResult> {
    const { loadCharacterWorldGroups, DEFAULT_CHARACTER_WORLD_ID } = await import("./character-world-storage");
    const { loadCharacters } = await import("./character-storage");
    const groups = loadCharacterWorldGroups();
    if (groups.length === 0) return { name: "Daftar berkas dunia", success: true, data: "(Belum ada arsip dunia)" };
    const chars = loadCharacters();
    const nameById = new Map(chars.map((c) => [c.id, c.name || c.id]));
    const lines: string[] = [];
    for (const group of groups) {
        lines.push(`· ${group.name} [id: ${group.id}]${group.id === DEFAULT_CHARACTER_WORLD_ID ? "(Dunia default, tidak dapat diubah/dihapus)" : ""}`);
        if (group.description.trim()) lines.push(`  Deskripsi: ${group.description.trim().replace(/\s+/g, " ").slice(0, 80)}`);
        const memberNames = group.memberIds.map((id) => nameById.get(id) || id);
        lines.push(`  Anggota ( ${memberNames.length}）：${memberNames.join("、") || "(Kosong)"}`);
        if (group.relations.length > 0) {
            for (const rel of group.relations) {
                lines.push(`  Hubungan: ${nameById.get(rel.fromCharacterId) || rel.fromCharacterId} adalah ${nameById.get(rel.toCharacterId) || rel.toCharacterId} dari ${rel.label} [relationId: ${rel.id}]`);
            }
        }
    }
    return { name: "Daftar berkas dunia", success: true, data: lines.join("\n") };
}

async function handleCreateCharacterWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { createCharacterWorldGroup } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (!name) return { name: "Membuat berkas dunia", success: false, error: "Nama tidak boleh kosong" };
    const group = createCharacterWorldGroup(name);
    return { name: "Membuat berkas dunia", success: true, data: `Telah membuat arsip dunia " ${group.name}」(${group.id})` };
}

async function handleRenameCharacterWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { renameCharacterWorldGroup } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name : "";
    const newName = typeof args.newName === "string" ? args.newName.trim() : "";
    if (!newName) return { name: "Ubah nama berkas dunia", success: false, error: "Nama baru tidak boleh kosong" };
    const world = await resolveCharacterWorldIdByName(name);
    if (!world) return { name: "Ubah nama berkas dunia", success: false, error: `Arsip dunia tidak ditemukan: ${name} Gunakan "Daftar arsip dunia" untuk memastikan nama.` };
    if (world.isDefault) return { name: "Ubah nama berkas dunia", success: false, error: "Dunia default tidak dapat diubah namanya" };
    renameCharacterWorldGroup(world.id, newName);
    return { name: "Ubah nama berkas dunia", success: true, data: `Arsip dunia " ${world.name} " diubah namanya menjadi " ${newName}」` };
}

async function handleUpdateCharacterWorldDescription(args: Record<string, unknown>): Promise<ToolResult> {
    const { updateCharacterWorldDescription } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name : "";
    const description = typeof args.description === "string" ? args.description.trim() : "";
    const world = await resolveCharacterWorldIdByName(name);
    if (!world) return { name: "Perbarui deskripsi dunia", success: false, error: `Arsip dunia tidak ditemukan: ${name} Gunakan "Daftar arsip dunia" untuk memastikan nama.` };
    updateCharacterWorldDescription(world.id, description);
    return { name: "Perbarui deskripsi dunia", success: true, data: `Berkas dunia telah diperbarui " ${world.name} Deskripsi pandangan dunia "` };
}

async function handleDeleteCharacterWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { deleteCharacterWorldGroup } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name : "";
    const world = await resolveCharacterWorldIdByName(name);
    if (!world) return { name: "Hapus berkas dunia", success: false, error: `Arsip dunia tidak ditemukan: ${name}` };
    if (world.isDefault) return { name: "Hapus berkas dunia", success: false, error: "Dunia default tidak dapat dihapus" };
    deleteCharacterWorldGroup(world.id);
    return { name: "Hapus berkas dunia", success: true, data: `Berkas dunia telah dihapus " ${world.name} ", anggotanya telah digabungkan kembali ke dunia default` };
}

async function handleMoveCharacterToWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { moveCharacterToWorld } = await import("./character-world-storage");
    const characterName = typeof args.characterName === "string" ? args.characterName : "";
    const worldName = typeof args.worldName === "string" ? args.worldName : "";
    const character = await resolveCharacterIdByName(characterName);
    if (!character) return { name: "Pindahkan karakter ke dunia", success: false, error: `Karakter tidak ditemukan: ${characterName} . Gunakan "Baca Karakter" untuk mengonfirmasi nama.` };
    const world = await resolveCharacterWorldIdByName(worldName);
    if (!world) return { name: "Pindahkan karakter ke dunia", success: false, error: `Arsip dunia tidak ditemukan: ${worldName} . Gunakan "Daftar Berkas Dunia" untuk mengonfirmasi nama, atau "Buat Berkas Dunia" terlebih dahulu.` };
    moveCharacterToWorld(character.id, world.id);
    return { name: "Pindahkan karakter ke dunia", success: true, data: `, karakter " ${character.name} " telah dipindahkan ke dunia " ${world.name}」` };
}

async function handleAddCharacterRelation(args: Record<string, unknown>): Promise<ToolResult> {
    const { addCharacterWorldRelation } = await import("./character-world-storage");
    const worldName = typeof args.worldName === "string" ? args.worldName : "";
    const fromName = typeof args.fromCharacterName === "string" ? args.fromCharacterName : "";
    const toName = typeof args.toCharacterName === "string" ? args.toCharacterName : "";
    const label = typeof args.label === "string" ? args.label.trim() : "";
    if (!label) return { name: "Tambah hubungan", success: false, error: "label tidak boleh kosong" };
    const world = await resolveCharacterWorldIdByName(worldName);
    if (!world) return { name: "Tambah hubungan", success: false, error: `Arsip dunia tidak ditemukan: ${worldName} Gunakan "Daftar arsip dunia" untuk memastikan nama.` };
    const from = await resolveCharacterIdByName(fromName);
    if (!from) return { name: "Tambah hubungan", success: false, error: `Karakter tidak ditemukan: ${fromName} . Gunakan "Baca Karakter" untuk mengonfirmasi nama.` };
    const to = await resolveCharacterIdByName(toName);
    if (!to) return { name: "Tambah hubungan", success: false, error: `Karakter tidak ditemukan: ${toName} . Gunakan "Baca Karakter" untuk mengonfirmasi nama.` };
    if (from.id === to.id) return { name: "Tambah hubungan", success: false, error: "Tidak dapat membuat hubungan karakter dengan dirinya sendiri" };
    // 存储层对非成员会静默拒绝——先查成员资格，别报假成功
    const { loadCharacterWorldGroups } = await import("./character-world-storage");
    const group = loadCharacterWorldGroups().find((g) => g.id === world.id);
    const memberSet = new Set(group?.memberIds ?? []);
    const missing = [from, to].filter((c) => !memberSet.has(c.id)).map((c) => c.name);
    if (missing.length > 0) {
        return { name: "Tambah hubungan", success: false, error: `${missing.join("、")} tidak berada di dunia " ${world.name} ". Gunakan "Pindahkan Karakter ke Dunia" untuk memindahkannya terlebih dahulu.` };
    }
    addCharacterWorldRelation(world.id, from.id, to.id, label);
    return { name: "Tambah hubungan", success: true, data: `Hubungan telah ditambahkan: ${from.name} adalah ${to.name} dari ${label} (Dunia: ${world.name}）` };
}

async function handleDeleteCharacterRelation(args: Record<string, unknown>): Promise<ToolResult> {
    const { deleteCharacterWorldRelation } = await import("./character-world-storage");
    const worldName = typeof args.worldName === "string" ? args.worldName : "";
    const relationId = typeof args.relationId === "string" ? args.relationId : "";
    if (!relationId) return { name: "Hapus hubungan", success: false, error: "Kehilangan relationId, gunakan \"Daftar Berkas Dunia\" terlebih dahulu untuk mendapatkan" };
    const world = await resolveCharacterWorldIdByName(worldName);
    if (!world) return { name: "Hapus hubungan", success: false, error: `Arsip dunia tidak ditemukan: ${worldName}` };
    deleteCharacterWorldRelation(world.id, relationId);
    return { name: "Hapus hubungan", success: true, data: `Hubungan dalam dunia " ${world.name} " telah dihapus ${relationId}` };
}

// ── Preset Handlers ────────────────────────────

const MARKER_NAMES: Record<string, string> = {
    "◇ 用户人设": "personaDescription", "◇ 世界书（角色前）": "worldInfoBefore",
    "◇ 角色描述": "charDescription", "◇ 角色性格": "charPersonality",
    "◇ 角色关系": "characterRelations",
    "◇ 世界书（角色后）": "worldInfoAfter", "◇ 日程": "calendarSchedule",
    "◇ 核心记忆": "memoryCore", "◇ 长期记忆": "memoryLongTerm", "◇ [短期记忆]": "shortTermMemory",
};

async function loadPresetStorage() {
    const storage = await import("./settings-storage");
    await storage.ensureSettingsStorageHydrated();
    return storage;
}

function createPresetPromptIdentifier(name: string, requested: unknown, existingIds: Set<string>): string {
    const requestedId = typeof requested === "string" ? requested.trim() : "";
    const markerId = name.startsWith("◇ ") ? MARKER_NAMES[name] : "";
    const generatedId = name.replace(/[^\w一-鿿]/g, "").slice(0, 30);
    const base = requestedId || markerId || generatedId || `prompt_${Date.now()}`;
    if (!existingIds.has(base)) return base;

    let counter = 2;
    let candidate = `${base}_${counter}`;
    while (existingIds.has(candidate)) {
        counter += 1;
        candidate = `${base}_${counter}`;
    }
    return candidate;
}

function rebuildPresetPromptOrder(prompts: Prompt[], previousOrder: Array<{ identifier: string; enabled: boolean }> | undefined) {
    const previousEnabled = new Map((previousOrder || []).map((entry) => [entry.identifier, entry.enabled]));
    return prompts
        .filter((prompt) => prompt.identifier)
        .map((prompt) => ({
            identifier: prompt.identifier,
            enabled: previousEnabled.get(prompt.identifier) ?? prompt.enabled,
        }));
}

async function handleListPresets(): Promise<ToolResult> {
    const { loadPresets } = await loadPresetStorage();
    const presets = loadPresets();
    if (presets.length === 0) return { name: "Daftar Preset", success: true, data: "(Tidak ada prasetel)" };
    const lines = presets.map((p) => {
        const featureTag = (p.prompts || []).some((x) => (x as Record<string, unknown>).featureTag);
        return `· ${p.name}${p.builtIn ? "(Bawaan)" : ""} — ${featureTag ? "Tujuan Umum" : "Tujuan Cerita"} [id: ${p.id}]`;
    });
    return { name: "Daftar Preset", success: true, data: `Total ${presets.length} prasetel: \n ${lines.join("\n")}` };
}

async function handleReadPreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets } = await loadPresetStorage();
    const presets = loadPresets();
    const preset = presets.find((p) => p.name === args.name || p.name.includes(args.name as string));
    if (!preset) return { name: "Baca Preset", success: false, error: `Prasetel tidak ditemukan: ${args.name}` };
    const parts: string[] = [];
    parts.push(`id: ${preset.id}`);
    parts.push(`name: ${preset.name}`);
    parts.push(`description: ${preset.description || ""}`);
    parts.push(`builtIn: ${preset.builtIn || false}`);
    parts.push(`prompts (${preset.prompts?.length || 0} item, hanya menampilkan ringkasan; untuk melihat konten lengkap, gunakan "Baca Entri Prasetel"):`);
    (preset.prompts || []).forEach((p, i) => {
        const segs: string[] = [`[${i}] ${p.name || p.identifier || "(Tanpa Nama)"}`];
        if (p.marker) segs.push("(marker)");
        const tags = (p as Record<string, unknown>).tags;
        const legacyTag = (p as Record<string, unknown>).featureTag;
        if (Array.isArray(tags) && tags.length > 0) {
            segs.push(`tags=[${tags.join(",")}]`);
        } else if (legacyTag) {
            segs.push(`tag=${legacyTag}`);
        }
        if (p.role && p.role !== "system") segs.push(`role=${p.role}`);
        // 摘要：仅前 100 字
        if (p.content) {
            const snippet = p.content.replace(/\s+/g, " ").slice(0, 100);
            segs.push(`— ${snippet}${p.content.length > 100 ? "..." : ""}`);
        } else if (!p.marker) {
            segs.push("(Tanpa Konten)");
        }
        parts.push(segs.join(" "));
    });
    return { name: "Baca Preset", success: true, data: parts.join("\n") };
}

async function handleReadPresetPrompt(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets } = await loadPresetStorage();
    const presets = loadPresets();
    const preset = presets.find((p) => p.id === args.presetId);
    if (!preset) return { name: "Baca Item Preset", success: false, error: `ID prasetel tidak ditemukan: ${args.presetId}` };
    const idx = args.promptIndex as number;
    const p = preset.prompts?.[idx];
    if (!p) return { name: "Baca Item Preset", success: false, error: `promptIndex ${idx} Di luar batas (total ${preset.prompts?.length || 0} pesan)` };
    const parts: string[] = [];
    parts.push(`promptIndex: ${idx}`);
    parts.push(`identifier: ${p.identifier}`);
    parts.push(`name: ${p.name || ""}`);
    parts.push(`role: ${p.role || "system"}`);
    parts.push(`marker: ${p.marker || false}`);
    const tags = (p as Record<string, unknown>).tags;
    const legacyTag = (p as Record<string, unknown>).featureTag;
    if (Array.isArray(tags) && tags.length > 0) {
        parts.push(`tags: [${tags.join(", ")}]`);
    } else if (legacyTag) {
        parts.push(`featureTag: ${legacyTag} (Kolom Lama)`);
    }
    parts.push(`content:\n${p.content || "(batal)"}`);
    return { name: "Baca Item Preset", success: true, data: parts.join("\n") };
}

async function handleCreateStoryPreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync, createPreset } = await loadPresetStorage();
    const presets = loadPresets();
    if (presets.find((p) => p.name === args.name)) return { name: "Buat prasetel cerita", success: false, error: "Prasetel dengan nama yang sama sudah ada" };

    const promptInputs = (args.prompts as Array<Record<string, unknown>>) || [];
    // 用现成的 createPreset 拿带默认采样参数（temperature/top_p 等）的骨架，避免缺字段
    const newPreset = createPreset(args.name as string);
    newPreset.description = (args.description as string) || "";

    for (let i = 0; i < promptInputs.length; i++) {
        const input = promptInputs[i];
        const name = input.name as string;
        const isMarker = name.startsWith("◇ ");
        const identifier = isMarker && MARKER_NAMES[name]
            ? MARKER_NAMES[name]
            : (input.identifier as string) || name.replace(/[^\w一-鿿]/g, "").slice(0, 30) || `prompt_${i}`;
        const prompt = {
            identifier,
            name,
            role: (input.role as "system" | "user" | "assistant") || "system",
            content: isMarker ? "" : (input.content as string) || "",
            injection_position: 0,
            injection_depth: isMarker ? 0 : 4,
            enabled: true,
            marker: isMarker,
            system_prompt: false,
            forbid_overrides: false,
        };
        newPreset.prompts.push(prompt);
    }
    const firstSysIdx = newPreset.prompts.findIndex((p) => !p.marker && p.role === "system" && p.content);
    newPreset.prompts.forEach((p, i) => { p.system_prompt = i === firstSysIdx; });
    newPreset.prompt_order = newPreset.prompts
        .filter((p) => p.identifier)
        .map((p) => ({ identifier: p.identifier, enabled: true }));

    presets.push(newPreset);
    await savePresetsAsync(presets);
    return { name: "Buat prasetel cerita", success: true, data: `Prasetel cerita telah dibuat ${newPreset.name} (${newPreset.id} ), berisi ${newPreset.prompts.length} item prompt` };
}

async function handleCloneBuiltinPreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    if (presets.find((p) => p.name === args.name)) return { name: "Klon prasetel bawaan", success: false, error: "Prasetel dengan nama yang sama sudah ada" };

    const builtIn = presets.find((p) => p.builtIn);
    if (!builtIn) return { name: "Klon prasetel bawaan", success: false, error: "Tidak ada prasetel bawaan dalam sistem, tidak dapat dikloning" };

    const copy = JSON.parse(JSON.stringify(builtIn)) as typeof builtIn;
    copy.id = `preset_${Date.now()}`;
    copy.name = args.name as string;
    copy.description = (args.description as string) || "";
    copy.builtIn = false;
    (copy as Record<string, unknown>).builtInVersion = undefined;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    presets.push(copy);
    await savePresetsAsync(presets);
    return { name: "Klon prasetel bawaan", success: true, data: `Prasetel bawaan telah dikloning menjadi " ${copy.name}」(${copy.id} ), berisi ${copy.prompts.length} item prompt. Gunakan "Perbarui Entri Prasetel" seperlunya nanti` };
}

async function handleDuplicatePreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const source = presets.find((p) => p.name === args.sourceName || p.name.includes(args.sourceName as string));
    if (!source) return { name: "Salin prasetel", success: false, error: `Prasetel sumber tidak ditemukan: ${args.sourceName}` };
    const newName = args.newName as string;
    if (presets.find((p) => p.name === newName)) return { name: "Salin prasetel", success: false, error: `Prasetel dengan nama yang sama sudah ada: ${newName}` };
    const copy = JSON.parse(JSON.stringify(source)) as typeof source;
    copy.id = `preset_${Date.now()}`;
    copy.name = newName;
    if (args.newDescription !== undefined) copy.description = args.newDescription as string;
    copy.builtIn = false;
    (copy as Record<string, unknown>).builtInVersion = undefined;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    presets.push(copy);
    await savePresetsAsync(presets);
    return { name: "Salin prasetel", success: true, data: `Sudah membuat salinan " ${source.name} " berdasarkan " ${copy.name}」(${copy.id} ), berisi ${copy.prompts.length} item prompt` };
}

async function handleAddPresetPrompt(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const idx = presets.findIndex((p) => p.id === args.presetId);
    if (idx < 0) return { name: "Tambah entri prasetel", success: false, error: `ID prasetel tidak ditemukan: ${args.presetId}` };

    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (!name) return { name: "Tambah entri prasetel", success: false, error: "Nama tidak boleh kosong" };

    const preset = { ...presets[idx], prompts: [...(presets[idx].prompts || [])] };
    const existingIds = new Set(preset.prompts.map((prompt) => prompt.identifier).filter(Boolean));
    const isMarker = name.startsWith("◇ ");
    const content = isMarker ? "" : (typeof args.content === "string" ? args.content : "");
    const enabled = typeof args.enabled === "boolean" ? args.enabled : true;
    const prompt: Prompt = {
        identifier: createPresetPromptIdentifier(name, args.identifier, existingIds),
        name,
        role: (args.role as "system" | "user" | "assistant") || "system",
        content,
        injection_position: 0,
        injection_depth: isMarker ? 0 : 4,
        enabled,
        marker: isMarker,
        system_prompt: false,
        forbid_overrides: false,
    };

    if (Array.isArray(args.tags)) {
        const tags = args.tags.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0).map((tag) => tag.trim());
        if (tags.length > 0) prompt.tags = tags;
    }

    const insertAfterIndex = typeof args.insertAfterIndex === "number" && Number.isFinite(args.insertAfterIndex)
        ? Math.trunc(args.insertAfterIndex)
        : null;
    if (insertAfterIndex !== null && insertAfterIndex >= 0 && insertAfterIndex < preset.prompts.length) {
        preset.prompts.splice(insertAfterIndex + 1, 0, prompt);
    } else {
        preset.prompts.push(prompt);
    }

    preset.prompt_order = rebuildPresetPromptOrder(preset.prompts, preset.prompt_order);
    preset.updatedAt = Date.now();
    presets[idx] = preset;
    await savePresetsAsync(presets);

    const promptIndex = preset.prompts.findIndex((item) => item.identifier === prompt.identifier);
    return { name: "Tambah entri prasetel", success: true, data: `", prompt[ ${promptIndex}]「${prompt.name}」(${prompt.identifier})` };
}

async function handleUpdatePresetPrompt(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const idx = presets.findIndex((p) => p.id === args.presetId);
    if (idx < 0) return { name: "Perbarui entri prasetel", success: false, error: `ID prasetel tidak ditemukan: ${args.presetId}` };
    const preset = { ...presets[idx], prompts: [...presets[idx].prompts] };
    const promptIdx = args.promptIndex as number;
    if (promptIdx < 0 || promptIdx >= preset.prompts.length) return { name: "Perbarui entri prasetel", success: false, error: `ditambahkan (total ${preset.prompts.length} pesan)` };
    const prompt = { ...preset.prompts[promptIdx] };
    const field = args.field as string;
    const value = args.value as string;
    if (field === "name") prompt.name = value;
    else if (field === "role") prompt.role = value as "system" | "user" | "assistant";
    else if (field === "content") prompt.content = value;
    else if (field === "identifier") prompt.identifier = value;
    else return { name: "Perbarui entri prasetel", success: false, error: `Field tidak didukung: ${field}` };
    preset.prompts[promptIdx] = prompt;
    preset.updatedAt = Date.now();
    presets[idx] = preset;
    await savePresetsAsync(presets);
    return { name: "Perbarui entri prasetel", success: true, data: `], prompt[ ${promptIdx} Diperbarui ${field}` };
}

async function handleUpdatePresetInfo(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const idx = presets.findIndex((p) => p.id === args.presetId);
    if (idx < 0) return { name: "Perbarui info prasetel", success: false, error: `ID prasetel tidak ditemukan: ${args.presetId}` };
    const preset = { ...presets[idx] };
    if (args.name !== undefined) preset.name = args.name as string;
    if (args.description !== undefined) preset.description = args.description as string;
    preset.updatedAt = Date.now();
    presets[idx] = preset;
    await savePresetsAsync(presets);
    return { name: "Perbarui info prasetel", success: true, data: `Preset diperbarui ${preset.name}` };
}

// ── Regex Handlers ────────────────────────────

async function handleListRegexGroups(): Promise<ToolResult> {
    const { loadRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    if (groups.length === 0) return { name: "Daftar Grup RegEx", success: true, data: "(tidak ada grup regex)" };
    const lines = groups.map((g) => `· ${g.name}（${g.rules?.length || 0} aturan] [id: ${g.id}]`);
    return { name: "Daftar Grup RegEx", success: true, data: `Total ${groups.length} grup regex:\n ${lines.join("\n")}` };
}

async function handleReadRegexGroup(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    const group = groups.find((g) => g.name === args.name || g.name.includes(args.name as string));
    if (!group) return { name: "Baca Grup RegEx", success: false, error: `Grup regex tidak ditemukan: ${args.name}` };
    const lines: string[] = [`id: ${group.id}`, `name: ${group.name}`, `rules:`];
    (group.rules || []).forEach((r) => {
        lines.push(`  [${r.id}] ${r.disabled ? "❌" : "✅"} ${r.scriptName}`);
        lines.push(`    find: ${r.findRegex}`);
        lines.push(`    replace: ${r.replaceString}`);
        lines.push(`    tags: ${JSON.stringify(r.tags || ["chat", "text"])}`);
        lines.push(`    placement: ${JSON.stringify(r.placement)}`);
        lines.push(`    markdownOnly: ${r.markdownOnly ? "true" : "false"} / promptOnly: ${r.promptOnly ? "true" : "false"} / historyOnly: ${r.historyOnly ? "true" : "false"} / substituteRegex: ${r.substituteRegex ?? 0}`);
        lines.push(`    minDepth: ${r.minDepth != null ? r.minDepth : "Tanpa batas"} / maxDepth: ${r.maxDepth != null ? r.maxDepth : "Tanpa batas"}`);
    });
    return { name: "Baca Grup RegEx", success: true, data: lines.join("\n") };
}

function normalizeMascotRegexRuleTags(tags: unknown): string[] {
    const values = Array.isArray(tags)
        ? tags.map((tag) => String(tag).trim()).filter(Boolean)
        : typeof tags === "string"
            ? tags.split(/[\s,，、/]+/).map((tag) => tag.trim()).filter(Boolean)
            : [];
    const has = (value: string) => values.includes(value);

    if (has("group_chat") || has("obrolan grup")) return ["group_chat", "text"];
    if (has("story") || has("Cerita") || has("Cerita") || has("Mode Cerita")) return ["story"];
    if (has("offline") || has("Offline")) return ["offline"];
    return ["chat", "text"];
}

function normalizeRule(r: Record<string, unknown>): Record<string, unknown> {
    return {
        id: r.id || `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        scriptName: r.scriptName || "",
        findRegex: r.findRegex || "",
        replaceString: r.replaceString || "",
        tags: normalizeMascotRegexRuleTags(r.tags),
        disabled: r.disabled ?? false,
        placement: r.placement || [2],
        markdownOnly: r.markdownOnly ?? false,
        promptOnly: r.promptOnly ?? false,
        historyOnly: r.historyOnly ?? false,
        substituteRegex: numberOption(r.substituteRegex, 0),
        runOnEdit: r.runOnEdit ?? false,
        trimStrings: r.trimStrings || [],
        minDepth: normalizeRegexDepth(r.minDepth),
        maxDepth: normalizeRegexDepth(r.maxDepth),
    };
}

/** 把深度字段规范化为合法值：合法数字保留，否则视为不限（undefined）。 */
function normalizeRegexDepth(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
}

async function handleCreateRegexGroup(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes, saveRegexes, createRegexGroup } = await import("./settings-storage");
    const groups = loadRegexes();
    if (groups.find((g) => g.name === args.name)) return { name: "Buat Grup RegEx", success: false, error: "Grup regex dengan nama yang sama sudah ada" };
    const newGroup = createRegexGroup(args.name as string);
    const rules = (args.rules as Array<Record<string, unknown>>) || [];
    newGroup.rules = rules.map(normalizeRule) as typeof newGroup.rules;
    groups.push(newGroup);
    saveRegexes(groups);
    return { name: "Buat Grup RegEx", success: true, data: `Grup regex dibuat ${newGroup.name} (${newGroup.id} ), berisi ${newGroup.rules.length} aturan` };
}

async function handleAddRegexRule(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes, saveRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    const idx = groups.findIndex((g) => g.name === args.groupName);
    if (idx < 0) return { name: "Tambah Aturan RegEx", success: false, error: `Grup regex tidak ditemukan: ${args.groupName}` };
    const group = { ...groups[idx], rules: [...(groups[idx].rules || [])] };
    const newRule = normalizeRule(args.rule as Record<string, unknown>);
    group.rules.push(newRule as typeof group.rules[number]);
    group.updatedAt = Date.now();
    groups[idx] = group;
    saveRegexes(groups);
    return { name: "Tambah Aturan RegEx", success: true, data: `Telah mengajukan permintaan ${args.groupName} Tambah aturan ${newRule.id}` };
}

async function handleUpdateRegexRule(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes, saveRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    const idx = groups.findIndex((g) => g.name === args.groupName);
    if (idx < 0) return { name: "Perbarui Aturan RegEx", success: false, error: `Grup regex tidak ditemukan: ${args.groupName}` };
    const group = { ...groups[idx], rules: [...(groups[idx].rules || [])] };
    const ruleIdx = group.rules.findIndex((r) => r.id === args.ruleId);
    if (ruleIdx < 0) return { name: "Perbarui Aturan RegEx", success: false, error: `ID aturan tidak ditemukan: ${args.ruleId}` };
    const updates = { ...(args.updates as Record<string, unknown>) };
    if ("substituteRegex" in updates) updates.substituteRegex = numberOption(updates.substituteRegex, 0);
    if ("tags" in updates) updates.tags = normalizeMascotRegexRuleTags(updates.tags);
    if ("minDepth" in updates) updates.minDepth = normalizeRegexDepth(updates.minDepth);
    if ("maxDepth" in updates) updates.maxDepth = normalizeRegexDepth(updates.maxDepth);
    group.rules[ruleIdx] = { ...group.rules[ruleIdx], ...updates } as typeof group.rules[number];
    group.updatedAt = Date.now();
    groups[idx] = group;
    saveRegexes(groups);
    return { name: "Perbarui Aturan RegEx", success: true, data: `Aturan diperbarui ${args.ruleId}` };
}

// ── 桌面组件 Handlers ─────────────────────────

const DIY_HTML_MAX_LENGTH = 300_000;

async function widgetToolDeps() {
    const storage = await import("./widget-storage");
    const types = await import("./widget-types");
    const layoutStore = await import("./desktop-layout-storage");
    const { kvGet } = await import("./kv-db");
    const events = await import("./mascot-events");
    return { storage, types, layoutStore, kvGet, events };
}

type WidgetToolDeps = Awaited<ReturnType<typeof widgetToolDeps>>;

function readDesktopIconLayout(deps: WidgetToolDeps) {
    try {
        const raw = deps.kvGet(deps.layoutStore.ICON_LAYOUT_STORAGE_KEY);
        return deps.layoutStore.normalizeDesktopIconLayout(raw ? JSON.parse(raw) : null);
    } catch {
        return deps.layoutStore.normalizeDesktopIconLayout(null);
    }
}

function desktopPageIcons(deps: WidgetToolDeps, page: number) {
    const layout = readDesktopIconLayout(deps);
    const pageKey = deps.layoutStore.getDesktopPageKey(page);
    return layout[pageKey] ?? [];
}

/** 在指定页为 size 找落点：给了 row/col 则校验，否则扫第一个空位 */
function resolveWidgetSpot(
    deps: WidgetToolDeps,
    size: string,
    page: number,
    row?: number,
    col?: number,
): { ok: true; row: number; col: number } | { ok: false; error: string } {
    const { GRID_ROWS, GRID_COLS } = deps.types;
    const widgets = deps.storage.loadWidgets();
    const grid = deps.storage.buildOccupancyGrid(desktopPageIcons(deps, page), widgets, page);
    const sizeKey = size as keyof typeof deps.types.WIDGET_SIZE_CELLS;
    if (typeof row === "number" && typeof col === "number") {
        if (!deps.storage.canPlaceWidget(grid, sizeKey, row, col)) {
            return { ok: false, error: `Bab ${page} Hal. Baris ${row} Kolom ${col} Tidak muat ${size} (di luar batas atau terisi). Gunakan "Lihat Tata Letak Layar" untuk mencari ruang kosong.` };
        }
        return { ok: true, row, col };
    }
    for (let r = 1; r <= GRID_ROWS; r++) {
        for (let c = 1; c <= GRID_COLS; c++) {
            if (deps.storage.canPlaceWidget(grid, sizeKey, r, c)) return { ok: true, row: r, col: c };
        }
    }
    return { ok: false, error: `Bab ${page} Halaman tidak dapat memuat ${size} ruang kosong. Ganti halaman, atau hapus/pindah beberapa konten.` };
}

function diyTemplateDisplay(t: { id: string; name: string; size: string; mode: string }): string {
    return `· [DIY] ${t.name}（${t.size}，${t.mode === "code" ? "Kode" : "gambar"} mode) [templateId: ${t.id}]`;
}

async function handleListWidgetCatalog(): Promise<ToolResult> {
    const deps = await widgetToolDeps();
    const lines: string[] = [];
    lines.push("Komponen bawaan (tipe → nama/ukuran):");
    for (const entry of deps.types.WIDGET_CATALOG) {
        lines.push(`· ${entry.type} — ${entry.name}（${entry.size}${entry.track === "freestyle" ? ", seni bebas" : ""}）`);
    }
    const templates = deps.storage.loadDIYTemplates();
    lines.push("");
    if (templates.length === 0) {
        lines.push("Templat Komponen DIY: (Tidak ada)");
    } else {
        lines.push("Templat Komponen DIY:");
        for (const t of templates) lines.push(diyTemplateDisplay(t));
    }
    return { name: "Daftar Direktori Widget", success: true, data: lines.join("\n") };
}

async function handleReadDesktopLayout(args: Record<string, unknown>): Promise<ToolResult> {
    const deps = await widgetToolDeps();
    const page = numberOption(args.page, 1);
    if (page < 1 || page > 9) return { name: "Lihat Tata Letak Layar Utama", success: false, error: `Nomor halaman tidak valid: ${page}` };
    const widgets = deps.storage.loadWidgets();
    const grid = deps.storage.buildOccupancyGrid(desktopPageIcons(deps, page), widgets, page);
    const lines: string[] = [];
    lines.push(`Bab ${page} Hal 6x4 terisi (W=Komponen I=Ikon ·=Kosong):`);
    grid.forEach((rowCells, r) => {
        const cells = rowCells.map((cell) => (cell === null ? "·" : cell.startsWith("widget:") ? "W" : "I"));
        lines.push(`Baris ${r + 1}  ${cells.join(" ")}`);
    });
    const pageWidgets = widgets.filter((w) => w.page === page);
    lines.push("");
    if (pageWidgets.length === 0) {
        lines.push("Instance komponen di halaman ini: (Tidak ada)");
    } else {
        const templates = deps.storage.loadDIYTemplates();
        lines.push("Instance komponen di halaman ini:");
        for (const w of pageWidgets) {
            const diy = templates.find((t) => t.id === w.type);
            const builtin = deps.types.WIDGET_CATALOG.find((e) => e.type === w.type);
            const label = diy ? `${diy.name}（DIY）` : builtin ? builtin.name : w.type;
            lines.push(`· ${label} ${w.size} @Baris ${w.row} Kolom ${w.col} [ID instance: ${w.id}]`);
        }
    }
    const otherPages = Array.from(new Set(widgets.map((w) => w.page))).filter((p) => p !== page).sort();
    if (otherPages.length > 0) lines.push(`(Komponen juga ada di halaman lain: Hal. ${otherPages.join("、")} halaman)`);
    return { name: "Lihat Tata Letak Layar Utama", success: true, data: lines.join("\n") };
}

async function handleCreateDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const name = typeof args.name === "string" ? args.name.trim() : "";
    const size = typeof args.size === "string" ? args.size : "";
    const htmlString = typeof args.htmlString === "string" ? args.htmlString : "";
    if (!name) return { name: "Buat Widget DIY", success: false, error: "Nama tidak boleh kosong" };
    if (!WIDGET_SIZE_ENUM.includes(size)) return { name: "Buat Widget DIY", success: false, error: `Ukuran tidak valid: ${size} Tersedia: ${WIDGET_SIZE_ENUM.join("/")}` };
    if (!htmlString.trim()) return { name: "Buat Widget DIY", success: false, error: "htmlString tidak boleh kosong" };
    if (htmlString.length > DIY_HTML_MAX_LENGTH) return { name: "Buat Widget DIY", success: false, error: `htmlString terlalu panjang ( ${htmlString.length} karakter, batas ${DIY_HTML_MAX_LENGTH}）` };

    const deps = await widgetToolDeps();
    const templates = deps.storage.loadDIYTemplates();
    const id = `diy-${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    templates.push({ id, name, size: size as never, mode: "code", htmlString });
    deps.storage.saveDIYTemplates(templates);

    const autoPlace = args.autoPlace !== false;
    let placement = "Belum di meja (autoPlace=false). Nanti bisa ditaruh di meja pakai 「Tempatkan Komponen」.";
    if (autoPlace) {
        const page = numberOption(args.page, 1);
        const spot = resolveWidgetSpot(deps, size, page);
        if (spot.ok) {
            const widgets = deps.storage.placeWidget(deps.storage.loadWidgets(), {
                type: id, size: size as never, page, row: spot.row, col: spot.col,
            });
            deps.storage.saveWidgets(widgets);
            placement = `Sudah otomatis ditaruh di halaman ${page} Hal. Baris ${spot.row} Kolom ${spot.col} , meja telah diperbarui.`;
        } else {
            placement = `Templat dibuat, tetapi ${spot.error}`;
        }
    }
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "Buat Widget DIY", success: true, data: `Komponen DIY 「 ${name} 」 telah dibuat [templateId: ${id}]。${placement}` };
}

async function handleUpdateDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const templateId = typeof args.templateId === "string" ? args.templateId : "";
    if (!templateId) return { name: "Perbarui Widget DIY", success: false, error: "Kurang templateId" };
    const deps = await widgetToolDeps();
    const templates = deps.storage.loadDIYTemplates();
    const idx = templates.findIndex((t) => t.id === templateId);
    if (idx < 0) return { name: "Perbarui Widget DIY", success: false, error: `Templat tidak ditemukan: ${templateId} . Gunakan 「Daftar Katalog Komponen」 untuk konfirmasi id.` };

    const target = { ...templates[idx] };
    const changed: string[] = [];
    if (typeof args.name === "string" && args.name.trim()) { target.name = args.name.trim(); changed.push("nama"); }
    if (typeof args.htmlString === "string" && args.htmlString.trim()) {
        if (args.htmlString.length > DIY_HTML_MAX_LENGTH) return { name: "Perbarui Widget DIY", success: false, error: `htmlString terlalu panjang (batas ${DIY_HTML_MAX_LENGTH}）` };
        target.htmlString = args.htmlString;
        changed.push("HTML");
    }
    const newSize = typeof args.size === "string" ? args.size : "";
    const sizeChanged = Boolean(newSize && newSize !== target.size);
    if (newSize && !WIDGET_SIZE_ENUM.includes(newSize)) return { name: "Perbarui Widget DIY", success: false, error: `Ukuran tidak valid: ${newSize}` };
    if (sizeChanged) { target.size = newSize as never; changed.push("Ukuran"); }
    if (changed.length === 0) return { name: "Perbarui Widget DIY", success: false, error: "Tidak ada field yang bisa diperbarui (name/size/htmlString minimal satu)" };

    templates[idx] = target;
    deps.storage.saveDIYTemplates(templates);

    let instanceNote = "";
    if (sizeChanged) {
        const widgets = deps.storage.loadWidgets();
        const kept: typeof widgets = [];
        let dropped = 0;
        for (const w of widgets) {
            if (w.type !== templateId) { kept.push(w); continue; }
            const others = widgets.filter((o) => o.id !== w.id);
            const grid = deps.storage.buildOccupancyGrid(desktopPageIcons(deps, w.page), others, w.page);
            if (deps.storage.canPlaceWidget(grid, newSize as never, w.row, w.col)) {
                kept.push({ ...w, size: newSize as never });
            } else {
                dropped += 1;
            }
        }
        deps.storage.saveWidgets(kept);
        instanceNote = dropped > 0
            ? ` Ada ${dropped} instance meja tidak muat ukuran baru di posisi asal, telah diturunkan dari meja (templat masih ada, bisa dipasang lagi dengan 「Tempatkan Komponen」).`
            : " Instance meja telah diperbarui di posisi asal dengan ukuran baru.";
    }
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "Perbarui Widget DIY", success: true, data: `Templat 「 ${target.name} 」 telah diperbarui ( ${changed.join("/")} ), berlaku real-time di meja. ${instanceNote}` };
}

async function handlePreviewDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const templateId = typeof args.templateId === "string" ? args.templateId : "";
    if (!templateId) return { name: "Pratinjau Widget DIY", success: false, error: "Kurang templateId" };
    const deps = await widgetToolDeps();
    const template = deps.storage.loadDIYTemplates().find((t) => t.id === templateId);
    if (!template) return { name: "Pratinjau Widget DIY", success: false, error: `Templat tidak ditemukan: ${templateId}` };
    if (template.mode !== "code" || !template.htmlString) return { name: "Pratinjau Widget DIY", success: false, error: "Templat ini bukan mode kode, pratinjau pop-up belum didukung" };
    const handled = deps.events.requestDiyWidgetPreview({
        templateId: template.id,
        name: template.name,
        size: template.size,
        htmlString: template.htmlString,
    });
    if (!handled) return { name: "Pratinjau Widget DIY", success: false, error: "Pratinjau pop-up saat ini tidak tersedia (antarmuka peliharaan belum dimuat)" };
    return { name: "Pratinjau Widget DIY", success: true, data: `Pratinjau status bar " ${template.name} 」 pratinjau, pengguna dapat langsung melihat efeknya.` };
}

async function handlePlaceWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const type = typeof args.type === "string" ? args.type.trim() : "";
    if (!type) return { name: "Tempatkan Widget", success: false, error: "Kurang type" };
    const deps = await widgetToolDeps();

    let size: string | null = null;
    let label = type;
    if (type.startsWith("diy-")) {
        const template = deps.storage.loadDIYTemplates().find((t) => t.id === type);
        if (!template) return { name: "Tempatkan Widget", success: false, error: `Templat DIY tidak ditemukan: ${type}` };
        size = template.size;
        label = template.name;
    } else {
        const entry = deps.types.WIDGET_CATALOG.find((e) => e.type === type);
        if (!entry) return { name: "Tempatkan Widget", success: false, error: `Tipe komponen tidak dikenal: ${type} . Gunakan 「Daftar Katalog Komponen」 untuk melihat tipe yang tersedia.` };
        size = entry.size;
        label = entry.name;
    }

    const page = numberOption(args.page, 1);
    const row = typeof args.row === "number" ? args.row : undefined;
    const col = typeof args.col === "number" ? args.col : undefined;
    const spot = resolveWidgetSpot(deps, size, page, row, col);
    if (!spot.ok) return { name: "Tempatkan Widget", success: false, error: spot.error };

    const widgets = deps.storage.placeWidget(deps.storage.loadWidgets(), {
        type, size: size as never, page, row: spot.row, col: spot.col,
    });
    deps.storage.saveWidgets(widgets);
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "Tempatkan Widget", success: true, data: `「${label} 」 telah ditempatkan di ${page} Hal. Baris ${spot.row} Kolom ${spot.col} , meja telah diperbarui.` };
}

async function handleRemoveDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const widgetId = typeof args.widgetId === "string" ? args.widgetId.trim() : "";
    const templateId = typeof args.templateId === "string" ? args.templateId.trim() : "";
    if (!widgetId && !templateId) return { name: "Hapus Widget DIY", success: false, error: "widgetId dan templateId minimal satu" };
    const deps = await widgetToolDeps();

    if (widgetId) {
        const widgets = deps.storage.loadWidgets();
        const target = widgets.find((w) => w.id === widgetId);
        if (!target) return { name: "Hapus Widget DIY", success: false, error: `Instance komponen tidak ditemukan: ${widgetId}` };
        if (!target.type.startsWith("diy-")) return { name: "Hapus Widget DIY", success: false, error: "Hanya mengizinkan penghapusan instance komponen DIY; komponen bawaan silakan atur sendiri dengan tekan lama." };
        deps.storage.saveWidgets(deps.storage.removeWidget(widgets, widgetId));
        deps.events.notifyDesktopWidgetsChanged();
        return { name: "Hapus Widget DIY", success: true, data: `Instance ${widgetId} telah diturunkan dari meja (templat disimpan).` };
    }

    if (!templateId.startsWith("diy-")) return { name: "Hapus Widget DIY", success: false, error: "templateId harus berupa id templat DIY yang diawali diy-" };
    const templates = deps.storage.loadDIYTemplates();
    const idx = templates.findIndex((t) => t.id === templateId);
    if (idx < 0) return { name: "Hapus Widget DIY", success: false, error: `Templat tidak ditemukan: ${templateId}` };
    const [removed] = templates.splice(idx, 1);
    deps.storage.saveDIYTemplates(templates);
    const widgets = deps.storage.loadWidgets();
    const remaining = widgets.filter((w) => w.type !== templateId);
    const removedInstances = widgets.length - remaining.length;
    deps.storage.saveWidgets(remaining);
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "Hapus Widget DIY", success: true, data: `Templat 「 ${removed.name} 」 telah dihapus, dan juga menghapus ${removedInstances} instance meja.` };
}

// ── Navigation ────────────────────────────────

async function handleNavigate(args: Record<string, unknown>): Promise<ToolResult> {
    const page = args.page as string;
    const subpage = args.subpage as string | undefined;
    const { mascotNavigate } = await import("./mascot-events");
    mascotNavigate(page, subpage);
    return { name: "Navigasi", success: true, data: `Telah melompat ke ${page}${subpage ? `:${subpage}` : ""}` };
}

// ── 套件展开管理 ─────────────────────────────

const EXPANDED_STORAGE_KEY = "mascot_expanded_packages_v1";
const MAX_EXPANDED = 2;

function normalizeExpandedPackageIds(ids: unknown): string[] {
    if (!Array.isArray(ids)) return [];
    const validIds = new Set(MASCOT_TOOL_PACKAGES.map((p) => p.id));
    const normalized: string[] = [];
    for (const id of ids) {
        if (typeof id !== "string" || !validIds.has(id)) continue;
        const existing = normalized.indexOf(id);
        if (existing >= 0) normalized.splice(existing, 1);
        normalized.push(id);
    }
    return normalized.slice(-MAX_EXPANDED);
}

export function loadExpandedPackages(): string[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY)
            ?? window.sessionStorage.getItem(EXPANDED_STORAGE_KEY);
        if (!raw) return [];
        const ids = normalizeExpandedPackageIds(JSON.parse(raw));
        if (ids.length > 0 && !window.localStorage.getItem(EXPANDED_STORAGE_KEY)) {
            saveExpandedPackages(ids);
        }
        return ids;
    } catch { return []; }
}

export function saveExpandedPackages(ids: string[]): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(normalizeExpandedPackageIds(ids)));
    } catch {}
}

export function clearExpandedPackages(): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.removeItem(EXPANDED_STORAGE_KEY);
        window.sessionStorage.removeItem(EXPANDED_STORAGE_KEY);
    } catch {}
}

export function touchExpandedPackage(currentIds: string[], packageId: string): string[] {
    const validIds = new Set(MASCOT_TOOL_PACKAGES.map((p) => p.id));
    if (!validIds.has(packageId)) return currentIds;
    const next = currentIds.filter((id) => id !== packageId);
    next.push(packageId);
    return next.slice(-MAX_EXPANDED);
}

/** 套件 label → packageId */
export function findPackageByLabel(label: string): MascotToolPackage | undefined {
    return MASCOT_TOOL_PACKAGES.find((p) => p.label === label);
}
