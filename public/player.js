const socket = io();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ID_KEY = 'bingo.playerId';
const CARD_PREFIX = 'bingo.card.';

let state = null;
let card = null; // { roundId, songs: [18], marks: [18] }
let claimSending = false;

// ---------- Conexión ----------
socket.on('connect', () => {
  const playerId = localStorage.getItem(ID_KEY);
  if (!playerId) return showJoin();
  socket.emit('hello', { playerId }, (res) => {
    if (!res || !res.ok) {
      localStorage.clear();
      showJoin();
    }
  });
});

function showJoin() {
  state = null;
  card = null;
  $('game').classList.add('hidden');
  $('join').classList.remove('hidden');
}

$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  socket.emit('join', { name: $('name').value }, (res) => {
    if (res.error) return ($('joinError').textContent = res.error);
    $('joinError').textContent = '';
    localStorage.setItem(ID_KEY, res.playerId);
  });
};

socket.on('state', (s) => {
  state = s;
  render();
});

socket.on('reset', () => {
  localStorage.clear();
  showJoin();
});

// Restaura el tablón guardado al reclamar y quita solo las marcas de canciones que no han sonado.
socket.on('claimRejected', ({ played }) => {
  if (card) {
    const base = card.snapshot || card.marks;
    card.marks = base.map((m, i) => m && played.includes(card.songs[i]));
    delete card.snapshot;
    saveCard();
    renderBoard();
  }
  toast('Reclamación no válida');
});

socket.on('claimDiscarded', ({ type }) => toast(type === 'line' ? 'La línea ya ha sido cantada' : 'Reclamación descartada'));
socket.on('lineWon', ({ name }) => toast(`¡Línea para ${name}!`));

// ---------- Render ----------
function statusText(s) {
  if (s.phase === 'lobby') return 'Esperando ronda';
  if (s.phase === 'playing') return s.inRound ? (s.claimPending ? 'Ronda pausada' : 'Ronda en curso') : 'Ronda en curso';
  if (s.phase === 'ended') return 'Ronda terminada';
  return 'Fin de la partida';
}

function betHtml(s) {
  const poor = s.balance < s.betAmount;
  return `<button id="betBtn" class="big" ${poor ? 'disabled' : ''}>Apostar para la siguiente ronda (${s.betAmount})</button>`
    + (poor ? '<p class="error">Sin saldo suficiente</p>' : '');
}

function panelHtml(s) {
  if (s.phase === 'lobby') {
    return s.bet ? `<p>Has apostado <b>${s.betAmount}</b>. Esperando a que el anfitrión inicie la ronda…</p>` : betHtml(s);
  }
  if (s.phase === 'playing') {
    return s.inRound ? '' : '<p>Hay una ronda en curso. Podrás jugar en la siguiente.</p>';
  }
  if (s.phase === 'ended' && s.result) {
    const r = s.result;
    return `<h2 class="bingo">¡¡¡BINGO!!!</h2>
      <p>Ganador: <b>${esc(r.winner)}</b> (+${r.bingoPrize})</p>
      ${r.lineWinner ? `<p>Línea: <b>${esc(r.lineWinner)}</b> (+${r.linePrize})</p>` : ''}
      <p>Tu saldo: <b>${s.balance}</b></p>
      ${s.bet ? '<p>Has apostado para la siguiente ronda ✓</p>' : betHtml(s)}`;
  }
  if (s.phase === 'final') {
    const w = s.finalWinners || [];
    return `<h2>🏆 ${w.length > 1 ? 'Ganadores finales' : 'Ganador final'}</h2>
      ${w.map((p) => `<p><b>${esc(p.name)}</b> · ${p.balance}</p>`).join('')}`;
  }
  return '';
}

function render() {
  const s = state;
  $('join').classList.add('hidden');
  $('game').classList.remove('hidden');
  $('pName').textContent = s.name;
  $('pBalance').textContent = `💰 ${s.balance}`;
  $('pStatus').textContent = statusText(s);

  if (s.inRound) {
    loadCard(s);
    renderBoard();
  }
  $('board').classList.toggle('hidden', !s.inRound);
  renderCallBtn();

  let msg = '';
  if (s.inRound) {
    if (s.myClaim) msg = 'Reclamación enviada, esperando al anfitrión…';
    else if (s.claimPending) msg = 'Ronda pausada: el anfitrión está revisando una reclamación';
    else if (s.lineWinner) msg = `Línea cantada por ${s.lineWinner}. ¡A por el bingo!`;
    else msg = 'Toca una canción para tacharla (otra vez para desmarcarla) y pulsa ¡LÍNEA! cuando completes una fila';
  }
  $('msg').textContent = msg;
  $('msg').classList.toggle('hidden', !msg);
  $('msg').classList.toggle('alert', !!s.inRound && s.claimPending);
  $('panel').innerHTML = panelHtml(s);
}

// ---------- Cartón ----------
function saveCard() {
  localStorage.setItem(CARD_PREFIX + card.roundId, JSON.stringify(card));
}

function loadCard(s) {
  if (card && card.roundId === s.roundId) return;
  card = JSON.parse(localStorage.getItem(CARD_PREFIX + s.roundId) || 'null');
  if (card) return;
  const a = s.pool.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  Object.keys(localStorage).filter((k) => k.startsWith(CARD_PREFIX)).forEach((k) => localStorage.removeItem(k));
  card = { roundId: s.roundId, songs: a.slice(0, 18), marks: Array(18).fill(false) };
  saveCard();
}

function renderBoard() {
  if (!card) return;
  $('board').innerHTML = card.songs
    .map((song, i) => `<button class="cell${card.marks[i] ? ' marked' : ''}" data-i="${i}">${esc(song)}</button>`)
    .join('');
}

$('board').onclick = (e) => {
  const cell = e.target.closest('.cell');
  if (!cell || !state || !state.inRound || state.claimPending || claimSending) return;
  const i = Number(cell.dataset.i);
  card.marks[i] = !card.marks[i]; // un toque marca, otro toque desmarca
  saveCard();
  renderBoard();
};

// Botón bajo el cartón: "¡LÍNEA!" hasta que alguien la gane; después, "¡BINGO!" para todos.
function renderCallBtn() {
  const s = state;
  const btn = $('callBtn');
  btn.classList.toggle('hidden', !s.inRound);
  btn.textContent = s.lineWinner ? '¡BINGO!' : '¡LÍNEA!';
  btn.disabled = s.claimPending || claimSending;
}

$('callBtn').onclick = () => {
  if (!state || !state.inRound || state.claimPending || claimSending || !card) return;
  if (state.lineWinner) {
    if (!card.marks.every(Boolean)) return toast('Aún no tienes las 18 canciones tachadas');
    return sendClaim('bingo', card.songs);
  }
  for (let start = 0; start < 18; start += 6) {
    if (card.marks.slice(start, start + 6).every(Boolean)) return sendClaim('line', card.songs.slice(start, start + 6));
  }
  toast('Aún no tienes ninguna fila completa');
};

function sendClaim(type, songs) {
  card.snapshot = card.marks.slice();
  saveCard();
  claimSending = true;
  renderCallBtn();
  socket.emit('claim', { type, songs }, (res) => {
    claimSending = false;
    if (res && res.discarded) toast('La línea ya ha sido cantada');
    renderCallBtn();
  });
}

$('panel').onclick = (e) => {
  if (e.target.id === 'betBtn') socket.emit('bet');
};

// ---------- Avisos ----------
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 3500);
}
