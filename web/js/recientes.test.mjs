import test from 'node:test';
import assert from 'node:assert/strict';
import { ordenarPorAlta } from './recientes.mjs';

test('las propiedades más recientes van primero', () => {
  const catalogo = [
    { ref: 'REF-001', alta: '2026-09-30' },
    { ref: 'REF-010', alta: '2026-12-06' },
    { ref: 'REF-005', alta: '2026-11-05' }
  ];
  assert.deepEqual(ordenarPorAlta(catalogo).map((i) => i.ref), ['REF-010', 'REF-005', 'REF-001']);
});

test('si dos propiedades comparten fecha va primero la añadida después', () => {
  const catalogo = [
    { ref: 'REF-021', alta: '2026-12-19' },
    { ref: 'REF-022', alta: '2026-12-19' },
    { ref: 'REF-023', alta: '2026-12-19' },
    { ref: 'REF-020', alta: '2026-12-06' }
  ];
  assert.deepEqual(ordenarPorAlta(catalogo).slice(0, 3).map((i) => i.ref), ['REF-023', 'REF-022', 'REF-021']);
});

test('no muta la lista original y las fechas vacías van al final', () => {
  const catalogo = [
    { ref: 'REF-001', alta: '' },
    { ref: 'REF-002', alta: '2026-12-19' },
    { ref: 'REF-003', alta: '2026-12-18' }
  ];
  const ordenado = ordenarPorAlta(catalogo);
  assert.deepEqual(catalogo.map((i) => i.ref), ['REF-001', 'REF-002', 'REF-003']);
  assert.deepEqual(ordenado.map((i) => i.ref), ['REF-002', 'REF-003', 'REF-001']);
});
