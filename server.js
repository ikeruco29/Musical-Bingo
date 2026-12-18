const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const PORT = 3000;
const PREVIEWS = path.join(__dirname, 'previews.json');

// ---------- Pool de canciones ----------
const pool = [];
const previewsMissing = !fs.existsSync(PREVIEWS);
if (previewsMissing) {
  console.warn('AVISO: no existe previews.json. Ejecuta "npm run previews" antes de jugar.');
} else {
  const seen = new Set();
  for (const p of JSON.parse(fs.readFileSync(PREVIEWS, 'utf8'))) {
    const label = `${p.song} - ${p.artist}`;
    if (p.previewUrl && !seen.has(label)) {
      seen.add(label);
      pool.push({ label, previewUrl: p.previewUrl });
    }
  }
  console.log(`Canciones con audio en el pool: ${pool.length}`);
}
function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if ((i.family === 'IPv4' || i.family === 4) && !i.internal) return i.address;
    }
  }
  return 'localhost';
}
const playUrl = `http://${lanIp()}:${PORT}/play`;

// ---------- Estado ----------
const settings = { bet: 10, initialBalance: 100, audioSeconds: 10, pauseSeconds: 3, songPercent: 100 };
const SONG_PERCENTS = [30, 60, 100];
const roundSongCount = () => Math.min(pool.length, Math.max(18, Math.round(pool.length * settings.songPercent / 100)));
let players, pot, phase, round, result, finalWinners, finalTimer, roundsPlayed, claimSeq = 0;

function resetState() {
  clearTimeout(finalTimer);
  if (round) clearTimeout(round.timer);
  players = new Map(); // id -> { id, name, balance, bet } (bet = cantidad apostada, 0 si no ha apostado)
  pot = 0;
  phase = 'lobby'; // lobby | playing | ended | final
  round = null;
  result = null;
  finalWinners = null;
  roundsPlayed = 0;
}
resetState();

// ---------- Servidor ----------
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/play', (req, res) => res.sendFile(path.join(__dirname, 'public', 'player.html')));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

function hostState() {
  const r = round;
  const c = r && r.claims[0];
  return {
    phase, pot, settings, previewsMissing, poolSize: pool.length, roundsPlayed,
    roundSongCount: roundSongCount(),
    players: [...players.values()].map((p) => ({ name: p.name, balance: p.balance, bet: !!p.bet })),
    round: r && {
      playedCount: r.played.length, songCount: r.songs.length, playing: !!r.current, musicPaused: r.musicPaused,
      noSongs: r.noSongs, lineWinner: r.lineWinner ? r.lineWinner.name : null,
    },
    claim: phase === 'playing' && c ? {
      id: c.id, name: c.name, type: c.type, played: r.played,
      songs: c.songs.map((s) => ({ label: s, ok: r.played.includes(s) })),
    } : null,
    result, finalWinners,
  };
}

function playerState(p) {
  const inRound = phase === 'playing' && round.participants.has(p.id);
  return {
    phase, name: p.name, balance: p.balance, bet: !!p.bet, betAmount: settings.bet,
    inRound, roundId: inRound ? round.id : null, pool: inRound ? round.labels : null,
    lineWinner: round && round.lineWinner ? round.lineWinner.name : null,
    claimPending: !!round && round.claims.length > 0,
    myClaim: !!round && round.claims.some((c) => c.playerId === p.id),
    result, finalWinners,
  };
}

const sendHost = () => io.to('host').emit('state', hostState());
function broadcast() {
  sendHost();
  for (const p of players.values()) io.to(p.id).emit('state', playerState(p));
}

// ---------- Música ----------
const halted = () => round.musicPaused || round.claims.length > 0;

function nextSong() {
  round.timer = null;
  if (phase !== 'playing' || halted() || round.current) return;
  const left = round.songs.filter((s) => !round.played.includes(s.label) && !round.failed.has(s.label));
  if (!left.length) {
    round.noSongs = true;
    return sendHost();
  }
  const song = left[Math.floor(Math.random() * left.length)];
  round.played.push(song.label);
  round.current = { ...song, token: ++round.token };
  io.to('host').emit('play', { previewUrl: song.previewUrl, seconds: settings.audioSeconds, token: round.current.token });
  sendHost();
}

function scheduleNext(ms) {
  clearTimeout(round.timer);
  round.timer = setTimeout(nextSong, ms);
}

