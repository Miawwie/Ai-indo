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

const SESSION_NAME_DESC = "（仅 location=chat_session 或 story 时使用）会话名：聊天室填角色名/备注名/群名；剧情会话填角色名/标题。不传则用当前页面正在打开的会话；当前页面没打开会话时，工具会返回可选会话列表让你确认。mascot_chat 不需要传。";

const READ_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "CSS 位置；不传则返回所有位置的状态概览" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    additionalProperties: false,
};

const OVERWRITE_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "CSS 位置" },
        css: { type: "string", description: "新的完整 CSS 内容，会替换该位置的所有 CSS" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    required: ["location", "css"],
    additionalProperties: false,
};

const CLEAR_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "CSS 位置" },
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
        description: { type: "string", description: "要生成的图片素材描述。用于 CSS 的素材应明确用途、颜色和尺寸倾向。制作气泡/图标时，不要要求透明背景；应要求纯白背景/solid white background、不要透明棋盘格/checkerboard、不要示例文字/水印、主体四周留白，生成后再用「去底透明」转透明。制作九宫格气泡时，重要装饰应靠四角或尾部，避开顶部/底部横向中间、左右竖向中间和中心拉伸区。" },
        kind: { type: "string", enum: IMAGE_ASSET_KIND_ENUM, description: "素材类型：bubble=聊天气泡，icon=图标，texture=纹理，background=背景，misc=其他" },
        label: { type: "string", description: "素材名称，便于后续读取/裁切/上传" },
        characterId: { type: "string", description: "可选：使用某角色参考图时传角色 id" },
        useReferenceImage: { type: "boolean", description: "是否使用角色参考图；不确定不要传 true" },
    },
    required: ["description"],
    additionalProperties: false,
};

const LIST_USER_IMAGES_SCHEMA = {
    type: "object",
    properties: {
        limit: { type: "number", description: "最多返回多少张最近用户图片，默认 12，最大 20" },
    },
    additionalProperties: false,
};

const IMPORT_USER_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        sourceImageId: { type: "string", description: "用户图片 id，从「列出用户图片」获取；不传则默认导入 user_image_1" },
        messageOffset: { type: "number", description: "可选：第几条带图用户消息，0=最近；传 sourceImageId 时忽略" },
        imageIndex: { type: "number", description: "可选：同一条消息里的第几张图，0=第一张；传 sourceImageId 时忽略" },
        kind: { type: "string", enum: IMAGE_ASSET_KIND_ENUM, description: "素材类型：bubble=聊天气泡，icon=图标，texture=纹理，background=背景，misc=其他" },
        label: { type: "string", description: "导入后的素材名称" },
    },
    additionalProperties: false,
};

