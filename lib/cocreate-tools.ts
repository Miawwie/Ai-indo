import { reindexCoCreateChapters } from "./cocreate-storage";
import type { LlmToolCall, LlmToolDefinition } from "./llm-provider-adapter";
import type {
  CoCreateCastMember,
  CoCreateChapter,
  CoCreatePendingMutation,
  CoCreatePendingMutationOperation,
  CoCreateRevision,
  CoCreateSession,
  CoCreateToolArtifact,
  CoCreateToolArtifactType,
} from "./cocreate-types";

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

export type CoCreateToolCall = {
  name: string;
  args: Record<string, unknown>;
  actor?: string;
};

export type CoCreateToolFlowSegment =
  | { type: "text"; content: string }
  | { type: "tools"; toolCalls: CoCreateToolCall[] };

export type CoCreateToolResult = {
  name: string;
  success: boolean;
  data?: string;
  error?: string;
  notice: string;
  artifact?: CoCreateToolArtifact;
  pendingMutation?: CoCreatePendingMutation;
};

const MAX_TOOL_RESULT_LENGTH = 12000;

export const COCREATE_TOOL_DEFINITIONS = [
  { name: "Memeriksa", label: "Memeriksa", category: "read",  description: "Membaca bab, karakter, arsip hubungan, buku catatan; ambil saat ada keyword." },
  { name: "Tambahkan", label: "Tambahkan", category: "write", description: "Menambahkan teks di akhir teks utama / buku catatan / arsip hubungan." },
  { name: "sunting", label: "sunting", category: "write", description: "Ganti presisi atau timpa total; buat baru jika path tidak ada." },
  { name: "Hapus", label: "Hapus", category: "write", description: "Hapus seluruh bab / karakter; atau kosongkan buku catatan / arsip hubungan." },
  { name: "Ganti", label: "Ganti", category: "write", description: "Atur bab yang ditentukan sebagai bab yang sedang diedit." },
] as const;

export type CoCreateToolDefinition = (typeof COCREATE_TOOL_DEFINITIONS)[number];

const VERB_SET: Set<string> = new Set(COCREATE_TOOL_DEFINITIONS.map((tool) => tool.name));

function canonicalToolName(name: string): string {
  return name.trim();
}

function isCoCreateToolEnabled(name: string, disabledToolNames: string[] = []): boolean {
  const canonical = canonicalToolName(name);
  return !disabledToolNames.map((item) => canonicalToolName(item)).includes(canonical);
}

export function getEnabledCoCreateTools(disabledToolNames: string[] = []): CoCreateToolDefinition[] {
  return COCREATE_TOOL_DEFINITIONS.filter((tool) => isCoCreateToolEnabled(tool.name, disabledToolNames));
}

export const NATIVE_TOOL_TO_COCREATE_NAME: Record<string, string> = {
  view: "Memeriksa",
  append: "Tambahkan",
  edit: "sunting",
  remove: "Hapus",
  switch: "Ganti",
};

const COCREATE_NAME_TO_NATIVE_TOOL: Record<string, string> = Object.fromEntries(
  Object.entries(NATIVE_TOOL_TO_COCREATE_NAME).map(([native, cocreate]) => [cocreate, native]),
);

export function getCoCreateNativeToolDefinitions(
  disabledToolNames: string[] = [],
  options?: { variant?: "write" | "read" },
): LlmToolDefinition[] {
  const variant = options?.variant ?? "write";
  const allowedForVariant = variant === "read"
    ? new Set(["Memeriksa"])
    : new Set(["Memeriksa", "Tambahkan", "sunting", "Hapus", "Ganti"]);

  return getEnabledCoCreateTools(disabledToolNames)
    .filter((tool) => allowedForVariant.has(tool.name))
    .map((tool) => {
      const name = COCREATE_NAME_TO_NATIVE_TOOL[tool.name];
      if (tool.name === "查看") {
        return {
          name,
          description: "Membaca bab, karakter, hubungan antar tokoh, atau catatan karya; cari dalam target saat keyword disediakan.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path"],
            properties: {
              path: { type: "string", description: "Path target, mis. 章节, 章节/01, 章节/01/正文, 角色, 角色/李斯特, 人物关系, 笔记本." },
              keyword: { type: "string", description: "Kata kunci pencarian opsional." },
              limit: { type: "number", description: "Jumlah hasil opsional, 1-20." },
            },
          },
        };
      }
      if (tool.name === "追加") {
        return {
          name,
          description: "Menambahkan konten baru ke akhir teks utama bab, hubungan antar tokoh, atau catatan karya.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path", "content"],
            properties: {
              path: { type: "string", description: "Path target, mis. 章节/01/正文, 人物关系, 笔记本." },
              content: { type: "string", description: "Konten baru yang akan ditambahkan." },
            },
          },
        };
      }
      if (tool.name === "编辑") {
        return {
          name,
          description: "Mengganti secara presisi atau menimpa total bab, karakter, hubungan antar tokoh, atau catatan karya. Dapat membuat bab/karakter baru jika path tidak ada.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path", "new"],
            properties: {
              path: { type: "string", description: "Path target, mis. 章节/01, 章节/01/标题, 章节/01/正文, 角色/李斯特, 人物关系, 笔记本." },
              old: { type: "string", description: "Teks lama opsional; jika disediakan harus unik dalam target, digunakan untuk penggantian parsial." },
              new: { type: "string", description: "Teks baru; timpa total atau buat baru jika old tidak disediakan." },
            },
          },
        };
      }
      if (tool.name === "切换") {
        return {
          name,
          description: "Atur bab yang ditentukan sebagai bab yang sedang diedit. Hanya path bab yang valid.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path"],
            properties: {
              path: { type: "string", description: "Path bab target, mis. 章节/03." },
            },
          },
        };
      }
      return {
        name,
        description: "Hapus bab atau karakter; juga dapat mengosongkan hubungan antar tokoh atau catatan karya.",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["path"],
          properties: {
            path: { type: "string", description: "Path target, mis. 章节/01, 角色/李斯特, 人物关系, 笔记本." },
          },
        },
      };
    });
}

