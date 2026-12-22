CREATE TABLE paid (id TEXT PRIMARY KEY, customerId TEXT NOT NULL, offer TEXT NOT NULL);
CREATE TABLE records (collection TEXT, id TEXT, body TEXT, PRIMARY KEY (collection, id));
CREATE TABLE deliveries (kind TEXT NOT NULL, id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, PRIMARY KEY(kind, id));
CREATE INDEX pending_deliveries ON deliveries (state, due, id);
CREATE TABLE wake (slot INTEGER PRIMARY KEY CHECK (slot=1), token TEXT, expires INTEGER NOT NULL);
