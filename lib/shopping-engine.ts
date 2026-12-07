import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import { loadApiConfigs, loadBindingConfig } from "./settings-storage";
import type { CheckPhoneShoppingProduct, CheckPhoneShoppingTone } from "./checkphone-config";
import type { ApiConfig } from "./settings-types";
import type { ShoppingCatalog, ShoppingCategory, ShoppingRefreshResult, ShoppingSearchResponse } from "./shopping-types";
import type { LLMMessage } from "./llm-prompt-assembler";

export const SHOPPING_RECOMMENDATION_CATEGORIES: Array<Pick<ShoppingCategory, "id" | "title" | "subtitle">> = [
  { id: "digital", title: "Barang Digital Bagus", subtitle: "Perangkat kecil, perlengkapan meja, aksesori pintar" },
  { id: "home", title: "Kehidupan Rumah", subtitle: "Penyimpanan, wewangian, peralatan makan dan tekstur rumah" },
  { id: "style", title: "Pakaian & Aksesori", subtitle: "Pakaian, tas, alas kaki, dan padanan harian" },
  { id: "beauty", title: "Kecantikan & Perawatan Diri", subtitle: "Perawatan kulit, riasan, perawatan tubuh, dan alat grooming" },
  { id: "food", title: "Makanan & Minuman", subtitle: "Cemilan, kopi, teh, dan makanan ringan" },
  { id: "hobby", title: "Alat tulis dan hobi", subtitle: "Kertas, kerajinan tangan, membaca, olahraga, dan perlengkapan travel" },
];

export const DEFAULT_SHOPPING_REFRESH_PROMPT = [
  "<shopping_refresh_instruction>",
  "Kamu sedang membuat alur rekomendasi produk kategori beranda untuk aplikasi belanja independen.",
  "",
  "Persyaratan:",
  "- Hanya hasilkan produk rekomendasi beranda yang dapat dijelajahi dan dibeli, jangan hasilkan riwayat pencarian, favorit, keranjang, atau pesanan.",
  "- Jangan menulis peran, persona, memori, alur cerita, atau narasi.",
  "- Harus merekomendasikan berdasarkan 6 kategori berikut, masing-masing 5 hingga 7 produk:",
  ...SHOPPING_RECOMMENDATION_CATEGORIES.map(category => `  - ${category.title}：${category.subtitle}`),
  "- Nama produk, toko, harga, deskripsi, dan detail harus spesifik, seperti produk nyata yang dapat dibeli.",
  "- [Detail] Tulis bahan, spesifikasi, kegunaan, tekstur, dan skenario penggunaan produk itu sendiri, jangan tulis alasan rekomendasi atau penjelasan sistem.",
  "- [Ikon] Gunakan satu emoji atau simbol yang intuitif, menarik, dan sangat relevan dengan produk.",
  "",
  "Format Keluaran:",
  "#Rekomendasi 1",
  "[Kategori] Produk Digital",
  "[Nama] Nama Produk",
  "[Toko] Nama Toko",
  "[Harga] Harga",
  "[Keterangan] Deskripsi Singkat Daftar",
  "[Detail] Teks Detail Produk",
  "[Ikon] Ikon Produk",
  "",
  "#Rekomendasi2",
  "[Kategori] Produk Digital",
  "[Nama] Nama Produk",
  "[Toko] Nama Toko",
  "[Harga] Harga",
  "[Keterangan] Deskripsi Singkat Daftar",
  "[Detail] Teks Detail Produk",
  "[Ikon] Ikon Produk",
  "",
  "Aturan:",
  "- Setiap produk harus memiliki [Kategori], dan nama kategori hanya boleh menggunakan 6 nama kategori di atas.",
  "- Keluarkan 5 hingga 7 produk secara beruntun untuk setiap kategori, semua produk menggunakan penomoran beruntun, misalnya #Rekomendasi1, #Rekomendasi2, #Rekomendasi3.",
  "- Jangan keluarkan #TerakhirDilihat, #Favorit, #Keranjang, #Pesanan; ini dihasilkan oleh interaksi pengguna.",
  "- Nilai contoh adalah teks penampung, output sebenarnya harus diganti dengan konten produk nyata.",
  "- Hanya keluarkan isi blok di atas, jangan keluarkan Markdown, penjelasan, blok kode, atau JSON.",
  "</shopping_refresh_instruction>",
].join("\n");

