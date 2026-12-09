let powerpointLibrary;

async function centerPowerpointTables(blob) {
  const zip = await window.JSZip.loadAsync(await blob.arrayBuffer());
  const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const presentation = "http://schemas.openxmlformats.org/presentationml/2006/main";
  const parser = new DOMParser();
  for (const [path, entry] of Object.entries(zip.files)) {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(path)) continue;
    const xml = parser.parseFromString(await entry.async("text"), "application/xml");
    let updated = false;
    for (const frame of xml.getElementsByTagNameNS(presentation, "graphicFrame")) {
      const table = frame.getElementsByTagNameNS(drawing, "tbl")[0];
      if (!table) continue;
      const offset = frame.getElementsByTagNameNS(drawing, "off")[0];
      const height = Array.from(table.getElementsByTagNameNS(drawing, "tr"))
        .reduce((sum, row) => sum + Number(row.getAttribute("h")), 0);
      offset.setAttribute("y", Math.round(2 * 914400 + Math.max(0, (4.75 * 914400 - height) / 2)));
      updated = true;
    }
    if (updated) zip.file(path, new XMLSerializer().serializeToString(xml));
  }
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: blob.type });
}

function isPptxProcessDiagram(block) {
  return block?.type === "diagram" && block.nodes?.length === 4
    && block.nodes.every(node => node.description && node.marker)
    && block.edges?.length === 3 && block.nodes.slice(0, -1).every((node, index) =>
      block.edges.some(edge => edge.from === node.id && edge.to === block.nodes[index + 1].id));
}

function addPptxProcessDiagram(page, diagram, deck) {
  const x = 1.7;
  const width = 9.93;
  const gap = .05;
  const stageWidth = (width - gap * 3) / 3.04;
  const step = stageWidth * .68 + gap;
  const y = 2.44;
  const height = 2.38;
  const palette = [
    { fill: "333989" },
    { fill: "E6264E" },
    { fill: "168D94" },
    { fill: "6F4694" },
  ];
  diagram.nodes.forEach((node, index) => {
    const stageX = x + index * step;
    const colors = palette[index];
    const points = [
      [stageX, y],
      [stageX + stageWidth * .68, y],
      [stageX + stageWidth, y + height / 2],
      [stageX + stageWidth * .68, y + height],
      [stageX, y + height],
      [stageX + stageWidth * .32, y + height / 2],
      [stageX, y],
    ];
    for (let point = 0; point < points.length - 1; point++) {
      const [[x1, y1], [x2, y2]] = [points[point], points[point + 1]];
      const left = Math.min(x1, x2);
      const top = Math.min(y1, y2);
      const lineShape = (x2 - x1) * (y2 - y1) < 0 ? deck.ShapeType.lineInv : deck.ShapeType.line;
      page.addShape(lineShape, {
        x: left, y: top, w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
        line: { color: colors.fill, width: 3.2 },
      });
    }
    const stageCenter = stageX + stageWidth * .66;
    const labelWidth = step - gap;
    page.addText(node.label, {
      x: stageCenter - labelWidth / 2, y: 1.99, w: labelWidth, h: .36, margin: 0,
      align: "center", valign: "mid", fontSize: 17, bold: true, color: colors.fill, fit: "shrink",
    });
    page.addShape(deck.ShapeType.roundRect, {
      x: stageCenter - .76, y: y + .92, w: 1.52, h: .52,
      fill: { color: "FFFFFF" }, line: { color: colors.fill, width: 1.2 },
    });
    page.addText(node.marker, {
      x: stageCenter - .69, y: y + .97, w: 1.38, h: .42, margin: 0,
      align: "center", valign: "mid", fontSize: 18, bold: true, color: colors.fill,
      underline: true, hyperlink: { url: node.url }, fit: "shrink",
    });
    page.addText(node.description, {
      x: stageCenter - labelWidth / 2, y: 5.02, w: labelWidth, h: 1.22, margin: .03,
      align: "center", valign: "top", fontSize: 13.5, color: "30343B", fit: "shrink",
    });
  });
}

