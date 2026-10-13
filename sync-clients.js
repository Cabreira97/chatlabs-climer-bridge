require('dotenv').config();

const oracledb = require('oracledb');
const { Pool } = require('pg');

// Oracle 10g requires this pinned Thick client. Do not switch to Thin mode.
oracledb.initOracleClient();

const BATCH_SIZE = 500;
const SYNC_LOCK = 721949301;
const MIN_RETAINED_FRACTION = 0.9;
const TABLES = ['clients', 'client_phones', 'client_emails'];

const CLIENT_COLUMNS = [
  'id', 'nome', 'razao_social', 'nome_fantasia', 'estabelecimento',
  'documento', 'inscricao_estadual', 'inscricao_municipal', 'telefone_original',
  'ativo', 'pessoa_ativa', 'data_cadastro', 'data_alteracao', 'data_nascimento',
  'vendedor_id', 'regiao_id', 'canal_id', 'rota_id', 'tabela_preco',
  'desconto_percentual', 'classificacao_abc', 'tipo_cobranca_id',
  'tipo_pagamento_id', 'condicao_pagamento_id', 'dia_vencimento',
  'saldo_fidelidade', 'source_synced_at',
];
const CLIENT_RECORD = [
  'id BIGINT', 'nome TEXT', 'razao_social TEXT', 'nome_fantasia TEXT',
  'estabelecimento TEXT', 'documento TEXT', 'inscricao_estadual TEXT',
  'inscricao_municipal TEXT', 'telefone_original TEXT', 'ativo BOOLEAN',
  'pessoa_ativa BOOLEAN', 'data_cadastro TIMESTAMPTZ',
  'data_alteracao TIMESTAMPTZ', 'data_nascimento TIMESTAMPTZ',
  'vendedor_id BIGINT', 'regiao_id BIGINT', 'canal_id BIGINT', 'rota_id BIGINT',
  'tabela_preco TEXT', 'desconto_percentual NUMERIC', 'classificacao_abc TEXT',
  'tipo_cobranca_id TEXT', 'tipo_pagamento_id TEXT', 'condicao_pagamento_id TEXT',
  'dia_vencimento INTEGER', 'saldo_fidelidade NUMERIC',
];

const ORACLE_SQL = `
  SELECT
    CDPESSOACLI, NOPESSOACLI, NOPESSOA, NOFANTASIA, NOESTABELECIMENTO,
    CGCCIC, NRINSEST, NRINSMUNICIP, TXTEMAIL, NRFONE,
    FLGATIVO, FLGATIVOPESSOA, DTCADASTRO, DTALTERACAO, DTNASC,
    CDPESSOAREPRES, CDREGIAOVENDA, CDCANALVENDA, CDROTAVENDA,
    NRTABPRECO, PERCDESCTABPRECO, CDCLASSIFICACAOABC,
    CDTIPOCOBRANCA, CDTIPOPAGTO, CDCONDPAGTO, DIAVENCTO,
    VLRSALDOFIDELIDADE
  FROM BIS.VW_CLIENTE
  ORDER BY CDPESSOACLI
`;

function normalizeDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1800) return null;
  return date.toISOString();
}

function nullableString(value) {
  if (value === null || value === undefined) return null;
  return String(value).trim() || null;
}

function nullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function yesNo(value) {
  return String(value || '').trim().toUpperCase() === 'S';
}

function parseEmails(value) {
  if (!value) return [];
  return [...new Set(String(value).split(/[;,]/)
    .map(email => email.trim().toLowerCase())
    .filter(email => email && email.includes('@')))];
}

function parsePhones(value) {
  if (!value) return [];
  const regex = /\(?(\d{2})\)?\s*(\d{4,5})[-\s]?(\d{4})/g;
  const result = new Map();
  let match;
  while ((match = regex.exec(String(value))) !== null) {
    const digits = `${match[1]}${match[2]}${match[3]}`;
    if (!result.has(digits)) result.set(digits, { digits, whatsapp: `55${digits}` });
  }
  return [...result.values()];
}