export function coCreateNativeToolCallToTextCall(call: LlmToolCall): CoCreateToolCall {
  return {
    name: NATIVE_TOOL_TO_COCREATE_NAME[call.name] || call.name,
    args: call.args,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Generic helpers
// ─────────────────────────────────────────────────────────────────────────────

function nowIso(): string {
  return new Date().toISOString();
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cleanText(value: unknown, maxLength: number): string {
  const text = String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function cleanInline(value: unknown, maxLength: number): string {
  return cleanText(value, maxLength).replace(/\s+/g, " ").trim();
}

function numericArg(args: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const value = Number(args[key]);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function stringArg(args: Record<string, unknown>, keys: string[], maxLength: number): string {
  for (const key of keys) {
    const value = cleanText(args[key], maxLength);
    if (value) return value;
  }
  return "";
}

function optionalStringArg(args: Record<string, unknown>, keys: string[], maxLength: number): string | undefined {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(args, key)) {
      return cleanText(args[key], maxLength);
    }
  }
  return undefined;
}

function countTextWords(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function findUnique(source: string, needle: string): { ok: true; index: number } | { ok: false; count: number } {
  if (!needle) return { ok: false, count: 0 };
  let count = 0;
  let index = -1;
  let cursor = 0;
  while (true) {
    const found = source.indexOf(needle, cursor);
    if (found < 0) break;
    count += 1;
    index = found;
    cursor = found + Math.max(needle.length, 1);
    if (count > 1) break;
  }
  return count === 1 ? { ok: true, index } : { ok: false, count };
}

function makePreview(text: string, maxLength = 360): string {
  return cleanText(text, maxLength).replace(/\n{3,}/g, "\n\n");
}

function normalizeChapterNum(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const digits = raw.replace(/[^\d]/g, "");
  return digits ? digits.padStart(2, "0") : raw;
}

function normalizeCastColor(value: string, fallback = "#d4c5a0"): string {
  const color = value.trim();
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : fallback;
}

function createAutoCastCode(name: string, existing?: CoCreateCastMember): string {
  const trimmed = name.trim();
  if (existing?.name === trimmed && existing.nameEn.trim()) return existing.nameEn;
  const ascii = trimmed.match(/[A-Za-z0-9]+/g)?.join(" ").trim();
  if (ascii) return ascii.toUpperCase().slice(0, 32);
  let hash = 0;
  for (const char of trimmed || "CAST") {
    hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
  }
  return `CAST-${hash.toString(36).toUpperCase().padStart(4, "0").slice(0, 4)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Path resolver
// ─────────────────────────────────────────────────────────────────────────────

type ResolvedPath =
  | { kind: "chapter-index" }
  | { kind: "chapter"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "chapter-body"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "chapter-title"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "chapter-title-en"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "cast-index" }
  | { kind: "cast"; member: CoCreateCastMember | null; raw: string; name: string }
  | { kind: "relationship" }
  | { kind: "notebook" }
  | { kind: "invalid"; raw: string; reason: string };

const CHAPTER_ROOT = new Set(["Bab", "chapters", "chapter"]);
const CAST_ROOT = new Set(["Karakter", "cast"]);
const RELATIONSHIP_ROOT = new Set(["Hubungan", "Hubungan", "Profil Hubungan Karakter", "relationship", "relationships", "dossier"]);
const NOTEBOOK_ROOT = new Set(["Buku Catatan", "notebook", "writerNotebook", "Catatan"]);
const BODY_SEG = new Set(["teks", "body", "content"]);
const TITLE_SEG = new Set(["Judul", "title"]);
const TITLE_EN_SEG = new Set(["Judul Inggris", "titleEn", "englishTitle", "Judul Inggris"]);

function splitPath(raw: string): string[] {
  return String(raw || "")
    .replace(/^\/+|\/+$/g, "")
    .split(/[\/]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function findChapterByNum(session: CoCreateSession, num: string): CoCreateChapter | null {
  const normalized = normalizeChapterNum(num);
  return session.chapters.find((chapter) => normalizeChapterNum(chapter.num) === normalized) || null;
}

function findCastByName(session: CoCreateSession, name: string): CoCreateCastMember | null {
  const lower = name.trim().toLocaleLowerCase();
  return session.cast.find((member) => (
    member.name === name
    || member.nameEn.toLocaleLowerCase() === lower
  )) || null;
}

function resolvePath(session: CoCreateSession, raw: string): ResolvedPath {
  const segments = splitPath(raw);
  if (segments.length === 0) return { kind: "invalid", raw, reason: "Path tidak boleh kosong." };
  const head = segments[0];

  if (RELATIONSHIP_ROOT.has(head)) return segments.length === 1 ? { kind: "relationship" } : { kind: "invalid", raw, reason: "Hubungan adalah dokumen tunggal, tidak boleh memiliki sub-path." };
  if (NOTEBOOK_ROOT.has(head)) return segments.length === 1 ? { kind: "notebook" } : { kind: "invalid", raw, reason: "Buku catatan adalah dokumen tunggal, tidak boleh memiliki sub-path." };

  if (CHAPTER_ROOT.has(head)) {
    if (segments.length === 1) return { kind: "chapter-index" };
    const numRaw = segments[1];
    const num = normalizeChapterNum(numRaw);
    const chapter = findChapterByNum(session, numRaw);
    if (segments.length === 2) return { kind: "chapter", chapter, raw, num };
    const sub = segments[2];
    if (BODY_SEG.has(sub)) return { kind: "chapter-body", chapter, raw, num };
    if (TITLE_SEG.has(sub)) return { kind: "chapter-title", chapter, raw, num };
    if (TITLE_EN_SEG.has(sub)) return { kind: "chapter-title-en", chapter, raw, num };
    return { kind: "invalid", raw, reason: `Sub-path bab hanya mendukung 正文 / 标题 / 英文标题, mendapatkan " ${sub}」。` };
  }

  if (CAST_ROOT.has(head)) {
    if (segments.length === 1) return { kind: "cast-index" };
    const name = segments.slice(1).join("/");
    const member = findCastByName(session, name);
    return { kind: "cast", member, raw, name };
  }

  return { kind: "invalid", raw, reason: `Direktori akar tidak dikenal " ${head} ". Direktori akar yang tersedia: 章节 / 角色 / 人物关系 / 笔记本.` };
}

function describePath(resolved: ResolvedPath): string {
  switch (resolved.kind) {
    case "chapter-index": return "Daftar Bab";
    case "chapter": return `Bab ${resolved.num} 章`;
    case "chapter-body": return `Bab ${resolved.num} Isi Bab`;
    case "chapter-title": return `Bab ${resolved.num} Judul Bab`;
    case "chapter-title-en": return `Bab ${resolved.num} Judul Inggris Bab`;
    case "cast-index": return "Katalog Karakter";
    case "cast": return `Karakter " ${resolved.name}」`;
    case "relationship": return "Profil Hubungan Karakter";
    case "notebook": return "Buku Catatan Karya";
    case "invalid": return resolved.raw || "(path kosong)";
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cast doc serialize/parse (markdown-ish)
// ─────────────────────────────────────────────────────────────────────────────

function formatCastDoc(member: CoCreateCastMember, options?: { revealSecret?: boolean }): string {
  const reveal = options?.revealSecret ?? !member.secretHidden;
  const lines = [
    `ID Arsip: ${member.id}`,
    `Nama: ${member.name}`,
    `Nama Kode Inggris: ${member.nameEn}`,
    `Identitas: ${member.role}`,
    `Lokasi/Latar Belakang: ${member.major}`,
    `Tag Tokoh: ${member.label}`,
    `warna: ${member.color}`,
    "Pengaturan Publik:",
    member.desc || "(Belum ada)",
  ];
  if (member.secret) {
    lines.push("");
    if (reveal) {
      lines.push("Pengaturan Tersembunyi:", member.secret);
      lines.push("Tersembunyi: Tidak");
    } else {
      lines.push("Pengaturan Tersembunyi: (Disembunyikan, tidak ditampilkan)");
      lines.push("Tersembunyi: Ya");
    }
  }
  return lines.join("\n");
}

function formatCastListItem(member: CoCreateCastMember, index: number): string {
  const visible = member.secret && !member.secretHidden ? `\nPengaturan Tersembunyi yang Terungkap: ${member.secret}` : "";
  const hidden = member.secret && member.secretHidden ? "\nTersembunyi: Ada tetapi saat ini disembunyikan." : "";
  return [
    `${index + 1}. ${member.name} / ${member.nameEn}`,
    `ID Arsip: ${member.id}`,
    `Identitas: ${member.role}`,
    `Lokasi/Latar Belakang: ${member.major}`,
    `Tag Tokoh: ${member.label}`,
    `Pengaturan Publik: ${member.desc}${visible}${hidden}`,
  ].join("\n");
}

function parseCastDoc(text: string, existing?: CoCreateCastMember): CoCreateCastMember {
  const get = (label: RegExp): string => {
    const match = label.exec(text);
    return match ? match[1].trim() : "";
  };
  const block = (label: RegExp): string => {
    const match = label.exec(text);
    if (!match) return "";
    const start = match.index + match[0].length;
    const rest = text.slice(start);
    const nextLabel = /\n(?:档案ID|姓名|英文代号|身份|位置\/背景|人物标签|颜色|公开设定|暗线设定|暗线隐藏)\s*[:：]/.exec(rest);
    return (nextLabel ? rest.slice(0, nextLabel.index) : rest).trim();
  };

  const inlineName = get(/(?:^|\n)姓名\s*[:：]\s*([^\n]+)/);
  const fallbackName = existing?.name ?? "";
  const name = inlineName || fallbackName;
  const nameEn = get(/(?:^|\n)英文代号\s*[:：]\s*([^\n]+)/) || existing?.nameEn || createAutoCastCode(name, existing);
  const role = get(/(?:^|\n)身份\s*[:：]\s*([^\n]+)/) || existing?.role || "Identitas belum diatur";
  const major = get(/(?:^|\n)位置\/背景\s*[:：]\s*([^\n]+)/) || existing?.major || "—";
  const label = get(/(?:^|\n)人物标签\s*[:：]\s*([^\n]+)/) || existing?.label || "Label tanpa judul";
  const color = normalizeCastColor(get(/(?:^|\n)颜色\s*[:：]\s*([^\n]+)/), existing?.color ?? "#d4c5a0");
  const desc = block(/(?:^|\n)公开设定\s*[:：]/) || existing?.desc || "Belum ada pengaturan publik.";
  const secretRaw = block(/(?:^|\n)暗线设定\s*[:：]/);
  const secret = secretRaw && !/^\(?隐藏/.test(secretRaw) ? secretRaw : existing?.secret ?? null;
  const hiddenRaw = get(/(?:^|\n)暗线隐藏\s*[:：]\s*([^\n]+)/).toLocaleLowerCase();
  const secretHidden = secret
    ? (hiddenRaw ? ["是", "true", "1", "yes", "隐藏"].includes(hiddenRaw) : existing?.secretHidden ?? true)
    : false;

  return {
    id: existing?.id || createId("cocreate_cast"),
    name: name.trim(),
    nameEn: nameEn.trim().toUpperCase().slice(0, 32) || createAutoCastCode(name, existing),
    role: role.trim(),
    color,
    major: major.trim(),
    label: label.trim(),
    desc: desc.trim(),
    secret: secret ? String(secret).trim() : null,
    secretHidden,
    tags: existing?.tags || [],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Chapter doc serialize/read
// ─────────────────────────────────────────────────────────────────────────────

function getChapterBody(chapter: CoCreateChapter): string {
  return chapter.content?.trim() || "";
}

function formatChapterIndexLine(chapter: CoCreateChapter): string {
  const summary = chapter.summary ? ` Ringkasan: ${chapter.summary}` : "";
  const state = chapter.archivedAt ? "archived" : "draft";
  return `${chapter.num}. ${chapter.title} / ${chapter.titleEn} [${state}] ${chapter.words} kata ${summary}`;
}

function formatChapterDoc(chapter: CoCreateChapter): string {
  const body = getChapterBody(chapter);
  return [
    `Judul: ${chapter.title}`,
    `Judul Inggris: ${chapter.titleEn}`,
    `Status: ${chapter.archivedAt ? "archived" : "draft"}`,
    `Jumlah Kata: ${chapter.words}`,
    chapter.summary ? `Ringkasan: ${chapter.summary}` : "Ringkasan: (Belum ada)",
    "",
    "---",
    "",
    body || "(Bab ini belum memiliki teks utama)",
  ].join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Revision / pending mutation factories
// ─────────────────────────────────────────────────────────────────────────────

function makeArtifact(
  toolName: string,
  resultType: CoCreateToolArtifactType,
  summary: string,
  rawResult: string | undefined,
  createdTurn: number,
  expiresAfterTurns: number,
  chapterId?: string,
): CoCreateToolArtifact {
  return {
    id: createId("cocreate_tool"),
    toolName,
    resultType,
    chapterId,
    summary: cleanText(summary, 500),
    rawResult: rawResult ? cleanText(rawResult, MAX_TOOL_RESULT_LENGTH) : undefined,
    createdTurn,
    expiresAfterTurns,
    createdAt: nowIso(),
  };
}

function createChapterRevision(
  before: CoCreateChapter,
  toolName: string,
  summary: string,
  patch?: Partial<Pick<CoCreateRevision, "afterTitle" | "afterTitleEn" | "afterContent">>,
): CoCreateRevision {
  return {
    id: createId("cocreate_revision"),
    chapterId: before.id,
    toolName,
    beforeTitle: before.title,
    beforeTitleEn: before.titleEn,
    afterTitle: patch?.afterTitle,
    afterTitleEn: patch?.afterTitleEn,
    beforeContent: before.content,
    afterContent: patch?.afterContent,
    summary,
    createdAt: nowIso(),
  };
}

function updateChapterInSession(
  session: CoCreateSession,
  chapterId: string,
  updater: (chapter: CoCreateChapter) => CoCreateChapter,
  revision?: CoCreateRevision,
): CoCreateSession {
  return {
    ...session,
    chapters: session.chapters.map((chapter) => (chapter.id === chapterId ? updater(chapter) : chapter)),
    revisions: revision ? [...session.revisions, revision].slice(-80) : session.revisions,
  };
}

function makePendingMutation(
  toolName: string,
  summary: string,
  operation: CoCreatePendingMutationOperation,
  options?: {
    chapter?: CoCreateChapter | null;
    beforePreview?: string;
    afterPreview?: string;
  },
): CoCreatePendingMutation {
  return {
    id: createId("cocreate_pending"),
    toolName,
    chapterId: options?.chapter?.id,
    chapterNum: options?.chapter?.num,
    chapterTitle: options?.chapter?.title,
    summary,
    beforePreview: options?.beforePreview,
    afterPreview: options?.afterPreview,
    operation,
    createdAt: nowIso(),
  };
}

function queuePendingMutation(session: CoCreateSession, mutation: CoCreatePendingMutation): CoCreateSession {
  return {
    ...session,
    pendingMutations: [...session.pendingMutations, mutation].slice(-12),
  };
}

function pushArtifact(session: CoCreateSession, artifact: CoCreateToolArtifact): CoCreateSession {
  return {
    ...session,
    toolArtifacts: [...session.toolArtifacts, artifact].slice(-20),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Verb handlers
// ─────────────────────────────────────────────────────────────────────────────

type HandlerCtx = {
  session: CoCreateSession;
  createdTurn: number;
  autoAccept: boolean;
};

type HandlerOutput = { session: CoCreateSession; result: CoCreateToolResult };

function fail(name: string, message: string): CoCreateToolResult {
  return { name, success: false, error: message, notice: `${name} Gagal: ${message}` };
}

function handle查看(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "Target", "Lokasi"], 200);
  if (!path) return { session: ctx.session, result: fail("Memeriksa", "Kurang path.") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("Memeriksa", resolved.reason) };

  const keyword = optionalStringArg(args, ["keyword", "query", "Kata Kunci"], 80);
  if (keyword) return runSearch(ctx, resolved, keyword, args);

  switch (resolved.kind) {
    case "chapter-index": return readChapterIndex(ctx, resolved);
    case "chapter":       return readChapter(ctx, resolved);
    case "chapter-body":  return readChapterBody(ctx, resolved);
    case "chapter-title": return readChapterTitle(ctx, resolved, "zh");
    case "chapter-title-en": return readChapterTitle(ctx, resolved, "en");
    case "cast-index":    return readCastIndex(ctx);
    case "cast":          return readCast(ctx, resolved);
    case "relationship":  return readRelationship(ctx);
    case "notebook":      return readNotebook(ctx);
  }
}

function readChapterIndex(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter-index" }>): HandlerOutput {
  void resolved;
  const data = ctx.session.chapters.length === 0
    ? "Belum ada bab saat ini."
    : ctx.session.chapters.map(formatChapterIndexLine).join("\n");
  const summary = `Melihat katalog bab, total ${ctx.session.chapters.length} telah diperbarui.`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "index", summary, data, ctx.createdTurn, 2)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function readChapter(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter" }>): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("Memeriksa", `Bab ${resolved.num} Bab tidak ada.`) };
  const data = formatChapterDoc(resolved.chapter);
  const summary = `Melihat ${resolved.chapter.num} Bab " ${resolved.chapter.title} ", sekitar ${countTextWords(getChapterBody(resolved.chapter))} kata.`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "fulltext", summary, data, ctx.createdTurn, 1, resolved.chapter.id)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function readChapterBody(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter-body" }>): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("Memeriksa", `Bab ${resolved.num} Bab tidak ada.`) };
  const data = getChapterBody(resolved.chapter) || "(Bab ini belum memiliki teks utama)";
  const summary = `Melihat ${resolved.chapter.num} Teks utama bab.`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "fulltext", summary, data, ctx.createdTurn, 1, resolved.chapter.id)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function readChapterTitle(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter-title" | "chapter-title-en" }>, lang: "zh" | "en"): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("Memeriksa", `Bab ${resolved.num} Bab tidak ada.`) };
  const data = lang === "zh" ? resolved.chapter.title : resolved.chapter.titleEn;
  const summary = `Melihat ${resolved.chapter.num} 章${lang === "zh" ? "Judul" : "Judul Inggris"}。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "fulltext", summary, data, ctx.createdTurn, 1, resolved.chapter.id)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function readCastIndex(ctx: HandlerCtx): HandlerOutput {
  if (ctx.session.cast.length === 0) {
    return {
      session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "cast", "Melihat katalog karakter, saat ini kosong.", "Saat ini tidak ada arsip karakter.", ctx.createdTurn, 3)),
      result: { name: "Memeriksa", success: true, data: "Saat ini tidak ada arsip karakter.", notice: "Melihat katalog karakter, saat ini kosong." },
    };
  }
  const data = ctx.session.cast.map(formatCastListItem).join("\n\n");
  const summary = `Melihat semua profil karakter, total ${ctx.session.cast.length} karakter.`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "cast", summary, data, ctx.createdTurn, 3)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function readCast(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "cast" }>): HandlerOutput {
  if (!resolved.member) return { session: ctx.session, result: fail("Memeriksa", `Karakter " ${resolved.name} 」tidak ada.`) };
  const data = formatCastDoc(resolved.member);
  const summary = `Melihat profil karakter「 ${resolved.member.name}」。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "cast", summary, data, ctx.createdTurn, 3)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function readRelationship(ctx: HandlerCtx): HandlerOutput {
  const data = ctx.session.relationshipDossier?.trim() || "Belum ada profil hubungan karakter saat ini.";
  const summary = ctx.session.relationshipDossier?.trim() ? "Melihat profil hubungan karakter." : "Melihat profil hubungan karakter, saat ini kosong.";
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "dossier", summary, data, ctx.createdTurn, 3)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function readNotebook(ctx: HandlerCtx): HandlerOutput {
  const data = ctx.session.writerNotebook?.trim() || "Buku catatan karya saat ini kosong.";
  const summary = ctx.session.writerNotebook?.trim() ? "Melihat buku catatan karya." : "Melihat buku catatan karya, saat ini kosong.";
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "notebook", summary, data, ctx.createdTurn, 3)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

function makeSnippet(source: string, index: number, keyword: string): string {
  const start = Math.max(0, index - 80);
  const end = Math.min(source.length, index + keyword.length + 120);
  return source.slice(start, end).replace(/\s+/g, " ").trim();
}

function runSearch(ctx: HandlerCtx, resolved: ResolvedPath, keyword: string, args: Record<string, unknown>): HandlerOutput {
  const limit = numericArg(args, "limit", 8, 1, 20);
  const lowerKeyword = keyword.toLocaleLowerCase();
  const hits: string[] = [];

  const pushHits = (label: string, source: string) => {
    let cursor = 0;
    const lowerSource = source.toLocaleLowerCase();
    while (hits.length < limit) {
      const index = lowerSource.indexOf(lowerKeyword, cursor);
      if (index < 0) break;
      hits.push(`${label}：${makeSnippet(source, index, keyword)}`);
      cursor = index + Math.max(keyword.length, 1);
    }
  };

  if (resolved.kind === "chapter-index" || resolved.kind === "chapter" || resolved.kind === "chapter-body") {
    const chapters = resolved.kind === "chapter-index"
      ? ctx.session.chapters
      : resolved.chapter ? [resolved.chapter] : [];
    for (const chapter of chapters) {
      if (hits.length >= limit) break;
      const parts = resolved.kind === "chapter-body"
        ? [getChapterBody(chapter)]
        : [chapter.title, chapter.titleEn, chapter.summary || "", getChapterBody(chapter)];
      pushHits(`Bab ${chapter.num} Bab " ${chapter.title}》`, parts.filter(Boolean).join("\n\n"));
    }
  } else if (resolved.kind === "notebook") {
    pushHits("Buku Catatan", ctx.session.writerNotebook?.trim() || "");
  } else if (resolved.kind === "relationship") {
    pushHits("Hubungan", ctx.session.relationshipDossier?.trim() || "");
  } else if (resolved.kind === "cast-index" || resolved.kind === "cast") {
    const members = resolved.kind === "cast-index" ? ctx.session.cast : resolved.member ? [resolved.member] : [];
    for (const member of members) {
      if (hits.length >= limit) break;
      pushHits(`Karakter " ${member.name}」`, formatCastDoc(member, { revealSecret: false }));
    }
  } else {
    return { session: ctx.session, result: fail("Memeriksa", `Path「 ${describePath(resolved)} 」tidak mendukung pencarian.`) };
  }

  const data = hits.length > 0 ? hits.join("\n\n") : `Tidak ada kata kunci yang ditemukan「 ${keyword}」。`;
  const summary = `Di dalam「 ${describePath(resolved)} 」mencari「 ${keyword} 」，cocok ${hits.length} item.`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("Memeriksa", "search", summary, data, ctx.createdTurn, 3)),
    result: { name: "Memeriksa", success: true, data, notice: summary },
  };
}

// ── 追加 ─────────────────────────────────────────────────────────────────────

function handle追加(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "Target", "Lokasi"], 200);
  if (!path) return { session: ctx.session, result: fail("Tambahkan", "Kurang path.") };
  const content = stringArg(args, ["content", "text", "teks", "Konten"], 12000);
  if (!content) return { session: ctx.session, result: fail("Tambahkan", "Kurang content.") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("Tambahkan", resolved.reason) };

  if (resolved.kind === "chapter-body") {
    if (!resolved.chapter) return { session: ctx.session, result: fail("Tambahkan", `Bab ${resolved.num} Bab tidak ada.`) };
    const current = getChapterBody(resolved.chapter);
    const next = current ? `${current}\n\n${content}` : content;
    return applyChapterContentChange(ctx, resolved.chapter, next, `Tambahan: Bab ${resolved.chapter.num} menambahkan sekitar ${countTextWords(content)} kata teks utama.`, content);
  }
  if (resolved.kind === "notebook") {
    const current = ctx.session.writerNotebook?.trim() || "";
    const next = current ? `${current}\n\n${content}` : content;
    return applyNotebookChange(ctx, next, `Tambahan: buku catatan karya bertambah sekitar ${countTextWords(content)} kata.`, content);
  }
  if (resolved.kind === "relationship") {
    const current = ctx.session.relationshipDossier?.trim() || "";
    const next = current ? `${current}\n\n${content}` : content;
    return applyDossierChange(ctx, next, `Tambahan: profil hubungan karakter bertambah sekitar ${countTextWords(content)} kata.`, content);
  }
  return { session: ctx.session, result: fail("Tambahkan", `「${describePath(resolved)} 」tidak mendukung penambahan; hanya dapat ditambahkan ke Bab/<Nomor>/Teks Utama, Buku Catatan, atau Hubungan Karakter.`) };
}

// ── 编辑 ─────────────────────────────────────────────────────────────────────

function handle编辑(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "Target", "Lokasi"], 200);
  if (!path) return { session: ctx.session, result: fail("sunting", "Kurang path.") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("sunting", resolved.reason) };

  const newValue = stringArg(args, ["new", "newText", "content", "value", "Cerita baru", "Konten baru"], 30000);
  const oldValue = optionalStringArg(args, ["old", "oldText", "findText", "asli"], 6000);
  const explicitTitle = cleanInline(args["title"] ?? args["标题"], 80) || undefined;

  switch (resolved.kind) {
    case "chapter-index":
    case "cast-index":
      return { session: ctx.session, result: fail("sunting", `「${describePath(resolved)} 」adalah direktori dan tidak dapat diedit secara langsung.`) };
    case "chapter":
      return editChapterDoc(ctx, resolved, oldValue, newValue, explicitTitle);
    case "chapter-body":
      return editChapterBody(ctx, resolved, oldValue, newValue);
    case "chapter-title":
      return editChapterTitle(ctx, resolved, "zh", oldValue, newValue);
    case "chapter-title-en":
      return editChapterTitle(ctx, resolved, "en", oldValue, newValue);
    case "cast":
      return editCast(ctx, resolved, oldValue, newValue);
    case "relationship":
      return editRelationship(ctx, oldValue, newValue);
    case "notebook":
      return editNotebook(ctx, oldValue, newValue);
  }
}

function surgicalReplace(source: string, oldText: string, newText: string): { ok: true; next: string } | { ok: false; reason: string } {
  const found = findUnique(source, oldText);
  if (!found.ok) return { ok: false, reason: `old cocok dalam target ${found.count} kali, harus cocok secara unik.` };
  const next = `${source.slice(0, found.index)}${newText}${source.slice(found.index + oldText.length)}`;
  return { ok: true, next };
}

// Models creating a chapter often imitate the doc format that 查看 returns
// (标题：…/状态：…/字数：…/--- separator/body), so metadata lines used to land
// inside the chapter body. Split that header off: 标题/英文标题/摘要 are applied
// to their real fields, derived lines (状态/字数) are dropped.
function parseChapterDocInput(raw: string): { title?: string; titleEn?: string; summary?: string; body: string } {
  const lines = raw.trim().split("\n");
  const meta: Record<string, string> = {};
  const metaRe = /^(标题|英文标题|状态|字数|摘要)\s*[:：]\s*(.*)$/;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i += 1; continue; }
    const match = metaRe.exec(line);
    if (!match) break;
    meta[match[1]] = match[2].trim();
    i += 1;
  }
  if (Object.keys(meta).length === 0) return { body: raw.trim() };
  while (i < lines.length && (lines[i].trim() === "" || /^-{3,}$/.test(lines[i].trim()))) i += 1;
  const summary = meta["摘要"] && !/^[(（]暂无[)）]$/.test(meta["摘要"]) ? meta["摘要"] : undefined;
  return {
    title: meta["标题"] || undefined,
    titleEn: meta["英文标题"] || undefined,
    summary,
    body: lines.slice(i).join("\n").trim(),
  };
}

