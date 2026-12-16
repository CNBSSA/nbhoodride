// Unit tests import server modules that load server/db.ts at import time.
process.env.DATABASE_URL ??= "postgresql://pgride:pgride@127.0.0.1:5432/pgride";
process.env.SESSION_SECRET ??= "vitest-session-secret";