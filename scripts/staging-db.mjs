// Shared helper for staging-database tests.
// Spins up an in-memory MongoDB, seeds it from the verified Phase 0
// production backup, and verifies the restore. Never touches production
// data — everything runs against MongoMemoryServer only.
//
// Backup layout (~/workspace/backups/2026-12-08-phase0/):
//   requisitions.json, people.json, touchpoints.json, candidates.json,
//   tasks.json, activity.json — each shaped {"configured": true, "items": [...]}
// reports.json / stats.json are aggregates and companies.json is a derived
// grouping, so none of those are seeded as collections.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const BACKUP_DIR =
  process.env.STAGING_BACKUP_DIR ??
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    'backups',
    '2026-12-08-phase0',
  );

// Backup file -> Mongo collection name. Note: the file is activity.json
// but the collection (as Mongoose would pluralise it) is "activities".
const COLLECTION_FILES = {
  requisitions: 'requisitions.json',
  people: 'people.json',
  touchpoints: 'touchpoints.json',
  candidates: 'candidates.json',
  tasks: 'tasks.json',
  activities: 'activity.json',
};

export const expectedCounts = {
  requisitions: 12,
  people: 3,
  touchpoints: 1,
  candidates: 0,
  tasks: 0,
  activities: 5,
};

const HEX24 = /^[0-9a-fA-F]{24}$/;
// ISO-8601 strings such as "2026-12-03T13:07:43.373Z".
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
// Fields that hold dates in the backup documents. Anything else that
// merely looks date-like is left untouched.
const DATE_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'date',
  'nextFollowUpDate',
  'receivedDate',
  'stageUpdatedAt',
  'dueDate',
  'completedAt',
]);

// Fields that hold a reference to another document's _id in the backup.
// The live API serialises every ObjectId as a 24-hex string; the production
// database holds ObjectIds (Mongoose cast them on save), so the seed casts
// them back — otherwise distinct()/join queries see a string id and an
// ObjectId id as two different things. ONE exception: Activity.entityId.
// The old app stored Activity.entityId as a plain String (see the Phase 0
// audit), so in production it IS a string, and migrate-phase1.mjs is the
// step that casts it — the seed keeps it a string on purpose so the
// migration's cast is exercised.
const ID_FIELDS = new Set([
  'personId',
  'requisitionId',
  'companyId',
  'primaryPersonId',
  'candidateId',
  'ownerId',
  'actorId',
  'relatedId',
  'touchpointId',
  'submissionId',
  'userId',
]);

function castId(value) {
  return typeof value === 'string' && HEX24.test(value)
    ? new mongoose.Types.ObjectId(value)
    : value;
}

// Convert a raw backup document into what the database should hold:
//   _id: 24-hex string -> ObjectId (preserves the original id)
//   known reference fields: 24-hex string -> ObjectId (see ID_FIELDS;
//     Activity.entityId is deliberately NOT cast — see above)
//   known date fields: ISO string -> Date (so Mongoose date fields work)
// Everything else is inserted raw — in particular Activity documents are
// NOT validated against any app schema; they go in via the native driver.
function normalizeDoc(doc) {
  const out = { ...doc };
  if (typeof out._id === 'string' && HEX24.test(out._id)) {
    out._id = new mongoose.Types.ObjectId(out._id);
  }
  for (const [key, value] of Object.entries(out)) {
    if (
      typeof value === 'string' &&
      DATE_FIELDS.has(key) &&
      ISO_DATE.test(value)
    ) {
      out[key] = new Date(value);
    } else if (ID_FIELDS.has(key)) {
      out[key] = castId(value);
    } else if (key === 'relatedPersonIds' && Array.isArray(value)) {
      out[key] = value.map(castId);
    } else if (key === 'relatedIds' && value && typeof value === 'object') {
      const cast = {};
      for (const [k, v] of Object.entries(value)) cast[k] = castId(v);
      out[key] = cast;
    }
  }
  return out;
}

async function loadBackupItems(fileName) {
  const raw = await readFile(path.join(BACKUP_DIR, fileName), 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed.items)) {
    throw new Error(`Backup file ${fileName} has no "items" array`);
  }
  return parsed.items;
}

export async function startMemoryMongo() {
  const mongod = await MongoMemoryServer.create();
  return { uri: mongod.getUri(), mongod };
}

export async function stopMemoryMongo(mongod) {
  try {
    await mongoose.disconnect();
  } catch {
    // Already disconnected — nothing to do.
  }
  if (mongod) await mongod.stop();
}

// Connect to the given URI, drop the database, then seed every collection
// from the verified backup. Returns { requisitions, people, touchpoints,
// candidates, tasks, activities } with the number of documents inserted
// into each collection.
export async function seedBackup(uri) {
  await mongoose.connect(uri);
  // Start from a clean slate so a re-run is idempotent.
  await mongoose.connection.dropDatabase();

  const db = mongoose.connection.db;
  const counts = {};
  for (const [collection, fileName] of Object.entries(COLLECTION_FILES)) {
    const items = await loadBackupItems(fileName);
    if (items.length > 0) {
      const docs = items.map(normalizeDoc);
      // Native driver insert: no app-schema validation, so free-text
      // Activity docs (and anything else) seed exactly as backed up.
      await db.collection(collection).insertMany(docs);
    }
    counts[collection] = await db.collection(collection).countDocuments();
  }
  return counts;
}
