// Function de Appwrite «borrar-cuenta».
//
// Cumple dos tareas para la web inmobiliaria:
//   1) Eliminar la cuenta de quien llama: el identificador sale del encabezado
//      `x-appwrite-user-id` que añade Appwrite, nunca del cuerpo.
//   2) Resolver el acceso por nombre: POST /resolver-acceso con {usuario, clave}
//      busca la cuenta con la clave de administración, comprueba la contraseña
//      creando una sesión temporal (que borra al momento) y solo si es correcta
//      devuelve el correo. Appwrite solo acepta el correo al iniciar sesión.
'use strict';

const ERROR_CREDENCIALES = 'Usuario o contraseña incorrectos.';

function normalizar(texto) {
  return String(texto || '').trim().toLowerCase();
}

async function listarUsuarios(base, proyecto, clave, busqueda, fetchImpl) {
  const url = `${base}/users?search=${encodeURIComponent(busqueda)}&limit=25`;
  const respuesta = await fetchImpl(url, {
    headers: { 'x-appwrite-key': clave, 'x-appwrite-project': proyecto }
  });
  if (!respuesta.ok) throw new Error('No se pudo consultar las cuentas.');
  const datos = await respuesta.json().catch(() => ({}));
  return Array.isArray(datos?.users) ? datos.users : [];
}

function leerCuerpo(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object') return req.bodyJson;
  return JSON.parse(String(req.bodyText || '{}'));
}

/** Busca la cuenta por id, nombre o correo y comprueba su contraseña. */
async function manejarResolver({ req, res, env = process.env, fetchImpl = fetch }) {
  const base = String(env.APPWRITE_FUNCTION_API_ENDPOINT || '').replace(/\/+$/, '');
  const proyecto = env.APPWRITE_FUNCTION_PROJECT_ID || '';
  const clave = (req.headers || {})['x-appwrite-key'] || '';
  if (!base || !proyecto || !clave) {
    return res.json({ error: 'La función no está configurada.' }, 500);
  }

  let cuerpo = {};
  try {
    cuerpo = leerCuerpo(req);
  } catch {
    return res.json({ error: 'Petición mal formada.' }, 400);
  }
  const usuario = String(cuerpo.usuario || '').trim();
  const contrasena = String(cuerpo.clave || '');
  if (!usuario || !contrasena) {
    return res.json({ error: ERROR_CREDENCIALES }, 401);
  }

  let candidatos = [];
  try {
    candidatos = await listarUsuarios(base, proyecto, clave, usuario, fetchImpl);
  } catch {
    return res.json({ error: 'No se pudo comprobar el usuario. Inténtalo de nuevo.' }, 502);
  }
  const buscado = normalizar(usuario);
  const sinEspacios = buscado.replace(/\s+/g, '');
  const cuenta = candidatos.find((u) => normalizar(u.$id) === buscado)
    || candidatos.find((u) => normalizar(u.name) === buscado)
    || candidatos.find((u) => normalizar(u.email) === buscado)
    || candidatos.find((u) => normalizar(u.name) && normalizar(u.name).replace(/\s+/g, '') === sinEspacios);
  if (!cuenta || !cuenta.email) {
    return res.json({ error: ERROR_CREDENCIALES }, 401);
  }

  let respuestaSesion;
  try {
    respuestaSesion = await fetchImpl(`${base}/account/sessions/email`, {
      method: 'POST',
      headers: { 'x-appwrite-project': proyecto, 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 'unique()', email: cuenta.email, password: contrasena })
    });
  } catch {
    return res.json({ error: 'No se pudo comprobar el usuario. Inténtalo de nuevo.' }, 502);
  }
  if (!respuestaSesion.ok) {
    return res.json({ error: ERROR_CREDENCIALES }, 401);
  }

  let sesion = null;
  try {
    sesion = await respuestaSesion.json();
  } catch {
    sesion = null;
  }
  const idSesion = sesion?.$id;
  if (idSesion && cuenta.$id) {
    try {
      await fetchImpl(`${base}/users/${encodeURIComponent(cuenta.$id)}/sessions/${encodeURIComponent(idSesion)}`, {
        method: 'DELETE',
        headers: { 'x-appwrite-project': proyecto, 'x-appwrite-key': clave }
      });
    } catch {
      // la sesión de prueba caduca sola; no bloquea el acceso
    }
  }

  return res.json({ ok: true, email: cuenta.email });
}

async function manejar({ req, res, env = process.env, fetchImpl = fetch }) {
  const ruta = String(req.path || '/');
  if (ruta.startsWith('/resolver-acceso')) {
    return manejarResolver({ req, res, env, fetchImpl });
  }

  const id = (req.headers || {})['x-appwrite-user-id'] || '';
  if (!id) {
    return res.json({ error: 'Inicia sesión para eliminar tu cuenta.' }, 401);
  }
  const base = String(env.APPWRITE_FUNCTION_API_ENDPOINT || '').replace(/\/+$/, '');
  const proyecto = env.APPWRITE_FUNCTION_PROJECT_ID || '';
  const clave = (req.headers || {})['x-appwrite-key'] || '';
  if (!base || !proyecto || !clave) {
    return res.json({ error: 'La función no está configurada para eliminar cuentas.' }, 500);
  }

  let respuesta;
  try {
    respuesta = await fetchImpl(`${base}/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'x-appwrite-key': clave, 'x-appwrite-project': proyecto }
    });
  } catch {
    return res.json({ error: 'Sin conexión con el servicio de cuentas. Inténtalo de nuevo.' }, 502);
  }
  if (!respuesta.ok) {
    return res.json({ error: 'No se pudo eliminar la cuenta. Inténtalo de nuevo más tarde.' }, 502);
  }
  return res.json({ ok: true });
}

module.exports = async function (contexto) {
  const { res, error } = contexto;
  try {
    return await manejar({ ...contexto, env: contexto.env || process.env });
  } catch (fallo) {
    if (typeof error === 'function') error(fallo && fallo.message ? fallo.message : String(fallo));
    return res.json({ error: 'Error interno de la función de cuentas.' }, 500);
  }
};

module.exports.manejar = manejar;
module.exports.manejarResolver = manejarResolver;
