// Function de Appwrite «panel-github».
//
// Es el portero del panel de propiedades de
// Casa a la Vista. Solo responde a cuentas con la etiqueta `admin`:
//   GET  /datos                      -> datos/inmuebles.json
//   GET  /archivo?ruta=datos/...     -> { ok, bytesBase64 }
//   PUT  /lote    { archivos: [...] } -> un único commit en GitHub
//
// El token de GitHub vive en la variable secreta GH_TOKEN de la Function.
// Variables: REPO_OWNER, REPO_NAME, REPO_BRANCH, BASE_PATH y GH_TOKEN.
'use strict';

const LIMITE_ARCHIVOS = 40;

function envDe(env) {
  // BASE_PATH=/ (o .) sirve cuando el proyecto vive en la raíz de su propio
  // repositorio; sin variable o vacío se conserva la ruta de la agencia.
  let base = env.BASE_PATH === undefined || env.BASE_PATH === null
    ? 'PROYECTOS/activos/INMOBILIARIA_WEB'
    : String(env.BASE_PATH).trim();
  if (!base) base = 'PROYECTOS/activos/INMOBILIARIA_WEB';
  const raiz = base === '/' || base === '.';
  return {
    token: env.GH_TOKEN || '',
    dueno: env.REPO_OWNER || 'Leynad2001',
    repo: env.REPO_NAME || 'shadowdesign-src',
    rama: env.REPO_BRANCH || 'main',
    base: raiz ? '' : base.replace(/^\/+|\/+$/g, '')
  };
}

function normalizarRuta(relativa, basePath) {
  const limpia = String(relativa || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const maliciosa = limpia === ''
    || limpia.includes('..')
    || limpia.includes('\0')
    || /[\r\n]/.test(limpia)
    || !(limpia.startsWith('datos/') || limpia === 'web/estilos/estilos.css' || limpia === 'funciones/panel-github/index.js')
    || limpia.length > 240;
  if (maliciosa) throw new Error(`Ruta no permitida: ${relativa}`);
  return basePath ? `${basePath}/${limpia}` : limpia;
}

async function gh(env, ruta, opciones = {}, fetchImpl = fetch) {
  const datos = envDe(env);
  if (!datos.token) throw new Error('Falta configurar el secreto GH_TOKEN de la Function.');
  return fetchImpl(`https://api.github.com${ruta}`, {
    ...opciones,
    headers: {
      Authorization: `Bearer ${datos.token}`,
      Accept: opciones.aceptar || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'shadow-design-panel',
      ...(opciones.headers || {})
    }
  });
}

async function ghJson(env, ruta, opciones = {}, fetchImpl = fetch) {
  const respuesta = await gh(env, ruta, opciones, fetchImpl);
  const texto = await respuesta.text();
  if (!respuesta.ok) {
    let detalle = '';
    try {
      detalle = JSON.parse(texto).message || '';
    } catch {
      detalle = '';
    }
    throw new Error(`GitHub respondió ${respuesta.status}${detalle ? `: ${detalle}` : ''}`);
  }
  try {
    return JSON.parse(texto);
  } catch {
    throw new Error('GitHub devolvió una respuesta que no es JSON.');
  }
}

async function leerArchivo(env, relativa, fetchImpl = fetch) {
  const datos = envDe(env);
  const ruta = normalizarRuta(relativa, datos.base);
  const respuesta = await gh(env, `/repos/${datos.dueno}/${datos.repo}/contents/${encodeURI(ruta)}?ref=${encodeURIComponent(datos.rama)}`, {
    aceptar: 'application/vnd.github.raw'
  }, fetchImpl);
  if (respuesta.status === 404) return null;
  if (!respuesta.ok) {
    throw new Error(`GitHub respondió ${respuesta.status} al leer ${relativa}.`);
  }
  return Buffer.from(await respuesta.arrayBuffer());
}

function deBase64(texto) {
  const limpio = String(texto || '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(limpio) || limpio.length % 4 !== 0) {
    throw new Error('El archivo viene con bytes mal formados.');
  }
  return Buffer.from(limpio, 'base64');
}

/** Mismo id que usa la web (web/js/datos-vivos.mjs) para la foto pública. */
function idFotoPublica(ref, archivo) {
  const bruto = `f-${String(ref || '')}-${String(archivo || '')}`
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/^-+/, '');
  if (bruto.length <= 36) return bruto;
  let hash = 5381;
  for (let i = 0; i < bruto.length; i += 1) {
    hash = ((hash * 33) ^ bruto.charCodeAt(i)) >>> 0;
  }
  return `${bruto.slice(0, 27)}-${hash.toString(36)}`.slice(0, 36);
}

