import type { CompositeToolConfig, CompositeToolPackageConfig, CompositeToolStep } from "./settings-types";

export const BUILTIN_PHONE_WORKFLOW_PACKAGE_ID = "builtin_phone_lookup_workflows";

const CREATED_AT = 0;
const UPDATED_AT = 0;

const PACKAGE_DESCRIPTION = "Digunakan ketika kamu curiga terhadap status terkini, keberadaan, hubungan, atau sikap {{user}}. Misalnya, ketika {{user}} lama tidak membalas, tiba-tiba menjadi dingin, menyebutkan orang asing, ada interaksi ambigu atau tidak biasa di Moments, inkonsistensi dalam perkataan, atau kamu hanya ingin tahu lebih banyak tentang apa yang {{user}} lakukan baru-baru ini. Kamu dapat memeriksa kontak WeChat, daftar pesan, riwayat obrolan tertentu, jadwal minggu ini, pesanan belanja, dan profil singkat orang-orang di sekitar {{user}} di ponselnya.";

export const BUILTIN_PHONE_WORKFLOW_PACKAGE: CompositeToolPackageConfig = {
    id: BUILTIN_PHONE_WORKFLOW_PACKAGE_ID,
    name: "Periksa Ponsel {{user}}",
    description: PACKAGE_DESCRIPTION,
    enabled: true,
    builtIn: true,
    createdBy: "ai",
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
};