// Se llama cuando cambia la pausa o la cola de reclamaciones.
function updateMusic() {
  clearTimeout(round.timer);
  round.timer = null;
  if (halted()) io.to('host').emit('pauseAudio');
  else if (round.current) io.to('host').emit('resumeAudio');
  else scheduleNext(settings.pauseSeconds * 1000);
  broadcast();
}

function endRound(claim) {
  clearTimeout(round.timer);
  round.current = null;
  io.to('host').emit('stopAudio');
  const linePrize = round.lineWinner ? Math.floor(pot * 0.3) : 0;
  const bingoPrize = pot - linePrize;
  if (round.lineWinner) {
    const lw = players.get(round.lineWinner.id);
    if (lw) lw.balance += linePrize;
  }
  const winner = players.get(claim.playerId);
  if (winner) winner.balance += bingoPrize;
  for (const c of round.claims) io.to(c.playerId).emit('claimDiscarded', { type: c.type });
  round.claims = [];
  result = { winner: claim.name, lineWinner: round.lineWinner ? round.lineWinner.name : null, linePrize, bingoPrize };
  pot = 0;
  phase = 'ended';
  for (const p of players.values()) p.bet = 0;
  broadcast();
}

// Devuelve las apuestas pendientes, proclama al de mayor saldo y reinicia a los 10 s.
function finishGame() {
  for (const p of players.values()) {
    p.balance += p.bet;
    p.bet = 0;
  }
  pot = 0;
  const max = Math.max(...[...players.values()].map((p) => p.balance));
  finalWinners = [...players.values()].filter((p) => p.balance === max).map((p) => ({ name: p.name, balance: p.balance }));
  phase = 'final';
  broadcast();
  finalTimer = setTimeout(fullReset, 10000);
}

// ---------- Eventos ----------
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const reply = (cb, data) => typeof cb === 'function' && cb(data);

