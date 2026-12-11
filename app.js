// =====================================================================
//  PRONO MISS — application (Firebase + GitHub Pages, sans compilation)
// =====================================================================
import { connect, ST, authMessage } from './fb.js';

const CFG = window.PRONO_CONFIG;
const CANDS = window.PRONO_CANDIDATES;
const C = Object.fromEntries(CANDS.map((c) => [c.id, c]));
const NEED = { 1: 1, 2: 12, 3: 5, 4: 3 };
const ROUND_TITLE = { 1: 'Qui va gagner Miss France ?', 2: 'Demi-finalistes', 3: 'Finalistes', 4: 'Podium' };
const PODIUM_LABEL = ['Miss France', '1re dauphine', '2e dauphine'];
const DEV = CFG.FIREBASE === 'DEV';
const fmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const app = document.getElementById('app');

// ---------------------------------------------------------------- utilitaires
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const miss = (c) => `Miss ${c.region}`;
const ini = (c) => c.region.split(/[\s-]+/).filter((w) => !/^(de|la|et|du|d'.*)$/i.test(w)).map((w) => w[0]).join('').slice(0, 3).toUpperCase()
  || c.region.slice(0, 2).toUpperCase();
const num = (x) => Number(x || 0);
const pts = (x) => fmt.format(Math.round(num(x) * 100) / 100);
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const rid20 = () => Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
const shuffle = (a) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };

// Photos : 1) ajoutées dans l'appli (Firestore)  2) fichier photos/xxx.jpg  3) monogramme
const PH = {};
const badPhotos = new Set(), okPhotos = new Set();
window.__pmBad = (img) => { badPhotos.add(img.getAttribute('src')); img.remove(); };
CANDS.forEach((c) => [c.photo, c.defiPhoto].filter(Boolean).forEach((src) => {
  const im = new Image(); im.onload = () => okPhotos.add(src); im.onerror = () => badPhotos.add(src); im.src = src;
}));
const srcOf = (c, face) => (face && c.defiPhoto && okPhotos.has(c.defiPhoto) ? c.defiPhoto : PH[c.id] || (badPhotos.has(c.photo) ? null : c.photo));
const hasPhoto = (c) => !!PH[c.id] || okPhotos.has(c.photo) || okPhotos.has(c.defiPhoto);
function photo(c, cls = '') {
  let src = srcOf(c, cls.includes('face'));
  if (cls.includes('face') && src === c.defiPhoto) cls = cls.replace('face', '');
  const img = src ? `<img src="${esc(src)}" alt="${esc(miss(c))}" loading="lazy" onerror="__pmBad(this)">` : '';
  return `<div class="ph ${cls}"><div class="mono">${esc(ini(c))}</div>${img}</div>`;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3400);
}
class Oops extends Error {}
function errText(e) {
  if (e instanceof Oops) return e.message;
  const a = authMessage(e); if (a) return a;
  const m = String(e?.code || e?.message || e);
  if (/permission/i.test(m)) return 'Action refusée (le salon a peut-être changé d’étape).';
  if (/network|offline|unavailable|fetch/i.test(m)) return 'Connexion perdue, réessaie.';
  return 'Oups : ' + m.slice(0, 120);
}

// ---------------------------------------------------------------- données en direct
let fb, user = null, offset = 0;
const D = {};                       // dernières données reçues, par clé d'écoute
const L = new Map();                // écoutes actives
const errAt = {};
const now = () => Date.now() + offset;
const T = (x) => (typeof x === 'number' ? x : x ? new Date(x).getTime() : 0);

function sync() {
  const need = new Set();
  const want = (key, path, opts = {}) => {
    need.add(key);
    if (L.has(key) || (errAt[key] && Date.now() - errAt[key] < 3000)) return;
    const un = fb.listen(path, opts, (d) => { D[key] = d; changed(); }, () => {
      errAt[key] = Date.now(); L.delete(key); delete D[key]; changed();
    });
    L.set(key, un);
  };
  if (user) {
    want('user', `users/${user.uid}`);
    want('photos', 'photos', { coll: true });
    const rid = D.user?.roomId;
    if (rid) {
      const K = (k) => `${rid}:${k}`;
      want(K('room'), `rooms/${rid}`);
      want(K('members'), `rooms/${rid}/members`, { coll: true });
      const r = D[K('room')];
      if (r) {
        for (let n = 1; n <= 4; n++) {
          want(K('done' + n), `rooms/${rid}/rounds/${n}/done`, { coll: true });
          want(K('myvote' + n), `rooms/${rid}/rounds/${n}/votes/${user.uid}`);
          if (r.rounds[n].status === 'revealed') want(K('votes' + n), `rooms/${rid}/rounds/${n}/votes`, { coll: true });
        }
        want(K('stars'), `rooms/${rid}/stars/${user.uid}`);
        for (const [slot, ch] of Object.entries(r.ch || {})) {
          if (!ch || ch.status !== 'running') continue;
          want(K('run' + slot + ch.run), `rooms/${rid}/runs/${ch.run}`);
          want(K(`myans${slot}_${ch.run}`), `rooms/${rid}/runs/${ch.run}/answers`, { coll: true, whereUid: user.uid });
          if (now() >= ch.startAt + 45000 + 300) {
            want(K(`ans${slot}_${ch.run}`), `rooms/${rid}/runs/${ch.run}/answers`, { coll: true });
            want(K(`key${slot}_${ch.run}`), `rooms/${rid}/keys/${ch.run}`);
          }
        }
      }
    }
  }
  for (const [k, un] of L) if (!need.has(k)) { un(); L.delete(k); delete D[k]; }
}

let changeQueued = false;
function changed() {
  if (changeQueued) return;
  changeQueued = true;
  queueMicrotask(() => {
    changeQueued = false;
    Object.keys(PH).forEach((k) => delete PH[k]);
    (D.photos || []).forEach((p) => { if (p.data) PH[p.id] = p.data; });
    sync();
    build();
  });
}

// ---------------------------------------------------------------- état du jeu
let S = null, lastSig = '';
const ui = {
  auth: 'login', email: '', drafts: {}, editing: {}, res: {}, search: '', ans: {}, armed: null,
  sheet: null, ceremony: false, busy: false, createOpen: false,
};
const R = () => S?.room;
const isChef = () => R() && R().chef_id === S.me.id;
const round = (n) => S.rounds[n - 1];
const member = (id) => S.members.find((m) => m.id === id);
const chefName = () => member(R().chef_id)?.pseudo || 'le chef';
const roundText = (n) => (R().texts && R().texts[n]) || CFG.ROUND_TEXTS[n];
const isAdmin = () => (CFG.ADMIN_EMAILS || []).map((e) => e.toLowerCase()).includes(String(user?.email || '').toLowerCase());

