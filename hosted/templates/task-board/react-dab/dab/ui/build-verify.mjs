import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("dist/verify", { recursive: true });
copyFileSync("dist/index.html", "dist/verify/index.html");
