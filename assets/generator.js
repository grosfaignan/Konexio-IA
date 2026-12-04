const documentCache = new Map();
let eta;
let bodyTemplate;
let pageTemplate;
let headerTemplate;
let footerTemplate;
let blocksTemplate;
let headerData;
let footerData;
let downloadFormats;

const safeText = (value) => String(value ?? "");

function metadataFooter(meta = {}) {
  return [["Date", meta.date], ["Statut", meta.statut], ["Version", meta.version]]
    .filter(([, value]) => value).map(([label, value]) => label + " : " + value).join(" · ");
}

function metadataBlocks(meta, content) {
  if (!meta?.sources?.length) return [];
  const sourceUrls = new Set(content.filter(block => block.type === "link").map(block => block.url));
  const sources = [];
  for (const source of meta.sources || []) {
    if (sourceUrls.has(source.url)) continue;
    sourceUrls.add(source.url);
    sources.push({ type: "link", text: source.title, url: source.url });
  }
  return sources.length ? [{ type: "heading", level: 2, text: "Sources" }, ...sources] : [];
}

function calloutLabel(block) {
  return block.variant === "danger" ? "À NE PAS SUIVRE" : block.variant[0].toUpperCase() + block.variant.slice(1);
}

function usableContent(documentData, showDiagrams = false) {
  if (!documentData || documentData.schemaVersion !== 1 || !Array.isArray(documentData.content)) {
    throw new Error("Le document JSON n’a pas la version attendue.");
  }
  return documentData.content.filter((block) => {
    if (block.type === "diagram") return showDiagrams;
    return !(block.type === "heading" && block.level === 1
      && safeText(block.text).trim() === safeText(documentData.title).trim());
  }).concat(metadataBlocks(documentData.metadata, documentData.content));
}

async function loadDocument(item) {
  if (documentCache.has(item.id)) return documentCache.get(item.id);
  const sourceUrl = new URL(item.source, document.baseURI);
  sourceUrl.searchParams.set("_", Date.now().toString());
  const response = await fetch(sourceUrl, { cache: "no-store" });
  if (!response.ok) throw new Error(`La source JSON n’a pas pu être chargée (${response.status}).`);
  const documentData = await response.json();
  usableContent(documentData);
  documentCache.set(item.id, documentData);
  return documentData;
}

function titleIcon(doc) {
  return doc.icon || doc.content.find(b => b.type === "heading" && b.level === 1 && b.text.trim() === doc.title.trim() && b.icon)?.icon;
}

function markdownImage(src, alt = "") {
  const url = new URL(src, document.baseURI).href;
  return `![${alt.replace(/[\\[\]\\]/g, "\\$&")}](<${url}>)`;
}

function markdownFor(documentData) {
  const heading = (text, icon) => icon ? `${markdownImage(icon)} ${text}` : text;
  const chunks = [`# ${heading(documentData.title, titleIcon(documentData))}`, "", documentData.description || ""];
  for (const block of usableContent(documentData)) {
    if (block.type === "heading") chunks.push(`${"#".repeat(block.level)} ${heading(block.text, block.icon)}`);
    else if (block.type === "callout") chunks.push(`> **${calloutLabel(block)}**`, ">", ...block.text.split(/\r?\n/).map(line => "> " + line));
    else if (block.type === "chart") chunks.push(block.title, "", "```vega-lite", JSON.stringify(block.spec, null, 2), "```");
    else if (block.type === "image") {
      chunks.push(markdownImage(block.src, block.alt));
      if (block.caption) chunks.push("", block.caption);
    }
    else if (block.type === "table") {
      const row = cells => "| " + cells.map(cell => xmlEscape(cell).replace(/\|/g, "&#124;").replace(/\r?\n/g, "<br>")).join(" | ") + " |";
      if (block.caption) chunks.push(block.caption, "");
      chunks.push(row(block.headers), row(block.headers.map(() => "---")));
      for (const cells of block.rows) chunks.push(row(cells));
    }
    else if (block.type === "paragraph") chunks.push(block.text);
    else if (block.type === "link") chunks.push(`[${block.text}](${block.url})`);
    else if (block.type === "quote") chunks.push(...safeText(block.text).split("\n").map((line) => `> ${line}`));
    else if (block.type === "code") chunks.push(`\`\`\`\n${block.text}\n\`\`\``);
    else if (block.type === "list") {
      block.items.forEach((item, index) => chunks.push(`${block.ordered ? `${index + 1}.` : "-"} ${item}`));
    } else if (block.type === "separator") chunks.push("---");
    chunks.push("");
  }
  const footer = metadataFooter(documentData.metadata);
  if (footer) chunks.push("---", "", footer);
  return `${chunks.join("\n").trim()}\n`;
}

