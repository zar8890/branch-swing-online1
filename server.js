// Branch Swing multiplayer server. The server owns rooms, roles, votes, timers and eliminations.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 10, MAX_BABIES = 2;
const MODES = ['Shapeshifter', 'Infection', 'Survival', 'Hide and Seek', 'Classic'];
// seconds; overridable so tests can run short rounds
const T = Object.assign({ countdown: 5, shapeshifter: 120, infection: 150, survival: 150, hide: 30, seek: 150, over: 7 },
  JSON.parse(process.env.ROUND_TIMES || '{}'));
const STAMINA = { drain: 12, regen: 22, restart: 30 };
const ATTACK_RANGE = 2.3, TAG_RANGE = 1.6;

// ---------- static files ----------
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  const name = req.url.split('?')[0] === '/' ? 'index.html' : path.basename(req.url.split('?')[0]);
  fs.readFile(path.join(PUBLIC, name), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// ---------- usernames ----------
const BLOCKED = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'cock', 'pussy', 'penis', 'vagina', 'porn', 'sex', 'nigg', 'fag', 'retard', 'rape', 'nazi', 'hitler', 'slut', 'whore', 'bastard', 'asshole', 'kys', 'killyourself', 'pedo'];
const LOOKALIKE = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
function cleanName(raw) {
  const name = String(raw || '').replace(/[^A-Za-z0-9 _]/g, '').trim().slice(0, 12);
  const flat = String(raw || '').toLowerCase().split('').map(c => LOOKALIKE[c] || c).join('').replace(/[^a-z]/g, '');
  const squeezed = flat.replace(/(.)\1+/g, '$1');
  if (!name || BLOCKED.some(w => flat.includes(w) || (w.length > 3 && squeezed.includes(w)))) return 'Bird' + (100 + Math.floor(Math.random() * 900));
  return name;
}

// ---------- rooms ----------
const rooms = new Map();
let nextId = 1;
const num = (v, lo, hi, d = 0) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const vec = (a, d = [0, 1, 0]) => (Array.isArray(a) && a.length === 3 ? [num(a[0], -90, 90), num(a[1], -10, 40), num(a[2], -150, 25)] : d);
const quat = a => (Array.isArray(a) && a.length === 4 ? a.map(v => num(v, -1, 1)) : null);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const colors = c => (Array.isArray(c) ? c.slice(0, 4).map(v => num(v, 0, 0xffffff) | 0) : null);

function newCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 5 }, () => abc[Math.floor(Math.random() * abc.length)]).join('');
  while (rooms.has(code));
  return code;
}
const send = (p, msg) => { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg)); };
const all = (room, msg) => room.players.forEach(p => send(p, msg));
const list = room => [...room.players.values()];
const playing = room => room.phase === 'playing';

function roomInfo(room) {
  const votes = MODES.map(m => list(room).filter(p => p.vote === m).length);
  return {
    t: 'room', code: room.code, host: room.host, phase: room.phase, mode: room.mode, votes,
    left: Math.max(0, Math.ceil((room.ends - Date.now()) / 1000)), hiding: room.hiding > Date.now(),
    players: list(room).map(p => ({ id: p.id, name: p.name, colors: p.colors, role: p.role, out: p.out, frozen: p.frozen, vote: p.vote })),
    babies: room.babies
  };
}
// Roles are sent privately: in Shapeshifter nobody else may learn who the shapeshifter is.
function sync(room) {
  room.players.forEach(p => {
    const info = roomInfo(room);
    const secret = playing(room) && room.mode === 'Shapeshifter';
    if (secret) info.players.forEach(q => { if (q.id !== p.id) q.role = null; });
    info.you = p.id;
    send(p, info);
  });
}
const announce = (room, text) => all(room, { t: 'say', text });

function resetPlayer(p) { Object.assign(p, { role: null, out: false, frozen: false, monster: false, flying: false, stamina: 100, attackAt: 0, formAt: 0 }); }

function toLobby(room) {
  room.phase = 'lobby'; room.mode = null; room.ends = 0; room.hiding = 0;
  room.players.forEach(p => { resetPlayer(p); p.vote = null; });
  all(room, { t: 'reset' });
  sync(room);
}

