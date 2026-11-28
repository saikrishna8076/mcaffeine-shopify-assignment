const { getPool, runMigrations } = require('./pool');

async function migrate() {
  const pool = getPool();
  try {
    await runMigrations(pool);
    console.log('PostgreSQL migrations applied successfully.');
  } finally {
    await pool.end();
  }
}

migrate().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