function build() {
  if (!user) { S = null; return render(); }
  const u = D.user;
  S = { me: { id: user.uid, email: user.email, pseudo: u?.pseudo || null }, loaded: 'user' in D, room: null };
  const g = (k) => D[`${u?.roomId}:${k}`];
  const r = g('room');
  if (u?.roomId && r && g('members')) {
    const members = [...g('members')].sort((a, b) => T(a.joinedAt) - T(b.joinedAt))
      .map((m) => ({ id: m.id, pseudo: m.pseudo || 'Joueur', is_bot: !!m.isBot }));
    const ids = new Set(members.map((m) => m.id));
    S.room = { id: u.roomId, code: r.code, name: r.name, is_test: !!r.isTest, chef_id: r.chefId, stage: r.stage,
      round_n: r.roundN, reveal_at: r.revealAt, texts: r.texts || {}, raw: r };
    S.members = members;
    S.rounds = [1, 2, 3, 4].map((n) => {
      const rr = r.rounds[n];
      const done = (g('done' + n) || []).filter((d) => d.ep === rr.ep && ids.has(d.id)).sort((a, b) => T(a.at) - T(b.at));
      const my = g('myvote' + n);
      return {
        n, status: rr.status, ep: rr.ep, closed_at: rr.closedAt, result: rr.status === 'revealed' ? rr.result : null,
        validated: done.map((d) => d.id), done,
        my_vote: my && my.ep === rr.ep ? { picks: my.picks, validated_at: my.at } : null,
        all_votes: rr.status === 'revealed'
          ? (g('votes' + n) || []).filter((v) => v.ep === rr.ep && ids.has(v.id)).map((v) => ({ id: v.id, picks: v.picks, validated_at: v.at })) : null,
      };
    });
    S.stars = { ...(g('stars')?.s || {}) };
    S.challenges = Object.entries(r.ch || {}).filter(([, c]) => c).map(([slot, c]) => {
      const run = g('run' + slot + c.run);
      const key = g(`key${slot}_${c.run}`), all = g(`ans${slot}_${c.run}`);
      const mine = {}; (g(`myans${slot}_${c.run}`) || []).forEach((a) => { mine[a.q] = a.a; });
      const questions = run?.questions?.map((q, i) => ({ ...q, a: key?.a?.[i] }));
      return { slot: +slot, status: c.status, run: c.run, started_at: c.startAt, questions,
        ended: c.status === 'running' && now() >= c.startAt + 45000 && !!key && !!all, my_answers: mine, answers: all || [], key: key?.a };
    });
    // scores (précision complète, arrondi à l'affichage)
    const sc = Object.fromEntries(members.map((m) => [m.id, { id: m.id, prono: 0, speed: 0, defi: 0 }]));
    for (const rd of S.rounds) {
      if (['closed', 'revealed'].includes(rd.status)) speedOf(rd.done).forEach((v, id) => { sc[id].speed += v; });
      if (rd.status === 'revealed') rd.all_votes.forEach((v) => { sc[v.id].prono += pronoPoints(rd.n, v.picks, rd.result || []); });
    }
    for (const ch of S.challenges) if (ch.ended) ch.answers.forEach((a) => { if (sc[a.uid] && a.a === ch.key[a.q]) sc[a.uid].defi += 1; });
    S.scores = Object.values(sc);
  }
  const sig = JSON.stringify(S) + Object.keys(PH).length;
  if (sig !== lastSig) { lastSig = sig; render(); }
  maybeAutoJoin();
}
function speedOf(done) {
  const N = done.length, out = new Map();
  done.forEach((d) => {
    const rank = done.filter((o) => T(o.at) < T(d.at)).length + 1;
    out.set(d.id, (N - rank + 1) / N);
  });
  return out;
}
function pronoPoints(n, picks, res) {
  if (n === 1) return picks[0] === res[0] ? 4 : 0;
  if (n === 4) return picks.reduce((s, x, i) => s + (x === res[i] ? 1 : res.includes(x) ? 0.25 : 0), 0);
  return picks.filter((x) => res.includes(x)).length;
}
let autoJoining = false;
function maybeAutoJoin() {
  const pending = localStorage.getItem('pm_join');
  if (!pending || !S?.me.pseudo || !S.loaded || autoJoining) return;
  if (D.user?.roomId && !S.room) return; // salon en cours de chargement
  localStorage.removeItem('pm_join');
  if (S.room && S.room.code === pending) return;
  if (S.room && !S.room.is_test) return toast(`Tu es déjà dans le salon ${S.room.code}. Quitte-le pour rejoindre ${pending}.`);
  autoJoining = true;
  act.join({ code: pending }).finally(() => { autoJoining = false; });
}

// ---------------------------------------------------------------- écritures
const roomPath = () => `rooms/${R().id}`;
const commit = (ops) => fb.commit(ops);
async function run(fn) {
  if (ui.busy) return;
  ui.busy = true;
  try { await fn(); } catch (e) { console.warn(e); toast(errText(e)); } finally { ui.busy = false; render(); }
}
async function serverClock() {
  try {
    const t0 = Date.now();
    await commit([{ op: 'set', path: `users/${user.uid}`, data: { ping: ST }, merge: true }]);
    const u = await fb.get(`users/${user.uid}`);
    const t1 = Date.now();
    if (u?.ping) offset = u.ping - (t0 + t1) / 2;
  } catch (e) { console.warn('horloge', e); }
}

async function leaveOps({ allowReal }) {
  // Quitte le salon actuel. Un salon d'essai est quitté automatiquement.
  const r = S.room;
  if (!r) return D.user?.roomId ? [{ op: 'set', path: `users/${user.uid}`, data: { roomId: null }, merge: true }] : [];
  if (!r.is_test && !allowReal) throw new Oops('Tu es déjà dans un salon. Quitte-le (menu ≡) avant d’en rejoindre un autre.');
  const ops = [];
  if (isChef()) {
    const others = S.members.filter((m) => !m.is_bot && m.id !== S.me.id);
    if (others.length) {
      if (!r.is_test) throw new Oops('Passe la main à un autre membre avant de quitter le salon.');
      ops.push({ op: 'update', path: `rooms/${r.id}`, data: { chefId: others[0].id } });
    } else {
      ops.push({ op: 'delete', path: `codes/${r.code}` }, { op: 'delete', path: `rooms/${r.id}` });
    }
  }
  ops.push({ op: 'delete', path: `rooms/${r.id}/members/${S.me.id}` });
  ops.push({ op: 'set', path: `users/${user.uid}`, data: { roomId: null }, merge: true });
  return ops;
}
function freshRounds() {
  return Object.fromEntries([1, 2, 3, 4].map((n) => [n, { status: 'pending', ep: 0, result: null, closedAt: null }]));
}
function pool(n) {
  if (n === 3) return S.room.raw.rounds[2].result || [];
  if (n === 4) return S.room.raw.rounds[3].result || [];
  return CANDS.map((c) => c.id);
}
function checkPicks(n, picks) {
  if (picks.length !== NEED[n] || new Set(picks).size !== picks.length) throw new Oops('Sélection incomplète.');
  if (!picks.every((x) => pool(n).includes(x))) throw new Oops('Une Miss n’est plus en course.');
}