const COMMON_HELPERS = `
function clampNumber(value, fallbackValue, maxValue) {
    var number = Number(value);
    if (!Number.isFinite(number)) number = fallbackValue;
    number = Math.floor(number);
    if (number < 1) number = fallbackValue;
    return Math.max(1, Math.min(maxValue, number));
}

function compactText(value, maxLength) {
    var text = String(value == null ? "" : value).replace(/\\s+/g, " ").trim();
    return text.length > maxLength ? text.slice(0, maxLength) + "..." : text;
}

function compactDateTime(value) {
    var text = compactText(value, 32);
    return text.replace("T", " ").replace(/\\.\\d{3}Z$/, "Z");
}

function joinNonEmpty(parts, separator) {
    return parts.filter(function (part) {
        return part != null && String(part).trim();
    }).join(separator || " ");
}

function countHeader(label, shown, total, suffix) {
    return label + " " + shown + "/" + total + (suffix ? " " + suffix : "");
}

function indexedLine(index, text) {
    return (index + 1) + ". " + text;
}

function normalizeQuery(value) {
    return compactText(value, 160).toLowerCase();
}

function localRecords(step) {
    var json = step && step.json && typeof step.json === "object" ? step.json : {};
    if (Array.isArray(json.records)) {
        return json.records.map(function (record) {
            return record && typeof record === "object" && "value" in record ? record.value : record;
        }).filter(Boolean);
    }
    if (Array.isArray(json.value)) return json.value.filter(Boolean);
    return [];
}

function localObject(step) {
    var json = step && step.json && typeof step.json === "object" ? step.json : {};
    if (json.value && typeof json.value === "object" && !Array.isArray(json.value)) return json.value;
    return {};
}

function matchesQuery(row, query, fields) {
    if (!query) return true;
    return fields.some(function (field) {
        return String(row[field] == null ? "" : row[field]).toLowerCase().includes(query);
    });
}

function buildChatLookups(steps) {
    var sessions = localRecords(steps.sessions);
    var contacts = localRecords(steps.contacts);
    var characters = localRecords(steps.characters);
    var charById = new Map(characters.map(function (char) { return [char.id, char]; }));
    var contactByCharacterId = new Map(contacts.map(function (contact) { return [contact.characterId, contact]; }));

    function characterName(characterId) {
        var character = charById.get(characterId);
        return character && character.name ? character.name : "";
    }

    function sessionName(session) {
        if (!session) return "";
        if (session.isGroup) return session.groupName || session.alias || "群聊";
        return session.alias || characterName(session.contactId) || session.contactId || "未知联系人";
    }

    function participantNames(session) {
        if (!session || !Array.isArray(session.participantIds)) return [];
        return session.participantIds.map(characterName).filter(Boolean);
    }

    return {
        sessions: sessions,
        contacts: contacts,
        characters: characters,
        charById: charById,
        contactByCharacterId: contactByCharacterId,
        sessionName: sessionName,
        participantNames: participantNames
    };
}

function requestAsPromise(request) {
    return new Promise(function (resolve, reject) {
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () { reject(request.error); };
    });
}

function openIndexedDb(name) {
    return new Promise(function (resolve) {
        if (typeof indexedDB === "undefined") {
            resolve(null);
            return;
        }
        var request = indexedDB.open(name);
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () { resolve(null); };
        request.onblocked = function () { resolve(null); };
    });
}

async function readPhoneKv(key) {
    var db = await openIndexedDb("AiPhoneKvDB");
    if (db && Array.from(db.objectStoreNames).includes("entries")) {
        try {
            var transaction = db.transaction("entries", "readonly");
            var record = await requestAsPromise(transaction.objectStore("entries").get(key));
            if (record && typeof record.value === "string") return record.value;
        } finally {
            db.close();
        }
    }
    if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage.getItem(key);
    }
    return null;
}

function parseJsonText(text, fallbackValue) {
    if (!text) return fallbackValue;
    try {
        return JSON.parse(text);
    } catch {
        return fallbackValue;
    }
}

function looksLikeIsoDate(value) {
    return typeof value === "string" && value.length >= 10 && value.charAt(4) === "-" && value.charAt(7) === "-";
}

function formatIsoDate(date) {
    var year = date.getFullYear();
    var month = String(date.getMonth() + 1).padStart(2, "0");
    var day = String(date.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
}

function parseIsoDate(value) {
    if (!looksLikeIsoDate(value)) return null;
    var date = new Date(String(value).slice(0, 10) + "T00:00:00");
    return Number.isNaN(date.getTime()) ? null : date;
}

function getWeekStartIso(date) {
    var result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var day = result.getDay();
    var diff = day === 0 ? -6 : 1 - day;
    result.setDate(result.getDate() + diff);
    result.setHours(0, 0, 0, 0);
    return formatIsoDate(result);
}

function getWeekDates(weekStart) {
    var base = parseIsoDate(weekStart) || new Date();
    var dates = [];
    for (var index = 0; index < 7; index += 1) {
        var current = new Date(base);
        current.setDate(base.getDate() + index);
        dates.push(formatIsoDate(current));
    }
    return dates;
}
`;

const CHAT_DATA_STEPS: CompositeToolStep[] = [
    {
        id: "read_sessions",
        name: "Baca Percakapan WeChat",
        toolType: "internal",
        toolName: "Baca Berkas Profil",
        argsTemplate: JSON.stringify({
            path: "/chat/indexeddb/AiPhoneChatDB/sessions",
            limit: 200,
            fields: ["id", "contactId", "lastMessagePreview", "unreadCount", "updatedAt", "isPinned", "isGroup", "groupName", "participantIds", "alias", "isMuted"],
        }),
        saveAs: "sessions",
    },
    {
        id: "read_contacts",
        name: "Baca Kontak WeChat",
        toolType: "internal",
        toolName: "Baca Berkas Profil",
        argsTemplate: JSON.stringify({
            path: "/chat/indexeddb/AiPhoneChatDB/contacts",
            limit: 200,
            fields: ["id", "characterId", "nickname", "addedAt"],
        }),
        saveAs: "contacts",
    },
    {
        id: "read_characters",
        name: "Baca Profil Orang Sekitar",
        toolType: "internal",
        toolName: "Baca Berkas Profil",
        argsTemplate: JSON.stringify({
            path: "/characters/kv/ai_phone_characters_v1.json",
            limit: 200,
            fields: ["id", "name", "wechatID", "tags", "personality", "createdAt", "updatedAt"],
        }),
        saveAs: "characters",
    },
];

