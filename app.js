const $ = (id) => document.getElementById(id),
  QS = new URLSearchParams(location.search),
  DEMO = QS.has('demo');
const LOCAL = ['127.0.0.1', 'localhost'].includes(location.hostname),
  MOVIL =
    QS.has('movil') ||
    /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
document.documentElement.classList.toggle('movil', MOVIL);
const CID = '5a029811575742aeafee10ecd37c72da',
  REDIR = location.origin + '/',
  P = DEMO ? 'demo_' : 'sw_';
const ls = {
  get: (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(P + k)) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => localStorage.setItem(P + k, JSON.stringify(v)),
  del: (k) => localStorage.removeItem(P + k),
};
const SCOPES =
  'user-library-read user-library-modify playlist-modify-private playlist-modify-public playlist-read-private playlist-read-collaborative streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state';
const PRE = 'Sweepy · ',
  N_PAP = PRE + 'Papelera',
  D_PAP = 'Lo que sacaste con Sweepy. Puedes devolver cualquier canción desde aquí.',
  VIEJAS = ['Descartadas de mis likes', 'Descartadas de mis playlists', 'Swipelist · Papelera'];
const VISTAS = ['vLogin', 'vCarga', 'vLis', 'vSwipe', 'vFin'];
let tok = ls.get('tok', null),
  ops = ls.get('ops', []),
  yo = null,
  pls = [],
  revs = {},
  pap = null,
  sets = {},
  likesTotal = 0,
  src = null,
  orden = [],
  quit = new Set(),
  cola = [],
  act = null,
  hist = [],
  nSi = 0,
  nNo = 0,
  nMv = 0;
let player = null,
  dev = null,
  ocupado = false,
  pausado = false,
  refr = null,
  turno = 0,
  gesto = null,
  listo = false,
  corriendo = false,
  err = null,
  tRe = null,
  acabo = false,
  fallo = false,
  activado = false;
const aj = () => ({ ini: +ls.get('ini', 0.3), dur: +ls.get('dur', 0), pap: ls.get('pap', true) });
function ver(v) {
  VISTAS.forEach((x) => ($(x).hidden = x !== v));
  document.documentElement.classList.toggle('swipe', v === 'vSwipe');
  const dentro = v === 'vSwipe' || v === 'vFin';
  $('atras').hidden = !dentro;
  $('logo').style.display = dentro ? 'none' : '';
  if (!dentro) {
    $('tituloCab').textContent = 'Sweepy';
    $('falta').textContent = '';
  }
}
const avisar = (m) => {
  $('aviso').textContent = m || '';
  $('aviso').hidden = !m;
};
const cargando = (t, error = false) => {
  $('cargaT').textContent = t;
  document.querySelector('.rueda').hidden = error;
  ver('vCarga');
};
const norm = (s) =>
  s
    .replace(/\$/g, 's')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .trim();
const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
$('ruri').textContent = REDIR;
$('cid').value = ls.get('cid', '') || CID;

// ---- autorización PKCE ----
const b64 = (b) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
$('bCon').onclick = async () => {
  const c = $('cid').value.trim();
  if (!/^[0-9a-f]{32}$/i.test(c))
    return avisar(
      'El Client ID tiene 32 letras y números. Cópialo otra vez desde el panel de Spotify.',
    );
  ls.set('cid', c);
  await autorizar(c);
};
async function autorizar(c) {
  const v = b64(crypto.getRandomValues(new Uint8Array(64))),
    st = b64(crypto.getRandomValues(new Uint8Array(16)));
  ls.set('v', v);
  ls.set('st', st);
  const ch = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  location.href =
    'https://accounts.spotify.com/authorize?' +
    new URLSearchParams({
      client_id: c,
      response_type: 'code',
      redirect_uri: REDIR,
      state: st,
      scope: SCOPES,
      code_challenge_method: 'S256',
      code_challenge: ch,
    });
}
async function pedirTok(b) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: ls.get('cid', '') || CID, ...b }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.error === 'invalid_grant') {
      ls.del('tok');
      tok = null;
    }
    throw Error('Spotify no aceptó la conexión: ' + (j.error_description || j.error || r.status));
  }
  tok = {
    s: j.scope || tok?.s || '',
    a: j.access_token,
    r: j.refresh_token || tok?.r,
    e: Date.now() + (j.expires_in - 60) * 1000,
  };
  ls.set('tok', tok);
}
async function token() {
  if (Date.now() > tok.e) {
    refr ??= pedirTok({ grant_type: 'refresh_token', refresh_token: tok.r }).finally(
      () => (refr = null),
    );
    await refr;
  }
  return tok.a;
}

// ---- API (simulada en ?demo) ----
// Cuando Spotify frena (429), TODOS los pedidos esperan juntos hasta que pase el freno,
// en vez de seguir insistiendo cada uno por su lado (eso alarga el castigo).
let freno = +(localStorage.getItem(P + 'cuota') || 0);
let revisada = null;
async function consultarEspera() {
  try {
    return await (
      await fetch('/api/avance?espera', { headers: { Authorization: 'Bearer ' + tok.a } })
    ).json();
  } catch {
    return null;
  }
}
const cuanto = (seg) =>
  seg >= 5400 ? `unas ${Math.round(seg / 3600)} h` : `unos ${Math.max(1, Math.ceil(seg / 60))} min`;