function startCountdown(room) {
  const count = MODES.map(m => list(room).filter(p => p.vote === m).length);
  const best = Math.max(...count);
  const tied = MODES.filter((m, i) => count[i] === best);
  room.mode = best === 0 ? 'Classic' : tied[Math.floor(Math.random() * tied.length)];
  room.phase = 'starting'; room.ends = Date.now() + T.countdown * 1000;
  announce(room, 'Voting closed. Next mode: ' + room.mode);
  sync(room);
}

function begin(room) {
  const players = list(room);
  if (room.mode !== 'Classic' && players.length < 2) { announce(room, room.mode + ' needs at least 2 players'); return toLobby(room); }
  room.phase = 'playing';
  players.forEach(p => { resetPlayer(p); p.role = 'survivor'; });
  const chosen = players[Math.floor(Math.random() * players.length)];
  let seconds = 0;
  if (room.mode === 'Shapeshifter') { chosen.role = 'shapeshifter'; seconds = T.shapeshifter; }
  if (room.mode === 'Infection') { chosen.role = 'infected'; chosen.monster = true; seconds = T.infection; }
  if (room.mode === 'Survival') { chosen.role = 'hunter'; chosen.monster = true; seconds = T.survival; }
  if (room.mode === 'Hide and Seek') { chosen.role = 'seeker'; room.hiding = Date.now() + T.hide * 1000; seconds = T.hide + T.seek; }
  if (room.mode === 'Classic') players.forEach(p => (p.role = null));
  room.ends = seconds ? Date.now() + seconds * 1000 : 0;
  room.startedWith = players.length;
  // spread everyone around the lobby clearing so nobody starts on top of the chosen one
  players.sort(() => Math.random() - 0.5).forEach((p, i) => {
    const a = (i / players.length) * Math.PI * 2;
    p.head = [Math.sin(a) * 7, 1, -14 + Math.cos(a) * 7];
    send(p, { t: 'spawn', at: p.head, role: p.role });
  });
  sync(room);
}

function finish(room, text) {
  room.phase = 'over'; room.ends = Date.now() + T.over * 1000; room.hiding = 0;
  room.players.forEach(p => { p.monster = false; });
  announce(room, text);
  sync(room);
}

// did somebody just win?
function checkEnd(room) {
  if (!playing(room) || room.mode === 'Classic') return;
  const alive = list(room).filter(p => !p.out);
  const has = role => alive.some(p => p.role === role);
  if (room.mode === 'Shapeshifter') {
    if (!has('shapeshifter')) return finish(room, 'The Shapeshifter left. Survivors win!');
    if (!has('survivor')) return finish(room, 'The Shapeshifter wins! Every survivor evaporated.');
  }
  if (room.mode === 'Infection') {
    if (!has('infected')) return finish(room, 'The infected left. Survivors win!');
    if (!has('survivor')) return finish(room, 'Everyone is infected!');
  }
  if (room.mode === 'Survival') {
    if (!has('hunter')) return finish(room, 'The hunter left. Survivors win!');
    if (!alive.some(p => p.role === 'survivor' && !p.frozen)) return finish(room, 'Everyone is frozen. The hunter wins!');
  }
  if (room.mode === 'Hide and Seek') {
    if (!has('seeker')) return finish(room, 'The seeker left. Hiders win!');
    if (!has('survivor')) return finish(room, 'Every hider was found!');
  }
}

function timeUp(room) {
  if (room.phase === 'starting') return begin(room);
  if (room.phase === 'over') return toLobby(room);
  if (playing(room)) finish(room, room.mode === 'Hide and Seek' ? 'Time! The hiders win.' : 'Time! The survivors win.');
}

