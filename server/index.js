// Kompyuterda ishga tushirish. Netlify bu faylni ishlatmaydi (netlify/functions/api.js).
import { GoogleGenAI } from "@google/genai";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { mkdirSync } from "node:fs";
import { createApp } from "./app.js";
import { createDb } from "./db.js";
import { openLocal } from "./local-db.js";

mkdirSync("data", { recursive: true });
const api = createApp({
  db: createDb(await openLocal("data/pg")),
  client: new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }),
  dailyLimit: Number(process.env.ADVISOR_DAILY_LIMIT) || 500,
});
const site = new Hono();
site.all("/api/*", (c) => api.fetch(c.req.raw, { ip: c.env.incoming.socket.remoteAddress }));
site.use(serveStatic({ root: "./public" }));

const port = Number(process.env.PORT) || 3000;
serve({ fetch: site.fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`Namuna Bank: http://localhost:${port}`);
  if (!process.env.GEMINI_API_KEY) console.log("Diqqat: GEMINI_API_KEY yo'q, maslahatchi javob bermaydi (.env).");
});
