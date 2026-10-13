const test = require('node:test');
const assert = require('node:assert/strict');
const { mapClient, mapCredit, assertCreditColumns, parsePhones, parseEmails, validateCounts } = require('../sync-clients');
const { CREDIT_COLUMNS } = require('../credit-columns');

test('mapeamento preserva os campos conhecidos sem inventar dados ausentes', () => {
  const client = mapClient({ CDPESSOACLI: 17, NOPESSOACLI: ' Cliente ', FLGATIVO: 'S' });
  assert.equal(client.id, 17);
  assert.equal(client.nome, 'Cliente');
  assert.equal(client.ativo, true);
  assert.equal(client.pessoa_ativa, false);
  assert.equal(client.saldo_fidelidade, 0);
  assert.equal(client.documento, null);
  assert.equal(mapClient({ CDPESSOACLI: 17, CDGRPPESSOA: 42 }).cdgrppessoa, 42);
  assert.deepEqual(parsePhones('(11) 99999-8888; (11) 99999-8888'), [
    { digits: '11999998888', whatsapp: '5511999998888' },
  ]);
  assert.deepEqual(parseEmails('A@EXAMPLE.COM; a@example.com'), ['a@example.com']);
});

test('crédito preserva colunas da origem e transforma a data sentinela em NULL', () => {
  const credit = mapCredit({
    CDGRPPESSOA: 42,
    VLRLIMITECREDITO: 5000,
    SLDLIMITECREDITO: 1200,
    DTLIMITECREDITO: new Date('1800-01-01T03:06:28.000Z'),
  });
  assert.equal(credit.cdgrppessoa, 42);
  assert.equal(credit.vlrlimitecredito, 5000);
  assert.equal(credit.sldlimitecredito, 1200);
  assert.equal(credit.dtlimitecredito, null);
});

test('coluna removida da FIN_CREDITO impede o sync antes da carga', () => {
  const names = CREDIT_COLUMNS.map(([name]) => name);
  assert.doesNotThrow(() => assertCreditColumns(names));
  assert.throws(() => assertCreditColumns(names.filter(name => name !== 'SLDLIMITECREDITO')),
    /FIN_CREDITO sem colunas esperadas: SLDLIMITECREDITO/);
});

test('carga completa aceita repetição e crescimento, rejeita vazio ou queda brusca em qualquer tabela', () => {
  const previous = { clients: 52296, client_phones: 36165, client_emails: 16812 };
  assert.doesNotThrow(() => validateCounts(previous, { ...previous }));
  assert.doesNotThrow(() => validateCounts(previous, { clients: 53000, client_phones: 37000, client_emails: 17000 }));
  assert.throws(() => validateCounts(previous, { ...previous, clients: 1000 }), /clients caiu/);
  assert.throws(() => validateCounts(previous, { ...previous, client_phones: 2000 }), /client_phones caiu/);
  assert.throws(() => validateCounts(previous, { ...previous, client_emails: 0 }), /client_emails veio vazio/);
  assert.throws(() => validateCounts({ clients: 0, client_phones: 0, client_emails: 0 }, { clients: 0, client_phones: 0, client_emails: 0 }), /clients veio vazio/);
});