export const DEFAULT_SHOPPING_SEARCH_PROMPT = [
  "<shopping_search_instruction>",
  "Kamu sedang membuat alur produk hasil pencarian untuk kata kunci \"{{query}}\" pada aplikasi belanja independen.",
  "",
  "Persyaratan:",
  "- Hanya hasilkan produk yang sangat relevan dengan kata kunci \"{{query}}\", dapat dijelajahi dan dibeli.",
  "- Jangan hasilkan rekomendasi kategori beranda, terakhir dilihat, favorit, keranjang, atau pesanan.",
  "- Jangan menulis peran, persona, memori, alur cerita, atau narasi.",
  "- Produk harus mencakup berbagai kisaran harga, gaya, dan skenario penggunaan, tetapi semuanya harus berputar di sekitar kata kunci.",
  "- Nama produk, toko, harga, deskripsi, dan detail harus spesifik, seperti produk nyata yang dapat dibeli.",
  "- [Detail] Tulis bahan, spesifikasi, kegunaan, tekstur, dan skenario penggunaan produk itu sendiri, jangan tulis alasan rekomendasi atau penjelasan sistem.",
  "- [Ikon] Gunakan satu emoji atau simbol yang intuitif, menarik, dan sangat relevan dengan produk.",
  "",
  "Format Keluaran:",
  "#HasilPencarian1",
  "[Nama] Nama Produk",
  "[Toko] Nama Toko",
  "[Harga] Harga",
  "[Keterangan] Deskripsi Singkat Daftar",
  "[Detail] Teks Detail Produk",
  "[Ikon] Ikon Produk",
  "",
  "#HasilPencarian2",
  "[Nama] Nama Produk",
  "[Toko] Nama Toko",
  "[Harga] Harga",
  "[Keterangan] Deskripsi Singkat Daftar",
  "[Detail] Teks Detail Produk",
  "[Ikon] Ikon Produk",
  "",
  "Aturan:",
  "- Hasilkan 12 hingga 18 hasil pencarian.",
  "- Semua produk menggunakan penomoran beruntun, misalnya #HasilPencarian1, #HasilPencarian2, #HasilPencarian3.",
  "- Jangan keluarkan #Rekomendasi, #TerakhirDilihat, #Favorit, #Keranjang, #Pesanan; ini dihasilkan oleh fitur lain atau interaksi pengguna.",
  "- Nilai contoh adalah teks penampung, output sebenarnya harus diganti dengan konten produk nyata.",
  "- Hanya keluarkan isi blok di atas, jangan keluarkan Markdown, penjelasan, blok kode, atau JSON.",
  "</shopping_search_instruction>",
].join("\n");

type ParsedRecommendationBlock = {
  order: number;
  fields: Record<string, string>;
};