const frenado = () => Date.now() < freno;
async function api(m, ruta, body) {
  if (DEMO) return demo(m, ruta, body);
  for (let i = 0; i < 4; i++) {
    if (frenado() && localStorage.getItem(P + 'cuota')) {
      // Freno guardado de otra vez: se pregunta una sola vez al servidor el tiempo real (los
      // pedidos simultáneos esperan esa misma respuesta). Si Spotify ya renovó, se quita el freno.
      revisada ??= consultarEspera().then((e) => {
        if (e?.st === 200) {
          freno = 0;
          localStorage.removeItem(P + 'cuota');
        } else if (e?.st === 429 && e.ra) {
          freno = Date.now() + e.ra * 1000;
          localStorage.setItem(P + 'cuota', String(freno));
        }
      });
      await revisada;
    }
    if (frenado()) {
      const w = freno - Date.now();
      if (w > 90000)
        throw Error(
          `Spotify tiene frenada a Sweepy por exceso de pedidos. Spotify dice que vuelvas a intentar en ${cuanto(w / 1000)}; antes de eso Sweepy no le pide nada.`,
        );
      await new Promise((f) => setTimeout(f, w));
    }
    const r = await fetch(ruta.startsWith('http') ? ruta : 'https://api.spotify.com/v1' + ruta, {
      method: m,
      headers: {
        Authorization: 'Bearer ' + (await token()),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 429) {
      // El navegador casi nunca puede leer Retry-After (Spotify no lo expone), así que no se inventa
      // un tiempo: sin el dato se espera 10 s, 20 s, 40 s…
      const ra = +(r.headers.get('Retry-After') || 0),
        s = Math.max(5, ra || 10 * 2 ** i);
      freno = Math.max(freno, Date.now() + s * 1000);
      const txt = await r.text().catch(() => '');
      if (/quota/i.test(txt)) {
        // Cuota agotada: reintentar no sirve y solo alarga el castigo. El servidor lee cuánto falta.
        let rs = ra;
        if (!rs)
          try {
            const e = await consultarEspera();
            if (e.st === 429) rs = e.ra;
            else if (e.st === 200) rs = 60;
          } catch {}
        freno = Date.now() + Math.max(rs || 1800, 60) * 1000;
        localStorage.setItem(P + 'cuota', String(freno));
        throw Error(
          'Spotify agotó la cuota de pedidos de Sweepy (la comparten todos sus usuarios). ' +
            (rs
              ? `Spotify dice que se renueva en ${cuanto(rs)}.`
              : 'Spotify no dijo cuándo se renueva.') +
            ' Hasta entonces Sweepy no le pide nada; cierra la app y vuelve después.',
        );
      }
      continue;
    }
    if (r.status === 401 && i < 2) {
      tok.e = 0;
      continue;
    }
    const t = await r.text();
    let j = null;
    try {
      j = t ? JSON.parse(t) : null;
    } catch {}
    if (!r.ok) {
      const e = Error(
        r.status === 403
          ? 'Spotify no dejó hacer este cambio (403): puede ser una playlist que no es tuya, o tu cuenta no está agregada en la app.'
          : `Spotify respondió ${r.status}: ${j?.error?.message || t.slice(0, 120)}`,
      );
      e.st = r.status;
      throw e;
    }
    return j;
  }
  throw Error(
    'Spotify frenó a Sweepy por muchos pedidos seguidos. Espera unos minutos y recarga; no hace falta hacer nada más.',
  );
}
function guardarFij(f) {
  ls.set('fij', f);
  av('POST', { fij: f }).catch(() => {});
}
// Avance en el servidor de Sweepy (/api/avance), con el mismo permiso de Spotify.
async function av(m, body, q = '') {
  if (DEMO) return avDemo(m, body, q);
  for (let i = 0; i < 2; i++) {
    const r = await fetch('/api/avance' + q, {
      method: m,
      headers: {
        Authorization: 'Bearer ' + (await token()),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401 && !i) {
      tok.e = 0;
      continue;
    }
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      const e = Error(j?.error || `Sweepy no pudo guardar (${r.status}).`);
      e.st = r.status;
      throw e;
    }
    return j;
  }
}
function avDemo(m, body, q) {
  if (m !== 'GET' && window.demoCaida) throw Error('Sin conexión (simulada)');
  const S = srv();
  S.av ??= {};
  const g = () => localStorage.setItem('demo_srv', JSON.stringify(S)),
    l = new URLSearchParams(q).get('s');
  if (m === 'GET')
    return l
      ? { u: S.av[l] || [] }
      : {
          listas: Object.fromEntries(Object.entries(S.av).map(([k, v]) => [k, v.length])),
          fij: S.fij ?? null,
        };
  if (body && 'fij' in body) {
    S.fij = body.fij;
    g();
    return { fij: body.fij };
  }
  if (m === 'DELETE') {
    delete S.av[l];
    g();
    return { c: 0 };
  }
  const x = new Set(S.av[body.s] || []);
  (body.add || []).forEach((u) => x.add(u));
  (body.del || []).forEach((u) => x.delete(u));
  S.av[body.s] = [...x];
  g();
  return { c: x.size };
}
// Servidor de prueba: guarda todo en localStorage para probar recargas y "otro equipo".
let demoLog = [];
const dt = (u) => {
  if (u === 'spotify:track:zz')
    return {
      uri: u,
      id: 'zz',
      name: 'Canción de prueba 1',
      duration_ms: 200000,
      artists: [{ name: 'Artista 0' }],
      album: { images: [] },
    };
  const i = +u.split(':d')[1];
  return {
    uri: u,
    id: 'd' + i,
    name: 'Canción de prueba ' + (i + 1),
    duration_ms: 200000,
    artists: [{ name: 'Artista ' + (i % 9) }],
    album: { images: [] },
  };
};
const srv = () =>
  JSON.parse(localStorage.getItem('demo_srv') || 'null') || {
    likes: Array.from({ length: 130 }, (_, i) => 'spotify:track:d' + i),
    pl: [
      'Afro',
      'House suave',
      'BedRoom Folk',
      'Cuco, Joji y más',
      'Gym',
      'Viejas Canciones de Spotify',
      'Stoner',
      'Feelings',
      'Salsa',
    ].map((n, i) => ({
      id: 'p' + i,
      name: n,
      desc: '',
      owner: i === 8 ? 'otro' : 'yo',
      u:
        i === 0
          ? Array.from({ length: 12 }, (_, k) => 'spotify:track:d' + (100 + k))
          : i === 1
            ? ['spotify:track:zz']
            : [],
    })),
    n: 0,
  };
async function demo(m, ruta, body) {
  demoLog.push([m, ruta, body]);
  const S = srv(),
    g = () => localStorage.setItem('demo_srv', JSON.stringify(S)),
    u = new URL('http://x' + ruta),
    o = +u.searchParams.get('offset') || 0,
    lim = +u.searchParams.get('limit') || 50;
  if (m !== 'GET' && window.demoCaida) throw Error('Sin conexión (simulada)');
  if (ruta === '/me') return { id: 'yo', display_name: 'Derek' };
  if (ruta === '/me/player/devices') return { devices: window.demoDev || [] };
  if (m === 'DELETE' && window.demoFallo) {
    const e = Error('Spotify respondió 403: prueba');
    e.st = 403;
    throw e;
  }
  if (ruta.startsWith('/me/player/play') && window.demo404) {
    window.demo404 = false;
    const e = Error('x');
    e.st = 404;
    throw e;
  }
  if (ruta.startsWith('/me/player')) return null;
  if (m === 'GET' && u.pathname === '/me/tracks')
    return {
      total: S.likes.length,
      items: S.likes.slice(o, o + lim).map((x) => ({ track: dt(x) })),
      next: o + lim < S.likes.length ? `/me/tracks?limit=${lim}&offset=${o + lim}` : null,
    };
  if (u.pathname === '/me/library') {
    const x = u.searchParams.get('uris').split(',');
    if (m === 'DELETE') S.likes = S.likes.filter((t) => !x.includes(t));
    else S.likes.unshift(...x.filter((t) => !S.likes.includes(t)));
    g();
    return null;
  }
  if (m === 'GET' && u.pathname === '/me/playlists')
    return {
      items: S.pl.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.desc,
        owner: { id: p.owner },
        images: [],
        items: { total: p.u.length },
        snapshot_id: p.u.length + ':' + p.u.join('').length,
      })),
      next: null,
    };
  if (m === 'POST' && u.pathname === '/me/playlists') {
    const p = {
      id: 'n' + ++S.n,
      name: body.name,
      desc: body.description || '',
      owner: 'yo',
      u: [],
    };
    S.pl.unshift(p);
    g();
    return { id: p.id };
  }
  const pm = u.pathname.match(/^\/playlists\/([^/]+)(?:\/(items|followers))?$/);
  if (!pm) return null;
  const p = S.pl.find((x) => x.id === pm[1]);
  if (!p) {
    const e = Error('Spotify respondió 404');
    e.st = 404;
    throw e;
  }
  if (!pm[2]) {
    if (m === 'PUT') {
      if (body.name) p.name = body.name;
      if (body.description != null) p.desc = body.description;
      g();
    }
    return null;
  }
  if (pm[2] === 'followers') {
    S.pl = S.pl.filter((x) => x !== p);
    g();
    return null;
  }
  if (m === 'GET')
    return {
      total: p.u.length,
      items: p.u.slice(o, o + 100).map((x) => ({ item: dt(x) })),
      next: o + 100 < p.u.length ? `/playlists/${p.id}/items?offset=${o + 100}` : null,
    };
  if (m === 'POST') {
    p.u.splice(body.position ?? p.u.length, 0, ...body.uris);
    g();
    return { snapshot_id: 's' };
  }
  if (m === 'DELETE') {
    const x = body.items.map((i) => i.uri);
    p.u = p.u.filter((t) => !x.includes(t));
    g();
    return { snapshot_id: 's' };
  }
}