function editChapterDoc(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "chapter" }>,
  oldValue: string | undefined,
  newValue: string,
  explicitTitle?: string,
): HandlerOutput {
  if (!resolved.chapter) {
    if (!newValue) return { session: ctx.session, result: fail("sunting", "Saat membuat bab baru, new tidak boleh kosong.") };
    const num = resolved.num || normalizeChapterNum(String(ctx.session.chapters.length + 1));
    if (findChapterByNum(ctx.session, num)) return { session: ctx.session, result: fail("sunting", `Bab ${num} Bab sudah ada.`) };
    const doc = parseChapterDocInput(newValue);
    const content = doc.body;
    if (!content) return { session: ctx.session, result: fail("sunting", "Saat membuat bab baru, teks utama tidak boleh kosong (untuk judul gunakan parameter title atau Bab/<Nomor>/Judul).") };
    const chapter: CoCreateChapter = {
      id: createId("chapter"),
      num,
      title: explicitTitle || doc.title || "Bab tanpa judul",
      titleEn: doc.titleEn || `CHAPTER ${num}`,
      ...(doc.summary ? { summary: doc.summary } : {}),
      words: countTextWords(content),
      content,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const summary = `Membuat Bab ${num} , sekitar ${chapter.words} kata.`;
    return commitMutation(ctx, "sunting", summary,
      { type: "create_chapter", chapter },
      {
        immediateApply: (session) => ({ ...session, chapters: [...session.chapters, chapter], activeChapterId: session.activeChapterId || chapter.id }),
        previewBefore: "(Bab baru)",
        previewAfter: makePreview(formatChapterDoc(chapter), 600),
        artifactType: "mutation",
      });
  }

  return { session: ctx.session, result: fail("sunting", "Untuk mengedit seluruh bab, gunakan Bab/<Nomor>/Teks Utama atau Bab/<Nomor>/Judul; untuk melihat seluruh bab, gunakan Lihat.") };
}

function editChapterBody(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "chapter-body" }>,
  oldValue: string | undefined,
  newValue: string,
): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("sunting", `Bab ${resolved.num} Bab tidak ada.`) };
  const current = getChapterBody(resolved.chapter);
  let nextContent: string;
  let summary: string;
  let previewBefore = "";
  let previewAfter = "";

  if (oldValue == null || oldValue === "") {
    nextContent = newValue.trim();
    summary = `Menimpa: Bab ${resolved.chapter.num} teks utama, sekitar ${countTextWords(nextContent)} kata.`;
    previewBefore = makePreview(current || "(batal)");
    previewAfter = makePreview(nextContent);
  } else {
    if (!current) return { session: ctx.session, result: fail("sunting", `Bab ${resolved.num} Bab belum memiliki teks utama, tidak dapat mengganti secara akurat.`) };
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("sunting", replaced.reason) };
    nextContent = replaced.next.trim();
    summary = newValue === ""
      ? `Menghapus: Bab ${resolved.chapter.num} Bab teks, sekitar ${countTextWords(oldValue)} kata.`
      : `Edit: Bagian ${resolved.chapter.num} Bab teks.`;
    previewBefore = makePreview(oldValue);
    previewAfter = newValue ? makePreview(newValue) : "(Hapus)";
  }
  return applyChapterContentChange(ctx, resolved.chapter, nextContent, summary, previewAfter, previewBefore);
}

