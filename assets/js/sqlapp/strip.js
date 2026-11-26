// Build a SQL app on the home page (W10): Copy and the menu on the three
// Start here tiles.
import { loadCatalog, catalogFailed } from "./common.js";
import { enhanceTiles } from "./tiles.js";

try {
  const catalog = await loadCatalog();
  enhanceTiles(document.querySelector(".sa-strip"), catalog);
} catch (e) {
  catalogFailed(e);
}
