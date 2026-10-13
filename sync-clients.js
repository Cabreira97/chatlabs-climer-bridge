require('dotenv').config();

const oracledb = require('oracledb');
const { Pool } = require('pg');

oracledb.initOracleClient();

const BATCH_SIZE = 500;

const pgPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
});

function normalizeDate(value) {
  if (!value) return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  if (date.getUTCFullYear() <= 1800) {
    return null;
  }

  return date.toISOString();
}

function nullableString(value) {
  if (value === null || value === undefined) return null;

  const str = String(value).trim();

  return str || null;
}

function nullableNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

function yesNo(value) {
  return String(value || '').trim().toUpperCase() === 'S';
}

function parseEmails(value) {
  if (!value) return [];

  const emails = String(value)
    .split(/[;,]/)
    .map(email => email.trim().toLowerCase())
    .filter(email => email && email.includes('@'));

  return [...new Set(emails)];
}

function parsePhones(value) {
  if (!value) return [];

  const text = String(value);

  const regex = /\(?(\d{2})\)?\s*(\d{4,5})[-\s]?(\d{4})/g;

  const result = new Map();

  let match;

  while ((match = regex.exec(text)) !== null) {
    const digits = `${match[1]}${match[2]}${match[3]}`;

    if (!result.has(digits)) {
      result.set(digits, {
        digits,
        whatsapp: `55${digits}`,
      });
    }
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

    saldo_fidelidade:
      nullableNumber(row.VLRSALDOFIDELIDADE) ?? 0,
  };
}