function htmlFor(documentData, template = "@page", brand) {
  if (!eta) throw new Error("Les modèles Eta ne sont pas chargés.");
  let sourcesLevel;
  const content = usableContent(documentData, template === "@body").map(block => {
    if (block.type === "heading") {
      if (sourcesLevel && block.level <= sourcesLevel) sourcesLevel = undefined;
      if (/^(sources|références|bibliographie)\b/i.test(block.text.trim())) sourcesLevel = block.level;
    } else if (sourcesLevel) block = { ...block, sourceText: true };
    if (block.type === "image") return { ...block, src: new URL(block.src, document.baseURI).href };
    if (block.type === "heading" && block.icon) return { ...block, icon: new URL(block.icon, document.baseURI).href };
    return block;
  });
  const icon = titleIcon(documentData);
  const data = {
    document: { ...documentData, content },
    header: { ...headerData, brand, title: documentData.title, icon: icon && new URL(icon, document.baseURI).href, category: documentData.category, description: documentData.description },
    footer: { ...footerData, metadata: metadataFooter(documentData.metadata) },
    content,
  };
  return eta.render(template, data);
}

async function loadTemplates() {
  const { Eta } = await import("https://cdn.jsdelivr.net/npm/eta@3.5.0/+esm");
  eta = new Eta({ autoEscape: true });
  const read = async (path) => {
    const response = await fetch(new URL(path, document.baseURI));
    if (!response.ok) throw new Error(`Le fichier ${path} n’a pas pu être chargé (${response.status}).`);
    return response.headers.get("content-type")?.includes("json") ? response.json() : response.text();
  };
  [bodyTemplate, pageTemplate, headerTemplate, footerTemplate, blocksTemplate, headerData, footerData, downloadFormats] = await Promise.all([
    read("templates/body.eta"), read("templates/page.eta?v=5"), read("templates/header.eta?v=3"), read("templates/footer.eta?v=2"), read("templates/blocks.eta?v=12"),
    read("data/header.json"), read("data/footer.json"), read("data/components/downloads.json?v=3"),
  ]);
  eta.loadTemplate("@body", bodyTemplate);
  eta.loadTemplate("@page", pageTemplate);
  eta.loadTemplate("@header", headerTemplate);
  eta.loadTemplate("@footer", footerTemplate);
  eta.loadTemplate("@blocks", blocksTemplate);
}

function blocksAsLines(documentData) {
  const lines = [{ text: documentData.title, style: "title" }];
  if (documentData.description) lines.push({ text: documentData.description, style: "description" }, { text: "", style: "normal" });
  for (const block of usableContent(documentData)) {
    if (block.type === "heading") lines.push({ text: block.text, style: `heading${block.level}` });
    else if (block.type === "paragraph") lines.push({ text: block.text, style: "normal" });
    else if (block.type === "link") lines.push({ text: `${block.text}: ${block.url}`, style: "normal" });
    else if (block.type === "quote") lines.push({ text: `“${block.text}”`, style: "quote" });
    else if (block.type === "code") lines.push({ text: block.text, style: "code" });
    else if (block.type === "list") block.items.forEach((item, index) => lines.push({ text: `${block.ordered ? `${index + 1}.` : "•"}  ${item}`, style: "normal" }));
    else if (block.type === "separator") lines.push({ text: "────────────────────────", style: "separator" });
    lines.push({ text: "", style: "normal" });
  }
  return lines;
}

function xmlEscape(value) {
  return safeText(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]);
}

