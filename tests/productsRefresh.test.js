const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/loadSource');

const { registerProductsRefreshHandler, triggerProductsRefresh, hasProductsRefreshHandler } =
  loadSource('utils/productsRefresh.js');

test('productsRefresh: sin handler no hace nada y devuelve false', async () => {
  assert.equal(hasProductsRefreshHandler(), false);
  assert.equal(await triggerProductsRefresh(), false);
});

test('productsRefresh: el handler registrado se ejecuta al disparar (realtime)', async () => {
  let calls = 0;
  const unregister = registerProductsRefreshHandler(async () => { calls += 1; });
  try {
    assert.equal(hasProductsRefreshHandler(), true);
    assert.equal(await triggerProductsRefresh(), true);
    assert.equal(await triggerProductsRefresh(), true);
    assert.equal(calls, 2);
  } finally {
    unregister();
  }
  assert.equal(hasProductsRefreshHandler(), false);
  assert.equal(await triggerProductsRefresh(), false);
});

test('productsRefresh: un handler nuevo reemplaza al anterior', async () => {
  let first = 0;
  let second = 0;
  const unregisterFirst = registerProductsRefreshHandler(async () => { first += 1; });
  const unregisterSecond = registerProductsRefreshHandler(async () => { second += 1; });
  try {
    assert.equal(await triggerProductsRefresh(), true);
    assert.equal(first, 0);
    assert.equal(second, 1);
  } finally {
    unregisterSecond();
    unregisterFirst(); // no-op: ya fue reemplazado, no debe borrar el actual si cambiara
  }
});