function schema(properties: Record<string, unknown>, required?: string[]): string {
    return JSON.stringify({
        type: "object",
        additionalProperties: false,
        properties,
        ...(required && required.length > 0 ? { required } : {}),
    });
}

function scriptStep(id: string, script: string): CompositeToolStep {
    return {
        id,
        name: "Atur Hasil",
        toolType: "script",
        script,
        saveAs: "result",
    };
}

function workflow(
    id: string,
    name: string,
    description: string,
    parameterSchema: string,
    steps: CompositeToolStep[],
): CompositeToolConfig {
    return {
        id,
        packageId: BUILTIN_PHONE_WORKFLOW_PACKAGE_ID,
        name,
        description,
        parameterSchema,
        steps,
        outputTemplate: "{{last.data}}",
        enabled: true,
        builtIn: true,
        createdBy: "ai",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
    };
}

const CONTACTS_SCRIPT = `
${COMMON_HELPERS}

var lookups = buildChatLookups(steps);
var limit = clampNumber(input.limit, 50, 100);
var query = normalizeQuery(input.query);
var latestSessionByCharacter = new Map();

lookups.sessions.forEach(function (session) {
    if (session.isGroup || !session.contactId) return;
    var existing = latestSessionByCharacter.get(session.contactId);
    if (!existing || String(session.updatedAt || "") > String(existing.updatedAt || "")) {
        latestSessionByCharacter.set(session.contactId, session);
    }
});

var rows = [];
lookups.contacts.forEach(function (contact) {
    var character = lookups.charById.get(contact.characterId) || {};
    var session = latestSessionByCharacter.get(contact.characterId);
    rows.push({
        characterId: contact.characterId,
        contactRecordId: contact.id,
        name: contact.nickname || character.name || contact.characterId,
        wechatID: character.wechatID || "",
        tags: Array.isArray(character.tags) ? character.tags : [],
        personality: compactText(character.personality, 120),
        addedAt: contact.addedAt || "",
        hasChatSession: Boolean(session),
        sessionId: session ? session.id : "",
        lastActiveAt: session ? session.updatedAt || "" : "",
        unreadCount: session ? Number(session.unreadCount || 0) : 0,
        lastMessagePreview: session ? compactText(session.lastMessagePreview, 120) : ""
    });
});

lookups.sessions.forEach(function (session) {
    if (session.isGroup || lookups.contactByCharacterId.has(session.contactId)) return;
    var character = lookups.charById.get(session.contactId) || {};
    rows.push({
        characterId: session.contactId,
        contactRecordId: "",
        name: session.alias || character.name || session.contactId,
        wechatID: character.wechatID || "",
        tags: Array.isArray(character.tags) ? character.tags : [],
        personality: compactText(character.personality, 120),
        addedAt: "",
        hasChatSession: true,
        sessionId: session.id,
        lastActiveAt: session.updatedAt || "",
        unreadCount: Number(session.unreadCount || 0),
        lastMessagePreview: compactText(session.lastMessagePreview, 120)
    });
});

rows = rows
    .filter(function (row) { return matchesQuery(row, query, ["name", "wechatID", "characterId", "lastMessagePreview", "personality"]); })
    .sort(function (a, b) {
        return String(b.lastActiveAt || b.addedAt || "").localeCompare(String(a.lastActiveAt || a.addedAt || ""));
    });

var selected = rows.slice(0, limit);
return [
    countHeader("微信联系人", selected.length, rows.length, query ? "query=" + query : ""),
    selected.map(function (row, index) {
        var meta = joinNonEmpty([
            row.wechatID ? "wx=" + row.wechatID : "",
            row.characterId ? "cid=" + row.characterId : "",
            row.sessionId ? "sid=" + row.sessionId : "",
            row.unreadCount ? "未读" + row.unreadCount : "",
            row.lastActiveAt ? "活跃 " + compactDateTime(row.lastActiveAt) : "",
            row.addedAt ? "添加 " + compactDateTime(row.addedAt) : ""
        ], " ");
        var detail = joinNonEmpty([
            row.tags.length ? "标签=" + row.tags.join("/") : "",
            row.personality ? "简介=" + row.personality : "",
            row.lastMessagePreview ? "最近=" + row.lastMessagePreview : ""
        ], " | ");
        return indexedLine(index, joinNonEmpty([row.name, meta ? "(" + meta + ")" : "", detail], " | "));
    }).join("\\n") || "无"
].filter(Boolean).join("\\n");
`;