// ---- guardado en Spotify: cola de operaciones que sobrevive a cerrar la página ----
// El aviso de guardado solo se ve mientras guarda o si falla; "Guardado" se va a los 2 s.
let tEst = null;
function estado() {
  const e = $('est'),
    ocupado = err || ops.length;
  clearTimeout(tEst);
  e.className = err ? 'err' : ops.length ? 'ocup' : '';
  $('estT').textContent = err ? 'Sin guardar, reintento' : ops.length ? 'Guardando…' : 'Guardado';
  e.title = err || '';
  if (!listo) return (e.hidden = true);
  if (ocupado) {
    e.hidden = false;
    e.classList.remove('fuera');
  } else if (!e.hidden) {
    tEst = setTimeout(() => {
      e.classList.add('fuera');
      tEst = setTimeout(() => (e.hidden = true), 300);
    }, 2000);
  }
}
// Los cambios esperan 1,5 s antes de mandarse: si decides varias seguidas van juntas en un pedido,
// y si deshaces antes, ni siquiera llegan a Spotify.
let tLote = null;
const enVuelo = new Set();
function encolar(o) {
  ops.push(o);
  ls.set('ops', ops);
  estado();
  clearTimeout(tLote);
  tLote = setTimeout(procesar, 1500);
  return o;
}
function tomarLote() {
  const o = ops[0];
  if (o.k !== 'si' && o.k !== 'no') return [o];
  const max = o.k === 'no' && o.s === 'likes' ? 40 : 100,
    l = [];
  for (const x of ops) {
    if (l.length >= max || x.k !== o.k || x.s !== o.s || (x.bk !== false) !== (o.bk !== false))
      break;
    l.push(x);
  }
  return l;
}
async function ejecutarLote(l) {
  if (l.length === 1) return ejecutar(l[0]);
  const o = l[0],
    us = l.map((x) => x.u);
  if (o.k === 'si') {
    const r = await av('POST', { s: o.s, add: us });
    revs[o.s] = { c: r.c };
    return;
  }
  if (o.bk !== false) await agregarA((await papelera()).id, us);
  await quitarDe(o.s, us);
}
async function procesar() {
  if (corriendo || !listo || !ops.length) return estado();
  corriendo = true;
  err = null;
  estado();
  try {
    while (ops.length) {
      const l = tomarLote();
      l.forEach((x) => enVuelo.add(x));
      try {
        await ejecutarLote(l);
      } finally {
        l.forEach((x) => enVuelo.delete(x));
      }
      ops = ops.filter((x) => !l.includes(x));
      ls.set('ops', ops);
      estado();
    }
  } catch (e) {
    // Un error que no se arregla reintentando (permiso, dato rechazado) no debe trabar la cola:
    // se avisa, se descarta ese cambio y se sigue con los demás.
    if (e.st >= 400 && e.st < 500 && ![401, 408, 429].includes(e.st)) {
      const l = tomarLote(),
        o = l[0];
      ops = ops.filter((x) => !l.includes(x));
      ls.set('ops', ops);
      avisar(`No se pudo guardar un cambio${o?.n ? ' en ' + o.n : ''}. ${e.message}`);
      setTimeout(procesar, 0);
      return;
    }
    err = e.message;
    clearTimeout(tRe);
    tRe = setTimeout(procesar, 10000);
  } finally {
    corriendo = false;
    estado();
  }
}
async function itemsDe(id) {
  if (sets[id]) return sets[id];
  const c = cacheLeer(id, pls.find((p) => p.id === id)?.snap || pap?.snap);
  if (c && id !== pap?.id) return (sets[id] = new Set(c.filter(Boolean).map((t) => t.uri)));
  const s = new Set();
  let url = `/playlists/${id}/items?limit=100&fields=${encodeURIComponent('next,items(item(uri))')}`;
  while (url) {
    const r = await api('GET', url);
    for (const i of r.items || []) {
      const t = i.item || i.track;
      if (t?.uri) s.add(t.uri);
    }
    url = r.next;
  }
  return (sets[id] = s);
}
async function crearPl(name, description) {
  const r = await api('POST', '/me/playlists', { name, public: false, description });
  sets[r.id] = new Set();
  return { id: r.id, n: name, c: 0 };
}
// ---- caché de canciones ----
// Una lista solo se vuelve a descargar si cambió: Spotify le da una versión (snapshot_id) a cada
// playlist, y para los likes se usa total + la más reciente. Lo que Sweepy cambia se aplica al caché.
const CK = 'cc:';
let likesVer = '';
const verLikes = (it) => `${it.length}|${it[0]?.uri || ''}`;
const mini = (t) => {
  if (!t?.uri) return null;
  const im = t.album?.images || [];
  return {
    uri: t.uri,
    id: t.id,
    name: t.name,
    duration_ms: t.duration_ms,
    artists: (t.artists || []).map((a) => ({ name: a.name })),
    album: {
      images: [...new Set([im[0]?.url, im.at(-1)?.url].filter(Boolean))].map((url) => ({ url })),
    },
    added: t.added,
  };
};
function cacheLeer(id, v) {
  const c = v && ls.get(CK + id, null);
  return c && c.v === v ? c.it : null;
}
function cacheGuardar(id, v, it) {
  if (!v) return;
  const txt = JSON.stringify({ v, it: it.map(mini) });
  try {
    localStorage.setItem(P + CK + id, txt);
  } catch {
    // Sin espacio en el navegador: se borran las otras listas guardadas y se intenta otra vez.
    for (const k of Object.keys(localStorage)) if (k.startsWith(P + CK)) localStorage.removeItem(k);
    try {
      localStorage.setItem(P + CK + id, txt);
    } catch {}
  }
}
function cacheQuitar(id, us, v) {
  const c = ls.get(CK + id, null);
  if (!c) return;
  const x = new Set(us);
  c.it = c.it.filter((t) => t && !x.has(t.uri));
  c.v = id === 'likes' ? verLikes(c.it) : v;
  if (id === 'likes') likesVer = c.v;
  if (!c.v) return ls.del(CK + id);
  ls.set(CK + id, c);
  const pl = pls.find((p) => p.id === id);
  if (pl && v) pl.snap = v;
}
const cacheBorrar = (id) => ls.del(CK + id);
async function bajarLista(p) {
  const v = p.id === 'likes' ? likesVer : p.snap,
    c = cacheLeer(p.id, v);
  if (c) return c;
  const it = [];
  if (p.id === 'likes') {
    let url = '/me/tracks?limit=50';
    while (url) {
      const r = await api('GET', url);
      for (const i of r.items || []) if (i.track) it.push({ ...i.track, added: i.added_at });
      $('cargaT').textContent = `Cargando ${p.n}… ${it.length} de ${r.total}`;
      url = r.next;
    }
    likesVer = verLikes(it);
    cacheGuardar('likes', likesVer, it);
  } else {
    let url = `/playlists/${p.id}/items?limit=100&fields=${encodeURIComponent('next,total,items(added_at,item(uri,id,name,duration_ms,artists(name),album(images)))')}`;
    while (url) {
      const r = await api('GET', url);
      for (const i of r.items || []) {
        const t = i.item || i.track;
        it.push(t ? { ...t, added: i.added_at } : null);
      }
      $('cargaT').textContent = `Cargando ${p.n}… ${it.length} de ${r.total ?? it.length}`;
      url = r.next;
    }
    cacheGuardar(p.id, v, it);
  }
  return it;
}

async function papelera() {
  pap ??= await crearPl(N_PAP, D_PAP);
  $('bPap').hidden = false;
  $('bPap').href = 'https://open.spotify.com/playlist/' + pap.id;
  return pap;
}
async function darLike(u) {
  cacheBorrar('likes');
  try {
    await api('PUT', '/me/library?uris=' + encodeURIComponent(u));
  } catch (e) {
    if (e.st !== 404 && e.st !== 405) throw e;
    await api('PUT', '/me/tracks?ids=' + u.split(':')[2]);
  }
}
// Spotify cambió estas rutas en 2026: se prueba la nueva y, si no la acepta, la anterior.
const otraForma = (e) => [400, 404, 405].includes(e.st);
// Acepta una canción o varias: varias van en un solo pedido.
async function quitarDe(s, u) {
  const us = [].concat(u);
  if (s === 'likes') {
    for (let i = 0; i < us.length; i += 40) {
      const g = us.slice(i, i + 40);
      try {
        await api('DELETE', '/me/library?uris=' + encodeURIComponent(g.join(',')));
      } catch (e) {
        if (!otraForma(e)) throw e;
        await api('DELETE', '/me/tracks?ids=' + g.map((x) => x.split(':')[2]).join(','));
      }
    }
    return cacheQuitar('likes', us);
  }
  let r;
  try {
    r = await api('DELETE', `/playlists/${s}/items`, { items: us.map((uri) => ({ uri })) });
  } catch (e) {
    if (!otraForma(e)) throw e;
    r = await api('DELETE', `/playlists/${s}/tracks`, { tracks: us.map((uri) => ({ uri })) });
  }
  cacheQuitar(s, us, r?.snapshot_id);
}
const devolver = (o) => {
  if (o.s === 'likes') return darLike(o.u);
  cacheBorrar(o.s);
  return api('POST', `/playlists/${o.s}/items`, {
    uris: [o.u],
    ...(o.pos != null ? { position: o.pos } : {}),
  });
};
async function agregarA(id, u) {
  const S = await itemsDe(id),
    nuevas = [...new Set([].concat(u))].filter((x) => !S.has(x));
  if (!nuevas.length) return;
  await api('POST', `/playlists/${id}/items`, { uris: nuevas });
  cacheBorrar(id);
  nuevas.forEach((x) => S.add(x));
  if (pap?.id === id) pap.c = (pap.c || 0) + nuevas.length;
  const p = pls.find((x) => x.id === id);
  if (p) p.c += nuevas.length;
}
async function sacarDe(id, u) {
  const r = await api('DELETE', `/playlists/${id}/items`, { items: [{ uri: u }] });
  sets[id]?.delete(u);
  cacheQuitar(id, [u], r?.snapshot_id);
}
async function ejecutar(o) {
  if (o.k === 'si' || o.k === 'xsi') {
    const r = await av('POST', { s: o.s, [o.k === 'si' ? 'add' : 'del']: [o.u] });
    revs[o.s] = { c: r.c };
  } else if (o.k === 'no') {
    if (o.bk !== false) await agregarA((await papelera()).id, o.u);
    await quitarDe(o.s, o.u);
  } else if (o.k === 'xno') {
    await devolver(o);
    if (o.bk !== false && pap) await sacarDe(pap.id, o.u);
  } else if (o.k === 'mv') {
    await agregarA(o.d, o.u);
    await quitarDe(o.s, o.u);
  } else if (o.k === 'xmv') {
    await devolver(o);
    await sacarDe(o.d, o.u);
  } else if (o.k === 'fin') {
    await av('DELETE', null, '?s=' + encodeURIComponent(o.s));
    delete revs[o.s];
  }
}
addEventListener('online', procesar);
// Tocar el aviso de "Sin guardar" muestra el motivo.
$('est').onclick = () => err && avisar('No se pudo guardar: ' + err + ' Sweepy reintenta solo.');

