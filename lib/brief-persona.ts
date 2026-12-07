// lib/brief-persona.ts
// 简量版人设生成：把角色完整设定压缩成 100~200 字简介，
// 注入到同世界有关系角色的「角色关系」marker 中（见 character-world-storage）。
//
// 与生成配角同理，刻意不走预设系统组装（simpleLLMCall + 代码手动组提示词）：
// 这是结构化压缩任务，用户聊天预设的角色扮演指令/正则会污染输出。
// API 配置沿用角色的聊天绑定（只取 config，不取预设/正则）。
//
// 注意：本模块只负责「生成文本」，不直接写角色存储——角色编辑器把简介当作
// 普通表单字段随 SAVE 持久化，避免与编辑器内存状态互相覆写。

import { simpleLLMCall } from "./api-helpers";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import type { Character } from "./character-types";

/** 按传入的角色资料（可以是编辑器里未保存的表单态）生成简量人设文本。失败抛错（含用户可读信息）。 */
export async function generateBriefPersonaText(character: Character): Promise<string> {
    if (!character.persona?.trim() && !character.personality?.trim()) {
        throw new Error("Karakter belum diatur. Harap isi profil terlebih dahulu sebelum menghasilkan ringkasan.");
    }

    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, character.id, "chat");
    if (!slot.apiConfigId) throw new Error("Konfigurasi API belum ditautkan. Harap konfigurasikan di pengaturan tautan terlebih dahulu.");
    const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
    if (!apiConfig) throw new Error("Konfigurasi API yang ditautkan tidak ada.");

    const name = character.name?.trim() || "Karakter ini";
    const systemPrompt = [
        `Kamu adalah asisten arsip karakter. Berikut adalah pengaturan lengkap untuk karakter 〈 ${name} 〉. Tolong buatkan "Versi Ringkas Profil" untuknya.`,
        "Ini akan dimasukkan ke dalam konteks karakter lain dalam worldview yang sama yang memiliki hubungan dengannya, membantu mereka menjaga konsistensi karakternya saat menyebutkan, menceritakan kembali, atau berinteraksi dengannya.",
        "",
        `【Pengaturan Karakter】\n ${character.persona?.trim() || "(Belum ada)"}`,
        ...(character.personality?.trim() ? ["", `【Kepribadian】\n ${character.personality.trim()}`] : []),
        "",
        "Persyaratan:",
        "- Sudut pandang orang ketiga, 100~200 kata",
        "- Ringkasan: latar belakang identitas, inti kepribadian, cara bicara dan aura eksternal, ciri khas saat bergaul dengan orang lain",
        "- Hanya tulis informasi yang dapat dirasakan orang lain; jangan membocorkan pengaturan rahasia, rahasia batin, atau bayangan plot yang hanya diketahui olehnya sendiri",
        "- Hanya keluarkan isi ringkasan, tanpa judul, tanda kutip, atau penjelasan tambahan apa pun",
    ].join("\n");

    const result = await simpleLLMCall(
        apiConfig,
        [
            { role: "system", content: systemPrompt },
            { role: "user", content: `Tolong buatkan versi ringkas profil untuk 〈 ${name} 〉.` },
        ],
        // 思考模型（gemini-pro/deepseek-reasoner 等）会先烧隐藏思考 token 再写正文，
        // 上限给小了会 finishReason=length 且正文为空——给足余量
        { temperature: 0.6, max_tokens: 8192 },
    );

    if (result.error || !result.content) {
        throw new Error(result.error || "Model mengembalikan konten kosong, silakan coba lagi.");
    }
    const brief = result.content.trim();
    if (!brief) throw new Error("Model mengembalikan konten kosong, silakan coba lagi.");
    return brief;
}

/** 简介是否可能过期（角色设定在生成简介之后又被编辑过）。 */
export function isBriefPersonaStale(character: Character): boolean {
    if (!character.briefPersona || !character.briefPersonaUpdatedAt) return false;
    if (!character.updatedAt) return false;
    return Date.parse(character.updatedAt) > Date.parse(character.briefPersonaUpdatedAt);
}
