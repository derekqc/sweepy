// Pruebas del servidor de avance con Redis y Spotify simulados (sin red).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KV_REST_API_URL = 'https://redis.test';
process.env.KV_REST_API_TOKEN = 'token-de-prueba';

const db = new Map();
const cache = new Map();
let consultasASpotify = 0;
const set = (k) => db.get(k) ?? (db.set(k, new Set()), db.get(k));

const comandos = {
  GET: (k) => cache.get(k) ?? null,
  SET: (k, v) => (cache.set(k, v), 'OK'),
  SADD: (k, ...a) => {
    const s = set(k),
      n = s.size;
    a.forEach((x) => s.add(x));
    return s.size - n;
  },
  SREM: (k, ...a) => a.filter((x) => set(k).delete(x)).length,
  SCARD: (k) => db.get(k)?.size ?? 0,
  SMEMBERS: (k) => [...(db.get(k) ?? [])],
  SISMEMBER: (k, x) => (db.get(k)?.has(x) ? 1 : 0),
  DEL: (k) => (db.delete(k) ? 1 : 0),
};

globalThis.fetch = async (url, opciones) => {
  if (url === 'https://api.spotify.com/v1/me') {
    consultasASpotify++;
    const permiso = opciones.headers.Authorization.slice(7);
    const usuarios = { 'permiso-derek': 'derek', 'permiso-juan': 'juan' };
    return usuarios[permiso]
      ? new Response(JSON.stringify({ id: usuarios[permiso] }))
      : new Response('{}', { status: 401 });
  }
  const lista = JSON.parse(opciones.body);
  return new Response(JSON.stringify(lista.map(([c, ...a]) => ({ result: comandos[c](...a) }))));
};

const { GET, POST, DELETE } = await import('../api/avance.js');

const T1 = 'spotify:track:' + 'a'.repeat(22);
const T2 = 'spotify:track:' + 'b'.repeat(22);

function pedido(metodo, permiso, { q = '', cuerpo } = {}) {
  const headers = { Authorization: 'Bearer ' + permiso };
  if (cuerpo) headers['Content-Type'] = 'application/json';
  return new Request('https://sweepy.test/api/avance' + q, {
    method: metodo,
    headers,
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
}

async function llamar(fn, req) {
  const r = await fn(req);
  return { status: r.status, json: await r.json() };
}

beforeEach(() => {
  db.clear();
  cache.clear();
  consultasASpotify = 0;
});

test('rechaza un permiso que Spotify no reconoce', async () => {
  const r = await llamar(GET, pedido('GET', 'permiso-falso'));
  assert.equal(r.status, 401);
});

test('guarda, no duplica y quita canciones revisadas', async () => {
  assert.deepEqual(
    (await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { s: 'likes', add: [T1, T2] } })))
      .json,
    { c: 2 },
  );
  assert.deepEqual(
    (await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { s: 'likes', add: [T1] } })))
      .json,
    { c: 2 },
  );
  assert.deepEqual(
    (await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { s: 'likes', del: [T2] } })))
      .json,
    { c: 1 },
  );
  assert.deepEqual((await llamar(GET, pedido('GET', 'permiso-derek'))).json, {
    listas: { likes: 1 },
    fij: null,
  });
  assert.deepEqual((await llamar(GET, pedido('GET', 'permiso-derek', { q: '?s=likes' }))).json, {
    u: [T1],
  });
});

test('cada persona ve solo su propio avance', async () => {
  await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { s: 'likes', add: [T1] } }));
  const r = await llamar(GET, pedido('GET', 'permiso-juan', { q: '?s=likes' }));
  assert.deepEqual(r.json, { u: [] });
});

test('rechaza datos con formato inventado', async () => {
  const malos = [
    { s: 'likes', add: ['javascript:alert(1)'] },
    { s: '../otra-persona', add: [T1] },
    { s: 'likes', add: Array(101).fill(T1) },
    { s: 'likes', add: 'no-es-lista' },
  ];
  for (const cuerpo of malos) {
    const r = await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo }));
    assert.equal(r.status, 400, JSON.stringify(cuerpo));
  }
});

test('al terminar una lista se borra su avance', async () => {
  await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { s: 'likes', add: [T1] } }));
  await llamar(DELETE, pedido('DELETE', 'permiso-derek', { q: '?s=likes' }));
  assert.deepEqual((await llamar(GET, pedido('GET', 'permiso-derek'))).json, {
    listas: {},
    fij: null,
  });
});

test('recuerda al usuario sin guardar el permiso en claro', async () => {
  await llamar(GET, pedido('GET', 'permiso-derek'));
  await llamar(GET, pedido('GET', 'permiso-derek'));
  assert.equal(consultasASpotify, 1);
  assert.ok([...cache.keys()].every((k) => !k.includes('permiso-derek')));
});

test('guarda los botones de playlists de cada persona', async () => {
  const P1 = 'c'.repeat(22),
    P2 = 'd'.repeat(22);
  let r = await llamar(GET, pedido('GET', 'permiso-derek'));
  assert.equal(r.json.fij, null);
  r = await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { fij: [P1, P2] } }));
  assert.equal(r.status, 200);
  r = await llamar(GET, pedido('GET', 'permiso-derek'));
  assert.deepEqual(r.json.fij, [P1, P2]);
  r = await llamar(GET, pedido('GET', 'permiso-juan'));
  assert.equal(r.json.fij, null);
  r = await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { fij: ['x'] } }));
  assert.equal(r.status, 400);
  r = await llamar(POST, pedido('POST', 'permiso-derek', { cuerpo: { fij: Array(10).fill(P1) } }));
  assert.equal(r.status, 400);
});