// ---- listas ----
async function iniciar() {
  cargando('Cargando tus listas…');
  const me = await api('GET', '/me');
  yo = me.id;
  await cargarListas();
  listo = true;
  procesar();
  let ya = ls.get('ya', []);
  if (LOCAL && !ya.length)
    try {
      ya = await (await fetch('ya-las-tengo.json')).json();
      if (!DEMO) ls.set('ya', ya);
    } catch {}
  window.ya = new Set(ya);
  const n = (me.display_name || '').split(' ')[0];
  if (n)
    $('hola').textContent =
      `Hola, ${n}. Elige una lista; lo que saques va a la papelera de Sweepy.`;
  mostrarListas();
  if (!ls.get('guia', false)) guia();
}
async function cargarListas() {
  let url = '/me/playlists?limit=50';
  const t = [];
  while (url) {
    const p = await api('GET', url);
    for (const x of p.items || []) if (x) t.push(x);
    url = p.next;
  }
  revs = {};
  pap = null;
  pls = [];
  const viejo = ls.get('pl', null),
    viejas = [],
    avViejos = [];
  for (const x of t) {
    const mio = x.owner?.id === yo,
      d = x.description || '',
      o = {
        id: x.id,
        n: x.name || 'Sin nombre',
        c: (x.items || x.tracks)?.total ?? 0,
        snap: x.snapshot_id,
        img: x.images?.at(-1)?.url || x.images?.[0]?.url,
      };
    const m = d.match(/(?:Sweepy|Swipelist|Limpiar mis likes)[:,] avance de ([A-Za-z0-9]+)/);
    if (mio && m) avViejos.push([o, m[1]]);
    else if (mio && x.name === N_PAP) pap ??= o;
    else if (mio && (VIEJAS.includes(x.name) || x.id === viejo)) viejas.push(o);
    else if (mio || x.collaborative) pls.push(o);
  }
  const lk = await api('GET', '/me/tracks?limit=1');
  likesTotal = lk.total ?? 0;
  likesVer = `${likesTotal}|${lk.items?.[0]?.track?.uri || ''}`;
  // Listas creadas por la versión anterior: se renombran y las papeleras viejas se juntan en una.
  try {
    const r = await av('GET');
    for (const [k, c] of Object.entries(r.listas || {})) revs[k] = { c };
    // Los botones de playlists viven en el servidor; si no hay, se sube lo de este navegador.
    if (Array.isArray(r.fij)) ls.set('fij', r.fij);
    else if (ls.get('fij', null)) guardarFij(ls.get('fij', []));
  } catch (e) {
    avisar('No pude leer tu avance guardado. ' + e.message);
    throw e;
  }
  // El avance ya no vive en playlists: las listas «Avance» viejas se suben al servidor y se borran de Spotify.
  try {
    if (avViejos.length || viejas.length) $('cargaT').textContent = 'Ordenando tus listas…';
    for (const [o, s] of avViejos) {
      const u = [...(await itemsDe(o.id))];
      let c = revs[s]?.c || 0;
      for (let i = 0; i < u.length; i += 100)
        c = (await av('POST', { s, add: u.slice(i, i + 100) })).c;
      if (u.length) revs[s] = { c };
      await api('DELETE', `/playlists/${o.id}/followers`);
    }
    if (!pap && viejas.length) {
      pap = viejas.shift();
      await api('PUT', `/playlists/${pap.id}`, { name: N_PAP, description: D_PAP });
      pap.n = N_PAP;
    }
    for (const v of viejas) {
      const u = [...(await itemsDe(v.id))],
        S = await itemsDe(pap.id),
        f = u.filter((x) => !S.has(x));
      for (let i = 0; i < f.length; i += 100) {
        await api('POST', `/playlists/${pap.id}/items`, { uris: f.slice(i, i + 100) });
        f.slice(i, i + 100).forEach((x) => S.add(x));
      }
      await api('DELETE', `/playlists/${v.id}/followers`);
    }
  } catch (e) {
    avisar(
      'No pude ordenar algunas listas viejas de Sweepy. Lo intento la próxima vez. ' + e.message,
    );
  }
  if (pap) {
    $('bPap').hidden = false;
    $('bPap').href = 'https://open.spotify.com/playlist/' + pap.id;
  }
  if (!ls.get('fij', null))
    guardarFij(
      pls
        .filter((p) => !/viejas canciones/i.test(p.n))
        .slice(0, 6)
        .map((p) => p.id),
    );
}
const icoLikes =
  '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 4.3 2.4h2c.7-1.3 2.2-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>';
function fila(s, total) {
  const li = document.createElement('li'),
    b = document.createElement('button'),
    r = revs[s.id],
    h = Math.min(r?.c || 0, total);
  const im =
    s.id === 'likes'
      ? Object.assign(document.createElement('span'), {
          className: 'mini-img lk',
          innerHTML: icoLikes,
        })
      : Object.assign(document.createElement(s.img ? 'img' : 'span'), {
          className: 'mini-img',
          alt: '',
          ...(s.img ? { src: s.img } : {}),
        });
  const fu = document.createElement('span'),
    n = document.createElement('b'),
    sm = document.createElement('small');
  fu.className = 'fu';
  n.textContent = s.n;
  sm.textContent =
    `${total} ${total === 1 ? 'canción' : 'canciones'}` + (h ? `, revisaste ${h}` : '');
  fu.append(n, sm);
  if (h) {
    const a = document.createElement('div'),
      i = document.createElement('i');
    a.className = 'av';
    i.style.width = Math.round((h / Math.max(1, total)) * 100) + '%';
    a.append(i);
    fu.append(a);
  }
  b.append(im, fu);
  b.classList.toggle('act', !!act && src?.id === s.id);
  b.onclick = () =>
    abrir(s).catch((e) => {
      avisar(e.message);
      mostrarListas();
    });
  li.append(b);
  return li;
}
function pintarFuentes() {
  const q = norm($('busF').value || '');
  $('busF').hidden = !esPC() && pls.length < 8;
  $('ckL').hidden = !window.ya?.size;
  $('fuentes').replaceChildren(
    ...(q ? [] : [fila({ id: 'likes', n: 'Mis likes' }, likesTotal)]),
    ...pls.filter((p) => norm(p.n).includes(q)).map((p) => fila(p, p.c)),
  );
}
function mostrarListas() {
  ver('vLis');
  pintarFuentes();
  pintarInicio();
  chequearSp();
}
$('busF').oninput = pintarFuentes;

// Inicio: seguir con la última lista y los números de tu avance.
function pintarInicio() {
  const c = $('inicio'),
    aMedias = Object.values(revs).filter((r) => r.c > 0),
    revisadas = aMedias.reduce((a, r) => a + r.c, 0),
    u = ls.get('ult', null),
    s =
      u === 'likes' ? { id: 'likes', n: 'Mis likes', c: likesTotal } : pls.find((p) => p.id === u);
  c.replaceChildren();
  if (s) {
    const b = document.createElement('button'),
      tx = document.createElement('span'),
      n = document.createElement('b'),
      sm = document.createElement('small'),
      falta = Math.max(0, (s.c ?? 0) - (revs[s.id]?.c || 0));
    b.className = 'seguir';
    n.textContent = 'Seguir con ' + s.n;
    sm.textContent = falta ? `Te faltan unas ${falta} canciones` : 'Ábrela para ver si queda algo';
    tx.append(n, sm);
    b.append(fila(s, s.c ?? 0).querySelector('.mini-img'), tx);
    b.onclick = () =>
      abrir(s).catch((e) => {
        avisar(e.message);
        mostrarListas();
      });
    c.append(b);
  }
  if (revisadas || pap?.c) {
    const g = document.createElement('div');
    g.className = 'nums';
    for (const [v, t] of [
      [revisadas, revisadas === 1 ? 'canción revisada' : 'canciones revisadas'],
      [aMedias.length, aMedias.length === 1 ? 'lista a medias' : 'listas a medias'],
      [pap?.c || 0, 'en la papelera'],
    ]) {
      const d = document.createElement('div'),
        b = document.createElement('b'),
        sm = document.createElement('small');
      d.className = 'num';
      b.textContent = v.toLocaleString('es');
      sm.textContent = t;
      d.append(b, sm);
      g.append(d);
    }
    c.append(g);
  }
}

// ---- columnas en la computadora ----
const mqPC = matchMedia('(min-width: 900px)'),
  mqAncho = matchMedia('(min-width: 1200px)');
const esPC = () => !MOVIL && mqPC.matches;
function acomodar() {
  const pc = esPC(),
    h = document.documentElement;
  h.classList.toggle('pc', pc);
  const destino = pc ? $('lado') : $('vLis');
  destino.append($('busF'), $('fuentes'), $('pieL'));
  h.classList.toggle('sinL', pc && ls.get('sinL', false));
  h.classList.toggle('sinR', pc && ls.get('sinR', !mqAncho.matches));
  if (listo) pintarFuentes();
}
mqPC.addEventListener('change', acomodar);
mqAncho.addEventListener('change', acomodar);
function panel(k, v) {
  const h = document.documentElement,
    x = v ?? !h.classList.contains(k);
  h.classList.toggle(k, x);
  ls.set(k, x);
}
$('bLado').onclick = () => panel('sinL');
$('bDer').onclick = () => panel('sinR');
addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'f' || !esPC() || e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  if (document.querySelector('dialog[open]')) return;
  const h = document.documentElement,
    ocultar = !(h.classList.contains('sinL') && h.classList.contains('sinR'));
  panel('sinL', ocultar);
  panel('sinR', ocultar);
});
acomodar();
$('atras').onclick = () => {
  if (ocupado) return;
  turno++;
  parar();
  act = null;
  cola = [];
  avisar('');
  mostrarListas();
};