async function syncBatch(pg, oracleRows) {
  const clients = [];
  const phones = [];
  const emails = [];

  for (const row of oracleRows) {
    const client = mapClient(row);

    if (!client.id) {
      continue;
    }

    clients.push(client);

    for (const phone of parsePhones(row.NRFONE)) {
      phones.push({
        client_id: client.id,
        digits: phone.digits,
        whatsapp: phone.whatsapp,
      });
    }

    for (const email of parseEmails(row.TXTEMAIL)) {
      emails.push({
        client_id: client.id,
        email,
      });
    }
  }

  if (!clients.length) {
    return 0;
  }

  const clientIds = clients.map(client => client.id);

  await pg.query('BEGIN');

  try {
    await pg.query(`
      INSERT INTO climer.clients (
        id,
        nome,
        razao_social,
        nome_fantasia,
        estabelecimento,

        documento,
        inscricao_estadual,
        inscricao_municipal,

        telefone_original,

        ativo,
        pessoa_ativa,

        data_cadastro,
        data_alteracao,
        data_nascimento,

        vendedor_id,
        regiao_id,
        canal_id,
        rota_id,

        tabela_preco,
        desconto_percentual,
        classificacao_abc,

        tipo_cobranca_id,
        tipo_pagamento_id,
        condicao_pagamento_id,
        dia_vencimento,

        saldo_fidelidade,

        source_synced_at
      )

      SELECT
        x.id,
        x.nome,
        x.razao_social,
        x.nome_fantasia,
        x.estabelecimento,

        x.documento,
        x.inscricao_estadual,
        x.inscricao_municipal,

        x.telefone_original,

        x.ativo,
        x.pessoa_ativa,

        x.data_cadastro,
        x.data_alteracao,
        x.data_nascimento,

        x.vendedor_id,
        x.regiao_id,
        x.canal_id,
        x.rota_id,

        x.tabela_preco,
        x.desconto_percentual,
        x.classificacao_abc,

        x.tipo_cobranca_id,
        x.tipo_pagamento_id,
        x.condicao_pagamento_id,
        x.dia_vencimento,

        x.saldo_fidelidade,

        NOW()

      FROM jsonb_to_recordset($1::jsonb) AS x(
        id BIGINT,

        nome TEXT,
        razao_social TEXT,
        nome_fantasia TEXT,
        estabelecimento TEXT,

        documento TEXT,
        inscricao_estadual TEXT,
        inscricao_municipal TEXT,

        telefone_original TEXT,

        ativo BOOLEAN,
        pessoa_ativa BOOLEAN,

        data_cadastro TIMESTAMPTZ,
        data_alteracao TIMESTAMPTZ,
        data_nascimento TIMESTAMPTZ,

        vendedor_id BIGINT,
        regiao_id BIGINT,
        canal_id BIGINT,
        rota_id BIGINT,

        tabela_preco TEXT,
        desconto_percentual NUMERIC,
        classificacao_abc TEXT,

        tipo_cobranca_id TEXT,
        tipo_pagamento_id TEXT,
        condicao_pagamento_id TEXT,
        dia_vencimento INTEGER,

        saldo_fidelidade NUMERIC
      )

      ON CONFLICT (id)

      DO UPDATE SET
        nome = EXCLUDED.nome,
        razao_social = EXCLUDED.razao_social,
        nome_fantasia = EXCLUDED.nome_fantasia,
        estabelecimento = EXCLUDED.estabelecimento,

        documento = EXCLUDED.documento,
        inscricao_estadual = EXCLUDED.inscricao_estadual,
        inscricao_municipal = EXCLUDED.inscricao_municipal,

        telefone_original = EXCLUDED.telefone_original,

        ativo = EXCLUDED.ativo,
        pessoa_ativa = EXCLUDED.pessoa_ativa,

        data_cadastro = EXCLUDED.data_cadastro,
        data_alteracao = EXCLUDED.data_alteracao,
        data_nascimento = EXCLUDED.data_nascimento,

        vendedor_id = EXCLUDED.vendedor_id,
        regiao_id = EXCLUDED.regiao_id,
        canal_id = EXCLUDED.canal_id,
        rota_id = EXCLUDED.rota_id,

        tabela_preco = EXCLUDED.tabela_preco,
        desconto_percentual = EXCLUDED.desconto_percentual,
        classificacao_abc = EXCLUDED.classificacao_abc,

        tipo_cobranca_id = EXCLUDED.tipo_cobranca_id,
        tipo_pagamento_id = EXCLUDED.tipo_pagamento_id,
        condicao_pagamento_id = EXCLUDED.condicao_pagamento_id,
        dia_vencimento = EXCLUDED.dia_vencimento,

        saldo_fidelidade = EXCLUDED.saldo_fidelidade,

        source_synced_at = NOW()
    `, [
      JSON.stringify(clients),
    ]);

    await pg.query(`
      DELETE FROM climer.client_phones
      WHERE client_id = ANY($1::BIGINT[])
    `, [
      clientIds,
    ]);

    if (phones.length) {
      await pg.query(`
        INSERT INTO climer.client_phones (
          client_id,
          digits,
          whatsapp
        )

        SELECT
          x.client_id,
          x.digits,
          x.whatsapp

        FROM jsonb_to_recordset($1::jsonb) AS x(
          client_id BIGINT,
          digits TEXT,
          whatsapp TEXT
        )

        ON CONFLICT (client_id, digits)
        DO NOTHING
      `, [
        JSON.stringify(phones),
      ]);
    }

    await pg.query(`
      DELETE FROM climer.client_emails
      WHERE client_id = ANY($1::BIGINT[])
    `, [
      clientIds,
    ]);

    if (emails.length) {
      await pg.query(`
        INSERT INTO climer.client_emails (
          client_id,
          email
        )

        SELECT
          x.client_id,
          x.email

        FROM jsonb_to_recordset($1::jsonb) AS x(
          client_id BIGINT,
          email TEXT
        )

        ON CONFLICT (client_id, email)
        DO NOTHING
      `, [
        JSON.stringify(emails),
      ]);
    }

    await pg.query('COMMIT');

    return clients.length;
  } catch (error) {
    await pg.query('ROLLBACK');

    throw error;
  }
}