function mimeDeFoto(nombre) {
  const extension = String(nombre || '').split('.').pop().toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  return 'image/jpeg';
}

async function appwriteStorage(env, req, metodo, ruta, opciones = {}, fetchImpl = fetch) {
  const base = String(env.APPWRITE_FUNCTION_API_ENDPOINT || '').replace(/\/+$/, '');
  const proyecto = env.APPWRITE_FUNCTION_PROJECT_ID || '';
  const clave = ((req && req.headers) || {})['x-appwrite-key'] || '';
  if (!base || !proyecto || !clave) {
    throw new Error('Sin credenciales de Appwrite para publicar en vivo.');
  }
  return fetchImpl(`${base}${ruta}`, {
    ...opciones,
    method: metodo,
    headers: {
      'x-appwrite-project': proyecto,
      'x-appwrite-key': clave,
      ...(opciones.headers || {})
    }
  });
}

async function borrarArchivoPublico(env, req, bucket, fileId, fetchImpl) {
  const respuesta = await appwriteStorage(env, req, 'DELETE',
    `/storage/buckets/${encodeURIComponent(bucket)}/files/${encodeURIComponent(fileId)}`, {}, fetchImpl);
  if (!respuesta.ok && respuesta.status !== 404) {
    throw new Error(`Appwrite respondió ${respuesta.status} al borrar ${fileId}.`);
  }
}

async function subirArchivoPublico(env, req, bucket, { fileId, nombre, bytes, mime }, fetchImpl) {
  // Appwrite no permite cambiar el contenido de un archivo: se borra y se crea.
  await borrarArchivoPublico(env, req, bucket, fileId, fetchImpl);
  const formulario = new FormData();
  formulario.append('fileId', fileId);
  formulario.append('file', new Blob([bytes], { type: mime }), nombre);
  const respuesta = await appwriteStorage(env, req, 'POST',
    `/storage/buckets/${encodeURIComponent(bucket)}/files`, { body: formulario }, fetchImpl);
  if (!respuesta.ok) {
    let detalle = '';
    try {
      detalle = (await respuesta.json())?.message || '';
    } catch {
      detalle = '';
    }
    throw new Error(`Appwrite respondió ${respuesta.status} al subir ${fileId}${detalle ? `: ${detalle}` : ''}.`);
  }
  return respuesta.json().catch(() => null);
}

async function sincronizarPublico(env, req, archivos, fetchImpl = fetch) {
  const bucket = String(env.BUCKET_PUBLICO || '').trim();
  if (!bucket) return false;
  const tareas = [];
  let catalogo = null;
  for (const archivo of archivos) {
    if (!archivo || typeof archivo !== 'object') continue;
    const ruta = String(archivo.ruta || '');
    if (ruta === 'datos/inmuebles.json' && archivo.borrar !== true) {
      catalogo = archivo;
      continue;
    }
    const coincidencia = /^datos\/fotos\/([^/]+)\/([^/]+)$/.exec(ruta);
    if (!coincidencia) continue;
    const [, ref, nombre] = coincidencia;
    if (archivo.borrar === true) {
      tareas.push({ fileId: idFotoPublica(ref, nombre), borrar: true });
    } else {
      const bytes = archivo.bytesBase64 !== undefined
        ? deBase64(archivo.bytesBase64)
        : Buffer.from(String(archivo.texto ?? ''), 'utf8');
      tareas.push({
        fileId: idFotoPublica(ref, nombre),
        nombre,
        bytes,
        mime: mimeDeFoto(nombre)
      });
    }
  }
  let ok = true;
  for (let i = 0; i < tareas.length; i += 4) {
    const tanda = tareas.slice(i, i + 4);
    const resultados = await Promise.allSettled(tanda.map((tarea) => (tarea.borrar
      ? borrarArchivoPublico(env, req, bucket, tarea.fileId, fetchImpl)
      : subirArchivoPublico(env, req, bucket, tarea, fetchImpl))));
    if (resultados.some((resultado) => resultado.status === 'rejected')) ok = false;
  }
  if (catalogo) {
    try {
      const datos = catalogo.bytesBase64 !== undefined
        ? JSON.parse(deBase64(catalogo.bytesBase64).toString('utf8'))
        : JSON.parse(String(catalogo.texto ?? '{}'));
      const cuerpo = Buffer.from(JSON.stringify({
        version: Date.now(),
        inmuebles: Array.isArray(datos?.inmuebles) ? datos.inmuebles : []
      }), 'utf8');
      await subirArchivoPublico(env, req, bucket, {
        fileId: 'inmuebles',
        nombre: 'inmuebles.json',
        bytes: cuerpo,
        mime: 'application/json'
      }, fetchImpl);
    } catch {
      ok = false;
    }
  }
  return ok && (tareas.length > 0 || Boolean(catalogo));
}

