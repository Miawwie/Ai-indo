import { jsonrepair } from "jsonrepair";

import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import type { UserIdentity } from "@/components/settings/user-identity";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { MacroEngine } from "./macro-engine";
import { normalizeUserNameToMacro } from "./user-macro";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadRegexes,
  loadUserIdentities,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { loadInterviewHostPrompt, loadInterviewMemoryPrompt } from "./interview-magazine-storage";
import {
  INTERVIEW_MAGAZINE_APP_ID,
  INTERVIEW_MAGAZINE_HOST_NAME,
  type InterviewArticle,
  type InterviewCharacterSnapshot,
  type InterviewGuestSnapshot,
  type InterviewMessage,
  type InterviewUserSnapshot,
  type InterviewWorldBookSnapshot,
} from "./interview-magazine-types";

type InterviewGuestContext = {
  character: Character;
  characterSnapshot: InterviewCharacterSnapshot;
  worldBooks: WorldBookConfig[];
  worldBookSnapshot: InterviewWorldBookSnapshot[];
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
};

type InterviewContext = {
  guests: InterviewGuestContext[];
  primaryGuest: InterviewGuestContext;
  character: Character;
  characterSnapshot: InterviewCharacterSnapshot;
  userIdentity: UserIdentity | null;
  userSnapshot: InterviewUserSnapshot | null;
  userName: string;
  guestNames: string[];
  guestListText: string;
  worldBooks: WorldBookConfig[];
  worldBookSnapshot: InterviewWorldBookSnapshot[];
  guestSnapshots: InterviewGuestSnapshot[];
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
};

type HostQuestionResult = {
  intro?: string;
  question: string;
  targetGuest?: string;
  targetCharacterId?: string;
};

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, maxLength);
}

