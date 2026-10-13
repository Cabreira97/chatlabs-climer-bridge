require('dotenv').config();

const fs = require('fs');
const path = require('path');
const oracledb = require('oracledb');

oracledb.initOracleClient();

const OUTPUT = path.join(__dirname, 'business-discovery');

const KEYWORDS = [
  'CLIENT',
  'PEDID',
  'VENDA',
  'VEN_',
  'MOV',
  'ITEM',
  'PROD',
  'FIN',
  'FATUR',
  'TITUL',
  'RECEB',
  'PAG',
  'COBR',
  'BOLETO',
  'NOTA',
  'NFE',
  'NF_',
  'REPRES',
  'VENDED',
  'META',
  'COMIS',
  'DEVOL'
];

// Objetos que já apareceram nas rodadas anteriores
const KNOWN_NAMES = [
  'VW_CLIENTE',
  'FNC_VEN_PEDIDOSCLIENTE',
  'VEN_CONTATOCLIENTE',
  'FIN_HISTCLIENTE',
  'FIN_SLDCLIENTE',
  'VW_FIN_SLDCLIENTE',
  'VW_MOVCLIENTE',
  'VEN_CLIENTEANOTACAO'
];

function save(name, data) {
  fs.mkdirSync(OUTPUT, { recursive: true });

  fs.writeFileSync(
    path.join(OUTPUT, name),
    JSON.stringify(data, null, 2),
    'utf8'
  );
}

