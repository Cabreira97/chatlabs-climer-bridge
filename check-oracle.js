const oracledb = require('oracledb');

console.log('');
console.log('======================================');
console.log('  ChatLabs - Oracle Client Test');
console.log('======================================');
console.log('');

try {
  oracledb.initOracleClient();

  console.log('✅ Oracle Client inicializado');
  console.log('');
  console.log('Node.js:', process.version);
  console.log('Arquitetura:', process.arch);
  console.log('node-oracledb:', oracledb.versionString);
  console.log('Thin Mode:', oracledb.thin);
  console.log('Oracle Client:', oracledb.oracleClientVersionString);
  console.log('');

  if (oracledb.thin === false) {
    console.log('✅ THICK MODE ATIVO');
  } else {
    console.log('⚠️ Ainda está usando Thin Mode');
  }

} catch (err) {
  console.error('❌ Erro carregando Oracle Client');
  console.error('');
  console.error(err);
  process.exit(1);
}