io.on('connection', (socket) => {
  const me = () => players.get(socket.data.playerId);
  const host = (fn) => (...args) => socket.data.host && fn(...args);

  // --- Anfitrión ---
  socket.on('hostHello', () => {
    socket.data.host = true;
    socket.join('host');
    QRCode.toDataURL(playUrl, { margin: 1, width: 360 }).then((qr) => socket.emit('init', { qr, playUrl }));
    socket.emit('state', hostState());
    if (phase === 'playing' && round.current) {
      socket.emit('play', { previewUrl: round.current.previewUrl, seconds: settings.audioSeconds, token: round.current.token });
      if (halted()) socket.emit('pauseAudio');
    }
  });

  socket.on('settings', host((s, cb) => {
    if (!s || !isInt(s.bet, 1, 1e6) || !isInt(s.initialBalance, 0, 1e6) ||
        !isInt(s.audioSeconds, 1, 30) || !isInt(s.pauseSeconds, 0, 60)) {
      return reply(cb, { error: 'Valores no válidos' });
    }
    Object.assign(settings, { bet: s.bet, initialBalance: s.initialBalance, audioSeconds: s.audioSeconds, pauseSeconds: s.pauseSeconds });
    reply(cb, { ok: true });
    broadcast();
  }));

  socket.on('giveMoney', host((d, cb) => {
    if (!d || !isInt(d.amount, 1, 1e6)) return reply(cb, { error: 'Cantidad no válida' });
    for (const p of players.values()) p.balance += d.amount;
    reply(cb, { ok: true });
    broadcast();
  }));

  socket.on('start', host(() => {
    const bettors = [...players.values()].filter((p) => p.bet);
    if (phase !== 'lobby' || !bettors.length || pool.length < 18) return;
    const songs = pool.slice();
    for (let i = songs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [songs[i], songs[j]] = [songs[j], songs[i]];
    }
    songs.length = roundSongCount();
    round = {
      id: crypto.randomUUID().slice(0, 8), participants: new Set(bettors.map((p) => p.id)),
      songs, labels: songs.map((s) => s.label), played: [], failed: new Set(), current: null, token: 0, timer: null,
      musicPaused: false, noSongs: false, lineWinner: null, claims: [],
    };
    phase = 'playing';
    roundsPlayed++;
    broadcast();
    nextSong();
  }));

  socket.on('songEnded', host((d) => {
    if (phase !== 'playing' || !round.current || !d || d.token !== round.current.token) return;
    round.current = null;
    if (!halted()) scheduleNext(settings.pauseSeconds * 1000);
    sendHost();
  }));

  socket.on('songError', host((d) => {
    if (phase !== 'playing' || !round.current || !d || d.token !== round.current.token) return;
    const label = round.current.label;
    round.played = round.played.filter((s) => s !== label);
    round.failed.add(label);
    round.current = null;
    if (!halted()) scheduleNext(0);
    sendHost();
  }));

  socket.on('togglePause', host(() => {
    if (phase !== 'playing') return;
    round.musicPaused = !round.musicPaused;
    updateMusic();
  }));

  socket.on('resolveClaim', host((d) => {
    if (phase !== 'playing' || !d || !round.claims.length || d.id !== round.claims[0].id) return;
    const c = round.claims.shift();
    if (!d.valid) {
      io.to(c.playerId).emit('claimRejected', { played: round.played });
    } else if (c.type === 'bingo') {
      return endRound(c);
    } else {
      round.lineWinner = { id: c.playerId, name: c.name };
      round.claims = round.claims.filter((x) => {
        if (x.type !== 'line') return true;
        io.to(x.playerId).emit('claimDiscarded', { type: 'line' });
        return false;
      });
      io.emit('lineWon', { name: c.name });
    }
    updateMusic();
  }));

  socket.on('nextRound', host(() => {
    if (phase !== 'ended') return;
    phase = 'lobby';
    round = null;
    result = null;
    broadcast();
  }));

  socket.on('proclaim', host(() => {
    if (phase === 'ended') finishGame();
  }));

  socket.on('finish', host(() => {
    if (phase === 'lobby' && roundsPlayed > 0) finishGame();
  }));

  socket.on('songPercent', host((d) => {
    if (!d || !SONG_PERCENTS.includes(d.percent)) return;
    settings.songPercent = d.percent;
    broadcast();
  }));

  socket.on('exit', host(() => {
    if (phase === 'ended' || phase === 'final') fullReset();
  }));

  // --- Jugador ---
  socket.on('join', (d, cb) => {
    const name = d && typeof d.name === 'string' ? d.name.trim() : '';
    if (name.length < 1 || name.length > 20) return reply(cb, { error: 'El nombre debe tener entre 1 y 20 caracteres' });
    if ([...players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      return reply(cb, { error: 'Ese nombre ya está en uso' });
    }
    if (phase === 'final') return reply(cb, { error: 'La partida está terminando, inténtalo en unos segundos' });
    const p = { id: crypto.randomUUID(), name, balance: settings.initialBalance, bet: 0 };
    if (phase !== 'playing' && p.balance >= settings.bet) {
      p.balance -= settings.bet;
      pot += settings.bet;
      p.bet = settings.bet;
    }
    players.set(p.id, p);
    socket.data.playerId = p.id;
    socket.join(p.id);
    reply(cb, { playerId: p.id });
    broadcast();
  });

  socket.on('hello', (d, cb) => {
    const p = d && players.get(d.playerId);
    if (!p) return reply(cb, { ok: false });
    socket.data.playerId = p.id;
    socket.join(p.id);
    reply(cb, { ok: true });
    socket.emit('state', playerState(p));
  });

  socket.on('bet', () => {
    const p = me();
    if (!p || p.bet || (phase !== 'lobby' && phase !== 'ended') || p.balance < settings.bet) return;
    p.balance -= settings.bet;
    pot += settings.bet;
    p.bet = settings.bet;
    broadcast();
  });

  socket.on('claim', (d, cb) => {
    const p = me();
    if (!p || phase !== 'playing' || !round.participants.has(p.id) || !d) return reply(cb, { error: true });
    const n = d.type === 'line' ? 6 : d.type === 'bingo' ? 18 : 0;
    const songs = d.songs;
    if (!n || !Array.isArray(songs) || songs.length !== n || new Set(songs).size !== n ||
        !songs.every((s) => typeof s === 'string' && round.labels.includes(s))) return reply(cb, { error: true });
    if (round.claims.some((c) => c.playerId === p.id)) return reply(cb, { error: true });
    if (d.type === 'line' && round.lineWinner) return reply(cb, { discarded: true });
    round.claims.push({ id: ++claimSeq, playerId: p.id, name: p.name, type: d.type, songs });
    reply(cb, { ok: true });
    updateMusic();
  });
});

function fullReset() {
  io.emit('reset');
  resetState();
  broadcast();
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Anfitrión: http://localhost:${PORT}`);
  console.log(`Jugadores: ${playUrl}`);
});
