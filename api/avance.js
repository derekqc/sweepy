// Avance de cada persona: qué canciones ya revisó en cada lista, y qué playlists
// eligió como botones de abajo. Se guarda en Redis (Upstash) bajo su id de Spotify. Nada más.
const RURL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const RTOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const LISTA = /^(likes|[A-Za-z0-9]{22})$/;
const CANCION = /^spotify:track:[A-Za-z0-9]{22}$/;
const MAX_CANCIONES = 20000,
  MAX_LISTAS = 300,
  MAX_BOTONES = 9;
const PLAYLIST = /^[A-Za-z0-9]{22}$/;

async function redis(cmds) {
  const r = await fetch(RURL + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RTOK, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw Error('redis ' + r.status);
  const j = await r.json();
  for (const x of j) if (x.error) throw Error(x.error);
  return j.map((x) => x.result);
}

const resp = (d, status = 200) =>
  new Response(JSON.stringify(d), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

// Quién llama: se pregunta a Spotify con su propio permiso. El resultado se recuerda
// 50 minutos (casi lo que dura el permiso) con el hash del permiso, nunca con el permiso en claro.
async function usuario(req) {
  const a = req.headers.get('authorization') || '';
  const t = a.startsWith('Bearer ') ? a.slice(7) : '';
  if (!t || t.length > 2000) return null;
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const [guardado] = await redis([['GET', 'tk:' + h]]);
  if (guardado) return guardado;
  const r = await fetch('https://api.spotify.com/v1/me', {
    headers: { Authorization: 'Bearer ' + t },
  });
  if (!r.ok) return null;
  const id = (await r.json())?.id;
  if (typeof id !== 'string' || !/^[^\s:]{1,128}$/.test(id)) return null;
  await redis([['SET', 'tk:' + h, id, 'EX', '3000']]);
  return id;
}

// El navegador no puede leer el encabezado Retry-After de Spotify; el servidor sí.
// Se usa solo cuando Spotify ya frenó a la persona, para decirle cuánto falta de verdad.
async function espera(req) {
  const a = req.headers.get('authorization') || '';
  if (!a.startsWith('Bearer ') || a.length > 2010) return resp({ error: 'Falta el permiso.' }, 401);
  const r = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: a } });
  const ra = +(r.headers.get('retry-after') || 0);
  let razon = null;
  if (r.status === 429) razon = (await r.json().catch(() => null))?.error?.reason ?? null;
  return resp({ st: r.status, ra: Number.isFinite(ra) ? ra : 0, razon });
}

async function manejar(req) {
  if (req.method === 'GET' && new URL(req.url).searchParams.has('espera')) return espera(req);
  if (!RURL || !RTOK) return resp({ error: 'Falta conectar la base de datos.' }, 503);
  let uid;
  try {
    uid = await usuario(req);
  } catch {
    return resp({ error: 'Base de datos no disponible.' }, 503);
  }
  if (!uid) return resp({ error: 'Permiso de Spotify no válido.' }, 401);
  const ix = 'sw:' + uid,
    clave = (s) => ix + ':' + s,
    kBot = 'bt:' + uid;
  const s = new URL(req.url).searchParams.get('s');
  try {
    if (req.method === 'GET') {
      if (s != null) {
        if (!LISTA.test(s)) return resp({ error: 'Lista no válida.' }, 400);
        const [u] = await redis([['SMEMBERS', clave(s)]]);
        return resp({ u });
      }
      const [listas, bt] = await redis([
        ['SMEMBERS', ix],
        ['GET', kBot],
      ]);
      let fij = null;
      try {
        fij = bt ? JSON.parse(bt) : null;
      } catch {}
      if (!listas.length) return resp({ listas: {}, fij });
      const n = await redis(listas.map((x) => ['SCARD', clave(x)]));
      return resp({ listas: Object.fromEntries(listas.map((x, i) => [x, n[i]])), fij });
    }
    if (req.method === 'POST') {
      let b;
      try {
        b = await req.json();
      } catch {
        return resp({ error: 'JSON no válido.' }, 400);
      }
      // Botones de playlists: se reemplaza la lista entera.
      if (b && 'fij' in b) {
        if (
          !Array.isArray(b.fij) ||
          b.fij.length > MAX_BOTONES ||
          !b.fij.every((x) => typeof x === 'string' && PLAYLIST.test(x))
        )
          return resp({ error: 'Datos no válidos.' }, 400);
        await redis([['SET', kBot, JSON.stringify([...new Set(b.fij)])]]);
        return resp({ fij: b.fij });
      }
      const add = b?.add ?? [],
        del = b?.del ?? [];
      if (
        typeof b?.s !== 'string' ||
        !LISTA.test(b.s) ||
        !Array.isArray(add) ||
        !Array.isArray(del) ||
        add.length + del.length > 100 ||
        ![...add, ...del].every((u) => typeof u === 'string' && CANCION.test(u))
      )
        return resp({ error: 'Datos no válidos.' }, 400);
      const [nListas, nCanciones, yaEsta] = await redis([
        ['SCARD', ix],
        ['SCARD', clave(b.s)],
        ['SISMEMBER', ix, b.s],
      ]);
      if (
        add.length &&
        (nCanciones + add.length > MAX_CANCIONES || (!yaEsta && nListas >= MAX_LISTAS))
      )
        return resp({ error: 'Llegaste al límite de avance guardado.' }, 413);
      const cmds = [];
      if (add.length) cmds.push(['SADD', clave(b.s), ...add], ['SADD', ix, b.s]);
      if (del.length) cmds.push(['SREM', clave(b.s), ...del]);
      cmds.push(['SCARD', clave(b.s)]);
      return resp({ c: (await redis(cmds)).at(-1) });
    }
    if (req.method === 'DELETE') {
      if (!LISTA.test(s || '')) return resp({ error: 'Lista no válida.' }, 400);
      await redis([
        ['DEL', clave(s)],
        ['SREM', ix, s],
      ]);
      return resp({ c: 0 });
    }
    return resp({ error: 'Método no permitido.' }, 405);
  } catch {
    return resp({ error: 'Base de datos no disponible.' }, 503);
  }
}

export const GET = manejar,
  POST = manejar,
  DELETE = manejar;