// ---- guía y ajustes ----
function guia() {
  $('dGuia').showModal();
}
$('bGuia').onclick = guia;
$('gOk').onclick = () => {
  ls.set('guia', true);
  $('dGuia').close();
};
$('bAj').onclick = () => {
  const a = aj();
  $('ajIni').value = String(a.ini);
  $('ajDur').value = String(a.dur);
  $('ajPap').checked = a.pap;
  $('dAj').showModal();
};
$('ajCom').onclick = async () => {
  const url = location.origin + '/',
    text = 'Sweepy: ordena y limpia tu Spotify canción por canción.';
  try {
    if (navigator.share) return await navigator.share({ title: 'Sweepy', text, url });
    await navigator.clipboard.writeText(url);
    $('ajComT').textContent = 'Link copiado.';
  } catch {}
};
$('ajOk').onclick = () => {
  ls.set('ini', +$('ajIni').value);
  ls.set('dur', +$('ajDur').value);
  ls.set('pap', $('ajPap').checked);
  $('dAj').close();
};
$('ajSal').onclick = () => {
  if (
    ops.length &&
    !confirm(
      'Hay cambios sin guardar en Spotify. Si te desconectas ahora se pierden. ¿Desconectar igual?',
    )
  )
    return;
  ['tok', 'ops', 'v', 'st'].forEach(ls.del);
  location.replace('/');
};

// ---- abrir una lista ----
async function abrir(s) {
  turno++;
  parar();
  src = s;
  ls.set('ult', s.id);
  cargando(`Cargando ${s.n}…`);
  const it = await bajarLista(s);
  orden = it.map((t) => t?.uri || null);
  const tr = [],
    vistos = new Set();
  it.forEach((t, i) => {
    if (t?.uri?.startsWith('spotify:track:') && !vistos.has(t.uri)) {
      vistos.add(t.uri);
      tr.push({ ...t, pos: i });
    }
  });
  const hechos = new Set(
    revs[s.id]?.c ? (await av('GET', null, '?s=' + encodeURIComponent(s.id))).u : [],
  );
  // Avance viejo guardado solo en este navegador: se sube una vez al servidor.
  if (s.id === 'likes' && !ls.get('mig2', false)) {
    for (const [u, v] of Object.entries(ls.get('dec', {})))
      if (vistos.has(u) && !hechos.has(u) && (v === 'si' || v === 'no'))
        encolar({ k: v, s: 'likes', n: s.n, u, bk: aj().pap });
    ls.set('mig2', true);
  }
  const ult = {};
  for (const o of ops) if (o.s === s.id && o.u) ult[o.u] = o.k;
  const saltar = s.id === 'likes' && $('saltar').checked && !$('ckL').hidden,
    clave = (t) => norm(t.name) + '|' + norm(t.artists?.[0]?.name || '');
  cola = ordenar(
    tr.filter(
      (t) =>
        !hechos.has(t.uri) &&
        !['si', 'no', 'mv'].includes(ult[t.uri]) &&
        !(saltar && window.ya.has(clave(t))),
    ),
  );
  sesA = {};
  quit = new Set();
  hist = [];
  nSi = nNo = nMv = 0;
  act = null;
  $('tituloCab').textContent = s.n;
  despierta();
  if (!DEMO && !MOVIL && !player) iniPlayer();
  sig();
  if (esPC()) pintarFuentes();
}

// ---- reproductor ----
function iniPlayer() {
  window.onSpotifyWebPlaybackSDKReady = () => {
    player = new Spotify.Player({
      name: 'Sweepy',
      getOAuthToken: (cb) =>
        token()
          .then(cb)
          .catch((e) => avisar(e.message)),
      volume: ls.get('vol', 60) / 100,
    });
    player.addListener('ready', ({ device_id }) => {
      dev = device_id;
      avisar('');
      if ($('msg').dataset.rep) $('msg').textContent = $('msg').dataset.rep = '';
      if (act && !$('vSwipe').hidden) sonar();
    });
    // Si la PC se suspende o se corta la red, el reproductor se cae: se vuelve a conectar solo.
    player.addListener('not_ready', () => {
      dev = null;
      aviso('Reconectando el reproductor…');
      setTimeout(() => player.connect(), 1500);
    });
    player.addListener('player_state_changed', (st) => {
      if (st && !acabo && st.track_window?.current_track?.uri === act?.uri) iconoPausa(st.paused);
    });
    player.addListener('initialization_error', () =>
      avisar('Este navegador no puede reproducir Spotify. Prueba en Edge o Chrome.'),
    );
    player.addListener('authentication_error', () =>
      avisar('Spotify no autorizó la reproducción. Recarga la página.'),
    );
    player.addListener('account_error', () =>
      avisar('Para que suene necesitas Spotify Premium. Igual puedes decidir.'),
    );
    player.addListener('autoplay_failed', () =>
      avisar('El navegador bloqueó el audio. Toca pausa y luego reproducir.'),
    );
    player.connect();
  };
  // El navegador no deja sonar audio hasta que la persona hace clic: se activa con el primer gesto.
  const activar = () => {
    if (activado || !player?.activateElement) return;
    activado = true;
    player.activateElement().catch(() => (activado = false));
  };
  addEventListener('pointerdown', activar, true);
  addEventListener('keydown', activar, true);
  const s = document.createElement('script');
  s.src = 'https://sdk.scdn.co/spotify-player.js';
  s.onerror = () =>
    avisar('Se bloqueó el reproductor de Spotify. Si usas Brave, baja el escudo en esta página.');
  document.head.append(s);
}
function aviso(t) {
  $('msg').textContent = t;
  $('msg').dataset.rep = t ? '1' : '';
}
// En el celular la página solo controla la app de Spotify (Spotify Connect).
let pos0 = 0,
  t0 = 0,
  ini0 = 0;
