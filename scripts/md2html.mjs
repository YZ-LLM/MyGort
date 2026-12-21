#!/usr/bin/env node
// md2html — her .md dosyasının yanına aynı adla bir .html kopyası üretir (md dosyaları olduğu gibi kalır).
//
// Kullanım:
//   node scripts/md2html.mjs              git'in izlediği bütün *.md dosyalarını çevirir
//   node scripts/md2html.mjs README.md    yalnız verilen dosya(lar)ı çevirir
//
// Çıktı belirlidir (zaman damgası yok): md değişmediyse html de değişmez, git farkı yalnız gerçek değişikliği gösterir.
// Bağımlılık yok: küçük bir Markdown çevirici betiğin içindedir (başlık, liste, tablo, kod, alıntı, bağlantı, vurgu).
//
// Sayfa düzeni: üstte başlık ve özet sayılar, ardından grafikler, ardından her ana başlık kendi kartında. Kartlar açılır kapanır
// (`<details>`), varsayılan KAPALI. Kart içinde kalın başlıkla açılan uzun liste maddeleri de kendi açılır kapanır konu başlığı olur.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ───────────────────────── Markdown ayrıştırma ─────────────────────────

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Satır içi biçim: kod, kalın, italik, bağlantı. Kod aralıkları önce ayrılır ki içindeki işaretler bozulmasın. */
function inline(src, ctx) {
  const codes = [];
  let s = src.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _t, c) => {
    codes.push(c.trim());
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = esc(s);
  s = s.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (_, u) => `<a href="${u}">${u}</a>`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, t, u) => `<a href="${esc(fixLink(u, ctx))}">${t}</a>`);
  s = s.replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[\s(>])\*([^*\s][^*]*?)\*(?=[\s).,;:!?<]|$)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[\s(>])_([^_\s][^_]*?)_(?=[\s).,;:!?<]|$)/g, "$1<em>$2</em>");
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
  return s;
}