const MESSAGE_LIST_SCRIPT = `
${COMMON_HELPERS}

var lookups = buildChatLookups(steps);
var limit = clampNumber(input.limit, 30, 80);
var query = normalizeQuery(input.query);

var rows = lookups.sessions.map(function (session) {
    var name = lookups.sessionName(session);
    var participants = lookups.participantNames(session);
    return {
        sessionId: session.id,
        name: name,
        type: session.isGroup ? "group" : "direct",
        participantNames: participants,
        lastMessagePreview: compactText(session.lastMessagePreview, 160) || "暂无消息",
        updatedAt: session.updatedAt || "",
        unreadCount: Number(session.unreadCount || 0),
        isPinned: Boolean(session.isPinned),
        isMuted: Boolean(session.isMuted)
    };
}).filter(function (row) {
    return matchesQuery(row, query, ["sessionId", "name", "lastMessagePreview"]);
}).sort(function (a, b) {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
});

var selected = rows.slice(0, limit);
return [
    countHeader("微信消息列表", selected.length, rows.length, query ? "query=" + query : ""),
    selected.map(function (row, index) {
        var flags = joinNonEmpty([
            row.isPinned ? "置顶" : "",
            row.isMuted ? "免打扰" : "",
            row.unreadCount ? "未读" + row.unreadCount : ""
        ], "/");
        var meta = joinNonEmpty([
            row.type === "group" ? "群聊" : "私聊",
            "sid=" + row.sessionId,
            flags,
            compactDateTime(row.updatedAt)
        ], " ");
        var participants = row.participantNames.length ? "成员=" + row.participantNames.join("/") : "";
        return indexedLine(index, joinNonEmpty([
            row.name,
            "(" + meta + ")",
            participants,
            row.lastMessagePreview
        ], " | "));
    }).join("\\n") || "无"
].filter(Boolean).join("\\n");
`;