function applyChapterContentChange(
  ctx: HandlerCtx,
  chapter: CoCreateChapter,
  nextContent: string,
  summary: string,
  preview?: string,
  before?: string,
): HandlerOutput {
  return commitMutation(ctx, ctxToolName(ctx, summary), summary,
    { type: "set_chapter", chapterId: chapter.id, nextContent },
    {
      chapter,
      immediateApply: (session) => {
        const revision = createChapterRevision(chapter, ctxToolName(ctx, summary), summary, { afterContent: nextContent });
        return updateChapterInSession(session, chapter.id, (item) => ({
          ...item,
          content: nextContent,
          words: countTextWords(nextContent),
          updatedAt: nowIso(),
        }), revision);
      },
      previewBefore: before ?? makePreview(getChapterBody(chapter), 600),
      previewAfter: preview ?? makePreview(nextContent, 600),
      artifactType: "mutation",
    });
}

function ctxToolName(ctx: HandlerCtx, summary: string): string {
  void ctx;
  if (summary.startsWith("追加")) return "Tambahkan";
  if (summary.startsWith("删除")) return "Hapus";
  return "sunting";
}

function editChapterTitle(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "chapter-title" | "chapter-title-en" }>,
  lang: "zh" | "en",
  oldValue: string | undefined,
  newValue: string,
): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("sunting", `Bab ${resolved.num} Bab tidak ada.`) };
  const current = lang === "zh" ? resolved.chapter.title : resolved.chapter.titleEn;
  let nextValue: string;
  if (oldValue == null || oldValue === "") {
    nextValue = newValue.trim();
  } else {
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("sunting", replaced.reason) };
    nextValue = replaced.next.trim();
  }
  if (!nextValue) return { session: ctx.session, result: fail("sunting", "Judul tidak boleh kosong.") };
  const summary = `Edit: Bagian ${resolved.chapter.num} 章${lang === "zh" ? "Judul" : "Judul Inggris"} Ubah menjadi " ${nextValue}」。`;
  const operation: CoCreatePendingMutationOperation = lang === "zh"
    ? { type: "set_chapter", chapterId: resolved.chapter.id, nextTitle: nextValue }
    : { type: "set_chapter", chapterId: resolved.chapter.id, nextTitleEn: nextValue };
  const chapter = resolved.chapter;
  return commitMutation(ctx, "sunting", summary, operation, {
    chapter,
    immediateApply: (session) => {
      const revision = createChapterRevision(chapter, "sunting", summary, lang === "zh" ? { afterTitle: nextValue } : { afterTitleEn: nextValue });
      return updateChapterInSession(session, chapter.id, (item) => ({
        ...item,
        title: lang === "zh" ? nextValue : item.title,
        titleEn: lang === "en" ? nextValue : item.titleEn,
        updatedAt: nowIso(),
      }), revision);
    },
    previewBefore: current,
    previewAfter: nextValue,
    artifactType: "mutation",
  });
}

