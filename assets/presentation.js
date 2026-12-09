let revealLibrary;

function loadReveal() {
  const base = "https://cdn.jsdelivr.net/npm/reveal.js@5.2.1/dist/";
  revealLibrary ??= Promise.all([
    import(base + "reveal.esm.js"),
    new Promise((resolve, reject) => {
      const style = document.createElement("link");
      style.rel = "stylesheet";
      style.href = base + "reveal.css";
      style.onload = resolve;
      style.onerror = () => {
        style.remove();
        reject(new Error("Impossible de charger les styles de la présentation."));
      };
      document.head.append(style);
    }),
  ]).then(([module]) => module.default).catch(error => {
    revealLibrary = null;
    throw error;
  });
  return revealLibrary;
}

function arrowStepColor(index, count) {
  const stops = konexio.processColors.map(hex => hex.match(/../g).map(channel => parseInt(channel, 16)));
  const position = count > 1 ? 3 * index / (count - 1) : 0;
  const start = Math.min(2, Math.floor(position));
  const rgb = stops[start].map((channel, i) => Math.round(
    channel + (stops[start + 1][i] - channel) * (position - start)
  ));
  return `rgb(${rgb.join(", ")})`;
}

function linkArrowText(container) {
  const document = container.ownerDocument;
  const addresses = /(?<![\p{L}\p{N}@._-])(?:https?:\/\/[^\s<>"«»“”]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:[/?#][^\s<>"«»“”]*)?)/giu;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement.closest("a")) texts.push(walker.currentNode);
  }
  for (const node of texts) {
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const match of node.data.matchAll(addresses)) {
      const label = match[0].replace(/[.,;:!?)}\]]+$/, "");
      const target = /^https?:\/\//i.test(label) ? label : "https://" + label;
      if (!URL.canParse(target)) continue;
      const url = new URL(target);
      if (!url.hostname.includes(".") && url.hostname !== "localhost") continue;
      const link = document.createElement("a");
      link.href = url.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = label;
      fragment.append(node.data.slice(offset, match.index), link);
      offset = match.index + label.length;
    }
    if (offset) {
      fragment.append(node.data.slice(offset));
      node.replaceWith(fragment);
    }
  }
}

function previewListSlides(doc) {
  const preview = new DOMParser().parseFromString(htmlFor(doc, "@body"), "text/html");
  const article = preview.querySelector(".document-content");
  let heading = "";
  let subheading = "";
  const sections = [];
  for (const element of article?.children || []) {
    if (element.matches("h1, h2")) {
      heading = element.textContent.trim();
      subheading = "";
    } else if (element.matches("h3")) {
      subheading = element.textContent.trim();
    }
    if (!element.matches("ul, ol") || element.classList.contains("source-text") || !element.children.length) continue;
    if (!Array.from(element.children).every(item => item.matches("li.diagram-arrow"))) continue;
    element.className = "web-arrow-sequence";
    Array.from(element.children).forEach((item, index, items) => {
      item.classList.remove("mb-2");
      item.style.setProperty("--step-fill", arrowStepColor(index, items.length));
      const text = preview.createElement("div");
      text.className = "web-arrow-text";
      text.tabIndex = 0;
      const label = item.childNodes.length === 1 && item.firstChild.nodeType === 3
        ? /^([^:\n]{2,36})\s*:\s+(.+)$/s.exec(item.textContent.trim()) : null;
      if (label) {
        const name = preview.createElement("strong");
        name.className = "web-arrow-label";
        name.textContent = label[1].trim() + " :";
        text.append(name, " " + label[2]);
        item.replaceChildren();
      } else {
        text.append(...item.childNodes);
      }
      linkArrowText(text);
      item.append(text);
    });
    const numbered = /^(\d+\.)(\s+)(.+)$/.exec(heading);
    const title = numbered
      ? `<h2 class="web-numbered-heading"><span class="web-section-number">${xmlEscape(numbered[1])}</span> <span>${xmlEscape(numbered[3])}</span></h2>`
      : heading ? `<h2>${xmlEscape(heading)}</h2>` : "";
    const subtitle = subheading ? `<h3 class="web-slide-subtitle">${xmlEscape(subheading)}</h3>` : "";
    sections.push(`<section><div class="web-slide web-slide-sequence">
      <header class="web-slide-heading"><div>${title}${subtitle}</div><a href="${xmlEscape(konexio.siteUrl)}" target="_blank" rel="noopener noreferrer"><img src="${xmlEscape(konexio.logo)}" alt="Konexio"></a></header>
      <div class="web-slide-content">${element.outerHTML}</div>
    </div></section>`);
  }
  return sections;
}

