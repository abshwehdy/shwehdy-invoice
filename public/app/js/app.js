import { CURRENCIES, computeTotals, formatMoney, addDays, num } from "./calc.js";
import { renderSheet, esc, fmtDate } from "./render.js";

/* ============================== basics ============================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const main = $("#main");
const S = { issuers: [], clients: [], banks: [], email: "" };
let leaveHook = null;

const pad2 = (n) => String(n).padStart(2, "0");
function today() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
const byId = (list, id) => list.find((x) => x.id === Number(id)) || null;
// internal name first: it's what you call them; the printed names are for the invoice
const nameOf = (r) => (r ? r.internal_name || r.name_en || r.name_ar || r.label || "(unnamed)" : "");
const printedName = (r) => (r ? [r.name_en, r.name_ar].filter(Boolean).join(" · ") : "");
const INTERNAL = (what) => ({ k: "internal_name", label: "Internal name", help: `Only for you — used in lists, menus and search. Never printed. The ${what} name below is what prints.` });
const METHOD_NAMES = { bank: "Bank transfer", cash: "Cash", paypal: "PayPal", wise: "Wise", revolut: "Revolut", link: "Online link", crypto: "Crypto" };
const bankName = (b) => {
  if (!b) return "";
  if (b.label) return b.label;
  const m = b.method || "bank";
  if (m === "bank") return b.bank_en || b.bank_ar || b.iban || `Bank account #${b.id}`;
  if (m === "crypto") return [b.crypto_asset, b.crypto_network].filter(Boolean).join(" ") || "Crypto";
  if (m === "link") return b.provider || "Online link";
  return METHOD_NAMES[m];
};
const money = (v, cur) => `${formatMoney(v, cur)} ${cur}`;

async function api(method, path, body) {
  const opt = { method, headers: { "X-App": "1" }, credentials: "same-origin" };
  if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch("/app/api/" + path, opt); }
  catch { throw new Error("Couldn't reach the server — your sign-in may have expired. Reload the page."); }
  if (r.redirected || (r.headers.get("Content-Type") || "").includes("text/html")) throw new Error("Your sign-in expired. Reload the page to sign in again.");
  let data = null;
  try { data = await r.json(); } catch {}
  if (!r.ok) throw new Error((data && data.error) || `Request failed (${r.status})`);
  return data;
}

let toastTimer;
function toast(msg, err = false) {
  let el = $(".toast");
  if (!el) { el = document.createElement("div"); el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.toggle("err", err);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), err ? 6000 : 2200);
}
const fail = (e) => toast(e.message || String(e), true);

function opts(list, sel, blank) {
  return (blank != null ? `<option value="">${esc(blank)}</option>` : "") +
    list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("");
}
const curOpts = () => Object.keys(CURRENCIES).map((c) => [c, c]);
const langOpts = [["en", "English"], ["ar", "العربية"]];
const activeIssuers = (keep) => S.issuers.filter((i) => !i.archived || i.id === Number(keep));
const activeClients = (keep) => S.clients.filter((i) => !i.archived || i.id === Number(keep));
const banksFor = (issuerId, keep) =>
  S.banks.filter((b) => (!b.archived && (!b.issuer_id || b.issuer_id === Number(issuerId))) || b.id === Number(keep));

/* ============================== router ============================== */

