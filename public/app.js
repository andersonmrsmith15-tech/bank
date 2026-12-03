import { marked } from "./vendor/marked.js";
import DOMPurify from "./vendor/purify.js";
import { annuityLoan, decliningLoan, deposit } from "./calc.js";

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const group = (n, decimals = 0) => {
  const [whole, part] = Math.abs(n).toFixed(decimals).split(".");
  return whole.replace(/\B(?=(\d{3})+$)/g, " ") + (part ? "," + part : "");
};
const som = (n) => `${group(n)} so'm`;
const toNumber = (value) => Number(value.replace(/\D/g, ""));

async function api(url, body, method = body ? "POST" : "GET") {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Server bilan aloqa yo'q. Internetni tekshirib, qayta urinib ko'ring.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(data.error ?? "So'rovni bajarib bo'lmadi. Qayta urinib ko'ring."), { status: response.status });
  }
  return data;
}

function showError(container, message) {
  const node = container.querySelector(".error");
  node.textContent = message ?? "";
  node.hidden = !message;
}

function groupWhileTyping(input) {
  input.addEventListener("input", () => {
    const n = toNumber(input.value);
    input.value = n ? group(n) : "";
  });
}

// --- Bo'limlar ---
const views = ["maslahatchi", "hisobim", "kalkulyator"];
function route() {
  const current = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : views[0];
  for (const view of views) {
    $("view-" + view).hidden = view !== current;
    const link = document.querySelector(`nav a[href="#${view}"]`);
    if (view === current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (current === "hisobim") loadAccount();
}
addEventListener("hashchange", route);

// --- Kurslar ---
api("/api/rates").then(({ date, items }) => {
  if (!items.length) return;
  $("rates").append(el("span", "", `Markaziy bank kursi, ${date}`));
  for (const r of items) {
    const item = el("span");
    item.append(el("b", "", r.nominal === 1 ? r.code : `${r.nominal} ${r.code}`), group(r.rate, 2));
    $("rates").append(item);
  }
  $("rates").hidden = false;
}).catch(() => {});

// --- Maslahatchi ---
const thread = $("thread");
const question = $("question");
let busy = false;

// Faqat matn elementlari: rasm yoki forma orqali ma'lumot tashqariga chiqmasin.
const CLEAN = {
  ALLOWED_TAGS: ["p", "br", "strong", "em", "del", "ul", "ol", "li", "h1", "h2", "h3", "h4", "table", "thead", "tbody", "tr", "th", "td", "a", "code", "pre", "blockquote", "hr"],
  ALLOWED_ATTR: ["href", "start"],
};
function renderText(node, text) {
  node.innerHTML = DOMPurify.sanitize(marked.parse(text), CLEAN);
  for (const link of node.querySelectorAll("a")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
}

function addTurn(text) {
  $("welcome").hidden = true;
  const answer = el("div", "answer");
  const body = el("div", "text");
  answer.append(body);
  $("messages").append(el("div", "question", text), answer);
  return { answer, body };
}

const nearBottom = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
const toBottom = () => { thread.scrollTop = thread.scrollHeight; };

function setBusy(value) {
  busy = value;
  $("send").disabled = value;
  $("clear").disabled = value;
  $("messages").setAttribute("aria-busy", value);
}

async function askAdvisor(text) {
  if (busy || !text) return;
  setBusy(true);
  const { answer, body } = addTurn(text);
  const status = el("p", "status", "Javob tayyorlanmoqda…");
  answer.append(status);
  question.value = "";
  resize();
  toBottom();

  let received = "";
  let finished = false;
  let frame = 0;
  const paint = () => {
    frame = 0;
    const follow = nearBottom();
    renderText(body, received);
    if (follow) toBottom();
  };
  const fail = (message) => {
    finished = true;
    cancelAnimationFrame(frame);
    body.replaceChildren();
    status.remove();
    answer.append(el("p", "error", message));
    if (!question.value) question.value = text;
    resize();
  };
  const onEvent = (event) => {
    if (event.type === "text") {
      received += event.text;
      status.hidden = true;
      frame ||= requestAnimationFrame(paint);
    } else if (event.type === "error") {
      fail(event.message);
    } else if (event.type === "done") {
      finished = true;
      cancelAnimationFrame(frame);
      status.remove();
      const follow = nearBottom();
      renderText(body, received);
      if (event.truncated) answer.append(el("p", "status", "Javob uzun bo'lgani uchun to'xtadi. Davomini so'rashingiz mumkin."));
      $("clear").hidden = false;
      if (follow) toBottom();
    }
  };

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: text }),
    });
    if (!response.ok) {
      fail((await response.json().catch(() => ({}))).error ?? "Savol yuborilmadi. Qayta urinib ko'ring.");
    } else {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (buffer + value).split("\n");
        buffer = lines.pop();
        for (const line of lines) onEvent(JSON.parse(line));
      }
      if (!finished) fail("Aloqa uzildi. Savolni qayta yuboring.");
    }
  } catch {
    if (!finished) fail("Aloqa uzildi. Savolni qayta yuboring.");
  }
  setBusy(false);
}

