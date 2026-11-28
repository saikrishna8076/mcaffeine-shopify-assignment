const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { getConfig } = require('../config/env');

let sharedPool = null;

function createPool() {
  const config = getConfig();
  return new Pool({
    connectionString: config.databaseUrl,
    ssl: config.pgSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });
}

function getPool() {
  if (!sharedPool) {
    sharedPool = createPool();
  }
  return sharedPool;
}

async function runMigrations(db) {
  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await db.query(sql);
  }
}

if (require.main === module) {
  const pool = getPool();
  runMigrations(pool)
    .then(() => {
      console.log('Database migrations completed successfully.');
      return pool.end();
    })
    .catch((err) => {
      console.error('Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { getPool, createPool, runMigrations };