function editCast(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "cast" }>,
  oldValue: string | undefined,
  newValue: string,
): HandlerOutput {
  // Existing member → update
  if (resolved.member) {
    let nextDoc: string;
    if (oldValue == null || oldValue === "") {
      nextDoc = newValue;
    } else {
      const currentDoc = formatCastDoc(resolved.member, { revealSecret: true });
      const replaced = surgicalReplace(currentDoc, oldValue, newValue);
      if (!replaced.ok) return { session: ctx.session, result: fail("sunting", replaced.reason) };
      nextDoc = replaced.next;
    }
    const nextMember = parseCastDoc(nextDoc, resolved.member);
    if (!nextMember.name) return { session: ctx.session, result: fail("sunting", "Nama karakter kosong setelah pembaruan.") };
    if (nextMember.name !== resolved.member.name && ctx.session.cast.some((item) => item.id !== resolved.member!.id && item.name === nextMember.name)) {
      return { session: ctx.session, result: fail("sunting", `Karakter dengan nama yang sama sudah ada " ${nextMember.name}」。`) };
    }
    const summary = `Edit: Karakter " ${resolved.member.name} " arsip.`;
    return commitMutation(ctx, "sunting", summary,
      { type: "set_cast", memberId: resolved.member.id, nextMember },
      {
        immediateApply: (session) => ({
          ...session,
          cast: session.cast.map((item) => (item.id === resolved.member!.id ? nextMember : item)),
        }),
        previewBefore: makePreview(formatCastDoc(resolved.member, { revealSecret: true }), 600),
        previewAfter: makePreview(formatCastDoc(nextMember, { revealSecret: true }), 600),
        artifactType: "mutation",
      });
  }

  // Member doesn't exist → create
  if (!newValue.trim()) return { session: ctx.session, result: fail("sunting", "Saat membuat arsip karakter baru, new tidak boleh kosong.") };
  const seed: CoCreateCastMember = {
    id: createId("cocreate_cast"),
    name: resolved.name,
    nameEn: createAutoCastCode(resolved.name),
    role: "Identitas belum diatur",
    color: "#d4c5a0",
    major: "—",
    label: "Label tanpa judul",
    desc: "Belum ada pengaturan publik.",
    secret: null,
    secretHidden: false,
    tags: [],
  };
  const member = parseCastDoc(newValue, seed);
  if (!member.name) return { session: ctx.session, result: fail("sunting", "Nama karakter kosong.") };
  if (ctx.session.cast.some((item) => item.name === member.name)) {
    return { session: ctx.session, result: fail("sunting", `Karakter dengan nama yang sama sudah ada " ${member.name}」。`) };
  }
  const summary = `Buat Baru: Arsip karakter " ${member.name}」。`;
  return commitMutation(ctx, "sunting", summary,
    { type: "create_cast", member },
    {
      immediateApply: (session) => ({ ...session, cast: [...session.cast, member] }),
      previewBefore: "(Karakter Baru)",
      previewAfter: makePreview(formatCastDoc(member, { revealSecret: true }), 600),
      artifactType: "mutation",
    });
}

function editRelationship(ctx: HandlerCtx, oldValue: string | undefined, newValue: string): HandlerOutput {
  const current = ctx.session.relationshipDossier?.trim() || "";
  let next: string;
  if (oldValue == null || oldValue === "") {
    next = newValue.trim();
  } else {
    if (!current) return { session: ctx.session, result: fail("sunting", "Arsip hubungan karakter kosong.") };
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("sunting", replaced.reason) };
    next = replaced.next.trim();
  }
  const summary = `Edit: Arsip hubungan karakter, sekitar ${countTextWords(next)} kata.`;
  return applyDossierChange(ctx, next, summary, next, current);
}

function editNotebook(ctx: HandlerCtx, oldValue: string | undefined, newValue: string): HandlerOutput {
  const current = ctx.session.writerNotebook?.trim() || "";
  let next: string;
  if (oldValue == null || oldValue === "") {
    next = newValue.trim();
  } else {
    if (!current) return { session: ctx.session, result: fail("sunting", "Catatan karya kosong.") };
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("sunting", replaced.reason) };
    next = replaced.next.trim();
  }
  const summary = `Edit: Catatan karya, sekitar ${countTextWords(next)} kata.`;
  return applyNotebookChange(ctx, next, summary, next, current);
}

function applyDossierChange(
  ctx: HandlerCtx,
  next: string,
  summary: string,
  preview?: string,
  before?: string,
): HandlerOutput {
  return commitMutation(ctx, ctxToolName(ctx, summary), summary,
    { type: "set_dossier", content: next },
    {
      immediateApply: (session) => ({ ...session, relationshipDossier: next }),
      previewBefore: before ?? makePreview(ctx.session.relationshipDossier || "(batal)"),
      previewAfter: makePreview(preview ?? next),
      artifactType: "dossier",
    });
}

function applyNotebookChange(
  ctx: HandlerCtx,
  next: string,
  summary: string,
  preview?: string,
  before?: string,
): HandlerOutput {
  return commitMutation(ctx, ctxToolName(ctx, summary), summary,
    { type: "set_notebook", content: next },
    {
      immediateApply: (session) => ({ ...session, writerNotebook: next }),
      previewBefore: before ?? makePreview(ctx.session.writerNotebook || "(batal)"),
      previewAfter: makePreview(preview ?? next),
      artifactType: "notebook",
    });
}

// ── 删除 ─────────────────────────────────────────────────────────────────────

function handle删除(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "Target", "Lokasi"], 200);
  if (!path) return { session: ctx.session, result: fail("Hapus", "Kurang path.") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("Hapus", resolved.reason) };

  switch (resolved.kind) {
    case "chapter-index":
    case "cast-index":
      return { session: ctx.session, result: fail("Hapus", `Tidak dapat menghapus " ${describePath(resolved)} " seluruh direktori.`) };
    case "chapter": {
      if (!resolved.chapter) return { session: ctx.session, result: fail("Hapus", `Bab ${resolved.num} Bab tidak ada.`) };
      const chapter = resolved.chapter;
      const summary = `Menghapus: Bab ${chapter.num} Bab " ${chapter.title}》。`;
      return commitMutation(ctx, "Hapus", summary,
        { type: "delete_chapter", chapterId: chapter.id },
        {
          chapter,
          immediateApply: (session) => {
            const remaining = reindexCoCreateChapters(session.chapters.filter((item) => item.id !== chapter.id));
            return {
              ...session,
              chapters: remaining,
              revisions: session.revisions.filter((rev) => rev.chapterId !== chapter.id),
              toolArtifacts: session.toolArtifacts.filter((artifact) => artifact.chapterId !== chapter.id),
              activeChapterId: session.activeChapterId === chapter.id
                ? remaining[0]?.id || ""
                : session.activeChapterId,
            };
          },
          previewBefore: makePreview(formatChapterDoc(chapter), 600),
          previewAfter: "(Hapus)",
          artifactType: "mutation",
        });
    }
    case "chapter-body":
      if (!resolved.chapter) return { session: ctx.session, result: fail("Hapus", `Bab ${resolved.num} Bab tidak ada.`) };
      return applyChapterContentChange(ctx, resolved.chapter, "", `Kosongkan: Bagian ${resolved.chapter.num} Teks utama bab.`, "(Dikosongkan)");
    case "chapter-title":
    case "chapter-title-en":
      return { session: ctx.session, result: fail("Hapus", "Judul tidak boleh kosong, gunakan \"Edit\" untuk menulis ulang judul.") };
    case "cast": {
      if (!resolved.member) return { session: ctx.session, result: fail("Hapus", `Karakter " ${resolved.name} 」tidak ada.`) };
      const member = resolved.member;
      const summary = `Hapus: Arsip karakter " ${member.name}」。`;
      return commitMutation(ctx, "Hapus", summary,
        { type: "delete_cast", memberId: member.id },
        {
          immediateApply: (session) => ({ ...session, cast: session.cast.filter((item) => item.id !== member.id) }),
          previewBefore: makePreview(formatCastDoc(member, { revealSecret: true }), 600),
          previewAfter: "(Hapus)",
          artifactType: "mutation",
        });
    }
    case "relationship":
      return applyDossierChange(ctx, "", "Kosongkan: Arsip hubungan karakter.", "(Dikosongkan)");
    case "notebook":
      return applyNotebookChange(ctx, "", "Kosongkan: Catatan karya.", "(Dikosongkan)");
  }
}

