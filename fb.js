// Accès à Firebase (ou au faux Firebase local quand FIREBASE === 'DEV').
// Les dates du serveur sont toujours rendues en millisecondes.
export const ST = { __st: true }; // « heure du serveur » à l'écriture

export async function connect(CFG) {
  return CFG.FIREBASE === 'DEV' ? fake() : real(CFG.FIREBASE);
}

const AUTH_MSG = {
  'auth/email-already-in-use': 'Ce compte existe déjà : connecte-toi.',
  'auth/invalid-credential': 'E-mail ou mot de passe incorrect.',
  'auth/wrong-password': 'E-mail ou mot de passe incorrect.',
  'auth/user-not-found': 'Aucun compte avec cet e-mail : crée-le.',
  'auth/invalid-email': 'Adresse e-mail invalide.',
  'auth/weak-password': 'Mot de passe trop court (6 caractères minimum).',
  'auth/too-many-requests': 'Trop d’essais. Patiente une minute.',
  'auth/network-request-failed': 'Pas de connexion Internet.',
};
export const authMessage = (e) => {
  const m = String(e?.code || e?.message || e);
  for (const k of Object.keys(AUTH_MSG)) if (m.includes(k)) return AUTH_MSG[k];
  return null;
};

// ------------------------------------------------------------------ Firebase réel
async function real(config) {
  const V = '11.0.2';
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const conv = (v) => {
    if (v instanceof F.Timestamp) return v.toMillis();
    if (Array.isArray(v)) return v.map(conv);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, conv(x)]));
    return v;
  };
  const out = (v) => {
    if (v === ST) return F.serverTimestamp();
    if (v instanceof Date) return F.Timestamp.fromDate(v);
    if (Array.isArray(v)) return v.map(out);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)]));
    return v;
  };
  const ref = (p) => F.doc(db, p);
  const snapData = (s) => conv(s.data({ serverTimestamps: 'estimate' }));
  return {
    onUser: (cb) => A.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: u.email } : null)),
    signUp: (e, p) => A.createUserWithEmailAndPassword(auth, e, p),
    signIn: (e, p) => A.signInWithEmailAndPassword(auth, e, p),
    reset: (e) => A.sendPasswordResetEmail(auth, e),
    signOut: () => A.signOut(auth),
    get: async (p) => { const s = await F.getDoc(ref(p)); return s.exists() ? snapData(s) : null; },
    listen(path, { coll, whereUid } = {}, cb, err) {
      if (!coll) return F.onSnapshot(ref(path), (s) => cb(s.exists() ? snapData(s) : null), err);
      let q = F.collection(db, path);
      if (whereUid) q = F.query(q, F.where('uid', '==', whereUid));
      return F.onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...snapData(d) }))), err);
    },
    async commit(ops) {
      const b = F.writeBatch(db);
      for (const o of ops) {
        if (o.op === 'delete') b.delete(ref(o.path));
        else if (o.op === 'update') b.update(ref(o.path), out(o.data));
        else b.set(ref(o.path), out(o.data), o.merge ? { merge: true } : {});
      }
      await b.commit();
    },
  };
}

// ------------------------------------------------------------------ faux Firebase (tests)
function fake() {
  const post = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json(); if (!r.ok) { const e = new Error(j.error); e.code = j.error; throw e; } return j.data;
  };
  const conv = (v) => {
    if (v && typeof v === 'object') {
      if ('__ts' in v) return v.__ts;
      if (Array.isArray(v)) return v.map(conv);
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, conv(x)]));
    }
    return v;
  };
  const out = (v) => {
    if (v instanceof Date) return { __ts: v.getTime() };
    if (Array.isArray(v)) return v.map(out);
    if (v && typeof v === 'object' && !v.__st) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)]));
    return v;
  };
  let user = JSON.parse(localStorage.getItem('pm_fake_user') || 'null');
  const subs = new Set();
  const setUser = (u) => { user = u; localStorage.setItem('pm_fake_user', JSON.stringify(u)); subs.forEach((cb) => cb(u)); };
  const who = () => ({ uid: user?.uid, email: user?.email });
  return {
    onUser: (cb) => { subs.add(cb); setTimeout(() => cb(user), 0); return () => subs.delete(cb); },
    signUp: async (e, p) => setUser(await post('/fs/auth', { email: e, password: p, create: true })),
    signIn: async (e, p) => setUser(await post('/fs/auth', { email: e, password: p })),
    reset: async () => {},
    signOut: async () => setUser(null),
    get: async (path) => conv(await post('/fs/read', { ...who(), path })),
    listen(path, { coll, whereUid } = {}, cb, err) {
      let alive = true, last;
      const tick = async () => {
        if (!alive) return;
        try {
          const d = conv(await post('/fs/read', { ...who(), path, coll, whereUid }));
          const s = JSON.stringify(d);
          if (s !== last) { last = s; cb(d); }
          setTimeout(tick, 300);
        } catch (e) { alive = false; err?.(e); }
      };
      tick();
      return () => { alive = false; };
    },
    commit: async (ops) => post('/fs/commit', { ...who(), ops: ops.map((o) => ({ ...o, data: o.data && out(o.data) })) }),
  };
}
