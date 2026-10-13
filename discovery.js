require('dotenv').config();

const fs = require('fs');
const path = require('path');
const oracledb = require('oracledb');

oracledb.initOracleClient();

const OUTPUT = path.join(__dirname, 'discovery');

const SYSTEM_OWNERS = [
  'SYS',
  'SYSTEM',
  'OUTLN',
  'DBSNMP',
  'WMSYS',
  'XDB',
  'MDSYS',
  'ORDSYS',
  'CTXSYS',
  'EXFSYS'
];

function save(name, data) {
  fs.mkdirSync(OUTPUT, { recursive: true });

  const filename = path.join(OUTPUT, name);

  fs.writeFileSync(
    filename,
    JSON.stringify(data, null, 2),
    'utf8'
  );

  console.log(`✅ ${filename}`);
}

async function query(connection, sql, binds = {}) {
  const result = await connection.execute(
    sql,
    binds,
    {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      fetchArraySize: 1000
    }
  );

  return result.rows;
}

function scoreObjects(objects, columns) {
  const keywords = {
    CLIENT: 40,
    CLIENTE: 50,
    CLI: 10,
    PESSOA: 40,
    CONTATO: 30,
    TELEF: 25,
    FONE: 25,
    CELULAR: 25,
    EMAIL: 25,
    ENDERE: 30,
    CIDADE: 10,
    CEP: 15,
    CPF: 35,
    CNPJ: 35,
    CGC: 25,

    VENDA: 35,
    PEDIDO: 35,
    ORCAMENTO: 30,

    FATURA: 35,
    FINANC: 35,
    TITULO: 35,
    RECEBER: 35,
    PAGAMENTO: 30,
    COBRANCA: 30,
    BOLETO: 30,

    CONTRATO: 35,
    SERVICO: 25,

    NOTA: 25,
    NFE: 30,
    NF: 15,

    PRODUTO: 25,
    ITEM: 15,

    REPRESENT: 20,
    VENDEDOR: 20,

    TRANSPORT: 15,

    ESTOQUE: 20
  };

  const byObject = new Map();

  for (const object of objects) {
    const key = `${object.OWNER}.${object.OBJECT_NAME}`;

    byObject.set(key, {
      owner: object.OWNER,
      object: object.OBJECT_NAME,
      type: object.OBJECT_TYPE,
      score: 0,
      reasons: [],
      columns: []
    });
  }

  for (const column of columns) {
    const key = `${column.OWNER}.${column.TABLE_NAME}`;

    if (!byObject.has(key)) {
      byObject.set(key, {
        owner: column.OWNER,
        object: column.TABLE_NAME,
        type: 'UNKNOWN',
        score: 0,
        reasons: [],
        columns: []
      });
    }

    byObject.get(key).columns.push(column.COLUMN_NAME);
  }

  for (const item of byObject.values()) {
    const haystack =
      `${item.object} ${item.columns.join(' ')}`.toUpperCase();

    for (const [keyword, points] of Object.entries(keywords)) {
      if (haystack.includes(keyword)) {
        item.score += points;
        item.reasons.push(keyword);
      }
    }

    item.reasons = [...new Set(item.reasons)];
  }

  return [...byObject.values()]
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);
}

