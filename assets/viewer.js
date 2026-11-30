let viewerGraph;

async function openVisual(source) {
  const dialog = document.querySelector("#visual-viewer");
  const content = document.querySelector("#visual-viewer-content");
  if (dialog.open) return;
  const item = document.createElement(source.dataset.graph ? "div" : "img");
  content.replaceChildren(item);
  dialog.showModal();
  if (!source.dataset.graph) {
    item.src = source.currentSrc || source.src;
    item.alt = source.alt;
    return;
  }
  try {
    const graph = await renderDiagram(item, JSON.parse(source.dataset.graph));
    if (item.isConnected) viewerGraph = graph;
    else graph.destroy();
  } catch {
    item.textContent = "Impossible d’afficher ce diagramme.";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const dialog = document.querySelector("#visual-viewer");
  const preview = document.querySelector("#document-preview");
  dialog.addEventListener("close", () => {
    viewerGraph?.destroy();
    viewerGraph = undefined;
    document.querySelector("#visual-viewer-content").replaceChildren();
  });
  new MutationObserver(() => {
    for (const image of preview.querySelectorAll(".document-image")) {
      image.tabIndex = 0;
      image.setAttribute("role", "button");
      image.setAttribute("aria-label", image.alt ? "Agrandir : " + image.alt : "Agrandir l’image");
    }
  }).observe(preview, { childList: true, subtree: true });
  preview.addEventListener("click", event => {
    if (event.target.matches(".document-image")) openVisual(event.target);
  });
  preview.addEventListener("keydown", event => {
    if (event.target.matches(".document-image") && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      openVisual(event.target);
    }
  });
});