function resize() {
  question.style.height = "auto";
  question.style.height = question.scrollHeight + 2 + "px";
}
question.addEventListener("input", resize);
question.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("ask").requestSubmit();
  }
});
$("ask").addEventListener("submit", (event) => {
  event.preventDefault();
  askAdvisor(question.value.trim());
});
$("samples").addEventListener("click", (event) => {
  if (event.target.matches("button")) askAdvisor(event.target.textContent);
});
function resetChat() {
  $("messages").replaceChildren();
  $("welcome").hidden = false;
  $("clear").hidden = true;
}
$("clear").addEventListener("click", async () => {
  await api("/api/chat", undefined, "DELETE").then(resetChat).catch(() => {});
});
api("/api/chat").then((turns) => {
  if (busy) return;
  for (const turn of turns) {
    renderText(addTurn(turn.question).body, turn.answer);
  }
  $("clear").hidden = !turns.length;
  toBottom();
}).catch(() => {});

// --- Hisob ---
let registering = false;
let pending = null;

async function loadAccount() {
  try {
    const me = await api("/api/me");
    $("owner").textContent = me.name;
    $("balance").textContent = som(me.balance);
    $("card").textContent = me.card.replace(/(\d{4})(?=\d)/g, "$1 ");
    $("history").replaceChildren(...me.history.map((t) => {
      const row = el("li");
      const who = el("span", "", t.party ?? "Sinov mablag'i");
      const d = new Date(t.created);
      const two = (n) => String(n).padStart(2, "0");
      who.append(el("small", "", `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`));
      row.append(who, el("span", t.outgoing ? "" : "in", (t.outgoing ? "−" : "+") + som(t.amount)));
      return row;
    }));
    $("guest").hidden = true;
    $("account").hidden = false;
  } catch (error) {
    $("account").hidden = true;
    $("guest").hidden = false;
    showError($("auth"), error.status === 401 ? null : error.message);
  }
}

$("auth-switch").addEventListener("click", () => {
  registering = !registering;
  $("name-row").hidden = !registering;
  $("name").required = registering;
  $("password").autocomplete = registering ? "new-password" : "current-password";
  $("auth-title").textContent = registering ? "Hisob ochish" : "Hisobga kirish";
  $("auth-submit").textContent = registering ? "Hisob ochish" : "Kirish";
  $("auth-switch").textContent = registering ? "Hisobim bor, kirish" : "Hisob ochish";
  showError($("auth"));
});
$("auth").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("auth-submit").disabled = true;
  showError($("auth"));
  try {
    await api(registering ? "/api/register" : "/api/login", Object.fromEntries(new FormData($("auth"))));
    $("auth").reset();
    await loadAccount();
  } catch (error) {
    showError($("auth"), error.message);
  }
  $("auth-submit").disabled = false;
});
$("logout").addEventListener("click", async () => {
  await api("/api/logout", {}).then(() => {
    resetChat();
    closeConfirm();
    $("transfer").reset();
    $("sent").hidden = true;
  }).catch(() => {});
  loadAccount();
});

