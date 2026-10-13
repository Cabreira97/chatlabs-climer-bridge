const fs = require('fs');

const objects = require('./discovery/objects.json');
const tables = require('./discovery/tables.json');
const views = require('./discovery/views.json');
const columns = require('./discovery/columns.json');
const synonyms = require('./discovery/synonyms.json');

const keywords = [
  'CLIENT',
  'CLIENTE',
  'PESSOA',
  'CONTATO',
  'ENDERE',
  'FONE',
  'TELEF',
  'EMAIL',

  'PEDIDO',
  'VENDA',
  'ORCAMENTO',

  'FIN',
  'FINANC',
  'FATURA',
  'COBRANCA',
  'TITULO',
  'RECEB',
  'PAGAMENTO',
  'BOLETO',

  'NOTA',
  'NFE',

  'CONTRATO',
  'SERVICO',

  'PRODUTO',
  'ITEM',

  'REPRES',
  'VENDEDOR'
];

function match(text) {
  const upper = String(text || '').toUpperCase();

  return keywords.filter(k => upper.includes(k));
}

const colsByObject = {};

for (const col of columns) {
  const key = `${col.OWNER}.${col.TABLE_NAME}`;

  if (!colsByObject[key]) {
    colsByObject[key] = [];
  }

  colsByObject[key].push(col.COLUMN_NAME);
}

const realObjects = [...tables, ...views];

const candidates = realObjects
  .map(obj => {
    const key = `${obj.OWNER}.${obj.OBJECT_NAME}`;
    const cols = colsByObject[key] || [];

    const nameMatches = match(obj.OBJECT_NAME);
    const columnMatches = match(cols.join(' '));

    const matches = [...new Set([
      ...nameMatches,
      ...columnMatches
    ])];

    return {
      OWNER: obj.OWNER,
      OBJECT: obj.OBJECT_NAME,
      TYPE: obj.OBJECT_TYPE,
      SCORE:
        (nameMatches.length * 20) +
        (columnMatches.length * 5),
      MATCHES: matches.join(', '),
      COLUMNS: cols.length
    };
  })
  .filter(x => x.SCORE > 0)
  .sort((a, b) => b.SCORE - a.SCORE);

console.log('');
console.log('========================================');
console.log(' TABELAS REAIS ACESSÍVEIS');
console.log('========================================');
console.table(
  tables.map(t => ({
    OWNER: t.OWNER,
    TABLE: t.OBJECT_NAME
  }))
);

console.log('');
console.log('========================================');
console.log(' VIEWS RELEVANTES');
console.log('========================================');
console.table(candidates.slice(0, 80));

const realObjectMap = new Map();

for (const obj of realObjects) {
  realObjectMap.set(
    `${obj.OWNER}.${obj.OBJECT_NAME}`,
    obj
  );
}

const resolvedSynonyms = synonyms
  .map(s => {
    const key = `${s.TABLE_OWNER}.${s.TABLE_NAME}`;
    const target = realObjectMap.get(key);

    return {
      SYNONYM: s.SYNONYM_NAME,
      TARGET_OWNER: s.TABLE_OWNER,
      TARGET: s.TABLE_NAME,
      TARGET_TYPE: target?.OBJECT_TYPE || null,
      MATCHES: match(s.SYNONYM_NAME).join(', ')
    };
  })
  .filter(x =>
    x.MATCHES &&
    x.TARGET_TYPE
  )
  .sort((a, b) =>
    a.SYNONYM.localeCompare(b.SYNONYM)
  );

console.log('');
console.log('========================================');
console.log(' SINÔNIMOS RELEVANTES RESOLVIDOS');
console.log('========================================');

console.table(resolvedSynonyms.slice(0, 100));

fs.writeFileSync(
  './discovery/focused-candidates.json',
  JSON.stringify(candidates, null, 2)
);

fs.writeFileSync(
  './discovery/resolved-synonyms.json',
  JSON.stringify(resolvedSynonyms, null, 2)
);

console.log('');
console.log('✅ Arquivos gerados:');
console.log('discovery/focused-candidates.json');
console.log('discovery/resolved-synonyms.json');
