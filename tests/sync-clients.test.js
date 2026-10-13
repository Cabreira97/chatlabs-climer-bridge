const test = require('node:test');
const assert = require('node:assert/strict');
const { mapClient, parsePhones, parseEmails, validateCounts } = require('../sync-clients');

test('mapeamento preserva os campos conhecidos sem inventar dados ausentes', () => {
  const client = mapClient({ CDPESSOACLI: 17, NOPESSOACLI: ' Cliente ', FLGATIVO: 'S' });
  assert.equal(client.id, 17);
  assert.equal(client.nome, 'Cliente');
  assert.equal(client.ativo, true);
  assert.equal(client.pessoa_ativa, false);
  assert.equal(client.saldo_fidelidade, 0);
  assert.equal(client.documento, null);
  assert.deepEqual(parsePhones('(11) 99999-8888; (11) 99999-8888'), [
    { digits: '11999998888', whatsapp: '5511999998888' },
  ]);
  assert.deepEqual(parseEmails('A@EXAMPLE.COM; a@example.com'), ['a@example.com']);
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
