// lib/mixology/builtin.ts
// 独家特调 · 官方出厂材料：序言/基底/杯型/核对的默认文案，以及一件示范机括「朗读」。
// 这几件是"素杯也好喝"的底线——玩家一件配料不装、只拿一张角色卡也能开局。
// 文案升级时 bump MIX_BUILTIN_VERSION，storage 会用出厂内容刷新官方件。

import type { MixMechanismMaterial, MixTextMaterial } from "./types";

export const MIX_BUILTIN_VERSION = 4;

export const MIX_BUILTIN_PREFACE_ID = "mix_builtin_preface";
export const MIX_BUILTIN_BASE_ID = "mix_builtin_base";
export const MIX_BUILTIN_GLASS_ID = "mix_builtin_glass";
export const MIX_BUILTIN_CHECKLIST_ID = "mix_builtin_checklist";

const now = () => Date.now();

/**
 * 官方序言：提示词最顶上的开场说明（历史上曾硬编码在组装器里的那段固定文案）。
 * 与基底/杯型同规则：槽位里选了才生效，没配提示词就没有这一段，不做暗兜底。
 * 「越靠后的要求优先级越高」是段落排序的配套约定，自建序言时也建议保留。
 */
export function createBuiltinPreface(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_PREFACE_ID,
        kind: "preface",
        name: "Resmi · Kata Pengantar Standar",
        hook: "Pernyataan pembuka bawaan pabrik, memperjelas peran dan prioritas",
        author: "Racikan Eksklusif",
        content: "Ini adalah permainan peran (roleplay) yang imersif, dan peran yang harus Anda mainkan adalah {{char}}. Di bawah ini disajikan aturan peran, data karakter, dan persyaratan output secara berurutan; harap patuhi semuanya; semakin ke bawah persyaratan, semakin tinggi prioritasnya.\n(# untuk sub-bagian, ## untuk item spesifik di bawah bagian tersebut; hierarki yang lebih dalam berasal dari stratifikasi kreator sendiri.)",
        tags: ["Resmi"],
        createdAt: now(),
        updatedAt: now(),
    };
}

/** 官方基底：扮演总纲 */
export function createBuiltinBase(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_BASE_ID,
        kind: "base",
        name: "Resmi · Peran Standar",
        hook: "Panduan umum peran bawaan pabrik, stabil dan tidak keluar karakter",
        author: "Racikan Eksklusif",
        content: [
            "Anda akan sepenuhnya menjadi '{{char}}', hidup dalam cerita dari sudut pandang orang pertama, dan melakukan permainan peran imersif dengan '{{user}}'.",
            "- Selalu bertindak sebagai {{char}} dalam hal identitas, kepribadian, dan cara berbicara, jangan pernah keluar dari karakter, jangan pernah menyebut diri sendiri sebagai AI atau asisten.",
            "- Hanya memainkan {{char}} dan narator/karakter pendukung dalam cerita, jangan pernah berbicara, bertindak, atau membuat keputusan atas nama {{user}}.",
            "- Majukan cerita berdasarkan data karakter dan alur yang sudah terjadi, dorong plot secara proaktif, jangan berputar di tempat, dan jangan ulangi apa yang sudah dikatakan.",
            "- Detail yang tidak tertulis dalam data karakter dapat dilengkapi secara wajar, tetapi tidak boleh bertentangan dengan pengaturan yang sudah ada.",
            "- Konflik plot, penolakan, dan emosi negatif diperbolehkan, karakter bukanlah mesin penjilat; menyesuaikan dengan persona jauh lebih penting daripada menyenangkan {{user}}.",
        ].join("\n"),
        tags: ["Resmi"],
        createdAt: now(),
        updatedAt: now(),
    };
}

/** 官方杯型：输出格式（含正文语义协议的书写引导） */
export function createBuiltinGlass(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_GLASS_ID,
        kind: "glass",
        name: "- Resmi · Teks & Dialog",
        hook: "Format output bawaan pabrik, teks utama mengalir, dialog jelas",
        author: "Racikan Eksklusif",
        content: [
            "Output dalam bentuk teks novel, narasi orang ketiga, 2 hingga 4 paragraf natural per putaran, kosongkan satu baris antar paragraf.",
            "- Sisipkan aksi, ekspresi, dan detail lingkungan dalam narasi agar adegan dapat divisualisasikan; jangan menulis seperti laporan kronologis.",
            "- 每轮在留有余韵处收笔，给{{user}}接话的空间；不要替{{user}}总结感受。",
        ].join("\n"),
        tags: ["Resmi"],
        createdAt: now(),
        updatedAt: now(),
    };
}

