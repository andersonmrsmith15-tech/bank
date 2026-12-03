import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { runTool } from "../server/advisor.js";
import { createDb, DEMO_BALANCE } from "../server/db.js";
import { openLocal } from "../server/local-db.js";
import { annuityLoan, decliningLoan, deposit } from "../public/calc.js";

// Gemini o'rnidagi soxta mijoz: so'rovlarni yozib oladi, tayyor javobni bo'laklab beradi.
async function setup(t, replies = []) {
  const requests = [];
  const client = { models: { async generateContentStream(request) {
    requests.push(structuredClone(request.contents));
    const { parts, stop } = replies.shift();
    return (async function* () {
      for (const part of parts) yield { candidates: [{ content: { parts: [part] } }] };
      yield { candidates: [{ finishReason: stop }] };
    })();
  } } };
  const pg = await openLocal();
  t.after(() => pg.close());
  const rates = async () => ({ date: "01.01.2026", items: [{ code: "USD", nominal: 1, rate: 12000, diff: 0 }] });
  const app = createApp({ db: createDb(pg), client, rates });

  const visitor = () => {
    const jar = new Map();
    return async (path, body, method = body ? "POST" : "GET") => {
      const res = await app.request(path, {
        method, body: body && JSON.stringify(body),
        headers: { "Content-Type": "application/json", cookie: [...jar].map((c) => c.join("=")).join("; ") },
      }, { ip: "127.0.0.1" });
      for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); jar.set(k, v); }
      const raw = await res.text();
      const stream = res.headers.get("content-type").includes("ndjson");
      return { status: res.status, data: stream ? raw.trim().split("\n").map((l) => JSON.parse(l)) : JSON.parse(raw) };
    };
  };
  return { visitor, requests };
}

test("kalkulyator formulalari", () => {
  assert.equal(Math.round(annuityLoan(1_200_000, 12, 12).first), 106_619);
  assert.equal(Math.round(decliningLoan(1_200_000, 12, 12).interest), 78_000);
  assert.equal(Math.round(deposit(1_000_000, 12, 12, false).interest), 120_000);
  assert.equal(Math.round(deposit(1_000_000, 12, 12, true).interest), 126_825);
});

test("maslahatchi hisobi mahsulot chegarasidan chiqmaydi", () => {
  const loan = (args) => runTool("calculate_loan", { product: "Iste'mol krediti", amount: 50_000_000, months: 24, ...args });
  assert.equal(loan().equalPayments.monthlyPayment, 2_719_011);
  assert.match(loan({ months: 48 }).notAvailable, /6-36 months/);
  assert.equal(loan({ months: 48 }).nearestAllowed.equalPayments.monthlyPayment, 2_041_261);
  assert.equal(loan({ amount: 200_000_000 }).nearestAllowed.amount, 100_000_000);
});

test("o'tkazma: balans, takror so'rov va taqiqlar", async (t) => {
  const { visitor } = await setup(t);
  const a = visitor(), b = visitor();
  assert.equal((await a("/api/me")).status, 401);
  for (const [who, name, phone] of [[a, "Ali Valiyev", "+998 90 111 11 11"], [b, "Laylo Karimova", "+998 90 222 22 22"]]) {
    assert.equal((await who("/api/register", { name, phone, password: "parol-12345" })).status, 200);
  }
  const card = (await b("/api/me")).data.card;
  assert.equal((await a("/api/recipient", { card })).data.name, "Laylo K.");

  const order = { card, amount: 300_000, key: "takror-kalit" };
  assert.equal((await a("/api/transfer", order)).status, 200);
  assert.equal((await a("/api/transfer", order)).status, 200);
  assert.equal((await a("/api/me")).data.balance, DEMO_BALANCE - 300_000);
  assert.equal((await b("/api/me")).data.balance, DEMO_BALANCE + 300_000);

  // Bir vaqtda yuborilgan o'tkazmalar balansdan oshib ketmaydi.
  const racing = await Promise.all(["a", "b", "c"].map((k) => a("/api/transfer", { card, amount: 300_000, key: "poyga-kalit-" + k })));
  assert.deepEqual(racing.map((r) => r.status).sort(), [200, 200, 400]);
  assert.equal((await a("/api/me")).data.balance, DEMO_BALANCE - 900_000);

  for (const amount of [-5000, 0, 1500.5, "5000", 5_000_000]) {
    assert.equal((await a("/api/transfer", { card, amount, key: "boshqa-kalit" })).status, 400);
  }
  assert.equal((await a("/api/me")).data.balance, DEMO_BALANCE - 900_000);
  assert.equal((await visitor()("/api/login", { phone: "998901111111", password: "xato-parol" })).status, 401);
});

test("maslahatchi: oqim, aniq hisob, suhbat tarixi va rad javobi", async (t) => {
  const call = { functionCall: { id: "1", name: "calculate_loan", args: { product: "other", amount: 1_200_000, yearRate: 12, months: 12 } }, thoughtSignature: "imzo" };
  const { visitor, requests } = await setup(t, [
    { stop: "STOP", parts: [call] },
    { stop: "STOP", parts: [{ text: "Oyiga 160 619 so'm." }] },
    { stop: "STOP", parts: [{ text: "Oyiga " }, { text: "106 619 so'm." }] },
    { stop: "STOP", parts: [{ text: "Ha." }] },
    { stop: "SAFETY", parts: [{ text: "Yarim" }] },
  ]);
  const a = visitor();
  const { data } = await a("/api/chat", { question: "Oyiga qancha?" });
  assert.deepEqual(data.map((e) => e.type), ["text", "done"]);
  assert.equal(data[0].text, "Oyiga 106 619 so'm.");
  const [sent, result] = requests[1].slice(-2);
  assert.deepEqual(sent.parts, [call]);
  assert.equal(result.parts[0].functionResponse.response.equalPayments.monthlyPayment, 106_619);

  await a("/api/chat", { question: "Aniqmi?" });
  assert.deepEqual(requests[3].map((m) => m.parts[0].text), ["Oyiga qancha?", "Oyiga 106 619 so'm.", "Aniqmi?"]);
  assert.equal((await a("/api/chat", { question: "Rad" })).data.at(-1).type, "error");
  assert.equal((await a("/api/chat")).data.length, 2);
  assert.equal((await visitor()("/api/chat")).data.length, 0);
});