// ---------------------------------------------------------------- rendu
let lastKey = '', lastHtml = '', pendingRender = false;
function render() {
  const a = document.activeElement;
  if (a && app.contains(a) && /INPUT|TEXTAREA/.test(a.tagName) && a.id !== 'q' && a.type !== 'file') { pendingRender = true; return; }
  pendingRender = false;
  const v = view();
  const key = v.key || '';
  const y = window.scrollY;
  const sheetEl = document.querySelector('.sheet');
  const sheetY = sheetEl ? sheetEl.scrollTop : 0;
  const hadSearch = a && a.id === 'q';
  const html = v.main
    + (v.dock ? `<div class="dock"><div class="inner">${v.dock}</div></div>` : '')
    + (v.fab ? `<button class="fab ${v.dock && v.dock.includes('chefbar') ? 'high' : ''}" data-act="sheet" data-s="gallery">★ Photos et étoiles</button>` : '')
    + sheet();
  if (html === lastHtml) return;   // rien n'a changé : on ne touche pas l'écran
  lastHtml = html;
  app.innerHTML = html;
  window.scrollTo(0, key === lastKey ? y : 0);
  lastKey = key;
  const sh = document.querySelector('.sheet'); if (sh) sh.scrollTop = sheetY;
  if (hadSearch) { const q = document.getElementById('q'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
}
app.addEventListener('focusout', () => setTimeout(() => { if (pendingRender) render(); }, 50));

const curChallenge = () => S.challenges.find((c) => c.slot === R().round_n);
function phaseKey() {
  if (!S?.room) return 'none';
  const r = R(), t = now();
  let k = r.stage + r.round_n;
  if (r.stage === 'awaiting_result') k += t < T(round(r.round_n).closed_at) + 10000 ? 'cd' : 'imm';
  if (r.stage === 'reveal') k += t < T(r.reveal_at) ? 'wait' : 'show';
  if (r.stage === 'challenge') {
    const ch = curChallenge();
    if (ch) { const e = t - ch.started_at; k += e < 0 ? 'pre' : e < 45000 ? 'q' + Math.floor(e / 15000) : 'end' + ch.ended; }
  }
  return k;
}
let lastPhase = '', lastSync = 0;
setInterval(() => {
  document.querySelectorAll('[data-cd]').forEach((el) => { el.innerHTML = countdownText(T(el.dataset.cd), el.dataset.f); });
  if (fb && Date.now() - lastSync > 1000) { lastSync = Date.now(); sync(); if (S?.room) build(); }
  if (!S) return;
  const p = phaseKey();
  if (p !== lastPhase) { lastPhase = p; render(); }
}, 200);

function countdownText(target, f) {
  const ms = Math.max(0, target - now());
  const s = Math.ceil(ms / 1000);
  if (f === 'sec') return String(s);
  if (f === 'mini') {
    if (ms <= 0) return "L'émission a commencé";
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return `Émission dans ${d ? d + ' j ' : ''}${h} h ${String(m).padStart(2, '0')}`;
  }
  if (ms <= 0) return '<div><b>C’est</b><span>parti</span></div>';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const cell = (v, l) => `<div><b>${String(v).padStart(2, '0')}</b><span>${l}</span></div>`;
  return (d ? cell(d, 'jours') : '') + cell(h, 'heures') + cell(m, 'min') + cell(sec, 's');
}
const showCountdown = () => `
  <div class="countdown">
    <div class="kicker">Miss France 2027</div>
    <div class="when">Samedi 12 décembre · 21 h 10 · TF1</div>
    <div class="cd" data-cd="${CFG.SHOW_START}">${countdownText(T(CFG.SHOW_START))}</div>
  </div>`;

function view() {
  if (!fb) return { main: '<div class="boot">Prono Miss</div>' };
  if (!user) return vAuth();
  if (!S?.loaded) return { main: '<div class="boot">Prono Miss</div>' };
  if (!S.me.pseudo) return vPseudo();
  if (!S.room) return D.user?.roomId && !errAt[`${D.user.roomId}:room`] ? { main: '<div class="boot">Prono Miss</div>' } : vHome();
  if (ui.ceremony && round(4).status === 'revealed') return vCeremony();
  const r = R();
  switch (r.stage) {
    case 'lobby': return vLobby();
    case 'open': return vVote(r.round_n);
    case 'r1_locked': return vLocked();
    case 'awaiting_result': return isChef() ? vEntry(r.round_n) : vPink(T(round(r.round_n).closed_at) + 10000, true);
    case 'reveal': return now() < T(r.reveal_at) ? vPink(T(r.reveal_at), false) : vReveal(r.round_n);
    case 'challenge': return vChallenge();
    case 'ready': return vReady();
  }
  return { main: '' };
}

// ---------------------------------------------------------------- compte
function vAuth() {
  const up = ui.auth === 'signup';
  return { key: 'auth' + ui.auth, main: `
    <div class="hero-home">
      <div class="kicker">Jeu de pronos entre amis</div>
      <h1 class="display">Prono <em>Miss</em></h1>
    </div>
    ${showCountdown()}
    <div class="row" style="background:var(--blush);border-radius:999px;padding:4px">
      <button class="btn sm ${up ? 'soft' : ''}" style="flex:1" data-act="authMode" data-m="login">J’ai un compte</button>
      <button class="btn sm ${up ? '' : 'soft'}" style="flex:1" data-act="authMode" data-m="signup">Créer un compte</button>
    </div>
    <label class="lbl" for="email">E-mail</label>
    <input class="field" id="email" type="email" inputmode="email" autocomplete="email" placeholder="prenom@exemple.fr" value="${esc(ui.email)}">
    <label class="lbl" for="pw">Mot de passe${up ? ' (6 caractères minimum)' : ''}</label>
    <input class="field" id="pw" type="password" autocomplete="${up ? 'new-password' : 'current-password'}">
    ${up ? `<label class="lbl" for="pseudo">Ton pseudo</label><input class="field" id="pseudo" maxlength="24" placeholder="Ex. Clémence">` : ''}
    <button class="btn mt" data-act="${up ? 'signUp' : 'signIn'}" ${ui.busy ? 'disabled' : ''}>${up ? 'Créer mon compte' : 'Me connecter'}</button>
    ${up ? '<p class="small">Ton e-mail reste privé : les autres ne voient que ton pseudo.</p>' : '<p class="small center mt"><button class="link" data-act="reset">Mot de passe oublié ?</button></p>'}
    ${foot()}` };
}
function vPseudo() {
  return { key: 'pseudo', main: `
    <div class="hero-home"><div class="kicker">Bienvenue</div><h2 class="title">Ton pseudo</h2></div>
    <p class="lead">C’est le nom que verront les autres joueurs.</p>
    <input class="field" id="pseudo" maxlength="24" autocomplete="nickname" placeholder="Ex. Clémence">
    <button class="btn mt" data-act="savePseudo">C’est parti</button>` };
}
function vHome() {
  return { key: 'home', main: `
    <div class="top"><div class="name">Prono <span class="monoglyph">Miss</span></div><button class="iconbtn" data-act="sheet" data-s="account" aria-label="Compte">≡</button></div>
    <div class="kicker">Bonsoir ${esc(S.me.pseudo)}</div>
    ${showCountdown()}
    <label class="lbl" for="join">Rejoindre un salon</label>
    <div class="row"><input class="field code" id="join" maxlength="5" autocapitalize="characters" placeholder="CODE"><button class="btn" style="flex:.55" data-act="join">Entrer</button></div>
    <div class="mt2">
      ${ui.createOpen ? `
        <label class="lbl" for="rname">Nom du salon</label>
        <input class="field" id="rname" maxlength="30" placeholder="Ex. Les copines du samedi">
        <button class="btn mt" data-act="create">Créer et devenir chef</button>
        <button class="btn soft mt" data-act="createTest">Créer un salon d’essai</button>
        <p class="small">Le salon d’essai sert à tester toute la soirée avec des résultats fictifs et des joueuses fictives. Il reste séparé des vrais salons.</p>`
      : `<button class="btn line" data-act="openCreate">Créer un salon</button>`}
    </div>
    ${foot()}` };
}
const foot = () => `<div class="foot">Jeu de pronostics non officiel, entre amis.<br>Sans lien avec TF1 ni la société Miss France.</div>`;

// ---------------------------------------------------------------- en-tête & classements
function top() {
  const r = R();
  return `<div class="top">
    <div class="name">${esc(r.name)}</div>
    ${r.is_test ? '<span class="chip test">ESSAI</span>' : ''}
    ${isChef() ? '<span class="chip chefc">Chef</span>' : ''}
    <span class="chip">${esc(r.code)}</span>
    <button class="iconbtn" data-act="sheet" data-s="menu" aria-label="Menu">≡</button>
  </div>`;
}
function totals() {
  return S.members.map((m) => {
    const s = S.scores.find((x) => x.id === m.id) || {};
    const p = num(s.prono), sp = num(s.speed), d = num(s.defi);
    return { id: m.id, pseudo: m.pseudo, prono: p, speed: sp, defi: d, total: p + sp + d };
  });
}
function ranked(arr, val, tie) {
  const s = [...arr].sort((a, b) => (val(b) - val(a)) || (tie ? tie(b) - tie(a) : 0));
  const out = [];
  s.forEach((x, i) => {
    const p = out[i - 1];
    const same = p && Math.abs(val(p.x) - val(x)) < 1e-9 && (!tie || Math.abs(tie(p.x) - tie(x)) < 1e-9);
    out.push({ x, rank: same ? p.rank : i + 1 });
  });
  return out;
}
const generalRanking = () => ranked(totals(), (t) => t.total, (t) => t.prono);
function rankingList(title = 'Classement général provisoire') {
  return `<h3 class="title" style="font-size:26px">${title}</h3>
  <div class="list">${generalRanking().map(({ x, rank }) => `
    <div class="li ${x.id === S.me.id ? 'me' : ''}"><div class="rk">${rank}</div>
      <div class="who">${esc(x.pseudo)}<div class="sub">pronos ${pts(x.prono)} · rapidité ${pts(x.speed)} · défis ${pts(x.defi)}</div></div>
      <div class="pts">${pts(x.total)}</div></div>`).join('')}</div>`;
}
function undoLabel() {
  const r = R(), n = r.round_n;
  switch (r.stage) {
    case 'open': return `Annuler le lancement de la manche ${n}`;
    case 'r1_locked': case 'awaiting_result': return `Rouvrir les pronos de la manche ${n}`;
    case 'reveal': return `Corriger le résultat de la manche ${n}`;
    case 'challenge': return 'Annuler le défi';
    case 'ready': return 'Revenir au choix du défi';
  }
  return null;
}
function chefbar(inner, label = 'Commandes du chef') {
  if (!isChef()) return '';
  const u = undoLabel();
  return `<div class="chefbar"><div class="lab"><span>${label}</span>${u ? '<button class="undo" data-act="undo">↩ Revenir en arrière</button>' : ''}</div>${inner}</div>`;
}

// ---------------------------------------------------------------- lobby
function vLobby() {
  return { key: 'lobby', fab: true, main: `${top()}
    <div class="kicker">Salon</div>
    <h2 class="title">On attend tout le monde</h2>
    <p class="lead">Partage le code <b>${esc(R().code)}</b> ou le lien d’invitation.</p>
    <button class="btn soft" data-act="share">Inviter des amis</button>
    <div class="mt cd-mini center" data-cd="${CFG.SHOW_START}" data-f="mini">${countdownText(T(CFG.SHOW_START), 'mini')}</div>
    <h3 class="title mt" style="font-size:24px">${plural(S.members.length, 'joueur')}</h3>
    <div class="list members">${S.members.map((m) => `<div class="li"><div class="who">${esc(m.pseudo)}</div>${m.id === R().chef_id ? '<span class="chip chefc">Chef</span>' : ''}</div>`).join('')}</div>`,
    dock: isChef()
      ? chefbar(`<button class="btn chef" data-act="openRound" data-n="1">Lancer la manche 1</button>`)
      : `<div class="validated" style="background:var(--blush);color:var(--ink)">${esc(chefName())} lancera la manche 1</div>` };
}

// ---------------------------------------------------------------- manches
const matches = (c) => { const q = norm(ui.search.trim()); return !q || norm(miss(c)).includes(q); };
function togglePick(list, id, n) {
  const i = list.indexOf(id);
  if (n === 1) return i >= 0 ? [] : [id];
  if (i >= 0) return list.filter((x) => x !== id);
  if (list.length >= NEED[n]) { toast(n === 4 ? 'Podium complet : touche une Miss pour la retirer.' : `Déjà ${NEED[n]} sélectionnées.`); return list; }
  return [...list, id];
}
function starsRow(cid, editable) {
  const v = S.stars[cid] || 0;
  if (!editable && !v) return '';
  return `<div class="stars ${editable ? '' : 'ro'}">${[1, 2, 3, 4, 5].map((k) =>
    `<button data-act="star" data-id="${cid}" data-v="${k}" class="${k <= v ? 'on' : ''}" aria-label="${k} étoile${k > 1 ? 's' : ''}">★</button>`).join('')}</div>`;
}
const starsEditable = () => !['closed', 'revealed'].includes(round(1).status);

function pickGrid(n, picks, act, interactive, withStars) {
  const ids = pool(n).filter((id) => matches(C[id]));
  if (!ids.length) return '<p class="small center">Aucune Miss ne correspond.</p>';
  return ids.map((id) => {
    const c = C[id], i = picks.indexOf(id), sel = i >= 0;
    const badge = sel ? (n === 4 ? `<div class="badge">${i + 1}</div>` : '<div class="badge check"></div>') : '';
    return `<div class="miss ${sel ? 'sel' : ''} ${!interactive && !sel ? 'dim' : ''}">
      <button style="display:block;width:100%" ${interactive ? `data-act="${act}" data-id="${id}"` : 'disabled'} aria-pressed="${sel}">${photo(c)}${badge}</button>
      <div class="nm">${esc(miss(c))}</div>
      ${withStars ? starsRow(id, starsEditable()) : ''}</div>`;
  }).join('');
}
const counterText = (n, k) => n === 4
  ? `<span><span class="n">${k}</span> sur 3 places</span>`
  : `<span><span class="n">${k}</span> sur ${NEED[n]} sélectionnée${NEED[n] > 1 ? 's' : ''}</span>`;

function vVote(n) {
  const rd = round(n), mine = rd.my_vote;
  const editing = !mine || ui.editing[n];
  if (editing && !ui.drafts[n]) ui.drafts[n] = mine ? [...mine.picks] : [];
  const picks = editing ? ui.drafts[n] : mine.picks;
  const done = picks.length === NEED[n];
  const count = rd.validated.length, total = S.members.length;
  const search = n <= 2 ? `<div class="search"><input class="field" id="q" type="search" placeholder="Chercher une région" value="${esc(ui.search)}" autocomplete="off"></div>` : '';
  const voteDock = editing
    ? `<button class="btn" data-act="validate" data-n="${n}" ${done ? '' : 'disabled'}>${mine ? 'Revalider mon prono' : 'Valider mon prono'}</button>`
    : `<div class="row"><div class="validated">✓ Prono validé</div><button class="btn soft" style="flex:.6" data-act="edit" data-n="${n}">Modifier</button></div>`;
  return { key: 'vote' + n, fab: n !== 1, main: `${top()}
    <div class="kicker">Manche ${n} sur 4</div>
    <h2 class="title">${ROUND_TITLE[n]}</h2>
    <div class="instr">${esc(roundText(n))}</div>
    ${search}
    <div class="counter">${counterText(n, picks.length)}<span class="small">${count}/${total} ont validé</span></div>
    ${!editing ? '<p class="small center">Tu peux modifier ton prono tant que le chef n’a pas fermé les votes.</p>' : ''}
    <div class="grid ${n >= 3 ? '' : 'three'}" id="grid">${pickGrid(n, picks, 'pick', editing, n === 1)}</div>`,
    dock: voteDock + chefbar(`<button class="btn chef ${ui.armed === 'close' ? 'armed' : ''}" data-act="closeRound" data-n="${n}">${ui.armed === 'close' ? 'Confirmer : fermer maintenant' : `Fermer les pronos · ${count}/${total}`}</button>`) };
}

function vLocked() {
  const mine = round(1).my_vote;
  return { key: 'locked', fab: true, main: `${top()}
    <div class="kicker">Manche 1 · verrouillée</div>
    <h2 class="title">Pronos enregistrés</h2>
    <div class="card center">
      <p class="lead" style="margin:0">Les points de la manche 1 seront révélés <b>au sacre</b>, à la fin de la soirée.</p>
      ${mine ? `<div style="max-width:150px;margin:16px auto 0">${photo(C[mine.picks[0]])}<div class="nm" style="margin-top:8px"><b>Ta gagnante :</b> ${esc(miss(C[mine.picks[0]]))}</div></div>` : '<p class="small">Tu n’as pas joué cette manche.</p>'}
    </div>
    <div class="mt2">${rankingList()}</div>`,
    dock: chefbar(challengeButtons(), 'Avant la manche 2') };
}
const challengeButtons = () => `<div class="row"><button class="btn chef" data-act="startChallenge">Lancer le défi</button><button class="btn chef alt" data-act="skipChallenge">Passer le défi</button></div>`;

// ---------------------------------------------------------------- écran rose « Résultat »
function vPink(target, imminentAfter) {
  const left = target - now();
  const sparkles = Array.from({ length: 16 }, (_, i) => `<i class="sparkle" style="left:${(i * 37) % 100}%;top:${(i * 53) % 100}%;animation-delay:${(i % 7) * 0.4}s"></i>`).join('');
  const body = left > 0
    ? `<div class="num tick" data-cd="${new Date(target).toISOString()}" data-f="sec">${Math.ceil(left / 1000)}</div>`
    : imminentAfter ? `<div class="big" style="font-size:44px">Résultat imminent</div><div class="dots"><span></span><span></span><span></span></div>` : '';
  return { key: 'pink', main: `<div class="pink">${sparkles}
    <div class="kicker">Manche ${R().round_n} · ${ROUND_TITLE[R().round_n]}</div>
    <div class="big">Résultat</div>${body}</div>` };
}

// ---------------------------------------------------------------- saisie du chef
function vEntry(n) {
  const draft = ui.res[n] || (ui.res[n] = []);
  const done = draft.length === NEED[n];
  return { key: 'entry' + n, main: `${top()}
    <div class="kicker" style="color:var(--chef-ink)">Saisie du résultat · manche ${n}</div>
    <h2 class="title">${n === 4 ? 'Le vrai podium' : n === 2 ? 'Les 12 demi-finalistes' : 'Les 5 finalistes'}</h2>
    <p class="small">${n === 4 ? 'Touche Miss France, puis la 1re et la 2e dauphine.' : 'Touche les Miss annoncées à la télé.'} Les joueurs voient l’écran « Résultat ».</p>
    <div class="search"><input class="field" id="q" type="search" placeholder="Chercher une région" value="${esc(ui.search)}" autocomplete="off"></div>
    <div class="counter" style="background:var(--chef-bg)">${counterText(n, draft.length)}${draft.length ? '<button class="btn sm chef alt" data-act="clearRes">Effacer</button>' : ''}</div>
    <div class="grid ${n >= 3 ? '' : 'three'}" id="grid">${pickGrid(n, draft, 'resPick', true, false)}</div>`,
    dock: chefbar(`<button class="btn chef" data-act="setResult" data-n="${n}" ${done ? '' : 'disabled'}>OK · révéler le résultat</button>
      ${R().is_test ? '<button class="btn chef alt" data-act="fakeResult">Résultat fictif au hasard</button>' : ''}`, `Résultat · ${draft.length}/${NEED[n]}`) };
}

// ---------------------------------------------------------------- points d'une manche
function roundPoints(n) {
  const rd = round(n), out = {};
  S.members.forEach((m) => { out[m.id] = { prono: 0, speed: 0 }; });
  speedOf(rd.done).forEach((v, id) => { out[id].speed = v; });
  (rd.all_votes || []).forEach((v) => { out[v.id].prono = pronoPoints(n, v.picks, rd.result || []); });
  return out;
}

// ---------------------------------------------------------------- révélation
function vReveal(n) {
  const r = R(), rd = round(n), res = rd.result || [];
  const e = (now() - T(r.reveal_at)) / 1000;
  const d = (s) => `animation-delay:${(s - e).toFixed(2)}s`;
  const myPicks = rd.my_vote?.picks || [];
  let show, scoresAt;
  if (n === 4) {
    const q = C[res[0]];
    const conf = e < 14 ? `<div class="confetti">${Array.from({ length: 70 }, (_, i) => {
      const colors = ['#e2a9b3', '#f2d5da', '#ffffff', '#b5677a', '#141414', '#f7e3c4'];
      return `<i style="left:${(i * 13.7) % 100}%;background:${colors[i % colors.length]};animation-duration:${3 + (i % 5) * 0.5}s;${d(5.6 + (i % 10) * 0.12)}"></i>`;
    }).join('')}</div>` : '';
    const place = (k, at) => `<div class="place pop" style="${d(at)}"><div class="rank">${PODIUM_LABEL[k]}</div>${photo(C[res[k]])}
      <div class="nm" style="margin-top:6px">${esc(miss(C[res[k]]))}</div>${myPicks[k] === res[k] ? '<span class="mine-tag">✓ bien placée</span>' : myPicks.includes(res[k]) ? '<span class="mine-tag" style="color:var(--rose-deep)">sur ton podium</span>' : ''}</div>`;
    const r1 = round(1).my_vote?.picks[0];
    show = `${conf}<div class="reveal">
      <div class="kicker fade" style="${d(0)}">Le sacre</div>
      <h2 class="display fade" style="font-size:40px;${d(0.2)}">Miss France <em>2027</em></h2>
      <div class="podium">${place(1, 2.6)}<div></div>${place(2, 1)}</div>
      <div class="queen pop" style="${d(5.4)}"><div class="halo"></div><div class="crown">♛</div>${photo(q)}</div>
      <div class="queen-name fade" style="${d(6)}">${esc(miss(q))}</div>
      <div class="card fade mt" style="${d(8)}">
        <div class="kicker">Ton prono de la manche 1</div>
        <p class="lead" style="margin:6px 0 0">${r1 ? `${esc(miss(C[r1]))} ${r1 === res[0] ? '<b style="color:var(--ok)">✓ +4 points</b>' : '· 0 point'}` : 'Pas de prono'}</p>
      </div></div>`;
    scoresAt = 9;
  } else {
    show = `<div class="reveal">
      <div class="kicker fade" style="${d(0)}">Manche ${n} · résultat</div>
      <h2 class="display fade" style="font-size:38px;${d(0.2)}">${n === 2 ? 'Les 12 <em>demi-finalistes</em>' : 'Les 5 <em>finalistes</em>'}</h2>
      <div class="grid ${n === 2 ? 'three' : ''} mt">${res.map((id, i) => `<div class="miss pop" style="${d(0.8 + i * 0.32)}">${photo(C[id])}
        <div class="nm">${esc(miss(C[id]))}</div>${myPicks.includes(id) ? '<span class="mine-tag">✓ ton prono</span>' : ''}</div>`).join('')}</div></div>`;
    scoresAt = 1.2 + res.length * 0.32;
  }
  const rp = roundPoints(n);
  const mineP = rp[S.me.id] || { prono: 0, speed: 0 };
  const r1p = n === 4 ? roundPoints(1) : null;
  const myTotal = mineP.prono + mineP.speed + (r1p ? r1p[S.me.id].prono : 0);
  const rows = ranked(S.members.map((m) => ({ ...m, v: rp[m.id].prono + rp[m.id].speed + (r1p ? r1p[m.id].prono : 0) })), (x) => x.v);
  const others = rd.all_votes || [];
  const scores = `<div class="fade" style="${d(scoresAt)}">
    <div class="card mt2 center" style="background:var(--blush);border:0">
      <div class="kicker">Tes points ${n === 4 ? 'du sacre' : 'de la manche'}</div>
      <div class="display" style="font-size:54px;margin-top:6px">+${pts(myTotal)}</div>
      <div class="small">pronostic ${pts(mineP.prono + (r1p ? r1p[S.me.id].prono : 0))} · rapidité ${pts(mineP.speed)}</div>
    </div>
    <h3 class="title mt2" style="font-size:24px">Manche ${n}${n === 4 ? ' + manche 1' : ''}</h3>
    <div class="list">${rows.map(({ x, rank }) => `<div class="li ${x.id === S.me.id ? 'me' : ''}"><div class="rk">${rank}</div><div class="who">${esc(x.pseudo)}
      <div class="sub">prono ${pts(rp[x.id].prono + (r1p ? r1p[x.id].prono : 0))} · rapidité ${pts(rp[x.id].speed)}</div></div><div class="pts">+${pts(x.v)}</div></div>`).join('')}</div>
    <details class="others"><summary>Les pronos de chacun</summary><div class="list">
      ${others.map((v) => `<div class="li" style="display:block"><div class="who">${esc(member(v.id).pseudo)}</div>
        <div class="thumbs">${v.picks.map((id, i) => `<div title="${esc(miss(C[id]))}">${photo(C[id], (n === 4 ? res[i] === id : res.includes(id)) ? 'hit' : '')}</div>`).join('')}</div></div>`).join('') || '<p class="small">Aucun prono.</p>'}
      ${n === 4 ? `<div class="kicker mt">Manche 1</div>${(round(1).all_votes || []).map((v) => `<div class="li"><div class="who">${esc(member(v.id).pseudo)}</div><div class="sub">${esc(miss(C[v.picks[0]]))} ${v.picks[0] === res[0] ? '✓' : ''}</div></div>`).join('')}` : ''}
    </div></details>
    <div class="mt2">${rankingList(n === 4 ? 'Classement général' : undefined)}</div></div>`;
  const dock = n === 4
    ? `<button class="btn fade" style="${d(scoresAt)}" data-act="ceremony">La cérémonie des classements</button>${chefbar('', 'Chef')}`
    : chefbar(challengeButtons(), `Avant la manche ${n + 1}`);
  return { key: 'reveal' + n, fab: n < 4, main: top() + show + scores, dock };
}

// ---------------------------------------------------------------- défi « Reconnais la Miss »
function vChallenge() {
  const ch = curChallenge();
  if (!ch || !ch.questions) return { key: 'ch-load', main: `${top()}<div class="center mt2"><div class="kicker">Défi photo</div><h2 class="title">Préparation…</h2></div>`, dock: chefbar('') };
  const e = now() - ch.started_at;
  const slot = ch.slot;
  if (e < 0) {
    return { key: 'ch-pre', main: `<div class="pink"><div class="kicker">Défi photo · ${slot} sur 3</div>
      <div class="big">Reconnais la Miss</div><p class="lead">3 photos · 15 secondes chacune</p>
      <div class="num tick" data-cd="${new Date(ch.started_at).toISOString()}" data-f="sec">${Math.ceil(-e / 1000)}</div></div>` };
  }
  if (e < 45000) {
    const q = Math.floor(e / 15000), Q = ch.questions[q], c = C[Q.c];
    const mine = ui.ans[ch.run]?.[q] ?? ch.my_answers[q];
    return { key: 'ch-q' + q, main: `${top()}
      <div class="quiz">
        <div class="row" style="justify-content:space-between"><div class="kicker" style="flex:none">Photo ${q + 1} sur 3</div><div class="small" style="flex:none;text-align:right">Quelle région ?</div></div>
        <div class="timer"><i style="animation-duration:15s;animation-delay:-${((e - q * 15000) / 1000).toFixed(2)}s"></i></div>
        ${photo(c, 'face')}
        <div class="choices">${Q.options.map((o, i) => `<button class="choice ${mine === i ? 'on' : ''}" data-act="answer" data-q="${q}" data-i="${i}">${esc(o)}</button>`).join('')}</div>
        <p class="small center mt">Tu peux changer d’avis jusqu’à la fin du chrono.</p>
      </div>` };
  }
  if (!ch.ended) return { key: 'ch-wait', main: `${top()}<div class="center mt2"><div class="kicker">Défi terminé</div><h2 class="title">Calcul des points…</h2></div>` };
  let good = 0;
  const rows = ch.questions.map((Q, q) => {
    const c = C[Q.c], my = ch.my_answers[q];
    if (my === Q.a) good++;
    return `<div class="qres">${photo(c)}<div><div class="nm"><b>${esc(miss(c))}</b></div>
      <div class="small" style="color:${my === Q.a ? 'var(--ok)' : 'var(--chef-ink)'};font-weight:700">${my === undefined ? 'Pas de réponse' : my === Q.a ? '✓ Bonne réponse' : '✗ ' + esc(Q.options[my])}</div></div></div>`;
  }).join('');
  return { key: 'ch-res' + slot, fab: true, main: `${top()}
    <div class="kicker">Reconnais la Miss · défi ${slot}</div>
    <h2 class="title">+${good} point${good > 1 ? 's' : ''}</h2>
    <div class="list">${rows}</div>
    <div class="mt2">${rankingList()}</div>`,
    dock: chefbar(`<button class="btn chef" data-act="openRound" data-n="${slot + 1}">Lancer la manche ${slot + 1}</button>`) };
}

function vReady() {
  const n = R().round_n + 1;
  return { key: 'ready' + n, fab: true, main: `${top()}
    <div class="kicker">Entracte</div>
    <h2 class="title">Prochaine manche : ${ROUND_TITLE[n].toLowerCase()}</h2>
    <p class="lead">${esc(chefName())} lancera la manche ${n} au bon moment.</p>
    ${rankingList()}`,
    dock: chefbar(`<button class="btn chef" data-act="openRound" data-n="${n}">Lancer la manche ${n}</button>`) };
}

// ---------------------------------------------------------------- cérémonie finale
function vCeremony() {
  const t = totals();
  const queen = C[round(4).result[0]];
  const cat = (title, what, val, tie, main = false) => {
    const rk = ranked(t, val, tie);
    const step = (i, cls) => {
      const it = rk[i];
      if (!it) return `<div class="step ${cls}"></div>`;
      return `<div class="step p${Math.min(it.rank, 3)}"><div class="av">${esc(it.x.pseudo.slice(0, 1).toUpperCase())}</div><div class="who">${esc(it.x.pseudo)}</div>
        <div class="sc">${pts(val(it.x))} pt${val(it.x) > 1 ? 's' : ''}</div><div class="pl">${it.rank}</div></div>`;
    };
    return `<section class="cat ${main ? 'main' : ''}"><h3>${title}</h3><div class="what">${what}</div>
      <div class="steps">${step(1, 'p2')}${step(0, 'p1')}${step(2, 'p3')}</div>
      <div class="rest">${rk.slice(3).map(({ x, rank }) => `<div><span>${rank}. ${esc(x.pseudo)}</span><b>${pts(val(x))}</b></div>`).join('')}</div></section>`;
  };
  return { key: 'ceremony', main: `<div class="ceremony">
    <div class="hero"><div class="kicker">Prono Miss · Miss France 2027</div>
      <h1 class="display">La <em>cérémonie</em></h1>
      <div style="max-width:120px;margin:18px auto 0">${photo(queen)}</div>
      <p class="small" style="margin-top:8px">Miss France 2027 : <b style="color:var(--ink)">${esc(miss(queen))}</b></p></div>
    ${cat('Rapidité', 'Total des bonus de vitesse', (x) => x.speed)}
    ${cat('Reconnais la Miss', 'Points aux défis photo', (x) => x.defi)}
    ${cat('Pronostics', 'Points de justesse', (x) => x.prono)}
    ${cat('Général', 'Somme des trois catégories · à égalité, les pronostics départagent', (x) => x.total, (x) => x.prono, true)}
    <button class="btn line mt2" data-act="back">Retour au salon</button>
    ${foot()}</div>` };
}

// ---------------------------------------------------------------- feuilles
function sheet() {
  if (!ui.sheet) return '';
  let inner = '';
  const adminBtn = isAdmin() ? '<div class="sec"><button class="btn soft" data-act="sheet" data-s="photos">Photos des Miss (admin)</button></div>' : '';
  if (ui.sheet === 'gallery' && S?.room) {
    const ed = starsEditable() && R().stage !== 'challenge';
    inner = `<h3>Photos et étoiles</h3>
      <p class="small">${ed ? 'Note les Miss de 1 à 5 étoiles. Tes étoiles sont privées et ne rapportent aucun point.' : 'Tes étoiles de la manche 1, en lecture seule.'}</p>
      <div class="grid three mt">${CANDS.map((c) => `<div class="miss">${photo(c)}<div class="nm">${esc(miss(c))}</div>${starsRow(c.id, ed) || '<div class="stars ro"><button>☆</button></div>'}</div>`).join('')}</div>`;
  } else if (ui.sheet === 'photos' && isAdmin()) {
    inner = `<h3>Photos des Miss</h3>
      <p class="small">Choisis une photo depuis ton téléphone : elle est réduite puis partagée avec tous les salons. Pour le défi, une photo où l’écharpe ne se lit pas est idéale (sinon l’appli zoome sur le visage).</p>
      <div class="list mt">${CANDS.map((c) => `<div class="li" style="background:#fff;border:1.5px solid var(--line)">
        <div style="width:52px;flex:none">${photo(c)}</div><div class="who">${esc(miss(c))}<div class="sub">${PH[c.id] ? 'Photo ajoutée' : okPhotos.has(c.photo) ? 'Photo du dossier' : 'Pas de photo'}</div></div>
        <label class="btn sm soft" style="flex:none">Choisir<input type="file" accept="image/*" data-up="${c.id}" hidden></label>
        ${PH[c.id] ? `<button class="btn sm line" style="flex:none" data-act="rmPhoto" data-id="${c.id}">✕</button>` : ''}</div>`).join('')}</div>`;
  } else if (ui.sheet === 'menu' && S?.room) {
    const r = R(), chef = isChef();
    inner = `<h3>${esc(r.name)}</h3>
      <div class="row"><span class="chip" style="flex:none;font-size:18px;height:40px">${esc(r.code)}</span><button class="btn soft sm" data-act="share">Partager le lien</button></div>
      <div class="sec"><div class="kicker">Joueurs</div><div class="list members mt">${S.members.map((m) => `
        <div class="li"><div class="who">${esc(m.pseudo)}${m.id === S.me.id ? ' (toi)' : ''}</div>
        ${m.id === r.chef_id ? '<span class="chip chefc">Chef</span>' : chef && !m.is_bot ? `<button class="btn sm chef alt" data-act="transfer" data-id="${m.id}">Passer la main</button>` : ''}</div>`).join('')}</div></div>
      ${chef && undoLabel() ? `<div class="sec"><button class="btn chef alt" data-act="undo">↩ ${undoLabel()}</button></div>` : ''}
      ${chef ? `<div class="sec"><div class="kicker" style="color:var(--chef-ink)">Consignes des manches</div>
        ${[1, 2, 3, 4].map((n) => `<label class="lbl" for="t${n}">Manche ${n} · ${ROUND_TITLE[n]}</label><textarea class="field" id="t${n}">${esc(roundText(n))}</textarea>`).join('')}
        <button class="btn chef mt" data-act="saveTexts">Enregistrer les consignes</button></div>` : ''}
      ${chef && r.is_test ? `<div class="sec"><button class="btn chef alt" data-act="bots">Ajouter 3 joueuses fictives</button>
        <p class="small">Elles votent au hasard à la fermeture des pronos et répondent aux défis.</p></div>` : ''}
      ${round(4).status === 'revealed' ? '<div class="sec"><button class="btn soft" data-act="ceremony">Voir la cérémonie</button></div>' : ''}
      ${adminBtn}
      <div class="sec"><button class="btn line" data-act="leave">Quitter le salon</button>
      <button class="btn soft mt" data-act="logout">Se déconnecter</button></div>`;
  } else if (ui.sheet === 'account') {
    inner = `<h3>${esc(S?.me?.pseudo || '')}</h3><p class="small">${esc(user?.email || '')}</p><label class="lbl" for="pseudo2">Changer de pseudo</label>
      <input class="field" id="pseudo2" maxlength="24" value="${esc(S?.me?.pseudo || '')}"><button class="btn soft mt" data-act="savePseudo2">Enregistrer</button>
      ${adminBtn}
      <button class="btn line mt2" data-act="logout">Se déconnecter</button>`;
  } else return '';
  return `<div class="sheet-bg" data-act="closeSheet"><div class="sheet" data-stop="1"><div class="grab"></div>${inner}
    <button class="btn soft mt2" data-act="closeSheet">Fermer</button></div></div>`;
}

// ---------------------------------------------------------------- actions
const val = (id) => (document.getElementById(id)?.value || '').trim();
const up = (data) => commit([{ op: 'update', path: roomPath(), data }]);

const act = {
  authMode(d) { ui.email = val('email') || ui.email; ui.auth = d.m; render(); },
  signIn: () => run(async () => {
    ui.email = val('email').toLowerCase();
    if (!ui.email || !val('pw')) throw new Oops('Entre ton e-mail et ton mot de passe.');
    await fb.signIn(ui.email, val('pw'));
  }),
  signUp: () => run(async () => {
    ui.email = val('email').toLowerCase();
    const pseudo = val('pseudo');
    if (!pseudo) throw new Oops('Choisis un pseudo.');
    const cred = await fb.signUp(ui.email, val('pw'));
    const uid = cred?.user?.uid || cred?.uid || user?.uid;
    await commit([{ op: 'set', path: `users/${uid}`, data: { pseudo, roomId: null }, merge: true }]);
  }),
  reset: () => run(async () => {
    ui.email = val('email').toLowerCase();
    if (!ui.email) throw new Oops('Entre d’abord ton e-mail.');
    await fb.reset(ui.email); toast('E-mail de réinitialisation envoyé (regarde les spams).');
  }),
  savePseudo: () => run(async () => {
    const p = val('pseudo'); if (!p) throw new Oops('Choisis un pseudo.');
    await commit([{ op: 'set', path: `users/${user.uid}`, data: { pseudo: p }, merge: true }]);
  }),
  savePseudo2: () => run(async () => {
    const p = val('pseudo2'); if (!p) throw new Oops('Choisis un pseudo.');
    const ops = [{ op: 'set', path: `users/${user.uid}`, data: { pseudo: p }, merge: true }];
    if (S.room) ops.push({ op: 'update', path: `${roomPath()}/members/${user.uid}`, data: { pseudo: p } });
    await commit(ops); ui.sheet = null; toast('Pseudo enregistré');
  }),
  openCreate() { ui.createOpen = true; render(); },
  create: () => run(() => createRoom(val('rname'), false)),
  createTest: () => run(() => createRoom(val('rname') || 'Répétition', true)),
  join: (d) => run(async () => {
    const code = String(d?.code || val('join')).toUpperCase().trim();
    if (code.length < 4) throw new Oops('Entre le code du salon.');
    const c = await fb.get(`codes/${code}`);
    if (!c) throw new Oops('Ce code de salon n’existe pas.');
    if (S.room?.id === c.roomId) return;
    const leave = await leaveOps({ allowReal: false });
    if (leave.length) await commit(leave);
    await commit([
      { op: 'set', path: `users/${user.uid}`, data: { roomId: c.roomId }, merge: true },
      { op: 'set', path: `rooms/${c.roomId}/members/${user.uid}`, data: { pseudo: S.me.pseudo, isBot: false, joinedAt: ST } },
    ]);
    toast('Bienvenue dans le salon !');
  }),
  async share() {
    const url = `${location.origin}${location.pathname}?salon=${R().code}`;
    const text = `Rejoins mon salon « ${R().name} » sur Prono Miss pour Miss France 2027 ! Code : ${R().code}`;
    if (navigator.share) { try { await navigator.share({ title: 'Prono Miss', text, url }); return; } catch { /* annulé */ } }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Lien copié !'); } catch { prompt('Copie ce lien :', url); }
  },
  sheet(d) { ui.sheet = d.s; render(); },
  closeSheet() { ui.sheet = null; render(); },
  pick(d) { const n = R().round_n; ui.drafts[n] = togglePick(ui.drafts[n] || [], +d.id, n); render(); },
  resPick(d) { const n = R().round_n; ui.res[n] = togglePick(ui.res[n] || [], +d.id, n); render(); },
  clearRes() { ui.res[R().round_n] = []; render(); },
  edit(d) { const n = +d.n; ui.editing[n] = true; ui.drafts[n] = [...round(n).my_vote.picks]; render(); },
  validate: (d) => run(async () => {
    const n = +d.n, picks = ui.drafts[n] || [];
    checkPicks(n, picks);
    const ep = round(n).ep;
    try {
      await commit([
        { op: 'set', path: `${roomPath()}/rounds/${n}/votes/${user.uid}`, data: { picks, ep, at: ST } },
        { op: 'set', path: `${roomPath()}/rounds/${n}/done/${user.uid}`, data: { ep, at: ST } },
      ]);
    } catch (e) { if (/permission/i.test(String(e?.code || e?.message))) throw new Oops('Les pronos sont fermés.'); throw e; }
    ui.editing[n] = false; ui.search = ''; toast('Prono validé ✓');
  }),
  async star(d) {
    if (!starsEditable()) return toast('Les étoiles sont en lecture seule depuis la manche 2.');
    const id = +d.id, cur = S.stars[id] || 0, v = cur === +d.v ? 0 : +d.v;
    const s = { ...S.stars }; if (v) s[id] = v; else delete s[id];
    S.stars = s; render();
    try { await commit([{ op: 'set', path: `${roomPath()}/stars/${user.uid}`, data: { s } }]); } catch (e) { toast(errText(e)); }
  },
  openRound: (d) => run(async () => {
    const n = +d.n; ui.search = '';
    await up({ stage: 'open', roundN: n, revealAt: null, [`rounds.${n}.status`]: 'open', [`rounds.${n}.openedAt`]: ST });
  }),
  closeRound(d) {
    if (ui.armed !== 'close') {
      ui.armed = 'close'; render();
      setTimeout(() => { if (ui.armed === 'close') { ui.armed = null; render(); } }, 3500); return;
    }
    ui.armed = null;
    run(async () => {
      const n = +d.n;
      if (R().is_test) await botsVote(n);
      await up({ stage: n === 1 ? 'r1_locked' : 'awaiting_result', [`rounds.${n}.status`]: 'closed', [`rounds.${n}.closedAt`]: ST });
    });
  },
  setResult: (d) => run(async () => {
    const n = +d.n, picks = ui.res[n] || [];
    checkPicks(n, picks);
    const closedAt = T(round(n).closed_at) || now();
    const revealAt = Math.round(Math.max(closedAt + 10000, now() + 2500));
    const data = { stage: 'reveal', revealAt, [`rounds.${n}.result`]: picks, [`rounds.${n}.status`]: 'revealed' };
    if (n === 4) Object.assign(data, { 'rounds.1.result': [picks[0]], 'rounds.1.status': 'revealed' });
    await up(data); ui.search = '';
  }),
  fakeResult() {
    const n = R().round_n;
    ui.res[n] = shuffle(pool(n)).slice(0, NEED[n]); render();
  },
  startChallenge: () => run(async () => {
    const slot = R().round_n;
    const used = Object.values(R().raw.ch || {}).flatMap((c) => c?.ids || []);
    const avail = shuffle(CANDS.filter((c) => hasPhoto(c) && !used.includes(c.id)));
    if (avail.length < 3) throw new Oops('Il faut au moins 3 Miss avec photo pour le défi (menu ≡ > Photos des Miss).');
    const picked = avail.slice(0, 3);
    const questions = picked.map((c) => ({ c: c.id, options: shuffle([c.region, ...shuffle(CANDS.filter((o) => o.id !== c.id).map((o) => o.region)).slice(0, 3)]) }));
    const answers = questions.map((q) => q.options.indexOf(C[q.c].region));
    const runId = rid20(), startAt = Math.round(now() + 4500);
    await commit([
      { op: 'set', path: `${roomPath()}/runs/${runId}`, data: { slot, startAt, questions } },
      { op: 'set', path: `${roomPath()}/keys/${runId}`, data: { a: answers, endAt: new Date(startAt + 45000) } },
      { op: 'update', path: roomPath(), data: { stage: 'challenge', [`ch.${slot}`]: { status: 'running', run: runId, startAt, ids: picked.map((c) => c.id) } } },
    ]);
    if (R().is_test) {
      const bots = S.members.filter((m) => m.is_bot);
      const ops = bots.flatMap((b) => [0, 1, 2].map((q) => ({ op: 'set', path: `${roomPath()}/runs/${runId}/answers/${q}_${b.id}`,
        data: { q, uid: b.id, a: Math.random() < 0.55 ? answers[q] : Math.floor(Math.random() * 4), at: ST } })));
      if (ops.length) await commit(ops);
    }
  }),
  skipChallenge: () => run(() => up({ stage: 'ready', [`ch.${R().round_n}`]: { status: 'skipped' } })),
  async answer(d) {
    const ch = curChallenge(), q = +d.q, i = +d.i;
    (ui.ans[ch.run] ||= {})[q] = i; render();
    try {
      await commit([{ op: 'set', path: `${roomPath()}/runs/${ch.run}/answers/${q}_${user.uid}`, data: { q, a: i, uid: user.uid, at: ST } }]);
    } catch (e) { toast(/permission/i.test(String(e?.code || e?.message)) ? 'Trop tard pour cette photo !' : errText(e)); }
  },
  undo() {
    const label = undoLabel();
    if (!label || !confirm(label + ' ?')) return;
    run(async () => {
      const r = R(), n = r.round_n, raw = r.raw;
      if (r.stage === 'open') {
        await up(n === 1
          ? { stage: 'lobby', roundN: 0, 'rounds.1.status': 'pending', 'rounds.1.ep': raw.rounds[1].ep + 1 }
          : { stage: 'ready', roundN: n - 1, [`rounds.${n}.status`]: 'pending', [`rounds.${n}.ep`]: raw.rounds[n].ep + 1 });
        ui.drafts[n] = null; ui.editing[n] = false;
      } else if (r.stage === 'r1_locked' || r.stage === 'awaiting_result') {
        await up({ stage: 'open', [`rounds.${n}.status`]: 'open', [`rounds.${n}.closedAt`]: null });
      } else if (r.stage === 'reveal') {
        ui.res[n] = [...(raw.rounds[n].result || [])];
        const data = { stage: 'awaiting_result', revealAt: null, [`rounds.${n}.status`]: 'closed', [`rounds.${n}.result`]: null };
        if (n === 4) Object.assign(data, { 'rounds.1.status': 'closed', 'rounds.1.result': null });
        await up(data); ui.ceremony = false;
      } else if (r.stage === 'challenge' || r.stage === 'ready') {
        await up({ stage: n === 1 ? 'r1_locked' : 'reveal', [`ch.${n}`]: null });
      }
      toast('Retour en arrière effectué');
    });
  },
  bots: () => run(async () => {
    const names = ['Perle', 'Satin', 'Velours', 'Opale', 'Nacre', 'Dentelle', 'Camélia', 'Lilas'];
    const k = S.members.filter((m) => m.is_bot).length;
    await commit(names.slice(k, k + 3).map((nm) => ({ op: 'set', path: `${roomPath()}/members/bot${rid20()}`, data: { pseudo: nm + ' (fictive)', isBot: true, joinedAt: ST } })));
    toast('Joueuses fictives ajoutées');
  }),
  saveTexts: () => run(async () => {
    const texts = {}; [1, 2, 3, 4].forEach((n) => { texts[n] = val('t' + n) || CFG.ROUND_TEXTS[n]; });
    await up({ texts }); toast('Consignes enregistrées');
  }),
  transfer(d) {
    if (!confirm(`Passer la main à ${member(d.id).pseudo} ? Les scores et la manche en cours sont conservés.`)) return;
    run(async () => { await up({ chefId: d.id }); ui.sheet = null; });
  },
  leave() {
    if (!confirm('Quitter ce salon ?')) return;
    run(async () => { await commit(await leaveOps({ allowReal: true })); ui.sheet = null; ui.ceremony = false; ui.drafts = {}; ui.editing = {}; ui.res = {}; });
  },
  async logout() { await fb.signOut(); ui.sheet = null; ui.auth = 'login'; },
  ceremony() { ui.ceremony = true; ui.sheet = null; render(); },
  back() { ui.ceremony = false; render(); },
  rmPhoto: (d) => run(() => commit([{ op: 'delete', path: `photos/${d.id}` }])),
};

async function createRoom(name, isTest) {
  const leave = await leaveOps({ allowReal: false });
  if (leave.length) await commit(leave);
  let code;
  for (let i = 0; i < 8; i++) {
    code = Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
    if (!(await fb.get(`codes/${code}`))) break;
  }
  const rid = rid20();
  await commit([
    { op: 'set', path: `rooms/${rid}`, data: { code, name: name || 'Salon', isTest, chefId: user.uid, stage: 'lobby', roundN: 0, revealAt: null, texts: {}, rounds: freshRounds(), ch: {}, createdAt: ST } },
    { op: 'set', path: `codes/${code}`, data: { roomId: rid } },
    { op: 'set', path: `users/${user.uid}`, data: { roomId: rid }, merge: true },
    { op: 'set', path: `rooms/${rid}/members/${user.uid}`, data: { pseudo: S.me.pseudo, isBot: false, joinedAt: ST } },
  ]);
}
async function botsVote(n) {
  const rd = round(n), ops = [];
  for (const b of S.members.filter((m) => m.is_bot && !rd.validated.includes(m.id))) {
    if (Math.random() < 0.15) continue;
    const picks = shuffle(pool(n)).slice(0, NEED[n]);
    ops.push({ op: 'set', path: `${roomPath()}/rounds/${n}/votes/${b.id}`, data: { picks, ep: rd.ep, at: ST } },
             { op: 'set', path: `${roomPath()}/rounds/${n}/done/${b.id}`, data: { ep: rd.ep, at: ST } });
  }
  if (ops.length) await commit(ops);
}
async function resizePhoto(file) {
  const url = URL.createObjectURL(file);
  const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
  const scale = Math.min(1, 640 / img.height, 480 / img.width);
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  URL.revokeObjectURL(url);
  return cv.toDataURL('image/jpeg', 0.8);
}

app.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  if (el.dataset.act === 'closeSheet' && ev.target.closest('[data-stop]') && !ev.target.closest('button')) return;
  ev.preventDefault();
  act[el.dataset.act]?.(el.dataset, el);
});
app.addEventListener('change', (ev) => {
  const id = ev.target.dataset?.up;
  if (!id || !ev.target.files?.[0]) return;
  run(async () => {
    const data = await resizePhoto(ev.target.files[0]);
    await commit([{ op: 'set', path: `photos/${id}`, data: { data, at: ST } }]);
    toast(`Photo de ${miss(C[id])} enregistrée`);
  });
});
app.addEventListener('input', (ev) => {
  if (ev.target.id === 'q') {
    ui.search = ev.target.value;
    const grid = document.getElementById('grid');
    if (!grid) return;
    const tmp = document.createElement('div'); tmp.innerHTML = view().main;
    grid.innerHTML = tmp.querySelector('#grid')?.innerHTML || '';
  }
});
app.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  const map = { pw: ui.auth === 'signup' ? 'signUp' : 'signIn', pseudo: ui.auth === 'signup' && !user ? 'signUp' : 'savePseudo', join: 'join', rname: 'create' };
  if (map[ev.target.id]) { ev.preventDefault(); ev.target.blur(); act[map[ev.target.id]]({}); }
});

// ---------------------------------------------------------------- démarrage
(async function boot() {
  const p = new URLSearchParams(location.search);
  if (p.get('salon')) {
    localStorage.setItem('pm_join', p.get('salon').toUpperCase());
    history.replaceState(null, '', location.pathname);
  }
  try { fb = await connect(CFG); } catch (e) {
    app.innerHTML = `<div class="boot" style="font-size:20px">Impossible de joindre le serveur.<br><small>${esc(e.message)}</small></div>`; return;
  }
  render();
  fb.onUser((u) => {
    user = u; for (const k of Object.keys(D)) delete D[k];
    for (const un of L.values()) un(); L.clear();
    lastSig = ''; S = null;
    if (u) { serverClock(); ui.auth = 'login'; }
    changed(); render();
  });
})();
