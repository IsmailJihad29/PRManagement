import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// MongoMemoryServer defaults its data dir to os.tmpdir() — here a 512 MB
// tmpfs. One mongod data dir is 100–200 MB (WiredTiger preallocation),
// so two crashed runs that never reached stopTestDb filled /tmp and
// every later mongod died at startup with an fassert / exit code 100.
// Keep the data dirs on the workspace disk instead (149 GB free) and
// delete them on stop, so a crashed run can never poison the next one.
const MONGO_TMP_BASE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".test-mongo",
);
const dbPaths = new Map<MongoMemoryServer, string>();

/**
 * Test helper: boots a fresh in-memory MongoDB for one test file.
 * Vitest runs each file in its own worker (fresh module registry), so
 * each file gets its own server and its own mongoose connection.
 *
 * IMPORTANT: lib/mongodb.ts reads MONGODB_URI at import time. Any test
 * that imports an API route must set process.env.MONGODB_URI BEFORE the
 * dynamic import() of the route module (static imports are hoisted and
 * run too early). Use startTestDb() in beforeAll, then `await import()`
 * the route inside the test.
 */
export async function startTestDb(): Promise<{ mongod: MongoMemoryServer; uri: string }> {
  await fs.mkdir(MONGO_TMP_BASE, { recursive: true });
  const dbPath = await fs.mkdtemp(path.join(MONGO_TMP_BASE, "mongo-mem-"));
  let mongod: MongoMemoryServer;
  try {
    mongod = await MongoMemoryServer.create({ instance: { dbPath } });
  } catch (e) {
    // Don't leave a half-created data dir behind on startup failure.
    await fs.rm(dbPath, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
  dbPaths.set(mongod, dbPath);
  const uri = mongod.getUri();
  process.env.MONGODB_URI = uri;
  await mongoose.connect(uri);
  return { mongod, uri };
}

export async function stopTestDb(mongod?: MongoMemoryServer | null): Promise<void> {
  await mongoose.disconnect().catch(() => undefined);
  if (!mongod) return;
  await mongod.stop();
  const dbPath = dbPaths.get(mongod);
  dbPaths.delete(mongod);
  if (dbPath) {
    await fs.rm(dbPath, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Empty every collection in the current test database. */
export async function clearDb(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  for (const c of await db.listCollections().toArray()) {
    await db.collection(c.name).deleteMany({});
  }
}