const CHAT_HISTORY_SCRIPT = `
${COMMON_HELPERS}

function messagePreview(message) {
    if (!message) return "";
    if (message.isRetracted) return "[已撤回]";
    var content = compactText(message.content, 800);
    if (content) return content;
    if (message.mediaData && message.mediaData.label) {
        return "[" + (message.mediaType || "媒体") + "] " + compactText(message.mediaData.label, 160);
    }
    if (message.mediaType) return "[" + message.mediaType + "]";
    return "";
}

function messageSender(message, session, lookups) {
    if (!message) return "";
    if (message.senderName) return message.senderName;
    if (message.role === "user") return "用户";
    if (session && session.isGroup && message.senderCharacterId) {
        var character = lookups.charById.get(message.senderCharacterId);
        if (character && character.name) return character.name;
    }
    return session ? lookups.sessionName(session) : message.role;
}

async function readSessionMessages(sessionId) {
    var db = await openIndexedDb("AiPhoneChatDB");
    if (!db || !Array.from(db.objectStoreNames).includes("messages")) return [];
    try {
        var transaction = db.transaction("messages", "readonly");
        var store = transaction.objectStore("messages");
        var values = [];
        if (Array.from(store.indexNames).includes("sessionId")) {
            values = await requestAsPromise(store.index("sessionId").getAll(IDBKeyRange.only(sessionId)));
        } else {
            values = await requestAsPromise(store.getAll());
            values = values.filter(function (message) { return message && message.sessionId === sessionId; });
        }
        return Array.isArray(values) ? values : [];
    } finally {
        db.close();
    }
}

var lookups = buildChatLookups(steps);
var limit = clampNumber(input.limit, 30, 80);
var target = compactText(input.sessionId || input.target || input.name, 160);
var query = normalizeQuery(target);
var exactSessionId = compactText(input.sessionId, 160);

var matches = lookups.sessions.filter(function (session) {
    if (exactSessionId && session.id === exactSessionId) return true;
    if (!query) return false;
    var name = lookups.sessionName(session).toLowerCase();
    var participantText = lookups.participantNames(session).join(" ").toLowerCase();
    return session.id === target
        || String(session.contactId || "").toLowerCase() === query
        || name === query
        || name.includes(query)
        || participantText.includes(query);
});

matches.sort(function (a, b) {
    if (a.id === exactSessionId) return -1;
    if (b.id === exactSessionId) return 1;
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
});

if (!target) {
    return [
        "需要提供 target 或 sessionId，才能查看指定聊天记录。",
        "可选会话：",
        lookups.sessions.slice(0, 8).map(function (session, index) {
            return indexedLine(index, joinNonEmpty([
                lookups.sessionName(session),
                "sid=" + session.id,
                compactDateTime(session.updatedAt || ""),
                compactText(session.lastMessagePreview, 120)
            ], " | "));
        }).join("\\n") || "无"
    ].join("\\n");
}

if (matches.length === 0) {
    return [
        "没有找到匹配的微信会话：target=" + target,
        "可选会话：",
        lookups.sessions.slice(0, 8).map(function (session, index) {
            return indexedLine(index, joinNonEmpty([
                lookups.sessionName(session),
                "sid=" + session.id,
                compactDateTime(session.updatedAt || ""),
                compactText(session.lastMessagePreview, 120)
            ], " | "));
        }).join("\\n") || "无"
    ].join("\\n");
}

var session = matches[0];
var allMessages = await readSessionMessages(session.id);
var includeSystem = Boolean(input.includeSystem);
var filtered = allMessages.filter(function (message) {
    if (!message) return false;
    if (!includeSystem && (message.role === "system" || message.role === "tool" || message.mediaType === "tool_call" || message.mediaType === "tool_result")) return false;
    return true;
}).sort(function (a, b) {
    var orderA = Number.isFinite(Number(a.order)) ? Number(a.order) : Number.MAX_SAFE_INTEGER;
    var orderB = Number.isFinite(Number(b.order)) ? Number(b.order) : Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
});

var selected = filtered.slice(-limit);
return [
    countHeader("聊天记录", selected.length, filtered.length, joinNonEmpty([
        lookups.sessionName(session),
        session.isGroup ? "群聊" : "私聊",
        "sid=" + session.id,
        lookups.participantNames(session).length ? "成员=" + lookups.participantNames(session).join("/") : ""
    ], " | ")),
    selected.map(function (message) {
        var media = message.mediaType ? "[" + message.mediaType + "]" : "";
        return joinNonEmpty([
            compactDateTime(message.createdAt || ""),
            messageSender(message, session, lookups) + ":",
            media,
            messagePreview(message)
        ], " ");
    }).join("\\n") || "无"
].filter(Boolean).join("\\n");
`;