function mapClient(row) {
  return {
    id: nullableNumber(row.CDPESSOACLI),
    nome: nullableString(row.NOPESSOACLI),
    razao_social: nullableString(row.NOPESSOA),
    nome_fantasia: nullableString(row.NOFANTASIA),
    estabelecimento: nullableString(row.NOESTABELECIMENTO),
    documento: nullableString(row.CGCCIC),
    inscricao_estadual: nullableString(row.NRINSEST),
    inscricao_municipal: nullableString(row.NRINSMUNICIP),
    telefone_original: nullableString(row.NRFONE),
    ativo: yesNo(row.FLGATIVO),
    pessoa_ativa: yesNo(row.FLGATIVOPESSOA),
    data_cadastro: normalizeDate(row.DTCADASTRO),
    data_alteracao: normalizeDate(row.DTALTERACAO),
    data_nascimento: normalizeDate(row.DTNASC),
    vendedor_id: nullableNumber(row.CDPESSOAREPRES),
    regiao_id: nullableNumber(row.CDREGIAOVENDA),
    canal_id: nullableNumber(row.CDCANALVENDA),
    rota_id: nullableNumber(row.CDROTAVENDA),
    tabela_preco: nullableString(row.NRTABPRECO),
    desconto_percentual: nullableNumber(row.PERCDESCTABPRECO),
    classificacao_abc: nullableString(row.CDCLASSIFICACAOABC),
    tipo_cobranca_id: nullableString(row.CDTIPOCOBRANCA),
    tipo_pagamento_id: nullableString(row.CDTIPOPAGTO),
    condicao_pagamento_id: nullableString(row.CDCONDPAGTO),
    dia_vencimento: nullableNumber(row.DIAVENCTO),
    saldo_fidelidade: nullableNumber(row.VLRSALDOFIDELIDADE) ?? 0,
  };
}

function safeError(error) {
  let message = String(error && error.message || error || 'Erro desconhecido');
  for (const key of ['ORACLE_PASSWORD', 'DATABASE_URL', 'API_KEY']) {
    const secret = process.env[key];
    if (secret) message = message.split(secret).join('[REDACTED]');
  }
  return `${error && error.code || 'SYNC_ERROR'}: ${message}`.slice(0, 1000);
}

async function insertStageBatch(pg, rows) {
  const clients = [], phones = [], emails = [];
  for (const row of rows) {
    const client = mapClient(row);
    if (!client.id) continue;
    clients.push(client);
    for (const phone of parsePhones(row.NRFONE)) {
      phones.push({ client_id: client.id, digits: phone.digits, whatsapp: phone.whatsapp });
    }
    for (const email of parseEmails(row.TXTEMAIL)) {
      emails.push({ client_id: client.id, email });
    }
  }
  if (!clients.length) return;

  await pg.query('BEGIN');
  try {
    await pg.query(`
      INSERT INTO climer.clients_staging (${CLIENT_COLUMNS.join(', ')})
      SELECT ${CLIENT_COLUMNS.slice(0, -1).map(c => `x.${c}`).join(', ')}, NOW()
      FROM jsonb_to_recordset($1::jsonb) AS x (${CLIENT_RECORD.join(', ')})
    `, [JSON.stringify(clients)]);
    if (phones.length) await pg.query(`
      INSERT INTO climer.client_phones_staging (client_id, digits, whatsapp)
      SELECT x.client_id, x.digits, x.whatsapp
      FROM jsonb_to_recordset($1::jsonb) AS x (client_id BIGINT, digits TEXT, whatsapp TEXT)
      ON CONFLICT (client_id, digits) DO NOTHING
    `, [JSON.stringify(phones)]);
    if (emails.length) await pg.query(`
      INSERT INTO climer.client_emails_staging (client_id, email)
      SELECT x.client_id, x.email
      FROM jsonb_to_recordset($1::jsonb) AS x (client_id BIGINT, email TEXT)
      ON CONFLICT (client_id, email) DO NOTHING
    `, [JSON.stringify(emails)]);
    await pg.query('COMMIT');
  } catch (error) {
    await pg.query('ROLLBACK');
    throw error;
  }
}

async function tableCounts(pg, suffix = '') {
  const counts = {};
  for (const table of TABLES) {
    const result = await pg.query(`SELECT count(*)::int AS count FROM climer.${table}${suffix}`);
    counts[table] = result.rows[0].count;
  }
  return counts;
}

function validateCounts(previous, staged) {
  for (const table of TABLES) {
    if (staged[table] === 0 && (table === 'clients' || previous[table] > 0)) {
      throw new Error(`Carga parcial: ${table} veio vazio`);
    }
    if (previous[table] > 0 && staged[table] < Math.ceil(previous[table] * MIN_RETAINED_FRACTION)) {
      throw new Error(`Carga parcial: ${table} caiu de ${previous[table]} para ${staged[table]}`);
    }
  }
}

async function validateStaging(pg, fetchedRows) {
  const previous = await tableCounts(pg);
  const staged = await tableCounts(pg, '_staging');
  validateCounts(previous, staged);
  if (staged.clients !== fetchedRows) throw new Error('Contagem de clientes em staging diverge do Oracle');
  for (const table of ['client_phones', 'client_emails']) {
    const result = await pg.query(`
      SELECT EXISTS (
        SELECT 1 FROM climer.${table}_staging child
        LEFT JOIN climer.clients_staging parent ON parent.id = child.client_id
        WHERE parent.id IS NULL
      ) AS has_orphan
    `);
    if (result.rows[0].has_orphan) throw new Error(`Staging tem ${table} sem cliente`);
  }
  return staged;
}