async function main() {
  let oracle;
  let resultSet;
  let pg;
  let syncRunId = null;

  const startedAt = Date.now();

  try {
    console.log('');
    console.log('==============================');
    console.log(' CLIMER → NEON');
    console.log('==============================');
    console.log('');

    console.log('🔌 Conectando no Oracle...');

    oracle = await oracledb.getConnection({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,

      connectString:
        `${process.env.ORACLE_HOST}:` +
        `${process.env.ORACLE_PORT}/` +
        `${process.env.ORACLE_SERVICE}`,
    });

    console.log('✅ Oracle conectado');

    console.log('🔌 Conectando no Neon...');

    pg = await pgPool.connect();

    await pg.query('SELECT 1');

    console.log('✅ Neon conectado');

    const runResult = await pg.query(`
      INSERT INTO climer.sync_runs (
        sync_type,
        status
      )

      VALUES (
        'FULL_CLIENTS',
        'RUNNING'
      )

      RETURNING id
    `);

    syncRunId = runResult.rows[0].id;

    console.log(`📝 Sync run #${syncRunId}`);

    const sql = `
      SELECT
        CDPESSOACLI,
        NOPESSOACLI,
        NOPESSOA,
        NOFANTASIA,
        NOESTABELECIMENTO,

        CGCCIC,
        NRINSEST,
        NRINSMUNICIP,

        TXTEMAIL,
        NRFONE,

        FLGATIVO,
        FLGATIVOPESSOA,

        DTCADASTRO,
        DTALTERACAO,
        DTNASC,

        CDPESSOAREPRES,
        CDREGIAOVENDA,
        CDCANALVENDA,
        CDROTAVENDA,

        NRTABPRECO,
        PERCDESCTABPRECO,
        CDCLASSIFICACAOABC,

        CDTIPOCOBRANCA,
        CDTIPOPAGTO,
        CDCONDPAGTO,
        DIAVENCTO,

        VLRSALDOFIDELIDADE

      FROM BIS.VW_CLIENTE

      ORDER BY CDPESSOACLI
    `;

    const oracleResult = await oracle.execute(
      sql,
      {},
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        resultSet: true,
        fetchArraySize: BATCH_SIZE,
      }
    );

    resultSet = oracleResult.resultSet;

    let total = 0;
    let batchNumber = 0;

    while (true) {
      const rows = await resultSet.getRows(BATCH_SIZE);

      if (!rows.length) {
        break;
      }

      batchNumber++;

      const processed = await syncBatch(pg, rows);

      total += processed;

      console.log(
        `📦 lote ${batchNumber} | ${total} clientes sincronizados`
      );
    }

    await pg.query(`
      UPDATE climer.sync_runs

      SET
        status = 'SUCCESS',
        finished_at = NOW(),
        rows_processed = $2

      WHERE id = $1
    `, [
      syncRunId,
      total,
    ]);

    const duration = Math.round(
      (Date.now() - startedAt) / 1000
    );

    console.log('');
    console.log('==============================');
    console.log(' ✅ SINCRONIZAÇÃO CONCLUÍDA');
    console.log('==============================');
    console.log(`Clientes: ${total}`);
    console.log(`Tempo: ${duration}s`);
    console.log('');
  } catch (error) {
    console.error('');
    console.error('❌ ERRO NA SINCRONIZAÇÃO');
    console.error(error);

    if (pg && syncRunId) {
      try {
        await pg.query(`
          UPDATE climer.sync_runs

          SET
            status = 'ERROR',
            finished_at = NOW(),
            error_message = $2

          WHERE id = $1
        `, [
          syncRunId,
          String(error.message || error).slice(0, 5000),
        ]);
      } catch (secondaryError) {
        console.error(
          'Erro ao registrar falha no Neon:',
          secondaryError.message
        );
      }
    }

    process.exitCode = 1;
  } finally {
    if (resultSet) {
      try {
        await resultSet.close();
      } catch {}
    }

    if (oracle) {
      try {
        await oracle.close();
      } catch {}
    }

    if (pg) {
      pg.release();
    }

    await pgPool.end();
  }
}

main();