async function confirmarLote(env, archivos, mensaje, fetchImpl = fetch) {
  const datos = envDe(env);
  const ref = await ghJson(env, `/repos/${datos.dueno}/${datos.repo}/git/ref/heads/${encodeURIComponent(datos.rama)}`, {}, fetchImpl);
  const baseSha = ref.object.sha;
  const baseCommit = await ghJson(env, `/repos/${datos.dueno}/${datos.repo}/git/commits/${baseSha}`, {}, fetchImpl);

  const entradas = [];
  const pendientes = [];
  for (const archivo of archivos) {
    const ruta = normalizarRuta(archivo.ruta, datos.base);
    if (archivo.borrar === true) {
      entradas.push({ path: ruta, mode: '100644', type: 'blob', sha: null });
      continue;
    }
    const bytes = archivo.bytesBase64 !== undefined
      ? deBase64(archivo.bytesBase64)
      : Buffer.from(String(archivo.texto ?? ''), 'utf8');
    const posicion = entradas.length;
    entradas.push(null);
    pendientes.push({ posicion, ruta, bytes });
  }
  // Sube los blobs en tandas de seis para no encadenar una llamada por foto.
  for (let i = 0; i < pendientes.length; i += 6) {
    await Promise.all(pendientes.slice(i, i + 6).map(async ({ posicion, ruta, bytes }) => {
      const blob = await ghJson(env, `/repos/${datos.dueno}/${datos.repo}/git/blobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: bytes.toString('base64'), encoding: 'base64' })
      }, fetchImpl);
      entradas[posicion] = { path: ruta, mode: '100644', type: 'blob', sha: blob.sha };
    }));
  }

  if (entradas.length === 0) return null;

  const arbol = await ghJson(env, `/repos/${datos.dueno}/${datos.repo}/git/trees`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: entradas })
  }, fetchImpl);
  const commit = await ghJson(env, `/repos/${datos.dueno}/${datos.repo}/git/commits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: mensaje, tree: arbol.sha, parents: [baseSha] })
  }, fetchImpl);
  await ghJson(env, `/repos/${datos.dueno}/${datos.repo}/git/refs/heads/${encodeURIComponent(datos.rama)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: commit.sha, force: false })
  }, fetchImpl);
  return commit.sha;
}

async function esAdmin(req, env, fetchImpl) {
  const id = (req.headers || {})['x-appwrite-user-id'] || '';
  const base = String(env.APPWRITE_FUNCTION_API_ENDPOINT || '').replace(/\/+$/, '');
  const proyecto = env.APPWRITE_FUNCTION_PROJECT_ID || '';
  const clave = (req.headers || {})['x-appwrite-key'] || '';
  if (!base || !proyecto || !clave) return false;
  const respuesta = await fetchImpl(`${base}/users/${encodeURIComponent(id)}`, {
    headers: { 'x-appwrite-key': clave, 'x-appwrite-project': proyecto }
  });
  if (!respuesta.ok) return false;
  const usuario = await respuesta.json().catch(() => null);
  return Boolean(usuario && Array.isArray(usuario.labels) && usuario.labels.includes('admin'));
}

function leerCuerpo(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object') return req.bodyJson;
  return JSON.parse(String(req.bodyText || '{}'));
}

async function manejar({ req, res, env = process.env, fetchImpl = fetch }) {
  const headers = req.headers || {};
  const userId = headers['x-appwrite-user-id'] || '';
  if (!userId) {
    return res.json({ error: 'Inicia sesión para usar el panel.' }, 401);
  }

  let admin = false;
  try {
    admin = await esAdmin(req, env, fetchImpl);
  } catch {
    admin = false;
  }
  if (!admin) {
    return res.json({ error: 'Esta cuenta no tiene acceso al panel de propiedades.' }, 403);
  }

  const metodo = String(req.method || 'GET').toUpperCase();
  const ruta = String(req.path || '/');

  if (metodo === 'GET' && ruta === '/datos') {
    const bytes = await leerArchivo(env, 'datos/inmuebles.json', fetchImpl);
    if (!bytes) return res.json({ error: 'No se encontró el catálogo.' }, 404);
    try {
      return res.json(JSON.parse(bytes.toString('utf8')));
    } catch {
      return res.json({ error: 'El catálogo del repositorio no es un JSON válido.' }, 502);
    }
  }

  if (metodo === 'GET' && ruta === '/archivo') {
    const relativa = req.query?.ruta || '';
    let bytes;
    try {
      bytes = await leerArchivo(env, relativa, fetchImpl);
    } catch (error) {
      if (/Ruta no permitida/.test(error.message)) {
        return res.json({ error: error.message }, 400);
      }
      throw error;
    }
    if (!bytes) return res.json({ error: 'No se encontró el archivo.' }, 404);
    return res.json({ ok: true, bytesBase64: bytes.toString('base64') });
  }

  if (metodo === 'PUT' && ruta === '/lote') {
    let cuerpo;
    try {
      cuerpo = leerCuerpo(req);
    } catch {
      return res.json({ error: 'Petición mal formada.' }, 400);
    }
    const archivos = Array.isArray(cuerpo.archivos) ? cuerpo.archivos : [];
    if (archivos.length === 0) return res.json({ error: 'No hay nada que guardar.' }, 400);
    if (archivos.length > LIMITE_ARCHIVOS) {
      return res.json({ error: `El lote supera el máximo de ${LIMITE_ARCHIVOS} archivos.` }, 400);
    }
    for (const archivo of archivos) {
      if (!archivo || typeof archivo !== 'object') {
        return res.json({ error: 'El lote trae un archivo mal formado.' }, 400);
      }
      try {
        normalizarRuta(archivo.ruta, envDe(env).base);
      } catch (error) {
        return res.json({ error: error.message }, 400);
      }
    }
    let sha;
    try {
      sha = await confirmarLote(env, archivos, 'Panel: cambios en el catálogo', fetchImpl);
    } catch (error) {
      if (/Ruta no permitida|mal formados/.test(error.message)) {
        return res.json({ error: error.message }, 400);
      }
      return res.json({ error: error.message || 'No se pudo guardar en GitHub.' }, 502);
    }
    // Si el panel define REPO_PUBLICO, el catálogo se copia también al sitio
    // publicado en el mismo momento: el reel de «Las más destacadas» lo lee
    // en vivo. Las fichas y las fotos siguen saliendo del generador.
    let publicado = false;
    if (env.REPO_PUBLICO) {
      const catalogo = archivos.filter((archivo) => archivo && archivo.ruta === 'datos/inmuebles.json');
      if (catalogo.length > 0) {
        try {
          const envPublico = {
            ...env,
            REPO_NAME: env.REPO_PUBLICO,
            BASE_PATH: env.BASE_PATH_PUBLICO || 'inmobiliaria'
          };
          await confirmarLote(envPublico, catalogo, 'Panel: cambios en el catálogo', fetchImpl);
          publicado = true;
        } catch {
          publicado = false;
        }
      }
    }
    let vivo = false;
    if (env.BUCKET_PUBLICO) {
      try {
        vivo = await sincronizarPublico(env, req, archivos, fetchImpl);
      } catch {
        vivo = false;
      }
    }
    return res.json({ ok: true, commit: sha ? sha.slice(0, 7) : null, publicado, vivo });
  }

  return res.json({ error: 'Ruta no encontrada.' }, 404);
}

module.exports = async function (contexto) {
  const { req, res, log, error } = contexto;
  try {
    return await manejar({ ...contexto, env: contexto.env || process.env });
  } catch (fallo) {
    if (typeof error === 'function') error(fallo && fallo.message ? fallo.message : String(fallo));
    if (typeof log === 'function') log('Fallo controlado en panel-github.');
    try {
      return res.json({ error: fallo && fallo.message ? fallo.message : 'Error interno del panel.' }, 500);
    } catch {
      return res.text('Error interno del panel.', 500);
    }
  }
};

module.exports.manejar = manejar;
module.exports.normalizarRuta = normalizarRuta;