const CROP_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id，从「生成图像素材」或「列出读取素材」结果获取" },
        cropMode: { type: "string", enum: ["coordinates", "auto_trim"], description: "coordinates=按坐标裁切；auto_trim=自动裁掉透明/近似纯色边缘" },
        unit: { type: "string", enum: ["pixel", "percent"], description: "坐标单位；默认 pixel。percent 表示 0-100 百分比" },
        x: { type: "number", description: "裁切框左上角 x；coordinates 模式使用" },
        y: { type: "number", description: "裁切框左上角 y；coordinates 模式使用" },
        width: { type: "number", description: "裁切框宽度；coordinates 模式使用" },
        height: { type: "number", description: "裁切框高度；coordinates 模式使用" },
        padding: { type: "number", description: "裁切框额外保留边距，单位像素；auto_trim 时常用 2-12" },
        tolerance: { type: "number", description: "auto_trim 的边缘容差，0-255；默认 18，背景边缘不干净时可提高" },
        outputWidth: { type: "number", description: "可选：输出宽度。不传则使用裁切宽度" },
        outputHeight: { type: "number", description: "可选：输出高度。不传则使用裁切高度" },
        label: { type: "string", description: "新素材名称" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const REMOVE_IMAGE_BACKGROUND_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id" },
        tolerance: { type: "number", description: "底色容差，0-255；白底/浅灰底默认 36，仍有白边可提高到 45-70" },
        feather: { type: "number", description: "边缘羽化半径，0-4；默认 2，用来减轻白边锯齿" },
        backgroundColor: { type: "string", description: "可选：指定要去掉的底色，例如 #ffffff；不传则自动取四角平均色" },
        format: { type: "string", enum: ["png", "webp"], description: "输出格式；默认 png，保留透明度" },
        label: { type: "string", description: "新素材名称" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const CONVERT_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id" },
        format: { type: "string", enum: ["webp", "png", "jpeg"], description: "输出格式；CSS 素材优先 webp" },
        quality: { type: "number", description: "图片质量，0.1-1；webp/jpeg 有效，默认 0.82" },
        maxWidth: { type: "number", description: "最大宽度；不传则不放大也不缩小" },
        maxHeight: { type: "number", description: "最大高度；不传则不放大也不缩小" },
        label: { type: "string", description: "新素材名称" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const NINE_SLICE_CSS_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id；如果素材已上传图床，会自动使用 publicUrl" },
        url: { type: "string", description: "可选：直接传图片 URL；传了 url 时可不传 assetId" },
        selector: { type: "string", description: "要应用九宫格的 CSS 选择器，默认 .chat-bubble-role-assistant；用户气泡通常用 .chat-bubble-role-user" },
        sliceTop: { type: "number", description: "九宫格上切片像素；必须使用「校准九宫格」返回值" },
        sliceRight: { type: "number", description: "九宫格右切片像素；必须使用「校准九宫格」返回值" },
        sliceBottom: { type: "number", description: "九宫格下切片像素；必须使用「校准九宫格」返回值" },
        sliceLeft: { type: "number", description: "九宫格左切片像素；必须使用「校准九宫格」返回值" },
        displayTop: { type: "number", description: "实际显示的上边区宽度，单位 CSS 像素；必须使用「校准九宫格」返回值，不是源图 slice" },
        displayRight: { type: "number", description: "实际显示的右边区宽度，单位 CSS 像素；通常 12-48" },
        displayBottom: { type: "number", description: "实际显示的下边区宽度，单位 CSS 像素；通常 14-56" },
        displayLeft: { type: "number", description: "实际显示的左边区宽度，单位 CSS 像素；通常 12-48" },
        paddingTop: { type: "number", description: "文字离气泡外框顶部的留白，独立于九宫格保护区；文字可以进入保护区，必须使用「校准九宫格」返回值" },
        paddingRight: { type: "number", description: "文字离气泡外框右侧的留白，独立于九宫格保护区；文字可以进入保护区，必须使用「校准九宫格」返回值" },
        paddingBottom: { type: "number", description: "文字离气泡外框底部的留白，独立于九宫格保护区；文字可以进入保护区，必须使用「校准九宫格」返回值" },
        paddingLeft: { type: "number", description: "文字离气泡外框左侧的留白，独立于九宫格保护区；文字可以进入保护区，必须使用「校准九宫格」返回值" },
        minWidth: { type: "number", description: "左右保护区最低宽度；有「校准九宫格」返回值时必须照传，用来防止左右保护区互相挤压" },
        minHeight: { type: "number", description: "上下保护区最低高度；有「校准九宫格」返回值时必须照传，用来防止上下保护区互相挤压" },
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
        assetId: { type: "string", description: "要校准九宫格切线的素材 id" },
        selector: { type: "string", description: "要应用九宫格的 CSS 选择器，默认 .chat-bubble-role-assistant；用户气泡通常用 .chat-bubble-role-user" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const READ_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "可选：素材 id。不传则列出最近 20 个素材" },
    },
    additionalProperties: false,
};

const UPLOAD_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id" },
        filename: { type: "string", description: "上传文件名，可选" },
        expirationSeconds: { type: "number", description: "ImgBB 过期秒数；0=永久，60-15552000=定时过期。不传则用设置页默认值" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

// ── 角色工具 ──
const READ_CHARACTER_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "角色名；不传则列出所有角色" },
    },
    additionalProperties: false,
};