async function route() {
  if (leaveHook) { try { await leaveHook(); } catch {} leaveHook = null; }
  const raw = location.hash.slice(1) || "/";
  const [path, qs] = raw.split("?");
  const params = new URLSearchParams(qs || "");
  const p = path.split("/").filter(Boolean);
  const section = { "": "invoices", quotes: "quotes", clients: "clients", issuers: "issuers", banks: "banks" }[p[0] || ""];
  $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === section));
  main.className = "";
  window.scrollTo(0, 0);
  try {
    if (!p.length) return await listView("invoice");
    if (p[0] === "quotes") return await listView("quote");
    if (["clients", "issuers", "banks"].includes(p[0])) return entityView(p[0], p[1]);
    if (p[0] === "doc" && p[1]) return await editor(Number(p[1]));
    if (p[0] === "new") return await editor(null, p[1] === "quote" ? "quote" : "invoice", params);
    main.innerHTML = `<div class="empty">Page not found. <a href="#/">Back to invoices</a></div>`;
  } catch (e) {
    main.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

/* ============================== list ============================== */

const STATUSES = {
  invoice: [["", "All"], ["open", "Open"], ["draft", "Draft"], ["unpaid", "Unpaid"], ["partial", "Partly paid"], ["overdue", "Overdue"], ["paid", "Paid"], ["void", "Void"]],
  quote: [["", "All"], ["draft", "Draft"], ["sent", "Sent"], ["accepted", "Accepted"], ["declined", "Declined"], ["expired", "Expired"], ["converted", "Converted"]],
};
const STATUS_LABEL = { draft: "Draft", unpaid: "Unpaid", partial: "Partly paid", overdue: "Overdue", paid: "Paid", void: "Void",
  sent: "Sent", accepted: "Accepted", declined: "Declined", expired: "Expired", converted: "Converted", issued: "Issued" };
const pill = (s) => `<span class="st ${esc(s)}">${esc(STATUS_LABEL[s] || s)}</span>`;

function moneyLines(obj) {
  const keys = Object.keys(obj || {}).filter((k) => obj[k]);
  if (!keys.length) return "0";
  return keys.map((c) => `<div>${esc(formatMoney(obj[c], c))} <small>${esc(c)}</small></div>`).join("");
}

async function listView(kind) {
  const key = "filters." + kind;
  let f = {};
  try { f = JSON.parse(sessionStorage.getItem(key) || "{}"); } catch {}
  const isInv = kind === "invoice";

  if (!S.issuers.length) {
    main.innerHTML = `
      <div class="bar"><h2 class="page">Welcome</h2></div>
      <div class="card" style="max-width:640px">
        <p style="margin-top:0"><b>Three quick steps before your first invoice:</b></p>
        <ol style="line-height:2">
          <li><a href="#/issuers/new">Add a header</a> — you, or a company you work for (full address, logo, numbering).</li>
          <li><a href="#/banks/new">Add a payment method</a> — bank account, cash, PayPal / Wise / Revolut link or crypto wallet.</li>
          <li><a href="#/clients/new">Add a client</a> — who you're billing, with their address.</li>
        </ol>
      </div>`;
    return;
  }

  main.innerHTML = `
    <div class="bar">
      <h2 class="page">${isInv ? "Invoices" : "Quotations"}</h2><span class="grow"></span>
      <a class="btn" id="exp" href="#">Export CSV</a>
      <a class="btn primary" href="#/new/${kind}">+ New ${isInv ? "invoice" : "quotation"}</a>
    </div>
    <div class="cards" id="cards"></div>
    <div class="bar">
      <div class="chips" id="chips">${STATUSES[kind].map(([v, l]) => `<button class="chip ${(f.status || "") === v ? "on" : ""}" data-s="${v}">${l}</button>`).join("")}</div>
      <span class="grow"></span>
      <select id="fIssuer" style="width:auto">${opts(S.issuers.map((i) => [i.id, nameOf(i)]), f.issuer, "All headers")}</select>
      <select id="fClient" style="width:auto;max-width:200px">${opts(S.clients.map((c) => [c.id, nameOf(c)]), f.client, "All clients")}</select>
      <input id="fq" type="search" placeholder="Search number, client, subject…" value="${esc(f.q || "")}" style="width:240px">
    </div>
    <div class="tbl-wrap" id="tbl"><div class="empty">Loading…</div></div>`;

  const qs = () => {
    const p = new URLSearchParams({ kind });
    if (f.status) p.set("status", f.status);
    if (f.issuer) p.set("issuer", f.issuer);
    if (f.client) p.set("client", f.client);
    if (f.q) p.set("q", f.q);
    return p.toString();
  };

  async function load() {
    sessionStorage.setItem(key, JSON.stringify(f));
    $("#exp").href = "/app/api/export.csv?" + qs();
    const rows = await api("GET", "documents?" + qs());
    const tbl = $("#tbl");
    if (!tbl) return;
    if (!rows.length) {
      tbl.innerHTML = `<div class="empty">Nothing here yet. <a href="#/new/${kind}">Create ${isInv ? "an invoice" : "a quotation"}</a>.</div>`;
      return;
    }
    tbl.innerHTML = `<table class="list"><thead><tr>
        <th>Number</th><th>Date</th><th>Client</th><th class="hide-sm">Header</th><th class="hide-sm">${isInv ? "Due" : "Valid until"}</th>
        <th class="num">Total</th>${isInv ? `<th class="num">Balance</th>` : ""}<th>Status</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-id="${r.id}" tabindex="0">
        <td><b>${esc(r.number || "Draft")}</b>${r.title ? `<div class="note" style="margin:0">${esc(r.title)}</div>` : ""}</td>
        <td class="mono">${esc(r.issue_date)}</td>
        <td>${esc(r.client_internal || r.client_en || r.client_ar || "—")}</td>
        <td class="hide-sm"><span class="dot" style="background:${esc(r.issuer_color || "#999")}"></span>${esc(r.issuer_internal || r.issuer_en || r.issuer_ar || "")}</td>
        <td class="mono hide-sm">${esc(r.due_date || "")}</td>
        <td class="num">${esc(money(r.total, r.currency))}</td>
        ${isInv ? `<td class="num">${r.status === "draft" || r.status === "void" ? "" : esc(money(r.balance, r.currency))}</td>` : ""}
        <td>${pill(r.display_status)}${r.share_enabled && r.view_count ? ` <span class="note" title="Opened ${r.view_count}× by the client">👁 ${r.view_count}</span>` : ""}</td></tr>`).join("")}
      </tbody></table>`;
  }

  async function cards() {
    const s = await api("GET", "summary");
    const c = $("#cards");
    if (!c) return;
    c.innerHTML = isInv ? `
      <div class="card"><div class="k">Outstanding</div><div class="v">${moneyLines(s.outstanding)}</div></div>
      <div class="card"><div class="k">Overdue · ${s.overdue_count} invoice${s.overdue_count === 1 ? "" : "s"}</div><div class="v ${s.overdue_count ? "bad" : ""}">${moneyLines(s.overdue)}</div></div>
      <div class="card"><div class="k">Invoiced this month</div><div class="v">${moneyLines(s.invoiced_month)}</div></div>
      <div class="card"><div class="k">Invoiced this year</div><div class="v">${moneyLines(s.invoiced_year)}</div></div>` : `
      <div class="card"><div class="k">Open quotations</div><div class="v">${s.open_quotes}</div></div>
      <div class="card"><div class="k">Drafts (all)</div><div class="v">${s.drafts}</div></div>`;
  }

  $("#chips").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    f.status = b.dataset.s;
    $$("#chips .chip").forEach((x) => x.classList.toggle("on", x === b));
    load().catch(fail);
  });
  $("#fIssuer").addEventListener("change", (e) => { f.issuer = e.target.value; load().catch(fail); });
  $("#fClient").addEventListener("change", (e) => { f.client = e.target.value; load().catch(fail); });
  let qt;
  $("#fq").addEventListener("input", (e) => { clearTimeout(qt); qt = setTimeout(() => { f.q = e.target.value.trim(); load().catch(fail); }, 250); });
  $("#tbl").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) location.hash = "#/doc/" + tr.dataset.id; });
  $("#tbl").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr && e.key === "Enter") location.hash = "#/doc/" + tr.dataset.id; });

  await Promise.all([load(), cards()]);
}

/* ============================== images ============================== */

function readAsDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Couldn't read that image")); i.src = src; });
}
async function processImage(file) {
  if (file.type === "image/svg+xml") {
    if (file.size > 300_000) throw new Error("SVG is too large (max 300 KB)");
    return readAsDataURL(file);
  }
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Use a PNG, JPEG, WebP or SVG image");
  const img = await loadImg(await readAsDataURL(file));
  let max = 1000;
  for (;;) {
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    let out = c.toDataURL("image/png");
    if (out.length > 850_000) out = c.toDataURL("image/webp", 0.9);
    if (out.length <= 850_000 || max < 200) return out;
    max = Math.round(max * 0.7);
  }
}
/* ============================== entities ============================== */

const sel = (k, label, optsFn, blank, extra = {}) => ({ k, label, type: "select", opts: optsFn, blank, ...extra });
const ADDRESS_FIELDS = [
  { row: [{ k: "address_en", label: "Street address (English)", type: "textarea", help: "Building, street, district" },
          { k: "address_ar", label: "العنوان (عربي)", type: "textarea", dir: "rtl" }] },
  { row3: [{ k: "city_en", label: "City (English)" }, { k: "city_ar", label: "المدينة", dir: "rtl" }, { k: "postal_code", label: "Postal code", dir: "ltr" }] },
  { row: [{ k: "country_en", label: "Country (English)" }, { k: "country_ar", label: "الدولة", dir: "rtl" }] },
];

const ENT = {
  clients: {
    title: "Clients", one: "client",
    cols: [["Name", (r) => `<b>${esc(nameOf(r))}</b>` + (r.internal_name && printedName(r) ? `<div class="note" style="margin:0">${esc(printedName(r))}</div>` : "")],
           ["Email", (r) => esc(r.email)], ["Phone", (r) => esc(r.phone)], ["Terms", (r) => `${r.terms_days} days`]],
    fields: () => [
      INTERNAL("client"),
      { row: [{ k: "name_en", label: "Name on invoice (English)" }, { k: "name_ar", label: "الاسم على الفاتورة (عربي)", dir: "rtl" }] },
      { k: "contact", label: "Contact person" },
      ...ADDRESS_FIELDS,
      { row: [{ k: "email", label: "Email", dir: "ltr" }, { k: "phone", label: "Phone", dir: "ltr" }] },
      { k: "tax_id", label: "Tax / registration no." },
      { sep: "Defaults for new invoices" },
      { row: [sel("default_issuer_id", "Header", () => activeIssuers().map((i) => [i.id, nameOf(i)]), "—"),
              sel("default_bank_id", "Payment method", () => S.banks.filter((b) => !b.archived).map((b) => [b.id, bankName(b)]), "—")] },
      { row3: [sel("default_currency", "Currency", curOpts, "—"), sel("default_lang", "Language", () => langOpts, "—"),
               { k: "terms_days", label: "Pay within (days)", type: "number" }] },
      { k: "notes", label: "Private notes", type: "textarea", help: "Only for you — never printed." },
    ],
    links: (r) => `<a class="btn small" href="#/new/invoice?client=${r.id}">+ Invoice</a> <a class="btn small" href="#/new/quote?client=${r.id}">+ Quotation</a>`,
  },
  issuers: {
    title: "Headers", one: "header",
    intro: "A header is who the invoice comes from: you, or one of the companies you work for. Each has its own name, full address, logo and numbering.",
    cols: [["Name", (r) => `<span class="dot" style="background:${esc(r.color)}"></span><b>${esc(nameOf(r))}</b>` + (r.internal_name && printedName(r) ? `<div class="note" style="margin:0">${esc(printedName(r))}</div>` : "")],
           ["Numbering", (r) => esc(numberPreview(r))], ["Currency", (r) => esc(r.default_currency)]],
    fields: () => [
      INTERNAL("header"),
      { row: [{ k: "name_en", label: "Name on invoice (English)" }, { k: "name_ar", label: "الاسم على الفاتورة (عربي)", dir: "rtl" }] },
      { sep: "Full address (printed under the name)" },
      ...ADDRESS_FIELDS,
      { sep: "Contact" },
      { row3: [{ k: "phone", label: "Phone", dir: "ltr" }, { k: "email", label: "Email", dir: "ltr" }, { k: "website", label: "Website", dir: "ltr" }] },
      { k: "tax_id", label: "Tax / registration no." },
      { sep: "Branding" },
      { k: "logo", label: "Logo (optional)", type: "image" },
      { k: "color", label: "Accent colour", type: "color" },
      { sep: "Numbering" },
      { row: [{ k: "invoice_prefix", label: "Invoice prefix", dir: "ltr" }, { k: "quote_prefix", label: "Quotation prefix", dir: "ltr" }] },
      { row: [{ k: "start_number", label: "First invoice number", type: "number", help: "e.g. 21 if 20 were already issued by hand" },
              { k: "pad", label: "Digits", type: "number" }] },
      { k: "yearly_reset", label: "Include the year and restart numbering each January", type: "check" },
      { html: (r) => `<p class="note" id="numPrev">Next invoice looks like <b>${esc(numberPreview(r))}</b></p>` },
      { sep: "Defaults" },
      { row3: [sel("default_currency", "Currency", curOpts), sel("default_lang", "Language", () => langOpts),
               sel("default_bank_id", "Payment method", () => S.banks.filter((b) => !b.archived).map((b) => [b.id, bankName(b)]), "—")] },
      { row: [{ k: "terms_en", label: "Terms (English)", type: "textarea" }, { k: "terms_ar", label: "الشروط (عربي)", type: "textarea", dir: "rtl" }] },
      { row: [{ k: "footer_en", label: "Footer (English)", type: "textarea", help: "Small print at the bottom, e.g. commercial register no." },
              { k: "footer_ar", label: "التذييل (عربي)", type: "textarea", dir: "rtl" }] },
    ],
    links: (r) => `<a class="btn small" href="#/new/invoice?issuer=${r.id}">+ Invoice</a>`,
    defaults: { country_en: "Libya", country_ar: "ليبيا", color: "#0e6357", invoice_prefix: "INV", quote_prefix: "QUO", start_number: 1, pad: 3, yearly_reset: 1, default_currency: "LYD", default_lang: "en" },
  },
  banks: {
    title: "Payment methods", one: "payment method",
    intro: "How clients pay you: bank transfer, cash, a PayPal / Wise / Revolut link, or a crypto wallet. Choose one on each invoice; links and wallet addresses print with a QR code.",
    cols: [["Method", (r) => esc(METHOD_NAMES[r.method || "bank"])], ["Name", (r) => esc(bankName(r))],
           ["Details", (r) => esc(r.method === "crypto" ? short(r.wallet_address) : ["paypal", "wise", "revolut", "link"].includes(r.method) ? r.pay_url.replace(/^https:\/\//, "") : r.method === "cash" ? "" : r.iban || r.account_no)],
           ["Header", (r) => esc(r.issuer_id ? nameOf(byId(S.issuers, r.issuer_id)) : "Any")]],
    fields: () => {
      const is = (...m) => (r) => m.includes(r.method || "bank");
      return [
        sel("method", "Type", () => Object.entries({ bank: "Bank transfer", cash: "Cash", paypal: "PayPal link", wise: "Wise link", revolut: "Revolut link", link: "Other payment link", crypto: "Cryptocurrency wallet" })),
        { k: "label", label: "Name in your list", help: "Just for you, e.g. “Nuran — LYD” or “USDT (TRC20)”" },
        { row: [sel("issuer_id", "Use with header", () => activeIssuers().map((i) => [i.id, nameOf(i)]), "Any header"),
                sel("currency", "Currency", curOpts, "Any")] },

        { sep: "Beneficiary", when: is("bank") },
        { row: [{ k: "holder_en", label: "Beneficiary name (English)" }, { k: "holder_ar", label: "اسم المستفيد (عربي)", dir: "rtl" }], when: is("bank") },
        { row: [{ k: "holder_address_en", label: "Beneficiary address (English)", type: "textarea" },
                { k: "holder_address_ar", label: "عنوان المستفيد (عربي)", type: "textarea", dir: "rtl" }], when: is("bank") },
        { sep: "Bank", when: is("bank") },
        { row: [{ k: "bank_en", label: "Bank name (English)" }, { k: "bank_ar", label: "اسم المصرف (عربي)", dir: "rtl" }], when: is("bank") },
        { row: [{ k: "branch_en", label: "Branch (English)" }, { k: "branch_ar", label: "الفرع (عربي)", dir: "rtl" }], when: is("bank") },
        { row: [{ k: "bank_address_en", label: "Bank address (English)", type: "textarea" },
                { k: "bank_address_ar", label: "عنوان المصرف (عربي)", type: "textarea", dir: "rtl" }], when: is("bank") },
        { sep: "Account", when: is("bank") },
        { k: "account_no", label: "Account number", dir: "ltr", when: is("bank") },
        { row: [{ k: "iban", label: "IBAN", dir: "ltr" }, { k: "swift", label: "SWIFT / BIC", dir: "ltr" }], when: is("bank") },
        { k: "routing_code", label: "Routing / sort code", dir: "ltr", help: "Only if the bank uses one (ABA, sort code, BSB…)", when: is("bank") },
        { sep: "For international transfers (optional)", when: is("bank") },
        { row: [{ k: "intermediary_bank", label: "Intermediary / correspondent bank" }, { k: "intermediary_swift", label: "Intermediary SWIFT", dir: "ltr" }], when: is("bank") },

        { k: "provider", label: "Provider name", help: "Printed as the title, e.g. “Stripe” or “Payoneer”", when: is("link") },
        { k: "pay_url", label: "Payment link", dir: "ltr", when: is("paypal", "wise", "revolut", "link"),
          help: "e.g. https://paypal.me/yourname · https://wise.com/pay/me/yourname · https://revolut.me/yourname — printed as a link and a QR code" },
        { k: "paypal_amount", label: "Add the invoice amount to the PayPal.me link (USD, EUR, GBP, AED invoices)", type: "check", when: is("paypal") },

        { row: [{ k: "crypto_asset", label: "Coin / token", dir: "ltr", help: "e.g. USDT, USDC, BTC, ETH" },
                { k: "crypto_network", label: "Network", dir: "ltr", help: "e.g. TRC20, ERC20, BEP20, Bitcoin" }], when: is("crypto") },
        { k: "wallet_address", label: "Wallet address", dir: "ltr", help: "Printed in full and as a QR code. Double-check it — crypto payments can't be reversed.", when: is("crypto") },
        { k: "crypto_memo", label: "Memo / tag (only if your wallet needs one)", dir: "ltr", when: is("crypto") },

        { row: [{ k: "extra_en", label: "Note (English)", type: "textarea", help: "Printed under this method, e.g. “Please quote the invoice number”" },
                { k: "extra_ar", label: "ملاحظة (عربي)", type: "textarea", dir: "rtl" }] },
      ];
    },
    defaults: { method: "bank", paypal_amount: 1 },
  },
};

function validLink(v) {
  try { const u = new URL(/^https?:\/\//i.test(v) ? v : "https://" + v); return u.protocol === "https:" && u.hostname.includes("."); } catch { return false; }
}
const short = (x) => (x && x.length > 22 ? x.slice(0, 10) + "…" + x.slice(-8) : x || "");

function numberPreview(r) {
  const yearly = Number(r.yearly_reset) === 1 || r.yearly_reset === true;
  const n = String(Math.max(1, num(r.start_number) || 1)).padStart(Math.max(1, num(r.pad) || 1), "0");
  const p = r.invoice_prefix ? r.invoice_prefix + "-" : "";
  return yearly ? `${p}${today().slice(0, 4)}-${n}` : `${p}${n}`;
}

function fieldHtml(f, rec) {
  const v = rec[f.k] ?? "";
  const dir = f.dir ? ` dir="${f.dir}"` : "";
  const help = f.help ? `<small>${esc(f.help)}</small>` : "";
  if (f.type === "check") return `<label class="check"><input type="checkbox" data-k="${f.k}" ${Number(v) ? "checked" : ""}> ${esc(f.label)}</label>`;
  if (f.type === "image") {
    return `<label class="f"><span>${esc(f.label)}</span><div class="imgfield">
      <div class="thumb">${v ? `<img src="${esc(v)}" alt="">` : `<small class="note">none</small>`}</div>
      <div class="ops"><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" data-img="${f.k}" hidden>
        <button type="button" class="btn small" data-pick="${f.k}">Upload…</button>
        ${v ? `<button type="button" class="btn small danger" data-clear="${f.k}">Remove</button>` : ""}
      </div></div>${help}</label>`;
  }
  let input;
  if (f.type === "textarea") input = `<textarea data-k="${f.k}"${dir} rows="3">${esc(v)}</textarea>`;
  else if (f.type === "select") input = `<select data-k="${f.k}">${opts(f.opts(), v, f.blank)}</select>`;
  else if (f.type === "color") input = `<input type="color" data-k="${f.k}" value="${esc(v || "#0e6357")}">`;
  else if (f.type === "number") input = `<input type="number" data-k="${f.k}" value="${esc(v)}" step="1" min="0">`;
  else input = `<input data-k="${f.k}" value="${esc(v)}"${dir}>`;
  return `<label class="f"><span>${esc(f.label)}</span>${input}${help}</label>`;
}

