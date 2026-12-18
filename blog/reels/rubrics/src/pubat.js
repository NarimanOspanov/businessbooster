// Выкладка по расписанию: node pubat.js "2026-12-19T10:00+05:00=sk_B" "…=id" …  (ждёт до каждого времени, потом publish.js)
const { execFileSync } = require('child_process');
(async () => { for (const a of process.argv.slice(2)) {
  const [t, id] = a.split('='); const w = new Date(t) - Date.now();
  if (w > 0) await new Promise((r) => setTimeout(r, w));
  console.log(new Date().toISOString(), 'publish', id);
  try { console.log(execFileSync('node', ['publish.js', id], { cwd: __dirname, encoding: 'utf8' })); } catch (e) { console.log('ERR', e.message); }
} })();
