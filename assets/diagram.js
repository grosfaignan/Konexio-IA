async function renderDiagram(container, { nodes, edges }, onTap) {
  const { default: cytoscape } = await import("https://cdn.jsdelivr.net/npm/cytoscape@3.33.1/dist/cytoscape.esm.min.mjs");
  const colors = ["#333989", "#E6264E", "#F59B1D", "#0B7189", "#7353BA", "#237A57"];
  const linear = edges.length === nodes.length - 1
    && nodes.slice(0, -1).every((node, index) =>
      edges.some(edge => edge.from === node.id && edge.to === nodes[index + 1].id));
  const useWrappedFlow = linear && nodes.length > 4 && nodes.length <= 8;
  const nodeWidth = 156;
  const nodeHeight = 76;
  const flowPositions = new Map();
  if (useWrappedFlow) {
    const columns = 4;
    const gap = 22;
    const step = nodeWidth + gap;
    const left = (container.clientWidth - (columns * nodeWidth + (columns - 1) * gap)) / 2 + nodeWidth / 2;
    nodes.forEach((node, index) => {
      const row = index < columns ? 0 : 1;
      const column = row === 0 ? index : columns - 1 - (index - columns);
      flowPositions.set(node.id, {
        x: left + column * step,
        y: row === 0 ? container.clientHeight * .3 : container.clientHeight * .72,
      });
    });
  }
  const graph = cytoscape({
    container,
    elements: [
      ...nodes.map(({ id, label, reference, url }, index) => ({
        data: { id: "node:" + id, label, reference, url, stage: index % colors.length },
        ...(flowPositions.has(id) ? { position: flowPositions.get(id) } : {}),
      })),
      ...edges.map(({ from, to, label }) => ({
        data: { source: "node:" + from, target: "node:" + to, label: label || "" }
      }))
    ],
    layout: useWrappedFlow
      ? { name: "preset", fit: true, padding: 30 }
      : { name: "breadthfirst", directed: true, direction: "rightward", padding: 24, spacingFactor: 1.35 },
    style: [
      { selector: "node", style: {
        label: "data(label)", shape: "round-rectangle", width: nodeWidth, height: nodeHeight,
        "background-color": "#333989", color: "white", "font-size": 16,
        "border-width": 2, "border-color": "white",
        "text-valign": "center", "text-wrap": "wrap", "text-max-width": 142
      } },
      ...colors.map((color, index) => ({
        selector: `node[stage = ${index}]`,
        style: { "background-color": color },
      })),
      { selector: "node[stage = 2]", style: { color: "#173549" } },
      { selector: "edge", style: {
        label: "data(label)", "curve-style": "straight", "line-color": "#7D8493",
        "target-arrow-color": "#7D8493", "target-arrow-shape": "triangle",
        width: 3, "arrow-scale": 1.15, color: "#394150", "font-size": 12,
        "text-background-color": "white", "text-background-opacity": 1
      } }
    ]
  });
  if (onTap) graph.on("tap", onTap);
  else graph.on("tap", "node", (event) => {
    const url = event.target.data("url");
    if (typeof url === "string" && url.startsWith("https://")) {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  });
  container.style.cursor = "pointer";
  graph.on("mouseover", "node", () => { container.style.cursor = "pointer"; });
  graph.on("mouseout", "node", () => { container.style.cursor = "default"; });
  return graph;
}

function diagramPngOptions() {
  return { full: true, scale: 2, bg: "#ffffff" };
}

document.addEventListener("alpine:init", () => {
  Alpine.data("diagram", () => {
    let graph;
    let disposed = false;
    return {
      ready: false,
      async init() {
        const container = this.$refs.view;
        try {
          await this.$nextTick();
          if (disposed) return;
          graph = await renderDiagram(container, JSON.parse(container.dataset.graph), () => this.expandDiagram());
          if (disposed) graph.destroy();
          else this.ready = true;
        } catch {
          container.removeAttribute("role");
          container.textContent = "Impossible d’afficher ce diagramme.";
        }
      },
      expandDiagram() {
        if (graph) openVisual(this.$refs.view);
      },
      async exportDiagram() {
        if (!this.ready) return;
        this.ready = false;
        try {
          const blob = await graph.png({ ...diagramPngOptions(), output: "blob-promise" });
          const { title: name } = JSON.parse(this.$refs.view.dataset.graph);
          downloadBlob(blob, (name.replace(/[^\p{L}\p{N}._-]+/gu, "-") || "diagramme") + ".png");
        } catch {
          this.setStatus("Impossible de créer le PNG du diagramme.", true);
        } finally {
          this.ready = true;
        }
      },
      destroy() {
        disposed = true;
        graph?.destroy();
      }
    };
  });
});
