// 离线推送的弹窗预览分条：复刻 rich-message-parser.parseAIResponse 的
// 状态值剥离 → [状态栏]/[内心] 剥离 → 双空行分条 三步（纯文本层面）。
// 只用于推送横幅文案；聊天记录的正式落账仍由客户端走完整 parseAIResponse。
// 保持零浏览器依赖：Netlify Function 与客户端共享 import。

import { parseStateValues } from "./state-value-parser";

function stripBracketBlock(text: string, tag: string): string {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return text.replace(new RegExp(`\\[${escaped}\\]([\\s\\S]*?)\\[\\/${escaped}\\]`, "g"), "");
}

/** 常见富媒体标记 → 弹窗友好文案；与 parseAndSaveResponse 的横幅口径对齐。 */
function humanizeSegment(segment: string): string {
    const marker = segment.match(/^\[([^\][：:]{1,12})[：:]([\s\S]*?)\]$/);
    if (!marker) return segment;
    const kind = marker[1];
    if (/表情包/.test(kind)) return "[Stiker]";
    if (/图片|照片|图片描述/.test(kind)) return `Memposting foto: ${marker[2].slice(0, 40)}`;
    if (/语音/.test(kind)) return "[Suara]";
    if (/红包/.test(kind)) return "[Angpao]";
    if (/转账/.test(kind)) return "[Transfer]";
    if (/位置/.test(kind)) return "[Lokasi]";
    if (/拍一拍|拍了拍/.test(kind)) return "Menepuk Anda";
    if (/语音通话/.test(kind)) return "Memulai panggilan suara";
    if (/视频通话/.test(kind)) return "Memulai panggilan video";
    return segment;
}

/** 拆出推送弹窗用的每条文案（已剥状态栏/内心/状态值，双空行分条）。 */
export function splitResponseForPushPreview(rawText: string): string[] {
    let text = parseStateValues(rawText).cleanText;
    text = stripBracketBlock(text, "Bilah Status");
    text = stripBracketBlock(text, "Batin");
    text = text.replace(/\n{3,}/g, "\n\n").trim();
    return text
        .split(/\n\n+/)
        .map(segment => humanizeSegment(segment.trim()))
        .map(segment => segment.replace(/\s+/g, " ").trim())
        .filter(Boolean);
}
