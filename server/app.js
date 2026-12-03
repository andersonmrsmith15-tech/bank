import express from "express";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ask, explainError } from "./advisor.js";
import { UserError } from "./db.js";
import { getRates } from "./rates.js";

const path = (p) => fileURLToPath(new URL(p, import.meta.url));

function limiter(max, windowMs, message) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    let entry = hits.get(key);
    if (!entry || entry.until < now) hits.set(key, (entry = { count: 0, until: now + windowMs }));
    if (++entry.count > max) throw new UserError(message, 429);
  };
}

function readCookie(req, name) {
  const pair = (req.headers.cookie ?? "").split("; ").find((c) => c.startsWith(name + "="));
  return pair?.slice(name.length + 1);
}

const text = (value) => (typeof value === "string" ? value.trim() : "");
const digits = (value) => text(value).replace(/\D/g, "");

export function createApp({ db, client, rates = getRates, dailyLimit = 500 }) {
  const app = express();
  app.disable("x-powered-by");
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY));

  const limitLogin = limiter(15, 10 * 60_000, "Urinishlar ko'p bo'ldi. 10 daqiqadan keyin qayta kiring.");
  const limitAsk = limiter(20, 10 * 60_000, "Qisqa vaqtda ko'p savol berildi. 10 daqiqadan keyin davom eting.");
  const limitDay = limiter(dailyLimit, 24 * 60 * 60_000, "Maslahatchining bugungi savollar chegarasi tugadi. Ertaga qayta urinib ko'ring.");

  const cookie = { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production" };
  const handle = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
  const requireUser = (req) => {
    const user = db.userByToken(readCookie(req, "sid") ?? "");
    if (!user) throw new UserError("Avval hisobingizga kiring.", 401);
    return user;
  };

  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
    });
    next();
  });
  app.use(express.static(path("../public")));
  app.get("/vendor/marked.js", (req, res) => res.sendFile(path("../node_modules/marked/lib/marked.esm.js")));
  app.get("/vendor/purify.js", (req, res) => res.sendFile(path("../node_modules/dompurify/dist/purify.es.mjs")));
  app.use("/api", express.json({ limit: "20kb" }), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  app.get("/api/rates", handle(async (req, res) => res.json(await rates())));

  // --- Hisob ---
  const startSession = (res, userId) => {
    res.cookie("sid", db.createSession(userId), cookie);
    res.json({ ok: true });
  };
  app.post("/api/register", handle(async (req, res) => {
    limitLogin(req.ip);
    const name = text(req.body.name);
    const phone = digits(req.body.phone);
    const password = typeof req.body.password === "string" ? req.body.password : "";
    if (name.length < 2 || name.length > 60) throw new UserError("Ism va familiyangizni yozing.");
    if (!/^998\d{9}$/.test(phone)) throw new UserError("Telefon raqamini +998 90 123 45 67 ko'rinishida yozing.");
    if (password.length < 8 || password.length > 200) throw new UserError("Parol kamida 8 ta belgidan iborat bo'lsin.");
    startSession(res, await db.register({ name, phone, password }));
  }));
  app.post("/api/login", handle(async (req, res) => {
    const phone = digits(req.body.phone);
    limitLogin(req.ip);
    limitLogin("phone:" + phone);
    startSession(res, await db.login(phone, String(req.body.password ?? "").slice(0, 200)));
  }));
  app.post("/api/logout", handle((req, res) => {
    const token = readCookie(req, "sid");
    if (token) db.endSession(token);
    res.clearCookie("sid", cookie).clearCookie("chat", cookie).json({ ok: true });
  }));
  app.get("/api/me", handle((req, res) => {
    const { id, ...user } = requireUser(req);
    res.json({ ...user, history: db.history(id) });
  }));
  app.post("/api/recipient", handle((req, res) => {
    const user = requireUser(req);
    const found = db.recipient(digits(req.body.card));
    if (!found) throw new UserError("Bunday karta topilmadi. Raqamni tekshiring.", 404);
    if (found.id === user.id) throw new UserError("O'z kartangizga o'tkazib bo'lmaydi.");
    const [first, last] = found.name.split(/\s+/);
    res.json({ name: last ? `${first} ${last[0]}.` : first });
  }));
  app.post("/api/transfer", handle((req, res) => {
    const user = requireUser(req);
    const { amount, key } = req.body;
    if (!Number.isSafeInteger(amount) || amount < 1000) throw new UserError("Eng kam o'tkazma summasi 1 000 so'm.");
    if (typeof key !== "string" || !/^[\w-]{8,64}$/.test(key)) throw new UserError("So'rov noto'g'ri. Sahifani yangilang.");
    db.transfer(user.id, digits(req.body.card), amount, key);
    res.json({ ok: true });
  }));

  // --- Maslahatchi ---
  app.get("/api/chat", handle((req, res) => res.json(db.chatTurns(readCookie(req, "chat") ?? ""))));
  app.delete("/api/chat", handle((req, res) => {
    db.clearChat(readCookie(req, "chat") ?? "");
    res.clearCookie("chat", cookie).json({ ok: true });
  }));
  app.post("/api/chat", handle(async (req, res) => {
    const question = text(req.body.question);
    if (!question) throw new UserError("Savolingizni yozing.");
    if (question.length > 4000) throw new UserError("Savol 4 000 belgidan oshmasin.");
    limitAsk(req.ip);
    limitDay("all");

    let chatId = readCookie(req, "chat");
    if (!/^[0-9a-f]{32}$/.test(chatId ?? "")) {
      chatId = randomBytes(16).toString("hex");
      res.cookie("chat", chatId, cookie);
    }
    const currentRates = await rates();
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    res.set({ "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    const send = (event) => res.write(JSON.stringify(event) + "\n");

    try {
      const { answer, stop } = await ask({
        client, turns: db.chatTurns(chatId), question, rates: currentRates, signal: abort.signal,
        onText: (part) => send({ type: "text", text: part }),
      });
      if (!answer.trim() || !["STOP", "MAX_TOKENS"].includes(stop)) {
        send({
          type: "error",
          message: stop === "TOO_MANY_STEPS"
            ? "Hisobni ishonchli chiqarib bo'lmadi. Kalkulyator bo'limidan foydalaning."
            : "Bu savolga javob bera olmayman. Uni boshqacha yozib ko'ring.",
        });
      } else {
        db.addChatTurn(chatId, question, answer);
        send({ type: "done", truncated: stop === "MAX_TOKENS" });
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      console.error("Maslahatchi xatosi:", error.status ?? "", error.message.match(/"quotaId[^,]*/)?.[0] ?? error.message.slice(0, 300));
      send({ type: "error", message: explainError(error) });
    }
    res.end();
  }));

  app.use("/api", (req, res) => res.status(404).json({ error: "Topilmadi." }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status ?? 500;
    if (status >= 500) console.error(error);
    res.status(status).json({
      error: error instanceof UserError ? error.message : "So'rovni bajarib bo'lmadi. Qayta urinib ko'ring.",
    });
  });
  return app;
}
