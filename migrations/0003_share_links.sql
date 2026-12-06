-- Private share links: inv.shwehdy.ly/i/<share_token>
ALTER TABLE documents ADD COLUMN share_token TEXT;
ALTER TABLE documents ADD COLUMN share_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN first_viewed_at TEXT;
ALTER TABLE documents ADD COLUMN last_viewed_at TEXT;
CREATE UNIQUE INDEX documents_share_token ON documents(share_token) WHERE share_token IS NOT NULL;