function resolveShoppingApiConfig(): ApiConfig | null {
  const configs = loadApiConfigs();
  const binding = loadBindingConfig();
  if (binding.globalDefaults.apiConfigId) {
    return configs.find(config => config.id === binding.globalDefaults.apiConfigId) ?? null;
  }
  return configs[0] ?? null;
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function hashString(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

function deriveTone(index: number): CheckPhoneShoppingTone {
  const tones: CheckPhoneShoppingTone[] = ["ivory", "mist", "blush", "graphite"];
  return tones[index % tones.length];
}

function stripJsonWrapperNoise(text: string): string {
  return text
    .replace(/^\s*```(?:json|text|markdown)?/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function parseTaggedFields(source: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let activeKey = "";
  const lines = source.replace(/\r/g, "").split("\n");

  for (const line of lines) {
    const match = line.match(/^\s*\[([^\]]+)\]\s*(.*)$/);
    if (match) {
      activeKey = match[1].trim();
      fields[activeKey] = match[2].trim();
      continue;
    }
    if (activeKey && line.trim()) {
      fields[activeKey] = `${fields[activeKey]}\n${line.trim()}`.trim();
    }
  }

  return fields;
}

function extractProductBlocks(rawOutput: string, labels: string[]): ParsedRecommendationBlock[] {
  const source = stripJsonWrapperNoise(rawOutput);
  const labelPattern = labels.map(label => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const matches = [...source.matchAll(new RegExp(`^#\\s*(?:${labelPattern})(\\d+)\\s*$`, "gm"))];
  const allHeadings = [...source.matchAll(/^#\s*\S.*$/gm)];
  return matches.map((current, index) => {
    const start = (current.index ?? 0) + current[0].length;
    const next = allHeadings.find((match) => (match.index ?? 0) > (current.index ?? 0));
    const end = next?.index ?? source.length;
    return {
      order: Number(current[1]) || index + 1,
      fields: parseTaggedFields(source.slice(start, end).trim()),
    };
  });
}

function resolveCategory(value: string): Pick<ShoppingCategory, "id" | "title" | "subtitle"> {
  const normalized = cleanText(value, 80);
  return (
    SHOPPING_RECOMMENDATION_CATEGORIES.find(category => category.title === normalized) ??
    SHOPPING_RECOMMENDATION_CATEGORIES[0]
  );
}

function parseProduct(block: ParsedRecommendationBlock, index: number): { category: Pick<ShoppingCategory, "id" | "title" | "subtitle">; product: CheckPhoneShoppingProduct | null } {
  const fields = block.fields;
  const category = resolveCategory(fields["分类"]);
  const title = cleanText(fields["名称"], 200);
  const merchantLabel = cleanText(fields["店铺"], 120);
  const priceLabel = cleanText(fields["价格"], 80);
  const subtitle = cleanText(fields["说明"] || fields["详情"] || fields["名称"], 400);
  const detail = cleanText(fields["详情"] || subtitle, 1200);
  const previewIcon = cleanText(fields["图标"], 8);

  if (!title || !merchantLabel || !priceLabel || !subtitle || !detail || !previewIcon) {
    return { category, product: null };
  }

  const signature = `${category.title}|${title}|${merchantLabel}|${priceLabel}|${previewIcon}`;
  return {
    category,
    product: {
      id: `rec_${hashString(signature)}`,
      title,
      merchantLabel,
      priceLabel,
      tagLabel: category.title,
      subtitle,
      detail,
      previewIcon,
      tone: deriveTone(index),
    },
  };
}

function parseSearchProduct(block: ParsedRecommendationBlock, query: string, index: number): CheckPhoneShoppingProduct | null {
  const fields = block.fields;
  const title = cleanText(fields["名称"], 200);
  const merchantLabel = cleanText(fields["店铺"], 120);
  const priceLabel = cleanText(fields["价格"], 80);
  const subtitle = cleanText(fields["说明"] || fields["详情"] || fields["名称"], 400);
  const detail = cleanText(fields["详情"] || subtitle, 1200);
  const previewIcon = cleanText(fields["图标"], 8);
  const tagLabel = cleanText(fields["分类"], 80) || `mencari: ${query}`;

  if (!title || !merchantLabel || !priceLabel || !subtitle || !detail || !previewIcon) {
    return null;
  }

  const signature = `${query}|${title}|${merchantLabel}|${priceLabel}|${previewIcon}`;
  return {
    id: `search_${hashString(signature)}`,
    title,
    merchantLabel,
    priceLabel,
    tagLabel,
    subtitle,
    detail,
    previewIcon,
    tone: deriveTone(index),
  };
}

function parseShoppingCatalog(rawOutput: string): ShoppingCatalog | null {
  const grouped = new Map<string, ShoppingCategory>();
  for (const category of SHOPPING_RECOMMENDATION_CATEGORIES) {
    grouped.set(category.id, { ...category, items: [] });
  }

  const products = extractProductBlocks(rawOutput, ["Rekomendasi"])
    .sort((a, b) => a.order - b.order)
    .map(parseProduct)
    .filter((entry): entry is { category: Pick<ShoppingCategory, "id" | "title" | "subtitle">; product: CheckPhoneShoppingProduct } => Boolean(entry.product));

  for (const { category, product } of products) {
    const group = grouped.get(category.id) ?? { ...category, items: [] };
    if (!group.items.some(item => item.id === product.id)) {
      group.items.push(product);
    }
    grouped.set(category.id, group);
  }

  const categories = SHOPPING_RECOMMENDATION_CATEGORIES
    .map(category => grouped.get(category.id))
    .filter((category): category is ShoppingCategory => Boolean(category && category.items.length > 0));

  const recommendations = categories.flatMap(category => category.items);
  return recommendations.length > 0 ? { categories, recommendations } : null;
}

function parseShoppingSearchResult(rawOutput: string, query: string): CheckPhoneShoppingProduct[] {
  const seen = new Set<string>();
  const results: CheckPhoneShoppingProduct[] = [];
  const products = extractProductBlocks(rawOutput, ["Hasil pencarian", "Rekomendasi"])
    .sort((a, b) => a.order - b.order)
    .map((block, index) => parseSearchProduct(block, query, index))
    .filter((item): item is CheckPhoneShoppingProduct => Boolean(item));

  for (const product of products) {
    if (seen.has(product.id)) continue;
    seen.add(product.id);
    results.push(product);
  }

  return results;
}

function applySearchPromptTemplate(prompt: string, query: string): string {
  const template = prompt || DEFAULT_SHOPPING_SEARCH_PROMPT;
  const filled = template
    .replaceAll("{{query}}", query)
    .replaceAll("{{搜索词}}", query)
    .replaceAll("{{keyword}}", query);
  return filled.includes(query)
    ? filled
    : `${filled} \n\nKata kunci saat ini: ${query}`;
}

export async function generateShoppingCatalog(refreshPrompt: string): Promise<ShoppingRefreshResult> {
  const apiConfig = resolveShoppingApiConfig();
  if (!apiConfig) {
    return { catalog: null, error: "Konfigurasi API yang tersedia tidak ditemukan", rawOutput: "" };
  }

  try {
    const rawOutput = await sendLLMRequest(
      apiConfig,
      null,
      [{ role: "user", content: refreshPrompt || DEFAULT_SHOPPING_REFRESH_PROMPT }],
      [],
      { characterName: "Aplikasi Belanja" },
      { skipOutputRegex: true, appId: "shopping" },
    );

    if (!rawOutput.trim()) {
      return { catalog: null, error: "LLM mengembalikan kosong", rawOutput };
    }

    const catalog = parseShoppingCatalog(rawOutput);
    if (!catalog) {
      return { catalog: null, error: "Blok produk rekomendasi kategori tidak valid ditemukan", rawOutput };
    }

    return { catalog, rawOutput };
  } catch (error) {
    return {
      catalog: null,
      error: error instanceof Error ? error.message : "Pembuatan gagal",
      rawOutput: "",
    };
  }
}

export async function generateShoppingSearchResults(query: string, searchPrompt: string): Promise<ShoppingSearchResponse> {
  const normalizedQuery = cleanText(query, 80);
  if (!normalizedQuery) {
    return { result: null, error: "Silakan masukkan kata kunci", rawOutput: "" };
  }

  const apiConfig = resolveShoppingApiConfig();
  if (!apiConfig) {
    return { result: null, error: "Konfigurasi API yang tersedia tidak ditemukan", rawOutput: "" };
  }

  try {
    const rawOutput = await sendLLMRequest(
      apiConfig,
      null,
      [{ role: "user", content: applySearchPromptTemplate(searchPrompt, normalizedQuery) }],
      [],
      { characterName: "Aplikasi Belanja" },
      { skipOutputRegex: true, appId: "shopping_search" },
    );

    if (!rawOutput.trim()) {
      return { result: null, error: "LLM mengembalikan kosong", rawOutput };
    }

    const items = parseShoppingSearchResult(rawOutput, normalizedQuery);
    if (items.length === 0) {
      return { result: null, error: "Blok produk hasil pencarian tidak valid ditemukan", rawOutput };
    }

    return {
      result: {
        query: normalizedQuery,
        items,
        generatedAt: new Date().toISOString(),
      },
      rawOutput,
    };
  } catch (error) {
    return {
      result: null,
      error: error instanceof Error ? error.message : "Pencarian gagal",
      rawOutput: "",
    };
  }
}

export async function previewShoppingPromptPayload(
  mode: "catalog" | "search",
  params?: { query?: string; refreshPrompt?: string; searchPrompt?: string },
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const apiConfig = resolveShoppingApiConfig();
  if (!apiConfig) throw new Error("Konfigurasi API yang tersedia tidak ditemukan");
  const prompt = mode === "search"
    ? applySearchPromptTemplate(params?.searchPrompt || DEFAULT_SHOPPING_SEARCH_PROMPT, params?.query?.trim() || "Hadiah")
    : (params?.refreshPrompt || DEFAULT_SHOPPING_REFRESH_PROMPT);
  const messages = [{ role: "user" as const, content: prompt, _debugMeta: { marker: mode === "search" ? "shopping_search" : "shopping_catalog" } }];
  return {
    messages: previewMessagesForApi(apiConfig, null, messages),
    characterName: mode === "search" ? "Pencarian Belanja" : "Aplikasi Belanja",
    model: apiConfig.defaultModel,
    presetName: "(Tanpa prasetel)",
  };
}
