// Faqat kompyuterda va testlarda: o'rnatish talab qilmaydigan Postgres (PGlite).
// Netlify'da xuddi shu migratsiyalarni Netlify'ning o'zi bajaradi.
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";

const MIGRATIONS = new URL("../netlify/database/migrations/", import.meta.url);

export async function openLocal(dir) {
  const pg = await PGlite.create(dir);
  await pg.exec("CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)");
  const done = new Set((await pg.query("SELECT name FROM local_migrations")).rows.map((r) => r.name));
  for (const name of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    await pg.transaction(async (tx) => {
      await tx.exec(readFileSync(new URL(name, MIGRATIONS), "utf8"));
      await tx.query("INSERT INTO local_migrations VALUES ($1)", [name]);
    });
  }
  const rows = (on) => async (text, params) => (await on.query(text, params)).rows;
  return { query: rows(pg), transaction: (work) => pg.transaction((tx) => work(rows(tx))), close: () => pg.close() };
}
