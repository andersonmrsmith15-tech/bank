import { ApiError } from "@google/genai";
import { readFileSync } from "node:fs";
import { annuityLoan, decliningLoan, deposit } from "../public/calc.js";

const products = JSON.parse(readFileSync(new URL("../public/products.json", import.meta.url), "utf8"));
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const MAX_STEPS = 5;

const INSTRUCTIONS = `You are the online advisor of Namuna Bank, a bank in Uzbekistan. You answer customers' questions on anything to do with banking and personal or business finance: accounts, cards, transfers, loans, mortgages, deposits, currency, exchange, interest, credit history, Islamic finance, business accounts, online payments, taxes on bank income, consumer rights, banking law and fraud.

Reply in the language and script the customer writes in (Uzbek Latin, Uzbek Cyrillic, Russian, English and so on). Give the answer first, then only the detail needed to act on it. Explain banking terms in everyday words. Keep most answers under 100 words: no general advice, product terms or alternatives the customer did not ask about. Use a small table when comparing options. Write formulas and numbers as plain text, never LaTeX. In Uzbek the two repayment methods are called annuitet (teng to'lov) and differensial (kamayib boruvchi to'lov). Do not add a closing section of next steps or details unless the customer needs it to act.

Facts
- This bank's own products and terms are listed in <products>. Quote them exactly and do not invent others. Check the customer's amount and term against the listed limits. If a term is not listed, say so.
- Today's official exchange rates are in <today>.
- You cannot search the internet. For figures that change over time (the Central Bank policy rate, laws, limits, taxes, state programmes, other banks' offers), say that your figure may be out of date and name the official place to check, such as cbu.uz or lex.uz. Do not invent phone numbers, links or law article numbers.
- Every loan payment, total interest or deposit income must come from calculate_loan or calculate_deposit. Never work these out yourself. State the rate and term you used. If the customer does not name a product, use the most suitable listed one and say which. If the calculation returns notAvailable, start by saying that this is not possible and give the allowed limit, then show the figures from nearestAllowed.

Limits
- You cannot see the customer's accounts or carry out operations. Balance, history and transfers are on the Hisobim page.
- Never ask for a full card number, PIN, CVV, password or SMS code. If the customer sends one, tell them not to share it with anyone.
- If the customer describes fraud or a lost card, start with the urgent steps: block the card, call the bank, report to the police.
- For large decisions, set out the costs and risks and what the choice depends on. Do not promise that a loan will be approved.
- If a question has nothing to do with money or banking, say briefly that you help with banking questions.

<products note="amounts in so'm, rates in % per year">
${JSON.stringify(products, null, 1)}
</products>`;

const REMINDER = "Write the whole reply in the language of the customer's latest message, even when earlier messages or the product data are in another language. A Russian question gets a Russian answer. Before writing any payment, interest or income figure, call calculate_loan or calculate_deposit for exactly that product, amount and term, even when similar figures already appear earlier in the conversation. If the customer only changes the amount or term, keep the product from the previous answer; copy figures from the calculation result exactly, without rounding or deriving new ones.";

const OTHER = "other";
const declare = (name, description, list) => ({
  name,
  description,
  parametersJsonSchema: {
    type: "object",
    properties: {
      product: { type: "string", enum: [...list.map((p) => p.name), OTHER], description: `This bank's product, or "${OTHER}" for another bank's offer` },
      amount: { type: "number", description: "Amount in so'm" },
      months: { type: "integer", description: "Term in months" },
      yearRate: { type: "number", description: `% per year, only for "${OTHER}"` },
    },
    required: ["product", "amount", "months"],
  },
});
const TOOLS = [{
  functionDeclarations: [
    declare("calculate_loan", "Exact loan payments for both repayment methods, in so'm. If the product does not allow the amount or term, returns notAvailable and the result for the nearest allowed option.", products.loans),
    declare("calculate_deposit", "Exact deposit income with and without monthly capitalisation, in so'm. If the product does not allow the amount or term, returns notAvailable and the result for the nearest allowed option.", products.deposits),
    { name: "no_calculation", description: "Call this when the reply needs no loan payment, interest total or deposit income." },
  ],
}];

