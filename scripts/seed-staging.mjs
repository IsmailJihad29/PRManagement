// One-shot CLI: restore the verified Phase 0 production backup into an
// in-memory MongoDB and verify every collection count matches exactly.
//
//   node scripts/seed-staging.mjs
//
// Exit 0 only if ALL counts match expectedCounts; exit 1 otherwise.
// Touches no production data and deploys/pushes nothing.

import {
  startMemoryMongo,
  stopMemoryMongo,
  seedBackup,
  expectedCounts,
} from './staging-db.mjs';

const rows = Object.keys(expectedCounts);

function pad(str, width) {
  return String(str).padEnd(width);
}

let mongod;
try {
  const { uri, mongod: server } = await startMemoryMongo();
  mongod = server;

  const counts = await seedBackup(uri);

  console.log('Staging restore test — verified Phase 0 backup');
  console.log(`Mongo URI: ${uri}`);
  console.log('');
  console.log(
    `${pad('Collection', 14)} ${pad('Expected', 9)} ${pad('Actual', 7)} Result`,
  );
  console.log('-'.repeat(46));

  let allPass = true;
  for (const name of rows) {
    const expected = expectedCounts[name];
    const actual = counts[name];
    const pass = actual === expected;
    if (!pass) allPass = false;
    console.log(
      `${pad(name, 14)} ${pad(expected, 9)} ${pad(actual, 7)} ${pass ? 'PASS' : 'FAIL'}`,
    );
  }
  console.log('-'.repeat(46));
  console.log(allPass ? 'ALL COUNTS MATCH — PASS' : 'COUNT MISMATCH — FAIL');

  await stopMemoryMongo(mongod);
  mongod = null;
  process.exit(allPass ? 0 : 1);
} catch (err) {
  console.error('Staging restore test failed with an error:');
  console.error(err?.message ?? err);
  if (mongod) {
    try {
      await stopMemoryMongo(mongod);
    } catch {
      // Best effort cleanup.
    }
  }
  process.exit(1);
}