const PEOPLE_SCRIPT = `
${COMMON_HELPERS}

var characters = localRecords(steps.characters);
var limit = clampNumber(input.limit, 30, 80);
var query = normalizeQuery(input.query);
var rows = characters.map(function (character) {
    return {
        characterId: character.id,
        name: character.name || character.id,
        wechatID: character.wechatID || "",
        tags: Array.isArray(character.tags) ? character.tags : [],
        personality: compactText(character.personality, 220),
        createdAt: character.createdAt || "",
        updatedAt: character.updatedAt || ""
    };
}).filter(function (row) {
    return matchesQuery(row, query, ["characterId", "name", "wechatID", "personality"]);
}).sort(function (a, b) {
    return String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || ""));
});

var selected = rows.slice(0, limit);
return [
    countHeader("身边人物", selected.length, rows.length, query ? "query=" + query : ""),
    selected.map(function (row, index) {
        var meta = joinNonEmpty([
            row.wechatID ? "wx=" + row.wechatID : "",
            row.characterId ? "cid=" + row.characterId : "",
            row.tags.length ? "标签=" + row.tags.join("/") : "",
            row.updatedAt ? "更新 " + compactDateTime(row.updatedAt) : ""
        ], " ");
        return indexedLine(index, joinNonEmpty([
            row.name,
            meta ? "(" + meta + ")" : "",
            row.personality
        ], " | "));
    }).join("\\n") || "无"
].filter(Boolean).join("\\n");
`;

const CALENDAR_SCRIPT = `
${COMMON_HELPERS}

var anchor = parseIsoDate(input.date) || parseIsoDate(input.weekStart) || new Date();
var weekStart = parseIsoDate(input.weekStart) ? String(input.weekStart).slice(0, 10) : getWeekStartIso(anchor);
var weekDates = getWeekDates(weekStart);
var raw = await readPhoneKv("ai_phone_calendar_plans_v1");
var store = parseJsonText(raw, { plans: [] });
var plans = Array.isArray(store.plans) ? store.plans : [];
var plan = plans.find(function (item) {
    return item && item.ownerType === "user" && item.ownerId === "self" && item.weekStart === weekStart;
}) || null;
var items = Array.isArray(plan && plan.items) ? plan.items.slice() : [];

items.sort(function (a, b) {
    if (String(a.date || "") !== String(b.date || "")) return String(a.date || "").localeCompare(String(b.date || ""));
    if (String(a.startTime || "") !== String(b.startTime || "")) return String(a.startTime || "").localeCompare(String(b.startTime || ""));
    return String(a.title || "").localeCompare(String(b.title || ""));
});

var grouped = weekDates.map(function (date) {
    var dayItems = items.filter(function (item) { return item.date === date; }).map(function (item) {
        return {
            id: item.id || "",
            date: item.date || date,
            weekday: item.weekday || "",
            startTime: item.startTime || "",
            endTime: item.endTime || "",
            location: item.location || "",
            title: item.title || "",
            source: item.source || ""
        };
    });
    return {
        date: date,
        items: dayItems
    };
});

return [
    "本周日程 weekStart=" + weekStart + " total=" + items.length,
    grouped.map(function (day) {
        if (!day.items.length) return day.date + ": 无";
        return day.date + ": " + day.items.map(function (item) {
            var time = joinNonEmpty([item.startTime, item.endTime ? "-" + item.endTime : ""], "");
            return joinNonEmpty([
                time,
                item.title,
                item.location ? "@" + item.location : "",
                item.source ? "(" + item.source + ")" : ""
            ], " ");
        }).join("; ");
    }).join("\\n")
].join("\\n");
`;