// The ONLY place a player can be eliminated.
function attack(room, p) {
  const now = Date.now();
  if (!playing(room) || room.mode !== 'Shapeshifter') return;
  if (p.role !== 'shapeshifter' || p.out || !p.monster) return;
  if (now - p.attackAt < 900 || now - p.formAt < 700) return;
  p.attackAt = now;
  all(room, { t: 'swing', id: p.id });
  const near = list(room)
    .filter(q => q !== p && !q.out && q.role === 'survivor' && q.seen && dist(p.head, q.head) <= ATTACK_RANGE)
    .sort((a, b) => dist(p.head, a.head) - dist(p.head, b.head))[0];
  if (!near) return;
  near.out = true; near.flying = false;
  all(room, { t: 'evaporate', id: near.id, at: near.head, name: near.name });
  checkEnd(room);
  sync(room);
}

// tags in the other modes never remove anyone from the round
function tags(room) {
  if (!playing(room) || room.hiding > Date.now()) return;
  const tagger = { Infection: 'infected', Survival: 'hunter', 'Hide and Seek': 'seeker' }[room.mode];
  if (!tagger) return;
  let changed = false;
  const ps = list(room).filter(p => p.seen);
  for (const a of ps) for (const b of ps) {
    if (a === b || dist(a.head, b.head) > TAG_RANGE) continue;
    if (a.role === tagger && b.role === 'survivor') {
      if (room.mode === 'Survival') { if (!b.frozen && !(b.safeUntil > Date.now())) { b.frozen = true; changed = true; announce(room, b.name + ' is frozen'); } }
      else {
        b.role = tagger; if (room.mode === 'Infection') b.monster = true; changed = true;
        announce(room, b.name + (room.mode === 'Infection' ? ' is infected' : ' was found'));
      }
    } else if (room.mode === 'Survival' && a.role === 'survivor' && !a.frozen && b.frozen) {
      b.frozen = false; b.safeUntil = Date.now() + 3000; changed = true; announce(room, a.name + ' thawed ' + b.name);
    }
  }
  if (changed) { checkEnd(room); sync(room); }
}

function mayTransform(room, p) {
  if (p.out) return false;
  if (!playing(room)) return room.phase === 'lobby';
  if (room.mode === 'Classic') return true;
  return room.mode === 'Shapeshifter' && p.role === 'shapeshifter';
}

// ---------- messages ----------
function join(ws, m, room) {
  // the same headset reconnecting replaces its old entry instead of appearing twice
  if (m.token) room.players.forEach(q => { if (q.token === m.token) { q.ws.close(); leave(q, true); } });
  if (room.players.size >= MAX_PLAYERS) return ws.send(JSON.stringify({ t: 'error', text: 'That server is full' }));
  const p = { ws, room, id: nextId++, token: String(m.token || ''), name: cleanName(m.name), colors: colors(m.colors), vote: null, head: [0, 1, 0], seen: false, last: Date.now() };
  resetPlayer(p);
  if (room.phase !== 'lobby') { p.out = true; p.role = 'waiting'; }
  room.players.set(p.id, p);
  if (!room.players.has(room.host)) room.host = p.id;
  ws.player = p;
  announce(room, p.name + ' joined');
  sync(room);
}

function leave(p, quiet) {
  const room = p.room;
  if (!room || !room.players.delete(p.id)) return;
  p.ws.player = null; p.room = null;
  if (!room.players.size) { rooms.delete(room.code); return; }
  room.babies.forEach(b => { if (b.follow === p.id) b.follow = null; });
  if (room.host === p.id) {
    room.host = room.players.keys().next().value;
    announce(room, room.players.get(room.host).name + ' is now the host');
  }
  if (!quiet) announce(room, p.name + ' left');
  checkEnd(room);
  sync(room);
}

