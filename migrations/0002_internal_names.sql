-- Private names, shown only inside the app (lists, menus, search) — never printed.
ALTER TABLE issuers ADD COLUMN internal_name TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN internal_name TEXT NOT NULL DEFAULT '';
