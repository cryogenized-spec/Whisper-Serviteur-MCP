CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,key_hash TEXT UNIQUE NOT NULL,role TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY,redirects TEXT NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS codes(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT NOT NULL,redirect_uri TEXT NOT NULL,challenge TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT NOT NULL,kind TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,name TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,bytes INTEGER,language TEXT,transcript TEXT,segments TEXT,vtt TEXT,error TEXT,upload_hash TEXT,upload_expires INTEGER,attempt TEXT,sha256 TEXT);
CREATE INDEX IF NOT EXISTS jobs_owner ON jobs(user_id,created DESC);
CREATE INDEX IF NOT EXISTS token_user ON tokens(user_id);
CREATE INDEX IF NOT EXISTS token_expiry ON tokens(expires);
CREATE INDEX IF NOT EXISTS code_expiry ON codes(expires);
-- Multipart files consist of complete, independently playable encoded audio parts.
CREATE TABLE IF NOT EXISTS job_chunks (
 job_id TEXT NOT NULL,
 part_index INTEGER NOT NULL,
 status TEXT NOT NULL,
 bytes INTEGER,
 sha256 TEXT,
 transcript TEXT,
 segments TEXT,
 vtt TEXT,
 duration_seconds REAL,
 error TEXT,
 updated INTEGER NOT NULL,
 PRIMARY KEY (job_id, part_index)
);
CREATE INDEX IF NOT EXISTS job_chunks_status ON job_chunks(job_id,status);