function iconoPausa(p, rep) {
  pausado = p;
  acabo = !!rep;
  $('icP').hidden = p;
  $('icR').hidden = !p;
  $('pauT').textContent = rep ? 'Repetir' : p ? 'Reproducir' : 'Pausa';
  $('bPau').setAttribute('aria-label', $('pauT').textContent);
}
async function buscarDev() {
  const d = ((await api('GET', '/me/player/devices'))?.devices || []).filter(
    (x) => x.id && !x.is_restricted,
  );
  const x =
    d.find((x) => x.is_active && x.type !== 'Computer') ||
    d.find((x) => x.type === 'Smartphone') ||
    d.find((x) => x.type === 'Tablet');
  dev = x?.id || null;
  $('sinDev').hidden = !!dev;
  return dev;
}
async function sonar() {
  if ((DEMO && !MOVIL) || !act) return;
  if (!MOVIL && !dev) {
    aviso('Conectando el reproductor…');
    if (!player && !DEMO) iniPlayer();
    return;
  }
  const n = ++turno,
    t = act;
  ini0 = pos0 = Math.floor(t.duration_ms * aj().ini);
  t0 = 0;
  acabo = false;
  // Espera corta: si pasas canciones rápido, solo suena la última.
  await new Promise((f) => setTimeout(f, MOVIL ? 200 : 120));
  if (n !== turno) return;
  const toca = () =>
    api('PUT', '/me/player/play?device_id=' + encodeURIComponent(dev), {
      uris: [t.uri],
      position_ms: ini0,
    });
  try {
    if (MOVIL && !dev && !(await esperarDev(2))) return;
    for (let i = 0; ; i++) {
      if (n !== turno) return;
      try {
        await toca();
        break;
      } catch (e) {
        if (i >= 2) throw e;
        if (e.st === 404) {
          // El equipo no está activo: en el celular se busca de nuevo, en la PC se le pasa el sonido.
          if (MOVIL) {
            if (!(await buscarDev())) return;
          } else await api('PUT', '/me/player', { device_ids: [dev], play: false });
        } else if (!(e.st >= 500) && e.st !== undefined) throw e;
        await new Promise((f) => setTimeout(f, 600 * (i + 1)));
      }
    }
    if (n !== turno) return;
    t0 = Date.now();
    fallo = false;
    if ($('msg').dataset.rep) aviso('');
    iconoPausa(false);
  } catch (e) {
    if (n !== turno) return;
    fallo = true;
    avisar('No pudo sonar esta canción. ' + e.message);
  }
}
const posEst = () => pos0 + (t0 ? Date.now() - t0 : 0);
// En el celular se pregunta a Spotify cada 15 s qué está sonando (solo mientras suena), para que la barra y la pausa sean reales sin gastar pedidos.
setInterval(async () => {
  if (!MOVIL || DEMO || !act || !t0 || $('vSwipe').hidden || document.hidden || !dev || frenado())
    return;
  try {
    const st = await api('GET', '/me/player');
    if (!st || st.item?.uri !== act.uri) return;
    pos0 = st.progress_ms;
    t0 = st.is_playing ? Date.now() : 0;
    if (!acabo) iconoPausa(!st.is_playing);
  } catch {}
}, 15000);
const limite = (d) => {
  const x = rapido() ? 15 : aj().dur;
  return x ? Math.min(d - 1500, ini0 + x * 1000) : d - 1500;
};
function barra(p, d) {
  $('barra').firstElementChild.style.width = Math.min(100, (p / d) * 100) + '%';
  $('tA').textContent = fmt(p);
  $('tB').textContent = fmt(d);
}
setInterval(async () => {
  if (!act || $('vSwipe').hidden) return;
  if (MOVIL) {
    const p = posEst();
    barra(p, act.duration_ms);
    if (t0 && p > limite(act.duration_ms)) {
      pos0 = 0;
      t0 = 0;
      if (rapido() && cola.length) return despues();
      iconoPausa(true, true);
      api('PUT', '/me/player/pause').catch(() => {});
    }
    return;
  }
  if (!player) return;
  const s = await player.getCurrentState();
  if (!s) return;
  barra(s.position, s.duration);
  if (!s.paused && !acabo && s.position > limite(s.duration)) {
    if (rapido() && cola.length) return despues();
    player.pause();
    iconoPausa(true, true);
  }
}, 500);
$('barra').onclick = async (e) => {
  const r = $('barra').getBoundingClientRect();
  if (!act) return;
  const p = Math.floor(act.duration_ms * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
  ini0 = p;
  if (!MOVIL) return player?.seek(p);
  try {
    await api('PUT', '/me/player/seek?position_ms=' + p);
    pos0 = p;
    if (t0) t0 = Date.now();
  } catch (e) {
    avisar('No pude adelantar. ' + e.message);
  }
};
async function parar() {
  if (!MOVIL) return player?.pause();
  if (t0) {
    pos0 = posEst();
    t0 = 0;
    iconoPausa(true);
    await api('PUT', '/me/player/pause').catch(() => {});
  }
}
async function pausa() {
  if (acabo) return sonar();
  if (!MOVIL) {
    if (!player) return;
    player.togglePlay();
    iconoPausa(!pausado);
    return;
  }
  if (t0) return parar();
  if (!dev || !pausado || !pos0) return sonar();
  try {
    await api('PUT', '/me/player/play?device_id=' + encodeURIComponent(dev));
    t0 = Date.now();
    iconoPausa(false);
  } catch {
    dev = null;
    sonar();
  }
}
$('bPau').onclick = pausa;
$('vol').value = ls.get('vol', 60);
$('vol').oninput = () => {
  const v = +$('vol').value;
  ls.set('vol', v);
  player?.setVolume(v / 100);
};
$('bRei').onclick = () => {
  dev = null;
  sonar();
};
let luz = null;
async function despierta() {
  if (!MOVIL) return;
  try {
    luz = await navigator.wakeLock?.request('screen');
  } catch {}
}
// Al volver de Spotify, Spotify tarda un poco en aparecer como equipo: se busca varias veces.
async function esperarDev(n = 3) {
  for (let i = 0; i < n && !dev && !frenado(); i++) {
    if (i) await new Promise((f) => setTimeout(f, 2000));
    try {
      await buscarDev();
    } catch {}
  }
  return dev;
}
async function chequearSp() {
  if (!MOVIL || $('vLis').hidden) return;
  $('spAv').hidden = !!(await esperarDev(1));
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  procesar();
  if (MOVIL && !$('vLis').hidden) {
    await esperarDev();
    return chequearSp();
  }
  if (!MOVIL || !act || $('vSwipe').hidden) return;
  despierta();
  if (!dev || fallo) sonar();
});

// ---- color del álbum ----
const cv = document.createElement('canvas');
cv.width = cv.height = 10;
const cx = cv.getContext('2d', { willReadFrequently: true });
$('img').onload = () => {
  try {
    cx.drawImage($('img'), 0, 0, 10, 10);
    const d = cx.getImageData(0, 0, 10, 10).data;
    let r = 0,
      g = 0,
      b = 0,
      n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const w = 1 + (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 24;
      r += d[i] * w;
      g += d[i + 1] * w;
      b += d[i + 2] * w;
      n += w;
    }
    const k = Math.min(1, 150 / Math.max(1, ((r + g + b) / n / 3) * 1.2));
    document.documentElement.style.setProperty(
      '--amb',
      `rgb(${((r / n) * k) | 0} ${((g / n) * k) | 0} ${((b / n) * k) | 0})`,
    );
  } catch {}
};

// ---- decidir ----
const portada = (t) => t?.album?.images?.[0]?.url;
function contar() {
  const f = cola.length + (act ? 1 : 0);
  $('falta').textContent = f ? `Faltan ${f}` : '';
  $('bDes').disabled = !hist.length;
}
function pintar() {
  const c = $('carta');
  c.style.transform = '';
  c.style.opacity = '';
  c.classList.remove('entra');
  void c.offsetWidth;
  c.classList.add('entra');
  $('sSi').style.opacity = $('sNo').style.opacity = 0;
  const i = portada(act);
  if (i) $('img').src = i;
  else {
    $('img').removeAttribute('src');
    document.documentElement.style.setProperty('--amb', '#1d3a2a');
  }
  const n = portada(cola[0]);
  $('detras').style.backgroundImage =
    n && /^https:\/\/[\w.-]+\.(scdn\.co|spotifycdn\.com)\//.test(n)
      ? `url("${encodeURI(n).replace(/"/g, '%22')}")`
      : '';
  $('detras').style.opacity = cola.length ? '' : '0';
  $('tit').textContent = act.name;
  $('art').textContent = act.artists.map((a) => a.name).join(', ');
  $('abrir').href = 'https://open.spotify.com/track/' + act.id;
  barra(0, act.duration_ms || 1);
  $('msg').textContent = '';
  pintarChips();
}
function sig() {
  act = cola.shift() || null;
  contar();
  if (!act) {
    turno++;
    parar();
    return fin();
  }
  ver('vSwipe');
  pintar();
  sonar();
}
function salir(v, o) {
  if (!act || ocupado) return;
  ocupado = true;
  gesto = null;
  const t = act,
    C = $('carta');
  C.classList.remove('mov');
  navigator.vibrate?.(12);
  encolar(o);
  if (v !== 'si') quit.add(t.uri);
  if (v === 'si') nSi++;
  else if (v === 'no') nNo++;
  else nMv++;
  hist.push({ t, v, o });
  $(v === 'si' ? 'sSi' : 'sNo').style.opacity = v === 'mv' ? 0 : 1;
  C.style.transform =
    v === 'mv'
      ? 'translateY(-40%) scale(.8)'
      : `translateX(${v === 'si' ? 120 : -120}%) rotate(${v === 'si' ? 12 : -12}deg)`;
  C.style.opacity = 0;
  setTimeout(() => {
    ocupado = false;
    sig();
  }, 230);
}
const decidir = (v) =>
  act &&
  salir(v, { k: v, s: src.id, n: src.n, u: act.uri, ...(v === 'no' ? { bk: aj().pap } : {}) });
const posDe = (t) =>
  src.id !== 'likes' ? orden.slice(0, t.pos).filter((u) => u && !quit.has(u)).length : null;