const CREATE_CHARACTER_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "角色全名" },
        persona: { type: "string", description: "完整人设（7 段式 markdown）" },
        personality: { type: "string", description: "性格简介（80-200 字）" },
        briefPersona: { type: "string", description: "简量版人设（可选，100-200 字）：写给同世界且与该角色有关联的其他角色看，让它们提到或与它互动时不 OOC" },
    },
    required: ["name", "persona", "personality"],
    additionalProperties: false,
};

const UPDATE_CHARACTER_FIELD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "要修改的角色名" },
        field: { type: "string", enum: ["name", "persona", "personality", "briefPersona"], description: "字段名" },
        value: { type: "string", description: "新值" },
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
        name: { type: "string", description: "世界卷宗名称，例如：现代都市 / 仙侠界" },
    },
    required: ["name"],
    additionalProperties: false,
};

const RENAME_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "世界卷宗名称" },
        newName: { type: "string", description: "新的卷宗名称" },
    },
    required: ["name", "newName"],
    additionalProperties: false,
};

const UPDATE_CHARACTER_WORLD_DESC_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "世界卷宗名称" },
        description: { type: "string", description: "世界观描述（会注入该世界所有角色的上下文）" },
    },
    required: ["name", "description"],
    additionalProperties: false,
};

const DELETE_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "要删除的世界卷宗名称（默认世界不可删除）" },
    },
    required: ["name"],
    additionalProperties: false,
};

const MOVE_CHARACTER_TO_WORLD_SCHEMA = {
    type: "object",
    properties: {
        characterName: { type: "string", description: "角色名，用「读取角色」确认" },
        worldName: { type: "string", description: "目标世界卷宗名称；角色会从原世界移出并加入这个世界" },
    },
    required: ["characterName", "worldName"],
    additionalProperties: false,
};

const ADD_CHARACTER_RELATION_SCHEMA = {
    type: "object",
    properties: {
        worldName: { type: "string", description: "世界卷宗名称（两个角色须已在同一世界，否则先用「移动角色到世界」）" },
        fromCharacterName: { type: "string", description: "关系发起方角色名。例：「A 是 B 的哥哥」→ from=A" },
        toCharacterName: { type: "string", description: "关系指向方角色名。例：「A 是 B 的哥哥」→ to=B" },
        label: { type: "string", description: "关系标签，如：哥哥 / 宿敌 / 上司 / 恋人 / 发小" },
    },
    required: ["worldName", "fromCharacterName", "toCharacterName", "label"],
    additionalProperties: false,
};

const DELETE_CHARACTER_RELATION_SCHEMA = {
    type: "object",
    properties: {
        worldName: { type: "string", description: "世界卷宗名称" },
        relationId: { type: "string", description: "关系 id（从「列出世界卷宗」结果获取）" },
    },
    required: ["worldName", "relationId"],
    additionalProperties: false,
};

// ── 世界书工具 ──
const LIST_WORLDBOOKS_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "世界书名；不传则列出所有世界书" },
    },
    additionalProperties: false,
};

const READ_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界书名" },
        entryComment: { type: "string", description: "词条的 comment（备注名）" },
    },
    required: ["worldbook", "entryComment"],
    additionalProperties: false,
};

const CREATE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界书名；如果不存在会自动创建" },
        comment: { type: "string", description: "词条备注（用户可见的标签）" },
        key: { type: "string", description: "触发关键词，多个用逗号分隔" },
        content: { type: "string", description: "词条内容（推荐用 XML 标签包裹）" },
        constant: { type: "boolean", description: "是否常驻（true=每次都注入，false=关键词触发）" },
        position: { type: "string", enum: ["0", "1"], description: "0=角色描述前，1=角色描述后" },
    },
    required: ["worldbook", "comment", "key", "content"],
    additionalProperties: false,
};

const UPDATE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界书名" },
        entryUid: { type: "string", description: "词条 uid（从读取/列出结果里获取）" },
        field: { type: "string", enum: ["key", "content", "comment", "constant", "position"], description: "要更新的字段" },
        value: { type: "string", description: "新值（boolean 字段用 'true'/'false'，position 用 '0'/'1'）" },
    },
    required: ["worldbook", "entryUid", "field", "value"],
    additionalProperties: false,
};

