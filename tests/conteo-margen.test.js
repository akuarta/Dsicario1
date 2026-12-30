const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/loadSource');

const {
  normalizeCount,
  buildPhysicalAdjustment,
  buildCostAttribution,
  calcProductMargin,
  minPriceForMargin,
  resolveMinMarginPct,
} = loadSource('utils/services/inventory.js');

test('buildPhysicalAdjustment: físico menor que sistema genera ajuste negativo valued al lote', () => {
  const plan = buildPhysicalAdjustment({
    item: { id: 'MP1', nombre: 'Harina', costoUnitario: 10, porcionesPorUnidad: 1 },
    physicalPorciones: 85,
    systemPorciones: 90,
  });
  assert.equal(plan.diferencia, -5);
  assert.equal(plan.valor, -50);
});

test('buildPhysicalAdjustment: físico mayor genera ajuste positivo registrado', () => {
  const plan = buildPhysicalAdjustment({
    item: { id: 'MP1', nombre: 'Harina', costoUnitario: 10, porcionesPorUnidad: 1 },
    physicalPorciones: 93,
    systemPorciones: 90,
  });
  assert.equal(plan.diferencia, 3);
  assert.equal(plan.valor, 30);
});

test('buildPhysicalAdjustment: sin diferencia no crea ajuste', () => {
  assert.equal(buildPhysicalAdjustment({
    item: { id: 'MP1', costoUnitario: 10 },
    physicalPorciones: 90,
    systemPorciones: 90,
  }), null);
});

test('normalizeCount: acepta conteo en porciones positivas y rechaza inválidos', () => {
  assert.equal(normalizeCount('85'), 85);
  assert.equal(normalizeCount('0'), 0);
  assert.equal(normalizeCount('-1'), null);
  assert.equal(normalizeCount('abc'), null);
});

test('calcProductMargin: margen real al 10% con precio/costo/ajustes', () => {
  const data = calcProductMargin({
    precio: 100,
    costeDirecto: 80,
    costeDesechables: 5,
    costeMermaAtribuida: 5,
  });
  assert.equal(data.costoTotal, 90);
  assert.equal(data.margenPct, 10);
  assert.equal(data.porDebajoMinimo, false);
});

test('calcProductMargin: debajo del 10% sugiere el precio mínimo', () => {
  const data = calcProductMargin({ precio: 85, costeDirecto: 80 });
  assert.equal(data.margenPct, 5.88);
  assert.equal(data.porDebajoMinimo, true);
  assert.equal(data.precioMinimo, 88.89);
});

test('minPriceForMargin: costo / (1 - margen)', () => {
  assert.equal(minPriceForMargin(90, 10), 100);
  assert.equal(minPriceForMargin(80, 10), 88.89);
  assert.equal(minPriceForMargin(80, 0), 80);
});

test('buildCostAttribution: el faltante atribuible no puede superar el ajuste', () => {
  const plan = buildCostAttribution({ valorAjuste: -50, costeTeoricoDelPeriodo: 1000 });
  assert.equal(plan.atribuible, -50);
  assert.equal(plan.noAtribuible, 0);
});

test('resolveMinMarginPct: manda el porcentaje del servidor, 10% solo si no viene', () => {
  assert.equal(resolveMinMarginPct({ texts: { minMarginPct: 12 } }), 12);
  assert.equal(resolveMinMarginPct({}), 10);
});