groupWhileTyping($("amount"));
$("to-card").addEventListener("input", () => {
  $("to-card").value = $("to-card").value.replace(/\D/g, "").slice(0, 16).replace(/(\d{4})(?=\d)/g, "$1 ");
});
function closeConfirm() {
  pending = null;
  $("confirm").hidden = true;
  $("transfer").hidden = false;
}
$("transfer").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("sent").hidden = true;
  showError($("transfer"));
  $("check").disabled = true;
  const card = $("to-card").value;
  const amount = toNumber($("amount").value);
  try {
    const { name } = await api("/api/recipient", { card });
    pending = { card, amount, name, key: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("") };
    $("confirm-text").textContent = `${name} kartasiga ${som(amount)} o'tkaziladi.`;
    showError($("confirm"));
    $("transfer").hidden = true;
    $("confirm").hidden = false;
    $("confirm-yes").focus();
  } catch (error) {
    showError($("transfer"), error.message);
  }
  $("check").disabled = false;
});
$("confirm-no").addEventListener("click", closeConfirm);
$("confirm-yes").addEventListener("click", async () => {
  $("confirm-yes").disabled = true;
  try {
    const { card, amount, name, key } = pending;
    await api("/api/transfer", { card, amount, key });
    $("sent").textContent = `${som(amount)} o'tkazildi. Qabul qiluvchi: ${name}`;
    $("sent").hidden = false;
    $("transfer").reset();
    closeConfirm();
    await loadAccount();
  } catch (error) {
    showError($("confirm"), error.message);
  }
  $("confirm-yes").disabled = false;
});

// --- Kalkulyator ---
groupWhileTyping($("calc-amount"));
const products = await fetch("products.json").then((r) => r.json());
const options = [
  ...products.loans.map((p) => ({ ...p, loan: true })),
  ...products.deposits.map((p) => ({ ...p, loan: false })),
];
$("product").append(...options.map((p, i) => new Option(`${p.loan ? "" : "Omonat: "}${p.name}, ${p.rate}%`, i)));

function setMethods() {
  const p = options[$("product").value];
  $("method-label").textContent = p.loan ? "To'lov usuli" : "Foizlar";
  $("method").replaceChildren(...(p.loan
    ? [new Option("Har oy teng to'lov (annuitet)", "a"), new Option("Kamayib boruvchi to'lov (differensial)", "b")]
    : [new Option("Har oy omonatga qo'shiladi", "a"), new Option("Har oy kartaga to'lanadi", "b")]));
  $("product-note").textContent = p.note;
  $("calc-months").min = p.minMonths;
  $("calc-months").max = p.maxMonths;
}
function calculate() {
  const p = options[$("product").value];
  const amount = toNumber($("calc-amount").value);
  const months = Number($("calc-months").value);
  let problem = "";
  if (!Number.isInteger(months) || months < p.minMonths || months > p.maxMonths) problem = `Muddat ${p.minMonths} oydan ${p.maxMonths} oygacha bo'lsin.`;
  else if (p.loan && amount > p.max) problem = `Eng katta summa ${som(p.max)}.`;
  else if (!amount || (!p.loan && amount < p.min)) problem = p.loan ? "Summani kiriting." : `Eng kam summa ${som(p.min)}.`;
  $("result-label").textContent = problem || (p.loan ? ($("method").value === "a" ? "Oylik to'lov" : "Birinchi oy to'lovi") : "Muddat oxirida jami");
  $("result-main").textContent = "";
  $("result-rows").replaceChildren();
  if (problem) return;

  let main, rows;
  if (p.loan) {
    const declining = $("method").value === "b";
    const r = (declining ? decliningLoan : annuityLoan)(amount, p.rate, months);
    main = r.first;
    rows = [...(declining ? [["Oxirgi oy to'lovi", r.last]] : []), ["Jami foiz", r.interest], ["Jami to'lov", r.total]];
  } else {
    const r = deposit(amount, p.rate, months, $("method").value === "a");
    main = r.total;
    rows = [["Daromad", r.interest], ["Oyiga o'rtacha", r.interest / months]];
  }
  $("result-main").textContent = som(main);
  $("result-rows").append(...rows.map(([label, value]) => {
    const row = el("div");
    row.append(el("dt", "", label), el("dd", "", som(value)));
    return row;
  }));
}
$("product").addEventListener("change", setMethods);
$("calc").addEventListener("input", calculate);
$("calc").addEventListener("submit", (event) => event.preventDefault());
setMethods();
calculate();
route();