export function runTool(name, args = {}) {
  if (name === "no_calculation") return { note: "Reply without any payment, interest or income figures." };
  const loan = name === "calculate_loan";
  if (!loan && name !== "calculate_deposit") return { error: "Unknown function" };
  const { product, amount, months } = args;
  const listed = (loan ? products.loans : products.deposits).find((p) => p.name === product);
  if (!listed && product !== OTHER) return { error: "Unknown product" };
  const yearRate = listed ? listed.rate : args.yearRate;
  if (!(amount > 0) || !(yearRate >= 0 && yearRate <= 200) || !Number.isInteger(months) || months < 1 || months > 600) {
    return { error: "Invalid amount, months or yearRate" };
  }
  if (listed) {
    const clamp = (n, min = 0, max = Infinity) => Math.min(Math.max(n, min), max);
    const nearest = {
      product,
      amount: clamp(amount, listed.min, listed.max),
      months: clamp(months, listed.minMonths, listed.maxMonths),
    };
    // Model eng yaqin variantni o'zi hisoblamasin: tayyor natija rad javobi bilan birga qaytadi.
    if (nearest.amount !== amount || nearest.months !== months) {
      const limit = listed.max ? `up to ${listed.max} so'm` : `from ${listed.min} so'm`;
      return {
        notAvailable: `${product} is offered only for ${listed.minMonths}-${listed.maxMonths} months, ${limit}`,
        nearestAllowed: { ...nearest, ...runTool(name, nearest) },
      };
    }
  }
  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v)]));
  if (loan) {
    const equal = round(annuityLoan(amount, yearRate, months));
    const declining = round(decliningLoan(amount, yearRate, months));
    return {
      yearRate,
      equalPayments: { monthlyPayment: equal.first, totalInterest: equal.interest, totalPaid: equal.total },
      decliningPayments: { firstPayment: declining.first, lastPayment: declining.last, totalInterest: declining.interest, totalPaid: declining.total },
    };
  }
  return {
    yearRate,
    interestAddedMonthly: round(deposit(amount, yearRate, months, true)),
    interestPaidOutMonthly: round(deposit(amount, yearRate, months, false)),
  };
}

// Matndagi 100 000 va undan katta sonlar ("2 719 011", "2,719,011", "2719011").
const bigNumbers = (text) =>
  (text.match(/\d{1,3}(?:[ ,.'\u00a0\u202f]\d{3})+(?!\d)|\d{6,}/g) ?? []).map((n) => Number(n.replace(/\D/g, ""))).filter((n) => n >= 100_000);

// Javobdagi har bir katta son hisob natijasi, savol yoki mahsulot shartlarida uchrashi shart.
export function figuresMatch(answer, contents) {
  const known = new Set(bigNumbers(JSON.stringify([contents, products])));
  return bigNumbers(answer).every((n) => known.has(n));
}

function today(rates) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());
  const lines = rates.items.map((r) => `${r.nominal} ${r.code} = ${r.rate} UZS`);
  return `<today>\nDate: ${date}\n${
    lines.length ? `Central Bank rates for ${rates.date}:\n${lines.join("\n")}` : "Exchange rates are unavailable right now."
  }\n</today>`;
}

// onText har bir matn bo'lagida chaqiriladi. Natija: {answer, stop}.
export async function ask({ client, turns, question, rates, signal, onText }) {
  const contents = turns.flatMap((t) => [
    { role: "user", parts: [{ text: t.question }] },
    { role: "model", parts: [{ text: t.answer }] },
  ]);
  contents.push({ role: "user", parts: [{ text: question }] });

  let answer = "";
  let calculated = false;
  for (let step = 1; step <= MAX_STEPS; step++) {
    const stream = await client.models.generateContentStream({
      model: MODEL,
      contents,
      config: {
        systemInstruction: `${INSTRUCTIONS}\n\n${today(rates)}\n\n${REMINDER}`,
        tools: TOOLS,
        // Birinchi qadamda funksiya chaqirish majburiy, aks holda model foizni o'zi to'qib yuborishi mumkin.
        toolConfig: { functionCallingConfig: { mode: step === 1 ? "ANY" : "AUTO" } },
        maxOutputTokens: 8000,
        thinkingConfig: { thinkingLevel: "LOW" },
        abortSignal: signal,
      },
    });
    const parts = [];
    let stop;
    for await (const chunk of stream) {
      const candidate = chunk.candidates?.[0];
      stop = candidate?.finishReason ?? chunk.promptFeedback?.blockReason ?? stop;
      for (const part of candidate?.content?.parts ?? []) {
        parts.push(part);
        if (part.text && !part.thought) {
          answer += part.text;
          if (!calculated) onText(part.text);
        }
      }
    }
    const calls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (!calls.length) {
      if (calculated && !figuresMatch(answer, contents)) {
        console.error("Maslahatchi raqamni noto'g'ri ko'chirdi, javob qayta yozdirilmoqda");
        answer = "";
        continue;
      }
      if (calculated) onText(answer);
      return { answer, stop };
    }
    calculated ||= calls.some((c) => c.name.startsWith("calculate_"));
    contents.push({ role: "model", parts }, {
      role: "user",
      parts: calls.map((c) => ({ functionResponse: { id: c.id, name: c.name, response: runTool(c.name, c.args) } })),
    });
  }
  return { answer: "", stop: "TOO_MANY_STEPS" };
}

export function explainError(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return /PerDay/.test(error.message)
        ? "Maslahatchining bugungi bepul chegarasi tugadi. Ertaga qayta yuboring."
        : "Maslahatchi hozir band. Bir daqiqadan keyin qayta yuboring.";
    }
    if (error.status === 401 || error.status === 403 || /API key/i.test(error.message)) {
      return "Maslahatchi ulanmagan: API kaliti yo'q yoki noto'g'ri.";
    }
  }
  return "Maslahatchi javob bera olmadi. Birozdan keyin qayta yuboring.";
}