async function promote(pg, runId, staged, startedAt) {
  await pg.query('BEGIN');
  try {
    await pg.query('DELETE FROM climer.client_phones');
    await pg.query('DELETE FROM climer.client_emails');
    await pg.query('DELETE FROM climer.clients');
    await pg.query(`INSERT INTO climer.clients (${CLIENT_COLUMNS.join(', ')})
      SELECT ${CLIENT_COLUMNS.join(', ')} FROM climer.clients_staging`);
    await pg.query(`INSERT INTO climer.client_phones (client_id, digits, whatsapp)
      SELECT client_id, digits, whatsapp FROM climer.client_phones_staging`);
    await pg.query(`INSERT INTO climer.client_emails (client_id, email)
      SELECT client_id, email FROM climer.client_emails_staging`);
    await pg.query(`UPDATE climer.sync_runs SET status='SUCCESS', finished_at=NOW(),
      duration_ms=$2, rows_processed=$3, table_counts=$4::jsonb, error_message=NULL
      WHERE id=$1`, [runId, Date.now() - startedAt, staged.clients, JSON.stringify(staged)]);
    await pg.query('COMMIT');
  } catch (error) {
    await pg.query('ROLLBACK');
    throw error;
  }
}

async function runSync() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1,
    idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
  let pg, oracle, resultSet, runId, locked = false;
  const startedAt = Date.now();
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGTERM', interrupt);
  process.on('SIGINT', interrupt);
  try {
    pg = await pool.connect();
    const lock = await pg.query('SELECT pg_try_advisory_lock($1) AS acquired', [SYNC_LOCK]);
    if (!lock.rows[0].acquired) throw new Error('Outro sync já está em execução');
    locked = true;
    const abandonedCounts = await tableCounts(pg, '_staging');
    await pg.query(`UPDATE climer.sync_runs SET status='ERROR', finished_at=NOW(),
      duration_ms=ROUND(EXTRACT(EPOCH FROM (NOW()-started_at))*1000)::bigint,
      rows_processed=$1, table_counts=$2::jsonb,
      error_message='Execução anterior interrompida antes da promoção'
      WHERE sync_type='FULL_CLIENTS' AND status='RUNNING'`,
    [abandonedCounts.clients, JSON.stringify(abandonedCounts)]);
    const run = await pg.query(`INSERT INTO climer.sync_runs (sync_type, status)
      VALUES ('FULL_CLIENTS', 'RUNNING') RETURNING id`);
    runId = run.rows[0].id;
    await pg.query(`TRUNCATE climer.client_phones_staging,
      climer.client_emails_staging, climer.clients_staging`);

    oracle = await oracledb.getConnection({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString: `${process.env.ORACLE_HOST}:${process.env.ORACLE_PORT}/${process.env.ORACLE_SERVICE}`,
    });
    const result = await oracle.execute(ORACLE_SQL, {}, {
      outFormat: oracledb.OUT_FORMAT_OBJECT, resultSet: true, fetchArraySize: BATCH_SIZE,
    });
    resultSet = result.resultSet;
    let total = 0, batches = 0;
    while (true) {
      if (interrupted) throw new Error('Sync interrompido antes da promoção');
      const rows = await resultSet.getRows(BATCH_SIZE);
      if (!rows.length) break;
      await insertStageBatch(pg, rows);
      total += rows.filter(row => !!mapClient(row).id).length;
      batches++;
      console.log(`Staging: lote ${batches}, ${total} clientes`);
    }
    if (interrupted) throw new Error('Sync interrompido antes da promoção');
    const staged = await validateStaging(pg, total);
    await promote(pg, runId, staged, startedAt);
    console.log(`Sync ${runId} concluído: ${JSON.stringify(staged)} em ${Date.now() - startedAt} ms`);
  } catch (error) {
    const message = safeError(error);
    console.error(message);
    if (pg && runId) {
      try {
        let staged = null;
        try { staged = await tableCounts(pg, '_staging'); } catch (_) {}
        await pg.query(`UPDATE climer.sync_runs SET status='ERROR', finished_at=NOW(),
          duration_ms=$2, error_message=$3, table_counts=$4::jsonb
          WHERE id=$1 AND status='RUNNING'`,
        [runId, Date.now() - startedAt, message, staged ? JSON.stringify(staged) : null]);
      } catch (_) { console.error('Não foi possível registrar a falha no sync_runs'); }
    }
    process.exitCode = 1;
  } finally {
    if (resultSet) await resultSet.close().catch(() => {});
    if (oracle) await oracle.close().catch(() => {});
    if (pg && locked) await pg.query('SELECT pg_advisory_unlock($1)', [SYNC_LOCK]).catch(() => {});
    if (pg) pg.release();
    await pool.end().catch(() => {});
    process.off('SIGTERM', interrupt);
    process.off('SIGINT', interrupt);
  }
}

if (require.main === module) runSync();

module.exports = { mapClient, parsePhones, parseEmails, validateCounts, runSync };