function formHtml(fields, rec) {
  return fields.filter((f) => !f.when || f.when(rec)).map((f) => {
    if (f.sep) return `<div class="s-label" style="color:var(--muted);margin:18px 0 10px">${esc(f.sep)}</div>`;
    if (f.html) return f.html(rec);
    if (f.row) return `<div class="grid2">${f.row.map((x) => fieldHtml(x, rec)).join("")}</div>`;
    if (f.row3) return `<div class="grid3">${f.row3.map((x) => fieldHtml(x, rec)).join("")}</div>`;
    return fieldHtml(f, rec);
  }).join("");
}

function entityView(table, selId) {
  const cfg = ENT[table];
  let showArchived = sessionStorage.getItem("arch." + table) === "1";
  const rec = selId === "new" ? { ...(cfg.defaults || {}) } : selId ? { ...(byId(S[table], selId) || {}) } : null;
  if (selId && selId !== "new" && !rec.id) { location.hash = "#/" + table; return; }

  const listHtml = () => {
    const rows = S[table].filter((r) => showArchived || !r.archived);
    if (!rows.length) return `<div class="empty">No ${cfg.one}s yet.</div>`;
    return `<table class="list"><thead><tr>${cfg.cols.map(([h]) => `<th>${h}</th>`).join("")}</tr></thead><tbody>
      ${rows.map((r) => `<tr data-id="${r.id}" tabindex="0" style="${r.id === Number(selId) ? "background:var(--accent-soft)" : ""}${r.archived ? ";opacity:.55" : ""}">
        ${cfg.cols.map(([, fn]) => `<td>${fn(r)}${r.archived && fn === cfg.cols[0][1] ? ` <span class="st void">archived</span>` : ""}</td>`).join("")}</tr>`).join("")}
      </tbody></table>`;
  };

  const formCard = () => {
    if (!rec) return `<div class="formcard"><p class="note" style="margin:0">Select a ${cfg.one} to edit it, or add a new one.</p></div>`;
    return `<form class="formcard" id="ef" autocomplete="off">
      <h3>${rec.id ? "Edit " + cfg.one : "New " + cfg.one}</h3>
      ${rec.archived ? `<div class="callout">This ${cfg.one} is archived: it's used on existing documents, so it was hidden rather than deleted.</div>` : ""}
      ${formHtml(cfg.fields(), rec)}
      <div class="actions">
        <button class="btn primary" type="submit">Save</button>
        ${rec.id && cfg.links ? cfg.links(rec) : ""}
        <span class="grow" style="flex:1"></span>
        ${rec.id ? (rec.archived ? `<button class="btn" type="button" id="restore">Restore</button>` : `<button class="btn danger" type="button" id="del">Delete</button>`) : ""}
      </div></form>`;
  };

  main.innerHTML = `
    <div class="bar"><h2 class="page">${cfg.title}</h2><span class="grow"></span>
      <label class="check" style="margin:0"><input type="checkbox" id="arch" ${showArchived ? "checked" : ""}> Show archived</label>
      <a class="btn primary" href="#/${table}/new">+ New ${cfg.one}</a></div>
    ${cfg.intro ? `<p class="note" style="margin-top:-8px">${esc(cfg.intro)}</p>` : ""}
    <div class="split"><div class="tbl-wrap" id="elist">${listHtml()}</div><div id="ecard">${formCard()}</div></div>`;

  $("#arch").addEventListener("change", (e) => {
    showArchived = e.target.checked; sessionStorage.setItem("arch." + table, showArchived ? "1" : "0");
    $("#elist").innerHTML = listHtml();
  });
  $("#elist").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) location.hash = `#/${table}/${tr.dataset.id}`; });
  $("#elist").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr && e.key === "Enter") location.hash = `#/${table}/${tr.dataset.id}`; });
  if (!rec) return;

  const imgs = {};
  // keep whatever was typed: async image work can finish after more typing
  const refreshForm = () => { if ($("#ef")) Object.assign(rec, collect()); $("#ecard").innerHTML = formCard(); wire(); };

  function collect() {
    const out = {};
    $$("[data-k]", $("#ef")).forEach((el) => {
      const k = el.dataset.k;
      if (el.type === "checkbox") out[k] = el.checked ? 1 : 0;
      else if (el.tagName === "SELECT" && /_id$/.test(k)) out[k] = el.value ? Number(el.value) : null;
      else if (el.type === "number") out[k] = el.value === "" ? null : Number(el.value);
      else out[k] = el.value;
    });
    Object.assign(out, imgs);
    return out;
  }

  function wire() {
    const f = $("#ef");
    f.addEventListener("input", () => {
      Object.assign(rec, collect());
      const np = $("#numPrev");
      if (np) np.innerHTML = `Next invoice looks like <b>${esc(numberPreview(rec))}</b>`;
    });
    f.addEventListener("click", async (e) => {
      const pickB = e.target.closest("[data-pick]");
      if (pickB) { $(`[data-img="${pickB.dataset.pick}"]`, f).click(); return; }
      const clr = e.target.closest("[data-clear]");
      if (clr) { Object.assign(rec, collect()); rec[clr.dataset.clear] = null; imgs[clr.dataset.clear] = null; refreshForm(); return; }
    });
    f.addEventListener("change", async (e) => {
      if (e.target.dataset && e.target.dataset.k === "method") { refreshForm(); return; }
      const inp = e.target.closest("[data-img]");
      if (!inp || !inp.files[0]) return;
      Object.assign(rec, collect());
      try { const v = await processImage(inp.files[0]); rec[inp.dataset.img] = v; imgs[inp.dataset.img] = v; refreshForm(); }
      catch (err) { fail(err); }
    });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = collect();
      try {
        const saved = rec.id ? await api("PUT", `${table}/${rec.id}`, body) : await api("POST", table, body);
        const i = S[table].findIndex((x) => x.id === saved.id);
        if (i >= 0) S[table][i] = saved; else S[table].push(saved);
        toast("Saved");
        if (!rec.id) location.hash = `#/${table}/${saved.id}`;
        else { Object.assign(rec, saved); for (const k in imgs) delete imgs[k]; $("#elist").innerHTML = listHtml(); }
      } catch (err) { fail(err); }
    });
    const del = $("#del");
    if (del) del.addEventListener("click", async () => {
      if (!confirm(`Delete this ${cfg.one}? If it's used on any document it will be archived instead.`)) return;
      try {
        const r = await api("DELETE", `${table}/${rec.id}`);
        if (r.archived) { byId(S[table], rec.id).archived = 1; toast(`Archived — it's used on ${r.used} document(s).`); }
        else { S[table] = S[table].filter((x) => x.id !== rec.id); toast("Deleted"); }
        location.hash = "#/" + table;
      } catch (err) { fail(err); }
    });
    const rs = $("#restore");
    if (rs) rs.addEventListener("click", async () => {
      try {
        const saved = await api("PUT", `${table}/${rec.id}`, { archived: 0 });
        S[table][S[table].findIndex((x) => x.id === saved.id)] = saved;
        Object.assign(rec, saved); refreshForm(); $("#elist").innerHTML = listHtml(); toast("Restored");
      } catch (err) { fail(err); }
    });
  }
  wire();
}

