let chartLibraries;

function loadChartScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error("Chargement de Vega-Lite impossible.")); };
    script.src = url;
    document.head.append(script);
  });
}

async function chartCanvas(container, spec) {
  chartLibraries ??= loadChartScript("https://cdn.jsdelivr.net/npm/vega@5.33.0/build/vega.min.js")
    .then(() => loadChartScript("https://cdn.jsdelivr.net/npm/vega-lite@5.23.0/build/vega-lite.min.js"))
    .catch(error => { chartLibraries = null; throw error; });
  await chartLibraries;
  const compiled = window.vegaLite.compile(spec).spec;
  const view = new window.vega.View(window.vega.parse(compiled), { renderer: "none" });
  try {
    view.initialize(container);
    await view.runAsync();
    return await view.toCanvas(2);
  } finally {
    view.finalize();
  }
}

document.addEventListener("alpine:init", () => {
  Alpine.data("vegaChart", () => ({
    async init() {
      const host = this.$el;
      try {
        await this.$nextTick();
        const canvas = await chartCanvas(host, JSON.parse(host.dataset.spec));
        canvas.style.cssText = "display:block;max-width:100%;height:auto;width:" + canvas.width / 2 + "px";
        host.replaceChildren(canvas);
      } catch {
        host.textContent = "Impossible d’afficher ce graphique.";
      }
    }
  }));
});

async function visualImage(block) {
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-10000px;top:0;width:720px;height:420px";
  document.body.append(host);
  let graph;
  try {
    let src;
    if (block.type === "diagram") {
      graph = await renderDiagram(host, block);
      src = graph.png(diagramPngOptions());
    } else if (block.type === "chart") {
      src = (await chartCanvas(host, block.spec)).toDataURL("image/png");
    } else {
      src = new URL(block.src, document.baseURI).href;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = src;
    await image.decode();
    return image;
  } catch (error) {
    throw new Error("Visuel inaccessible : " + (block.title || block.src) + ". " + (error.message || ""));
  } finally {
    graph?.destroy();
    host.remove();
  }
}

async function embeddedMedia(doc) {
  const media = new Map();
  for (const block of doc.content) {
    if (!["chart", "diagram", "image"].includes(block.type)) continue;
    const image = await visualImage(block);
    const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.93));
    media.set(block, { id: media.size + 1, width: canvas.width, height: canvas.height,
      bytes: new Uint8Array(await blob.arrayBuffer()), caption: block.title || block.caption || block.alt || "" });
  }
  return media;
}

async function wordCover(brand, wide = false) {
  const image = new Image();
  image.src = brand.data;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = wide ? 1600 : 1190;
  canvas.height = wide ? 900 : 1684;
  const ctx = canvas.getContext("2d");
  ctx.scale(canvas.width / 595, canvas.height / 842);
  ctx.fillStyle = "#F5F5FC";
  ctx.fillRect(0, 0, 595, 842);
  const polygon = (color, points) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fill();
  };
  polygon("#" + brand.red, [[0, 0], [188, 0], [149, 156], [0, 182]]);
  polygon("#" + brand.orange, [[395, 0], [595, 0], [595, 98], [554, 139]]);
  polygon("#" + brand.blue, [[0, 842], [595, 842], [595, 768], [0, 716]]);
  ctx.globalCompositeOperation = "multiply";
  if (wide) ctx.drawImage(image, 224, 167, 147, 104);
  else ctx.drawImage(image, 167.5, 233.6, 260, 103.4);
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .95));
  return new Uint8Array(await jpeg.arrayBuffer());
}

function wordPicture({ id, width, height, caption, pageBackground, maxWidth = 5629910, alignment = "center", linkId }) {
  const scale = Math.min(maxWidth / width, 8400000 / height);
  const pictureWidth = pageBackground ? 7560000 : Math.round(width * scale);
  const pictureHeight = pageBackground ? 10692000 : Math.round(height * scale);
  const size = `cx="${pictureWidth}" cy="${pictureHeight}"`;
  const frame = pageBackground ? "anchor" : "inline";
  const anchor = pageBackground ? ' simplePos="0" relativeHeight="0" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"' : "";
  const position = pageBackground ? '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>' : "";
  const link = linkId ? `<a:hlinkClick xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" r:id="${linkId}"/>` : "";
  const topBorder = linkId ? '<w:keepNext/><w:pBdr><w:top w:val="single" w:sz="24" w:space="10" w:color="E6264E"/></w:pBdr>' : "";
  return `<w:p><w:pPr>${topBorder}<w:jc w:val="${alignment}"/></w:pPr><w:r><w:drawing><wp:${frame} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"${anchor}>
    ${position}<wp:extent ${size}/>${pageBackground ? "<wp:wrapNone/>" : ""}<wp:docPr id="${id}" name="Visuel ${id}" descr="${xmlEscape(caption)}">${link}</wp:docPr>
    <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
    <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="image${id}.jpg"/><pic:cNvPicPr/></pic:nvPicPr>
    <pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="img${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
    <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>
    </a:graphicData></a:graphic></wp:${frame}></w:drawing></w:r></w:p>`;
}
