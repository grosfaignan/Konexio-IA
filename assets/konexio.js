const konexio = {
  blue: "333989",
  red: "E6264E",
  orange: "F59B1D",
  logo: "assets/konexio-logo.jpg",
  siteUrl: "https://www.konexio.eu/",
  processColors: ["003D96", "006230", "745400", "9B0024"],
  width: 264,
  height: 105,
};

let konexioBrand;

function loadKonexioBrand() {
  konexioBrand ??= (async () => {
    const url = new URL(konexio.logo, document.baseURI).href;
    const response = await fetch(url);
    if (!response.ok) throw new Error("Impossible de charger le logo Konexio.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    const data = "data:image/jpeg;base64," + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
    return { ...konexio, url, bytes, data, caption: "Konexio" };
  })().catch(error => {
    konexioBrand = null;
    throw error;
  });
  return konexioBrand;
}
