// Busca en iTunes un preview de audio para cada canción del CSV y lo guarda en previews.json.
// Uso: npm run previews            (todas)
//      npm run previews -- --limit 3   (solo 3 búsquedas, para pruebas)
const fs = require('fs');
const path = require('path');
const { parse } = require('csv-parse/sync');

const ROOT = path.join(__dirname, '..');
const CSV = path.join(ROOT, 'Canciones bingo.csv');
const OUT = path.join(ROOT, 'previews.json');
const DELAY_MS = 3500;

const limitArg = process.argv.indexOf('--limit');
const limit = limitArg > -1 ? parseInt(process.argv[limitArg + 1], 10) || 0 : Infinity;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const key = (song, artist) => `${song}|${artist}`;

const rows = parse(fs.readFileSync(CSV), { bom: true, from_line: 2, skip_empty_lines: true, trim: true })
  .filter((r) => r[0] && r[1]);

const entries = new Map(); // key -> { song, artist, previewUrl }
if (fs.existsSync(OUT)) {
  for (const e of JSON.parse(fs.readFileSync(OUT, 'utf8'))) {
    if (e.previewUrl) entries.set(key(e.song, e.artist), e);
  }
}

const save = () => fs.writeFileSync(OUT, JSON.stringify(
  rows.map(([s, a]) => entries.get(key(s, a))).filter(Boolean), null, 2));

async function search(song, artist, retry = true) {
  const term = encodeURIComponent(`${artist} ${song}`);
  const res = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&country=ES&limit=5`);
  if ((res.status === 403 || res.status === 429) && retry) {
    console.log('  Apple ha limitado las peticiones; reintento en 60 s…');
    await sleep(60000);
    return search(song, artist, false);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const results = (await res.json()).results.filter((r) => r.previewUrl);
  const wanted = norm(artist);
  const hit = results.find((r) => norm(r.artistName || '').includes(wanted)) || results[0];
  return hit ? hit.previewUrl : null;
}

(async () => {
  const todo = rows.filter(([s, a]) => !entries.has(key(s, a)));
  const pending = todo.slice(0, limit);
  console.log(`Canciones en el CSV: ${rows.length}. Ya con preview: ${rows.length - todo.length}. A buscar: ${pending.length}.`);

  for (const [i, [song, artist]] of pending.entries()) {
    if (i > 0) await sleep(DELAY_MS);
    let previewUrl = null;
    try {
      previewUrl = await search(song, artist);
    } catch (e) {
      console.log(`  Error buscando "${song}": ${e.message}`);
    }
    entries.set(key(song, artist), { song, artist, previewUrl });
    save();
    console.log(`[${i + 1}/${pending.length}] ${previewUrl ? '✓' : '✗'} ${song} - ${artist}`);
  }
  save();

  const missing = pending.filter(([s, a]) => !entries.get(key(s, a)).previewUrl);
  const total = [...entries.values()].filter((e) => e.previewUrl).length;
  console.log(`\nListo. Canciones con preview: ${total}. Guardado en previews.json`);
  if (missing.length) {
    console.log('Sin preview:');
    for (const [s, a] of missing) console.log(`  - ${s} - ${a}`);
  }
})();
