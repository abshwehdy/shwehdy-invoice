# Shwehdy Invoices — inv.shwehdy.ly

A private invoicing app on Cloudflare: you, or one of the companies you work for, issue invoices
and quotations in English or Arabic, to saved clients, with saved bank details, numbered per header.

```
src/worker.js        API + serves the app (runs first on every request)
src/access.js        checks the Cloudflare Access sign-in token
migrations/          D1 database schema
public/index.html    public page: a bare "Sign in" button, nothing else
public/app/index.html the app (no build step), served at /app/
public/app/app.css   app + A4 invoice styles
public/app/js/app.js     screens: invoices, quotations, clients, headers, billing details, editor
public/app/js/render.js  the printable invoice (English LTR / Arabic RTL)
public/app/js/calc.js    totals, tax, discounts, currencies, statuses (shared with the Worker)
public/app/js/words.js   amount in words — English and Arabic (تفقيط)
public/app/js/qrcode.mjs QR code generator (qrcode-generator, MIT, bundled — nothing loads from outside)
public/app/fonts/        IBM Plex Sans Arabic (self-hosted, Latin + Arabic)
```

## What it does

- **Login**: Cloudflare Access (one-time code to your email). The Worker also verifies the Access
  token itself, so nothing is served without your sign-in.
- **Headers** (who the invoice is from): you, or each company. Name and full address (street,
  city, postal code, country) in English and Arabic, contact details, tax ID, optional logo,
  accent colour, default terms and footer, and its own numbering (`SHW-2026-021`).
- **Clients** (billing address) with the same full address in English and Arabic, and defaults:
  header, bank, currency, language, payment terms.
- **Payment methods** (billing details), each with a type:
  - *Bank transfer* — beneficiary name and address, bank, branch, bank address, account number,
    IBAN, SWIFT/BIC, routing/sort code, intermediary bank + SWIFT.
  - *Cash* — prints "Payment in cash", or your own note (e.g. where to pay).
  - *PayPal / Wise / Revolut* (or any other link) — printed as a clickable link **and a QR code**.
    PayPal.me links can add the invoice amount automatically (USD, EUR, GBP, AED invoices).
  - *Cryptocurrency* — coin, network, wallet address and memo, **with a QR code** and a
    "send only USDT on TRC20" style warning.
  On each invoice you choose one: a saved method, a one-off payment link for that invoice only
  (e.g. a Stripe link with the amount, printed with its own QR code), or none.
- **Layout**: a standard business invoice — company and full address top-left, title top-right,
  Bill to beside the invoice details, line table, totals, amount in words, payment details,
  terms, and a footer with the company's name and address. A typical invoice fits one A4 page.
- **Invoices & quotations**: English or Arabic with one click, lines with unit and per-line tax,
  discount (amount or %), 7 currencies (LYD with 3 decimals), amount in words, live A4 preview,
  Print / Save PDF (file is named after the invoice number).
- **Numbering**: given out by the server only when you press *Issue*, in one database statement,
  with a unique index — no duplicates, and drafts you abandon never leave gaps. Reprinting never
  changes a number. Void an invoice instead of deleting it; it keeps its number.
- **Share by WhatsApp / email**: a private link per issued document, with WhatsApp, Email,
  Copy link and (on phones) Share… buttons that send it with a short message in the invoice's
  language; you see whether the client opened it.
- **Payments**: record full or partial payments; statuses Unpaid / Partly paid / Paid / Overdue.
- **Quotations** → *Convert to invoice*; **Duplicate** any document as a new draft.
- **Dashboard**: outstanding, overdue, invoiced this month/year (per currency), filters, search,
  **CSV export** (opens in Excel with Arabic intact) and a **JSON backup** at `/api/backup`.
- Issued documents keep a snapshot of the header/client/bank as they were, so editing a client
  later doesn't silently change old invoices.

## What's public

- `https://inv.shwehdy.ly/` — a blank page with one **Sign in** button. No name, logo, icon or text;
  `noindex`, and `robots.txt` disallows everything.
- `https://inv.shwehdy.ly/app/` — the app, its files and its API (`/app/api/…`). Cloudflare Access
  protects this path, and the Worker also refuses any request without a valid Access token.
- `https://inv.shwehdy.ly/i/<secret>` — a **share link** for one issued invoice or quotation
  (only when you create it). Shows that document with Download PDF (and Pay online when it has a
  payment link). 192-bit random token, `noindex`, no-store; turn it off or replace it any time
  and it returns 404. Opens are counted, link-preview robots (WhatsApp, Outlook…) are not.
- Anything else — `404 Not found`.

Cloudflare Access setup for this: an Access application for **inv.shwehdy.ly** with path **app**
(policy "Email Invoice"), and the Worker-level Access set to **Previews only** so `/` stays public.
Every AUD tag in use is listed in `ACCESS_AUD` (comma-separated).

## Deploy

Already set up on Cloudflare:
- D1 database `shwehdy-invoice` with the schema applied (id e19b8753-… in `wrangler.jsonc`).
- Cloudflare Access app protecting `shwehdy-invoice.abshwehdy.workers.dev`
  (team `321ly.cloudflareaccess.com`, AUD in `wrangler.jsonc`).

To publish: Workers & Pages → Create → Import a repository → `abshwehdy/shwehdy-invoice`,
build command empty, deploy command `npx wrangler deploy`. Every push to `main` then redeploys.
(Or from a computer: `npm install && npx wrangler login && npm run deploy`.)

The Worker is named `shwehdy-invoice` so it answers at https://shwehdy-invoice.abshwehdy.workers.dev — the same
hostname as the Access app. Preview URLs are off so there's no second, unprotected address.

If Access is ever removed or its AUD / team domain don't match, the Worker refuses every request
(it fails closed, never open).

### Moving to inv.shwehdy.ly later
Requires the `shwehdy.ly` zone on this Cloudflare account. In `wrangler.jsonc` add
`"routes": [{ "pattern": "inv.shwehdy.ly", "custom_domain": true }]` and set
`"workers_dev": false`; in Zero Trust edit the Access app's domain to `inv.shwehdy.ly`
(the AUD tag stays the same).

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:local
npm run dev            # http://localhost:8787 — sign-in skipped via .dev.vars
```

`.dev.vars` (`DEV_BYPASS_AUTH=true`) is only read by `wrangler dev` and is never uploaded; the bypass
is also ignored whenever `ACCESS_AUD` is set.

## Printing

Print / Save PDF → *Save as PDF*, paper A4. Margins are set by the page itself. Long invoices
flow onto more pages with the table header repeated.

## Backups

`https://inv.shwehdy.ly/api/backup` downloads everything as JSON. D1 also keeps 30 days of
point-in-time history: `npx wrangler d1 time-travel restore shwehdy-invoice --timestamp=…`.