const DELETE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界书名" },
        entryUid: { type: "string", description: "词条 uid" },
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
        name: { type: "string", description: "预设名" },
    },
    required: ["name"],
    additionalProperties: false,
};

const READ_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "预设 id（从读取预设结果获取）" },
        promptIndex: { type: "number", description: "条目索引（从读取预设结果获取，从 0 开始）" },
    },
    required: ["presetId", "promptIndex"],
    additionalProperties: false,
};

const DUPLICATE_PRESET_SCHEMA = {
    type: "object",
    properties: {
        sourceName: { type: "string", description: "要复制的源预设名" },
        newName: { type: "string", description: "副本的新名字" },
        newDescription: { type: "string", description: "副本描述（可选，默认沿用源预设的描述）" },
    },
    required: ["sourceName", "newName"],
    additionalProperties: false,
};

const CREATE_STORY_PRESET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "预设名" },
        description: { type: "string", description: "预设描述" },
        prompts: {
            type: "array",
            description: "Prompt 列表，按板块顺序排列。每条至少有 name；marker 条目（◇ 开头）只需 name；普通条目传 name+content；assistant 角色额外加 role:'assistant'",
            items: {
                type: "object",
                properties: {
                    name: { type: "string", description: "Prompt 名（◇ 开头会被识别为 marker）" },
                    role: { type: "string", enum: ["system", "user", "assistant"] },
                    content: { type: "string", description: "Prompt 内容；marker 无需 content" },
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
        name: { type: "string", description: "新预设名" },
        description: { type: "string", description: "新预设描述（可选，默认空）" },
    },
    required: ["name"],
    additionalProperties: false,
};

const UPDATE_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "预设 id" },
        promptIndex: { type: "number", description: "Prompt 在数组中的索引（从 0 开始）" },
        field: { type: "string", enum: ["name", "role", "content", "identifier"], description: "要更新的字段" },
        value: { type: "string", description: "新值" },
    },
    required: ["presetId", "promptIndex", "field", "value"],
    additionalProperties: false,
};

const ADD_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "预设 id（从读取预设结果获取）" },
        name: { type: "string", description: "Prompt 名；◇ 开头会被识别为 marker 并清空 content" },
        role: { type: "string", enum: ["system", "user", "assistant"], description: "角色，默认 system" },
        content: { type: "string", description: "Prompt 内容；marker 条目可不传" },
        identifier: { type: "string", description: "可选 identifier；不传则自动生成且避开重复" },
        insertAfterIndex: { type: "number", description: "可选：插到该 promptIndex 后；不传则追加到末尾" },
        enabled: { type: "boolean", description: "是否启用，默认 true" },
        tags: {
            type: "array",
            description: "可选：通用预设的适用标签数组；不确定不要传",
            items: { type: "string" },
        },
    },
    required: ["presetId", "name"],
    additionalProperties: false,
};

const UPDATE_PRESET_INFO_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "预设 id" },
        name: { type: "string", description: "新的预设名（可选）" },
        description: { type: "string", description: "新的预设描述（可选）" },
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
        name: { type: "string", description: "正则组名" },
    },
    required: ["name"],
    additionalProperties: false,
};

const REGEX_RULE_OBJ = {
    type: "object",
    properties: {
        scriptName: { type: "string", description: "规则名" },
        findRegex: { type: "string", description: "查找正则（/pattern/flags 格式）" },
        replaceString: { type: "string", description: "替换字符串（支持 $0/$1 等捕获组）" },
        tags: {
            type: "array",
            items: { type: "string", enum: ["chat", "text", "group_chat", "story", "offline"] },
            description: "必填适用范围，四选一：聊天=[\"chat\",\"text\"]；群聊=[\"group_chat\",\"text\"]；剧情/故事模式=[\"story\"]；线下=[\"offline\"]。不要留空。",
        },
        placement: { type: "array", items: { type: "number" }, description: "[1]=输入,[2]=输出(聊天/群聊/线下的状态栏·内心·状态值都在这),[5]=世界书,[6]=思维链/推理(仅剧情·漫卷模式