function wordTable(block) {
  const width = Math.floor(8866 / block.headers.length);
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map(side => `<w:${side} w:val="single" w:sz="4" w:color="AAAAAA"/>`).join("");
  const grid = block.headers.map(() => `<w:gridCol w:w="${width}"/>`).join("");
  function row(cells, header) {
    const contents = cells.map(cell => {
      const lines = cell.split(/\r?\n/).map(line => `<w:t xml:space="preserve">${xmlEscape(line)}</w:t>`).join("<w:br/>");
      return `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${width}"/></w:tcPr><w:p><w:r>${header ? "<w:rPr><w:b/></w:rPr>" : ""}${lines}</w:r></w:p></w:tc>`;
    }).join("");
    return `<w:tr>${header ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${contents}</w:tr>`;
  }
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${row(block.headers, true)}${block.rows.map(cells => row(cells, false)).join("")}</w:tbl>`;
}

function docxFor(documentData, media = new Map(), brand, coverBytes) {
  const paragraphs = [{ text: documentData.title, style: "Title" }];
  const pictures = [...media.values()];
  const coverPicture = coverBytes && { id: pictures.length + 1, width: 1190, height: 1684, bytes: coverBytes, caption: "Konexio", pageBackground: true };
  if (documentData.description) paragraphs.push({ text: documentData.description, style: "Subtitle" });
  const pageSize = '<w:pgSz w:w="11906" w:h="16838"/>';
  const coverMargins = '<w:pgMar w:top="7920" w:right="1520" w:bottom="2520" w:left="1520" w:header="0" w:footer="860" w:gutter="0"/>';
  paragraphs.push({ sectionBreak: true });
  let sourcesLevel;
  for (const block of usableContent(documentData, true)) {
    const source = Boolean(sourcesLevel);
    if (block.type === "heading") {
      if (sourcesLevel && block.level <= sourcesLevel) sourcesLevel = undefined;
      if (/^(sources|références|bibliographie)\b/i.test(block.text.trim())) sourcesLevel = block.level;
      paragraphs.push({ text: block.text, style: `Heading${block.level}` });
    }
    else if (media.has(block)) {
      const picture = media.get(block);
      paragraphs.push({ picture });
      if (picture.caption) paragraphs.push({ text: picture.caption });
    }
    else if (block.type === "callout") paragraphs.push({ text: calloutLabel(block), style: "Heading3" }, { text: block.text });
    else if (block.type === "table") {
      if (block.caption) paragraphs.push({ text: block.caption });
      paragraphs.push(block);
    }
    else if (block.type === "image" && (block.caption || block.alt)) paragraphs.push({ text: block.caption || block.alt });
    else if (block.type === "paragraph") paragraphs.push({ text: block.text, source });
    else if (block.type === "link") paragraphs.push({ text: `${block.text}: ${block.url}`, url: block.url, source });
    else if (block.type === "quote") paragraphs.push({ text: block.text, style: "Quote" });
    else if (block.type === "code") paragraphs.push({ text: block.text, style: "Code" });
    else if (block.type === "list") block.items.forEach((item, index) => paragraphs.push({ text: `${block.ordered ? `${index + 1}.` : "•"}  ${item}`, source }));
    else if (block.type === "separator") paragraphs.push({ text: "────────────────────────" });
  }
  const hyperlinks = [];
  const body = paragraphs.map((paragraph) => {
    if (paragraph.sectionBreak) return `<w:p><w:pPr><w:sectPr>${coverPicture ? '<w:headerReference w:type="default" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="cover"/>' : ""}<w:type w:val="nextPage"/>${pageSize}${coverMargins}</w:sectPr></w:pPr></w:p>`;
    if (paragraph.picture) return wordPicture(paragraph.picture);
    if (paragraph.type === "table") return wordTable(paragraph);
    const cover = ["Title", "Subtitle"].includes(paragraph.style);
    const alignment = cover ? "center" : paragraph.source || paragraph.style ? "left" : "both";
    let spacing = "";
    if (paragraph.style === "Subtitle") spacing = '<w:spacing w:before="560"/>';
    else if (!paragraph.style || paragraph.style === "Quote") {
      spacing = paragraph.source
        ? '<w:spacing w:after="120" w:line="276" w:lineRule="auto"/>'
        : '<w:spacing w:after="240" w:line="336" w:lineRule="auto"/>';
    }
    const style = `<w:pPr>${paragraph.style ? `<w:pStyle w:val="${paragraph.style}"/>` : ""}${spacing}<w:jc w:val="${alignment}"/></w:pPr>`;
    const size = paragraph.source ? 18 : paragraph.style === "Title" ? 68 : paragraph.style === "Subtitle" ? 30 : null;
    const runColor = brand && (cover || paragraph.style?.startsWith("Heading"))
      ? `<w:color w:val="${paragraph.style === "Subtitle" ? brand.red : brand.blue}"/>` : "";
    const color = runColor || size ? `<w:rPr>${runColor}${size ? `<w:sz w:val="${size}"/>` : ""}</w:rPr>` : "";
    const linkStyle = paragraph.url ? `<w:rPr><w:color w:val="333989"/>${size ? `<w:sz w:val="${size}"/>` : ""}<w:u w:val="single"/></w:rPr>` : "";
    let runs = safeText(paragraph.text).split("\n").map((line, index) => `${index ? "<w:r><w:br/></w:r>" : ""}<w:r>${linkStyle || color}<w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r>`).join("");
    if (paragraph.url) {
      const id = "link" + (hyperlinks.length + 1);
      hyperlinks.push({ id, url: paragraph.url });
      runs = `<w:hyperlink xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${id}">${runs}</w:hyperlink>`;
    }
    return `<w:p>${style}${runs}</w:p>`;
  }).join("");
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/>${pageSize}<w:pgMar w:top="2180" w:right="1520" w:bottom="2080" w:left="1520" w:header="860" w:footer="860" w:gutter="0"/><w:pgNumType w:start="1"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos"/><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="65716B"/><w:sz w:val="22"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="23"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="480"/><w:spacing w:before="140" w:after="140"/></w:pPr><w:rPr><w:i/><w:color w:val="35634E"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/></w:rPr></w:style></w:styles>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const footer = metadataFooter(documentData.metadata);
  const wordNamespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const coverFiles = coverPicture ? [
    ["word/header2.xml", `<w:hdr xmlns:w="${wordNamespace}">${wordPicture(coverPicture)}</w:hdr>`],
    ["word/_rels/header2.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="img${coverPicture.id}" Type="${relationships}/image" Target="media/cover.jpg"/></Relationships>`],
    ["word/media/cover.jpg", coverBytes],
  ] : [];
  const headerXml = `<w:hdr xmlns:w="${wordNamespace}"><w:p><w:r><w:rPr><w:b/><w:color w:val="333989"/><w:sz w:val="20"/></w:rPr><w:t>${xmlEscape(documentData.title)}</w:t></w:r></w:p></w:hdr>`;
  const footerXml = `<w:ftr xmlns:w="${wordNamespace}"><w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="8866"/></w:tabs></w:pPr><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>${xmlEscape(footer || brand?.caption || "Médiathèque")}</w:t><w:tab/><w:t xml:space="preserve">Page </w:t></w:r><w:fldSimple w:instr="PAGE"/></w:p></w:ftr>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return storedZip([
    ["[Content_Types].xml", contentTypes.replace("</Types>", '<Default Extension="jpg" ContentType="image/jpeg"/>' +
      (coverPicture ? '<Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : "") +
      '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>')],
    ["_rels/.rels", rootRels],
    ["word/document.xml", documentXml],
    ["word/header1.xml", headerXml],
    ...coverFiles,
    ["word/footer1.xml", footerXml],
    ["word/styles.xml", stylesXml],
    ["word/_rels/document.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="header" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="footer" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
      (coverPicture ? `<Relationship Id="cover" Type="${relationships}/header" Target="header2.xml"/>` : "") +
      hyperlinks.map(({ id, url }) => `<Relationship Id="${id}" Type="${relationships}/hyperlink" Target="${xmlEscape(url)}" TargetMode="External"/>`).join("") +
      pictures.map(m => `<Relationship Id="img${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${m.id}.jpg"/>`).join("") + "</Relationships>"],
    ...pictures.map(m => [`word/media/image${m.id}.jpg`, m.bytes]),
  ]);
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let value = 0; value < 256; value++) {
    let crc = value;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    table[value] = crc >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function storedZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name);
    const bytes = content instanceof Uint8Array ? content : encoder.encode(content);
    const crc = crc32(bytes);
    const local = new Uint8Array(30 + nameBytes.length + bytes.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x0800, true);
    view.setUint16(8, 0, true); view.setUint32(14, crc, true); view.setUint32(18, bytes.length, true); view.setUint32(22, bytes.length, true);
    view.setUint16(26, nameBytes.length, true); view.setUint16(28, 0, true);
    local.set(nameBytes, 30); local.set(bytes, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true); centralView.setUint16(4, 20, true); centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true); centralView.setUint16(10, 0, true); centralView.setUint32(16, crc, true);
    centralView.setUint32(20, bytes.length, true); centralView.setUint32(24, bytes.length, true);
    centralView.setUint16(28, nameBytes.length, true); centralView.setUint32(42, offset, true);
    central.set(nameBytes, 46); centralParts.push(central);
    offset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true); endView.setUint16(8, files.length, true); endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true); endView.setUint32(16, offset, true);
  return new Blob([...localParts, ...centralParts, end], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

function pdfLiteral(value) {
  const win1252 = { "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f };
  let output = "";
  for (const character of safeText(value)) {
    const code = win1252[character] ?? character.codePointAt(0);
    const byte = code <= 255 ? code : 63;
    if (byte === 40 || byte === 41 || byte === 92) output += `\\${String.fromCharCode(byte)}`;
    else if (byte < 32 || byte > 126) output += `\\${byte.toString(8).padStart(3, "0")}`;
    else output += String.fromCharCode(byte);
  }
  return `(${output})`;
}

function wrapText(value, maxLength) {
  const result = [];
  for (const sourceLine of safeText(value).split("\n")) {
    const words = sourceLine.split(/\s+/).filter(Boolean);
    if (!words.length) { result.push(""); continue; }
    let line = "";
    for (const word of words) {
      if (!line) line = word;
      else if ((line + " " + word).length <= maxLength) line += ` ${word}`;
      else { result.push(line); line = word; }
    }
    if (line) result.push(line);
  }
  return result;
}

function pdfFor(documentData, media = new Map(), brand) {
  const margin = 76;
  const top = 842 - margin - 54;
  const bottom = margin + 28;
  const contentWidth = 595 - 2 * margin;
  const measure = document.createElement("canvas").getContext("2d");
  const pages = [];
  const pageLinks = [];
  let links = [];
  let commands = [];
  let y = top;
  const beginPage = () => { commands = []; links = []; y = top; };
  const logo = brand && Array.from(brand.bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const finishPage = () => {
    const cover = pages.length === 0;
    const decoration = brand ? [
      "q 0.90 0.15 0.31 rg 0 842 m 42 842 l 28 803 l 0 798 l h f Q",
      "q 0.96 0.61 0.11 rg 555 842 m 595 842 l 595 802 l h f Q",
      `q 68 0 0 27 459 803 cm\nBI /W ${brand.width} /H ${brand.height} /BPC 8 /CS /RGB /F [/AHx /DCT] ID\n${logo}>\nEI Q`
    ] : [];
    const running = cover ? [] : [
      `q 0.8 G 0.5 w ${margin} 760 m ${margin + contentWidth} 760 l S ${margin} 60 m ${margin + contentWidth} 60 l S Q`,
      `BT /F2 10 Tf ${margin} 773 Td ${pdfLiteral(runningTitle)} Tj ET`,
      `BT /F1 9 Tf ${margin} 43 Td ${pdfLiteral(metadataFooter(documentData.metadata) || brand?.caption || "Médiathèque")} Tj ET`,
      `BT /F1 9 Tf ${margin + contentWidth - 46} 43 Td ${pdfLiteral("Page " + pages.length)} Tj ET`
    ];
    const coverColors = cover ? [
      "q 0.96 0.96 0.99 rg 0 0 595 842 re f Q",
      "q 0.90 0.15 0.31 rg 0 842 m 188 842 l 149 686 l 0 660 l h f Q",
      "q 0.96 0.61 0.11 rg 395 842 m 595 842 l 595 744 l 554 703 l h f Q",
      "q 0.20 0.224 0.537 rg 0 0 m 595 0 l 595 74 l 0 126 l h f Q"
    ] : [];
    const coverLogo = brand ? ["q 260 0 0 103.4 167.5 505 cm /CoverLogo Do Q"] : [];
    pages.push([...coverColors, ...(cover ? coverLogo : decoration), ...running, ...commands].join("\n"));
    pageLinks.push(links);
  };
  measure.font = "bold 10px Arial";
  const fullTitle = safeText(documentData.title).replace(/\s+/g, " ").trim();
  let runningTitle = fullTitle;
  while (measure.measureText(runningTitle + "…").width > contentWidth) runningTitle = runningTitle.slice(0, -1);
  if (runningTitle !== fullTitle) runningTitle += "…";
  const writeLine = (text, style, url) => {
    const sizes = { title: 34, subtitle: 15, description: 11, heading1: 18, heading2: 15, heading3: 12, normal: 11, quote: 11, code: 9, separator: 9, source: 9 };
    const fonts = { title: "F2", subtitle: "F1", description: "F3", heading1: "F2", heading2: "F2", heading3: "F2", normal: "F1", quote: "F3", code: "F4", separator: "F1" };
    const size = sizes[style] || 11;
    const font = fonts[style] || "F1";
    measure.font = `${font === "F2" ? "bold " : font === "F3" ? "italic " : ""}${size}px ${font === "F4" ? "Courier New" : "Arial"}`;
    const widthOf = line => measure.measureText(line).width;
    const justify = !url && ["normal", "description", "quote"].includes(style);
    const wrapped = [];
    for (const paragraph of safeText(text).split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const next = line ? line + " " + word : word;
        if (widthOf(next) <= contentWidth) {
          line = next;
          continue;
        }
        if (line) wrapped.push({ line, justify });
        line = "";
        for (const character of word) {
          if (widthOf(line + character) > contentWidth) {
            wrapped.push({ line, justify: false });
            line = "";
          }
          line += character;
        }
      }
      wrapped.push({ line, justify: false });
    }
    if (["title", "heading1", "heading2", "heading3"].includes(style)) y -= style === "title" ? 8 : 7;
    if (style === "title") y = 421 + (wrapped.length - 1) * size * 0.75 - size * 0.35;
    for (const row of wrapped) {
      if (y - size * 0.25 < bottom) { finishPage(); beginPage(); }
      const color = brand && (style === "title" || style.startsWith("heading")) ? "0.20 0.224 0.537 rg " : "";
      const gaps = row.line.split(" ").length - 1;
      const spacing = row.justify && gaps ? Math.max(0, (contentWidth - widthOf(row.line)) / gaps) : 0;
      const x = style === "title" || style === "subtitle"
        ? margin + (contentWidth - widthOf(row.line)) / 2 : margin;
      commands.push(`q ${color}BT /${font} ${size} Tf ${spacing.toFixed(4)} Tw ${x} ${y} Td ${pdfLiteral(row.line)} Tj ET Q`);
      if (url && row.line) links.push({ url, rect: [x, y - size * .25, x + Math.min(contentWidth, widthOf(row.line)), y + size] });
      y -= Math.max(14, size * 1.5);
    }
    y -= style === "normal" || style === "description" ? 5 : 8;
  };

  function writeTable(table) {
    if (table.caption) writeLine(table.caption, "heading3");
    // A4 portrait: split very wide tables into bands to keep the text readable.
    for (let start = 0; start < table.headers.length; start += 6) {
      const columns = Math.min(6, table.headers.length - start);
      const width = contentWidth / columns;
      const maxChars = Math.floor((width - 8) / 5.4); // 9 pt Courier
      function cellLines(row) {
        return row.slice(start, start + columns).map(cell =>
          wrapText(cell, maxChars).flatMap(line => line.match(new RegExp(`.{1,${maxChars}}`, "gu")) || [""])
        );
      }
      const header = cellLines(table.headers);
      function draw(lines, offset, count, isHeader) {
        const height = count * 12 + 6;
        lines.forEach((cell, column) => {
          const x = margin + column * width;
          const rect = `${x} ${y - height} ${width} ${height} re`;
          if (isHeader) commands.push(`q 0.92 g ${rect} f Q`);
          commands.push(`q 0.7 G 0.5 w ${rect} S Q`);
          cell.slice(offset, offset + count).forEach((line, i) =>
            commands.push(`BT /F4 9 Tf ${x + 4} ${y - 12 - i * 12} Td ${pdfLiteral(line)} Tj ET`)
          );
        });
        y -= height;
      }
      const headerHeight = Math.max(...header.map(cell => cell.length));
      function writeRow(lines, isHeader) {
        const length = Math.max(...lines.map(cell => cell.length));
        for (let offset = 0; offset < length;) {
          if (y - bottom < 18) {
            finishPage();
            beginPage();
            if (!isHeader && headerHeight * 12 + 24 <= top - bottom) draw(header, 0, headerHeight, true);
          }
          const count = Math.min(length - offset, Math.floor((y - bottom - 6) / 12));
          draw(lines, offset, count, isHeader);
          offset += count;
        }
      }
      writeRow(header, true);
      for (const row of table.rows) writeRow(cellLines(row), false);
      y -= 8;
    }
  }

  writeLine(documentData.title, "title");
  if (documentData.description) {
    y -= 18;
    writeLine(documentData.description, "subtitle");
  }
  finishPage();
  beginPage();
  let sourcesLevel;
  for (const block of usableContent(documentData, true)) {
    const textStyle = sourcesLevel ? "source" : "normal";
    if (block.type === "heading") {
      if (sourcesLevel && block.level <= sourcesLevel) sourcesLevel = undefined;
      if (/^(sources|références|bibliographie)\b/i.test(block.text.trim())) sourcesLevel = block.level;
      writeLine(block.text, `heading${block.level}`);
    }
    else if (media.has(block)) {
      const picture = media.get(block);
      const scale = Math.min(contentWidth / picture.width, (top - bottom - 32) / picture.height);
      const w = picture.width * scale, h = picture.height * scale;
      const x = margin + (contentWidth - w) / 2;
      if (y - h < bottom + 32) { finishPage(); beginPage(); }
      y -= h;
      const hex = Array.from(picture.bytes, byte => byte.toString(16).padStart(2, "0")).join("");
      commands.push(`q ${w} 0 0 ${h} ${x} ${y} cm\nBI /W ${picture.width} /H ${picture.height} /BPC 8 /CS /RGB /F [/AHx /DCT] ID\n${hex}>\nEI Q`);
      y -= 16;
      if (picture.caption) writeLine(picture.caption, "description");
    }
    else if (block.type === "callout") {
      writeLine(calloutLabel(block), "heading3");
      writeLine(block.text, "normal");
    }
    else if (block.type === "table") writeTable(block);
    else if (block.type === "image" && (block.caption || block.alt)) writeLine(block.caption || block.alt, "normal");
    else if (block.type === "paragraph") writeLine(block.text, textStyle);
    else if (block.type === "link") writeLine(`${block.text}: ${block.url}`, textStyle, block.url);
    else if (block.type === "quote") writeLine(`“${block.text}”`, "quote");
    else if (block.type === "code") writeLine(block.text, "code");
    else if (block.type === "list") block.items.forEach((item, index) => writeLine(`${block.ordered ? `${index + 1}.` : "•"}  ${item}`, textStyle));
    else if (block.type === "separator") writeLine("────────────────────────", "separator");
    y -= 5;
  }
  if (commands.length) finishPage();

  const objects = [];
  const setObject = (number, content) => { objects[number] = content; };
  setObject(1, "<< /Type /Catalog /Pages 2 0 R >>");
  setObject(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  setObject(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  setObject(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>");
  setObject(6, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  const pageRefs = [];
  const logoObject = 7 + pages.length * 2;
  if (brand) {
    const stream = logo + ">";
    setObject(logoObject, `<< /Type /XObject /Subtype /Image /Width ${brand.width} /Height ${brand.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Mask [240 255 240 255 240 255] /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let annotationId = logoObject + Number(Boolean(brand));
  pages.forEach((content, index) => {
    const pageObject = 7 + index * 2;
    const streamObject = pageObject + 1;
    pageRefs.push(`${pageObject} 0 R`);
    const resources = index === 0 && brand ? ` /XObject << /CoverLogo ${logoObject} 0 R >>` : "";
    const annotations = pageLinks[index].map(({ url, rect }) => {
      const id = annotationId++;
      setObject(id, `<< /Type /Annot /Subtype /Link /Rect [${rect.join(" ")}] /Border [0 0 0] /A << /S /URI /URI ${pdfLiteral(new URL(url).href)} >> >>`);
      return `${id} 0 R`;
    });
    setObject(pageObject, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >>${resources} >> /Contents ${streamObject} 0 R${annotations.length ? " /Annots [" + annotations.join(" ") + "]" : ""} >>`);
    setObject(streamObject, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  setObject(2, `<< /Type /Pages /Kids [${pageRefs.join(" ")}] /Count ${pages.length} >>`);

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let number = 1; number < objects.length; number++) {
    offsets[number] = pdf.length;
    pdf += `${number} 0 obj\n${objects[number]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let number = 1; number < objects.length; number++) pdf += `${String(offsets[number]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Blob([new TextEncoder().encode(pdf)], { type: "application/pdf" });
}

async function pngFor(documentData) {
  const base = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/";
  const pdfjs = await import(base + "build/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = base + "build/pdf.worker.min.mjs";
  const brand = await loadKonexioBrand();
  const pdf = pdfFor(documentData, await embeddedMedia(documentData), brand);
  const task = pdfjs.getDocument({
    data: new Uint8Array(await pdf.arrayBuffer()),
    standardFontDataUrl: base + "standard_fonts/",
  });
  const canvas = document.createElement("canvas");
  const tile = document.createElement("canvas");
  try {
    const file = await task.promise;
    const first = await file.getPage(1);
    const paper = first.getViewport({ scale: 1 });
    const scale = Math.min(2, 16000 / (paper.height * file.numPages),
      Math.sqrt(16000000 / (paper.width * paper.height * file.numPages)));
    const width = Math.max(1, Math.floor(paper.width * scale));
    const height = Math.max(1, Math.floor(paper.height * scale));
    canvas.width = tile.width = width;
    tile.height = height;
    canvas.height = height * file.numPages;
    const output = canvas.getContext("2d", { alpha: false });
    const context = tile.getContext("2d", { alpha: false });
    for (let number = 1; number <= file.numPages; number++) {
      const page = number === 1 ? first : await file.getPage(number);
      const viewport = page.getViewport({ scale: Math.min(width / paper.width, height / paper.height) });
      await page.render({ canvasContext: context, viewport, background: "#ffffff" }).promise;
      output.drawImage(tile, 0, (number - 1) * height);
      page.cleanup();
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob?.size) throw new Error("Impossible de créer l’image du support.");
    return blob;
  } finally {
    canvas.width = tile.width = 0;
    await task.destroy();
  }
}

async function blobFor(documentData, format) {
  if (format === "pptx") return powerpointFor(documentData);
  if (format === "html") {
    const content = [];
    for (const block of documentData.content) {
      if (block.type === "chart" || block.type === "diagram") {
        const image = await visualImage(block);
        content.push({ type: "image", src: image.src, alt: block.title, caption: block.title });
      } else content.push(block);
    }
    documentData = { ...documentData, content };
  }
  if (format === "png") return pngFor(documentData);
  if (format === "md") return new Blob([`![Konexio](<${new URL(konexio.logo, document.baseURI).href}>)\n\n`, markdownFor(documentData)], { type: "text/markdown;charset=utf-8" });
  const brand = await loadKonexioBrand();
  if (format === "html") return new Blob([htmlFor(documentData, "@page", brand)], { type: "text/html;charset=utf-8" });
  if (format === "pdf") return pdfFor(documentData, await embeddedMedia(documentData), brand);
  if (format === "docx") return docxFor(documentData, await embeddedMedia(documentData), brand, await wordCover(brand));
  throw new Error("Format non reconnu.");
}

function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

document.addEventListener("alpine:init", () => {
  window.Alpine.data("library", () => ({
    catalog: [],
    ready: false,
    query: "",
    category: "all",
    selectedDocument: null,
    previewHtml: "",
    lastPreviewTrigger: null,
    status: "Chargement du catalogue…",
    hasError: false,
    busyFormat: null,
    formats: [],

    get categories() {
      return [...new Set(this.catalog.map((item) => item.category).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, "fr"));
    },

    get visibleDocuments() {
      const query = this.query.trim().toLocaleLowerCase("fr");
      return this.catalog.filter((item) => {
        const searchable = `${item.title} ${item.description} ${item.category}`.toLocaleLowerCase("fr");
        return searchable.includes(query) && (this.category === "all" || item.category === this.category);
      });
    },

    setStatus(message, isError = false) {
      this.status = message;
      this.hasError = isError;
    },

    async init() {
      try {
        const response = await fetch(new URL("catalog.json", document.baseURI));
        if (!response.ok) throw new Error(`Le catalogue n’a pas pu être chargé (${response.status}).`);
        const entries = await response.json();
        if (!Array.isArray(entries)) throw new Error("Le catalogue JSON est invalide.");
        await loadTemplates();
        this.catalog = entries;
        this.formats = downloadFormats;
        this.ready = true;
        this.setStatus(entries.length ? "Choisissez une ressource pour afficher son aperçu." : "Le catalogue est prêt pour vos premiers documents JSON.");
      } catch (error) {
        this.ready = true;
        this.setStatus(error instanceof Error ? error.message : "Vérifiez votre connexion puis actualisez la page.", true);
      }
    },

    async openPreview(item, trigger) {
      this.lastPreviewTrigger = trigger;
      this.setStatus(`Ouverture de l’aperçu : ${item.title}…`);
      try {
        const documentData = await loadDocument(item);
        this.previewHtml = htmlFor(documentData, "@body", {
          ...konexio,
          data: new URL(konexio.logo, document.baseURI).href,
        });
        this.selectedDocument = item;
        this.setStatus(`Aperçu HTML affiché : ${item.title}`);
        this.$nextTick(() => document.querySelector(".back-button")?.focus({ preventScroll: true }));
        window.scrollTo({ top: 0, behavior: "smooth" });
      } catch (error) {
        this.setStatus(error instanceof Error ? error.message : "L’aperçu HTML n’a pas pu être chargé.", true);
      }
    },

    closePreview() {
      this.selectedDocument = null;
      this.previewHtml = "";
      this.setStatus("Catalogue des ressources.");
      this.$nextTick(() => {
        if (this.lastPreviewTrigger?.isConnected) this.lastPreviewTrigger.focus();
      });
    },

    async download(item, format) {
      if (!item || this.busyFormat) return;
      this.busyFormat = format;
      const label = this.formats.find(entry => entry.id === format).name;
      this.setStatus(`Création du fichier ${label} : ${item.title}…`);
      try {
        const documentData = await loadDocument(item);
        const blob = await blobFor(documentData, format);
        const filename = safeText(item.filename || item.id.split("/").pop()).replace(/[^\p{L}\p{N}._-]+/gu, "-");
        downloadBlob(blob, `${filename}.${format}`);
        this.setStatus(`Fichier ${label} prêt : ${filename}.${format}`);
      } catch (error) {
        this.setStatus(error instanceof Error ? error.message : "La création du fichier a échoué.", true);
      } finally {
        this.busyFormat = null;
      }
    },
  }));
});


