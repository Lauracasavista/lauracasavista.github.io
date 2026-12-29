// Pruebas de las Functions de Appwrite (panel-github y borrar-cuenta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const panel = require('./panel-github/index.js');
const borrar = require('./borrar-cuenta/index.js');

const ENV = {
  GH_TOKEN: 'token-de-prueba',
  REPO_OWNER: 'Leynad2001',
  REPO_NAME: 'shadowdesign-src',
  REPO_BRANCH: 'main',
  BASE_PATH: 'PROYECTOS/activos/INMOBILIARIA_WEB',
  APPWRITE_FUNCTION_API_ENDPOINT: 'https://cloud.appwrite.io/v1',
  APPWRITE_FUNCTION_PROJECT_ID: 'proyecto-prueba'
};

function resFalso() {
  return {
    salida: null,
    json(datos, estado = 200) {
      this.salida = { estado, datos };
      return this.salida;
    },
    text(texto, estado = 200) {
      this.salida = { estado, texto };
      return this.salida;
    }
  };
}

function peticion(extra = {}) {
  return {
    method: 'GET',
    path: '/',
    headers: {
      'x-appwrite-user-id': 'u-admin',
      'x-appwrite-key': 'clave-efimera'
    },
    ...extra
  };
}

function jsonRespuesta(datos, estado = 200) {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { 'Content-Type': 'application/json' }
  });
}

function fetchAdmin(extra = async () => jsonRespuesta({}, 404)) {
  return async (url, opciones = {}) => {
    const texto = String(url);
    if (texto.includes('/users/')) {
      if (texto.endsWith('/u-admin')) return jsonRespuesta({ $id: 'u-admin', labels: ['admin'] });
      if (texto.endsWith('/u-visita')) return jsonRespuesta({ $id: 'u-visita', labels: [] });
      return jsonRespuesta({ message: 'no encontrado' }, 404);
    }
    return extra(texto, opciones);
  };
}

test('panel-github rechaza a quien no ha iniciado sesión', async () => {
  const res = resFalso();
  await panel.manejar({ req: peticion({ headers: {} }), res, env: ENV, fetchImpl: fetchAdmin() });
  assert.equal(res.salida.estado, 401);
});

test('panel-github rechaza una cuenta sin etiqueta admin', async () => {
  const res = resFalso();
  await panel.manejar({
    req: peticion({ headers: { 'x-appwrite-user-id': 'u-visita', 'x-appwrite-key': 'k' } }),
    res,
    env: ENV,
    fetchImpl: fetchAdmin()
  });
  assert.equal(res.salida.estado, 403);
  assert.match(res.salida.datos.error, /no tiene acceso/);
});

test('panel-github /datos devuelve el catálogo al admin', async () => {
  const res = resFalso();
  const peticiones = [];
  const fetchImpl = fetchAdmin(async (url, opciones = {}) => {
    peticiones.push({ url, opciones });
    return jsonRespuesta({ inmuebles: [{ ref: 'REF-001' }] });
  });
  await panel.manejar({ req: peticion({ path: '/datos' }), res, env: ENV, fetchImpl });
  assert.equal(res.salida.estado, 200);
  assert.equal(res.salida.datos.inmuebles[0].ref, 'REF-001');
  const llamada = peticiones[0];
  assert.match(llamada.url, /^https:\/\/api\.github\.com\/repos\/Leynad2001\/shadowdesign-src\/contents\/PROYECTOS\/activos\/INMOBILIARIA_WEB\/datos\/inmuebles\.json\?ref=main$/);
  assert.equal(llamada.opciones.headers.Authorization, 'Bearer token-de-prueba');
  assert.equal(llamada.opciones.headers.Accept, 'application/vnd.github.raw');
});

test('panel-github /datos funciona en la raíz del repositorio con BASE_PATH=/', async () => {
  const res = resFalso();
  const peticiones = [];
  const fetchImpl = fetchAdmin(async (url, opciones = {}) => {
    peticiones.push({ url, opciones });
    return jsonRespuesta({ inmuebles: [] });
  });
  await panel.manejar({
    req: peticion({ path: '/datos' }),
    res,
    env: { ...ENV, BASE_PATH: '/', REPO_OWNER: 'clienta', REPO_NAME: 'casalavista-web' },
    fetchImpl
  });
  assert.equal(res.salida.estado, 200);
  assert.match(peticiones[0].url, /^https:\/\/api\.github\.com\/repos\/clienta\/casalavista-web\/contents\/datos\/inmuebles\.json\?ref=main$/);
});

