import { checkAccess } from "./access.js";
import { renderSheet, payUrl, esc, fmtDate } from "../public/app/js/render.js";
import { computeTotals, displayStatus, formatMoney, formatNumber, todayIn, addDays, round, num, decimalsOf, CURRENCIES } from "../public/app/js/calc.js";

/* ============================ helpers ============================ */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, msg) => { throw new HttpError(status, msg); };

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...extra },
  });
}

function withHeaders(res, extra = {}) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) r.headers.set(k, v);
  return r;
}

const TZ = (env) => env.TIMEZONE || "Africa/Tripoli";
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const str = (v, max = 4000) => (v == null ? "" : String(v)).slice(0, max);
const intOrNull = (v) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null);

/* ======================= simple entities ======================= */

const ADDRESS = ["address_en", "address_ar", "city_en", "city_ar", "postal_code", "country_en", "country_ar"];

const ENTITIES = {
  issuers: {
    text: ["internal_name", "name_en", "name_ar", ...ADDRESS, "phone", "email", "website", "tax_id", "color",
      "invoice_prefix", "quote_prefix", "default_currency", "default_lang", "terms_en", "terms_ar", "footer_en", "footer_ar"],
    images: ["logo"],
    ints: ["start_number", "yearly_reset", "pad", "default_bank_id", "archived"],
    docCol: "issuer_id",
  },
  clients: {
    text: ["internal_name", "name_en", "name_ar", "contact", ...ADDRESS, "email", "phone", "tax_id", "default_currency", "default_lang", "notes"],
    images: [],
    ints: ["default_issuer_id", "default_bank_id", "terms_days", "archived"],
    docCol: "client_id",
  },
  banks: {
    text: ["label", "holder_en", "holder_ar", "holder_address_en", "holder_address_ar", "bank_en", "bank_ar", "branch_en", "branch_ar",
      "bank_address_en", "bank_address_ar", "account_no", "iban", "swift", "routing_code", "intermediary_bank", "intermediary_swift",
      "currency", "extra_en", "extra_ar", "method", "provider", "pay_url", "crypto_asset", "crypto_network", "wallet_address", "crypto_memo"],
    images: [],
    ints: ["issuer_id", "paypal_amount", "archived"],
    docCol: null, // documents keep a JSON list of methods: see deleteEntity
  },
};

function pickEntity(def, body) {
  const out = {};
  for (const k of def.text) if (k in body) out[k] = str(body[k]);
  for (const k of def.ints) if (k in body) out[k] = intOrNull(body[k]);
  for (const k of def.images) {
    if (!(k in body)) continue;
    const v = body[k];
    if (v == null || v === "") { out[k] = null; continue; }
    if (typeof v !== "string" || !/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(v)) fail(400, `${k}: must be a PNG, JPEG, WebP or SVG image`);
    if (v.length > 900_000) fail(400, `${k}: image is too large (keep it under ~600 KB)`);
    out[k] = v;
  }
  for (const k of ["start_number", "pad", "terms_days"]) if (k in out && out[k] == null) delete out[k];
  if ("start_number" in out) out.start_number = Math.max(1, out.start_number);
  if ("pad" in out) out.pad = Math.min(8, Math.max(1, out.pad));
  if ("method" in out && !METHODS.includes(out.method)) fail(400, "Unknown payment method");
  if ("pay_url" in out) out.pay_url = cleanUrl(out.pay_url, "Payment link");
  if ("wallet_address" in out) out.wallet_address = out.wallet_address.trim();
  return out;
}

const METHODS = ["bank", "cash", "paypal", "wise", "revolut", "link", "crypto"];
const LINK_METHODS = ["paypal", "wise", "revolut", "link"];

