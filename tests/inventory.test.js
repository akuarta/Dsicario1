const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/loadSource');

const { normUsoKey, usoTokens, resolveUsoGroup, sortUsoFifo, itemStockPool } =
  loadSource('utils/services/inventory.js');

test('normUsoKey: espacios, mayusculas, camelCase y tildes no importan', () => {
  assert.equal(normUsoKey('Freír'), 'freir');
  assert.equal(normUsoKey('  FREIR  '), 'freir');
  assert.equal(normUsoKey('UsoComo'), normUsoKey('uso como'));
  assert.equal(normUsoKey('USO  COMO'), 'usocomo');
  assert.equal(normUsoKey('PanEconomico'), normUsoKey('pan economico'));
});

test('usoTokens: lista multi-uso separada por comas o punto y coma', () => {
  assert.deepEqual(usoTokens('Freír, Cocinar'), ['freir', 'cocinar']);
  assert.deepEqual(usoTokens('Cocinar; Freír'), ['cocinar', 'freir']);
  assert.deepEqual(usoTokens(''), []);
});

test('resolveUsoGroup: el orden de la lista no cambia el grupo', () => {
  const almacen = [
    { id: 'A', nombre: 'Aceite WALA', uso: 'Freír, Cocinar' },
    { id: 'B', nombre: 'Aceite Gallo', uso: 'Cocinar, Freír' },
    { id: 'C', nombre: 'Aceite X', uso: 'Freír' },
  ];
  const ids = (g) => g.map((a) => a.id).sort();
  assert.deepEqual(ids(resolveUsoGroup(almacen, 'Freír')), ['A', 'B', 'C']);
  assert.deepEqual(ids(resolveUsoGroup(almacen, 'Cocinar')), ['A', 'B']);
  assert.deepEqual(ids(resolveUsoGroup(almacen, 'FREIR')), ['A', 'B', 'C']);
});

test('resolveUsoGroup: ingrediente con lista completa usa el primer uso', () => {
  const almacen = [
    { id: 'A', uso: 'Freír, Cocinar' },
    { id: 'B', uso: 'Cocinar' },
  ];
  assert.deepEqual(resolveUsoGroup(almacen, 'Freír, Cocinar').map((a) => a.id), ['A']);
});

test('resolveUsoGroup: fallback por nombre exacto expande a su grupo', () => {
  const almacen = [
    { id: 'A', nombre: 'Aceite WALA', uso: 'Freír' },
    { id: 'B', nombre: 'Aceite Gallo', uso: 'Freír, Cocinar' },
    { id: 'C', nombre: 'Harina', uso: '' },
  ];
  assert.deepEqual(resolveUsoGroup(almacen, 'aceite wala').map((a) => a.id).sort(), ['A', 'B']);
  assert.deepEqual(resolveUsoGroup(almacen, 'Harina').map((a) => a.id), ['C']);
  assert.deepEqual(resolveUsoGroup(almacen, 'NoExiste'), []);
});

test('sortUsoFifo: primero el mas viejo (fecha u orden de registro)', () => {
  const grupo = [
    { id: 'nuevo', fecha: '2026-12-20T00:00:00Z' },
    { id: 'viejo', fecha: '2026-01-01T00:00:00Z' },
    { id: 'sinfecha' },
  ];
  assert.deepEqual(sortUsoFifo(grupo).map((a) => a.id), ['viejo', 'nuevo', 'sinfecha']);
});

test('itemStockPool: porciones si hay conteo; si no, stock de almacen', () => {
  assert.equal(itemStockPool({ cantidadPorciones: 12, stockActual: 2 }), 12);
  assert.equal(itemStockPool({ cantidadPorciones: 0, stockActual: 5 }), 5);
  assert.equal(itemStockPool({}), 0);
});