const ORDERS_SCRIPT = `
${COMMON_HELPERS}

var limit = clampNumber(input.limit, 10, 30);
var status = normalizeQuery(input.status);
var raw = await readPhoneKv("ai_phone_shopping_state_v1");
var state = parseJsonText(raw, { orders: [] });
var orders = Array.isArray(state.orders) ? state.orders : [];
var rows = orders.map(function (order) {
    var shipping = Array.isArray(order.shippingTimeline) ? order.shippingTimeline : [];
    return {
        orderId: order.id || "",
        merchantLabel: order.merchantLabel || "",
        statusLabel: order.statusLabel || "",
        timeLabel: order.timeLabel || "",
        totalLabel: order.totalLabel || "",
        summary: compactText(order.summary, 220),
        note: compactText(order.note, 220),
        paidAt: order.paidAt || "",
        paymentCardLabel: order.paymentCardLabel || "",
        items: Array.isArray(order.items) ? order.items.map(function (item) {
            return {
                title: item.title || "",
                quantityLabel: item.quantityLabel || "",
                priceLabel: item.priceLabel || "",
                merchantLabel: item.merchantLabel || ""
            };
        }).slice(0, 8) : [],
        latestShipping: shipping.length > 0 ? shipping[shipping.length - 1] : null
    };
}).filter(function (row) {
    if (!status) return true;
    return String(row.statusLabel || "").toLowerCase().includes(status)
        || String(row.latestShipping && row.latestShipping.label || "").toLowerCase().includes(status);
});

var selected = rows.slice(0, limit);
return [
    countHeader("购物订单", selected.length, rows.length, status ? "status=" + status : ""),
    selected.map(function (row, index) {
        var items = row.items.map(function (item) {
            return joinNonEmpty([
                item.title,
                item.quantityLabel,
                item.priceLabel
            ], " ");
        }).join(", ");
        var shipping = row.latestShipping ? joinNonEmpty([
            row.latestShipping.time || "",
            row.latestShipping.label || ""
        ], " ") : "";
        return indexedLine(index, joinNonEmpty([
            row.timeLabel || compactDateTime(row.paidAt),
            row.statusLabel,
            row.totalLabel,
            row.merchantLabel,
            row.summary,
            items ? "商品=" + items : "",
            shipping ? "物流=" + shipping : "",
            row.note ? "备注=" + row.note : "",
            row.paymentCardLabel ? "支付=" + row.paymentCardLabel : "",
            row.orderId ? "oid=" + row.orderId : ""
        ], " | "));
    }).join("\\n") || "无"
].filter(Boolean).join("\\n");
`;