function handle切换(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "Target", "Lokasi"], 200);
  if (!path) return { session: ctx.session, result: fail("Ganti", "Kurang path.") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("Ganti", resolved.reason) };
  if (resolved.kind !== "chapter"
    && resolved.kind !== "chapter-body"
    && resolved.kind !== "chapter-title"
    && resolved.kind !== "chapter-title-en") {
    return { session: ctx.session, result: fail("Ganti", `Hanya dapat beralih jalur bab, tidak dapat beralih ke " ${describePath(resolved)}」。`) };
  }
  if (!resolved.chapter) {
    return { session: ctx.session, result: fail("Ganti", `Bab ${resolved.num} Bab tidak ada.`) };
  }
  const chapter = resolved.chapter;
  if (ctx.session.activeChapterId === chapter.id) {
    return {
      session: ctx.session,
      result: {
        name: "Ganti",
        success: true,
        data: `Sudah menjadi bab saat ini: Bagian ${chapter.num} Bab " ${chapter.title}》。`,
        notice: `Sudah menjadi bab saat ini: Bagian ${chapter.num} telah diperbarui.`,
      },
    };
  }
  const nextSession: CoCreateSession = { ...ctx.session, activeChapterId: chapter.id };
  return {
    session: nextSession,
    result: {
      name: "Ganti",
      success: true,
      data: `Bab yang sedang diedit telah dialihkan ke Bagian ${chapter.num} Bab " ${chapter.title}》。`,
      notice: `Beralih ke Bagian ${chapter.num} Bab " ${chapter.title}》。`,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// commit pipeline: autoAccept → 立即落地 + revision；否则 → pending 队列
// ─────────────────────────────────────────────────────────────────────────────

function commitMutation(
  ctx: HandlerCtx,
  toolName: string,
  summary: string,
  operation: CoCreatePendingMutationOperation,
  options: {
    chapter?: CoCreateChapter | null;
    immediateApply: (session: CoCreateSession) => CoCreateSession;
    previewBefore?: string;
    previewAfter?: string;
    artifactType: CoCreateToolArtifactType;
  },
): HandlerOutput {
  if (ctx.autoAccept) {
    const applied = options.immediateApply(ctx.session);
    const artifact = makeArtifact(toolName, options.artifactType, summary, summary, ctx.createdTurn, 4, options.chapter?.id);
    return {
      session: pushArtifact(applied, artifact),
      result: { name: toolName, success: true, data: summary, notice: summary, artifact },
    };
  }

  const mutation = makePendingMutation(toolName, summary, operation, {
    chapter: options.chapter ?? null,
    beforePreview: options.previewBefore,
    afterPreview: options.previewAfter,
  });
  const queued = queuePendingMutation(ctx.session, mutation);
  const artifact = makeArtifact(toolName, options.artifactType, summary, summary, ctx.createdTurn, 4, options.chapter?.id);
  return {
    session: pushArtifact(queued, artifact),
    result: {
      name: toolName,
      success: true,
      data: `${summary} Hanya akan diterapkan setelah dikonfirmasi pengguna.`,
      notice: summary,
      artifact,
      pendingMutation: mutation,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher
// ─────────────────────────────────────────────────────────────────────────────

export function executeCoCreateToolCalls(
  session: CoCreateSession,
  toolCalls: CoCreateToolCall[],
  createdTurn: number,
  disabledToolNames: string[] = [],
  options?: { autoAccept?: boolean },
): { session: CoCreateSession; results: CoCreateToolResult[]; resultContent: string; notices: string[] } {
  let working = session;
  const autoAccept = options?.autoAccept ?? session.settings?.autoAccept ?? true;
  const results: CoCreateToolResult[] = [];

  for (const call of toolCalls) {
    const verb = canonicalToolName(call.name);
    if (!VERB_SET.has(verb)) {
      results.push({ name: call.name, success: false, error: `Aksi tidak dikenal " ${call.name} ", hanya mendukung: Lihat / Tambah / Edit / Ganti / Beralih.`, notice: `Eksekusi aksi gagal: ${call.name} Tidak ada.` });
      continue;
    }
    if (!isCoCreateToolEnabled(verb, disabledToolNames)) {
      results.push({ name: verb, success: false, error: "Aksi tersebut telah dimatikan di pengaturan.", notice: `Eksekusi aksi gagal: ${verb} Dinonaktifkan.` });
      continue;
    }
    const ctx: HandlerCtx = { session: working, createdTurn, autoAccept };
    let output: HandlerOutput;
    switch (verb) {
      case "查看": output = handle查看(ctx, call.args); break;
      case "追加": output = handle追加(ctx, call.args); break;
      case "编辑": output = handle编辑(ctx, call.args); break;
      case "删除": output = handle删除(ctx, call.args); break;
      case "切换": output = handle切换(ctx, call.args); break;
      default:
        output = { session: working, result: fail(verb, "Aksi belum diimplementasikan.") };
    }
    working = output.session;
    results.push(output.result);
  }

  const resultContent = [
    "<cocreate_action_results>",
    ...results.map((result) => [
      `<action_result name="${result.name}" success="${result.success ? "true" : "false"}">`,
      result.success ? result.data || result.notice : result.error || result.notice,
      "</action_result>",
    ].join("\n")),
    "</cocreate_action_results>",
    "Lanjutkan. Tentukan langkah berikutnya:",
    "न",
    "- Jika aksi tidak lagi diperlukan, tulis respons pengguna yang lengkap (pembuatan konten / umpan balik diskusi).",
    "Dilarang: Pada putaran tengah (saat masih harus memanggil aksi), menulis penjelasan panjang, mengulang apa yang baru saja dilakukan, melaporkan penyelesaian, atau membuat daftar rencana.",
    "Dilarang: Mengulang tag XML atau teks asli hasil aksi kali ini.",
    autoAccept
      ? "Dilarang: Mengeluarkan kembali instruksi aksi yang persis sama dengan putaran ini, kecuali masih perlu pemeriksaan tambahan atau parameternya memang berbeda."
      : "Mode saat ini adalah \"Setiap Konfirmasi\": Menulis aksi tidak akan langsung berlaku, perlu mengingatkan pengguna untuk mengonfirmasi atau membatalkan pada putaran akhir.",
  ].join("\n");

  return {
    session: working,
    results,
    resultContent: cleanText(resultContent, MAX_TOOL_RESULT_LENGTH * 2),
    notices: results.map((result) => result.notice),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Pending mutation apply / discard
// ─────────────────────────────────────────────────────────────────────────────

function removePendingMutation(session: CoCreateSession, mutationId: string): CoCreateSession {
  return {
    ...session,
    pendingMutations: session.pendingMutations.filter((mutation) => mutation.id !== mutationId),
  };
}

export function discardCoCreatePendingMutation(session: CoCreateSession, mutationId: string): CoCreateSession {
  return removePendingMutation(session, mutationId);
}

export function applyCoCreatePendingMutation(
  session: CoCreateSession,
  mutationId: string,
): { session: CoCreateSession; success: boolean; notice: string; error?: string } {
  const mutation = session.pendingMutations.find((item) => item.id === mutationId);
  if (!mutation) return { session, success: false, notice: "Modifikasi yang menunggu konfirmasi tidak ada.", error: "Modifikasi yang menunggu konfirmasi tidak ada." };

  const baseSession = removePendingMutation(session, mutationId);
  const op = mutation.operation;

  if (op.type === "create_chapter") {
    if (baseSession.chapters.some((item) => item.id === op.chapter.id || normalizeChapterNum(item.num) === normalizeChapterNum(op.chapter.num))) {
      return { session: baseSession, success: false, notice: `Gagal membuat baru: ke- ${op.chapter.num} Bab sudah ada.`, error: "Bab target sudah ada." };
    }
    return {
      session: { ...baseSession, chapters: [...baseSession.chapters, op.chapter], activeChapterId: baseSession.activeChapterId || op.chapter.id },
      success: true,
      notice: `Berhasil membuat bab ke- ${op.chapter.num} telah diperbarui.`,
    };
  }
  if (op.type === "delete_chapter") {
    const chapter = baseSession.chapters.find((item) => item.id === op.chapterId);
    if (!chapter) return { session: baseSession, success: false, notice: "Gagal menghapus: Bab target tidak ada.", error: "Bab target tidak ada." };
    const remaining = reindexCoCreateChapters(baseSession.chapters.filter((item) => item.id !== chapter.id));
    return {
      session: {
        ...baseSession,
        chapters: remaining,
        revisions: baseSession.revisions.filter((rev) => rev.chapterId !== chapter.id),
        toolArtifacts: baseSession.toolArtifacts.filter((artifact) => artifact.chapterId !== chapter.id),
        activeChapterId: baseSession.activeChapterId === chapter.id
          ? remaining[0]?.id || ""
          : baseSession.activeChapterId,
      },
      success: true,
      notice: `Bab ${chapter.num} telah diperbarui.`,
    };
  }
  if (op.type === "set_chapter") {
    const chapter = baseSession.chapters.find((item) => item.id === op.chapterId);
    if (!chapter) return { session: baseSession, success: false, notice: "Gagal menerapkan: Bab target tidak ada.", error: "Bab target tidak ada." };
    const nextTitle = op.nextTitle ?? chapter.title;
    const nextTitleEn = op.nextTitleEn ?? chapter.titleEn;
    const nextContent = op.nextContent ?? chapter.content;
    const revision = createChapterRevision(chapter, "sunting", mutation.summary, {
      afterTitle: op.nextTitle,
      afterTitleEn: op.nextTitleEn,
      afterContent: op.nextContent,
    });
    return {
      session: updateChapterInSession(baseSession, chapter.id, (item) => ({
        ...item,
        title: nextTitle,
        titleEn: nextTitleEn,
        content: nextContent,
        words: nextContent == null ? item.words : countTextWords(nextContent),
        updatedAt: nowIso(),
      }), revision),
      success: true,
      notice: mutation.summary,
    };
  }
  if (op.type === "create_cast") {
    if (baseSession.cast.some((item) => item.name === op.member.name)) {
      return { session: baseSession, success: false, notice: `Gagal membuat baru: Karakter sudah ada " ${op.member.name}」。`, error: "Karakter dengan nama yang sama sudah ada." };
    }
    return {
      session: { ...baseSession, cast: [...baseSession.cast, op.member] },
      success: true,
      notice: `Arsip karakter baru telah dibuat: ${op.member.name}。`,
    };
  }
  if (op.type === "delete_cast") {
    const member = baseSession.cast.find((item) => item.id === op.memberId);
    if (!member) return { session: baseSession, success: false, notice: "Gagal menghapus: Karakter target tidak ada.", error: "Karakter target tidak ada." };
    return {
      session: { ...baseSession, cast: baseSession.cast.filter((item) => item.id !== member.id) },
      success: true,
      notice: `Profil karakter telah dihapus: ${member.name}。`,
    };
  }
  if (op.type === "set_cast") {
    const member = baseSession.cast.find((item) => item.id === op.memberId);
    if (!member) return { session: baseSession, success: false, notice: "Gagal menerapkan: Karakter target tidak ada.", error: "Karakter target tidak ada." };
    if (op.nextMember.name !== member.name && baseSession.cast.some((item) => item.id !== member.id && item.name === op.nextMember.name)) {
      return { session: baseSession, success: false, notice: `Gagal menerapkan: Karakter dengan nama yang sama sudah ada " ${op.nextMember.name}」。`, error: "Karakter dengan nama yang sama sudah ada." };
    }
    return {
      session: { ...baseSession, cast: baseSession.cast.map((item) => (item.id === member.id ? op.nextMember : item)) },
      success: true,
      notice: `Profil karakter telah diperbarui: ${op.nextMember.name}。`,
    };
  }
  if (op.type === "set_dossier") {
    return { session: { ...baseSession, relationshipDossier: op.content }, success: true, notice: "Arsip hubungan antar tokoh telah diperbarui." };
  }
  if (op.type === "set_notebook") {
    return { session: { ...baseSession, writerNotebook: op.content }, success: true, notice: "Catatan karya telah diperbarui." };
  }

  return { session: baseSession, success: false, notice: "Jenis operasi tertunda yang tidak diketahui.", error: "Jenis operasi tertunda yang tidak diketahui." };
}

// ─────────────────────────────────────────────────────────────────────────────
// Rollback (chapter only)
// ─────────────────────────────────────────────────────────────────────────────

export function rollbackCoCreateRevision(
  session: CoCreateSession,
  revisionId: string,
): { session: CoCreateSession; success: boolean; notice: string; error?: string } {
  const revision = session.revisions.find((item) => item.id === revisionId);
  if (!revision) return { session, success: false, notice: "Catatan revisi tidak ada.", error: "Catatan revisi tidak ada." };
  const chapter = session.chapters.find((item) => item.id === revision.chapterId);
  if (!chapter) return { session, success: false, notice: "Bab target tidak ada, tidak dapat membatalkan.", error: "Bab target tidak ada." };

  const nextSession = updateChapterInSession({
    ...session,
    revisions: session.revisions.filter((item) => item.id !== revisionId),
  }, chapter.id, (item) => ({
    ...item,
    title: revision.beforeTitle || item.title,
    titleEn: revision.beforeTitleEn || item.titleEn,
    content: revision.beforeContent ?? item.content,
    words: revision.beforeContent == null ? item.words : countTextWords(revision.beforeContent),
    updatedAt: nowIso(),
  }));
  return { session: nextSession, success: true, notice: `Berhasil membatalkan: ${revision.summary}` };
}

// ─────────────────────────────────────────────────────────────────────────────
// Parser (JSON-only inline syntax)
// ─────────────────────────────────────────────────────────────────────────────

export function parseCoCreateToolCalls(text: string): { cleanText: string; toolCalls: CoCreateToolCall[] } {
  const flow = parseCoCreateToolFlow(text);
  return { cleanText: flow.cleanText, toolCalls: flow.toolCalls };
}

export function parseCoCreateToolFlow(text: string): {
  cleanText: string;
  toolCalls: CoCreateToolCall[];
  segments: CoCreateToolFlowSegment[];
} {
  const toolCalls: CoCreateToolCall[] = [];
  const segments: CoCreateToolFlowSegment[] = [];
  let cursor = 0;
  let lastIndex = 0;

  while (cursor < text.length) {
    const startToken = findActionToken(text, cursor);
    if (!startToken) break;

    const before = text.slice(lastIndex, startToken.start).replace(/\n{3,}/g, "\n\n").trim();
    if (before) segments.push({ type: "text", content: before });

    const block = text.slice(startToken.start, startToken.end);
    const call = parseInlineActionBlock(block);
    if (call) {
      toolCalls.push(call);
      segments.push({ type: "tools", toolCalls: [call] });
    } else {
      segments.push({ type: "text", content: block });
    }
    lastIndex = startToken.end;
    cursor = startToken.end;
  }
  const after = text.slice(lastIndex).replace(/\n{3,}/g, "\n\n").trim();
  if (after) segments.push({ type: "text", content: after });

  const cleanText = segments
    .filter((segment): segment is Extract<CoCreateToolFlowSegment, { type: "text" }> => segment.type === "text")
    .map((segment) => segment.content)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { cleanText, toolCalls, segments };
}

function findActionToken(text: string, from: number): { start: number; end: number } | null {
  const pattern = /\[[^\[\]]{0,40}?(?:执行动作|工具调用)\s*[:：]/g;
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return null;
  const start = match.index;
  // Walk forward to find the matching `]` that closes this block, respecting JSON braces/strings.
  let inString = false;
  let escaped = false;
  let bracketDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") { inString = true; continue; }
    if (ch === "{") braceDepth += 1;
    else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === "(" || ch === "（") parenDepth += 1;
    else if (ch === ")" || ch === "）") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") {
      bracketDepth -= 1;
      if (bracketDepth === 0 && braceDepth === 0 && parenDepth === 0) {
        return { start, end: i + 1 };
      }
    }
  }
  return null;
}

function parseInlineActionBlock(block: string): CoCreateToolCall | null {
  if (!block.startsWith("[") || !block.endsWith("]")) return null;
  const inner = block.slice(1, -1).trim();
  const actionIdx = Math.max(inner.indexOf("执行动作"), inner.indexOf("工具调用"));
  if (actionIdx < 0) return null;
  const actor = inner.slice(0, actionIdx).trim().replace(/^["'“”]+|["'“”]+$/g, "") || undefined;
  const afterAction = inner.slice(actionIdx).replace(/^(?:执行动作|工具调用)\s*[:：]\s*/, "").trim();
  const parsed = splitNameAndPayload(afterAction);
  if (!parsed.name) return null;
  return {
    name: parsed.name,
    args: parseArgsJson(parsed.payload),
    actor,
  };
}

function splitNameAndPayload(text: string): { name: string; payload: string } {
  const stops = ["(", "（", "{"]
    .map((marker) => text.indexOf(marker))
    .filter((index) => index >= 0);
  const stopIndex = stops.length > 0 ? Math.min(...stops) : -1;
  if (stopIndex >= 0) {
    return { name: text.slice(0, stopIndex).trim().replace(/[:：]\s*$/, ""), payload: text.slice(stopIndex).trim() };
  }
  return { name: text.trim(), payload: "" };
}

function parseArgsJson(payload: string): Record<string, unknown> {
  // Try the payload AS-IS first. Novel content legitimately contains Chinese
  // curly quotes (dialogue) inside string values — that is valid JSON. The old
  // code globally replaced “” with " before parsing, which corrupted those
  // values into unescaped quotes, failed strict parsing, and fell into the
  // loose parser whose catch-path kept \n as literal text in the chapter.
  // Quote replacement is now only a fallback for the case the model actually
  // used curly quotes as JSON delimiters.
  const rawJson = extractJsonObject(payload);
  const replacedJson = extractJsonObject(payload.replace(/[“”]/g, "\"").replace(/[‘’]/g, "'"));
  const candidates: string[] = [];
  for (const candidate of [rawJson, replacedJson, replacedJson.replace(/'/g, "\"")]) {
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  }
  if (candidates.length === 0) return {};
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // try next
    }
  }
  const loose = parseLooseArgs(rawJson || replacedJson);
  if (Object.keys(loose).length > 0) return loose;
  return parseLooseArgs(replacedJson);
}

function extractJsonObject(value: string): string {
  const start = value.indexOf("{");
  if (start < 0) return "";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const char = value[index];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (char === "\\") { escaped = true; continue; }
      if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") { inString = true; continue; }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return value.slice(start, index + 1);
    }
  }
  return value.slice(start);
}

function parseLooseArgs(value: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const pattern = /"([^"\\]+)"\s*:\s*"([\s\S]*?)"(?=\s*,\s*"[^"\\]+"\s*:|\s*}\s*$)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    try { result[match[1]] = JSON.parse(`"${match[2].replace(/\r?\n/g, "\\n")}"`); }
    catch {
      // Manual unescape so \n etc. never end up as literal text in chapters
      // (JSON.parse rejects values that contain unescaped inner quotes).
      result[match[1]] = match[2].replace(/\\(n|r|t|"|\\)/g, (_, ch: string) =>
        ch === "n" ? "\n" : ch === "r" ? "\r" : ch === "t" ? "\t" : ch);
    }
  }
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Prompt formatter
// ─────────────────────────────────────────────────────────────────────────────

export function formatCoCreateToolsForPrompt(
  disabledToolNames: string[] = [],
  options?: { autoAccept?: boolean; variant?: "write" | "read" },
): string {
  const variant = options?.variant ?? "write";
  const enabledVerbs = new Set(getEnabledCoCreateTools(disabledToolNames).map((tool) => tool.name));
  // Read variant only ever exposes the 查看 verb.
  const allowedForVariant = variant === "read"
    ? new Set(["Memeriksa"])
    : new Set(["Memeriksa", "Tambahkan", "sunting", "Hapus", "Ganti"]);
  const activeVerbs = new Set([...enabledVerbs].filter((verb) => allowedForVariant.has(verb)));

  if (activeVerbs.size === 0) {
    return [
      "<cocreate_actions>",
      "Semua aksi co-creation saat ini dinonaktifkan.",
      "Jangan keluarkan instruksi aksi; harap balas pengguna secara natural hanya berdasarkan konteks yang ada.",
      "</cocreate_actions>",
    ].join("\n");
  }

  const lines: string[] = [];
  lines.push("<cocreate_actions>");
  lines.push("Anda dan {{user}} sedang menulis bersama sebuah novel. Novel diatur ke dalam direktori proyek:");
  lines.push("");
  lines.push("  Bab                       Direktori");
  lines.push("  Bab/<Nomor>                Tampilan baca-saja seluruh bab (Judul + Status + Jumlah kata + Ringkasan + Teks)");
  if (variant === "write") {
    lines.push("  Bab/<Nomor>/teks           Teks murni");
    lines.push("  Bab/<Nomor>/judul          Judul Bahasa Mandarin");
    lines.push("  Bab/<Nomor>/judul_inggris  Judul Bahasa Inggris");
  }
  lines.push("  Karakter                  Direktori");
  lines.push("  Karakter/<Nama>           Arsip karakter tunggal");
  lines.push("  Hubungan_Karakter         Dokumen tunggal");
  lines.push("  Buku_Catatan              Dokumen tunggal");
  lines.push("");
  lines.push("Sintaks aksi diseragamkan menjadi: [Jalankan Aksi:kata_kerja({Objek JSON})] [Eksekusi Aksi]");
  lines.push("");
  lines.push("[Struktur Putaran — Penting]");
  lines.push("Satu permintaan pengguna mungkin memerlukan beberapa panggilan LLM. Setiap putaran keluaran Anda = 0~1 kalimat transisi niat + 0~N aksi.");
  lines.push("- Putaran Tengah (Anda masih harus memanggil aksi pada putaran ini): Hanya izinkan transisi niat minimalis (≤30 kata, misalnya \"Saya akan melihat teks aslinya\"), atau panggil langsung tanpa transisi. **Dilarang menjelaskan, mengulang, melaporkan yang sudah selesai, atau membuat rencana**—ini adalah kesalahan umum yang menganggap setiap putaran sebagai balasan akhir.");
  lines.push("- Putaran Akhir (Anda tidak lagi memanggil aksi apa pun): Baru tulis respons pengguna yang lengkap (pembuatan teks / umpan balik diskusi / menanyakan detail).");
  lines.push("- Hasil aksi dikembalikan oleh sistem kepada Anda, tidak ditampilkan kepada pengguna; setelah mendapatkan hasilnya, tentukan apakah akan \"lanjutkan aksi\" atau \"tulis respons akhir\", jangan melaporkan dulu baru lanjut.");
  lines.push("");

  if (variant === "write") {
    const mode = options?.autoAccept === false ? "Setiap Konfirmasi" : "Terima Otomatis";
    const modeNote = options?.autoAccept === false
      ? "Saat ini dalam mode \"Setiap Konfirmasi\": Semua aksi tulis (tambah / edit / hapus) tidak akan langsung berlaku, masuk ke antrean menunggu konfirmasi, perlu mengingatkan pengguna untuk mengonfirmasi atau membatalkan di UI."
      : "Saat ini dalam mode \"Terima Otomatis\": Semua aksi tulis (tambah / edit / hapus) langsung berlaku, dapat dibatalkan oleh pengguna (hanya perubahan terkait bab).";
    lines.push(`Mode konfirmasi saat ini: ${mode}。`);
    lines.push(modeNote);
    lines.push("");
  }

  if (activeVerbs.has("Memeriksa")) {
    lines.push("—— Lihat ——");
    lines.push("- {\"path\":\"章节\"}                                      Daftar direktori bab");
    lines.push("- {\"path\":\"章节/03\"}                                   Baca Bab 03");
    lines.push("- {\"path\":\"角色\"} / {\"path\":\"角色/角色A\"}             Daftar karakter / profil tunggal");
    lines.push("- {\"path\":\"人物关系\"} / {\"path\":\"笔记本\"}            Baca dokumen tunggal");
    lines.push("- {\"path\":\"章节\",\"keyword\":\"怀表\",\"limit\":8}        Cari kata kunci dalam rentang");
    lines.push("");
  }
  if (activeVerbs.has("Tambahkan")) {
    lines.push("—— Tambah ——");
    lines.push("- {\"path\":\"章节/03/正文\",\"content\":\"Tambah paragraf...\"}");
    lines.push("- {\"path\":\"笔记本\",\"content\":\"## Foreshadowing\\n...\"}");
    lines.push("- {\"path\":\"人物关系\",\"content\":\"...\"}");
    lines.push("");
  }
  if (activeVerbs.has("sunting")) {
    lines.push("—— Edit ——");
    lines.push("- Penggantian tepat: {\"path\":\"章节/03/正文\",\"old\":\"Teks asli unik\",\"new\":\"Teks baru\"} (old harus cocok unik dalam path)");
    lines.push("- Penimpaan keseluruhan: {\"path\":\"章节/03/正文\",\"new\":\"Teks isi baru yang lengkap\"} (tidak meneruskan old)");
    lines.push("- Ubah judul:  {\"path\":\"章节/03/标题\",\"new\":\"Pulang di Malam Hujan\"}");
    lines.push("- Buat bab baru: {\"path\":\"章节/04\",\"title\":\"Judul Bab\",\"new\":\"Isi bab empat...\"} (path tidak ada berarti buat; title opsional, di new hanya tulis isi, jangan tulis baris info meta seperti Judul/Status/Jumlah Kata)");
    lines.push("- Ubah/Buat karakter: {\"path\":\"角色/角色A\",\"new\":\"Peran: Pendukung\\nLokasi/Latar belakang: Lokasi tertentu\\nLabel karakter: Label karakter yang dapat dikenali\\nPengaturan publik: Beberapa informasi latar belakang publik...\\nPengaturan tersembunyi: (tulis rahasia)\\nSembunyikan rahasia: Ya\"}");
    lines.push("- Atur hubungan: {\"path\":\"人物关系\",\"new\":\"...\"}");
    lines.push("- Ubah catatan:  {\"path\":\"笔记本\",\"old\":\"Paragraf asli\",\"new\":\"Paragraf baru\"}");
    lines.push("");
  }
  if (activeVerbs.has("Hapus")) {
    lines.push("—— Hapus (Gunakan dengan Hati-hati) ——");
    lines.push("- {\"path\":\"章节/03\"}         Hapus seluruh bab. Sangat merusak, harap pastikan persetujuan pengguna sebelum mengeksekusi.");
    lines.push("- {\"path\":\"角色/角色A\"}       Hapus profil karakter.");
    lines.push("- {\"path\":\"章节/03/正文\"}     Kosongkan isi bab.");
    lines.push("- {\"path\":\"人物关系\"} / {\"path\":\"笔记本\"}   Kosongkan dokumen tunggal.");
    lines.push("");
  }
  if (activeVerbs.has("Ganti")) {
    lines.push("—— Alihkan ——");
    lines.push("- {\"path\":\"章节/03\"}         Atur Bab 03 sebagai bab edit saat ini.");
    lines.push("- Hanya menerima jalur bab; pengalihan tidak memodifikasi teks apa pun, langsung berlaku.");
    lines.push("");
  }

  lines.push("Aturan Umum:");
  if (variant === "write") {
    lines.push("- Saat tidak yakin posisi teks, gunakan \"Lihat\" untuk mendapatkan konten sebelum mengedit.");
    lines.push("- Saat mengedit, old harus cocok secara unik di path; jika tidak unik akan gagal.");
    lines.push("- Buat/perbarui profil karakter: desc hanya tulis pengaturan publik; yang belum terungkap ditulis ke secret, secretHidden diatur ke Ya.");
    lines.push("- Buku catatan hanya dipelihara jika benar-benar memengaruhi kreasi selanjutnya, jangan diperbarui setiap putaran.");
  } else {
    lines.push("- \"Lihat\" digunakan untuk memeriksa ulang bab/karakter/hubungan/konten catatan yang perlu dirujuk dalam diskusi; hanya periksa bagian yang diperlukan, hindari memeriksa setiap putaran.");
    lines.push("- Pencarian kata kunci mendukung pencocokan samar di dalam \"Bab\", \"Karakter\", \"Buku Catatan\", dan \"Hubungan Tokoh\".");
  }
  lines.push("- Tag aksi hanya digunakan untuk eksekusi sistem, jangan jelaskan format tag kepada pengguna.");
  lines.push("</cocreate_actions>");
  return lines.join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Artifact lifecycle
// ─────────────────────────────────────────────────────────────────────────────

export function pruneCoCreateToolArtifacts(session: CoCreateSession, currentTurn: number): CoCreateSession {
  return {
    ...session,
    toolTurn: currentTurn,
    toolArtifacts: session.toolArtifacts
      .filter((artifact) => artifact.createdTurn + artifact.expiresAfterTurns >= currentTurn)
      .map((artifact) => artifact.createdTurn < currentTurn ? { ...artifact, rawResult: undefined } : artifact),
  };
}

export function finalizeCoCreateToolArtifacts(session: CoCreateSession): CoCreateSession {
  return {
    ...session,
    toolArtifacts: session.toolArtifacts.map((artifact) => ({ ...artifact, rawResult: undefined })),
  };
}