async function openPresentation(doc, isActive) {
  const dedicatedSlides = doc.pptx?.slides?.length ? doc.pptx.slides : null;
  const listSlides = previewListSlides(doc);
  if (!dedicatedSlides && !listSlides.length) throw new Error("Ce document ne contient pas de liste à présenter.");
  const Reveal = await loadReveal();
  if (!isActive()) return;
  const dialog = document.querySelector("#presentation-viewer");
  const root = dialog.querySelector(".reveal");
  const slides = root.querySelector(".slides");
  const previous = dialog.querySelector(".slide-edge-prev");
  const next = dialog.querySelector(".slide-edge-next");
  const escape = xmlEscape;
  slides.innerHTML = `<section><div class="web-slide-cover">
    <a href="${escape(konexio.siteUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escape(konexio.logo)}" alt="Konexio"></a>
    <h1>${escape(doc.title)}</h1><p>${escape(doc.description)}</p>
  </div></section>` + (listSlides.length ? listSlides : dedicatedSlides.map(entry => {
    const body = entry.content.map(block => {
      if (isPptxProcessDiagram(block)) {
        const caption = block.title.trim() === entry.title?.trim() ? "" : `<figcaption>${escape(block.title)}</figcaption>`;
        return `<figure class="web-process-figure" aria-label="${escape(block.title)}">${caption}<ol class="web-arrow-sequence">${block.nodes.map((node, index) =>
          `<li class="diagram-arrow" style="--step-fill:#${konexio.processColors[index]}"><div class="web-arrow-text">
            <strong class="web-arrow-label">${escape(node.label)}</strong>
            <a href="${escape(node.url)}" target="_blank" rel="noopener noreferrer" aria-label="Consulter ${escape(node.reference)} : ${escape(node.marker)}" title="${escape(node.reference)}">${escape(node.marker)}</a>
            <p class="mt-2 mb-0">${escape(node.description)}</p></div></li>`
        ).join("")}</ol></figure>`;
      }
      return eta.render("@blocks", { blocks: [block] });
    }).join("");
    const sequence = entry.content.some(isPptxProcessDiagram) ? " web-slide-sequence" : "";
    return `<section><div class="web-slide${sequence}">${entry.title ? `<h2>${escape(entry.title)}</h2>` : ""}<div class="web-slide-content">${body}</div></div></section>`;
  })).join("");
  const details = metadataFooter(doc.metadata);
  for (const section of slides.children) {
    const footer = document.createElement("footer");
    footer.className = "web-slide-footer";
    footer.innerHTML = `<strong>Konexio</strong>${details ? `<span>${escape(details)}</span>` : ""}`;
    section.append(footer);
  }
  slides.querySelectorAll("figure button").forEach(button => button.remove());
  const deck = new Reveal(root, { embedded: true, hash: false, slideNumber: "c/t", controls: false, touch: true, keyboardCondition: "focused",
    width: 1600, height: 1010, margin: .06, minScale: .1,
    transition: "none" });
  const goPrevious = () => deck.prev();
  const goNext = () => deck.next();
  function updateNavigation() {
    previous.hidden = deck.isFirstSlide();
    next.hidden = deck.isLastSlide();
    for (const sequence of deck.getCurrentSlide()?.querySelectorAll(".web-arrow-sequence") || []) {
      sequence.toggleAttribute("data-prevent-swipe", sequence.scrollWidth > sequence.clientWidth + 1);
    }
  }
  const rendered = new WeakSet();
  const graphs = [];
  let closed = false;
  async function renderVisuals(section) {
    for (const host of section?.querySelectorAll("[data-graph], [data-spec]") || []) {
      if (rendered.has(host)) continue;
      rendered.add(host);
      try {
        if (host.dataset.graph) {
          host.removeAttribute("tabindex");
          host.setAttribute("role", "img");
          const graph = await renderDiagram(host, JSON.parse(host.dataset.graph));
          if (closed) graph.destroy();
          else graphs.push(graph);
        } else {
          const canvas = await chartCanvas(host, JSON.parse(host.dataset.spec));
          if (!closed) host.replaceChildren(canvas);
        }
      } catch {
        host.textContent = "Impossible d’afficher ce visuel.";
      }
    }
  }
  let initialized = false;
  const cleanup = () => {
    closed = true;
    dialog.removeEventListener("close", cleanup);
    dialog.removeEventListener("presentation-stop", cleanup);
    previous.removeEventListener("click", goPrevious);
    next.removeEventListener("click", goNext);
    previous.hidden = next.hidden = true;
    if (initialized) deck.destroy();
    graphs.forEach(graph => graph.destroy());
    slides.replaceChildren();
  };
  dialog.addEventListener("close", cleanup);
  dialog.addEventListener("presentation-stop", cleanup);
  try {
    await deck.initialize();
    initialized = true;
    if (closed) { deck.destroy(); return; }
    root.tabIndex = -1;
    root.focus();
    previous.addEventListener("click", goPrevious);
    next.addEventListener("click", goNext);
    deck.on("slidechanged", event => {
      updateNavigation();
      const direction = event.indexh >= Array.from(slides.children).indexOf(event.previousSlide) ? 1 : -1;
      event.currentSlide.firstElementChild?.animate([
        { transform: `translateX(${direction * 120}px)`, opacity: .15 },
        { transform: "translateX(0)", opacity: 1 },
      ], { duration: 550, easing: "cubic-bezier(.2,.7,.25,1)" });
      renderVisuals(event.currentSlide);
    });
    updateNavigation();
    await renderVisuals(deck.getCurrentSlide());
  } catch (error) {
    cleanup();
    throw error;
  }
}
