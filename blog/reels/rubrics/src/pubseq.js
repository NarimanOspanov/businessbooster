// Публикует варианты по очереди с паузой (мин) между ними: node pubseq.js 25 H I J K
const { execFileSync } = require('child_process');
const [gap, ...ids] = process.argv.slice(2);
(async () => { for (let i = 0; i < ids.length; i++) {
  if (i) await new Promise((r) => setTimeout(r, +gap * 60000));
  console.log(new Date().toISOString(), 'publish', ids[i]);
  try { console.log(execFileSync('node', ['publish.js', ids[i]], { cwd: __dirname, encoding: 'utf8' })); } catch (e) { console.log('ERR', e.message); }
} })();
