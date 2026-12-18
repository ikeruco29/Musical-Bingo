const socket = io();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const audio = $('audio');
let state = null;
let settingsLoaded = false;
let overlayHtml = '';

socket.on('connect', () => socket.emit('hostHello'));
socket.on('init', ({ qr, playUrl }) => {
  $('qr').src = qr;
  $('url').textContent = playUrl;
});
socket.on('state', (s) => {
  state = s;
  render();
});

// ---------- Pestañas ----------
document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== 'tab-' + b.dataset.tab));
  };
});

// ---------- Render ----------
function render() {
  const s = state;
  const lowPool = !s.previewsMissing && s.poolSize < 18;
  $('warn').classList.toggle('hidden', !s.previewsMissing && !lowPool);
  $('warn').textContent = s.previewsMissing
    ? 'Falta previews.json: ejecuta "npm run previews" en el ordenador y reinicia el servidor.'
    : `Solo hay ${s.poolSize} canciones con audio; se necesitan al menos 18.`;

  $('pot').textContent = s.pot;
  $('pCount').textContent = s.players.length;
  $('players').innerHTML = s.players.length
    ? s.players.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.balance}</td><td>${p.bet ? '✅' : '—'}</td></tr>`).join('')
    : '<tr><td colspan="3" class="hint">Esperando jugadores…</td></tr>';

  const playing = s.phase === 'playing';
  $('lobby').classList.toggle('hidden', playing);
  $('roundPanel').classList.toggle('hidden', !playing);

  const bettors = s.players.filter((p) => p.bet).length;
  $('startBtn').disabled = s.phase !== 'lobby' || !bettors || s.poolSize < 18;
  $('startHint').textContent = s.poolSize < 18
    ? 'No hay suficientes canciones (mínimo 18).'
    : bettors ? `${bettors} jugador(es) con apuesta` : 'Esperando a que algún jugador apueste.';

  document.querySelectorAll('#percentBtns button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.percent) === s.settings.songPercent);
  });
  $('percentHint').textContent = `${s.roundSongCount} de ${s.poolSize} canciones`;
  $('finishBtn').classList.toggle('hidden', s.phase !== 'lobby' || !s.roundsPlayed);

  if (playing) renderRound(s.round);
  if (!settingsLoaded) {
    for (const k of ['bet', 'initialBalance', 'audioSeconds', 'pauseSeconds']) $('settingsForm').elements[k].value = s.settings[k];
    settingsLoaded = true;
  }
  renderOverlay(s);
}

function renderRound(r) {
  $('playedCount').textContent = r.playedCount;
  $('songCount').textContent = r.songCount;
  let html;
  if (state.claim) html = '⏸ Reclamación pendiente';
  else if (r.noSongs && !r.playing) html = '⏹ No quedan canciones';
  else if (r.musicPaused) html = '⏸ Música en pausa';
  else if (r.playing) html = '<span class="eq"><i></i><i></i><i></i><i></i></span> Sonando…';
  else html = 'Siguiente canción en breve…';
  $('indicator').innerHTML = html;
  $('lineInfo').textContent = r.lineWinner ? `Línea: ${r.lineWinner}` : 'Línea sin cantar';
  $('pauseBtn').textContent = r.musicPaused ? 'Reanudar música' : 'Pausar música';
}

function renderOverlay(s) {
  let html = '';
  if (s.claim) {
    const c = s.claim;
    html = `
      <h1 class="huge ${c.type}">${c.type === 'line' ? '¡¡¡LÍNEA!!!' : '¡¡¡BINGO!!!'} ${esc(c.name)}</h1>
      <div class="ov-cols">
        <div><h3>Canciones sonadas (${c.played.length})</h3>
          <ol class="played">${c.played.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
        <div><h3>Canciones reclamadas</h3>
          <ul class="claimed">${c.songs.map((x) => `<li class="${x.ok ? 'ok' : 'bad'}">${x.ok ? '✓' : '✗'} ${esc(x.label)}</li>`).join('')}</ul></div>
      </div>
      <div class="ov-actions">
        <button class="big green" data-act="valid" data-id="${c.id}">Válida</button>
        <button class="big red" data-act="invalid" data-id="${c.id}">No válida</button>
      </div>`;
  } else if (s.phase === 'ended' && s.result) {
    const r = s.result;
    html = `
      <h1 class="huge bingo">¡¡¡BINGO!!!<br>Ganador: ${esc(r.winner)}</h1>
      <div class="payout">
        <p>Bingo: <b>${esc(r.winner)}</b> gana <b>${r.bingoPrize}</b></p>
        ${r.lineWinner
          ? `<p>Línea: <b>${esc(r.lineWinner)}</b> gana <b>${r.linePrize}</b></p>`
          : '<p>Nadie cantó línea: el bingo se lleva todo el bote.</p>'}
      </div>
      <div class="ov-actions">
        <button class="big" data-act="nextRound">Empezar siguiente ronda</button>
        <button class="big green" data-act="proclaim">Proclamar ganador final</button>
        <button class="big red" data-act="exit">Salir</button>
      </div>`;
  } else if (s.phase === 'final') {
    const w = s.finalWinners || [];
    html = `
      <h1 class="huge">🏆 ${w.length > 1 ? 'Ganadores finales' : 'Ganador final'}</h1>
      <div class="payout">${w.map((p) => `<p><b>${esc(p.name)}</b> · ${p.balance}</p>`).join('') || '<p>Sin jugadores</p>'}</div>
      <p class="hint">Volviendo al inicio en 10 segundos…</p>`;
  }
  $('overlay').classList.toggle('hidden', !html);
  if (html !== overlayHtml) $('overlay').innerHTML = overlayHtml = html;
}

// ---------- Acciones ----------
$('startBtn').onclick = () => {
  const el = document.documentElement;
  if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
  audio.load(); // el clic desbloquea el audio del navegador
  socket.emit('start');
};
$('pauseBtn').onclick = () => socket.emit('togglePause');
$('percentBtns').onclick = (e) => {
  if (e.target.dataset.percent) socket.emit('songPercent', { percent: Number(e.target.dataset.percent) });
};
$('finishBtn').onclick = () => {
  if (confirm('¿Finalizar la partida? Se devolverán las apuestas pendientes, se proclamará al ganador y se reiniciará todo.')) {
    socket.emit('finish');
  }
};

$('overlay').onclick = (e) => {
  const { act, id } = e.target.dataset;
  if (!act) return;
  if (act === 'valid' || act === 'invalid') {
    e.target.parentElement.querySelectorAll('button').forEach((b) => (b.disabled = true));
    socket.emit('resolveClaim', { id: Number(id), valid: act === 'valid' });
  } else {
    socket.emit(act);
  }
};

$('settingsForm').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const data = {};
  for (const k of ['bet', 'initialBalance', 'audioSeconds', 'pauseSeconds']) data[k] = Number(f[k].value);
  socket.emit('settings', data, (res) => {
    $('settingsMsg').textContent = res.ok ? 'Guardado ✓' : res.error;
  });
};

$('moneyForm').onsubmit = (e) => {
  e.preventDefault();
  const amount = Number(e.target.elements.amount.value);
  socket.emit('giveMoney', { amount }, (res) => {
    $('moneyMsg').textContent = res.ok ? `Repartidos ${amount} a cada jugador ✓` : res.error;
    if (res.ok) e.target.reset();
  });
};

// ---------- Audio ----------
// cur: canción en curso { token, remaining (ms), startedAt, timer, paused }
let cur = null;

function tryPlay() {
  audio.play().then(() => $('unlockBtn').classList.add('hidden')).catch((err) => {
    if (err.name === 'NotAllowedError') $('unlockBtn').classList.remove('hidden');
  });
}
$('unlockBtn').onclick = tryPlay;

function stopAudio() {
  if (cur) clearTimeout(cur.timer);
  cur = null;
  audio.pause();
}

socket.on('play', ({ previewUrl, seconds, token }) => {
  stopAudio();
  cur = { token, remaining: seconds * 1000, startedAt: 0, timer: null, paused: false };
  audio.src = previewUrl;
  audio.currentTime = 0;
  tryPlay();
});

audio.addEventListener('playing', () => {
  if (!cur || cur.paused || cur.timer) return;
  cur.startedAt = Date.now();
  cur.timer = setTimeout(() => {
    const token = cur.token;
    stopAudio();
    socket.emit('songEnded', { token });
  }, cur.remaining);
});

audio.addEventListener('error', () => {
  if (!cur || !audio.getAttribute('src')) return;
  const token = cur.token;
  stopAudio();
  socket.emit('songError', { token });
});

socket.on('pauseAudio', () => {
  if (!cur || cur.paused) return;
  cur.paused = true;
  if (cur.timer) {
    clearTimeout(cur.timer);
    cur.timer = null;
    cur.remaining -= Date.now() - cur.startedAt;
  }
  audio.pause();
});

socket.on('resumeAudio', () => {
  if (!cur || !cur.paused) return;
  cur.paused = false;
  tryPlay();
});

socket.on('stopAudio', stopAudio);