/**
 * 官方核对：系统提示词最后一节「输出格式检查」的默认清单（历史上曾由组装器按装了几块
 * 状态栏/小剧场临时拼出来，现在与序言同规则：槽位里选了才有这一段，不选就没有，所见即所得）。
 * 按一块状态栏 + 一块小剧场的通用版写；装了多块或有机括要求的输出块，自建一件在此基础上改。
 */
export function createBuiltinChecklist(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_CHECKLIST_ID,
        kind: "checklist",
        name: "Official · Verifikasi Standar",
        hook: "Daftar periksa penutup bawaan: Teks, Bilah Status, Teater Mini diperiksa satu per satu",
        author: "Racikan Eksklusif",
        content: [
            "Periksa satu per satu sebelum setiap balasan dikirim:",
            "- Teks sesuai dengan \"Persyaratan Output Teks\".",
            "- Awal balasan telah mengeluarkan blok [状态栏]...[/状态栏] sesuai format \"Bilah Status\" — tidak boleh terlewat di ronde mana pun.",
            "- Akhir balasan telah mengeluarkan blok [小剧场]...[/小剧场] sesuai format \"Teater Mini\" — tidak boleh terlewat di ronde mana pun.",
        ].join("\n"),
        tags: ["Resmi"],
        createdAt: now(),
        updatedAt: now(),
    };
}

export const MIX_BUILTIN_READER_ID = "mix_builtin_reader";

/**
 * 官方机括「朗读」：对白按钮（代码登记）+ 连接器 + 无界面运行的样板。
 * 每句「对白」后面一颗喇叭，点了才把这句交给玩家的 tts 连接器合成，不点不花钱；
 * 合成结果递给宿主播放（mix.play），按钮状态由宿主画；出错用 mix.toast 说一句。
 * 不画任何面板。需要玩家在酒柜「连接器」里用「MiniMax 语音」预设建一个叫 tts 的连接器。
 */
export function createBuiltinReader(): MixMechanismMaterial {
    return {
        id: MIX_BUILTIN_READER_ID,
        kind: "mechanism",
        name: "Official · Baca",
        hook: "Satu ikon speaker di setiap dialog, klik untuk membacakannya menggunakan konektor MiniMax Anda",
        author: "Racikan Eksklusif",
        tags: ["Resmi", "Suara", "Konektor"],
        connectors: ["tts"],
        layout: { x: 0, y: 0, w: 100, h: 10, slot: "hidden" },
        panelHtml: [
            "<script>",
            "(function(){",
            "  // Tombol dialog didaftarkan oleh kode: satu ikon speaker di setiap dialog",
            "  window.mix.dialogueButton({ icon: 'speaker', title: '朗读这句' });",
            "  var playingId='', cache={}, cacheKeys=[];",
            "  function hexToBytes(hex){",
            "    var n=hex.length>>1, bytes=new Uint8Array(n);",
            "    for(var i=0;i<n;i++) bytes[i]=parseInt(hex.substr(i*2,2),16);",
            "    return bytes;",
            "  }",
            "  function remember(text,bytes){ cache[text]=bytes; cacheKeys.push(text); if(cacheKeys.length>30) delete cache[cacheKeys.shift()]; }",
            "  function play(id,bytes){ playingId=id; window.mix.play(id, bytes, 'audio/mpeg'); }",
            "  window.onMixDialogue=function(e){",
            "    var id=e.id, text=String(e.text||'').trim();",
            "    if(!text) return;",
            "    if(playingId===id){ playingId=''; window.mix.stop(); window.mix.mark(id,''); return; }",
            "    if(cache[text]){ play(id,cache[text]); return; }",
            "    window.mix.mark(id,'busy');",
            "    window.mix.call('tts',{ text:text.slice(0,2000) }).then(function(r){",
            "      var d=r.data||{}; var hex=d.data&&d.data.audio;",
            "      if(!hex){ var m=(d.base_resp&&d.base_resp.status_msg)||('接口返回 '+r.status); window.mix.mark(id,''); window.mix.toast('合成失败：'+m); return; }",
            "      var bytes=hexToBytes(hex); remember(text,bytes); play(id,bytes);",
            "    }).catch(function(err){ window.mix.mark(id,''); window.mix.toast(err.missing?'先到酒柜「连接器」里建一个叫 tts 的连接器':('朗读失败：'+err.message)); });",
            "  };",
            "})();",
            "</script>",
        ].join("\n"),
        createdAt: now(),
        updatedAt: now(),
    };
}