async function powerpointFor(documentData) {
  powerpointLibrary ??= loadChartScript("https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js")
    .catch(error => {
      powerpointLibrary = null;
      throw new Error("Impossible de charger le générateur PowerPoint.", { cause: error });
    });
  await powerpointLibrary;
  const deck = new window.PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  const slideWidth = 40 / 3;
  deck.title = documentData.title;
  const footer = metadataFooter(documentData.metadata);
  deck.defineSlideMaster({
    title: "Konexio",
    objects: footer ? [{ text: { text: footer, options: { x: .65, y: 7.19, w: 12, h: .22, fontSize: 9, color: "333989", fit: "shrink" } } }] : [],
  });
  const customSlides = documentData.pptx?.slides;
  const media = await embeddedMedia(customSlides
    ? { content: customSlides.flatMap(page => page.content).filter(block => !isPptxProcessDiagram(block)) }
    : documentData);
  const brand = await loadKonexioBrand();
  const bodyFontSize = 22;
  const sources = [];
  let sourcesLevel;
  let headings = [];
  const imageData = bytes => "image/jpeg;base64," + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));

  function slide(heading) {
    const page = deck.addSlide({ masterName: "Konexio" });
    page.background = { color: "FFFFFF" };
    const accent = { y: 0, w: 1.15, h: .14, line: { transparency: 100 } };
    page.addShape(deck.ShapeType.rect, { ...accent, x: 0, fill: { color: brand.red } });
    page.addShape(deck.ShapeType.rect, { ...accent, x: slideWidth - accent.w, fill: { color: brand.orange } });
    page.addImage({ data: brand.data, x: 11.1, y: .32, w: 1.25, h: .5, altText: "Konexio" });
    if (heading) page.addText(heading, { x: 1.7, y: .85, w: 9.93, h: 1.05, margin: 0,
      align: "right", valign: "bottom", fontSize: 22, fit: "shrink", color: brand.blue, bold: true });
    return page;
  }

  let pendingText = [];
  let sectionSlide;
  function flushText() {
    if (!pendingText.length) return;
    (sectionSlide || slide(headings.map(heading => heading.text).join("\n"))).addText(pendingText.join("\n\n"), {
      x: 1.7, y: 2, w: 9.93, h: 3.95, margin: 0, align: "justify",
      valign: "mid", fontSize: bodyFontSize, color: "173549", fit: "shrink"
    });
    pendingText = [];
  }
  function appendText(text) {
    pendingText.push(text);
  }

  const cover = deck.addSlide();
  cover.background = { data: imageData(await wordCover(brand, true)) };
  cover.addText(documentData.title, { x: 1.6, y: 2.85, w: 10.13, h: 1.65, align: "center",
    valign: "mid", fontSize: 38, fit: "shrink", bold: true, color: brand.blue });
  if (documentData.description) cover.addText(documentData.description, {
    x: 2, y: 4.85, w: 9.33, h: 1.1, align: "center", fontSize: 18, fit: "shrink", color: brand.blue,
  });
  if (customSlides) {
    for (const entry of customSlides) {
      const page = slide(entry.title);
      const visuals = entry.content.filter(block => media.has(block) || isPptxProcessDiagram(block));
      const linkBlocks = entry.content.filter(block => block.type === "link");
      const textBlocks = entry.content.filter(block => !media.has(block)
        && !isPptxProcessDiagram(block) && block.type !== "link");
      const hasBoth = visuals.length && textBlocks.length;
      const linksOnly = linkBlocks.length && !visuals.length && !textBlocks.length;
      const bodyHeight = linkBlocks.length && !linksOnly ? 4 : 4.75;
      const text = textBlocks.map((block, index) => {
        const options = { breakLine: index < textBlocks.length - 1 };
        if (block.type === "callout") options.bold = true;
        const value = block.type === "list"
          ? block.items.map((item, i) => (block.ordered ? (i + 1) + ". " : "• ") + item).join("\n")
          : block.type === "callout" ? calloutLabel(block) + " — " + block.text : block.text;
        return { text: value, options };
      });
      if (text.length) page.addText(text, {
        x: 1.7, y: 2, w: hasBoth ? 4 : 9.93, h: bodyHeight, margin: 0,
        align: "justify", valign: "mid", fontSize: hasBoth ? 18 : bodyFontSize, fit: "shrink", paraSpaceAfter: 8,
      });
      const visualX = hasBoth ? 6.05 : 1.7;
      const visualWidth = hasBoth ? 5.58 : 9.93;
      const rowHeight = bodyHeight / visuals.length;
      visuals.forEach((block, i) => {
        if (isPptxProcessDiagram(block)) {
          addPptxProcessDiagram(page, block, deck);
          return;
        }
        const { width, height, bytes, caption } = media.get(block);
        const scale = Math.min(visualWidth / width, rowHeight * .95 / height);
        page.addImage({ data: imageData(bytes), x: visualX + (visualWidth - width * scale) / 2,
          y: 2 + i * rowHeight + (rowHeight - height * scale) / 2,
          w: width * scale, h: height * scale, altText: block.alt || caption });
      });
      if (linkBlocks.length) {
        const y = linksOnly ? 2 : 2 + bodyHeight;
        const height = (6.75 - y) / linkBlocks.length;
        linkBlocks.forEach((block, index) => page.addText(block.text, {
          x: 1.7, y: y + index * height, w: 9.93, h: height, margin: 0,
          align: "left", valign: "mid", fontSize: Math.min(15, height * 28),
          color: brand.blue, underline: true, hyperlink: { url: block.url }, fit: "shrink"
        }));
      }
    }
    return deck.write({ outputType: "blob", compression: true });
  }
  for (const block of usableContent(documentData, true)) {
    if (block.type === "heading") {
      if (sourcesLevel && block.level <= sourcesLevel) sourcesLevel = undefined;
      if (/^(sources|références|bibliographie)\b/i.test(block.text.trim())) {
        flushText();
        sourcesLevel = block.level;
        sectionSlide = undefined;
        continue;
      }
      headings = headings.filter(heading => heading.level < block.level);
      headings.push(block);
      if (block.level === 2) {
        flushText();
        sectionSlide = slide(block.text);
      } else if (block.level > 2) {
        appendText(block.text);
      }
      continue;
    }
    if (block.type === "paragraph" && block.pptx === false) continue;
    if (sourcesLevel && !media.has(block) && block.type !== "table") {
      if (block.type === "link") sources.push({ text: block.text, url: block.url });
      else if (block.type === "list") sources.push(...block.items);
      else if (block.text) sources.push(block.text);
      continue;
    }
    if (media.has(block)) {
      flushText();
      const { width, height, bytes, caption } = media.get(block);
      if (sectionSlide) {
        const scale = Math.min(2.8 / width, .75 / height);
        sectionSlide.addImage({ data: imageData(bytes), x: 9.3 + (2.8 - width * scale) / 2,
          y: 5.95 + (.75 - height * scale) / 2, w: width * scale, h: height * scale, altText: block.alt || caption });
      } else {
        const scale = Math.min(9.93 / width, 4.75 / height);
        slide(caption || headings.at(-1)?.text).addImage({ data: imageData(bytes), x: (13.333 - width * scale) / 2,
          y: 2 + (4.75 - height * scale) / 2, w: width * scale, h: height * scale, altText: block.alt || caption });
      }
    } else if (block.type === "table") {
      flushText();
      slide(block.caption || headings.at(-1)?.text).addTable([
        block.headers.map(text => ({ text, options: { bold: true, fill: { color: "DCEEF6" } } })),
        ...block.rows
      ], { x: 1.7, y: 2, w: 9.93, fontSize: 13, border: { color: "C3D0D8", pt: .6 },
        slideMargin: [.5, .5, .75, .5], autoPage: true, autoPageRepeatHeader: true, autoPageSlideStartY: 2 });
    } else if (block.type === "list") {
      appendText(block.items.map((item, index) => (block.ordered ? (index + 1) + ". " : "• ") + item).join("\n"));
    } else if (block.type === "callout") {
      appendText(calloutLabel(block) + " — " + block.text);
    } else if (block.type === "link") {
      sources.push({ text: block.text, url: block.url });
    } else if (block.text?.trim()) {
      appendText(block.text);
    }
  }
  flushText();
  if (sources.length) {
    const sourcePage = slide("Sources");
    const sourceRowHeight = 4.75 / sources.length;
    sources.forEach((source, index) => {
      const sourceText = typeof source === "string" ? source : source.text;
      sourcePage.addText(sourceText, {
        x: 1.7, y: 2 + index * sourceRowHeight, w: 9.93, h: sourceRowHeight,
        margin: 0, align: "left", valign: "mid", fontSize: Math.min(15, sourceRowHeight * 28),
        color: typeof source === "string" ? "173549" : brand.blue,
        underline: typeof source === "string" ? false : true,
        hyperlink: typeof source === "string" ? undefined : { url: source.url }, fit: "shrink"
      });
    });
  }
  const blob = await deck.write({ outputType: "blob", compression: true });
  return documentData.content.some(block => block.type === "table") ? centerPowerpointTables(blob) : blob;
}
