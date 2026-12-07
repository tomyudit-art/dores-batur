// Online layer for GitHub Pages.
// The game talks to `window.claude.use("db" | "user" | "room")`. Inside Claude that
// object already exists. On your own site this file builds the same small API on top
// of Firebase (anonymous sign-in + Realtime Database), so the game code stays the same.
(function () {
  if (window.claude && window.claude.use) return;           // running inside Claude
  const cfg = window.FIREBASE_CONFIG;
  if (!cfg || !cfg.databaseURL) return;                      // online not configured

  const V = "10.12.2", base = "https://www.gstatic.com/firebasejs/" + V + "/";
  const load = (src) => new Promise((ok, bad) => {
    const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = bad; document.head.appendChild(s);
  });

  let ready = null;
  function start() {
    if (ready) return ready;
    ready = (async () => {
      await load(base + "firebase-app-compat.js");
      await load(base + "firebase-auth-compat.js");
      await load(base + "firebase-database-compat.js");
      firebase.initializeApp(cfg);
      const cred = await firebase.auth().signInAnonymously();
      const uid = cred.user.uid, rtdb = firebase.database();
      await ensureNick(uid, rtdb);
      return { uid, rtdb };
    })();
    return ready;
  }

  // ---- nickname (shown in the leaderboard and lobby) ----
  function ensureNick(uid, rtdb) {
    let nick = "";
    try { nick = localStorage.getItem("dores-nick") || ""; } catch (e) {}
    const saveNick = (n) => rtdb.ref("names/" + uid).set(n.slice(0, 20)).catch(() => {});
    if (nick) { saveNick(nick); return Promise.resolve(); }
    return new Promise((done) => {
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;inset:0;z-index:50;display:grid;place-items:center;background:rgba(10,20,40,.6);font-family:Rubik,system-ui,sans-serif";
      box.innerHTML = '<form style="background:#fff;border-radius:20px;padding:24px;width:min(92vw,380px);display:grid;gap:12px;text-align:center" dir="rtl">' +
        '<b style="font-size:24px">איך קוראים לך?</b><span style="color:#5b6070">הכינוי יופיע בטבלת השיאים ובתחרויות</span>' +
        '<input maxlength="20" required style="font:inherit;font-size:18px;padding:10px 14px;border-radius:12px;border:2px solid #d6d9e0">' +
        '<button style="font:inherit;font-weight:900;font-size:18px;min-height:48px;border:0;border-radius:14px;background:#ffd21f;cursor:pointer">שמור</button></form>';
      document.body.appendChild(box);
      const f = box.querySelector("form"), inp = box.querySelector("input");
      setTimeout(() => inp.focus(), 50);
      inp.addEventListener("keydown", (e) => e.stopPropagation());
      f.onsubmit = (e) => {
        e.preventDefault(); const n = inp.value.trim(); if (!n) return;
        try { localStorage.setItem("dores-nick", n); } catch (e2) {}
        saveNick(n); box.remove(); done();
      };
    });
  }

  // ---- db: scores/{uid} ----
  function makeDb(ctx) {
    const { rtdb } = ctx;
    const docRef = (path) => ({
      get: async () => { const v = (await rtdb.ref(path).get()).val(); return { id: path.split("/").pop(), exists: v != null, data: () => v || undefined }; },
      set: (obj) => rtdb.ref(path).set(obj),
    });
    const query = (path, field, lim, dir) => ({
      orderBy: (f, d) => query(path, f, lim, d || "asc"),
      limit: (n) => query(path, field, n, dir),
      onSnapshot: (next, err) => {
        let q = rtdb.ref(path);
        if (field) q = q.orderByChild(field);
        if (lim) q = dir === "desc" ? q.limitToLast(lim) : q.limitToFirst(lim);
        const cb = (snap) => {
          const docs = [];
          snap.forEach((c) => { const v = c.val(); docs.push({ id: c.key, exists: true, data: () => v }); });
          if (dir === "desc") docs.reverse();
          next({ docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false } });
        };
        q.on("value", cb, (e) => err && err({ code: "unavailable", message: String(e) }));
        return () => q.off("value", cb);
      },
    });
    return { doc: docRef, collection: (path) => Object.assign(query(path, null, 0, "asc"), { doc: (id) => docRef(path + "/" + id) }) };
  }

  // ---- user: id + nicknames ----
  function makeUser(ctx) {
    const { uid, rtdb } = ctx, cache = {};
    return {
      id: async () => uid,
      isOwner: async () => false,
      profiles: async (ids) => {
        const out = {};
        await Promise.all(ids.map(async (id) => {
          if (!(id in cache)) { try { cache[id] = (await rtdb.ref("names/" + id).get()).val() || ""; } catch (e) { cache[id] = ""; } }
          out[id] = { name: cache[id] };
        }));
        return out;
      },
    };
  }

  // ---- room: live presence of everyone with the game open ----
  function makeRoom(ctx) {
    const { uid, rtdb } = ctx;
    const tab = uid + "-" + Math.random().toString(36).slice(2, 8);
    const me = rtdb.ref("presence/" + tab);
    let mine = {}, peers = Object.freeze([]), conn = false, timer = null;
    const peerH = new Set(), connH = new Set();
    me.onDisconnect().remove();
    const flush = () => { timer = null; me.set({ by: uid, p: mine, t: firebase.database.ServerValue.TIMESTAMP }).catch(() => {}); };
    rtdb.ref(".info/connected").on("value", (s) => {
      conn = !!s.val();
      if (conn) { me.onDisconnect().remove(); flush(); }
      connH.forEach((f) => f(conn));
    });
    rtdb.ref("presence").on("value", (snap) => {
      const list = [];
      snap.forEach((c) => {
        const v = c.val() || {};
        list.push(Object.freeze({ peer: c.key, by: v.by || null, isMe: v.by === uid, sameTab: c.key === tab, kind: "viewer", guest: false, presence: Object.freeze(v.p || {}), updatedAt: Date.now() }));
      });
      peers = Object.freeze(list);
      peerH.forEach((f) => f({ peers, joined: [], left: [], updated: [] }));
    });
    return {
      presence: async (patch) => {
        for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; }
        if (!timer) timer = setTimeout(flush, 120);
      },
      peers: () => peers,
      onPeers: (f) => { peerH.add(f); setTimeout(() => f({ peers, joined: peers, left: [], updated: [] }), 0); return () => peerH.delete(f); },
      connected: () => conn,
      onConnection: (f) => { connH.add(f); setTimeout(() => f(conn), 0); return () => connH.delete(f); },
    };
  }

  const made = {};
  window.claude = {
    use: async (name) => {
      try {
        const ctx = await start();
        if (made[name]) return made[name];
        if (name === "db") return (made.db = makeDb(ctx));
        if (name === "user") return (made.user = makeUser(ctx));
        if (name === "room") return (made.room = makeRoom(ctx));
        return null;
      } catch (e) { console.warn("online off:", e); return null; }
    },
  };
})();
