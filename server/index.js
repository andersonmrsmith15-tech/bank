import { GoogleGenAI } from "@google/genai";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { openDb } from "./db.js";

const dataDir = fileURLToPath(new URL("../data", import.meta.url));
mkdirSync(dataDir, { recursive: true });

const app = createApp({
  db: openDb(`${dataDir}/bank.db`),
  client: new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }),
  dailyLimit: Number(process.env.ADVISOR_DAILY_LIMIT) || 500,
});
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "127.0.0.1";
app.listen(port, host, () => {
  console.log(`Namuna Bank: http://localhost:${port}`);
  if (!process.env.GEMINI_API_KEY) console.log("Diqqat: GEMINI_API_KEY yo'q, maslahatchi javob bermaydi (.env).");
});
