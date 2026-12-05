-- Issuers: the header of an invoice — you, or a company you work for.
CREATE TABLE issuers (
  id               INTEGER PRIMARY KEY,
  name_en          TEXT NOT NULL DEFAULT '',
  name_ar          TEXT NOT NULL DEFAULT '',
  address_en       TEXT NOT NULL DEFAULT '',   -- street, building, district
  address_ar       TEXT NOT NULL DEFAULT '',
  city_en          TEXT NOT NULL DEFAULT '',
  city_ar          TEXT NOT NULL DEFAULT '',
  postal_code      TEXT NOT NULL DEFAULT '',
  country_en       TEXT NOT NULL DEFAULT '',
  country_ar       TEXT NOT NULL DEFAULT '',
  phone            TEXT NOT NULL DEFAULT '',
  email            TEXT NOT NULL DEFAULT '',
  website          TEXT NOT NULL DEFAULT '',
  tax_id           TEXT NOT NULL DEFAULT '',
  logo             TEXT,
  color            TEXT NOT NULL DEFAULT '#0e6357',
  invoice_prefix   TEXT NOT NULL DEFAULT 'INV',
  quote_prefix     TEXT NOT NULL DEFAULT 'QUO',
  start_number     INTEGER NOT NULL DEFAULT 1,
  yearly_reset     INTEGER NOT NULL DEFAULT 1,
  pad              INTEGER NOT NULL DEFAULT 3,
  default_currency TEXT NOT NULL DEFAULT 'LYD',
  default_lang     TEXT NOT NULL DEFAULT 'en',
  default_bank_id  INTEGER,
  terms_en         TEXT NOT NULL DEFAULT '',
  terms_ar         TEXT NOT NULL DEFAULT '',
  footer_en        TEXT NOT NULL DEFAULT '',
  footer_ar        TEXT NOT NULL DEFAULT '',
  archived         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Clients: who the invoice is billed to.
CREATE TABLE clients (
  id               INTEGER PRIMARY KEY,
  name_en          TEXT NOT NULL DEFAULT '',
  name_ar          TEXT NOT NULL DEFAULT '',
  contact          TEXT NOT NULL DEFAULT '',
  address_en       TEXT NOT NULL DEFAULT '',   -- street, building, district
  address_ar       TEXT NOT NULL DEFAULT '',
  city_en          TEXT NOT NULL DEFAULT '',
  city_ar          TEXT NOT NULL DEFAULT '',
  postal_code      TEXT NOT NULL DEFAULT '',
  country_en       TEXT NOT NULL DEFAULT '',
  country_ar       TEXT NOT NULL DEFAULT '',
  email            TEXT NOT NULL DEFAULT '',
  phone            TEXT NOT NULL DEFAULT '',
  tax_id           TEXT NOT NULL DEFAULT '',
  default_issuer_id INTEGER,
  default_bank_id  INTEGER,
  default_currency TEXT NOT NULL DEFAULT '',
  default_lang     TEXT NOT NULL DEFAULT '',
  terms_days       INTEGER NOT NULL DEFAULT 15,
  notes            TEXT NOT NULL DEFAULT '',
  archived         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Payment methods ("billing details"): bank transfer, cash, PayPal / Wise / Revolut link, crypto wallet.
CREATE TABLE banks (
  id               INTEGER PRIMARY KEY,
  method           TEXT NOT NULL DEFAULT 'bank' CHECK (method IN ('bank','cash','paypal','wise','revolut','link','crypto')),
  label            TEXT NOT NULL DEFAULT '',
  issuer_id        INTEGER,
  holder_en        TEXT NOT NULL DEFAULT '',   -- beneficiary / account holder
  holder_ar        TEXT NOT NULL DEFAULT '',
  holder_address_en TEXT NOT NULL DEFAULT '',
  holder_address_ar TEXT NOT NULL DEFAULT '',
  bank_en          TEXT NOT NULL DEFAULT '',
  bank_ar          TEXT NOT NULL DEFAULT '',
  branch_en        TEXT NOT NULL DEFAULT '',
  branch_ar        TEXT NOT NULL DEFAULT '',
  bank_address_en  TEXT NOT NULL DEFAULT '',
  bank_address_ar  TEXT NOT NULL DEFAULT '',
  account_no       TEXT NOT NULL DEFAULT '',
  iban             TEXT NOT NULL DEFAULT '',
  swift            TEXT NOT NULL DEFAULT '',
  routing_code     TEXT NOT NULL DEFAULT '',   -- sort code / ABA / BSB
  intermediary_bank TEXT NOT NULL DEFAULT '',  -- correspondent bank for foreign transfers
  intermediary_swift TEXT NOT NULL DEFAULT '',
  -- online payment links
  provider         TEXT NOT NULL DEFAULT '',   -- name shown for a generic link
  pay_url          TEXT NOT NULL DEFAULT '',
  paypal_amount    INTEGER NOT NULL DEFAULT 1, -- add the invoice amount to a paypal.me link
  -- cryptocurrency
  crypto_asset     TEXT NOT NULL DEFAULT '',   -- USDT, BTC, ETH...
  crypto_network   TEXT NOT NULL DEFAULT '',   -- TRC20, ERC20, Bitcoin...
  wallet_address   TEXT NOT NULL DEFAULT '',
  crypto_memo      TEXT NOT NULL DEFAULT '',
  currency         TEXT NOT NULL DEFAULT '',
  extra_en         TEXT NOT NULL DEFAULT '',
  extra_ar         TEXT NOT NULL DEFAULT '',
  archived         INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Invoices and quotations.
CREATE TABLE documents (
  id               INTEGER PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('invoice','quote')),
  status           TEXT NOT NULL DEFAULT 'draft',
  issuer_id        INTEGER NOT NULL REFERENCES issuers(id),
  client_id        INTEGER REFERENCES clients(id),
  payment_ids      TEXT NOT NULL DEFAULT '[]',  -- payment methods printed on this document, in order
  pay_link         TEXT NOT NULL DEFAULT '',    -- optional one-off payment link for this document
  lang             TEXT NOT NULL DEFAULT 'en',
  currency         TEXT NOT NULL DEFAULT 'LYD',
  issue_date       TEXT NOT NULL,
  due_date         TEXT,
  title            TEXT NOT NULL DEFAULT '',
  reference        TEXT NOT NULL DEFAULT '',
  lines            TEXT NOT NULL DEFAULT '[]',
  discount_type    TEXT NOT NULL DEFAULT 'amt',
  discount_value   REAL NOT NULL DEFAULT 0,
  notes            TEXT NOT NULL DEFAULT '',
  terms            TEXT NOT NULL DEFAULT '',
  -- numbering: assigned once, when the document is issued
  seq              INTEGER,
  seq_year         INTEGER,
  number           TEXT,
  -- issuer / client / bank as they were when issued (or last saved after issue)
  snapshot         TEXT,
  subtotal         REAL NOT NULL DEFAULT 0,
  tax_total        REAL NOT NULL DEFAULT 0,
  total            REAL NOT NULL DEFAULT 0,
  converted_from   INTEGER REFERENCES documents(id),
  converted_to     INTEGER REFERENCES documents(id),
  issued_at        TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX documents_seq ON documents(issuer_id, kind, seq_year, seq) WHERE seq IS NOT NULL;
CREATE INDEX documents_list ON documents(kind, issue_date DESC);
CREATE INDEX documents_client ON documents(client_id);

CREATE TABLE payments (
  id               INTEGER PRIMARY KEY,
  doc_id           INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  date             TEXT NOT NULL,
  amount           REAL NOT NULL,
  method           TEXT NOT NULL DEFAULT '',
  note             TEXT NOT NULL DEFAULT '',
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX payments_doc ON payments(doc_id);