/* ============================== editor ============================== */

const EDITABLE = ["issuer_id", "client_id", "payment_ids", "pay_link", "lang", "currency", "issue_date", "due_date", "title", "reference",
  "lines", "discount_type", "discount_value", "notes", "terms"];
const blankLine = () => ({ desc: "", unit: "", qty: 1, price: 0, tax: 0 });

function newDoc(kind, params) {
  const client = byId(S.clients, params.get("client"));
  const issuer = byId(S.issuers, params.get("issuer")) || (client && byId(S.issuers, client.default_issuer_id)) ||
    activeIssuers().find((i) => !i.archived) || null;
  if (!issuer) return null;
  const lang = (client && client.default_lang) || issuer.default_lang || "en";
  const currency = (client && client.default_currency) || issuer.default_currency || "LYD";
  const days = kind === "quote" ? 30 : client ? num(client.terms_days) : 15;
  const t = today();
  const doc = {
    id: null, kind, status: "draft", number: null, issuer_id: issuer.id, client_id: client ? client.id : null, payment_ids: [], pay_link: "",
    lang, currency, issue_date: t, due_date: addDays(t, days), title: "", reference: "", lines: [blankLine()],
    discount_type: "amt", discount_value: 0, notes: "", terms: issuer["terms_" + lang] || "",
    payments: [], paid: 0, display_status: "draft",
  };
  const def = defaultBank(doc, client, issuer);
  doc.payment_ids = def ? [def] : [];
  return doc;
}