/** https links only — they end up clickable on the invoice and inside QR codes */
function cleanUrl(v, what) {
  v = String(v || "").trim();
  if (!v) return "";
  if (!/^https?:\/\//i.test(v)) v = "https://" + v;
  let u;
  try { u = new URL(v); } catch { fail(400, `${what}: not a valid link`); }
  if (u.protocol !== "https:") fail(400, `${what}: must start with https://`);
  return u.toString().slice(0, 500);
}

function checkMethod(row) {
  if (LINK_METHODS.includes(row.method) && !row.pay_url) fail(400, "Add the payment link");
  if (row.method === "crypto" && !row.wallet_address) fail(400, "Add the wallet address");
}

async function listEntity(env, table, all) {
  const { results } = await env.DB.prepare(`SELECT * FROM ${table} ${all ? "" : "WHERE archived = 0"} ORDER BY archived, id`).all();
  return results;
}

async function getRow(env, table, id) {
  return env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first();
}

async function createEntity(env, table, body) {
  const data = pickEntity(ENTITIES[table], body);
  const cols = Object.keys(data);
  if (!cols.length) fail(400, "Nothing to save");
  if (table === "banks") checkMethod({ method: "bank", ...data });
  const row = await env.DB.prepare(
    `INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) RETURNING *`
  ).bind(...cols.map((c) => data[c])).first();
  return row;
}

async function updateEntity(env, table, id, body) {
  const data = pickEntity(ENTITIES[table], body);
  const cols = Object.keys(data);
  if (!cols.length) return getRow(env, table, id);
  const row = await env.DB.prepare(
    `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ? RETURNING *`
  ).bind(...cols.map((c) => data[c]), id).first();
  if (!row) fail(404, "Not found");
  if (table === "banks") checkMethod(row);
  return row;
}

async function deleteEntity(env, table, id) {
  const used = table === "banks"
    ? await env.DB.prepare("SELECT COUNT(*) AS n FROM documents d WHERE EXISTS (SELECT 1 FROM json_each(d.payment_ids) j WHERE j.value = ?)").bind(id).first()
    : await env.DB.prepare(`SELECT COUNT(*) AS n FROM documents WHERE ${ENTITIES[table].docCol} = ?`).bind(id).first();
  if (used.n > 0) {
    await env.DB.prepare(`UPDATE ${table} SET archived = 1, updated_at = datetime('now') WHERE id = ?`).bind(id).run();
    return { archived: true, used: used.n };
  }
  await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
  return { deleted: true };
}

/* ============================ documents ============================ */

const DOC_TEXT = ["title", "reference", "notes", "terms"];

function cleanLines(lines) {
  if (!Array.isArray(lines)) return [];
  return lines.slice(0, 300).map((l) => ({
    desc: str(l && l.desc, 4000),
    unit: str(l && l.unit, 40),
    qty: num(l && l.qty),
    price: num(l && l.price),
    tax: Math.min(100, Math.max(0, num(l && l.tax))),
  }));
}

function pickDoc(body) {
  const out = {};
  for (const k of DOC_TEXT) if (k in body) out[k] = str(body[k], 8000);
  for (const k of ["client_id", "issuer_id"]) if (k in body) out[k] = intOrNull(body[k]);
  if ("payment_ids" in body) {
    const ids = Array.isArray(body.payment_ids) ? body.payment_ids.map(intOrNull).filter((x) => x != null) : [];
    out.payment_ids = ids.slice(0, 1); // one payment method per document
  }
  if ("pay_link" in body) out.pay_link = cleanUrl(body.pay_link, "Payment link");
  // a saved method and a one-off link are alternatives, not both
  if (out.payment_ids && out.payment_ids.length) out.pay_link = "";
  if ("lang" in body) out.lang = body.lang === "ar" ? "ar" : "en";
  if ("currency" in body) out.currency = CURRENCIES[body.currency] ? body.currency : fail(400, "Unknown currency");
  if ("issue_date" in body) out.issue_date = isDate(body.issue_date) ? body.issue_date : fail(400, "Issue date is required");
  if ("due_date" in body) out.due_date = body.due_date ? (isDate(body.due_date) ? body.due_date : fail(400, "Bad due date")) : null;
  if ("discount_type" in body) out.discount_type = body.discount_type === "pct" ? "pct" : "amt";
  if ("discount_value" in body) out.discount_value = Math.max(0, num(body.discount_value));
  if ("lines" in body) out.lines = cleanLines(body.lines);
  return out;
}

function parseDoc(row) {
  if (!row) return row;
  return {
    ...row,
    lines: JSON.parse(row.lines || "[]"),
    payment_ids: JSON.parse(row.payment_ids || "[]"),
    snapshot: row.snapshot ? JSON.parse(row.snapshot) : null,
  };
}

const stripImages = (r) => { if (!r) return null; const { logo, ...rest } = r; return rest; };

async function buildSnapshot(env, doc) {
  const ids = Array.isArray(doc.payment_ids) ? doc.payment_ids : [];
  const [issuer, client, ...banks] = await Promise.all([
    getRow(env, "issuers", doc.issuer_id),
    doc.client_id ? getRow(env, "clients", doc.client_id) : null,
    ...ids.map((id) => getRow(env, "banks", id)),
  ]);
  return JSON.stringify({ issuer: stripImages(issuer), client: client || null, banks: banks.filter(Boolean) });
}

async function getDoc(env, id) {
  const row = await getRow(env, "documents", id);
  if (!row) fail(404, "Document not found");
  return parseDoc(row);
}

async function docWithExtras(env, id) {
  const doc = await getDoc(env, id);
  const { results: payments } = await env.DB.prepare("SELECT * FROM payments WHERE doc_id = ? ORDER BY date, id").bind(id).all();
  const paid = round(payments.reduce((a, p) => a + num(p.amount), 0), decimalsOf(doc.currency));
  const today = todayIn(TZ(env));
  let is_latest = null;
  if (doc.seq != null) {
    const m = await env.DB.prepare("SELECT MAX(seq) AS m FROM documents WHERE issuer_id = ? AND kind = ? AND seq_year = ?")
      .bind(doc.issuer_id, doc.kind, doc.seq_year).first();
    is_latest = m && m.m === doc.seq;
  }
  return { ...doc, payments, paid, balance: round(doc.total - paid, decimalsOf(doc.currency)), display_status: displayStatus(doc, paid, today), is_latest };
}

async function saveTotals(env, id) {
  const doc = await getDoc(env, id);
  const t = computeTotals(doc);
  await env.DB.prepare("UPDATE documents SET subtotal = ?, tax_total = ?, total = ? WHERE id = ?").bind(t.subtotal, t.tax, t.total, id).run();
}

async function createDoc(env, body) {
  const kind = body.kind === "quote" ? "quote" : "invoice";
  const data = pickDoc(body);
  if (!data.issuer_id) fail(400, "Choose a header (issuer) first");
  const issuer = await getRow(env, "issuers", data.issuer_id);
  if (!issuer) fail(400, "Header not found");
  data.issue_date = data.issue_date || todayIn(TZ(env));
  data.lang = data.lang || issuer.default_lang || "en";
  data.currency = data.currency || issuer.default_currency || "LYD";
  data.lines = JSON.stringify(data.lines || []);
  data.payment_ids = JSON.stringify(data.payment_ids || []);
  const cols = ["kind", ...Object.keys(data)];
  const vals = [kind, ...Object.values(data)];
  const row = await env.DB.prepare(
    `INSERT INTO documents (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) RETURNING id`
  ).bind(...vals).first();
  await saveTotals(env, row.id);
  return docWithExtras(env, row.id);
}

async function updateDoc(env, id, body) {
  const doc = await getDoc(env, id);
  if (doc.status === "void") fail(409, "This invoice is void. Restore it before editing.");
  if (doc.status === "converted") fail(409, "This quotation was converted to an invoice and is locked.");
  const data = pickDoc(body);
  if (doc.seq != null && "issuer_id" in data && data.issuer_id !== doc.issuer_id)
    fail(409, "The header can't change after a number was issued — duplicate the document instead.");
  const merged = { ...doc, ...data };
  if ("lines" in data) data.lines = JSON.stringify(data.lines);
  if ("payment_ids" in data) data.payment_ids = JSON.stringify(data.payment_ids);
  const cols = Object.keys(data);
  if (cols.length) {
    await env.DB.prepare(
      `UPDATE documents SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`
    ).bind(...cols.map((c) => data[c]), id).run();
  }
  if (doc.status !== "draft") {
    await env.DB.prepare("UPDATE documents SET snapshot = ? WHERE id = ?").bind(await buildSnapshot(env, merged), id).run();
  }
  await saveTotals(env, id);
  return docWithExtras(env, id);
}

async function issueDoc(env, id) {
  const doc = await getDoc(env, id);
  if (doc.status !== "draft") fail(409, "Already issued");
  if (!doc.lines.length) fail(400, "Add at least one line before issuing");
  if (!doc.client_id) fail(400, "Choose who this is billed to before issuing");
  const newStatus = doc.kind === "quote" ? "sent" : "issued";
  const snapshot = await buildSnapshot(env, doc);

  if (doc.seq == null) {
    const issuer = await getRow(env, "issuers", doc.issuer_id);
    const yearly = !!issuer.yearly_reset;
    const year = yearly ? Number(doc.issue_date.slice(0, 4)) : 0;
    const any = await env.DB.prepare("SELECT 1 AS x FROM documents WHERE issuer_id = ? AND kind = ? AND seq IS NOT NULL LIMIT 1")
      .bind(doc.issuer_id, doc.kind).first();
    // "Start at" applies to the first invoice only; quotations count from 1.
    const floor = any || doc.kind === "quote" ? 1 : Math.max(1, issuer.start_number || 1);
    // One statement takes the next number, so two saves can't get the same one;
    // the unique index is the backstop.
    const [, sel] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE documents SET
           seq = MAX(COALESCE((SELECT MAX(seq) FROM documents WHERE issuer_id = ?1 AND kind = ?2 AND seq_year = ?3), 0) + 1, ?4),
           seq_year = ?3, status = ?5, snapshot = ?6, issued_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?7 AND seq IS NULL`
      ).bind(doc.issuer_id, doc.kind, year, floor, newStatus, snapshot, id),
      env.DB.prepare("SELECT seq FROM documents WHERE id = ?").bind(id),
    ]);
    const seq = sel.results[0].seq;
    const prefix = doc.kind === "quote" ? issuer.quote_prefix : issuer.invoice_prefix;
    const number = formatNumber(prefix, doc.issue_date.slice(0, 4), seq, issuer.pad, yearly);
    await env.DB.prepare("UPDATE documents SET number = ? WHERE id = ?").bind(number, id).run();
  } else {
    await env.DB.prepare("UPDATE documents SET status = ?, snapshot = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(newStatus, snapshot, id).run();
  }
  return docWithExtras(env, id);
}

const TRANSITIONS = {
  invoice: { issued: ["void"], void: ["issued"] },
  quote: { sent: ["accepted", "declined"], accepted: ["sent", "declined"], declined: ["sent", "accepted"] },
};

async function setStatus(env, id, status) {
  const doc = await getDoc(env, id);
  const allowed = (TRANSITIONS[doc.kind][doc.status] || []);
  if (!allowed.includes(status)) fail(409, `Can't change a ${doc.status} ${doc.kind} to ${status}`);
  await env.DB.prepare("UPDATE documents SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(status, id).run();
  return docWithExtras(env, id);
}

async function copyDoc(env, src, kind, extra = {}) {
  const client = src.client_id ? await getRow(env, "clients", src.client_id) : null;
  const today = todayIn(TZ(env));
  const terms = kind === "quote" ? 30 : (client && client.terms_days != null ? client.terms_days : 15);
  return createDoc(env, {
    kind,
    issuer_id: src.issuer_id, client_id: src.client_id, payment_ids: src.payment_ids,
    lang: src.lang, currency: src.currency,
    issue_date: today, due_date: addDays(today, terms),
    title: src.title, reference: src.reference, lines: src.lines,
    discount_type: src.discount_type, discount_value: src.discount_value,
    notes: src.notes, terms: src.terms,
    ...extra,
  });
}

async function convertDoc(env, id) {
  const q = await getDoc(env, id);
  if (q.kind !== "quote") fail(400, "Only quotations can be converted");
  if (q.converted_to) fail(409, "Already converted");
  if (q.status === "declined") fail(409, "This quotation was declined");
  const inv = await copyDoc(env, q, "invoice", { reference: q.reference || q.number || "" });
  await env.DB.batch([
    env.DB.prepare("UPDATE documents SET converted_from = ? WHERE id = ?").bind(q.id, inv.id),
    env.DB.prepare("UPDATE documents SET converted_to = ?, status = 'converted', updated_at = datetime('now') WHERE id = ?").bind(inv.id, q.id),
  ]);
  return docWithExtras(env, inv.id);
}

async function deleteDoc(env, id, body = {}) {
  const doc = await getDoc(env, id);
  // issued documents (e.g. issued by mistake) can be deleted too, but only by typing their number
  if (doc.status !== "draft" && doc.number && String(body.confirm || "").trim() !== doc.number)
    fail(400, `To delete an issued document, type its number (${doc.number}) to confirm.`);
  const stmts = [env.DB.prepare("DELETE FROM payments WHERE doc_id = ?").bind(id)];
  if (doc.converted_from) {
    const q = await getRow(env, "documents", doc.converted_from);
    if (q) stmts.push(env.DB.prepare("UPDATE documents SET converted_to = NULL, status = ? WHERE id = ?").bind(q.seq != null ? "accepted" : "draft", q.id));
  }
  stmts.push(env.DB.prepare("UPDATE documents SET converted_from = NULL WHERE converted_from = ?").bind(id));
  stmts.push(env.DB.prepare("DELETE FROM documents WHERE id = ?").bind(id));
  await env.DB.batch(stmts);
  return { deleted: true };
}

function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24)); // 192 bits: unguessable
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** turn a document's share link on / off, or replace it with a new one */
async function setShare(env, id, body) {
  const doc = await getDoc(env, id);
  if (doc.status === "draft") fail(409, "Issue it first — drafts can't be shared.");
  if (body.regenerate || (body.enabled && !doc.share_token)) {
    await env.DB.prepare("UPDATE documents SET share_token = ?, share_enabled = 1, view_count = 0, first_viewed_at = NULL, last_viewed_at = NULL WHERE id = ?")
      .bind(newToken(), id).run();
  } else {
    await env.DB.prepare("UPDATE documents SET share_enabled = ? WHERE id = ?").bind(body.enabled ? 1 : 0, id).run();
  }
  return docWithExtras(env, id);
}

async function addPayment(env, id, body) {
  const doc = await getDoc(env, id);
  if (doc.kind !== "invoice" || doc.status !== "issued") fail(409, "Payments can only be recorded on issued invoices");
  const amount = round(num(body.amount), decimalsOf(doc.currency));
  if (!(amount > 0)) fail(400, "Amount must be more than zero");
  if (!isDate(body.date)) fail(400, "Payment date is required");
  await env.DB.prepare("INSERT INTO payments (doc_id, date, amount, method, note) VALUES (?, ?, ?, ?, ?)")
    .bind(id, body.date, amount, str(body.method, 100), str(body.note, 500)).run();
  return docWithExtras(env, id);
}

async function deletePayment(env, pid) {
  const p = await getRow(env, "payments", pid);
  if (!p) fail(404, "Payment not found");
  await env.DB.prepare("DELETE FROM payments WHERE id = ?").bind(pid).run();
  return docWithExtras(env, p.doc_id);
}

async function listDocs(env, url) {
  const p = url.searchParams;
  const where = ["d.kind = ?"], args = [p.get("kind") === "quote" ? "quote" : "invoice"];
  if (p.get("issuer")) { where.push("d.issuer_id = ?"); args.push(Number(p.get("issuer"))); }
  if (p.get("client")) { where.push("d.client_id = ?"); args.push(Number(p.get("client"))); }
  if (isDate(p.get("from"))) { where.push("d.issue_date >= ?"); args.push(p.get("from")); }
  if (isDate(p.get("to"))) { where.push("d.issue_date <= ?"); args.push(p.get("to")); }
  const q = (p.get("q") || "").trim();
  if (q) {
    where.push("(d.number LIKE ?1x OR d.title LIKE ?1x OR d.reference LIKE ?1x OR c.name_en LIKE ?1x OR c.name_ar LIKE ?1x OR c.internal_name LIKE ?1x)");
  }
  let sql = `SELECT d.id, d.kind, d.status, d.number, d.issue_date, d.due_date, d.currency, d.total, d.title, d.reference,
      d.lang, d.issuer_id, d.client_id, d.converted_to, d.converted_from, d.share_enabled, d.view_count,
      c.name_en AS client_en, c.name_ar AS client_ar, c.internal_name AS client_internal,
      i.name_en AS issuer_en, i.name_ar AS issuer_ar, i.internal_name AS issuer_internal, i.color AS issuer_color,
      COALESCE((SELECT SUM(amount) FROM payments pm WHERE pm.doc_id = d.id), 0) AS paid
    FROM documents d LEFT JOIN clients c ON c.id = d.client_id LEFT JOIN issuers i ON i.id = d.issuer_id
    WHERE ${where.join(" AND ")} ORDER BY d.issue_date DESC, d.id DESC LIMIT 1000`;
  // bind the search term once per LIKE
  if (q) {
    const like = "%" + q.replace(/[%_]/g, (m) => "\\" + m) + "%";
    sql = sql.split("?1x").join("? ESCAPE '\\'");
    for (let i = 0; i < 6; i++) args.push(like);
  }
  const { results } = await env.DB.prepare(sql).bind(...args).all();
  const today = todayIn(TZ(env));
  let rows = results.map((r) => {
    const d = decimalsOf(r.currency);
    return { ...r, paid: round(r.paid, d), balance: round(r.total - r.paid, d), display_status: displayStatus(r, r.paid, today) };
  });
  const st = p.get("status");
  if (st) rows = rows.filter((r) => r.display_status === st || (st === "open" && ["unpaid", "partial", "overdue"].includes(r.display_status)));
  return rows;
}

async function summary(env) {
  const today = todayIn(TZ(env));
  const year = today.slice(0, 4), month = today.slice(0, 7);
  const { results } = await env.DB.prepare(
    `SELECT d.kind, d.status, d.currency, d.total, d.due_date, d.issue_date,
       COALESCE((SELECT SUM(amount) FROM payments pm WHERE pm.doc_id = d.id), 0) AS paid
     FROM documents d`
  ).all();
  const out = { outstanding: {}, overdue: {}, overdue_count: 0, invoiced_year: {}, invoiced_month: {}, drafts: 0, open_quotes: 0 };
  const add = (o, cur, v) => { o[cur] = round((o[cur] || 0) + v, decimalsOf(cur)); };
  for (const r of results) {
    if (r.status === "draft") { out.drafts++; continue; }
    if (r.kind === "quote") { if (r.status === "sent" || r.status === "accepted") out.open_quotes++; continue; }
    if (r.status === "void") continue;
    const bal = round(r.total - r.paid, decimalsOf(r.currency));
    if (bal > 0) add(out.outstanding, r.currency, bal);
    if (bal > 0 && r.due_date && r.due_date < today) { add(out.overdue, r.currency, bal); out.overdue_count++; }
    if (r.issue_date.startsWith(year)) add(out.invoiced_year, r.currency, r.total);
    if (r.issue_date.startsWith(month)) add(out.invoiced_month, r.currency, r.total);
  }
  return out;
}

function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"` : s;
}

