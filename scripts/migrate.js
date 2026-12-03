const config = require('../config');

const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

async function main() {
  let client;
  try {
    client = new Client({ connectionString: config.databaseUrl });
    await client.connect();
    await client.query('BEGIN');
    for (const file of ['001_atomic_refresh.sql', '002_client_credit.sql']) {
      const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', file), 'utf8');
      await client.query(sql);
    }
    await client.query('COMMIT');
    console.log('Schema de staging pronto');
  } catch (error) {
    try { await client?.query('ROLLBACK'); } catch (_) {}
    console.error(`Migração falhou: ${error.code || error.name || 'ERROR'}: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await client?.end().catch(() => {});
  }
}

main();
