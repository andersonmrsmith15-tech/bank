// Brauzer kutubxonalarini saytga ko'chiradi.
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("public/vendor", { recursive: true });
copyFileSync("node_modules/marked/lib/marked.esm.js", "public/vendor/marked.js");
copyFileSync("node_modules/dompurify/dist/purify.es.mjs", "public/vendor/purify.js");
