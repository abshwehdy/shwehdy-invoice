// Builds the printable A4 invoice / quotation as an HTML string.
import { computeTotals, formatMoney, formatQty, CURRENCIES } from "./calc.js";
import { amountInWords } from "./words.js";
import qrcode from "./qrcode.mjs";

/** QR code as inline SVG (ASCII text: links and wallet addresses) */
export function qrSvg(text) {
  try {
    const q = qrcode(0, "M");
    q.addData(String(text));
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch { return ""; }
}

// PayPal.me accepts an amount + currency in the path; these are currencies PayPal takes.
const PAYPAL_CURRENCIES = ["USD", "EUR", "GBP", "AED"];
const httpsOnly = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || "").trim()) ? String(u).trim() : "");
export function payUrl(bank, amount, cur) {
  let u = httpsOnly(bank.pay_url);
  if (bank.method === "paypal" && bank.paypal_amount && amount > 0 && PAYPAL_CURRENCIES.includes(cur)) {
    const m = u.match(/^https:\/\/(www\.)?paypal\.me\/([A-Za-z0-9_.-]+)\/?$/i);
    if (m) u = `https://paypal.me/${m[2]}/${amount.toFixed(2)}${cur}`;
  }
  return u;
}

export const LABELS = {
  en: {
    invoice: "Invoice", quote: "Quotation", number: "No.", date: "Date", due: "Due date", valid: "Valid until",
    billTo: "Bill to", preparedFor: "Prepared for", ref: "Reference", subject: "Subject",
    desc: "Description", qty: "Qty", unit: "Unit", price: "Unit price", tax: "Tax", amount: "Amount",
    subtotal: "Subtotal", discount: "Discount", taxRate: (r) => `Tax ${r}%`, total: "Total",
    paid: "Paid", balance: "Balance due", words: "Amount in words",
    payment: "Payment details", holder: "Account name", bank: "Bank", branch: "Branch", account: "Account no.",
    iban: "IBAN", swift: "SWIFT / BIC", notes: "Notes", terms: "Terms & conditions",
    taxId: "Tax ID", draft: "Draft", void: "Void", status: "Status", currency: "Currency",
    beneficiary: "Beneficiary", holderAddr: "Beneficiary address", bankAddr: "Bank address", routing: "Routing / sort code",
    intermediary: "Intermediary bank", intermediarySwift: "Intermediary SWIFT", from: "From", details: "Invoice details", qdetails: "Quotation details",
    thanks: "Thank you for your business.", invoiceNo: "Invoice no.", quoteNo: "Quotation no.",
    payOptions: "Payment options", scan: "Scan to pay", payOnline: "Pay online", link: "Link",
    methods: { bank: "Bank transfer", cash: "Cash", paypal: "PayPal", wise: "Wise", revolut: "Revolut", link: "Online payment", crypto: "Cryptocurrency" },
    cashText: "Payment in cash.", asset: "Currency", network: "Network", wallet: "Wallet address", memo: "Memo / tag",
    cryptoWarn: (a, n) => `Send only ${a}${n ? ` on the ${n} network` : ""}. Payments sent on another network are lost.`,
    st: { unpaid: "Unpaid", partial: "Partly paid", paid: "Paid", overdue: "Overdue", void: "Void", sent: "Sent", accepted: "Accepted", declined: "Declined", expired: "Expired", converted: "Converted", draft: "Draft" },
    months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
  ar: {
    invoice: "فاتورة", quote: "عرض سعر", number: "الرقم", date: "التاريخ", due: "تاريخ الاستحقاق", valid: "صالح حتى",
    billTo: "فاتورة إلى", preparedFor: "مقدم إلى", ref: "المرجع", subject: "الموضوع",
    desc: "البيان", qty: "الكمية", unit: "الوحدة", price: "سعر الوحدة", tax: "الضريبة", amount: "المجموع",
    subtotal: "المجموع الفرعي", discount: "الخصم", taxRate: (r) => `ضريبة ${r}٪`, total: "الإجمالي",
    paid: "المدفوع", balance: "الرصيد المستحق", words: "المبلغ بالحروف",
    payment: "معلومات الدفع", holder: "اسم الحساب", bank: "المصرف", branch: "الفرع", account: "رقم الحساب",
    iban: "رقم الآيبان (IBAN)", swift: "رمز السويفت (SWIFT)", notes: "ملاحظات", terms: "الشروط والأحكام",
    taxId: "الرقم الضريبي", draft: "مسودة", void: "ملغاة", status: "الحالة", currency: "العملة",
    beneficiary: "المستفيد", holderAddr: "عنوان المستفيد", bankAddr: "عنوان المصرف", routing: "رمز التوجيه",
    intermediary: "المصرف الوسيط", intermediarySwift: "سويفت المصرف الوسيط", from: "من", details: "بيانات الفاتورة", qdetails: "بيانات العرض",
    thanks: "شكراً لتعاملكم معنا.", invoiceNo: "رقم الفاتورة", quoteNo: "رقم العرض",
    payOptions: "طرق الدفع", scan: "امسح للدفع", payOnline: "الدفع الإلكتروني", link: "الرابط",
    methods: { bank: "تحويل مصرفي", cash: "نقداً", paypal: "PayPal", wise: "Wise", revolut: "Revolut", link: "الدفع الإلكتروني", crypto: "عملة رقمية" },
    cashText: "الدفع نقداً.", asset: "العملة", network: "الشبكة", wallet: "عنوان المحفظة", memo: "المذكرة (Memo)",
    cryptoWarn: (a, n) => `أرسل ${a} فقط${n ? ` عبر شبكة ${n}` : ""}. أي مبلغ يُرسل عبر شبكة أخرى يضيع.`,
    st: { unpaid: "غير مدفوعة", partial: "مدفوعة جزئياً", paid: "مدفوعة", overdue: "متأخرة", void: "ملغاة", sent: "مُرسل", accepted: "مقبول", declined: "مرفوض", expired: "منتهي", converted: "محوّل إلى فاتورة", draft: "مسودة" },
    months: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
  },
};

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const nl = (s) => esc(s).replace(/\n/g, "<br>");
const ltr = (s) => `<bdi dir="ltr">${esc(s)}</bdi>`;

/** field in the document's language, falling back to the other one */
export function pick(obj, base, lang) {
  if (!obj) return "";
  const other = lang === "ar" ? "en" : "ar";
  return obj[`${base}_${lang}`] || obj[`${base}_${other}`] || "";
}

export function fmtDate(iso, lang) {
  const p = String(iso || "").split("-");
  if (p.length !== 3) return "";
  const m = Number(p[1]) - 1;
  if (!(m >= 0 && m < 12)) return "";
  return `${Number(p[2])} ${LABELS[lang].months[m]} ${p[0]}`;
}

function curLabel(cur, lang) {
  const c = CURRENCIES[cur];
  return lang === "ar" && c ? c.symbolAr : cur;
}

function safeColor(c) {
  return /^#[0-9a-f]{3,8}$/i.test(c || "") ? c : "#0e6357";
}
function safeImg(src) {
  return typeof src === "string" && /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(src) ? src : "";
}

/** street lines, "city postal", country — in the document's language */
export function addressLines(obj, lang) {
  if (!obj) return [];
  const street = pick(obj, "address", lang);
  const cityLine = [[pick(obj, "city", lang), obj.postal_code].filter(Boolean).join(" "), pick(obj, "country", lang)]
    .filter(Boolean).join(lang === "ar" ? "، " : ", ");
  return [...String(street).split("\n"), cityLine].map((x) => x.trim()).filter(Boolean);
}

/**
 * @param doc     document (lines, kind, lang, currency, dates, number, status...)
 * @param parts   { issuer, client, bank, paid, displayStatus }
 */
export function renderSheet(doc, parts) {
  const lang = doc.lang === "ar" ? "ar" : "en";
  const L = LABELS[lang];
  const { issuer = {}, client = null } = parts;
  const banks = (parts.banks || []).filter(Boolean);
  const paid = Number(parts.paid) || 0;
  const t = computeTotals(doc);
  const cur = doc.currency;
  const m = (v) => ltr(formatMoney(v, cur));
  const isQuote = doc.kind === "quote";
  const lines = doc.lines || [];
  const hasUnit = lines.some((l) => l.unit);
  const hasTax = lines.some((l) => Number(l.tax));
  const st = parts.displayStatus || doc.status;
  const kv = (rows) => rows.filter((r) => r[1]).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`).join("");

  /* ---- from: company name + full address ---- */
  const issuerName = pick(issuer, "name", lang);
  const logo = safeImg(issuer.logo);
  const issuerAddr = addressLines(issuer, lang);
  const issuerContact = [issuer.phone, issuer.email, issuer.website].filter(Boolean);

  /* ---- bill to ---- */
  let billTo = `<div class="s-muted">—</div>`;
  if (client) {
    billTo = `
      <div class="s-strong">${esc(pick(client, "name", lang))}</div>
      ${client.contact ? `<div>${esc(client.contact)}</div>` : ""}
      ${addressLines(client, lang).map((x) => `<div>${esc(x)}</div>`).join("")}
      ${client.email ? `<div>${ltr(client.email)}</div>` : ""}
      ${client.phone ? `<div>${ltr(client.phone)}</div>` : ""}
      ${client.tax_id ? `<div>${esc(L.taxId)}: ${ltr(client.tax_id)}</div>` : ""}`;
  }

  /* ---- details box ---- */
  const details = kv([
    [isQuote ? L.quoteNo : L.invoiceNo, doc.number ? ltr(doc.number) : `<span class="s-muted">${esc(L.draft)}</span>`],
    [L.date, esc(fmtDate(doc.issue_date, lang))],
    [isQuote ? L.valid : L.due, doc.due_date ? esc(fmtDate(doc.due_date, lang)) : ""],
    [L.ref, doc.reference ? ltr(doc.reference) : ""],
    [L.currency, esc(cur)],
    [L.status, st && st !== "draft" && st !== "issued" ? esc(L.st[st] || st) : ""],
  ]);

  /* ---- lines ---- */
  const rows = lines.map((l) => `
      <tr>
        <td class="c-desc">${nl(l.desc)}</td>
        <td class="c-num">${ltr(formatQty(l.qty))}${hasUnit && l.unit ? ` <span class="s-unit">${esc(l.unit)}</span>` : ""}</td>
        <td class="c-num">${m(l.price)}</td>
        ${hasTax ? `<td class="c-num">${Number(l.tax) ? ltr(formatQty(l.tax) + "%") : "—"}</td>` : ""}
        <td class="c-num">${m(computeTotals({ ...doc, lines: [l], discount_value: 0 }).subtotal)}</td>
      </tr>`).join("");

  /* ---- totals ---- */
  const tot = [[esc(L.subtotal), m(t.subtotal)]];
  if (t.discount) {
    const lbl = doc.discount_type === "pct" ? `${esc(L.discount)} (${ltr(formatQty(doc.discount_value) + "%")})` : esc(L.discount);
    tot.push([lbl, ltr("−" + formatMoney(t.discount, cur))]);
  }
  t.taxes.forEach((x) => tot.push([`${esc(L.tax)} ${ltr(formatQty(x.rate) + "%")}`, m(x.amount)]));
  let totalsHtml = tot.map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join("")
    + `<tr class="s-grand"><th>${esc(L.total)} (${esc(curLabel(cur, lang))})</th><td>${m(t.total)}</td></tr>`;
  if (paid > 0 && !isQuote) totalsHtml += `<tr><th>${esc(L.paid)}</th><td>${ltr("−" + formatMoney(paid, cur))}</td></tr>
      <tr class="s-due"><th>${esc(L.balance)}</th><td>${m(Math.max(0, t.total - paid))}</td></tr>`;

  /* ---- payment options: bank, cash, links (QR), crypto (QR) ---- */
  const due = !isQuote && paid > 0 ? Math.max(0, t.total - paid) : t.total;
  const cards = [];
  const qrBox = (data, caption) => {
    const svg = qrSvg(data);
    return svg ? `<div class="s-qr">${svg}<div>${esc(caption)}</div></div>` : "";
  };
  for (const bank of banks.slice(0, 1)) {
    const method = bank.method || "bank";
    const extra = pick(bank, "extra", lang);
    const extraHtml = extra ? `<div class="s-extra">${nl(extra)}</div>` : "";
    if (method === "bank") {
      const holderAddr = pick(bank, "holder_address", lang);
      const bankAddr = pick(bank, "bank_address", lang);
      const rowsB = [
        [L.beneficiary, esc(pick(bank, "holder", lang))],
        [L.holderAddr, holderAddr ? nl(holderAddr) : ""],
        [L.bank, esc(pick(bank, "bank", lang))],
        [L.branch, esc(pick(bank, "branch", lang))],
        [L.bankAddr, bankAddr ? nl(bankAddr) : ""],
        [L.account, bank.account_no ? ltr(bank.account_no) : ""],
        [L.iban, bank.iban ? ltr(bank.iban) : ""],
        [L.swift, bank.swift ? ltr(bank.swift) : ""],
        [L.routing, bank.routing_code ? ltr(bank.routing_code) : ""],
        [L.intermediary, bank.intermediary_bank ? esc(bank.intermediary_bank) : ""],
        [L.intermediarySwift, bank.intermediary_swift ? ltr(bank.intermediary_swift) : ""],
      ].filter((r) => r[1]);
      const half = Math.ceil(rowsB.length / 2);
      const body = rowsB.length > 5
        ? `<div class="s-cols"><table class="s-kv">${kv(rowsB.slice(0, half))}</table><table class="s-kv">${kv(rowsB.slice(half))}</table></div>`
        : `<table class="s-kv">${kv(rowsB)}</table>`;
      cards.push({ wide: true, html: `<div class="s-mt">${esc(L.methods.bank)}</div>${body}${extraHtml}` });
    } else if (method === "cash") {
      cards.push({ html: `<div class="s-mt">${esc(L.methods.cash)}</div><div>${extra ? nl(extra) : esc(L.cashText)}</div>` });
    } else if (method === "crypto") {
      const asset = bank.crypto_asset || "";
      const net = bank.crypto_network || "";
      const rowsC = [
        [L.asset, asset ? ltr(asset) : ""],
        [L.network, net ? ltr(net) : ""],
        [L.wallet, `<span class="s-addr-code">${ltr(bank.wallet_address)}</span>`],
        [L.memo, bank.crypto_memo ? ltr(bank.crypto_memo) : ""],
      ];
      cards.push({ html: `<div class="s-row">${qrBox(bank.wallet_address, L.scan)}<div class="s-grow">
          <div class="s-mt">${esc(L.methods.crypto)}${asset ? ` · ${ltr(asset)}` : ""}</div>
          <table class="s-kv">${kv(rowsC)}</table>
          ${asset ? `<div class="s-warn">${esc(L.cryptoWarn(asset, net))}</div>` : ""}${extraHtml}</div></div>` });
    } else {
      const url = payUrl(bank, due, cur);
      if (!url) continue;
      const name = method === "link" ? (bank.provider || L.methods.link) : L.methods[method];
      cards.push({ html: `<div class="s-row">${qrBox(url, L.scan)}<div class="s-grow">
          <div class="s-mt">${esc(name)}</div>
          <a class="s-link" href="${esc(url)}">${ltr(url.replace(/^https:\/\//, ""))}</a>${extraHtml}</div></div>` });
    }
  }
  const oneOff = httpsOnly(/^https?:\/\//i.test(doc.pay_link || "") ? doc.pay_link : doc.pay_link ? "https://" + doc.pay_link : "");
  if (oneOff) {
    cards.push({ html: `<div class="s-row">${qrBox(oneOff, L.scan)}<div class="s-grow">
        <div class="s-mt">${esc(L.payOnline)}</div>
        <a class="s-link" href="${esc(oneOff)}">${ltr(oneOff.replace(/^https:\/\//, ""))}</a></div></div>` });
  }
  cards.sort((x, y) => (y.wide ? 1 : 0) - (x.wide ? 1 : 0)); // bank transfer first, then the QR cards in pairs
  const payHtml = cards.length ? `<section class="s-pay">
      <div class="s-label">${esc(cards.length > 1 ? L.payOptions : L.payment)}</div>
      <div class="s-pay-grid">${cards.map((c) => `<div class="s-card${c.wide || cards.length === 1 ? " wide" : ""}">${c.html}</div>`).join("")}</div>
    </section>` : "";

  const mark = st === "draft" ? L.draft : st === "void" ? L.void : "";
  const footerBits = [issuerName, issuerAddr.join(lang === "ar" ? "، " : ", "), issuer.tax_id ? `${L.taxId}: ${issuer.tax_id}` : ""].filter(Boolean);
  const footer = pick(issuer, "footer", lang);

  return `
  <article class="sheet ${lang === "ar" ? "is-ar" : "is-en"}" dir="${lang === "ar" ? "rtl" : "ltr"}" lang="${lang}" style="--brand:${safeColor(issuer.color)}">
    ${mark ? `<div class="s-mark">${esc(mark)}</div>` : ""}
    <header class="s-head">
      <div class="s-from">
        ${logo ? `<img class="s-logo" src="${logo}" alt="">` : ""}
        <div class="s-name">${esc(issuerName)}</div>
        <div class="s-addr">
          ${issuerAddr.map((x) => `<div>${esc(x)}</div>`).join("")}
          ${issuerContact.length ? `<div class="s-contact">${issuerContact.map((x) => `<span>${ltr(x)}</span>`).join("")}</div>` : ""}
          ${issuer.tax_id ? `<div>${esc(L.taxId)}: ${ltr(issuer.tax_id)}</div>` : ""}
        </div>
      </div>
      <h1 class="s-title">${esc(isQuote ? L.quote : L.invoice)}</h1>
    </header>

    <section class="s-info">
      <div class="s-billto"><div class="s-label">${esc(isQuote ? L.preparedFor : L.billTo)}</div>${billTo}</div>
      <table class="s-details">${details}</table>
    </section>

    ${doc.title ? `<div class="s-subject"><span class="s-label">${esc(L.subject)}</span> ${nl(doc.title)}</div>` : ""}

    <table class="s-lines">
      <thead><tr>
        <th class="c-desc">${esc(L.desc)}</th><th class="c-num">${esc(L.qty)}</th>
        <th class="c-num">${esc(L.price)}</th>
        ${hasTax ? `<th class="c-num">${esc(L.tax)}</th>` : ""}
        <th class="c-num">${esc(L.amount)}</th>
      </tr></thead>
      <tbody>${rows || `<tr><td class="c-empty" colspan="5">—</td></tr>`}</tbody>
    </table>

    <section class="s-sum">
      <div class="s-left">
        <div class="s-words"><div class="s-label">${esc(L.words)}</div><div>${esc(amountInWords(t.total, cur, lang))}</div></div>
      </div>
      <table class="s-totals">${totalsHtml}</table>
    </section>

    ${payHtml}
    ${doc.notes ? `<section class="s-block"><div class="s-label">${esc(L.notes)}</div><div>${nl(doc.notes)}</div></section>` : ""}
    ${doc.terms ? `<section class="s-block"><div class="s-label">${esc(L.terms)}</div><div>${nl(doc.terms)}</div></section>` : ""}

    <footer class="s-foot">
      ${footer ? `<div>${nl(footer)}</div>` : `<div class="s-thanks">${esc(L.thanks)}</div>`}
      <div>${footerBits.map(esc).join(" · ")}</div>
    </footer>
  </article>`;
}