function handle(ws, m) {
  const p = ws.player;
  if (m.t === 'create' || m.t === 'join') {
    if (p) leave(p);
    let room;
    if (m.t === 'create') {
      if (rooms.size >= 200) return;
      room = { code: newCode(), players: new Map(), host: 0, phase: 'lobby', mode: null, ends: 0, hiding: 0, babies: [] };
      rooms.set(room.code, room);
      // the server creates the babies, so there can never be more than two in a room
      for (const [x, z] of [[-2.6, 13.4], [4.6, 13.2]]) if (room.babies.length < MAX_BABIES) room.babies.push({ x, z, follow: null });
    } else {
      room = rooms.get(String(m.code || '').toUpperCase().trim());
      if (!room) return ws.send(JSON.stringify({ t: 'error', text: 'No server has that code' }));
    }
    return join(ws, m, room);
  }
  if (!p) return;
  const room = p.room;
  switch (m.t) {
    case 'leave': leave(p); send({ ws }, { t: 'left' }); break;
    case 'name': p.name = cleanName(m.name); sync(room); break;
    case 'colors': p.colors = colors(m.colors); sync(room); break;
    case 'vote':
      if (room.phase === 'lobby' && MODES.includes(m.mode)) { p.vote = m.mode; sync(room); }
      break;
    case 'start':
      if (room.phase === 'lobby' && p.id === room.host) startCountdown(room);
      break;
    case 'end':
      if (playing(room) && room.mode === 'Classic' && p.id === room.host) toLobby(room);
      break;
    case 'form': {
      const on = !!m.on;
      const allowed = mayTransform(room, p) && Date.now() - p.formAt > 1200;
      if (allowed) { p.monster = on; p.formAt = Date.now(); all(room, { t: 'form', id: p.id, on }); }
      else send(p, { t: 'formDenied', on: p.monster });
      break;
    }
    case 'attack': attack(room, p); break;
    case 'pet': {
      const b = room.babies[m.i | 0];
      if (b && !p.out) { b.follow = p.id; sync(room); }
      break;
    }
    case 's': {
      if (room.hiding > Date.now() && p.role === 'seeker') { p.flying = false; break; } // seeker waits
      if (p.frozen) break;
      p.head = vec(m.h, p.head); p.seen = true;
      p.flying = !!m.f && !p.noFly;
      p.pose = { h: p.head, a: num(m.a, -1000, 1000), q: quat(m.q), l: vec(m.l), r: vec(m.r), lq: quat(m.lq), rq: quat(m.rq), c: Array.isArray(m.c) ? m.c.slice(0, 6).map(v => num(v, 0, 1)) : null, len: num(m.len, 0.2, 0.7, 0.45), w: !!m.w };
      break;
    }
  }
}

const wss = new WebSocketServer({ server, maxPayload: 4096 });
wss.on('connection', ws => {
  ws.alive = true; ws.budget = 120;
  ws.on('pong', () => (ws.alive = true));
  ws.on('message', data => {
    if (--ws.budget < 0) return; // ignore floods
    let m; try { m = JSON.parse(data); } catch (_) { return; }
    if (m && typeof m.t === 'string') handle(ws, m);
  });
  ws.on('close', () => ws.player && leave(ws.player));
  ws.on('error', () => {});
});
setInterval(() => wss.clients.forEach(ws => (ws.budget = 120)), 1000);
setInterval(() => wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); }), 5000);

// ---------- game tick, 15 times a second ----------
let last = Date.now();
setInterval(() => {
  const now = Date.now(), dt = (now - last) / 1000; last = now;
  rooms.forEach(room => {
    if (room.ends && now >= room.ends) { room.ends = 0; timeUp(room); }
    if (room.hiding && now >= room.hiding) { room.hiding = 0; announce(room, 'Ready or not, here comes the seeker!'); sync(room); }
    // stamina is counted here as well, so a modified game cannot fly forever
    room.players.forEach(p => {
      p.stamina = Math.min(100, Math.max(0, p.stamina + (p.flying ? -STAMINA.drain : STAMINA.regen) * dt));
      if (p.stamina <= 0 && !p.noFly) { p.noFly = true; p.flying = false; send(p, { t: 'tired' }); }
      if (p.noFly && p.stamina >= STAMINA.restart) p.noFly = false;
    });
    tags(room);
    // eliminated players are not broadcast, so spectators cannot affect or reveal anything
    const poses = list(room).filter(p => !p.out && p.pose).map(p => ({ id: p.id, ...p.pose, m: p.monster, f: p.flying }));
    const left = Math.max(0, Math.ceil((room.ends - now) / 1000));
    room.players.forEach(p => send(p, { t: 'p', left, stamina: Math.round(p.stamina), list: poses.filter(q => q.id !== p.id) }));
  });
}, 66);

server.listen(PORT, () => console.log('Branch Swing server on http://localhost:' + PORT));