function deshacer() {
  if (ocupado || !hist.length) return;
  const h = hist.pop(),
    i = ops.indexOf(h.o);
  if (i >= 0 && !enVuelo.has(h.o)) {
    ops.splice(i, 1);
    ls.set('ops', ops);
    estado();
  } else
    encolar({
      k: 'x' + h.v,
      s: src.id,
      u: h.t.uri,
      bk: h.o.bk,
      d: h.o.d,
      pos: h.v === 'si' ? null : posDe(h.t),
    });
  if (h.v !== 'si') quit.delete(h.t.uri);
  if (h.v === 'si') nSi--;
  else if (h.v === 'no') nNo--;
  else nMv--;
  if (act) cola.unshift(act);
  act = h.t;
  contar();
  ver('vSwipe');
  pintar();
  sonar();
}
$('bSi').onclick = () => decidir('si');
$('bNo').onclick = () => decidir('no');
$('bDes').onclick = deshacer;
// ---- cómo revisar: orden y modo rápido ----
let sesA = {};
const rapido = () => ls.get('rap', false);
const ORDENES = {
  lista: 'Como está la lista',
  viejas: 'Las que agregaste hace más tiempo',
  nuevas: 'Las más recientes',
  artista: 'Agrupadas por artista',
  azar: 'Al azar',
};
function ordenar(c) {
  const m = ls.get('ord', 'lista'),
    f = (t) => Date.parse(t.added || '') || 0,
    a = (t) => norm(t.artists?.[0]?.name || '');
  const x = [...c];
  if (m === 'viejas') x.sort((p, q) => f(p) - f(q));
  else if (m === 'nuevas') x.sort((p, q) => f(q) - f(p));
  else if (m === 'artista') x.sort((p, q) => a(p).localeCompare(a(q)) || p.pos - q.pos);
  else if (m === 'azar')
    for (let i = x.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [x[i], x[j]] = [x[j], x[i]];
    }
  else x.sort((p, q) => p.pos - q.pos);
  return x;
}
function abrirOrden() {
  const l = $('ordL'),
    m = ls.get('ord', 'lista');
  l.replaceChildren(
    ...Object.entries(ORDENES).map(([k, t]) => {
      const b = document.createElement('button');
      b.className = 'op';
      b.setAttribute('aria-pressed', k === m);
      b.textContent = t;
      b.onclick = () => {
        ls.set('ord', k);
        cola = ordenar(cola);
        contar();
        pintar();
        abrirOrden();
      };
      return b;
    }),
  );
  $('ordRap').checked = rapido();
  if (!$('dOrd').open) $('dOrd').showModal();
}
$('bOrd').onclick = abrirOrden;
$('ordRap').onchange = () => ls.set('rap', $('ordRap').checked);
$('ordOk').onclick = () => $('dOrd').close();

// Después: la canción va al final de la cola sin decidir nada; vuelve a salir más tarde.
function despues() {
  if (!act || ocupado || !cola.length) {
    if (act && !cola.length) $('msg').textContent = 'Es la última: decide ahora.';
    return;
  }
  ocupado = true;
  const C = $('carta');
  cola.push(act);
  C.style.transform = 'translateY(30%) scale(.85)';
  C.style.opacity = 0;
  setTimeout(() => {
    ocupado = false;
    sig();
  }, 230);
}
$('bDep').onclick = despues;
// Compartir: en el celular abre el menú del teléfono; en la computadora copia el link.
$('bCom').onclick = async () => {
  if (!act) return;
  const url = 'https://open.spotify.com/track/' + act.id,
    title = `${act.name} · ${act.artists.map((a) => a.name).join(', ')}`;
  try {
    if (MOVIL && navigator.share) return await navigator.share({ title, url });
    await navigator.clipboard.writeText(url);
    $('msg').textContent = 'Link de la canción copiado.';
  } catch (e) {
    if (e.name !== 'AbortError') $('msg').textContent = 'No pude compartir. ' + url;
  }
};
addEventListener('keydown', (e) => {
  if (
    $('vSwipe').hidden ||
    e.repeat ||
    document.querySelector('dialog[open]') ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey
  )
    return;
  if (/^[1-9]$/.test(e.key)) {
    const p = fijas()[e.key - 1];
    if (p) alternar(p);
    return;
  }
  const k = e.key.toLowerCase();
  if (e.key === 'ArrowUp' || k === 'p') {
    e.preventDefault();
    abrirDlg('agregar');
    return;
  }
  if (k === 'm') {
    abrirDlg('mover');
    return;
  }
  if (e.key === 'ArrowLeft') decidir('no');
  else if (e.key === 'ArrowRight') decidir('si');
  else if (k === 'z') deshacer();
  else if (e.key === 'ArrowDown') {
    e.preventDefault();
    despues();
  } else if (e.key === ' ') {
    e.preventDefault();
    pausa();
  }
});
const C = $('carta');
C.onpointerdown = (e) => {
  if (ocupado) return;
  gesto = e.clientX;
  C.setPointerCapture(e.pointerId);
  C.classList.add('mov');
};
C.onpointermove = (e) => {
  if (gesto === null) return;
  const d = e.clientX - gesto;
  C.style.transform = `translateX(${d}px) rotate(${d / 22}deg)`;
  $('sSi').style.opacity = Math.max(0, Math.min(1, d / 110));
  $('sNo').style.opacity = Math.max(0, Math.min(1, -d / 110));
};
C.onpointerup = (e) => {
  if (gesto === null) return;
  const d = e.clientX - gesto;
  gesto = null;
  C.classList.remove('mov');
  if (Math.abs(d) > 110) decidir(d > 0 ? 'si' : 'no');
  else {
    C.style.transform = '';
    $('sSi').style.opacity = $('sNo').style.opacity = 0;
  }
};
C.onpointercancel = () => {
  gesto = null;
  C.classList.remove('mov');
  C.style.transform = '';
  $('sSi').style.opacity = $('sNo').style.opacity = 0;
};