/** Göreli .md bağlantısı aynı klasördeki .html kopyasına gider; dışarıya ve sayfa içine dokunulmaz. */
function fixLink(u, ctx) {
  if (/^([a-z]+:|#|\/\/)/i.test(u)) return u;
  return u.replace(/\.md(#.*)?$/i, ".html$1");
}

const BLOCK_START = /^(\s{0,3}(#{1,6}\s|```|~~~|>|(-{3,}|\*{3,}|_{3,})\s*$)|\s*([-*+]|\d+[.)])\s+|\s*\|)/;

function parseBlocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }
    // HTML yorumu (tek ya da çok satır): atılır
    if (/^\s*<!--/.test(line)) {
      while (i < lines.length && !/-->/.test(lines[i])) i++;
      i++;
      continue;
    }
    let m;
    if ((m = /^(\s*)(```+|~~~+)\s*([\w+#.-]*)/.exec(line))) {
      const fence = m[2], lang = m[3], indent = m[1].length;
      const body = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(lines[i])) {
        body.push(lines[i].slice(Math.min(indent, lines[i].length - lines[i].trimStart().length)));
        i++;
      }
      i++;
      out.push({ t: "code", lang, text: body.join("\n") });
      continue;
    }
    if ((m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
      out.push({ t: "h", level: m[1].length, text: m[2] });
      i++;
      continue;
    }
    if (/^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push({ t: "hr" }); i++; continue; }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : /^:-/.test(c) ? "left" : ""));
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
      out.push({ t: "table", head, align, rows });
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const q = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { q.push(lines[i].replace(/^\s{0,3}>\s?/, "")); i++; }
      out.push({ t: "quote", blocks: parseBlocks(q) });
      continue;
    }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+/.exec(line))) {
      const base = m[1].length;
      const ordered = /\d/.test(m[2]);
      const items = [];
      while (i < lines.length) {
        // Maddeler arasındaki boş satırlar listeyi bitirmez: sonraki dolu satır aynı girintide bir madde ise liste sürer.
        let j = i;
        while (j < lines.length && /^\s*$/.test(lines[j])) j++;
        if (j > i && j < lines.length) {
          const nx = /^(\s*)([-*+]|\d+[.)])\s+/.exec(lines[j]);
          if (nx && nx[1].length === base) i = j;
        }
        const mm = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (!mm || mm[1].length !== base) break;
        const contentIndent = base + mm[2].length + 1;
        const body = [mm[3]];
        i++;
        while (i < lines.length) {
          const l = lines[i];
          if (/^\s*$/.test(l)) {
            let j = i;
            while (j < lines.length && /^\s*$/.test(lines[j])) j++;
            if (j < lines.length && (lines[j].length - lines[j].trimStart().length) > base) { for (; i < j; i++) body.push(""); continue; }
            break;
          }
          const ind = l.length - l.trimStart().length;
          if (ind > base) { body.push(l.slice(Math.min(contentIndent, ind))); i++; continue; }
          if (ind === base && /^\s*([-*+]|\d+[.)])\s+/.test(l)) break;
          if (BLOCK_START.test(l)) break;
          body.push(l.trim()); // tembel devam satırı
          i++;
        }
        items.push(parseBlocks(body));
      }
      out.push({ t: "list", ordered, items });
      continue;
    }
    // paragraf
    const p = [line.trim()];
    i++;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !BLOCK_START.test(lines[i]) && !/^\s*<!--/.test(lines[i])) { p.push(lines[i].trim()); i++; }
    out.push({ t: "p", text: p.join(" ") });
  }
  return out;
}

// ───────────────────────── HTML üretimi ─────────────────────────

const plain = (s) => s.replace(/`/g, "").replace(/\*\*|__/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
const words = (s) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;

function blockText(b) {
  switch (b.t) {
    case "p": return b.text;
    case "h": return b.text;
    case "code": return b.text;
    case "table": return [b.head, ...b.rows].flat().join(" ");
    case "quote": return b.blocks.map(blockText).join(" ");
    case "list": return b.items.map((it) => it.map(blockText).join(" ")).join(" ");
    default: return "";
  }
}

let topicSeq = 0;

function render(blocks, ctx, depth = 0, tight = false) {
  const html = [];
  for (let k = 0; k < blocks.length; k++) {
    const b = blocks[k];
    switch (b.t) {
      case "p": html.push(tight ? inline(b.text, ctx) : `<p>${inline(b.text, ctx)}</p>`); break;
      case "h": {
        const lv = Math.min(6, Math.max(3, b.level));
        html.push(`<h${lv}>${inline(b.text, ctx)}</h${lv}>`);
        break;
      }
      case "hr": html.push("<hr>"); break;
      case "code":
        html.push(`<figure class="code">${b.lang ? `<figcaption>${esc(b.lang)}</figcaption>` : ""}<pre><code>${esc(b.text)}</code></pre></figure>`);
        break;
      case "quote": html.push(`<blockquote>${render(b.blocks, ctx, depth)}</blockquote>`); break;
      case "table": {
        const th = b.head.map((c, i) => `<th${b.align[i] ? ` style="text-align:${b.align[i]}"` : ""}>${inline(c, ctx)}</th>`).join("");
        const tr = b.rows
          .map((r) => `<tr>${b.head.map((_, i) => `<td${b.align[i] ? ` style="text-align:${b.align[i]}"` : ""}>${inline(r[i] ?? "", ctx)}</td>`).join("")}</tr>`)
          .join("");
        html.push(`<div class="tablewrap"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`);
        break;
      }
      case "list": {
        const tag = b.ordered ? "ol" : "ul";
        const topics = depth === 0 && isTopicList(b);
        if (topics) {
          html.push(`<div class="topics">${b.items.map((it) => (boldLed(it) ? topicItem(it, ctx) : `<ul><li>${render(it, ctx, 1, it.length === 1 && it[0].t === "p")}</li></ul>`)).join("")}</div>`);
        } else {
          html.push(`<${tag}>${b.items.map((it) => `<li>${render(it, ctx, depth + 1, it.length > 0 && it[0].t === "p" && it.length === 1)}</li>`).join("")}</${tag}>`);
        }
        break;
      }
    }
  }
  return html.join("");
}

const boldLed = (it) => it[0]?.t === "p" && /^\*\*[^*]+\*\*/.test(it[0].text);

/** Kalın başlıkla açılan en az iki maddesi olan liste (maddelerin en az yarısı uzun ya da alt maddeli): kalın başlıklı maddeler konu olur. */
function isTopicList(list) {
  if (list.ordered) return false;
  const led = list.items.filter(boldLed);
  if (led.length < 2) return false;
  const heavy = led.filter((it) => it.length > 1 || it[0].text.length > 260);
  return heavy.length * 2 >= led.length;
}

function topicItem(it, ctx) {
  const first = it[0];
  const m = /^\*\*([^*]+)\*\*\s*(.*)$/s.exec(first.text);
  const title = m ? m[1].replace(/[.:]\s*$/, "") : plain(first.text).slice(0, 80);
  const lead = m ? m[2] : "";
  const rest = [lead ? { t: "p", text: lead } : null, ...it.slice(1)].filter(Boolean);
  const id = `t${++topicSeq}`;
  return `<details class="topic" id="${id}"><summary><span class="ttl">${inline(title, ctx)}</span></summary><div class="tbody">${render(rest, ctx, 1)}</div></details>`;
}

/** Kart içeriğini bir alt başlık düzeyine (örn. H3) göre böler: başlıksız kısım olduğu gibi, her alt başlık kapalı bir konu olur. */
function renderGrouped(blocks, level, ctx) {
  if (level > 6 || !blocks.some((b) => b.t === "h" && b.level === level)) return render(blocks, ctx);
  const head = [];
  const groups = [];
  for (const b of blocks) {
    if (b.t === "h" && b.level === level) groups.push({ title: b.text, blocks: [] });
    else if (groups.length) groups.at(-1).blocks.push(b);
    else head.push(b);
  }
  const g = groups.map((x) => `<details class="topic" id="t${++topicSeq}"><summary><span class="ttl">${inline(x.title, ctx)}</span></summary><div class="tbody">${renderGrouped(x.blocks, level + 1, ctx)}</div></details>`);
  return render(head, ctx) + `<div class="topics">${g.join("")}</div>`;
}

// ───────────────────────── Grafikler (SVG) ─────────────────────────

const PALETTE = ["#6366f1", "#06b6d4", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];

function barChart(title, rows, unit) {
  if (rows.length < 2) return "";
  const max = Math.max(...rows.map((r) => r.v), 1);
  const rowH = 22, labelW = 190, W = 640, barW = W - labelW - 56;
  const H = rows.length * rowH + 8;
  const bars = rows
    .map((r, i) => {
      const y = i * rowH + 4;
      const w = Math.max(2, Math.round((r.v / max) * barW));
      const label = r.label.length > 28 ? r.label.slice(0, 27) + "…" : r.label;
      return `<a href="#${r.id}"><text x="${labelW - 8}" y="${y + 14}" text-anchor="end" class="lbl">${esc(label)}</text>` +
        `<rect x="${labelW}" y="${y + 2}" width="${w}" height="${rowH - 8}" rx="4" fill="${PALETTE[i % PALETTE.length]}"><title>${esc(r.label)}: ${r.v} ${unit}</title></rect>` +
        `<text x="${labelW + w + 6}" y="${y + 14}" class="val">${r.v}</text></a>`;
    })
    .join("");
  return `<section class="panel"><h3>${esc(title)}</h3><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${bars}</svg></section>`;
}

function donut(title, parts) {
  const total = parts.reduce((n, p) => n + p.v, 0);
  if (parts.length < 2 || total === 0) return "";
  const R = 52, C = 2 * Math.PI * R;
  let off = 0;
  const arcs = parts
    .map((p, i) => {
      const len = (p.v / total) * C;
      const el = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="22" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"><title>${esc(p.label)}: ${p.v}</title></circle>`;
      off += len;
      return el;
    })
    .join("");
  const legend = parts
    .map((p, i) => `<li><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(p.label)} <b>${p.v}</b> <small>(%${Math.round((p.v / total) * 100)})</small></li>`)
    .join("");
  return `<section class="panel"><h3>${esc(title)}</h3><div class="donut"><svg viewBox="0 0 140 140" role="img" aria-label="${esc(title)}">${arcs}<text x="70" y="75" text-anchor="middle" class="big">${total}</text></svg><ul>${legend}</ul></div></section>`;
}

// ───────────────────────── Sayfa ─────────────────────────

const L = {
  tr: { source: "Kaynak", sections: "Bölüm", words: "Kelime", tables: "Tablo", code: "Kod bloğu", topics: "Konu", expand: "Hepsini aç", collapse: "Hepsini kapat", filter: "Bölümlerde ara…", sizeChart: "Bölüm boyutu (kelime)", topicChart: "Bölümdeki konu sayısı", kindChart: "Konu türleri", overview: "Genel bakış", generated: "Bu sayfa kaynak Markdown dosyasından scripts/md2html.mjs ile üretildi; elle düzenleme, md dosyasını değiştirip betiği yeniden çalıştır.", intro: "Giriş", noMatch: "Eşleşen bölüm yok", topic: "konu" },
  en: { source: "Source", sections: "Sections", words: "Words", tables: "Tables", code: "Code blocks", topics: "Topics", expand: "Expand all", collapse: "Collapse all", filter: "Search sections…", sizeChart: "Section size (words)", topicChart: "Topics per section", kindChart: "Topic kinds", overview: "Overview", generated: "Generated from the Markdown source by scripts/md2html.mjs; do not edit by hand, change the md file and rerun the script.", intro: "Introduction", noMatch: "No matching section", topic: "topics" },
};

const CSS = `
:root{--bg:#f6f7fb;--card:#fff;--ink:#1c2230;--mute:#667085;--line:#e4e7ee;--acc:#6366f1;--acc2:#06b6d4;--codebg:#0f172a;--codeink:#e2e8f0;--chip:#eef0ff}
@media(prefers-color-scheme:dark){:root{--bg:#0d1117;--card:#161b24;--ink:#e6e9ef;--mute:#9aa4b2;--line:#262d3a;--chip:#1e2540}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",sans-serif}
.wrap{max-width:980px;margin:0 auto;padding:0 20px 60px}
header.hero{background:linear-gradient(135deg,var(--acc),var(--acc2));color:#fff;padding:44px 0 34px;margin-bottom:26px}
header.hero .wrap{padding-bottom:0}
header.hero h1{margin:0 0 6px;font-size:2rem;line-height:1.2}
header.hero .src{opacity:.85;font-size:.85rem}
header.hero .src code{background:rgba(255,255,255,.18);color:#fff}
.chips{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
.chip{background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.28);border-radius:12px;padding:8px 14px;min-width:96px}
.chip b{display:block;font-size:1.3rem;line-height:1.2}.chip span{font-size:.74rem;opacity:.9;text-transform:uppercase;letter-spacing:.04em}
.intro{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:6px 22px;margin-bottom:18px}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:16px;margin-bottom:22px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 18px}
.panel h3{margin:.2rem 0 .6rem;font-size:.95rem;color:var(--mute);font-weight:600}
.panel svg{width:100%;height:auto;display:block}.panel .lbl{font-size:11px;fill:var(--mute)}.panel .val{font-size:11px;fill:var(--ink)}
.panel a{text-decoration:none}.panel a:hover rect{opacity:.8}
.donut{display:flex;align-items:center;gap:18px;flex-wrap:wrap}.donut svg{width:150px;flex:none}
.donut .big{font-size:22px;font-weight:700;fill:var(--ink)}.donut ul{list-style:none;margin:0;padding:0;font-size:.85rem}
.donut li{margin:3px 0}.donut i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:7px}
.bar{display:flex;gap:10px;align-items:center;margin:0 0 14px;flex-wrap:wrap}
.bar input{flex:1;min-width:200px;padding:9px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);font:inherit}
.bar button{padding:9px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer;font:inherit}
.bar button:hover{border-color:var(--acc);color:var(--acc)}
details.card{background:var(--card);border:1px solid var(--line);border-radius:14px;margin-bottom:12px;overflow:hidden}
details.card[open]{border-color:var(--acc);box-shadow:0 4px 18px rgba(99,102,241,.12)}
details.card>summary{cursor:pointer;list-style:none;padding:16px 20px;display:flex;align-items:center;gap:12px;font-weight:650;font-size:1.05rem}
details.card>summary::-webkit-details-marker{display:none}
details>summary::before{content:"▸";color:var(--acc);transition:transform .15s;flex:none}
details[open]>summary::before{transform:rotate(90deg)}
.card .meta{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.pill{background:var(--chip);color:var(--acc);border-radius:999px;padding:2px 10px;font-size:.72rem;font-weight:600;white-space:nowrap}
.cbody{padding:2px 22px 18px;border-top:1px solid var(--line)}
details.topic{border:1px solid var(--line);border-radius:10px;margin:10px 0;background:color-mix(in srgb,var(--card) 92%,var(--acc) 8%)}
details.topic>summary{cursor:pointer;list-style:none;padding:10px 14px;display:flex;gap:10px;align-items:center;font-weight:600;font-size:.95rem}
details.topic>summary::-webkit-details-marker{display:none}
.tbody{padding:0 16px 10px}
h3,h4,h5,h6{margin:1.3em 0 .4em;line-height:1.3}h3{font-size:1.1rem}h4{font-size:1rem}
p{margin:.65em 0}ul,ol{padding-left:1.4em;margin:.5em 0}li{margin:.25em 0}
a{color:var(--acc)}hr{border:0;border-top:1px solid var(--line);margin:1.4em 0}
code{background:var(--chip);padding:.1em .38em;border-radius:5px;font:.86em ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-word}
figure.code{margin:.9em 0;border-radius:10px;overflow:hidden;background:var(--codebg)}
figure.code figcaption{background:#1e293b;color:#94a3b8;font:600 .7rem ui-monospace,monospace;padding:4px 12px;text-transform:uppercase;letter-spacing:.05em}
figure.code pre{margin:0;padding:12px 14px;overflow:auto;color:var(--codeink)}
figure.code code{background:none;color:inherit;padding:0;font-size:.82rem;word-break:normal;white-space:pre}
blockquote{margin:.9em 0;padding:.1em 1em;border-left:4px solid var(--acc2);background:color-mix(in srgb,var(--card) 90%,var(--acc2) 10%);border-radius:0 10px 10px 0}
.tablewrap{overflow:auto;margin:.9em 0;border:1px solid var(--line);border-radius:10px}
table{border-collapse:collapse;width:100%;font-size:.88rem}
th{background:var(--chip);text-align:left;padding:8px 12px;position:sticky;top:0}
td{padding:7px 12px;border-top:1px solid var(--line);vertical-align:top}
tbody tr:nth-child(even){background:color-mix(in srgb,var(--card) 96%,var(--acc) 4%)}
footer{margin-top:30px;color:var(--mute);font-size:.8rem;text-align:center}
.hidden{display:none!important}
.doc{display:block;padding:12px 4px;border-top:1px solid var(--line);text-decoration:none;color:var(--ink)}
.doc:first-child{border-top:0}.doc:hover .dt{color:var(--acc)}
.doc .dt{font-weight:650}.doc .dp{font:.75rem ui-monospace,monospace;color:var(--mute)}
.doc .dl{color:var(--mute);font-size:.88rem;margin:.2em 0 .4em}.doc .meta{margin:0;justify-content:flex-start}
.doc .md{font-size:.75rem;margin-left:8px}
@media(max-width:560px){.panels{grid-template-columns:1fr}header.hero h1{font-size:1.5rem}}
`;

const JS = `
const cards=[...document.querySelectorAll('details.card')];
const all=[...document.querySelectorAll('details')];
document.getElementById('exp').onclick=()=>all.forEach(d=>d.open=true);
document.getElementById('col').onclick=()=>all.forEach(d=>d.open=false);
const q=document.getElementById('q');
q.oninput=()=>{const v=q.value.trim().toLowerCase();let n=0;
 cards.forEach(c=>{const hit=!v||c.textContent.toLowerCase().includes(v);c.classList.toggle('hidden',!hit);if(hit)n++;if(v&&hit)c.open=true;});
 document.getElementById('none').classList.toggle('hidden',n>0);};
if(location.hash){const t=document.querySelector(location.hash);let e=t;while(e){if(e.tagName==='DETAILS')e.open=true;e=e.parentElement;}}
document.querySelectorAll('.panel a').forEach(a=>a.addEventListener('click',()=>{let e=document.querySelector(a.getAttribute('href'));while(e){if(e.tagName==='DETAILS')e.open=true;e=e.parentElement;}}));
`;

function convert(mdPath, write = true) {
  const abs = path.resolve(ROOT, mdPath);
  const rel = path.relative(ROOT, abs);
  const text = fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n");
  // Dil: dosya adı `.tr.` içeriyorsa ya da Türkçe harf yoğunluğu belirgin ise Türkçe (İngilizce metindeki tek tük "Türkçe" sayılmaz).
  const trDensity = (text.match(/[çğıöşüÇĞİÖŞÜ]/g) ?? []).length / Math.max(text.length, 1);
  const lang = /\.tr\.md$/i.test(rel) || trDensity > 0.012 ? "tr" : "en";
  const t = L[lang];
  const ctx = {};
  topicSeq = 0;
  const blocks = parseBlocks(text.split("\n"));

  // Başlık ve kart düzeyi
  const levels = [...new Set(blocks.filter((b) => b.t === "h").map((b) => b.level))].sort();
  const h1s = blocks.filter((b) => b.t === "h" && b.level === 1);
  let title = path.basename(rel, ".md");
  let cardLevel = levels.find((l) => l >= 2) ?? 0;
  let body = blocks;
  if (h1s.length === 1 && blocks.findIndex((b) => b.t === "h" && b.level === 1) < 3) {
    title = plain(h1s[0].text);
    body = blocks.filter((b) => b !== h1s[0]);
  } else if (h1s.length > 1) {
    cardLevel = 1;
  }
  if (cardLevel === 1 && h1s.length > 1) title = path.basename(rel, ".md");

  const intro = [];
  const cards = [];
  let cur = null;
  for (const b of body) {
    if (b.t === "h" && b.level === cardLevel && cardLevel > 0) {
      cur = { title: b.text, blocks: [] };
      cards.push(cur);
    } else if (cur) cur.blocks.push(b);
    else intro.push(b);
  }
  if (cards.length === 0 && intro.length > 0) cards.push({ title: t.intro === "" ? title : title, blocks: intro.splice(0) });

  // Kartları ve istatistikleri üret
  let totalTables = 0, totalCode = 0, totalTopics = 0, totalWords = words(blockText({ t: "list", items: [intro] }));
  const stats = [];
  const kinds = new Map();
  const cardHtml = cards.map((c, idx) => {
    const id = `s${idx + 1}`;
    const txt = c.blocks.map(blockText).join(" ");
    const w = words(txt);
    const tables = c.blocks.filter((b) => b.t === "table").length;
    const codes = c.blocks.filter((b) => b.t === "code").length;
    let topics = 0;
    for (const b of c.blocks) {
      if (b.t === "list" && isTopicList(b)) {
        topics += b.items.filter(boldLed).length;
        for (const it of b.items.filter(boldLed)) {
          const mm = /^\*\*([^*:]+):/.exec(it[0].text);
          if (mm) kinds.set(mm[1].trim(), (kinds.get(mm[1].trim()) ?? 0) + 1);
        }
      }
    }
    totalTables += tables; totalCode += codes; totalTopics += topics; totalWords += w;
    stats.push({ id, label: plain(c.title), words: w, topics });
    const meta = [`<span class="pill">${w} ${lang === "tr" ? "kelime" : "words"}</span>`];
    if (topics) meta.push(`<span class="pill">${topics} ${t.topic}</span>`);
    if (tables) meta.push(`<span class="pill">${tables} ${lang === "tr" ? "tablo" : "table"}</span>`);
    if (codes) meta.push(`<span class="pill">${codes} ${lang === "tr" ? "kod" : "code"}</span>`);
    return `<details class="card" id="${id}"><summary><span>${inline(c.title, ctx)}</span><span class="meta">${meta.join("")}</span></summary><div class="cbody">${renderGrouped(c.blocks, cardLevel + 1, ctx)}</div></details>`;
  });

  const top = (arr, n) => {
    if (arr.length <= n) return arr;
    const keep = new Set([...arr].sort((a, b) => b.v - a.v).slice(0, n));
    return arr.filter((x) => keep.has(x));
  };
  const panels = [
    barChart(t.sizeChart, top(stats.map((s) => ({ id: s.id, label: s.label, v: s.words })), 24), lang === "tr" ? "kelime" : "words"),
    totalTopics > 0 ? barChart(t.topicChart, top(stats.filter((s) => s.topics > 0).map((s) => ({ id: s.id, label: s.label, v: s.topics })), 24), t.topic) : "",
    donut(t.kindChart, [...kinds.entries()].filter(([, v]) => v >= 2).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, v]) => ({ label, v }))),
  ].filter(Boolean);

  const chips = [
    [cards.length, t.sections],
    [totalWords.toLocaleString("en-US"), t.words],
    ...(totalTopics ? [[totalTopics, t.topics]] : []),
    ...(totalTables ? [[totalTables, t.tables]] : []),
    ...(totalCode ? [[totalCode, t.code]] : []),
  ];

  const base = path.basename(rel);
  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<!-- ${esc(t.generated)} -->
<style>${CSS}</style>
</head>
<body>
<header class="hero"><div class="wrap">
<h1>${esc(title)}</h1>
<div class="src">${t.source}: <a href="${esc(encodeURI(base))}" style="color:#fff"><code>${esc(rel)}</code></a></div>
<div class="chips">${chips.map(([n, l]) => `<div class="chip"><b>${n}</b><span>${esc(l)}</span></div>`).join("")}</div>
</div></header>
<main class="wrap">
${intro.length ? `<div class="intro">${render(intro, ctx)}</div>` : ""}
${panels.length ? `<div class="panels" aria-label="${t.overview}">${panels.join("")}</div>` : ""}
<div class="bar"><input id="q" type="search" placeholder="${t.filter}"><button id="exp" type="button">${t.expand}</button><button id="col" type="button">${t.collapse}</button></div>
<div id="none" class="hidden panel">${t.noMatch}</div>
${cardHtml.join("\n")}
<footer>${esc(t.generated)}</footer>
</main>
<script>${JS}</script>
</body>
</html>
`;
  const outPath = abs.replace(/\.md$/i, ".html");
  if (write) fs.writeFileSync(outPath, html);
  const leadBlock = [...intro, ...cards.flatMap((c) => c.blocks)].find((b) => b.t === "p");
  const lead = leadBlock ? plain(leadBlock.text).replace(/\s+/g, " ").slice(0, 170) : "";
  return { rel, out: path.relative(ROOT, outPath), cards: cards.length, bytes: html.length, title, lang, words: totalWords, tables: totalTables, code: totalCode, topics: totalTopics, lead };
}

/** md.html: bütün HTML kopyalarına bağlantı veren dizin sayfası. Betik her koşulduğunda baştan üretilir (tek dosya modunda da). */
function buildIndex(metas) {
  const t = L.tr;
  const groups = new Map();
  metas.forEach((m, i) => {
    const dir = path.dirname(m.rel);
    const key = dir === "." ? "Kök" : dir;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...m, id: `d${i + 1}` });
  });
  const ordered = [...groups.entries()].sort((a, b) => (a[0] === "Kök" ? -1 : b[0] === "Kök" ? 1 : a[0].localeCompare(b[0])));
  let docSeq = 0;
  const cardHtml = ordered.map(([name, docs], gi) => {
    const w = docs.reduce((n, d) => n + d.words, 0);
    const rows = docs.map((d) => {
      docSeq++;
      const meta = [`<span class="pill">${d.words} kelime</span>`, `<span class="pill">${d.cards} bölüm</span>`];
      if (d.topics) meta.push(`<span class="pill">${d.topics} konu</span>`);
      if (d.tables) meta.push(`<span class="pill">${d.tables} tablo</span>`);
      return `<a class="doc" id="${d.id}" href="${esc(encodeURI(d.out))}"><span class="dt">${esc(d.title)}</span> <span class="dp">${esc(d.out)}</span>` +
        `${d.lead ? `<div class="dl">${esc(d.lead)}</div>` : ""}<div class="meta">${meta.join("")}</div></a>`;
    }).join("");
    return `<details class="card" id="g${gi + 1}"><summary><span>${esc(name)}</span><span class="meta"><span class="pill">${docs.length} belge</span><span class="pill">${w} kelime</span></span></summary><div class="cbody">${rows}</div></details>`;
  });
  const titleCount = new Map();
  for (const m of metas) titleCount.set(m.title, (titleCount.get(m.title) ?? 0) + 1);
  const label = (m) => (titleCount.get(m.title) > 1 || m.title === path.basename(m.rel, ".md") ? m.rel : m.title);
  const top = metas.map((m, i) => ({ id: `d${i + 1}`, label: label(m), v: m.words })).sort((a, b) => b.v - a.v).slice(0, 20);
  const panels = [
    barChart("En uzun belgeler (kelime)", top, "kelime"),
    donut("Klasöre göre belge sayısı", ordered.map(([label, docs]) => ({ label, v: docs.length })).sort((a, b) => b.v - a.v)),
  ].filter(Boolean);
  const totalWords = metas.reduce((n, m) => n + m.words, 0);
  const chips = [[metas.length, "Belge"], [ordered.length, "Klasör"], [totalWords.toLocaleString("en-US"), t.words]];
  return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MyGort belgeleri</title>
<!-- ${esc(t.generated)} -->
<style>${CSS}</style>
</head>
<body>
<header class="hero"><div class="wrap">
<h1>MyGort belgeleri</h1>
<div class="src">Her <code>.md</code> dosyasının HTML kopyasına bağlantılar. Kaynak Markdown dosyaları yerinde durur.</div>
<div class="chips">${chips.map(([n, l]) => `<div class="chip"><b>${n}</b><span>${esc(l)}</span></div>`).join("")}</div>
</div></header>
<main class="wrap">
<div class="panels" aria-label="${t.overview}">${panels.join("")}</div>
<div class="bar"><input id="q" type="search" placeholder="Belgelerde ara…"><button id="exp" type="button">${t.expand}</button><button id="col" type="button">${t.collapse}</button></div>
<div id="none" class="hidden panel">${t.noMatch}</div>
${cardHtml.join("\n")}
<footer>${esc(t.generated)}</footer>
</main>
<script>${JS}</script>
</body>
</html>
`;
}

const args = process.argv.slice(2);
const all = execFileSync("git", ["ls-files", "-z", "--", "*.md"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
const files = args.length ? args : all;
const metaOf = new Map();
for (const f of files) {
  const r = convert(f);
  metaOf.set(path.relative(ROOT, path.resolve(ROOT, f)), r);
  console.log(`${r.rel} → ${r.out} (${r.cards} kart, ${(r.bytes / 1024).toFixed(0)} KB)`);
}
// Dizin her koşuda baştan üretilir: tek dosya modunda da öteki belgelerin bilgisi md'lerden yeniden okunur (yazmadan).
const metas = all.map((f) => metaOf.get(f) ?? convert(f, false));
fs.writeFileSync(path.join(ROOT, "md.html"), buildIndex(metas));
console.log(`md.html (${metas.length} belge)`);
