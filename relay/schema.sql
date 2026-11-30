CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  fcm_token TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  code TEXT,
  code_expires INTEGER,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_devices_code ON devices(code);
CREATE TABLE IF NOT EXISTS links (
  key_hash TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_links_device ON links(device_id);
CREATE TABLE IF NOT EXISTS attempts (
  bucket TEXT NOT NULL,
  win INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (bucket, win)
);
