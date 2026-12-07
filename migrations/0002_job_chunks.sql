-- Add independently encoded audio-part records; safe to run on an existing D1 database.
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