async function exportCsv(env, url) {
  const rows = await listDocs(env, url);
  const head = ["Number", "Status", "Issue date", "Due date", "Header", "Client", "Title", "Reference", "Currency", "Total", "Paid", "Balance"];
  const lines = [head.join(",")];
  for (const r of rows) {
    lines.push([r.number || "(draft)", r.display_status, r.issue_date, r.due_date || "", r.issuer_internal || r.issuer_en || r.issuer_ar, r.client_internal || r.client_en || r.client_ar,
      r.title, r.reference, r.currency, r.total, r.paid, r.balance].map(csvCell).join(","));
  }
  const kind = url.searchParams.get("kind") === "quote" ? "quotations" : "invoices";
  return new Response("﻿" + lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${kind}-${todayIn(TZ(env))}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

async function backup(env) {
  const out = { exported_at: new Date().toISOString(), version: 1 };
  for (const t of ["issuers", "clients", "banks", "documents", "payments"]) {
    out[t] = (await env.DB.prepare(`SELECT * FROM ${t} ORDER BY id`).all()).results;
  }
  return new Response(JSON.stringify(out, null, 1), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="invoices-backup-${todayIn(TZ(env))}.json"`,
      "Cache-Control": "no-store",
    },
  });
}

/* ============================== router ============================== */

async function readBody(req) {
  const t = req.headers.get("Content-Type") || "";
  if (!t.includes("application/json")) return {};
  try { return (await req.json()) || {}; } catch { fail(400, "Invalid JSON"); }
}

async function api(req, env, url, user) {
  const m = req.method;
  const parts = url.pathname.replace(/^\/app\/api\/?/, "").split("/").filter(Boolean);
  const [res, idStr, action] = parts;
  const id = idStr != null ? Number(idStr) : null;
  if (idStr != null && !Number.isInteger(id)) fail(404, "Not found");

  if (m !== "GET") {
    // custom header + same origin: a page on another site can't make these requests
    if (req.headers.get("X-App") !== "1") fail(403, "Missing app header");
    const origin = req.headers.get("Origin");
    if (origin && origin !== url.origin) fail(403, "Cross-origin request refused");
  }

  if (res === "me" && m === "GET") return { email: user.email };
  if (res === "bootstrap" && m === "GET") {
    const [issuers, clients, banks] = await Promise.all([
      listEntity(env, "issuers", true), listEntity(env, "clients", true), listEntity(env, "banks", true),
    ]);
    return { email: user.email, today: todayIn(TZ(env)), issuers, clients, banks };
  }

  if (ENTITIES[res]) {
    if (id == null && m === "GET") return listEntity(env, res, url.searchParams.get("all") === "1");
    if (id == null && m === "POST") return createEntity(env, res, await readBody(req));
    if (id != null && m === "GET") { const r = await getRow(env, res, id); if (!r) fail(404, "Not found"); return r; }
    if (id != null && m === "PUT") return updateEntity(env, res, id, await readBody(req));
    if (id != null && m === "DELETE") return deleteEntity(env, res, id);
  }

  if (res === "documents") {
    if (id == null && m === "GET") return listDocs(env, url);
    if (id == null && m === "POST") return createDoc(env, await readBody(req));
    if (id != null && !action && m === "GET") return docWithExtras(env, id);
    if (id != null && !action && m === "PUT") return updateDoc(env, id, await readBody(req));
    if (id != null && !action && m === "DELETE") return deleteDoc(env, id, await readBody(req));
    if (id != null && m === "POST") {
      if (action === "issue") return issueDoc(env, id);
      if (action === "status") return setStatus(env, id, (await readBody(req)).status);
      if (action === "duplicate") { const d = await getDoc(env, id); return copyDoc(env, d, d.kind); }
      if (action === "convert") return convertDoc(env, id);
      if (action === "payments") return addPayment(env, id, await readBody(req));
      if (action === "share") return setShare(env, id, await readBody(req));
    }
  }
  if (res === "payments" && id != null && m === "DELETE") return deletePayment(env, id);
  if (res === "summary" && m === "GET") return summary(env);
  if (res === "export.csv" && m === "GET") return exportCsv(env, url);
  if (res === "backup" && m === "GET") return backup(env);

  fail(404, "Not found");
}

/* ============================ shared invoice page ============================ */

const PREVIEW_BOTS = /WhatsApp|facebookexternalhit|Facebot|TelegramBot|Twitterbot|Slackbot|LinkedInBot|Discordbot|SkypeUriPreview|Googlebot|bingbot|Applebot|redditbot|Embedly|Iframely|Outlook|Microsoft Office|Teams|Viber|Signal|preview|bot\b|crawler|spider/i;

const VIEW_JS = `(function(){
  var sc=document.getElementById("scale"), wrap=document.getElementById("wrap");
  function fit(){ if(!sc||!wrap) return; var s=Math.min(1,(wrap.clientWidth-4)/794), sh=sc.firstElementChild;
    sc.style.transform=s===1?"none":"scale("+s+")"; sc.style.width=Math.floor(794*s)+"px";
    sc.style.height=Math.ceil((sh?sh.offsetHeight:1123)*s)+"px"; }
  addEventListener("resize",fit); if(document.fonts&&document.fonts.ready) document.fonts.ready.then(fit); fit();
  var b=document.getElementById("printBtn"); if(b) b.addEventListener("click",function(){ window.print(); });
})();`;

const SHARE_TEXT = {
  en: { pdf: "Download PDF", pay: "Pay online", due: "Amount due", total: "Total", paid: "Paid", void: "This invoice has been cancelled.", invoice: "Invoice", quote: "Quotation" },
  ar: { pdf: "تحميل PDF", pay: "ادفع إلكترونياً", due: "المبلغ المستحق", total: "الإجمالي", paid: "مدفوعة", void: "تم إلغاء هذه الفاتورة.", invoice: "فاتورة", quote: "عرض سعر" },
};

async function sharedDoc(env, token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const row = await env.DB.prepare("SELECT * FROM documents WHERE share_token = ? AND share_enabled = 1").bind(token).first();
  if (!row || row.status === "draft") return null;
  return parseDoc(row);
}

async function sharePage(req, env, url, token, rest) {
  const doc = await sharedDoc(env, token);
  if (!doc) return notFound();

  // the page's own files, served only alongside a valid link
  if (rest === "app.css") return withHeaders(await env.ASSETS.fetch(new Request(new URL("/app/app.css", url))), { "Cache-Control": "private, max-age=3600", "X-Robots-Tag": "noindex" });
  if (/^fonts\/plex-(latin|arabic)-(400|500|700)\.woff2$/.test(rest))
    return withHeaders(await env.ASSETS.fetch(new Request(new URL("/app/" + rest, url))), { "Cache-Control": "private, max-age=86400", "X-Robots-Tag": "noindex" });
  if (rest === "view.js") return new Response(VIEW_JS, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", ...SECURITY_HEADERS } });
  if (rest) return notFound();

  const extras = await docWithExtras(env, doc.id);
  const snap = doc.snapshot || {};
  const live = await getRow(env, "issuers", doc.issuer_id);
  const issuer = { ...(live || {}), ...(snap.issuer || {}), logo: live ? live.logo : null };
  const banks = (doc.payment_ids || []).map((id) => (snap.banks || []).find((b) => b.id === id)).filter(Boolean);
  const html = renderSheet(doc, { issuer, client: snap.client, banks, paid: extras.paid, displayStatus: extras.display_status });

  // count real opens (not link-preview robots, not HEAD)
  if (req.method === "GET" && !PREVIEW_BOTS.test(req.headers.get("User-Agent") || "")) {
    await env.DB.prepare(`UPDATE documents SET view_count = view_count + 1,
        first_viewed_at = COALESCE(first_viewed_at, datetime('now')), last_viewed_at = datetime('now') WHERE id = ?`).bind(doc.id).run();
  }

  const lang = doc.lang === "ar" ? "ar" : "en";
  const T = SHARE_TEXT[lang];
  const kindWord = doc.kind === "quote" ? T.quote : T.invoice;
  const issuerName = (lang === "ar" ? issuer.name_ar || issuer.name_en : issuer.name_en || issuer.name_ar) || "";
  const due = doc.kind === "invoice" && extras.paid > 0 ? extras.balance : doc.total;
  const amount = `${formatMoney(due, doc.currency)} ${doc.currency}`;
  const title = `${kindWord} ${doc.number}${issuerName ? " — " + issuerName : ""}`;
  const desc = extras.display_status === "void" ? T.void
    : extras.display_status === "paid" ? `${T.total}: ${formatMoney(doc.total, doc.currency)} ${doc.currency} · ${T.paid}`
    : `${doc.kind === "invoice" ? T.due : T.total}: ${amount}${doc.due_date ? " · " + fmtDate(doc.due_date, lang) : ""}`;

  // same text for the visible bar, with the amount kept left-to-right inside Arabic
  const bdi = (x) => `<bdi dir="ltr">${esc(x)}</bdi>`;
  const descHtml = extras.display_status === "void" ? esc(T.void)
    : extras.display_status === "paid" ? `${esc(T.total)}: ${bdi(formatMoney(doc.total, doc.currency) + " " + doc.currency)} · ${esc(T.paid)}`
    : `${esc(doc.kind === "invoice" ? T.due : T.total)}: ${bdi(amount)}${doc.due_date ? " · " + esc(fmtDate(doc.due_date, lang)) : ""}`;

  // a "Pay online" button when the invoice carries a payment link
  let payLink = "";
  if (doc.kind === "invoice" && !["paid", "void"].includes(extras.display_status)) {
    if (/^https:\/\//.test(doc.pay_link || "")) payLink = doc.pay_link;
    else if (banks[0] && ["paypal", "wise", "revolut", "link"].includes(banks[0].method)) payLink = payUrl(banks[0], due, doc.currency);
  }

  const page = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta name="description" content="${esc(desc)}">
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/i/${token}/app.css">
<style>
  body{background:#efeee9}
  .sbar{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 18px;background:#fbfaf7;border-bottom:1px solid #e2e0da}
  .sbar .t{flex:1;min-width:0}
  .sbar .t b{display:block;font-size:15px;line-height:1.35}
  .sbar .t span{color:#666;font-size:13px}
  .sbar .btn{font-size:14px}
  .sview{padding:20px 12px 50px;display:flex;justify-content:center}
  @media print{.sbar{display:none}.sview{padding:0;display:block}}
</style>
</head>
<body>
<header class="sbar" dir="${lang === "ar" ? "rtl" : "ltr"}">
  <div class="t"><b>${esc(title)}</b><span>${descHtml}</span></div>
  ${payLink ? `<a class="btn" href="${esc(payLink)}" rel="noopener noreferrer" target="_blank">${esc(T.pay)}</a>` : ""}
  <button class="btn primary" id="printBtn" type="button">${esc(T.pdf)}</button>
</header>
<main class="sview"><div class="sheet-wrap" id="wrap"><div class="sheet-scale" id="scale">${html}</div></div></main>
<script src="/i/${token}/view.js"></script>
</body>
</html>`;
  return new Response(page, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive", ...SECURITY_HEADERS },
  });
}

/* Public: only the bare sign-in page. Private: everything under /app/. Anything else: 404. */
const PUBLIC_FILES = new Set(["/", "/robots.txt"]);
const PUBLIC_HEADERS = { "X-Robots-Tag": "noindex, nofollow, noarchive", "Cache-Control": "public, max-age=300" };

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex", ...SECURITY_HEADERS },
  });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;

    if (PUBLIC_FILES.has(path)) {
      if (req.method !== "GET" && req.method !== "HEAD") return notFound();
      return withHeaders(await env.ASSETS.fetch(req), PUBLIC_HEADERS);
    }
    if (path === "/index.html") return Response.redirect(url.origin + "/", 301);
    const share = path.match(/^\/i\/([A-Za-z0-9_-]+)\/?(.*)$/);
    if (share) {
      if (req.method !== "GET" && req.method !== "HEAD") return notFound();
      return sharePage(req, env, url, share[1], share[2]);
    }
    if (path === "/app") return Response.redirect(url.origin + "/app/", 302);
    if (!path.startsWith("/app/")) return notFound();

    // ---- private from here on: needs a valid Cloudflare Access sign-in ----
    const auth = await checkAccess(req, env);
    if (!auth.ok) {
      if (path.startsWith("/app/api/")) return json({ error: auth.reason }, 403);
      return new Response(`Access denied: ${auth.reason}`, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex", ...SECURITY_HEADERS } });
    }
    if (path.startsWith("/app/api/")) {
      try {
        const out = await api(req, env, url, auth);
        return out instanceof Response ? withHeaders(out) : json(out);
      } catch (e) {
        const status = e.status || 500;
        if (status === 500) console.error(e);
        const msg = status === 500 && /UNIQUE/.test(String(e.message)) ? "That number was just taken — try again." : e.message;
        return json({ error: status === 500 && !/UNIQUE/.test(String(e.message)) ? "Server error: " + e.message : msg }, status);
      }
    }
    const res = await env.ASSETS.fetch(req);
    if (res.status === 404) return notFound();
    const cache = /\.(woff2|png|svg)$/.test(path) ? "private, max-age=86400" : "no-cache";
    return withHeaders(res, { "Cache-Control": cache, "X-Robots-Tag": "noindex" });
  },
};
