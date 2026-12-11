// ============================================================
//  PRONO MISS — configuration (le seul fichier à modifier)
// ============================================================
window.PRONO_CONFIG = {
  // 1) Firebase > ⚙ Paramètres du projet > Vos applications > Config (</>)
  //    Copie ici l'objet firebaseConfig tel quel.
  FIREBASE: {
    apiKey: 'AIzaSyDzEYytaWQ2Pfx0vBrpwccL3RihwPdeLN0',
    authDomain: 'miss-france-14c57.firebaseapp.com',
    projectId: 'miss-france-14c57',
    storageBucket: 'miss-france-14c57.firebasestorage.app',
    messagingSenderId: '857076533796',
    appId: '1:857076533796:web:24add54f42228b8bbbe6b1',
    measurementId: 'G-D9S2MMEKKS',
  },

  // 2) Ton e-mail : il débloque le menu « Photos des Miss ».
  //    Mets le même dans firestore.rules (fonction isAdmin).
  ADMIN_EMAILS: ['naomessas@yahoo.com'],

  // 3) Début de l'émission (heure de Paris) — simple rappel
  SHOW_START: '2026-12-12T21:10:00+01:00',

  // 4) Consignes par défaut (le chef peut les modifier dans le menu ≡)
  ROUND_TEXTS: {
    1: 'Qui sera Miss France 2027 ? Choisis ta gagnante. Tu peux aussi noter les Miss avec des étoiles.',
    2: 'Choisis les 12 demi-finalistes.',
    3: 'Parmi les 12, choisis les 5 finalistes.',
    4: 'Compose le podium : touche ta Miss France, puis la 1re et la 2e dauphine.',
  },
};
