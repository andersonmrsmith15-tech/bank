import { DatabaseSync } from "node:sqlite";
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

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL, pass TEXT NOT NULL, card TEXT NOT NULL UNIQUE,
      balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS transfers (
      id INTEGER PRIMARY KEY, key TEXT NOT NULL, from_id INTEGER REFERENCES users(id),
      to_id INTEGER NOT NULL REFERENCES users(id), amount INTEGER NOT NULL CHECK (amount > 0),
      created INTEGER NOT NULL, UNIQUE (from_id, key)
    );
    CREATE TABLE IF NOT EXISTS turns (
      id INTEGER PRIMARY KEY, chat_id TEXT NOT NULL, question TEXT NOT NULL,
      answer TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS turns_by_chat ON turns (chat_id, id);
  `);

  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    close: () => db.close(),

    async register({ name, phone, password }) {
      const salt = randomBytes(16).toString("hex");
      const pass = (await hashPassword(password, salt, 32)).toString("hex");
      return transaction(() => {
        if (one("SELECT 1 FROM users WHERE phone = ?", phone)) {
          throw new UserError("Bu telefon raqami ro'yxatdan o'tgan. Kirish bo'limidan foydalaning.", 409);
        }
        let card;
        do {
          // 0000 bilan boshlanadi: haqiqiy to'lov tizimlarida bunday karta yo'q.
          card = "0000" + String(randomInt(1e12)).padStart(12, "0");
        } while (one("SELECT 1 FROM users WHERE card = ?", card));
        const id = Number(
          run("INSERT INTO users (name, phone, salt, pass, card, balance) VALUES (?, ?, ?, ?, ?, ?)",
            name, phone, salt, pass, card, DEMO_BALANCE).lastInsertRowid,
        );
        run("INSERT INTO transfers (key, from_id, to_id, amount, created) VALUES ('demo', NULL, ?, ?, ?)",
          id, DEMO_BALANCE, Date.now());
        return id;
      });
    },

    async login(phone, password) {
      const user = one("SELECT id, salt, pass FROM users WHERE phone = ?", phone);
      const given = await hashPassword(password, user?.salt ?? "none", 32);
      if (!user || !timingSafeEqual(given, Buffer.from(user.pass, "hex"))) {
        throw new UserError("Telefon raqami yoki parol noto'g'ri.", 401);
      }
      return user.id;
    },

    createSession(userId) {
      run("DELETE FROM sessions WHERE expires < ?", Date.now());
      const token = randomBytes(32).toString("hex");
      run("INSERT INTO sessions VALUES (?, ?, ?)", sha(token), userId, Date.now() + SESSION_MS);
      return token;
    },
    endSession: (token) => run("DELETE FROM sessions WHERE token = ?", sha(token)),
    userByToken: (token) =>
      one(`SELECT u.id, u.name, u.card, u.balance FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token = ? AND s.expires > ?`, sha(token), Date.now()),

    recipient: (card) => one("SELECT id, name FROM users WHERE card = ?", card),

    history: (userId) =>
      all(`SELECT t.id, t.amount, t.created, t.from_id = ? AS outgoing, f.name AS sender, r.name AS receiver
           FROM transfers t LEFT JOIN users f ON f.id = t.from_id JOIN users r ON r.id = t.to_id
           WHERE t.from_id = ? OR t.to_id = ? ORDER BY t.id DESC LIMIT 50`, userId, userId, userId)
        .map((t) => ({
          id: t.id, amount: t.amount, created: t.created, outgoing: t.outgoing === 1,
          party: t.outgoing === 1 ? t.receiver : t.sender,
        })),

    // key bir xil bo'lsa, o'tkazma ikkinchi marta bajarilmaydi (qayta bosish, tarmoq uzilishi).
    transfer(fromId, card, amount, key) {
      return transaction(() => {
        if (one("SELECT 1 FROM transfers WHERE from_id = ? AND key = ?", fromId, key)) return;
        const to = one("SELECT id FROM users WHERE card = ?", card);
        if (!to) throw new UserError("Bunday karta topilmadi.", 404);
        if (to.id === fromId) throw new UserError("O'z kartangizga o'tkazib bo'lmaydi.");
        const taken = run("UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?", amount, fromId, amount);
        if (Number(taken.changes) !== 1) throw new UserError("Hisobda mablag' yetarli emas.");
        run("UPDATE users SET balance = balance + ? WHERE id = ?", amount, to.id);
        run("INSERT INTO transfers (key, from_id, to_id, amount, created) VALUES (?, ?, ?, ?, ?)",
          key, fromId, to.id, amount, Date.now());
      });
    },

    chatTurns: (chatId) =>
      all("SELECT question, answer FROM (SELECT * FROM turns WHERE chat_id = ? ORDER BY id DESC LIMIT 20) ORDER BY id", chatId),
    addChatTurn: (chatId, question, answer) =>
      run("INSERT INTO turns (chat_id, question, answer, created) VALUES (?, ?, ?, ?)", chatId, question, answer, Date.now()),
    clearChat: (chatId) => run("DELETE FROM turns WHERE chat_id = ?", chatId),
  };
}
