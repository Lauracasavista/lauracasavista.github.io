import test from 'node:test';
import assert from 'node:assert/strict';
import { validarInmueble } from './modelo.mjs';
import { fichaHTML } from './render.mjs';
import { tarjetaHTML } from '../../web/js/tarjeta.mjs';
import { seleccionarReel } from '../../web/js/reel3d.mjs';
import { guardarRemoto } from '../../web/panel/api-worker.mjs';

const config = {
  marca: { nombre: 'Inmobiliaria', color: '#106A91' },
  sitio: 'https://ejemplo.test/inmobiliaria',
  whatsapp: '5359729996',
  asesor: 'Laura Patiño'
};
const casa = {
  ref: 'REF-004', titulo: 'Casa en Vedado', tipo: 'casa', operacion: 'venta', precio: 45000,
  zona: 'Vedado', municipio: 'Plaza de la Revolución', habitaciones: 3, banos: 2, metros: 120,
  plantas: 1, caracteristicas: ['patio'], descripcion: 'Casa amplia.', fotos: ['01.jpg'],
  destacado: false, masBuscada: false, alta: '2026-12-10', estado: 'disponible',
  asesor: 'Daniel', whatsapp: '5351112222', demo: true
};

test('el WhatsApp por inmueble es opcional y se valida si viene', () => {
  assert.deepEqual(validarInmueble(casa), []);
  assert.match(validarInmueble({ ...casa, whatsapp: 'abc' }).join(' '), /WhatsApp/);
  assert.match(validarInmueble({ ...casa, whatsapp: '123' }).join(' '), /WhatsApp/);
});

test('la ficha usa el asesor y el WhatsApp del inmueble', () => {
  const html = fichaHTML(casa, config);
  assert.match(html, /<strong class="ficha-asesor__nombre">Daniel<\/strong>/);
  assert.match(html, /https:\/\/wa\.me\/5351112222\?text=/);
  assert.match(html, /data-whatsapp="5351112222"/);
  const bloque = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  const json = JSON.parse(bloque[1]);
  assert.equal(json.provider.telephone, '+5351112222');
  const sinWhatsapp = fichaHTML({ ...casa, whatsapp: undefined }, config);
  assert.match(sinWhatsapp, /https:\/\/wa\.me\/5359729996\?text=/);
});

test('la tarjeta prefiere el WhatsApp del inmueble', () => {
  const html = tarjetaHTML(casa, { whatsapp: '5350000000' });
  assert.match(html, /href="https:\/\/wa\.me\/5351112222\?text=/);
  assert.doesNotMatch(html, /5350000000/);
});

test('el reel solo muestra las marcadas como destacadas', () => {
  const lista = Array.from({ length: 20 }, (_, i) => ({
    ...casa,
    ref: `REF-${String(i + 1).padStart(3, '0')}`,
    titulo: `Casa ${i + 1}`,
    asesor: 'Laura Patiño',
    whatsapp: undefined,
    destacado: false,
    masBuscada: false,
    alta: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
    estado: 'disponible'
  }));
  lista[19] = { ...lista[19], ref: 'REF-020', masBuscada: true, alta: '2026-10-01' };
  lista[18] = { ...lista[18], ref: 'REF-019', masBuscada: true, alta: '2026-10-02' };
  lista[17] = { ...lista[17], ref: 'REF-018', masBuscada: true, alta: '2026-10-03' };
  const elegidas = seleccionarReel(lista, { 'REF-003': 9, 'REF-002': 5 });
  assert.deepEqual(elegidas.map((i) => i.ref), ['REF-018', 'REF-019', 'REF-020']);
  assert.deepEqual(seleccionarReel(lista.map((i) => ({ ...i, masBuscada: false })), {}), []);
});

test('guardarRemoto trocea lotes enormes y deja el catálogo al final', async () => {
  const llamadas = [];
  const deps = {
    config: { funcion: 'panel-github' },
    ejecutarFuncion: async (_funcion, peticion) => {
      llamadas.push(peticion);
      return { status: 'completed', responseStatusCode: 200, responseBody: JSON.stringify({ ok: true }) };
    }
  };
  await guardarRemoto([
    { ruta: 'datos/inmuebles.json', texto: 'x'.repeat(2_000_000) },
    { ruta: 'datos/fotos/REF-001/1.jpg', bytes: new Uint8Array(1_800_000) }
  ], { deps });
  assert.equal(llamadas.length, 2);
  for (const llamada of llamadas) assert.ok(llamada.body.length <= 4_000_000);
  assert.equal(JSON.parse(llamadas[0].body).archivos[0].ruta, 'datos/fotos/REF-001/1.jpg');
  assert.equal(JSON.parse(llamadas[1].body).archivos[0].ruta, 'datos/inmuebles.json');
});
