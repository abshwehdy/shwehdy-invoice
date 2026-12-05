# Shwehdy Invoices — invoice.shwehdy.ly

A private invoicing app on Cloudflare: you, or one of the companies you work for, issue invoices
and quotations in English or Arabic, to saved clients, with saved bank details, numbered per header.

```
src/worker.js        API + serves the app (runs first on every request)
src/access.js        checks the Cloudflare Access sign-in token
migrations/          D1 database schema
public/index.html    the app (no build step)
public/app.css       app + A4 invoice styles
public/js/app.js     screens: invoices, quotations, clients, headers, billing details, editor
public/js/render.js  the printable invoice (English LTR / Arabic RTL)
public/js/calc.js    totals, tax, discounts, currencies, statuses (shared with the Worker)
public/js/words.js   amount in words — English and Arabic (تفقيط)
public/js/qrcode.mjs QR code generator (qrcode-generator, MIT, bundled — nothing loads from outside)
public/fonts/        IBM Plex Sans Arabic (self-hosted, Latin + Arabic)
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
- **Payments**: record full or partial payments; statuses Unpaid / Partly paid / Paid / Overdue.
- **Quotations** → *Convert to invoice*; **Duplicate** any document as a new draft.
- **Dashboard**: outstanding, overdue, invoiced this month/year (per currency), filters, search,
  **CSV export** (opens in Excel with Arabic intact) and a **JSON backup** at `/api/backup`.
- Issued documents keep a snapshot of the header/client/bank as they were, so editing a client
  later doesn't silently change old invoices.

## Deploy (one time, ~15 minutes)

You need: the `shwehdy.ly` zone on your Cloudflare account, Node 18+.

```bash
npm install
npx wrangler login

# 1. database — already done: D1 "shwehdy-invoice" (8f37d122-…) exists with the schema
#    applied, and its id is in wrangler.jsonc.

# 2. Cloudflare Access (dashboard: Zero Trust → Access → Applications → Add → Self-hosted)
#    - Application domain: invoice.shwehdy.ly
#    - Policy: Allow → Include → Emails → your email
#    - Login method: One-time PIN (or Google)
#    - After saving, copy the "Application Audience (AUD) Tag"
#    Your team domain is under Zero Trust → Settings → Custom pages (e.g. shwehdy.cloudflareaccess.com)
#    Put both in wrangler.jsonc → vars.ACCESS_AUD and vars.ACCESS_TEAM_DOMAIN
#    (optional) vars.ALLOWED_EMAILS = "you@example.com" as a second lock

# 3. create tables + deploy (also creates the invoice.shwehdy.ly DNS record)
npm run deploy
```

Open https://invoice.shwehdy.ly, sign in, then: **Headers → + New header**,
**Billing details → + New**, **Clients → + New**, and create your first invoice.

If `ACCESS_AUD` / `ACCESS_TEAM_DOMAIN` are empty the deployed app refuses every request — it fails
closed rather than open.

Later updates: `npm run deploy` (applies any new migrations first).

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

`https://invoice.shwehdy.ly/api/backup` downloads everything as JSON. D1 also keeps 30 days of
point-in-time history: `npx wrangler d1 time-travel restore shwehdy-invoice --timestamp=…`.
