import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const hashPassword = promisify(scrypt);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const SESSION_MS = 12 * 60 * 60 * 1000;
export const DEMO_BALANCE = 1_000_000;

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// node-postgres Pool'ni shu fayl ishlatadigan ko'rinishga keltiradi.
export function fromPool(pool) {
  // Funksiya uxlab qolganda uzilgan bo'sh ulanish butun jarayonni to'xtatmasin.
  pool.on("error", (error) => console.error("Baza ulanishi uzildi:", error.message));
  const rows = (on) => async (text, params) => (await on.query(text, params)).rows;
  return {
    query: rows(pool),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(rows(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

// Postgres BIGINT ba'zi drayverlarda matn bo'lib qaytadi, shuning uchun summalar Number() dan o'tadi.
export function createDb({ query, transaction }) {
  return {
    async register({ name, phone, password }) {
      const salt = randomBytes(16).toString("hex");
      const pass = (await hashPassword(password, salt, 32)).toString("hex");
      return transaction(async (q) => {
        for (;;) {
          // 0000 bilan boshlanadi: haqiqiy to'lov tizimlarida bunday karta yo'q.
          const card = "0000" + String(randomInt(1e12)).padStart(12, "0");
          const [user] = await q(
            `INSERT INTO users (name, phone, salt, pass, card, balance) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING RETURNING id`,
            [name, phone, salt, pass, card, DEMO_BALANCE],
          );
          if (user) {
            await q("INSERT INTO transfers (key, from_id, to_id, amount, created) VALUES ('demo', NULL, $1, $2, $3)",
              [user.id, DEMO_BALANCE, Date.now()]);
            return user.id;
          }
          if ((await q("SELECT 1 FROM users WHERE phone = $1", [phone])).length) {
            throw new UserError("Bu telefon raqami ro'yxatdan o'tgan. Kirish bo'limidan foydalaning.", 409);
          }
        }
      });
    },

    async login(phone, password) {
      const [user] = await query("SELECT id, salt, pass FROM users WHERE phone = $1", [phone]);
      const given = await hashPassword(password, user?.salt ?? "none", 32);
      if (!user || !timingSafeEqual(given, Buffer.from(user.pass, "hex"))) {
        throw new UserError("Telefon raqami yoki parol noto'g'ri.", 401);
      }
      return user.id;
    },

    async createSession(userId) {
      await query("DELETE FROM sessions WHERE expires < $1", [Date.now()]);
      const token = randomBytes(32).toString("hex");
      await query("INSERT INTO sessions VALUES ($1, $2, $3)", [sha(token), userId, Date.now() + SESSION_MS]);
      return token;
    },
    endSession: (token) => query("DELETE FROM sessions WHERE token = $1", [sha(token)]),
    async userByToken(token) {
      const [user] = await query(
        `SELECT u.id, u.name, u.card, u.balance FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = $1 AND s.expires > $2`,
        [sha(token), Date.now()],
      );
      return user && { ...user, balance: Number(user.balance) };
    },

    recipient: async (card) => (await query("SELECT id, name FROM users WHERE card = $1", [card]))[0],

    async history(userId) {
      const list = await query(
        `SELECT t.id, t.amount, t.created, t.from_id, f.name AS sender, r.name AS receiver
         FROM transfers t LEFT JOIN users f ON f.id = t.from_id JOIN users r ON r.id = t.to_id
         WHERE t.from_id = $1 OR t.to_id = $1 ORDER BY t.id DESC LIMIT 50`,
        [userId],
      );
      return list.map((t) => {
        const outgoing = t.from_id === userId;
        return { id: t.id, amount: Number(t.amount), created: Number(t.created), outgoing, party: outgoing ? t.receiver : t.sender };
      });
    },

    // key bir xil bo'lsa, o'tkazma ikkinchi marta bajarilmaydi (qayta bosish, tarmoq uzilishi).
    transfer(fromId, card, amount, key) {
      return transaction(async (q) => {
        const [to] = await q("SELECT id FROM users WHERE card = $1", [card]);
        if (!to) throw new UserError("Bunday karta topilmadi.", 404);
        if (to.id === fromId) throw new UserError("O'z kartangizga o'tkazib bo'lmaydi.");
        // Ikkala hisob doim bir xil tartibda qulflanadi: qarama-qarshi o'tkazmalar bir-birini to'sib qo'ymaydi.
        await q("SELECT id FROM users WHERE id IN ($1, $2) ORDER BY id FOR UPDATE", [fromId, to.id]);
        const [created] = await q(
          `INSERT INTO transfers (key, from_id, to_id, amount, created) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (from_id, key) DO NOTHING RETURNING id`,
          [key, fromId, to.id, amount, Date.now()],
        );
        if (!created) return;
        const taken = await q("UPDATE users SET balance = balance - $1 WHERE id = $2 AND balance >= $1 RETURNING id", [amount, fromId]);
        if (!taken.length) throw new UserError("Hisobda mablag' yetarli emas.");
        await q("UPDATE users SET balance = balance + $1 WHERE id = $2", [amount, to.id]);
      });
    },

    chatTurns: (chatId) =>
      query(
        `SELECT question, answer FROM (SELECT * FROM turns WHERE chat_id = $1 ORDER BY id DESC LIMIT 20) AS latest ORDER BY id`,
        [chatId],
      ),
    addChatTurn: (chatId, question, answer) =>
      query("INSERT INTO turns (chat_id, question, answer, created) VALUES ($1, $2, $3, $4)", [chatId, question, answer, Date.now()]),
    clearChat: (chatId) => query("DELETE FROM turns WHERE chat_id = $1", [chatId]),

    // Cheklovlar bazada: Netlify'da funksiyaning bir nechta nusxasi bir vaqtda ishlashi mumkin.
    async limit(key, max, windowMs, message) {
      const now = Date.now();
      const [{ count }] = await query(
        `INSERT INTO limits (key, count, until) VALUES ($1, 1, $2)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN limits.until < $3 THEN 1 ELSE limits.count + 1 END,
           until = CASE WHEN limits.until < $3 THEN $2 ELSE limits.until END
         RETURNING count`,
        [key, now + windowMs, now],
      );
      if (count === 1) await query("DELETE FROM limits WHERE until < $1", [now]);
      if (count > max) throw new UserError(message, 429);
    },
  };
}