function defaultBank(doc, client, issuer) {
  const ok = (id) => banksFor(doc.issuer_id).some((b) => b.id === id);
  if (client && client.default_bank_id && ok(client.default_bank_id)) return client.default_bank_id;
  if (issuer && issuer.default_bank_id && ok(issuer.default_bank_id)) return issuer.default_bank_id;
  const list = banksFor(doc.issuer_id);
  return (list.find((b) => b.currency === doc.currency) || list[0] || {}).id || null;
}

async function editor(id, kind, params = new URLSearchParams()) {
  let doc = id ? await api("GET", "documents/" + id) : newDoc(kind, params);
  if (!doc) {
    main.innerHTML = `<div class="empty">Add a <a href="#/issuers/new">header</a> first — that's who the ${kind === "quote" ? "quotation" : "invoice"} is from.</div>`;
    return;
  }
  main.className = "wide";
  main.innerHTML = `<div class="editor"><form class="ed-form" id="ed" autocomplete="off"></form>
    <div class="ed-preview"><div class="tools no-print">
      <button class="btn primary" type="button" id="printBtn">Print / Save PDF</button></div>
      <div class="sheet-wrap" id="wrap"><div class="sheet-scale" id="scale"></div></div>
      <p class="note no-print">In the print dialog choose <b>Save as PDF</b> and paper <b>A4</b>. Margins and headers are set automatically.</p>
    </div></div>`;
  const form = $("#ed");
  const L = () => doc.lang === "ar";
  let saveTimer = null, saving = false, pending = false, dirty = false, oneOffPicked = false;

  const locked = () => doc.status === "void" || doc.status === "converted";
  const isQuote = () => doc.kind === "quote";
  const word = () => (isQuote() ? "quotation" : "invoice");

  /* ---------- saving ---------- */
  function setSaved(text, err) { const el = $("#savedTag"); if (el) { el.textContent = text; el.classList.toggle("err", !!err); } }
  function schedule() {
    if (locked()) return;
    dirty = true; setSaved("Unsaved…");
    clearTimeout(saveTimer); saveTimer = setTimeout(save, 700);
  }
  async function save() {
    clearTimeout(saveTimer); saveTimer = null;
    if (locked() || (!dirty && doc.id)) return;
    if (saving) { pending = true; return; }
    saving = true; dirty = false; setSaved("Saving…");
    const body = {};
    EDITABLE.forEach((k) => (body[k] = doc[k]));
    // don't send a half-typed link; it's saved once it's a valid address
    if (body.pay_link && !validLink(body.pay_link)) delete body.pay_link;
    try {
      const r = doc.id ? await api("PUT", "documents/" + doc.id, body) : await api("POST", "documents", { ...body, kind: doc.kind });
      if (!doc.id) history.replaceState(null, "", "#/doc/" + r.id);
      for (const k of Object.keys(r)) if (!EDITABLE.includes(k)) doc[k] = r[k];
      setSaved("Saved");
      updateTotalsBox();
    } catch (e) { dirty = true; setSaved("Not saved", true); fail(e); }
    finally { saving = false; if (pending) { pending = false; await save(); } }
  }
  leaveHook = async () => { if (dirty || saveTimer) await save(); window.removeEventListener("beforeunload", beforeUnload); window.removeEventListener("resize", fit); };
  function beforeUnload(e) { if (dirty || saving) { e.preventDefault(); e.returnValue = ""; } }
  window.addEventListener("beforeunload", beforeUnload);

  /* ---------- preview ---------- */
  function parts() {
    const live = { issuer: byId(S.issuers, doc.issuer_id), client: byId(S.clients, doc.client_id) };
    const snap = doc.status !== "draft" && doc.snapshot ? doc.snapshot : null;
    const use = (k) => (snap && snap[k] && snap[k].id === doc[k + "_id"] ? snap[k] : live[k]);
    const issuer = { ...(live.issuer || {}), ...(use("issuer") || {}) };
    if (live.issuer) issuer.logo = live.issuer.logo;
    const snapBanks = (snap && snap.banks) || [];
    const banks = (doc.payment_ids || []).map((id) => snapBanks.find((b) => b.id === id) || byId(S.banks, id)).filter(Boolean);
    return { issuer, client: use("client"), banks, paid: doc.paid, displayStatus: doc.status === "draft" ? "draft" : doc.display_status };
  }
  let raf = 0;
  function preview() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { $("#scale").innerHTML = renderSheet(doc, parts()); fit(); });
  }
  function fit() {
    const sc = $("#scale"), wrap = $("#wrap");
    if (!sc || !wrap) return;
    const sheet = sc.firstElementChild;
    const s = Math.min(1, (wrap.clientWidth - 4) / 794);
    sc.style.transform = s === 1 ? "none" : `scale(${s})`;
    sc.style.width = Math.floor(794 * s) + "px";
    sc.style.height = Math.ceil((sheet ? sheet.offsetHeight : 1123) * s) + "px";
  }
  window.addEventListener("resize", fit);

  /* ---------- form ---------- */
  function totalsText() {
    const t = computeTotals(doc);
    const c = doc.currency;
    let s = `<div class="mono" style="display:grid;grid-template-columns:1fr auto;gap:2px 12px">`;
    s += `<span>Subtotal</span><span>${esc(money(t.subtotal, c))}</span>`;
    if (t.discount) s += `<span>Discount</span><span>−${esc(money(t.discount, c))}</span>`;
    t.taxes.forEach((x) => (s += `<span>Tax ${x.rate}%</span><span>${esc(money(x.amount, c))}</span>`));
    s += `<b>Total</b><b>${esc(money(t.total, c))}</b>`;
    if (!isQuote() && doc.status !== "draft") s += `<span>Paid</span><span>${esc(money(doc.paid || 0, c))}</span><b>Balance</b><b>${esc(money(Math.max(0, t.total - (doc.paid || 0)), c))}</b>`;
    return s + "</div>";
  }
  function updateTotalsBox() { const b = $("#totBox"); if (b) b.innerHTML = totalsText(); }

  function linesHtml() {
    const dis = locked() ? "disabled" : "";
    const dir = L() ? "rtl" : "ltr";
    return doc.lines.map((l, i) => `
      <div class="line" data-i="${i}">
        <div class="line-head"><span class="n">LINE ${i + 1}</span>
          <button type="button" class="btn ghost small" data-act="up" title="Move up" aria-label="Move line ${i + 1} up" ${dis || i === 0 ? "disabled" : ""}>↑</button>
          <button type="button" class="btn ghost small" data-act="down" title="Move down" aria-label="Move line ${i + 1} down" ${dis || i === doc.lines.length - 1 ? "disabled" : ""}>↓</button>
          <button type="button" class="btn ghost small danger" data-act="del" title="Remove" aria-label="Remove line ${i + 1}" ${dis}>✕</button></div>
        <textarea data-lk="desc" rows="2" dir="${dir}" placeholder="${L() ? "البيان" : "Description"}" aria-label="Description, line ${i + 1}" ${dis}>${esc(l.desc)}</textarea>
        <div class="line-grid">
          <label>Qty<input type="number" step="any" data-lk="qty" value="${esc(l.qty)}" ${dis}></label>
          <label>Unit<input data-lk="unit" value="${esc(l.unit)}" placeholder="${L() ? "ساعة" : "hrs"}" dir="${dir}" ${dis}></label>
          <label>Unit price<input type="number" step="any" data-lk="price" value="${esc(l.price)}" ${dis}></label>
          <label>Tax %<input type="number" step="any" min="0" max="100" data-lk="tax" value="${esc(l.tax)}" ${dis}></label>
        </div>
        <div class="line-amt" data-amt>${esc(money(computeTotals({ ...doc, lines: [l], discount_value: 0 }).subtotal, doc.currency))}</div>
      </div>`).join("");
  }

  function actionsHtml() {
    const a = [];
    if (doc.status === "draft") {
      a.push(`<button type="button" class="btn primary" data-do="issue">Issue ${word()}</button>`);
      if (doc.id) a.push(`<button type="button" class="btn danger" data-do="delete">Delete draft</button>`);
    }
    if (!isQuote() && doc.status === "issued") a.push(`<button type="button" class="btn danger" data-do="void">Void</button>`);
    if (doc.status !== "draft" && doc.number) a.push(`<button type="button" class="btn danger" data-do="deleteIssued">Delete</button>`);
    if (!isQuote() && doc.status === "void") a.push(`<button type="button" class="btn" data-do="restore">Restore</button>`);
    if (isQuote() && ["sent", "accepted", "declined"].includes(doc.status)) {
      if (doc.status !== "accepted") a.push(`<button type="button" class="btn" data-do="accepted">Mark accepted</button>`);
      if (doc.status !== "declined") a.push(`<button type="button" class="btn" data-do="declined">Mark declined</button>`);
    }
    if (isQuote() && !doc.converted_to && doc.status !== "declined") a.push(`<button type="button" class="btn primary" data-do="convert">Convert to invoice</button>`);
    if (doc.id) a.push(`<button type="button" class="btn" data-do="duplicate">Duplicate</button>`);
    return a.join("");
  }

  function statusCallout() {
    if (doc.status === "void") return `<div class="callout">This invoice is void. It keeps its number (${esc(doc.number || "")}) so your sequence has no gaps. Restore it to edit.</div>`;
    if (doc.status === "converted") return `<div class="callout">Converted to an invoice — <a href="#/doc/${doc.converted_to}">open the invoice</a>. This quotation is locked.</div>`;
    if (doc.status !== "draft") return `<p class="note">Issued as <b>${esc(doc.number)}</b>. You can still correct it; the number stays the same. The header can't change.</p>`;
    return `<p class="note">Draft — it gets its number when you issue it, so cancelled drafts never leave gaps.</p>`;
  }

  function renderForm() {
    const dis = locked() ? "disabled" : "";
    const payments = !isQuote() && doc.status !== "draft";
    form.innerHTML = `
      <div class="ed-head">
        <h2>${doc.number ? esc(doc.number) : "New " + word()}</h2>
        ${pill(doc.status === "draft" ? "draft" : doc.display_status)}
        <span class="saved" id="savedTag">${doc.id ? "Saved" : "Not saved yet"}</span>
      </div>
      ${statusCallout()}
      <div class="actions" style="margin:0 0 16px">${actionsHtml()}</div>
      ${doc.status !== "draft" ? `<div id="shareBox">${shareHtml()}</div>` : ""}
      ${doc.converted_from ? `<p class="note">Created from <a href="#/doc/${doc.converted_from}">a quotation</a>.</p>` : ""}

      <fieldset ${dis}><legend>${isQuote() ? "Quotation" : "Invoice"}</legend>
        <label class="f"><span>Language</span><div class="seg" id="langSeg">
          <button type="button" data-lang="en" class="${!L() ? "on" : ""}">English</button>
          <button type="button" data-lang="ar" class="${L() ? "on" : ""}">العربية</button></div></label>
        <label class="f"><span>Header (from)</span>
          <select data-k="issuer_id" ${doc.seq != null ? "disabled" : ""}>${opts(activeIssuers(doc.issuer_id).map((i) => [i.id, nameOf(i)]), doc.issuer_id)}</select></label>
        <label class="f"><span>Bill to · <a href="#/clients/new">new client</a></span>
          <select data-k="client_id">${opts(activeClients(doc.client_id).map((c) => [c.id, nameOf(c)]), doc.client_id, "— choose a client —")}</select></label>
        <label class="f" style="max-width:50%"><span>Currency</span><select data-k="currency">${opts(curOpts(), doc.currency)}</select></label>
        <div class="grid2">
          <label class="f"><span>Date</span><input type="date" data-k="issue_date" value="${esc(doc.issue_date)}" required></label>
          <label class="f"><span>${isQuote() ? "Valid until" : "Due date"}</span><input type="date" data-k="due_date" value="${esc(doc.due_date || "")}"></label>
        </div>
        <div class="quick">${(isQuote() ? [7, 15, 30, 60] : [0, 7, 15, 30]).map((d) => `<button type="button" class="chip" data-days="${d}">${d === 0 ? "On receipt" : `+${d} days`}</button>`).join("")}</div>
        <label class="f"><span>Subject</span><input data-k="title" value="${esc(doc.title)}" dir="${L() ? "rtl" : "ltr"}" placeholder="${L() ? "مثال: تصميم موقع" : "e.g. Website redesign — phase 1"}"></label>
        <label class="f"><span>Reference / PO</span><input data-k="reference" value="${esc(doc.reference)}" dir="ltr"></label>
      </fieldset>

      <fieldset ${dis}><legend>Lines</legend>
        <div id="lines">${linesHtml()}</div>
        <button type="button" class="btn" id="addLine" style="width:100%">+ Add line</button>
      </fieldset>

      <fieldset ${dis}><legend>Totals</legend>
        <div class="grid2">
          <label class="f"><span>Discount</span><select data-k="discount_type">${opts([["amt", "Amount"], ["pct", "Percent %"]], doc.discount_type)}</select></label>
          <label class="f"><span>${doc.discount_type === "pct" ? "Discount %" : "Discount amount"}</span><input type="number" step="any" min="0" data-k="discount_value" value="${esc(doc.discount_value)}"></label>
        </div>
        <div id="totBox">${totalsText()}</div>
      </fieldset>

      <fieldset ${dis}><legend>Payment</legend>
        <div id="payPick">${paymentPicker()}</div>
      </fieldset>

      <fieldset ${dis}><legend>Notes &amp; terms</legend>
        <label class="f"><span>Notes (printed)</span><textarea data-k="notes" rows="2" dir="${L() ? "rtl" : "ltr"}">${esc(doc.notes)}</textarea></label>
        <label class="f"><span>Terms</span><textarea data-k="terms" rows="3" dir="${L() ? "rtl" : "ltr"}">${esc(doc.terms)}</textarea>
          <small class="note">Filled from the header's default terms.</small></label>
      </fieldset>

      ${payments ? paymentsHtml() : ""}`;
  }

  /* one payment method per document: a saved method, a one-off link, or none */
  function payChoice() {
    if ((doc.payment_ids || []).length) return String(doc.payment_ids[0]);
    if (doc.pay_link || oneOffPicked) return "oneoff";
    return "none";
  }
  function paymentPicker() {
    const list = banksFor(doc.issuer_id).concat((doc.payment_ids || []).map((id) => byId(S.banks, id)).filter((b) => b && b.archived));
    const cur = payChoice();
    const radio = (v, html) => `<label class="check"><input type="radio" name="pm" value="${v}" ${cur === v ? "checked" : ""}><span>${html}</span></label>`;
    return `<div class="note" style="margin-top:0">How should the client pay this ${word()}? · <a href="#/banks/new">add a method</a></div>` +
      list.map((b) => {
        const m = METHOD_NAMES[b.method || "bank"], n = bankName(b);
        return radio(String(b.id), `<b>${esc(m)}</b>${n && n !== m ? ` · ${esc(n)}` : ""}${b.currency ? ` <span class="note">${esc(b.currency)}</span>` : ""}`);
      }).join("") +
      radio("oneoff", `<b>Payment link for this ${word()} only</b> <span class="note">e.g. a Stripe link with the amount</span>`) +
      (cur === "oneoff" ? `<label class="f" style="margin-inline-start:24px"><input data-k="pay_link" value="${esc(doc.pay_link || "")}" dir="ltr" placeholder="https://…"><small>Printed as a link and a QR code.</small></label>` : "") +
      radio("none", `<span class="note" style="margin:0">Don't print payment details</span>`);
  }

  /* ---------- sharing ---------- */
  function shareUrl() { return doc.share_token ? `${location.origin}/i/${doc.share_token}` : ""; }

  function shareMessage() {
    const ar = doc.lang === "ar";
    const c = byId(S.clients, doc.client_id);
    const iss = byId(S.issuers, doc.issuer_id) || {};
    const snapIss = (doc.snapshot && doc.snapshot.issuer) || iss;
    const issuerName = ar ? snapIss.name_ar || snapIss.name_en : snapIss.name_en || snapIss.name_ar;
    const greetName = c ? c.contact || (ar ? c.name_ar || c.name_en : c.name_en || c.name_ar) : "";
    const owed = !isQuote() && (doc.paid || 0) > 0 ? doc.balance : doc.total;
    const amt = `${formatMoney(owed, doc.currency)} ${doc.currency}`;
    const due = doc.due_date ? fmtDate(doc.due_date, doc.lang) : "";
    const link = shareUrl();
    if (ar) {
      const what = isQuote() ? "عرض السعر" : "الفاتورة";
      return {
        subject: `${isQuote() ? "عرض سعر" : "فاتورة"} رقم ${doc.number}${issuerName ? " من " + issuerName : ""}`,
        body: `مرحباً${greetName ? " " + greetName : ""}،\n\nتجدون ${what} رقم ${doc.number} بمبلغ ${amt}` +
          (due ? (isQuote() ? `، صالح حتى ${due}` : `، تاريخ الاستحقاق ${due}`) : "") + `:\n${link}\n\nمع الشكر،\n${issuerName || ""}`,
      };
    }
    const what = isQuote() ? "quotation" : "invoice";
    return {
      subject: `${isQuote() ? "Quotation" : "Invoice"} ${doc.number}${issuerName ? " from " + issuerName : ""}`,
      body: `Hello${greetName ? " " + greetName : ""},\n\nPlease find ${what} ${doc.number} for ${amt}` +
        (due ? (isQuote() ? `, valid until ${due}` : `, due ${due}`) : "") + `:\n${link}\n\nThank you,\n${issuerName || ""}`,
    };
  }

  /** WhatsApp number in international form, or "" (then WhatsApp asks who to send to) */
  function waNumber(phone) {
    let p = String(phone || "").replace(/[^\d+]/g, "");
    if (p.startsWith("+")) p = p.slice(1);
    else if (p.startsWith("00")) p = p.slice(2);
    else return "";
    return p.length >= 8 ? p : "";
  }

  function shareHtml() {
    const on = doc.share_enabled && doc.share_token;
    if (!on) {
      return `<fieldset><legend>Share</legend>
        <p class="note" style="margin-top:0">Create a private link the client can open on any device to view this ${word()} and download the PDF.
        Only people with the link can see it, and you can switch it off any time.</p>
        <button type="button" class="btn primary" data-share="on">${doc.share_token ? "Turn the link back on" : "Create share link"}</button>
      </fieldset>`;
    }
    const c = byId(S.clients, doc.client_id);
    const seen = doc.view_count > 0
      ? `Opened ${doc.view_count} time${doc.view_count === 1 ? "" : "s"} · last ${esc(String(doc.last_viewed_at).slice(0, 16).replace("T", " "))} UTC`
      : "Not opened yet";
    return `<fieldset><legend>Share</legend>
      <div style="display:flex;gap:6px;margin-bottom:8px"><input id="shareUrl" readonly value="${esc(shareUrl())}" dir="ltr" aria-label="Share link">
        <button type="button" class="btn" data-share="copy">Copy link</button></div>
      <div class="actions" style="margin:0 0 6px">
        <button type="button" class="btn primary" data-share="whatsapp">WhatsApp</button>
        <button type="button" class="btn" data-share="email">Email</button>
        ${navigator.share ? `<button type="button" class="btn" data-share="native">Share…</button>` : ""}
        <a class="btn" href="${esc(shareUrl())}" target="_blank" rel="noopener">Open</a>
      </div>
      <p class="note" style="margin:6px 0">${seen}${c && !waNumber(c.phone) ? ` · Tip: save the client's phone with its country code (+218…) and WhatsApp opens their chat directly.` : ""}</p>
      <div class="actions" style="margin:0">
        <button type="button" class="btn small" data-share="off">Turn off link</button>
        <button type="button" class="btn small" data-share="regen">New link</button>
      </div>
    </fieldset>`;
  }

  async function shareAction(what) {
    if (what === "on") { doc = await api("POST", `documents/${doc.id}/share`, { enabled: true }); $("#shareBox").innerHTML = shareHtml(); toast("Share link ready"); return; }
    if (what === "off") { doc = await api("POST", `documents/${doc.id}/share`, { enabled: false }); $("#shareBox").innerHTML = shareHtml(); toast("Link turned off — it no longer opens"); return; }
    if (what === "regen") {
      if (!confirm("Replace the link? The old one stops working, so anyone you already sent it to will need the new one.")) return;
      doc = await api("POST", `documents/${doc.id}/share`, { regenerate: true }); $("#shareBox").innerHTML = shareHtml(); toast("New link created"); return;
    }
    const msg = shareMessage();
    if (what === "copy") {
      try { await navigator.clipboard.writeText(shareUrl()); } catch { $("#shareUrl").select(); document.execCommand("copy"); }
      toast("Link copied"); return;
    }
    const c = byId(S.clients, doc.client_id);
    if (what === "whatsapp") {
      const n = waNumber(c && c.phone);
      window.open(`https://wa.me/${n}?text=${encodeURIComponent(msg.body)}`, "_blank", "noopener");
      return;
    }
    if (what === "email") {
      const to = c && c.email ? encodeURIComponent(c.email).replace(/%40/g, "@") : "";
      location.href = `mailto:${to}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.body)}`;
      return;
    }
    if (what === "native") {
      try { await navigator.share({ title: msg.subject, text: msg.body.replace(shareUrl(), "").trim(), url: shareUrl() }); } catch {}
    }
  }

  function paymentsHtml() {
    const c = doc.currency;
    const list = (doc.payments || []).map((p) => `<li><span><b>${esc(money(p.amount, c))}</b> · ${esc(p.date)}${p.method ? " · " + esc(p.method) : ""}${p.note ? ` <span class="note">${esc(p.note)}</span>` : ""}</span>
        <button type="button" class="btn ghost small danger" data-delpay="${p.id}" aria-label="Delete payment">✕</button></li>`).join("");
    const canAdd = doc.status === "issued" && (doc.balance || 0) > 0;
    return `<fieldset id="payFs"><legend>Payments</legend>
      ${list ? `<ul class="pay-list">${list}</ul>` : `<p class="note">No payments recorded yet.</p>`}
      ${canAdd ? `<div class="grid2">
          <label class="f"><span>Date</span><input type="date" id="pDate" value="${today()}"></label>
          <label class="f"><span>Amount</span><input type="number" step="any" min="0" id="pAmt" value="${esc(doc.balance)}"></label></div>
        <div class="grid2">
          <label class="f"><span>Method</span><select id="pMethod">${opts([["Bank transfer", "Bank transfer"], ["Cash", "Cash"], ["Cheque", "Cheque"], ["Card", "Card"], ["Other", "Other"]], "Bank transfer")}</select></label>
          <label class="f"><span>Note</span><input id="pNote"></label></div>
        <button type="button" class="btn" id="addPay">Record payment</button>` : ""}
    </fieldset>`;
  }

  function full() { renderForm(); preview(); }

  /* ---------- events ---------- */
  form.addEventListener("input", (e) => {
    const el = e.target;
    const k = el.dataset.k, lk = el.dataset.lk;
    if (lk) {
      const box = el.closest(".line"); const i = Number(box.dataset.i);
      const l = doc.lines[i];
      l[lk] = el.type === "number" ? (el.value === "" ? "" : Number(el.value)) : el.value;
      $("[data-amt]", box).textContent = money(computeTotals({ ...doc, lines: [l], discount_value: 0 }).subtotal, doc.currency);
    } else if (k && el.tagName !== "SELECT" && el.type !== "checkbox") {
      doc[k] = el.type === "number" ? (el.value === "" ? 0 : Number(el.value)) : el.value;
    } else return;
    updateTotalsBox(); preview(); schedule();
  });

  form.addEventListener("change", (e) => {
    const el = e.target, k = el.dataset.k;
    if (el.name === "pm") {
      oneOffPicked = el.value === "oneoff";
      doc.payment_ids = /^\d+$/.test(el.value) ? [Number(el.value)] : [];
      if (!oneOffPicked) doc.pay_link = "";
      $("#payPick").innerHTML = paymentPicker();
      if (oneOffPicked) { const i = $('[data-k="pay_link"]', form); if (i) i.focus(); }
      preview(); schedule(); return;
    }
    if (!k || (el.tagName !== "SELECT" && el.type !== "checkbox" && el.type !== "date")) return;
    if (el.type === "checkbox") doc[k] = el.checked ? 1 : 0;
    else if (el.type === "date") { doc[k] = el.value || (k === "due_date" ? null : doc[k]); }
    else doc[k] = /_id$/.test(k) ? (el.value ? Number(el.value) : null) : el.value;

    if (k === "client_id") {
      const c = byId(S.clients, doc.client_id);
      if (c && doc.status === "draft") {
        if (c.default_issuer_id && doc.seq == null && byId(S.issuers, c.default_issuer_id)) doc.issuer_id = c.default_issuer_id;
        if (c.default_currency) doc.currency = c.default_currency;
        if (c.default_lang && c.default_lang !== doc.lang) switchLang(c.default_lang);
        if (!isQuote()) doc.due_date = addDays(doc.issue_date, num(c.terms_days));
        const def = defaultBank(doc, c, byId(S.issuers, doc.issuer_id));
        if (c.default_bank_id && def) { doc.payment_ids = [def]; doc.pay_link = ""; }
      }
    }
    if (k === "issuer_id") {
      const prev = S.issuers.find((i) => i.id !== doc.issuer_id && i["terms_" + doc.lang] === doc.terms);
      const iss = byId(S.issuers, doc.issuer_id);
      if (!doc.terms || prev) doc.terms = (iss && iss["terms_" + doc.lang]) || "";
      const ok = banksFor(doc.issuer_id).map((b) => b.id);
      doc.payment_ids = (doc.payment_ids || []).filter((id) => ok.includes(id)).slice(0, 1);
      if (!doc.payment_ids.length && !doc.pay_link) { const def = defaultBank(doc, byId(S.clients, doc.client_id), iss); if (def) doc.payment_ids = [def]; }
    }
    if (["client_id", "issuer_id", "currency", "discount_type"].includes(k)) renderForm();
    updateTotalsBox(); preview(); schedule();
  });

  function switchLang(lang) {
    const iss = byId(S.issuers, doc.issuer_id);
    if (iss && (doc.terms === (iss["terms_" + doc.lang] || "") || !doc.terms)) doc.terms = iss["terms_" + lang] || "";
    doc.lang = lang;
  }

  form.addEventListener("click", async (e) => {
    const t = e.target;
    const langB = t.closest("[data-lang]");
    if (langB && !locked()) { switchLang(langB.dataset.lang); full(); schedule(); return; }
    const dayB = t.closest("[data-days]");
    if (dayB && !locked()) { doc.due_date = addDays(doc.issue_date, Number(dayB.dataset.days)); $('[data-k="due_date"]', form).value = doc.due_date; preview(); schedule(); return; }
    const act = t.closest("[data-act]");
    if (act) {
      const i = Number(act.closest(".line").dataset.i);
      if (act.dataset.act === "del") doc.lines.splice(i, 1);
      if (act.dataset.act === "up" && i > 0) [doc.lines[i - 1], doc.lines[i]] = [doc.lines[i], doc.lines[i - 1]];
      if (act.dataset.act === "down" && i < doc.lines.length - 1) [doc.lines[i + 1], doc.lines[i]] = [doc.lines[i], doc.lines[i + 1]];
      $("#lines").innerHTML = linesHtml(); updateTotalsBox(); preview(); schedule(); return;
    }
    if (t.id === "addLine") {
      doc.lines.push(blankLine());
      $("#lines").innerHTML = linesHtml(); preview(); schedule();
      const ta = $$("#lines textarea").pop(); if (ta) ta.focus();
      return;
    }
    if (t.id === "addPay") {
      try {
        const r = await api("POST", `documents/${doc.id}/payments`, { date: $("#pDate").value, amount: Number($("#pAmt").value), method: $("#pMethod").value, note: $("#pNote").value });
        doc = { ...r }; full(); toast(r.display_status === "paid" ? "Payment recorded — invoice is paid" : "Payment recorded");
      } catch (err) { fail(err); }
      return;
    }
    const dp = t.closest("[data-delpay]");
    if (dp) {
      if (!confirm("Delete this payment?")) return;
      try { doc = await api("DELETE", "payments/" + dp.dataset.delpay); full(); } catch (err) { fail(err); }
      return;
    }
    const sh = t.closest("[data-share]");
    if (sh) { try { await shareAction(sh.dataset.share); } catch (err) { fail(err); } return; }
    const d = t.closest("[data-do]");
    if (!d) return;
    try { await doAction(d.dataset.do); } catch (err) { fail(err); }
  });

  async function doAction(what) {
    if (what === "issue") {
      const iss = byId(S.issuers, doc.issuer_id);
      if (!doc.client_id) throw new Error("Choose who this is billed to first.");
      if (!confirm(`Issue this ${word()}? It takes the next ${word()} number for ${nameOf(iss)}. Numbers are never reused.`)) return;
      dirty = true; await save();
      if (!doc.id) return;
      doc = await api("POST", `documents/${doc.id}/issue`);
      full(); toast(`Issued as ${doc.number}`);
    } else if (what === "delete") {
      if (!confirm("Delete this draft?")) return;
      await api("DELETE", "documents/" + doc.id);
      dirty = false; clearTimeout(saveTimer); saveTimer = null;
      location.hash = isQuote() ? "#/quotes" : "#/";
    } else if (what === "deleteIssued") {
      const pays = (doc.payments || []).length;
      const gap = doc.is_latest
        ? `It's the most recent number, so ${doc.number} will be used again for your next ${word()} with this header.`
        : `It is NOT the most recent number, so deleting it leaves a gap in your numbering. If it was sent to a client, use Void instead.`;
      const typed = prompt(`Delete ${word()} ${doc.number} permanently?\n\n${gap}${pays ? `\nIts ${pays} recorded payment(s) will be deleted too.` : ""}\n\nType ${doc.number} to confirm:`);
      if (typed == null) return;
      if (typed.trim() !== doc.number) throw new Error(`That didn't match ${doc.number} — nothing was deleted.`);
      dirty = false; clearTimeout(saveTimer); saveTimer = null;
      await api("DELETE", "documents/" + doc.id, { confirm: typed.trim() });
      toast(`${doc.number} deleted`);
      location.hash = isQuote() ? "#/quotes" : "#/";
    } else if (what === "void" || what === "restore" || what === "accepted" || what === "declined") {
      if (what === "void" && !confirm("Void this invoice? It stays in your records with its number, marked VOID.")) return;
      await save();
      doc = await api("POST", `documents/${doc.id}/status`, { status: what === "restore" ? "issued" : what });
      full();
    } else if (what === "convert") {
      if (!doc.id) { dirty = true; await save(); }
      const inv = await api("POST", `documents/${doc.id}/convert`);
      toast("Invoice draft created from the quotation");
      location.hash = "#/doc/" + inv.id;
    } else if (what === "duplicate") {
      await save();
      const c = await api("POST", `documents/${doc.id}/duplicate`);
      toast("Copied as a new draft");
      location.hash = "#/doc/" + c.id;
    }
  }

  $("#printBtn").addEventListener("click", async () => {
    if (dirty || saveTimer) await save();
    const c = byId(S.clients, doc.client_id);
    const old = document.title;
    document.title = [doc.number || "DRAFT", nameOf(c)].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|]/g, "");
    const restore = () => { document.title = old; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
  });

  if (!id && params.get("client") == null && S.clients.length === 0) toast("Tip: add a client first, so you can bill it.");
  full();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
}

/* ============================== boot ============================== */

async function boot() {
  try {
    const b = await api("GET", "bootstrap");
    Object.assign(S, b);
    $("#who").textContent = b.email || "";
  } catch (e) {
    main.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    return;
  }
  window.addEventListener("hashchange", route);
  route();
}
boot();