// ---- terminar una lista ----
function fin() {
  ver('vFin');
  $('falta').textContent = '';
  $('finT').textContent = `Terminaste ${src.n}`;
  const agr = Object.values(sesA).reduce((a, b) => a + b, 0),
    hubo = nSi || nNo || nMv || agr;
  $('finP').textContent = hubo
    ? nNo && aj().pap
      ? `Lo que sacaste está en «${N_PAP}», por si cambias de opinión.`
      : 'Así quedó esta vuelta.'
    : 'No queda nada por revisar en esta lista.';
  const g = $('finN');
  g.replaceChildren();
  g.hidden = !hubo;
  for (const [v, t, c] of [
    [nSi, 'se quedaron', 'si'],
    [nNo, 'sacaste', 'no'],
    [nMv, 'moviste', ''],
    [agr, 'agregaste a otras', ''],
  ]) {
    const d = document.createElement('div'),
      b = document.createElement('b'),
      sm = document.createElement('small');
    d.className = 'num ' + c;
    b.textContent = v;
    sm.textContent = t;
    d.append(b, sm);
    g.append(d);
  }
  // Los artistas que más sacaste y las playlists que más recibieron.
  const cuenta = (pares) =>
    Object.entries(pares.reduce((m, k) => ((m[k] = (m[k] || 0) + 1), m), {}))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
  const fuera = cuenta(hist.filter((h) => h.v === 'no').map((h) => h.t.artists?.[0]?.name || '?')),
    dest = Object.entries(sesA)
      .concat(
        cuenta(
          hist
            .filter((h) => h.v === 'mv')
            .map((h) => pls.find((p) => p.id === h.o.d)?.n || 'otra lista'),
        ),
      )
      .filter((x) => x[1] > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
  const top = $('finTop');
  top.replaceChildren();
  for (const [tit, xs] of [
    ['Artistas que más sacaste', fuera],
    ['Playlists que más recibieron', dest],
  ]) {
    if (!xs.length) continue;
    const s = document.createElement('section'),
      h = document.createElement('h3'),
      ul = document.createElement('ul');
    h.textContent = tit;
    for (const [n, c] of xs) {
      const li = document.createElement('li'),
        a = document.createElement('span'),
        b = document.createElement('b');
      a.textContent = n;
      b.textContent = c;
      li.append(a, b);
      ul.append(li);
    }
    s.append(h, ul);
    top.append(s);
  }
  top.hidden = !top.children.length;
  $('bFinDes').hidden = !hist.length;
}
$('bFinDes').onclick = deshacer;
$('bListo').onclick = () => {
  if (revs[src.id]) {
    encolar({ k: 'fin', s: src.id });
    revs[src.id].c = 0;
  }
  act = null;
  mostrarListas();
};

// ---- agregar o mover a otras playlists ----
let cont = {},
  nuevas = new Set(),
  enCurso = new Set(),
  modo = 'agregar';
const clave = (t) => norm(t.name) + '|' + norm(t.artists?.[0]?.name || '');
const mis = () => pls.filter((p) => p.id !== src?.id);
const fijas = () =>
  ls
    .get('fij', [])
    .map((i) => mis().find((p) => p.id === i))
    .filter(Boolean)
    .slice(0, 9);
const esta = (p, t) => cont[p.id] && (cont[p.id].u.has(t.uri) || cont[p.id].k.has(clave(t)));
function pintarChips() {
  const c = $('chips');
  c.replaceChildren();
  fijas().forEach((p, i) => {
    const b = document.createElement('button'),
      k = document.createElement('kbd'),
      im = document.createElement(p.img ? 'img' : 'span'),
      n = document.createElement('span'),
      si = act && esta(p, act);
    k.textContent = i + 1;
    im.className = 'ci';
    if (p.img) {
      im.src = p.img;
      im.alt = '';
    }
    n.className = 'cn';
    n.textContent = p.n;
    const m = document.createElement('i');
    m.className = 'cm';
    m.innerHTML = si ? '<svg><use href="#i-ok"/></svg>' : '<svg><use href="#i-mas"/></svg>';
    b.append(k, im, n, m);
    b.title = (si ? 'Quitar de ' : 'Agregar a ') + p.n + '. Mantén presionado para mover.';
    b.classList.toggle('en', !!si);
    b.setAttribute('aria-pressed', !!si);
    b.disabled = !!act && enCurso.has(p.id + act.uri);
    // Tocar agrega; mantener presionado medio segundo mueve la canción a esa playlist.
    let tm = null,
      largo = false;
    b.onpointerdown = () => {
      largo = false;
      tm = setTimeout(() => {
        largo = true;
        navigator.vibrate?.(20);
        mover(p);
      }, 550);
    };
    b.onpointerup = b.onpointerleave = b.onpointercancel = () => clearTimeout(tm);
    b.oncontextmenu = (e) => e.preventDefault();
    b.onclick = () => {
      if (largo) return;
      alternar(p);
      b.blur();
    };
    c.append(b);
  });
  const o = document.createElement('button');
  o.className = 'otra';
  o.innerHTML = '<svg><use href="#i-mas"/></svg>';
  o.append('Otra playlist');
  o.onclick = () => abrirDlg('agregar');
  c.append(o);
  pintarDer();
}
function pintarDer() {
  if (!esPC()) return;
  const q = norm($('busD').value || ''),
    f = fijas(),
    resto = mis().filter((p) => !f.includes(p)),
    lista = [...f, ...resto].filter((p) => norm(p.n).includes(q));
  $('desL').replaceChildren(
    ...lista.map((p) => {
      const li = document.createElement('li'),
        b = document.createElement('button'),
        m = document.createElement('button'),
        nom = document.createElement('span'),
        i = f.indexOf(p),
        si = act && esta(p, act);
      b.className = 'd';
      b.classList.toggle('en', !!si);
      b.setAttribute('aria-pressed', !!si);
      b.disabled = !!act && enCurso.has(p.id + act.uri);
      if (i >= 0) {
        const k = document.createElement('kbd');
        k.textContent = i + 1;
        b.append(k);
      }
      nom.textContent = (si ? '✓ ' : '+ ') + p.n;
      b.append(nom);
      b.title = 'Agregar a ' + p.n;
      b.onclick = () => alternar(p);
      m.className = 'mv';
      m.title = 'Mover a ' + p.n;
      m.setAttribute('aria-label', 'Mover a ' + p.n);
      m.innerHTML = '<svg><use href="#i-mov"/></svg>';
      m.onclick = () => mover(p);
      li.append(b, m);
      return li;
    }),
  );
  $('sigL').replaceChildren(
    ...cola.slice(0, 3).map((t) => {
      const li = document.createElement('li'),
        im = document.createElement('img'),
        tx = document.createElement('span'),
        n = document.createElement('b'),
        a = document.createElement('small'),
        u = t.album?.images?.at(-1)?.url || portada(t);
      im.alt = '';
      if (u) im.src = u;
      n.textContent = t.name;
      a.textContent = t.artists.map((x) => x.name).join(', ');
      tx.append(n, a);
      li.append(im, tx);
      return li;
    }),
  );
  if (!cola.length) $('sigL').innerHTML = '<li class="nada">Es la última de la lista.</li>';
  $('sesP').textContent = `${nSi} se quedan · ${nNo} fuera · ${nMv} movidas`;
}
$('busD').oninput = pintarDer;
async function leer(p) {
  if (cont[p.id]) return;
  const x = { u: new Set(), k: new Set() };
  for (const t of await bajarLista(p))
    if (t?.uri) {
      x.u.add(t.uri);
      x.k.add(clave(t));
    }
  cont[p.id] = x;
}
async function alternar(p) {
  const t = act;
  if (!t || ocupado) return;
  const id = p.id + t.uri;
  if (enCurso.has(id)) return;
  enCurso.add(id);
  const di = (m) => {
    $('msg').textContent = m;
  };
  pintarChips();
  di(`Agregando «${t.name}» a ${p.n}…`);
  try {
    await leer(p);
    const c = cont[p.id];
    if (nuevas.has(id)) {
      await sacarDe(p.id, t.uri);
      c.u.delete(t.uri);
      c.k.delete(clave(t));
      nuevas.delete(id);
      p.c--;
      di(`Saqué «${t.name}» de ${p.n}`);
      sesA[p.n] = Math.max(0, (sesA[p.n] || 0) - 1);
    } else if (esta(p, t)) di(`«${t.name}» ya estaba en ${p.n}`);
    else {
      await api('POST', `/playlists/${p.id}/items`, { uris: [t.uri] });
      c.u.add(t.uri);
      c.k.add(clave(t));
      sets[p.id]?.add(t.uri);
      nuevas.add(id);
      p.c++;
      di(`Agregué «${t.name}» a ${p.n}`);
      sesA[p.n] = (sesA[p.n] || 0) + 1;
    }
  } catch (e) {
    di('');
    avisar(`No pude cambiar ${p.n}. ${e.message}`);
  }
  enCurso.delete(id);
  pintarChips();
  if ($('dlg').open) listar();
}
function mover(p) {
  $('dlg').close();
  if (!act) return;
  cont[p.id]?.u.add(act.uri);
  salir('mv', { k: 'mv', s: src.id, n: src.n, u: act.uri, d: p.id });
  $('msg').textContent = '';
}
function fijar(p) {
  let f = ls.get('fij', []).filter((i) => pls.some((m) => m.id === i));
  if (f.includes(p.id)) f = f.filter((x) => x !== p.id);
  else if (f.length < 9) f.push(p.id);
  else {
    $('dlgT').textContent = 'Máximo 9 botones: quita uno primero';
    return;
  }
  guardarFij(f);
  pintarChips();
  listar();
}
function listar() {
  const q = norm($('bus').value),
    f = ls.get('fij', []),
    v = mis().filter((p) => norm(p.n).includes(q));
  $('plL').replaceChildren(
    ...v.map((p) => {
      const l = document.createElement('li'),
        a = document.createElement('button'),
        m = document.createElement('small');
      m.textContent = '  ' + p.c;
      a.append((modo === 'agregar' && act && esta(p, act) ? '✓ ' : '') + p.n, m);
      a.onclick = () => {
        if (modo === 'mover') return mover(p);
        $('dlg').close();
        alternar(p);
      };
      l.append(a);
      if (modo === 'agregar') {
        const z = document.createElement('button');
        z.textContent = f.includes(p.id) ? 'Quitar botón' : 'Poner botón';
        z.onclick = () => fijar(p);
        l.append(z);
      }
      return l;
    }),
  );
  const n = $('bus').value.trim();
  $('bNue').hidden = !n || pls.some((p) => norm(p.n) === norm(n));
  $('bNue').textContent = `Crear «${n}»`;
}
function abrirDlg(m) {
  if (!act || ocupado) return;
  modo = m;
  $('dlgT').textContent = m === 'mover' ? 'Mover a otra playlist' : 'Agregar a playlist';
  $('dlgS').textContent =
    m === 'mover'
      ? `La canción entra a la playlist que elijas y sale de ${src.n}.`
      : 'La canción se copia y sigue en esta lista.';
  $('bus').value = '';
  listar();
  $('dlg').showModal();
  if (!MOVIL) $('bus').focus();
}
$('bus').oninput = listar;
$('bCer').onclick = () => $('dlg').close();
$('bus').onkeydown = (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const b = $('plL').querySelector('button');
  if (b) b.click();
  else if (!$('bNue').hidden) $('bNue').click();
};
$('bNue').onclick = async () => {
  const n = $('bus').value.trim(),
    b = $('bNue');
  b.disabled = true;
  try {
    const r = await api('POST', '/me/playlists', { name: n, public: false });
    const p = { id: r.id, n, c: 0 };
    pls.unshift(p);
    cont[p.id] = { u: new Set(), k: new Set() };
    sets[p.id] = new Set();
    if (modo === 'mover') {
      b.disabled = false;
      return mover(p);
    }
    const f = ls.get('fij', []).filter((i) => pls.some((m) => m.id === i));
    if (f.length < 9) guardarFij([...f, p.id]);
    $('dlg').close();
    await alternar(p);
  } catch (e) {
    $('dlg').close();
    avisar('No pude crear la playlist. ' + e.message);
  }
  b.disabled = false;
};

// ---- arranque ----
(async () => {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has('code') || q.has('error')) {
      history.replaceState(null, '', '/');
      if (q.has('error'))
        throw Error(
          q.get('error') === 'access_denied'
            ? 'No diste el permiso en Spotify. Vuelve a tocar Conectar.'
            : 'No se dio el permiso: ' + q.get('error'),
        );
      if (q.get('state') !== ls.get('st', null))
        throw Error('La conexión no coincide. Vuelve a tocar Conectar.');
      await pedirTok({
        grant_type: 'authorization_code',
        code: q.get('code'),
        redirect_uri: REDIR,
        code_verifier: ls.get('v', ''),
      });
      ls.del('v');
      ls.del('st');
    }
    if (tok || DEMO) await iniciar();
    else ver('vLogin');
  } catch (e) {
    if (!tok && !DEMO) ver('vLogin');
    else cargando('No pude cargar. El motivo está en el aviso de arriba.', true);
    avisar(e.message);
  }
})();