async function main() {
  let connection;

  try {
    console.log('');
    console.log('==========================================');
    console.log(' CHATLABS ORACLE DISCOVERY');
    console.log('==========================================');
    console.log('');

    connection = await oracledb.getConnection({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString:
        `${process.env.ORACLE_HOST}:${process.env.ORACLE_PORT}/${process.env.ORACLE_SERVICE}`
    });

    console.log('🔥 Conectado');
    console.log('');

    const database = await query(
      connection,
      `
      SELECT
        USER AS USUARIO,
        SYS_CONTEXT('USERENV', 'DB_NAME') AS BANCO,
        SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS SCHEMA_ATUAL
      FROM DUAL
      `
    );

    save('database.json', {
      serverVersion: connection.oracleServerVersionString,
      clientVersion: oracledb.oracleClientVersionString,
      connection: database
    });

    console.log('');
    console.log('🔎 Buscando objetos acessíveis...');

    const objects = await query(
      connection,
      `
      SELECT
        OWNER,
        OBJECT_NAME,
        OBJECT_TYPE,
        STATUS
      FROM ALL_OBJECTS
      WHERE OBJECT_TYPE IN (
        'TABLE',
        'VIEW',
        'MATERIALIZED VIEW',
        'SYNONYM',
        'SEQUENCE'
      )
      AND OWNER NOT IN (
        'SYS',
        'SYSTEM',
        'OUTLN',
        'DBSNMP',
        'WMSYS',
        'XDB',
        'MDSYS',
        'ORDSYS',
        'CTXSYS',
        'EXFSYS'
      )
      ORDER BY OWNER, OBJECT_TYPE, OBJECT_NAME
      `
    );

    save('objects.json', objects);

    const tables = objects.filter(o =>
      ['TABLE', 'MATERIALIZED VIEW'].includes(o.OBJECT_TYPE)
    );

    const views = objects.filter(o =>
      o.OBJECT_TYPE === 'VIEW'
    );

    save('tables.json', tables);
    save('views.json', views);

    console.log('');
    console.log(`Tabelas: ${tables.length}`);
    console.log(`Views: ${views.length}`);

    console.log('');
    console.log('🔎 Buscando colunas...');

    const columns = await query(
      connection,
      `
      SELECT
        OWNER,
        TABLE_NAME,
        COLUMN_ID,
        COLUMN_NAME,
        DATA_TYPE,
        DATA_LENGTH,
        DATA_PRECISION,
        DATA_SCALE,
        NULLABLE
      FROM ALL_TAB_COLUMNS
      WHERE OWNER NOT IN (
        'SYS',
        'SYSTEM',
        'OUTLN',
        'DBSNMP',
        'WMSYS',
        'XDB',
        'MDSYS',
        'ORDSYS',
        'CTXSYS',
        'EXFSYS'
      )
      ORDER BY OWNER, TABLE_NAME, COLUMN_ID
      `
    );

    save('columns.json', columns);

    console.log(`Colunas encontradas: ${columns.length}`);

    console.log('');
    console.log('🔎 Buscando sinônimos...');

    const synonyms = await query(
      connection,
      `
      SELECT
        OWNER,
        SYNONYM_NAME,
        TABLE_OWNER,
        TABLE_NAME,
        DB_LINK
      FROM ALL_SYNONYMS
      WHERE OWNER IN (USER, 'PUBLIC')
      ORDER BY OWNER, SYNONYM_NAME
      `
    );

    save('synonyms.json', synonyms);

    console.log('');
    console.log('🔎 Buscando constraints...');

    let constraints = [];

    try {
      constraints = await query(
        connection,
        `
        SELECT
          OWNER,
          CONSTRAINT_NAME,
          CONSTRAINT_TYPE,
          TABLE_NAME,
          R_OWNER,
          R_CONSTRAINT_NAME,
          DELETE_RULE,
          STATUS
        FROM ALL_CONSTRAINTS
        WHERE OWNER NOT IN (
          'SYS',
          'SYSTEM',
          'OUTLN',
          'DBSNMP',
          'WMSYS',
          'XDB'
        )
        AND CONSTRAINT_TYPE IN ('P', 'R', 'U')
        ORDER BY OWNER, TABLE_NAME, CONSTRAINT_TYPE
        `
      );

      save('constraints.json', constraints);

    } catch (err) {
      console.log(`⚠️ Constraints: ${err.message}`);
    }

    console.log('');
    console.log('🔎 Buscando colunas das constraints...');

    try {
      const constraintColumns = await query(
        connection,
        `
        SELECT
          OWNER,
          CONSTRAINT_NAME,
          TABLE_NAME,
          COLUMN_NAME,
          POSITION
        FROM ALL_CONS_COLUMNS
        WHERE OWNER NOT IN (
          'SYS',
          'SYSTEM',
          'OUTLN',
          'DBSNMP',
          'WMSYS',
          'XDB'
        )
        ORDER BY OWNER, TABLE_NAME, CONSTRAINT_NAME, POSITION
        `
      );

      save('constraint-columns.json', constraintColumns);

    } catch (err) {
      console.log(`⚠️ Constraint columns: ${err.message}`);
    }

    console.log('');
    console.log('🔎 Buscando privilégios...');

    try {
      const privileges = await query(
        connection,
        `
        SELECT PRIVILEGE
        FROM SESSION_PRIVS
        ORDER BY PRIVILEGE
        `
      );

      save('session-privileges.json', privileges);

    } catch (err) {
      console.log(`⚠️ Session privileges: ${err.message}`);
    }

    try {
      const tablePrivileges = await query(
        connection,
        `
        SELECT
          GRANTEE,
          OWNER,
          TABLE_NAME,
          GRANTOR,
          PRIVILEGE,
          GRANTABLE
        FROM ALL_TAB_PRIVS
        WHERE GRANTEE = USER
        ORDER BY OWNER, TABLE_NAME
        `
      );

      save('table-privileges.json', tablePrivileges);

    } catch (err) {
      console.log(`⚠️ Table privileges: ${err.message}`);
    }

    console.log('');
    console.log('🧠 Classificando possíveis áreas do ERP...');

    const candidates = scoreObjects(objects, columns);

    save('candidates.json', candidates);

    console.log('');
    console.log('==========================================');
    console.log(' TOP OBJETOS ENCONTRADOS');
    console.log('==========================================');

    console.table(
      candidates.slice(0, 40).map(item => ({
        SCORE: item.score,
        OWNER: item.owner,
        OBJECT: item.object,
        TYPE: item.type,
        MATCHES: item.reasons.join(', ')
      }))
    );

    console.log('');
    console.log('🔎 Procurando especificamente VW_CLIENTE...');

    const vwCliente = columns.filter(
      c => c.TABLE_NAME === 'VW_CLIENTE'
    );

    save('vw-cliente-columns.json', vwCliente);

    console.log('');
    console.log('==========================================');
    console.log(' ✅ DISCOVERY FINALIZADO');
    console.log('==========================================');
    console.log('');
    console.log(`Arquivos em: ${OUTPUT}`);
    console.log('');
    console.log('Nenhum INSERT/UPDATE/DELETE foi executado.');
    console.log('Scanner 100% somente leitura.');
    console.log('');

  } catch (err) {
    console.error('');
    console.error('❌ Discovery falhou');
    console.error(err);
    process.exitCode = 1;

  } finally {
    if (connection) {
      await connection.close();
    }
  }
}

main();
