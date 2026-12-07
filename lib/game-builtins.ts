import { DOUDIZHU_GAME_HTML, TRUTH_OR_DARE_GAME_HTML } from "./game-builtin-html";
import type { GameTemplate } from "./game-types";

const now = "2026-06-06T00:00:00.000Z";

const EMPTY_PICKER_HTML = "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head><body></body></html>";

function template(input: Omit<GameTemplate, "playNote" | "authorId" | "authorName" | "authorAvatar" | "source" | "version" | "purchaseCount" | "rating" | "likeCount" | "favoriteCount" | "commentCount" | "createdAt" | "updatedAt"> & Partial<Pick<GameTemplate, "playNote" | "version">>): GameTemplate {
  return {
    ...input,
    playNote: input.playNote || "Game mini bawaan sistem, dapat langsung diinstal dan dimainkan.",
    authorId: "builtin",
    authorName: "Bawaan sistem",
    authorAvatar: "",
    source: "builtin",
    version: input.version ?? 1,
    purchaseCount: 0,
    rating: 5,
    likeCount: 0,
    favoriteCount: 0,
    commentCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export const GAME_BUILTIN_TEMPLATES: GameTemplate[] = [
  template({
    id: "builtin_game_doudizhu",
    title: "Landlord Bahagia",
    codeName: "DOUDIZHU",
    subtitle: "Permainan kartu klasik yang ditemani oleh karakter AI",
    synopsis: "Pilih karakter di ponsel kecil untuk duduk bersama, panggil tuan tanah, mainkan kartu, ingat kartu, dan berinteraksi secara alami dengan karakter dalam satu permainan Landlord.",
    playNote: "Game mini Landlord bawaan. Game ini memiliki halaman pemilihan karakter sendiri, akan membaca karakter yang tersedia, menyimpan kemajuan permainan, dan dapat menuliskan memori game mini pada simpul kunci.",
    coverImage: "/game-covers/doudizhu.webp",
    tags: ["Santai", "Interaksi"],
    roleSlots: [],
    pickerHtml: EMPTY_PICKER_HTML,
    gameHtml: DOUDIZHU_GAME_HTML,
    allowExternalControl: true,
  }),
  template({
    id: "builtin_game_truth_or_dare",
    title: "Truth or Dare",
    codeName: "TRUTH_OR_DARE",
    subtitle: "Interaksi tanya jawab pesta malam",
    synopsis: "Pilih beberapa karakter untuk duduk melingkar di meja, biarkan Truth or Dare mendorong ambiguitas, lelucon, godaan, dan reaksi spontan.",
    playNote: "Game mini Truth or Dare bawaan. Game ini memiliki halaman pemilihan karakter sendiri, akan memanggil paket ringan karakter, menghasilkan pertanyaan dan tanggapan, serta dapat mencatat peristiwa penting dalam permainan ini.",
    coverImage: "/game-covers/truth-or-dare.webp",
    tags: ["Cerita", "Interaksi"],
    roleSlots: [],
    pickerHtml: EMPTY_PICKER_HTML,
    gameHtml: TRUTH_OR_DARE_GAME_HTML,
    allowExternalControl: true,
  }),
];

export function getGameBuiltinTemplate(id: string): GameTemplate | undefined {
  return GAME_BUILTIN_TEMPLATES.find(game => game.id === id);
}