function safeName(value) {
  return /^[A-Z0-9_$#]+$/i.test(value);
}

function relevant(name) {
  const upper = String(name || '').toUpperCase();

  return (
    KEYWORDS.some(k => upper.includes(k)) ||
    KNOWN_NAMES.includes(upper)
  );
}

async function query(connection, sql, binds = {}) {
  const result = await connection.execute(
    sql,
    binds,
    {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      fetchArraySize: 500
    }
  );

  return result.rows;
}

async function testSelect(connection, candidate) {
  let sqlName;

  if (candidate.kind === 'SYNONYM') {
    sqlName = candidate.name;
  } else {
    sqlName = `${candidate.owner}.${candidate.name}`;
  }

  if (
    !safeName(candidate.name) ||
    (candidate.owner && !safeName(candidate.owner))
  ) {
    return {
      ...candidate,
      readable: false,
      error: 'Nome rejeitado pelo filtro de segurança'
    };
  }

  try {
    const result = await connection.execute(
      `
      SELECT *
      FROM ${sqlName}
      WHERE ROWNUM <= 1
      `,
      [],
      {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        fetchArraySize: 1
      }
    );

    return {
      ...candidate,
      readable: true,
      columns: result.metaData.map(c => c.name),
      sampleRows: result.rows
    };

  } catch (err) {
    return {
      ...candidate,
      readable: false,
      oracleError: err.errorNum || null,
      error: err.message
    };
  }
}

function classify(name, columns = []) {
  const text =
    `${name} ${columns.join(' ')}`.toUpperCase();

  const domains = [];

  const tests = {
    clientes: [
      'CLIENT',
      'PESSOA'
    ],

    pedidos_vendas: [
      'PEDID',
      'VENDA',
      'NRPED',
      'DTPED',
      'CDPED'
    ],

    itens: [
      'ITEM',
      'PROD',
      'QUANT',
      'QTD',
      'PRECO'
    ],

    financeiro: [
      'FIN',
      'TITUL',
      'RECEB',
      'VENC',
      'PAG',
      'SALDO',
      'COBR',
      'BOLETO'
    ],

    notas: [
      'NOTA',
      'NFE',
      'NUMNF',
      'NRNF'
    ],

    vendedores: [
      'VENDED',
      'REPRES',
      'COMIS'
    ],

    metas: [
      'META',
      'OBJETIVO'
    ],

    devolucoes: [
      'DEVOL'
    ]
  };

  for (const [domain, terms] of Object.entries(tests)) {
    if (terms.some(term => text.includes(term))) {
      domains.push(domain);
    }
  }

  return domains;
}

async function main() {
  let connection;

  try {
    console.log('');
    console.log('==============================================');
    console.log(' CLIMER BUSINESS DISCOVERY');
    console.log('==============================================');
    console.log('');

    connection = await oracledb.getConnection({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString:
        `${process.env.ORACLE_HOST}:${process.env.ORACLE_PORT}/${process.env.ORACLE_SERVICE}`
    });

    console.log('🔥 Oracle conectado');
    console.log('');

    // -------------------------------------------------
    // 1. OBJETOS DIRETAMENTE VISÍVEIS
    // -------------------------------------------------

    console.log('🔎 Buscando tabelas/views relevantes...');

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
        'MATERIALIZED VIEW'
      )
      ORDER BY OWNER, OBJECT_NAME
      `
    );

    const relevantObjects = objects
      .filter(o => relevant(o.OBJECT_NAME))
      .map(o => ({
        kind: o.OBJECT_TYPE,
        owner: o.OWNER,
        name: o.OBJECT_NAME,
        status: o.STATUS
      }));

    save('candidate-objects.json', relevantObjects);

    console.log(
      `Objetos relevantes encontrados: ${relevantObjects.length}`
    );

    // -------------------------------------------------
    // 2. SINÔNIMOS
    // -------------------------------------------------

    console.log('🔎 Buscando sinônimos relevantes...');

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
      ORDER BY SYNONYM_NAME
      `
    );

    const relevantSynonyms = synonyms
      .filter(s =>
        relevant(s.SYNONYM_NAME) ||
        relevant(s.TABLE_NAME)
      )
      .map(s => ({
        kind: 'SYNONYM',
        owner: s.OWNER,
        name: s.SYNONYM_NAME,
        targetOwner: s.TABLE_OWNER,
        targetName: s.TABLE_NAME,
        dbLink: s.DB_LINK
      }));

    save('candidate-synonyms.json', relevantSynonyms);

    console.log(
      `Sinônimos relevantes encontrados: ${relevantSynonyms.length}`
    );

    // -------------------------------------------------
    // 3. GRANTS
    // -------------------------------------------------

    console.log('🔎 Buscando grants SELECT...');

    let grants = [];

    try {
      grants = await query(
        connection,
        `
        SELECT
          GRANTEE,
          TABLE_SCHEMA,
          TABLE_NAME,
          PRIVILEGE,
          GRANTABLE
        FROM ALL_TAB_PRIVS
        WHERE GRANTEE IN (USER, 'PUBLIC')
          AND PRIVILEGE = 'SELECT'
        ORDER BY TABLE_SCHEMA, TABLE_NAME
        `
      );
    } catch (err) {
      console.log('⚠️ Grants:', err.message);
    }

    const relevantGrants = grants.filter(g =>
      relevant(g.TABLE_NAME)
    );

    save('relevant-grants.json', relevantGrants);

    // -------------------------------------------------
    // 4. ROLES
    // -------------------------------------------------

    try {
      const roles = await query(
        connection,
        `
        SELECT ROLE
        FROM SESSION_ROLES
        ORDER BY ROLE
        `
      );

      save('roles.json', roles);

    } catch (_) {}

    // -------------------------------------------------
    // 5. COLUNAS VISÍVEIS
    // -------------------------------------------------

    console.log('🔎 Analisando colunas...');

    const columns = await query(
      connection,
      `
      SELECT
        OWNER,
        TABLE_NAME,
        COLUMN_ID,
        COLUMN_NAME,
        DATA_TYPE,
        DATA_LENGTH
      FROM ALL_TAB_COLUMNS
      ORDER BY OWNER, TABLE_NAME, COLUMN_ID
      `
    );

    const relevantColumns = columns.filter(c =>
      relevant(c.TABLE_NAME) ||
      relevant(c.COLUMN_NAME)
    );

    save('relevant-columns.json', relevantColumns);

    // -------------------------------------------------
    // 6. TESTAR SELECT REAL
    // -------------------------------------------------

    console.log('');
    console.log('🧪 Testando SELECT real nos candidatos...');
    console.log('');

    const unique = new Map();

    for (const candidate of relevantObjects) {
      const key =
        `${candidate.kind}:${candidate.owner}.${candidate.name}`;

      unique.set(key, candidate);
    }

    for (const candidate of relevantSynonyms) {

      // Evita consultar DB links externos nesta rodada
      if (candidate.dbLink) continue;

      const key =
        `SYNONYM:${candidate.name}`;

      unique.set(key, candidate);
    }

    const candidates = [...unique.values()];

    const results = [];

    for (const candidate of candidates) {
      process.stdout.write(
        `Testando ${candidate.name} ... `
      );

      const result =
        await testSelect(connection, candidate);

      result.domains = classify(
        result.name,
        result.columns || []
      );

      results.push(result);

      if (result.readable) {
        console.log('✅');
      } else {
        console.log('❌');
      }
    }

    save('select-tests.json', results);

    // -------------------------------------------------
    // 7. SOMENTE O QUE REALMENTE FUNCIONOU
    // -------------------------------------------------

    const readable = results
      .filter(r => r.readable)
      .sort((a, b) => {
        return (
          b.domains.length -
          a.domains.length
        );
      });

    save('readable-business-objects.json', readable);

    console.log('');
    console.log('==============================================');
    console.log(' ✅ OBJETOS REALMENTE CONSULTÁVEIS');
    console.log('==============================================');
    console.log('');

    console.table(
      readable.map(r => ({
        TIPO: r.kind,
        OWNER: r.owner || '',
        OBJETO: r.name,
        COLUNAS: r.columns?.length || 0,
        DOMINIOS: r.domains.join(', ')
      }))
    );

    // -------------------------------------------------
    // 8. AGRUPAR POR DOMÍNIO
    // -------------------------------------------------

    const byDomain = {
      clientes: [],
      pedidos_vendas: [],
      itens: [],
      financeiro: [],
      notas: [],
      vendedores: [],
      metas: [],
      devolucoes: []
    };

    for (const obj of readable) {
      for (const domain of obj.domains) {
        if (byDomain[domain]) {
          byDomain[domain].push({
            owner: obj.owner,
            name: obj.name,
            type: obj.kind,
            columns: obj.columns
          });
        }
      }
    }

    save('by-domain.json', byDomain);

    console.log('');
    console.log('==============================================');
    console.log(' RESUMO POR ÁREA');
    console.log('==============================================');
    console.log('');

    for (const [domain, list] of Object.entries(byDomain)) {
      console.log(
        `${domain.padEnd(18)}: ${list.length}`
      );
    }

    console.log('');
    console.log('==============================================');
    console.log(' ARQUIVOS GERADOS');
    console.log('==============================================');
    console.log('');
    console.log('business-discovery/');
    console.log('  candidate-objects.json');
    console.log('  candidate-synonyms.json');
    console.log('  relevant-grants.json');
    console.log('  relevant-columns.json');
    console.log('  select-tests.json');
    console.log('  readable-business-objects.json');
    console.log('  by-domain.json');
    console.log('');
    console.log('✅ Somente leitura.');
    console.log('✅ Nenhum INSERT/UPDATE/DELETE.');
    console.log('');

  } catch (err) {
    console.error('');
    console.error('❌ Discovery falhou');
    console.error(err);
    process.exitCode = 1;

  } finally {
    if (connection) {
      try {
        await connection.close();
      } catch (_) {}
    }
  }
}

main();
