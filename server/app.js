import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { stream } from "hono/streaming";
import { randomBytes } from "node:crypto";
import { ask, explainError } from "./advisor.js";
import { UserError } from "./db.js";
import { getRates } from "./rates.js";

const MINUTE = 60_000;
const text = (value) => (typeof value === "string" ? value.trim() : "");
const digits = (value) => text(value).replace(/\D/g, "");

// Mijoz IP manzili fetch'ning ikkinchi argumentida keladi: app.fetch(request, { ip }).
export function createApp({ db, client, rates = getRates, dailyLimit = 500 }) {
  const app = new Hono().basePath("/api");

  const cookieOptions = (c) => ({ path: "/", httpOnly: true, sameSite: "Strict", secure: new URL(c.req.url).protocol === "https:" });
  const limitLogin = (key) => db.limit("login:" + key, 15, 10 * MINUTE, "Urinishlar ko'p bo'ldi. 10 daqiqadan keyin qayta kiring.");
  const requireUser = async (c) => {
    const user = await db.userByToken(getCookie(c, "sid") ?? "");
    if (!user) throw new UserError("Avval hisobingizga kiring.", 401);
    return user;
  };
  const readBody = async (c) => {
    // Boshqa saytlar ruxsatsiz JSON yubora olmaydi, shuning uchun tur tekshiriladi.
    const body = c.req.header("content-type")?.startsWith("application/json") && (await c.req.json().catch(() => null));
    if (!body || typeof body !== "object") throw new UserError("So'rov noto'g'ri. Sahifani yangilang.");
    return body;
  };

  app.use(bodyLimit({ maxSize: 20 * 1024, onError: (c) => c.json({ error: "So'rov juda katta." }, 413) }));
  app.use(async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  app.get("/rates", async (c) => c.json(await rates()));

  // --- Hisob ---
  const startSession = async (c, userId) => {
    setCookie(c, "sid", await db.createSession(userId), cookieOptions(c));
    return c.json({ ok: true });
  };
  app.post("/register", async (c) => {
    const body = await readBody(c);
    await limitLogin(c.env.ip);
    const name = text(body.name);
    const phone = digits(body.phone);
    const password = typeof body.password === "string" ? body.password : "";
    if (name.length < 2 || name.length > 60) throw new UserError("Ism va familiyangizni yozing.");
    if (!/^998\d{9}$/.test(phone)) throw new UserError("Telefon raqamini +998 90 123 45 67 ko'rinishida yozing.");
    if (password.length < 8 || password.length > 200) throw new UserError("Parol kamida 8 ta belgidan iborat bo'lsin.");
    return startSession(c, await db.register({ name, phone, password }));
  });
  app.post("/login", async (c) => {
    const body = await readBody(c);
    const phone = digits(body.phone).slice(0, 20);
    await limitLogin(c.env.ip);
    await limitLogin("phone:" + phone);
    return startSession(c, await db.login(phone, String(body.password ?? "").slice(0, 200)));
  });
  app.post("/logout", async (c) => {
    const token = getCookie(c, "sid");
    if (token) await db.endSession(token);
    deleteCookie(c, "sid", cookieOptions(c));
    deleteCookie(c, "chat", cookieOptions(c));
    return c.json({ ok: true });
  });
  app.get("/me", async (c) => {
    const { id, ...user } = await requireUser(c);
    return c.json({ ...user, history: await db.history(id) });
  });
  app.post("/recipient", async (c) => {
    const user = await requireUser(c);
    const found = await db.recipient(digits((await readBody(c)).card));
    if (!found) throw new UserError("Bunday karta topilmadi. Raqamni tekshiring.", 404);
    if (found.id === user.id) throw new UserError("O'z kartangizga o'tkazib bo'lmaydi.");
    const [first, last] = found.name.split(/\s+/);
    return c.json({ name: last ? `${first} ${last[0]}.` : first });
  });
  app.post("/transfer", async (c) => {
    const user = await requireUser(c);
    const { card, amount, key } = await readBody(c);
    if (!Number.isSafeInteger(amount) || amount < 1000) throw new UserError("Eng kam o'tkazma summasi 1 000 so'm.");
    if (typeof key !== "string" || !/^[\w-]{8,64}$/.test(key)) throw new UserError("So'rov noto'g'ri. Sahifani yangilang.");
    await db.transfer(user.id, digits(card), amount, key);
    return c.json({ ok: true });
  });

  // --- Maslahatchi ---
  app.get("/chat", async (c) => c.json(await db.chatTurns(getCookie(c, "chat") ?? "")));
  app.delete("/chat", async (c) => {
    await db.clearChat(getCookie(c, "chat") ?? "");
    deleteCookie(c, "chat", cookieOptions(c));
    return c.json({ ok: true });
  });
  app.post("/chat", async (c) => {
    const question = text((await readBody(c)).question);
    if (!question) throw new UserError("Savolingizni yozing.");
    if (question.length > 4000) throw new UserError("Savol 4 000 belgidan oshmasin.");
    await db.limit("ask:" + c.env.ip, 20, 10 * MINUTE, "Qisqa vaqtda ko'p savol berildi. 10 daqiqadan keyin davom eting.");
    await db.limit("ask-all", dailyLimit, 24 * 60 * MINUTE, "Maslahatchining bugungi savollar chegarasi tugadi. Ertaga qayta urinib ko'ring.");

    let chatId = getCookie(c, "chat");
    if (!/^[0-9a-f]{32}$/.test(chatId ?? "")) {
      chatId = randomBytes(16).toString("hex");
      setCookie(c, "chat", chatId, cookieOptions(c));
    }
    const [currentRates, turns] = await Promise.all([rates(), db.chatTurns(chatId)]);
    c.header("Content-Type", "application/x-ndjson; charset=utf-8");
    return stream(c, async (out) => {
      const abort = new AbortController();
      out.onAbort(() => abort.abort());
      const send = (event) => out.write(JSON.stringify(event) + "\n");
      try {
        const { answer, stop } = await ask({
          client, turns, question, rates: currentRates, signal: abort.signal,
          onText: (part) => send({ type: "text", text: part }),
        });
        if (!answer.trim() || !["STOP", "MAX_TOKENS"].includes(stop)) {
          await send({
            type: "error",
            message: stop === "TOO_MANY_STEPS"
              ? "Hisobni ishonchli chiqarib bo'lmadi. Kalkulyator bo'limidan foydalaning."
              : "Bu savolga javob bera olmayman. Uni boshqacha yozib ko'ring.",
          });
        } else {
          await db.addChatTurn(chatId, question, answer);
          await send({ type: "done", truncated: stop === "MAX_TOKENS" });
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        console.error("Maslahatchi xatosi:", error.status ?? "", error.message.match(/"quotaId[^,]*/)?.[0] ?? error.message.slice(0, 300));
        await send({ type: "error", message: explainError(error) });
      }
    });
  });

  app.notFound((c) => c.json({ error: "Topilmadi." }, 404));
  app.onError((error, c) => {
    if (error instanceof UserError) return c.json({ error: error.message }, error.status);
    console.error(error);
    return c.json({ error: "So'rovni bajarib bo'lmadi. Qayta urinib ko'ring." }, 500);
  });
  return app;
}
