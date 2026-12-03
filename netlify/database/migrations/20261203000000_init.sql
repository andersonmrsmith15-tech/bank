CREATE TABLE users (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  pass TEXT NOT NULL,
  card TEXT NOT NULL UNIQUE,
  balance BIGINT NOT NULL CHECK (balance >= 0)
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id),
  expires BIGINT NOT NULL
);
CREATE TABLE transfers (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key TEXT NOT NULL,
  from_id INTEGER REFERENCES users (id),
  to_id INTEGER NOT NULL REFERENCES users (id),
  amount BIGINT NOT NULL CHECK (amount > 0),
  created BIGINT NOT NULL,
  UNIQUE (from_id, key)
);
CREATE INDEX transfers_to ON transfers (to_id);
CREATE TABLE turns (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chat_id TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  created BIGINT NOT NULL
);
CREATE INDEX turns_by_chat ON turns (chat_id, id);
CREATE TABLE limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  until BIGINT NOT NULL
);