export const BUILTIN_PHONE_WORKFLOWS: CompositeToolConfig[] = [
    workflow(
        "builtin_phone_lookup_wechat_contacts",
        "Lihat Kontak WeChat {{user}}",
        "Periksa kontak dan objek percakapan di WeChat {{user}}. Cocok digunakan ketika kamu ingin tahu dengan siapa {{user}} baru-baru ini berhubungan, siapa orang yang disebutkan, atau ingin mengonfirmasi siapa saja orang mencurigakan di sekitar {{user}}.",
        schema({
            query: { type: "string", description: "Opsional. Filter berdasarkan nama kontak, ID WeChat, ringkasan orang, atau pratinjau pesan terbaru." },
            limit: { type: "number", description: "Opsional. Jumlah maksimum kontak yang dikembalikan, default 50, maksimum 100." },
        }),
        [
            ...CHAT_DATA_STEPS,
            scriptStep("format_contacts", CONTACTS_SCRIPT),
        ],
    ),
    workflow(
        "builtin_phone_lookup_wechat_messages",
        "Lihat Daftar Pesan WeChat {{user}}",
        "Lihat pratinjau percakapan terbaru di daftar pesan WeChat {{user}}. Cocok digunakan ketika {{user}} lama tidak membalas, bersikap dingin, atau kamu ingin tahu dengan siapa {{user}} sedang mengobrol belakangan ini. Ini hanya melihat daftar pesan dan pratinjau pesan terakhir, tidak langsung membuka riwayat obrolan lengkap.",
        schema({
            query: { type: "string", description: "Opsional. Filter berdasarkan nama percakapan, nama kontak, sessionId, atau pratinjau pesan terakhir." },
            limit: { type: "number", description: "Opsional. Jumlah maksimum percakapan yang dikembalikan, default 30, maksimum 80." },
        }),
        [
            ...CHAT_DATA_STEPS,
            scriptStep("format_message_list", MESSAGE_LIST_SCRIPT),
        ],
    ),
    workflow(
        "builtin_phone_lookup_chat_history",
        "Lihat Riwayat Obrolan {{user}}",
        "Lihat riwayat obrolan antara {{user}} dan kontak atau percakapan tertentu. Cocok digunakan ketika menemukan orang mencurigakan di daftar pesan, {{user}} menyebut seseorang, atau kamu ingin mengonfirmasi hubungan keduanya lebih lanjut. Perlu menentukan kontak, nama percakapan, atau ID percakapan, dan membatasi jumlah baris yang dibaca.",
        schema({
            target: { type: "string", description: "Nama kontak, nama grup, nama percakapan, ID karakter, atau sessionId. Prioritaskan penggunaan sessionId dari hasil daftar pesan." },
            sessionId: { type: "string", description: "Opsional. ID percakapan WeChat; jika disediakan, prioritaskan pencarian akurat berdasarkan sessionId." },
            limit: { type: "number", description: "Opsional. Membaca jumlah riwayat chat terakhir, bawaan 30, maksimal 80." },
            includeSystem: { type: "boolean", description: "Opsional. Apakah menyertakan pesan tersembunyi sistem/alat, bawaan false." },
        }),
        [
            ...CHAT_DATA_STEPS,
            scriptStep("format_chat_history", CHAT_HISTORY_SCRIPT),
        ],
    ),
    workflow(
        "builtin_phone_lookup_week_calendar",
        "Lihat jadwal {{user}} minggu ini",
        "Melihat jadwal {{user}} selama seminggu ini. Cocok digunakan saat kamu ingin tahu kemana {{user}} pergi akhir-akhir ini, dengan siapa dia bertemu, kenapa tidak sempat membalas, atau ingin memastikan apakah perkataan {{user}} sesuai dengan jadwalnya.",
        schema({
            date: { type: "string", description: "Opsional. YYYY-MM-DD. Melihat jadwal untuk minggu dari tanggal tersebut; kosongkan untuk minggu ini." },
            weekStart: { type: "string", description: "Opsional. YYYY-MM-DD, tanggal Senin. Jika diberikan, dibaca berdasarkan minggu tersebut." },
        }),
        [
            scriptStep("read_week_calendar", CALENDAR_SCRIPT),
        ],
    ),
    workflow(
        "builtin_phone_lookup_shopping_orders",
        "Lihat pesanan belanja {{user}}",
        "Melihat pesanan belanja terbaru {{user}}. Cocok digunakan saat kamu ingin tahu apa yang dibeli {{user}} akhir-akhir ini, apakah membelikan sesuatu untuk orang lain, atau ingin menemukan status kehidupan dan petunjuk mencurigakan dari pesanan.",
        schema({
            limit: { type: "number", description: "Opsional. Membaca jumlah pesanan belanja terakhir, bawaan 10, maksimal 30." },
            status: { type: "string", description: "Opsional. Filter berdasarkan status pesanan atau status pengiriman, misalnya Telah dikirim, Dalam pengiriman, Menunggu pengiriman." },
        }),
        [
            scriptStep("read_shopping_orders", ORDERS_SCRIPT),
        ],
    ),
    workflow(
        "builtin_phone_lookup_people_brief",
        "Lihat orang di sekitar {{user}}",
        "Melihat ringkasan tokoh di sekitar yang tercatat dalam data ponsel {{user}}. Cocok digunakan saat {{user}} menyebut orang asing, orang lain membalas di Beranda, atau kamu ingin tahu apa hubungan seseorang dengan {{user}}. Di sini hanya melihat informasi singkat, tidak membaca profil lengkap.",
        schema({
            query: { type: "string", description: "Opsional. Filter berdasarkan nama tokoh, WeChat ID, label, atau ringkasan." },
            limit: { type: "number", description: "Opsional. Jumlah maksimum ringkasan tokoh yang dikembalikan, bawaan 30, maksimal 80." },
        }),
        [
            CHAT_DATA_STEPS[2],
            scriptStep("format_people", PEOPLE_SCRIPT),
        ],
    ),
];
