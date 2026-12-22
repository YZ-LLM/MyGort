// md2html: Markdown satırlarını bloklara ayırır (başlık, liste, tablo, kod, alıntı, paragraf). `md2html.mjs` kullanır.

const BLOCK_START = /^(\s{0,3}(#{1,6}\s|```|~~~|>|(-{3,}|\*{3,}|_{3,})\s*$)|\s*([-*+]|\d+[.)])\s+|\s*\|)/;

export function parseBlocks(lines) {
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