test('panel-github /archivo rechaza rutas fuera de datos/', async () => {
  const res = resFalso();
  await panel.manejar({
    req: peticion({ path: '/archivo', query: { ruta: 'datos/../secretos.json' } }),
    res,
    env: ENV,
    fetchImpl: fetchAdmin()
  });
  assert.equal(res.salida.estado, 400);
  assert.match(res.salida.datos.error, /Ruta no permitida/);
});

test('panel-github /archivo devuelve bytes en base64', async () => {
  const res = resFalso();
  const fetchImpl = fetchAdmin(async () => new Response(new Uint8Array([9, 8, 7]), { status: 200 }));
  await panel.manejar({
    req: peticion({ path: '/archivo', query: { ruta: 'datos/fotos/REF-001/1.jpg' } }),
    res,
    env: ENV,
    fetchImpl
  });
  assert.equal(res.salida.estado, 200);
  assert.equal(res.salida.datos.bytesBase64, Buffer.from([9, 8, 7]).toString('base64'));
});

test('panel-github /lote guarda un solo commit con texto, bytes y borrado', async () => {
  const res = resFalso();
  const llamadas = [];
  const fetchImpl = fetchAdmin(async (url, opciones = {}) => {
    llamadas.push({ url, opciones });
    const metodo = opciones.method || 'GET';
    if (url.endsWith('/git/ref/heads/main')) return jsonRespuesta({ object: { sha: 'base-sha' } });
    if (url.includes('/git/commits/base-sha')) return jsonRespuesta({ tree: { sha: 'base-tree' } });
    if (url.endsWith('/git/blobs') && metodo === 'POST') {
      return jsonRespuesta({ sha: `blob-${llamadas.length}` });
    }
    if (url.endsWith('/git/trees') && metodo === 'POST') {
      return jsonRespuesta({ sha: 'nuevo-arbol' });
    }
    if (url.endsWith('/git/commits') && metodo === 'POST') {
      return jsonRespuesta({ sha: 'abcdef1234567890' });
    }
    if (url.includes('/git/refs/heads/main') && metodo === 'PATCH') {
      return jsonRespuesta({ ref: 'refs/heads/main' });
    }
    return jsonRespuesta({}, 404);
  });

  await panel.manejar({
    req: peticion({
      method: 'PUT',
      path: '/lote',
      bodyJson: {
        archivos: [
          { ruta: 'datos/inmuebles.json', texto: '{"inmuebles":[]}' },
          { ruta: 'datos/fotos/REF-001/1.jpg', bytesBase64: Buffer.from([1, 2, 3]).toString('base64') },
          { ruta: 'datos/fotos/REF-001/2.jpg', borrar: true }
        ]
      }
    }),
    res,
    env: ENV,
    fetchImpl
  });

  assert.equal(res.salida.estado, 200);
  assert.deepEqual(res.salida.datos, { ok: true, commit: 'abcdef1', publicado: false, vivo: false });
  const commits = llamadas.filter((l) => l.url.endsWith('/git/commits') && (l.opciones.method || 'GET') === 'POST');
  assert.equal(commits.length, 1);
  const cuerpo = JSON.parse(commits[0].opciones.body);
  assert.equal(cuerpo.parents[0], 'base-sha');
  const parches = llamadas.filter((l) => l.opciones.method === 'PATCH');
  assert.equal(parches.length, 1);
  const arbol = JSON.parse(llamadas.find((l) => l.url.endsWith('/git/trees')).opciones.body);
  assert.equal(arbol.tree.length, 3);
  assert.deepEqual(arbol.tree[2], {
    path: 'PROYECTOS/activos/INMOBILIARIA_WEB/datos/fotos/REF-001/2.jpg',
    mode: '100644',
    type: 'blob',
    sha: null
  });
});

