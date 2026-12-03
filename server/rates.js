const URL_CBU = "https://cbu.uz/uz/arkhiv-kursov-valyut/json/";
const SHOWN = ["USD", "EUR", "RUB", "GBP", "CNY", "KZT"];
const HOUR = 60 * 60 * 1000;
let cache = { date: null, items: [] };
let nextTry = 0;

// Markaziy bank kurslari. Sayt javob bermasa, oxirgi olingan kurs qaytadi.
export async function getRates() {
  if (Date.now() < nextTry) return cache;
  try {
    const response = await fetch(URL_CBU, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const list = await response.json();
    const items = SHOWN.map((code) => list.find((r) => r.Ccy === code))
      .filter(Boolean)
      .map((r) => ({ code: r.Ccy, nominal: Number(r.Nominal), rate: Number(r.Rate), diff: Number(r.Diff) }));
    cache = { date: list[0].Date, items };
    nextTry = Date.now() + HOUR;
  } catch (error) {
    console.error("Valyuta kursini olib bo'lmadi:", error.message);
    nextTry = Date.now() + 60_000;
  }
  return cache;
}
