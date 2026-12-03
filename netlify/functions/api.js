// Netlify'dagi butun /api/* shu funksiyadan o'tadi.
import { GoogleGenAI } from "@google/genai";
import { getDatabase } from "@netlify/database";
import { createApp } from "../../server/app.js";
import { createDb, fromPool } from "../../server/db.js";

const app = createApp({
  db: createDb(fromPool(getDatabase().pool)),
  client: new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }),
  dailyLimit: Number(process.env.ADVISOR_DAILY_LIMIT) || 500,
});

export default (request, context) => app.fetch(request, { ip: context.ip });
export const config = { path: "/api/*" };