test('panel-github /lote rechaza lotes vacíos sin llamar a GitHub', async () => {
  const res = resFalso();
  let llamadasGitHub = 0;
  const fetchImpl = fetchAdmin(async () => {
    llamadasGitHub += 1;
    return jsonRespuesta({});
  });
  await panel.manejar({ req: peticion({ method: 'PUT', path: '/lote', bodyJson: { archivos: [] } }), res, env: ENV, fetchImpl });
  assert.equal(res.salida.estado, 400);
  assert.equal(llamadasGitHub, 0);
});

test('borrar-cuenta elimina solo al usuario de la sesión e ignora el cuerpo', async () => {
  const res = resFalso();
  let vista = null;
  const fetchImpl = async (url, opciones) => {
    vista = { url, opciones };
    return new Response(null, { status: 204 });
  };
  await borrar.manejar({
    req: {
      method: 'DELETE',
      headers: { 'x-appwrite-user-id': 'u-propio', 'x-appwrite-key': 'k' },
      bodyJson: { userId: 'u-ajeno' }
    },
    res,
    env: ENV,
    fetchImpl
  });
  assert.equal(res.salida.estado, 200);
  assert.deepEqual(res.salida.datos, { ok: true });
  assert.match(vista.url, /\/users\/u-propio$/);
  assert.equal(vista.opciones.method, 'DELETE');
  assert.equal(vista.opciones.headers['x-appwrite-key'], 'k');
});

test('borrar-cuenta exige sesión', async () => {
  const res = resFalso();
  await borrar.manejar({ req: { headers: {} }, res, env: ENV, fetchImpl: async () => new Response(null, { status: 204 }) });
  assert.equal(res.salida.estado, 401);
});

test('resolver-acceso devuelve el correo solo si la contraseña es correcta', async () => {
  const resolver = require('./borrar-cuenta/index.js');
  const llamadas = [];
  const fetchImpl = async (url, opciones = {}) => {
    llamadas.push({ url, opciones });
    if (url.includes('/users?')) {
      return jsonRespuesta({ users: [{ $id: 'casalavista', name: 'Casa a la Vista', email: 'casa@ejemplo.cu' }] });
    }
    if (url.endsWith('/account/sessions/email')) {
      const cuerpo = JSON.parse(opciones.body);
      if (cuerpo.email === 'casa@ejemplo.cu' && cuerpo.password === 'buena') {
        return jsonRespuesta({ $id: 'sesion-temporal' }, 201);
      }
      return jsonRespuesta({ message: 'Invalid credentials' }, 401);
    }
    if (url.includes('/users/casalavista/sessions/sesion-temporal')) {
      return new Response(null, { status: 204 });
    }
    return jsonRespuesta({}, 404);
  };

  const res = resFalso();
  await resolver.manejarResolver({
    req: { method: 'POST', headers: { 'x-appwrite-key': 'k' }, bodyJson: { usuario: 'casa a la vista', clave: 'buena' } },
    res,
    env: ENV,
    fetchImpl
  });
  assert.equal(res.salida.estado, 200);
  assert.equal(res.salida.datos.email, 'casa@ejemplo.cu');
  assert.ok(llamadas.some((l) => l.url.includes('/sessions/sesion-temporal') && l.opciones.method === 'DELETE'));

  const mala = resFalso();
  await resolver.manejarResolver({
    req: { method: 'POST', headers: { 'x-appwrite-key': 'k' }, bodyJson: { usuario: 'casalavista', clave: 'mala' } },
    res: mala,
    env: ENV,
    fetchImpl
  });
  assert.equal(mala.salida.estado, 401);
  assert.equal(mala.salida.datos.email, undefined);
  assert.match(mala.salida.datos.error, /incorrectos/);
});

test('resolver-acceso rechaza usuario inexistente sin tocar sesiones', async () => {
  const resolver = require('./borrar-cuenta/index.js');
  let sesiones = 0;
  const fetchImpl = async (url) => {
    if (url.includes('/users?')) return jsonRespuesta({ users: [] });
    if (url.endsWith('/account/sessions/email')) {
      sesiones += 1;
      return jsonRespuesta({}, 201);
    }
    return jsonRespuesta({}, 404);
  };
  const res = resFalso();
  await resolver.manejarResolver({
    req: { method: 'POST', headers: { 'x-appwrite-key': 'k' }, bodyJson: { usuario: 'nadie', clave: 'x' } },
    res,
    env: ENV,
    fetchImpl
  });
  assert.equal(res.salida.estado, 401);
  assert.equal(sesiones, 0);
});