function cleanArray(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => cleanText(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

function parseJsonLike<T>(raw: string): T | null {
  const source = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?\s*([\s\S]*?)```/i, "$1")
    .trim();
  const first = source.indexOf("{");
  const last = source.lastIndexOf("}");
  const candidate = first >= 0 && last > first ? source.slice(first, last + 1) : source;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    try {
      return JSON.parse(jsonrepair(candidate)) as T;
    } catch {
      return null;
    }
  }
}

export function makeInterviewMessage(
  role: InterviewMessage["role"],
  content: string,
  options?: Pick<InterviewMessage, "kind" | "target" | "targetCharacterId" | "targetCharacterName" | "speakerCharacterId" | "speakerName">,
): InterviewMessage {
  return {
    id: createId("imsg"),
    role,
    content,
    kind: options?.kind,
    target: options?.target,
    targetCharacterId: options?.targetCharacterId,
    targetCharacterName: options?.targetCharacterName,
    speakerCharacterId: options?.speakerCharacterId,
    speakerName: options?.speakerName,
    createdAt: new Date().toISOString(),
  };
}

function joinChineseNames(names: string[]): string {
  const cleaned = names.map((name) => name.trim()).filter(Boolean);
  if (cleaned.length === 0) return "Tamu";
  if (cleaned.length === 1) return cleaned[0];
  if (cleaned.length === 2) return `${cleaned[0]} dan ${cleaned[1]}`;
  return `${cleaned.slice(0, -1).join("、")} dan ${cleaned[cleaned.length - 1]}`;
}

function normalizeCharacterIds(characterIds: string | string[]): string[] {
  const source = Array.isArray(characterIds) ? characterIds : [characterIds];
  return [...new Set(source.map((id) => id.trim()).filter(Boolean))];
}

export function formatInterviewTranscript(
  messages: InterviewMessage[],
  characterName: string,
  userName: string,
  characterNameById?: Record<string, string>,
): string {
  if (messages.length === 0) return "(Belum ada catatan wawancara)";
  return messages
    .map((message) => {
      if (message.role === "host") return `Pemandu Acara ${INTERVIEW_MAGAZINE_HOST_NAME}：${message.content}`;
      if (message.role === "character") {
        const speakerName = message.speakerName
          || (message.speakerCharacterId ? characterNameById?.[message.speakerCharacterId] : undefined)
          || characterName;
        return `${speakerName}：${message.content}`;
      }
      return `${userName}：${message.content}`;
    })
    .join("\n");
}

function snapshotCharacter(character: Character): InterviewCharacterSnapshot {
  return {
    id: character.id,
    name: character.name,
    avatar: character.avatar,
    persona: character.persona ?? "",
    personality: character.personality,
    tags: character.tags ?? [],
  };
}

function snapshotUserIdentity(identity: UserIdentity | null): InterviewUserSnapshot | null {
  if (!identity) return null;
  return {
    name: identity.name,
    gender: identity.gender,
    age: identity.age,
    occupation: identity.occupation,
    bio: identity.bio,
    customSettings: identity.customSettings,
  };
}

function resolveInterviewUserIdentity(characterIds: string[], userIdentityId?: string): UserIdentity | null {
  const identities = loadUserIdentities();
  if (identities.length === 0) return null;
  if (userIdentityId) {
    return identities.find((identity) => identity.id === userIdentityId) || identities[0];
  }
  const resolved = characterIds
    .map((characterId) => resolveUserIdentity(characterId, INTERVIEW_MAGAZINE_APP_ID))
    .filter(Boolean) as UserIdentity[];
  const uniqueIds = new Set(resolved.map((identity) => identity.id));
  if (resolved.length > 0 && uniqueIds.size === 1) return resolved[0];
  return identities[0];
}

function formatCharacterCard(snapshot: InterviewCharacterSnapshot): string {
  return [
    `Nama: ${snapshot.name}`,
    `Persona: ${snapshot.persona || "(Belum diisi)"}`,
    `Karakter: ${snapshot.personality || "(Belum diisi)"}`,
    `Label: ${snapshot.tags.length > 0 ? snapshot.tags.join("、") : "(Tidak ada)"}`,
  ].join("\n");
}

function formatUserSnapshot(snapshot: InterviewUserSnapshot | null): string {
  if (!snapshot) return "(Tidak ada data responden bersama yang disediakan)";
  return [
    `Nama: ${snapshot.name || "pengguna"}`,
    snapshot.gender ? `Jenis Kelamin: ${snapshot.gender}` : "",
    snapshot.age ? `Usia: ${snapshot.age}` : "",
    snapshot.occupation ? `Pekerjaan: ${snapshot.occupation}` : "",
    snapshot.bio ? `Bio: ${snapshot.bio}` : "",
    snapshot.customSettings ? `Pengaturan tambahan: ${snapshot.customSettings}` : "",
  ].filter(Boolean).join("\n") || "(Tidak ada data responden bersama yang disediakan)";
}

function snapshotWorldBooks(worldBooks: WorldBookConfig[]): InterviewWorldBookSnapshot[] {
  return worldBooks.map((book) => ({
    id: book.id,
    name: book.name,
    entries: (book.entries || [])
      .filter((entry) => !entry.disable)
      .map((entry) => ({
        key: entry.key,
        comment: entry.comment,
        content: entry.content,
      })),
  }));
}

function formatWorldBooks(snapshot: InterviewWorldBookSnapshot[]): string {
  if (snapshot.length === 0) return "(Tidak ada data tambahan yang disediakan)";
  const lines: string[] = [];
  for (const book of snapshot) {
    lines.push(`【${book.name}】`);
    if (book.entries.length === 0) {
      lines.push("(Tidak ada entri aktif)");
      continue;
    }
    book.entries.forEach((entry, index) => {
      lines.push(`${index + 1} . Kata kunci: ${entry.key || "(Tidak ada)"}`);
      if (entry.comment) lines.push(`Keterangan: ${entry.comment}`);
      lines.push(`Konten: ${entry.content}`);
    });
  }
  return lines.join("\n");
}

export function loadInterviewContext(characterId: string): InterviewContext {
  return loadInterviewContextForGuests([characterId]);
}

export function loadInterviewContextForGuests(characterIds: string[], userIdentityId?: string): InterviewContext {
  const ids = normalizeCharacterIds(characterIds);
  if (ids.length === 0) throw new ChatEngineError("Silakan pilih setidaknya satu karakter yang valid.");
  const allCharacters = loadCharacters();
  const bindings = loadBindingConfig();
  const presets = loadPresets();
  const apiConfigs = loadApiConfigs();
  const allWorldBooks = loadWorldBooks();
  const allRegexes = loadRegexes();
  const guests = ids.map((id) => {
    const character = allCharacters.find((item) => item.id === id);
    if (!character) throw new ChatEngineError(`Karakter wawancara tidak ditemukan: ${id}`);

    const slot = resolveBinding(bindings, id, INTERVIEW_MAGAZINE_APP_ID);
    if (!slot.apiConfigId) {
      throw new ChatEngineError(`Belum mengikat ${character.name} Konfigurasi API dari`);
    }

    const apiConfig = apiConfigs.find((config) => config.id === slot.apiConfigId);
    if (!apiConfig) throw new ChatEngineError(`Tidak dapat menemukan ${character.name} konfigurasi API "Kehadiran" untuk`);

    let preset = slot.presetId ? presets.find((entry) => entry.id === slot.presetId) ?? null : null;
    if (!preset) preset = presets.find((entry) => entry.builtIn) ?? null;

    const worldBooks = (slot.worldBookIds || [])
      .map((bookId) => allWorldBooks.find((book) => book.id === bookId))
      .filter(Boolean) as WorldBookConfig[];

    const regexes = (slot.regexIds || [])
      .map((regexId) => allRegexes.find((group) => group.id === regexId))
      .filter(Boolean) as RegexConfig[];

    return {
      character,
      characterSnapshot: snapshotCharacter(character),
      worldBooks,
      worldBookSnapshot: snapshotWorldBooks(worldBooks),
      apiConfig,
      preset,
      regexes,
    };
  });

  const primaryGuest = guests[0];
  const userIdentity = resolveInterviewUserIdentity(ids, userIdentityId);
  const userSnapshot = snapshotUserIdentity(userIdentity);
  const guestNames = guests.map((guest) => guest.character.name);
  const guestSnapshots = guests.map((guest) => ({
    characterId: guest.character.id,
    characterName: guest.character.name,
    characterSnapshot: guest.characterSnapshot,
    worldBookSnapshot: guest.worldBookSnapshot,
  }));

  return {
    guests,
    primaryGuest,
    character: primaryGuest.character,
    characterSnapshot: primaryGuest.characterSnapshot,
    userIdentity,
    userSnapshot,
    userName: userSnapshot?.name || "pengguna",
    guestNames,
    guestListText: joinChineseNames(guestNames),
    worldBooks: primaryGuest.worldBooks,
    worldBookSnapshot: primaryGuest.worldBookSnapshot,
    guestSnapshots,
    apiConfig: primaryGuest.apiConfig,
    preset: primaryGuest.preset,
    regexes: primaryGuest.regexes,
  };
}

function getCharacterNameMap(context: InterviewContext): Record<string, string> {
  return Object.fromEntries(context.guests.map((guest) => [guest.character.id, guest.character.name]));
}

function findGuestContext(context: InterviewContext, characterId: string): InterviewGuestContext {
  return context.guests.find((guest) => guest.character.id === characterId) || context.primaryGuest;
}

function resolveTargetGuest(context: InterviewContext, rawTarget?: string, fallbackCharacterId?: string): InterviewGuestContext {
  const target = rawTarget?.trim();
  if (target) {
    const exact = context.guests.find((guest) => guest.character.id === target || guest.character.name === target);
    if (exact) return exact;
    const fuzzy = context.guests.find((guest) => target.includes(guest.character.name) || guest.character.name.includes(target));
    if (fuzzy) return fuzzy;
  }
  if (fallbackCharacterId) {
    const fallback = context.guests.find((guest) => guest.character.id === fallbackCharacterId);
    if (fallback) return fallback;
  }
  return context.primaryGuest;
}

function getOtherGuestNames(context: InterviewContext, currentCharacterId: string): string {
  const names = context.guests
    .filter((guest) => guest.character.id !== currentCharacterId)
    .map((guest) => guest.character.name);
  return names.length > 0 ? joinChineseNames(names) : "Tidak ada";
}

function formatGuestCards(context: InterviewContext): string {
  return context.guests
    .map((guest, index) => [
      `. [Tamu ${index + 1}：${guest.character.name}】`,
      formatCharacterCard(guest.characterSnapshot),
    ].join("\n"))
    .join("\n\n");
}

function formatGuestWorldBooks(context: InterviewContext): string {
  if (context.guests.every((guest) => guest.worldBookSnapshot.length === 0)) return "(Tidak ada data tambahan yang disediakan)";
  return context.guests
    .map((guest) => [
      `【${guest.character.name} Data Tambahan]`,
      formatWorldBooks(guest.worldBookSnapshot),
    ].join("\n"))
    .join("\n\n");
}

function buildHostBriefing(params: {
  context: InterviewContext;
  theme: string;
  phase: string;
  transcript: InterviewMessage[];
}): string {
  const { context, theme, phase, transcript } = params;
  return [
    "<interview_briefing>",
    `Topik Episode Ini: ${theme}`,
    `Tahap Wawancara Saat Ini: ${phase}`,
    `Tamu Episode Ini: ${context.guestListText}`,
    `Responden Bersama: ${context.userName}`,
    "",
    "<guest_reference>",
    formatGuestCards(context),
    "</guest_reference>",
    "",
    "<guest_background>",
    formatGuestWorldBooks(context),
    "</guest_background>",
    "",
    "<user_profile>",
    formatUserSnapshot(context.userSnapshot),
    "</user_profile>",
    "",
    "<transcript>",
    formatInterviewTranscript(transcript, context.character.name, context.userName, getCharacterNameMap(context)),
    "</transcript>",
    "</interview_briefing>",
  ].join("\n");
}

async function callHostJson<T>(context: InterviewContext, systemPrompt: string, userPrompt: string): Promise<T | null> {
  const raw = await sendLLMRequest(
    context.apiConfig,
    null,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    [],
    { characterName: INTERVIEW_MAGAZINE_HOST_NAME, userName: context.userName },
    { skipOutputRegex: true, appId: INTERVIEW_MAGAZINE_APP_ID },
  );
  return parseJsonLike<T>(raw);
}

function expandInterviewPromptMacros(prompt: string, context: InterviewContext): string {
  const engine = new MacroEngine(context.character.name, context.userName);
  engine.interviewGuests = context.guestListText;
  engine.interviewGuestCount = String(context.guests.length);
  engine.interviewCurrentGuest = context.character.name;
  engine.interviewOtherGuests = getOtherGuestNames(context, context.character.id);
  return engine.expand(prompt);
}

function expandMemoryPromptMacros(prompt: string, context: InterviewContext): string {
  const literalUserMacro = "__INTERVIEW_LITERAL_USER_MACRO__";
  return expandInterviewPromptMacros(
    prompt.replace(/\{\{\s*user\s*\}\}/gi, literalUserMacro),
    context,
  ).replaceAll(literalUserMacro, "{{user}}");
}

function buildHostSystemPrompt(context: InterviewContext, lines: string[]): string {
  return [
    expandInterviewPromptMacros(loadInterviewHostPrompt(), context),
    "",
    ...lines,
    "Output harus berupa JSON, jangan gunakan markdown, jangan beri penjelasan.",
  ].join("\n");
}

export async function generateHostOpening(
  theme: string,
  characterIds: string | string[],
  userIdentityId?: string,
): Promise<{ context: InterviewContext; intro: string; question: string; targetCharacterId: string; targetCharacterName: string }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(characterIds), userIdentityId);
  const briefing = buildHostBriefing({ context, theme, phase: "Pembukaan, pembawa acara harus memperkenalkan topik episode ini dan mengajukan pertanyaan pertama kepada tamu.", transcript: [] });
  const result = await callHostJson<HostQuestionResult>(
    context,
    buildHostSystemPrompt(context, [
      "Tugas Saat Ini: Buka wawancara untuk episode ini, dan ajukan pertanyaan pertama kepada tamu.",
      "Anda tidak memerankan tamu, juga tidak menjawab atas nama pengguna. Anda hanya bertugas melakukan persiapan yang matang dan mengajukan pertanyaan yang mendalam serta sesuai dengan suasana.",
    ]),
    [
      briefing,
      "",
      "Harap buat pembukaan:",
      "- intro: 30-60 kata, seperti kata pembuka segmen video majalah, menyoroti topik, tamu, dan responden bersama episode ini.",
      "- question: Pertanyaan pertama untuk tamu, 35-70 kata, spesifik, tajam, langsung pada inti.",
      `- targetGuest: Pilih satu responden yang ditanya dari tamu episode ini, hanya boleh mengisi salah satu dari nama-nama berikut: ${context.guestNames.join("、")}。`,
      "",
      'Format pengembalian: {"intro":"...","question":"...","targetGuest":"..."}',
    ].join("\n"),
  );
  const targetGuest = resolveTargetGuest(context, result?.targetCharacterId || result?.targetGuest);

  return {
    context,
    intro: cleanText(result?.intro, 220) || `Selamat datang di "Hadir". Topik episode ini adalah " ${theme} ", kita mulai dari detail yang tidak dapat dihindari.`,
    question: cleanText(result?.question, 220) || `${targetGuest.character.name} , mengenai " ${theme} ", momen spesifik mana yang paling awal terlintas di pikiranmu?`,
    targetCharacterId: targetGuest.character.id,
    targetCharacterName: targetGuest.character.name,
  };
}

export async function generateHostQuestion(params: {
  theme: string;
  characterIds: string | string[];
  userIdentityId?: string;
  transcript: InterviewMessage[];
  target: "character" | "user";
  phase: string;
  fallbackTargetCharacterId?: string;
}): Promise<{ question: string; targetCharacterId?: string; targetCharacterName?: string }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const fallbackGuest = resolveTargetGuest(context, undefined, params.fallbackTargetCharacterId);
  const targetLabel = params.target === "character" ? fallbackGuest.character.name : context.userName;
  const briefing = buildHostBriefing({
    context,
    theme: params.theme,
    phase: params.phase,
    transcript: params.transcript,
  });
  const result = await callHostJson<HostQuestionResult>(
    context,
    buildHostSystemPrompt(context, [
      "Tugas saat ini: Berikan pertanyaan lanjutan secara alami berdasarkan materi tamu dan transkrip yang ada.",
      "Pertanyaan harus mendorong percakapan, jangan merangkum, jangan menjawab mewakili.",
    ]),
    [
      briefing,
      "",
      params.target === "character"
        ? `Silakan ajukan pertanyaan berikutnya, target pertanyaan harus salah satu tamu episode ini. Secara default dapat bertanya kepada: ${targetLabel}。`
        : `Silakan ajukan pertanyaan berikutnya, target pertanyaan: ${targetLabel}。`,
      "- Pertanyaan harus menyambung secara alami dengan jawaban putaran sebelumnya.",
      "- 30-70 karakter.",
      "- Hindari pertanyaan umum seperti \"bagaimana menurutmu\" atau \"apa kesanmu\".",
      params.target === "user" ? "- Saat bertanya kepada pengguna, ubah perkataan tamu barusan menjadi pengalaman atau penilaian pribadi yang dapat ditanggapi oleh pengguna." : "- Saat bertanya kepada tamu, lemparkan kembali perkataan pengguna barusan kepada tamu untuk menciptakan percakapan yang sesungguhnya.",
      params.target === "character" ? `- targetGuest: Pilih satu responden yang ditanya dari tamu episode ini, hanya boleh mengisi salah satu dari nama-nama berikut: ${context.guestNames.join("、")}。` : "",
      "",
      params.target === "character"
        ? 'Format pengembalian: {"question":"...","targetGuest":"..."}'
        : 'Format pengembalian: {"question":"..."}',
    ].join("\n"),
  );
  const targetGuest = params.target === "character"
    ? resolveTargetGuest(context, result?.targetCharacterId || result?.targetGuest, params.fallbackTargetCharacterId)
    : undefined;
  return {
    question: cleanText(result?.question, 240) || `${targetLabel} , apakah kamu bersedia menceritakannya mulai dari detail yang lebih spesifik?`,
    targetCharacterId: targetGuest?.character.id,
    targetCharacterName: targetGuest?.character.name,
  };
}

export async function generateCharacterInterviewAnswer(params: {
  theme: string;
  characterIds: string | string[];
  characterId: string;
  userIdentityId?: string;
  question: string;
  transcript: InterviewMessage[];
  round: number;
  lastUserAnswer?: string;
}): Promise<string> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const guest = findGuestContext(context, params.characterId);
  const transcript = formatInterviewTranscript(params.transcript, guest.character.name, context.userName, getCharacterNameMap(context));
  const characterAnswerHistory = params.transcript
    .filter((message) => message.role === "character" && (!message.speakerCharacterId || message.speakerCharacterId === guest.character.id))
    .map((message) => message.content)
    .join("\n\n");

  const llmMessages = assemblePromptPayload({
    character: guest.character,
    history: [],
    preset: guest.preset,
    worldBooks: guest.worldBooks,
    regexes: guest.regexes,
    userIdentity: context.userIdentity,
    appId: INTERVIEW_MAGAZINE_APP_ID,
    appTags: ["interview_magazine", "answer"],
    worldBookActivationContext: `${params.theme}\n${params.question}\n${transcript}`,
    interviewTheme: params.theme,
    interviewHostName: INTERVIEW_MAGAZINE_HOST_NAME,
    interviewGuests: context.guestListText,
    interviewGuestCount: String(context.guests.length),
    interviewCurrentGuest: guest.character.name,
    interviewOtherGuests: getOtherGuestNames(context, guest.character.id),
    interviewQuestion: params.question,
    interviewTranscript: transcript,
    interviewPhase: "Tamu menjawab pertanyaan pemandu acara",
    interviewRound: String(params.round),
    interviewUserAnswer: params.lastUserAnswer || "",
    interviewCharacterAnswerHistory: characterAnswerHistory,
  });

  const raw = await sendLLMRequest(
    guest.apiConfig,
    guest.preset,
    llmMessages,
    guest.regexes,
    { characterName: guest.character.name, userName: context.userName },
    { appId: INTERVIEW_MAGAZINE_APP_ID, appTags: ["interview_magazine", "answer"] },
  );

  return cleanText(raw, 1000) || "(Terdiam sejenak) Untuk pertanyaan ini, aku harus menjelaskannya mulai dari hal yang sangat kecil.";
}

export async function previewInterviewMagazinePromptPayload(params: {
  theme: string;
  characterIds: string | string[];
  mode: "opening" | "host" | "answer" | "article";
  transcript?: InterviewMessage[];
  question?: string;
  issueNumber?: number;
  userIdentityId?: string;
}): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const transcript = params.transcript ?? [];
  if (params.mode === "opening") {
    const briefing = buildHostBriefing({
      context,
      theme: params.theme,
      phase: "Pembukaan, pembawa acara harus memperkenalkan topik episode ini dan mengajukan pertanyaan pertama kepada tamu.",
      transcript: [],
    });
    const messages: LLMMessage[] = [
      {
        role: "system",
        content: buildHostSystemPrompt(context, [
          "Tugas Saat Ini: Buka wawancara untuk episode ini, dan ajukan pertanyaan pertama kepada tamu.",
          "Anda tidak memerankan tamu, juga tidak menjawab atas nama pengguna. Anda hanya bertugas melakukan persiapan yang matang dan mengajukan pertanyaan yang mendalam serta sesuai dengan suasana.",
        ]),
      },
      {
        role: "user",
        content: [
          briefing,
          "",
          "Harap buat pembukaan:",
          "- intro: 30-60 kata, seperti kata pembuka segmen video majalah, menyoroti topik, tamu, dan responden bersama episode ini.",
          "- question: Pertanyaan pertama untuk tamu, 35-70 kata, spesifik, tajam, langsung pada inti.",
          `- targetGuest: Pilih satu responden yang ditanya dari tamu episode ini, hanya boleh mengisi salah satu dari nama-nama berikut: ${context.guestNames.join("、")}。`,
          "",
          'Format pengembalian: {"intro":"...","question":"...","targetGuest":"..."}',
        ].join("\n"),
      },
    ];
    return {
      messages: previewMessagesForApi(context.apiConfig, null, messages),
      characterName: "Pemandu Acara \"Hadir\" · Pembukaan",
      model: context.apiConfig.defaultModel,
      presetName: "(Tanpa prasetel)",
    };
  }
  if (params.mode === "host") {
    const fallbackGuest = resolveTargetGuest(context, undefined);
    const briefing = buildHostBriefing({
      context,
      theme: params.theme,
      phase: "Pratinjau pertanyaan pemandu acara berikutnya",
      transcript,
    });
    const messages: LLMMessage[] = [
      {
        role: "system",
        content: buildHostSystemPrompt(context, [
          "Tugas saat ini: Berikan pertanyaan lanjutan secara alami berdasarkan materi tamu dan transkrip yang ada.",
          "Pertanyaan harus mendorong percakapan, jangan merangkum, jangan menjawab mewakili.",
        ]),
      },
      {
        role: "user",
        content: [
          briefing,
          "",
          `Silakan ajukan pertanyaan berikutnya, target pertanyaan harus salah satu tamu episode ini. Secara default dapat bertanya kepada: ${fallbackGuest.character.name}。`,
          "- Pertanyaan harus menyambung secara alami dengan jawaban putaran sebelumnya.",
          "- 30-70 karakter.",
          "- Hindari pertanyaan umum seperti \"bagaimana menurutmu\" atau \"apa kesanmu\".",
          "- Saat bertanya kepada tamu, lemparkan kembali perkataan pengguna barusan kepada tamu untuk menciptakan percakapan yang sesungguhnya.",
          `- targetGuest: Pilih satu responden yang ditanya dari tamu episode ini, hanya boleh mengisi salah satu dari nama-nama berikut: ${context.guestNames.join("、")}。`,
          "",
          'Format pengembalian: {"question":"...","targetGuest":"..."}',
        ].join("\n"),
      },
    ];
    return {
      messages: previewMessagesForApi(context.apiConfig, null, messages),
      characterName: "Pemandu Acara \"Hadir\"",
      model: context.apiConfig.defaultModel,
      presetName: "(Tanpa prasetel)",
    };
  }
  if (params.mode === "article") {
    const briefing = buildHostBriefing({
      context,
      theme: params.theme,
      phase: "Wawancara selesai, meja redaksi menyusun transkrip menjadi rubrik majalah",
      transcript,
    });
    const memoryPrompt = expandMemoryPromptMacros(loadInterviewMemoryPrompt(), context);
    const messages: LLMMessage[] = [
      {
        role: "system",
        content: buildHostSystemPrompt(context, [
          "Tugas saat ini: Menyusun transkrip wawancara menjadi rubrik majalah bahasa Indonesia dari sudut pandang pemimpin redaksi.",
          "Kamu tidak menambahkan fakta baru tentang pengguna dan tidak mengada-ada latar belakang di luar materi referensi.",
        ]),
      },
      {
        role: "user",
        content: [
          briefing,
          "",
          `Nomor terbitan edisi ini: ${params.issueNumber ?? 1}`,
          "Silakan tulis sebuah rubrik majalah:",
          "- title: Judul utama majalah 4-10 kata, ringkas dan mudah diingat.",
          "- subtitle: Subjudul 18-40 kata, seperti ringkasan, jangan terlalu umum.",
          "- body: 3-5 paragraf, masing-masing 90-180 kata. Memungkinkan deskripsi latar, pengamatan penulis, dan kutipan asli secara alami.",
          "- pullQuote: Ambil satu kutipan teks besar 12-36 kata dari jawaban tamu; jika banyak orang, utamakan yang paling mewakili topik episode ini.",
          "- qa: Pilih 3 Q&A terbaik, pertanyaan singkat, jawaban 30-80 kata.",
          "- memorySummary: Hasilkan ringkasan memori jangka pendek berdasarkan \"prompt ringkasan memori wawancara\" di bawah, tuliskan isi ringkasannya saja.",
          "- Dalam memorySummary, setiap kali merujuk pada narasumber bersama atau pengguna itu sendiri, harus ditulis {{user}}, jangan tulis nama spesifik.",
          "",
          "<memory_summary_instruction>",
          memoryPrompt,
          "</memory_summary_instruction>",
          "",
          'Format pengembalian: {"title":"...","subtitle":"...","body":["..."],"pullQuote":"...","qa":[{"q":"...","a":"..."}],"memorySummary":"..."}',
        ].join("\n"),
      },
    ];
    return {
      messages: previewMessagesForApi(context.apiConfig, null, messages),
      characterName: "Pemimpin Redaksi \"Hadir\" · Rubrik",
      model: context.apiConfig.defaultModel,
      presetName: "(Tanpa prasetel)",
    };
  }

  const guest = context.primaryGuest;
  const transcriptText = formatInterviewTranscript(transcript, context.character.name, context.userName, getCharacterNameMap(context));
  const llmMessages = assemblePromptPayload({
    character: guest.character,
    history: [],
    preset: guest.preset,
    worldBooks: guest.worldBooks,
    regexes: guest.regexes,
    userIdentity: context.userIdentity,
    appId: INTERVIEW_MAGAZINE_APP_ID,
    appTags: ["interview_magazine", "answer"],
    worldBookActivationContext: `${params.theme}\n${params.question || "Silakan bicarakan tentang pertanyaan yang paling ingin kamu tanggapi saat ini."}\n${transcriptText}`,
    interviewTheme: params.theme,
    interviewHostName: INTERVIEW_MAGAZINE_HOST_NAME,
    interviewGuests: context.guestListText,
    interviewGuestCount: String(context.guests.length),
    interviewCurrentGuest: guest.character.name,
    interviewOtherGuests: getOtherGuestNames(context, guest.character.id),
    interviewQuestion: params.question || "Silakan bicarakan tentang pertanyaan yang paling ingin kamu tanggapi saat ini.",
    interviewTranscript: transcriptText,
    interviewPhase: "Tamu menjawab pertanyaan pemandu acara",
    interviewRound: "1",
    interviewUserAnswer: "",
    interviewCharacterAnswerHistory: "",
  });
  return {
    messages: previewMessagesForApi(guest.apiConfig, guest.preset, llmMessages),
    characterName: `Hadir: ${guest.character.name}`,
    model: guest.apiConfig.defaultModel,
    presetName: guest.preset?.name ?? "Preset Default",
  };
}

export async function composeInterviewArticle(params: {
  theme: string;
  characterIds: string | string[];
  userIdentityId?: string;
  transcript: InterviewMessage[];
  issueNumber: number;
}): Promise<{ context: InterviewContext; article: InterviewArticle }> {
  const context = loadInterviewContextForGuests(normalizeCharacterIds(params.characterIds), params.userIdentityId);
  const briefing = buildHostBriefing({
    context,
    theme: params.theme,
    phase: "Wawancara selesai, meja redaksi menyusun transkrip menjadi rubrik majalah",
    transcript: params.transcript,
  });
  const memoryPrompt = expandMemoryPromptMacros(loadInterviewMemoryPrompt(), context);
  const result = await callHostJson<Partial<InterviewArticle>>(
    context,
    buildHostSystemPrompt(context, [
      "Tugas saat ini: Menyusun transkrip wawancara menjadi rubrik majalah bahasa Indonesia dari sudut pandang pemimpin redaksi.",
      "Kamu tidak menambahkan fakta baru tentang pengguna dan tidak mengada-ada latar belakang di luar materi referensi.",
    ]),
    [
      briefing,
      "",
      `Nomor terbitan edisi ini: ${params.issueNumber}`,
      "Silakan tulis sebuah rubrik majalah:",
      "- title: Judul utama majalah 4-10 kata, ringkas dan mudah diingat.",
      "- subtitle: Subjudul 18-40 kata, seperti ringkasan, jangan terlalu umum.",
      "- body: 3-5 paragraf, masing-masing 90-180 kata. Memungkinkan deskripsi latar, pengamatan penulis, dan kutipan asli secara alami.",
      "- pullQuote: Ambil satu kutipan teks besar 12-36 kata dari jawaban tamu; jika banyak orang, utamakan yang paling mewakili topik episode ini.",
      "- qa: Pilih 3 Q&A terbaik, pertanyaan singkat, jawaban 30-80 kata.",
      "- memorySummary: Hasilkan ringkasan memori jangka pendek berdasarkan \"prompt ringkasan memori wawancara\" di bawah, tuliskan isi ringkasannya saja.",
      "- Dalam memorySummary, setiap kali merujuk pada narasumber bersama atau pengguna itu sendiri, harus ditulis {{user}}, jangan tulis nama spesifik.",
      "",
      "<memory_summary_instruction>",
      memoryPrompt,
      "</memory_summary_instruction>",
      "",
      'Format pengembalian: {"title":"...","subtitle":"...","body":["..."],"pullQuote":"...","qa":[{"q":"...","a":"..."}],"memorySummary":"..."}',
    ].join("\n"),
  );

  const fallbackTitle = params.theme.slice(0, 10) || "Wawancara Tanpa Nama";
  const article: InterviewArticle = {
    title: cleanText(result?.title, 40) || fallbackTitle,
    subtitle: cleanText(result?.subtitle, 90) || "Sebuah percakapan tentang keheningan, detail, dan saat ini.",
    body: cleanArray(result?.body, 5, 420),
    pullQuote: cleanText(result?.pullQuote, 80),
    qa: Array.isArray(result?.qa)
      ? result!.qa!.map((item) => ({
        q: cleanText((item as Record<string, unknown>).q, 140),
        a: cleanText((item as Record<string, unknown>).a, 220),
      })).filter((item) => item.q && item.a).slice(0, 3)
      : [],
    memorySummary: normalizeUserNameToMacro(cleanText(result?.memorySummary, 360), context.userName),
  };

  if (article.body.length === 0) {
    article.body = [
      "Pada akhir wawancara, suasana sempat hening sejenak. Jawaban-jawaban itu tidak langsung menjadi kesimpulan, melainkan bagaikan perekam suara yang ditaruh di atas meja, masih menyisakan sedikit kehangatan.",
      `Seputar 「 ${params.theme}」，${context.guestListText} dan ${context.userName} mendorong pertanyaan ke ranah yang lebih pribadi dan spesifik.`,
    ];
  }

  if (!article.memorySummary) {
    article.memorySummary = `Seputar 「 ${params.theme}」，${context.guestListText} telah menyelesaikan satu sesi wawancara dengan {{user}}; perbincangan berfokus pada pilihan konkret, ketegangan hubungan, dan perubahan sikap yang tak terucapkan.`;
  }

  return { context, article };
}
