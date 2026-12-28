// Leaderboards: every finished daily is one score sheet at daily/<day>/scores/<browser id>. The boards add those up here.
// A public profile (profiles/<account id>) says which browser ids belong to one player and what to call them.
// Also keeps streaks and bests with the account, so they come back on a new device.
'use strict';
(function () {
  const O = window.OBX, CS = window.CardStore, A = window.Account; if (!O || typeof document === 'undefined') return;
  const { h, ls, fmt } = O, FIRST = [2026, 10, 9], CACHE = 'lb_days';
  const keyOf = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const dateOf = k => { const p = k.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const back = (n, from) => { const d = from ? new Date(from) : new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n); };
  const json = (s, d) => { try { return JSON.parse(s) || d; } catch (e) { return d; } };

  /* ---------- names ---------- */
  const ADJ = 'Mossy Misty Sunny Sleepy Lucky Dusty Ferny Stormy Golden Hidden Quiet Wandering Tangled Muddy Curious Midnight Bright Drifting Humble Velvet Amber Restless Glowing Nimble'.split(' ');
  const PET = 'Toucan Sloth Macaw Jaguar Moth Frog Tapir Gecko Otter Heron Coati Beetle Tamarin Iguana Kinkajou Ocelot Parakeet Newt Capybara Lemur Firefly Mantis Tortoise Fern'.split(' ');
  const madeUp = id => { let v = 2166136261; for (const c of String(id)) v = Math.imul(v ^ c.charCodeAt(0), 16777619) >>> 0; return ADJ[v % ADJ.length] + ' ' + PET[(v >>> 9) % PET.length] + ' ' + (10 + (v >>> 17) % 90); }; // the number keeps two guests from sharing a name
  const tidy = s => String(s || '').replace(/[^\p{L}\p{N} _.'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16).trim();
  const okShown = s => { const n = tidy(s); return n && !(A && A.badName(n)) ? n : ''; };
  const isUser = () => !!(A && A.state === 'user' && A.name);
  const myName = () => isUser() ? A.name : okShown(ls.get('lbname'));

  /* ---------- streaks and bests travel with the account ---------- */
  const NUM = ['streak', 'beststreak', 'best', 'played', 'sum'];
  function localPro() { const p = { lastDay: ls.get('lastDay') || '' }; NUM.forEach(k => { p[k] = Number(ls.get(k) || 0); }); const t = ls.get('daily_' + O.dayKey()); if (t) p.day = { k: O.dayKey(), v: t }; if (ls.get('lbname')) p.lbname = ls.get('lbname'); return p; }
  function syncPro() {
    if (!CS || !CS.setPro) return;
    const st = CS.get(), m = CS.mergePro(st.pro, localPro()), before = localPro();
    if (m.lastDay) ls.set('lastDay', m.lastDay);
    NUM.forEach(k => { if (m[k]) ls.set(k, String(m[k])); });
    if (m.lbname) ls.set('lbname', m.lbname);
    if (m.day && m.day.k === O.dayKey() && !ls.get('daily_' + m.day.k)) ls.set('daily_' + m.day.k, m.day.v); // already played today on another device
    if (JSON.stringify(m) !== JSON.stringify(st.pro)) CS.setPro(m);
    if (JSON.stringify(before) !== JSON.stringify(localPro())) O.redrawHome();
  }

  /* ---------- the public profile: name + this player's browser ids ---------- */
  let lastProf = '';
  async function pushProfile() {
    const db = O.db(); if (!db || !A || !A.uid || (A.state !== 'guest' && A.state !== 'user')) return false;
    if (!ls.get('played') && !ls.get('lbname') && !isUser()) return false; // nothing to put on a board yet
    const ref = db.doc('profiles/' + A.uid);
    try {
      const old = await ref.get(), had = old.exists ? old.data() : {}, pids = [...new Set([].concat(had.pids || [], O.me().id))].slice(-20);
      const d = { n: isUser() ? '' : myName(), u: isUser() ? A.name : '', pids, at: Date.now() }, sig = JSON.stringify([d.n, d.u, d.pids]);
      if (sig === lastProf || (old.exists && sig === JSON.stringify([had.n, had.u, had.pids]))) { lastProf = sig; return true; }
      await ref.set(d); lastProf = sig; profAt = 0; return true;
    } catch (e) { return false; }
  }
  if (CS) CS.on((st, why) => { if (why === 'sync' && st.uid && st.uid === ls.get('prouid')) syncPro(); });
  if (A) A.on(() => {
    if (!A.uid || (A.state !== 'guest' && A.state !== 'user')) return;
    // logging out hands this browser to a fresh guest: the old player's streak stays with their account
    if (ls.get('loggedout')) { ls.set('loggedout', null); if (A.state === 'guest') { NUM.concat('lastDay', 'lbname', 'daily_' + O.dayKey()).forEach(k => ls.set(k, null)); O.newId(); O.redrawHome(); } }
    ls.set('prouid', A.uid); syncPro(); pushProfile();
  });

  /* ---------- reading ---------- */
  let profs = [], profAt = 0; const mem = {};
  async function loadProfiles() {
    if (Date.now() - profAt < 60000) return;
    try { const q = await O.db().collection('profiles').limit(1000).get(); profs = q.docs.map(d => Object.assign({ uid: d.id }, d.data())); profAt = Date.now(); } catch (e) { profs = []; } // names fall back to the ones on the scores
  }
  async function loadDays(keys) {
    const cache = json(ls.get(CACHE), {}), settled = keyOf(back(2)); let dirty = false;
    await Promise.all(keys.map(async k => {
      if (cache[k]) { mem[k] = { rows: cache[k], at: Infinity }; return; }
      if (mem[k] && Date.now() - mem[k].at < 45000) return;
      const q = await O.db().collection('daily/' + k + '/scores').limit(1000).get();
      if (q.fromCache && !q.docs.length) throw new Error('offline');
      const rows = q.docs.map(d => { const x = d.data() || {}; return [d.id, Number(x.score) || 0, String(x.n || '').slice(0, 16), String(x.u || ''), Number(x.t) || 0]; });
      mem[k] = { rows, at: Date.now() };
      if (k < settled && !q.fromCache) { cache[k] = rows; dirty = true; } // every time zone is done with it: never read again
    }));
    if (dirty) ls.set(CACHE, JSON.stringify(cache));
  }
  // one entry per player: their browser ids folded together, one score a day (the first finished, so replays do not count)
  function players(keys) {
    const owner = {}, P = {};
    profs.slice().sort((x, y) => (x.u ? 0 : 1) - (y.u ? 0 : 1) || (x.uid < y.uid ? -1 : 1)).forEach(p => (Array.isArray(p.pids) ? p.pids : []).forEach(id => { if (!owner[id]) owner[id] = p; }));
    const mine = new Set([O.me().id]);
    for (const k of keys) for (const [pid, score, n, uid, t] of (mem[k] || { rows: [] }).rows) {
      const own = owner[pid], id = own ? own.uid : uid || pid;
      const p = P[id] || (P[id] = { id, pid, name: '', check: false, days: {}, me: false });
      if (own) { p.name = okShown(own.u || own.n); p.check = !!(own.u && p.name); }
      if (!own && okShown(n)) p.name = okShown(n);
      if (mine.has(pid) || (A && A.uid && id === A.uid)) p.me = true;
      const was = p.days[k]; if (!was || (t && was.t ? t < was.t : score > was.s)) p.days[k] = { s: score, t };
    }
    return Object.values(P).map(p => { if (p.me && myName()) { p.name = myName(); p.check = isUser(); } if (!p.name) { p.name = madeUp(p.pid); p.made = true; } return p; });
  }
  const span = n => Array.from({ length: n }, (_, i) => keyOf(back(i))).filter(k => dateOf(k) >= new Date(...FIRST));
  const allDays = () => span(Math.round((back(0) - new Date(...FIRST)) / 864e5) + 1);
  const weekOf = ago => { const d = back(0), mon = back((d.getDay() + 6) % 7 + 7 * ago); return Array.from({ length: 7 }, (_, i) => new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i)).filter(x => x <= d && x >= new Date(...FIRST)).map(keyOf); };
  const scores = p => Object.values(p.days).map(x => x.s), sum = a => a.reduce((t, x) => t + x, 0);
  const longest = p => { const ds = Object.keys(p.days).sort(); let b = 0, r = 0, last = null; for (const k of ds) { r = last && Math.round((dateOf(k) - dateOf(last)) / 864e5) === 1 ? r + 1 : 1; last = k; b = Math.max(b, r); } return b; };
  const nDays = n => n + (n === 1 ? ' day' : ' days'), when = k => dateOf(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const rank = rows => { rows.sort((x, y) => y.v - x.v || (y.w || 0) - (x.w || 0)); rows.forEach((r, i) => { r.rank = i && r.v === rows[i - 1].v && (r.w || 0) === (rows[i - 1].w || 0) ? rows[i - 1].rank : i + 1; }); return rows; };
  const weekRows = keys => rank(players(keys).map(p => { const s = scores(p).sort((x, y) => y - x); return { p, v: sum(s.slice(0, 5)), sub: nDays(s.length) + (s.length > 5 ? ', best 5 count' : '') }; }));
  const todayRows = k => rank(players([k]).map(p => ({ p, v: scores(p)[0], sub: '' })));

  const BOARDS = {
    week: { tab: 'This week', note: 'Your best 5 dailies, Monday to Sunday. Miss a day and you are still in it.', async make() {
      const now = weekOf(0), prev = weekOf(1); await loadDays(now.concat(prev)); const last = weekRows(prev)[0];
      return { rows: weekRows(now), unit: 'pts', empty: 'A new week. Finish today’s daily to take first place.', foot: last && ['Last week’s champion', last] }; } },
    today: { tab: 'Today', note: 'Today’s seven prompts, highest score first.', async make() {
      const k = O.dayKey(), y = keyOf(back(1)); await loadDays([k, y]); const last = todayRows(y)[0];
      return { rows: todayRows(k), unit: 'pts', empty: 'Nobody has finished today’s daily yet. Be the first.', foot: last && ['Yesterday’s best', last] }; } },
    steady: { tab: 'Consistent', note: 'Best average over the last 30 days. You need 5 dailies to qualify.', async make() {
      const ks = span(30); await loadDays(ks); const ps = players(ks), me = ps.find(p => p.me), n = me ? scores(me).length : 0;
      return { rows: rank(ps.filter(p => scores(p).length >= 5).map(p => { const s = scores(p); return { p, v: Math.round(sum(s) / s.length), w: s.length, sub: nDays(s.length) + ', best ' + Math.max(...s) }; })), unit: 'avg', empty: 'Nobody has played 5 dailies in the last 30 days yet.', hint: n < 5 && 'You have ' + n + ' of 5. ' + (5 - n) + ' more to get on this board.' }; } },
    days: { tab: 'Dedicated', note: 'Most dailies ever played.', async make() {
      const ks = allDays(); await loadDays(ks); return { rows: rank(players(ks).map(p => { const l = longest(p); return { p, v: scores(p).length, w: l, sub: 'longest streak ' + l }; })), unit: 'days', empty: 'No dailies yet.' }; } },
    hall: { tab: 'Hall of fame', note: 'The highest daily scores ever. 700 is a perfect run.', async make() {
      const ks = allDays(); await loadDays(ks); return { rows: rank(players(ks).flatMap(p => Object.entries(p.days).map(([k, x]) => ({ p, v: x.s, sub: when(k) })))), unit: 'pts', empty: 'No dailies yet.' }; } },
  };

  /* ---------- the screen ---------- */
  const row = (r, unit, i) => h('li', { class: 'lbr' + (r.p.me ? ' me' : '') + (r.rank < 4 ? ' r' + r.rank : ''), style: '--i:' + Math.min(i, 14) },
    h('span', { class: 'lbn', text: String(r.rank) }),
    h('span', { class: 'lbw' }, h('span', { class: 'lbname' }, h('span', { text: r.p.name }), r.p.check && h('i', { class: 'lbck', title: 'Signed-in player', 'aria-label': 'signed-in player', text: '✓' }), r.p.me && h('em', { text: 'you' })), r.sub && h('small', { text: r.sub })),
    h('b', null, fmt(r.v), h('small', { text: unit })));
  function nameBox(done) {
    const inp = h('input', { maxlength: '16', autocomplete: 'off', 'aria-label': 'Your name on the board', placeholder: 'your name', value: okShown(ls.get('lbname')) || okShown(ls.get('name')) }), msg = h('small', { class: 'lbmsg', role: 'status' }), b = h('button', { class: 'pink', text: 'Save' });
    return h('form', { class: 'lbform', onsubmit: async e => { e.preventDefault();
      const n = tidy(inp.value); if (n.length < 2) { msg.textContent = 'Use at least 2 letters or numbers.'; return; }
      if (A && A.badName(n)) { msg.textContent = 'Pick a different name. Everyone can see this one.'; return; }
      b.disabled = true; ls.set('lbname', n); if (!ls.get('name')) { ls.set('name', n); O.me().name = n; } syncPro(); const ok = await pushProfile(); b.disabled = false; O.snd('pick'); done(ok); } }, h('div', null, inp, b), msg);
  }
  const claim = () => A && A.state === 'guest' && h('button', { class: 'small lbclaim', type: 'button', onclick: () => { document.querySelectorAll('.modal').forEach(m => m.remove()); O.openCards('#account'); }, text: 'Claim your spot with a username' });
  function who(redraw) {
    if (isUser()) return h('p', { class: 'lbwho' }, 'You are ', h('b', { text: A.name }), h('i', { class: 'lbck', text: '✓' }));
    const box = h('div', { class: 'lbme' }), nm = myName();
    const show = () => box.replaceChildren(h('p', { class: 'lbwho' }, 'You are ', h('b', { text: nm || madeUp(O.me().id) }), h('button', { class: 'small', type: 'button', text: nm ? 'Change' : 'Add your name', onclick: () => { box.replaceChildren(nameBox(redraw)); box.querySelector('input').focus(); } })), ...[claim()].filter(Boolean));
    show(); return box;
  }
  let run = 0;
  function open(which) {
    which = BOARDS[which] ? which : 'week'; const my = ++run, B = BOARDS[which], body = h('div', { class: 'lbbody' }, h('p', { class: 'note lbload', text: 'Counting scores…' })), again = () => open(which);
    O.modal('board-modal', 'Daily descent', 'Leaderboard',
      h('div', { class: 'lbtabs', role: 'tablist' }, Object.entries(BOARDS).map(([k, b]) => h('button', { class: 'small tab' + (k === which ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(k === which), text: b.tab, onclick: () => { O.snd('click'); open(k); } }))),
      h('p', { class: 'note lbnote', text: B.note }), who(again), body);
    if (!O.db()) { body.replaceChildren(h('p', { class: 'note', text: O.dbState() === 'wait' ? 'Still connecting. Give it a second.' : 'Leaderboards need a connection.' })); if (O.dbState() === 'wait') setTimeout(() => { if (my === run && body.isConnected) again(); }, 1500); return; }
    O.timeout(loadProfiles().then(() => B.make())).then(({ rows, unit, empty, foot, hint }) => {
      if (my !== run || !body.isConnected) return;
      const top = rows.slice(0, 25), me = rows.find(r => r.p.me);
      body.replaceChildren(...[
        top.length ? h('ol', { class: 'lb' }, top.map((r, i) => row(r, unit, i))) : h('p', { class: 'note lbempty', text: empty }),
        me && !top.includes(me) && h('ol', { class: 'lb lbmine' }, row(me, unit, 0)), hint && h('p', { class: 'note', text: hint }),
        foot && h('div', { class: 'lbfoot' }, h('small', { text: foot[0] }), h('span', null, '♛ ', foot[1].p.name, foot[1].p.check && h('i', { class: 'lbck', text: '✓' })), h('b', { text: fmt(foot[1].v) }))].filter(Boolean));
    }).catch(() => { if (my === run && body.isConnected) body.replaceChildren(h('p', { class: 'note', text: 'Could not load the scores.' }), h('button', { class: 'small', type: 'button', text: 'Try again', onclick: again })); });
  }

  /* ---------- after the daily ---------- */
  async function spot() {
    const el = document.getElementById('lbspot'); if (!el || !O.db()) return;
    try {
      const wk = weekOf(0); await O.timeout(Promise.all([loadProfiles(), loadDays(wk.concat(O.dayKey()))]));
      const t = todayRows(O.dayKey()), w = weekRows(wk), a = t.find(r => r.p.me), b = w.find(r => r.p.me); if (!el.isConnected || !a) return;
      el.replaceChildren(...[h('div', { class: 'lbranks' }, h('div', null, h('b', { text: '#' + a.rank }), h('small', { text: 'of ' + t.length + ' today' })), b && h('div', null, h('b', { text: '#' + b.rank }), h('small', { text: 'of ' + w.length + ' this week' }))),
        !myName() && h('p', { text: 'Put your name on the board' }), !myName() && nameBox(ok => { spot(); if (!ok) setTimeout(() => el.append(h('small', { class: 'lbmsg', text: 'Saved. It shows for everyone from your next daily.' })), 300); }),
        h('button', { type: 'button', text: 'See the leaderboard', onclick: () => open('week') }), myName() && claim()].filter(Boolean));
      el.hidden = false;
    } catch (e) { /* the result still stands without a rank */ }
  }
  window.Board = {
    open, spot, madeUp, saved() { syncPro(); },
    // what goes on the score sheet: the name shown for it, the account it belongs to, and when it was finished
    sheet(d) { const n = myName(); if (n) d.n = n; if (A && A.uid) d.u = A.uid; d.t = Date.now(); return d; },
    async landed() { mem[O.dayKey()] = null; delete mem[O.dayKey()]; await pushProfile(); await spot(); },
  };
})();
