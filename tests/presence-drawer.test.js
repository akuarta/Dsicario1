const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/loadSource');

const { decideBackAction, isPresenceFresh } = loadSource('utils/backGuard.js');
const { normPresenceKey, pickPresenceValue, collapsePresenceKeys } = loadSource('utils/presence.js');

test('atras en Inicio abre el drawer ANTES de salir', () => {
  assert.deepEqual(decideBackAction({ leaf: 'InicioTab', now: 10000, lastExitPress: 0 }), {
    action: 'open-drawer', armExit: false,
  });
});

test('atras con drawer abierto lo cierra y arma la confirmacion de salida', () => {
  const d = decideBackAction({ leaf: 'InicioTab', drawerOpen: true, now: 10000, lastExitPress: 0 });
  assert.equal(d.action, 'close-drawer');
  assert.equal(d.armExit, true);
});

test('solo sale tras confirmar el segundo atras desde el drawer', () => {
  assert.equal(decideBackAction({ leaf: 'InicioTab', now: 10500, lastExitPress: 10000 }).action, 'exit');
  assert.equal(decideBackAction({ leaf: 'InicioTab', now: 15000, lastExitPress: 10000 }).action, 'open-drawer');
});

test('atras en pantalla interna del stack no secuestra la navegacion', () => {
  assert.equal(decideBackAction({ leaf: 'DetalleScreen', stackCanPop: true }).action, 'default');
});

test('presencia: en linea requiere Online y latido dentro del TTL', () => {
  const now = Date.parse('2026-12-30T14:00:00.000Z');
  assert.equal(isPresenceFresh(true, now - 60000, now, 5), true);
  assert.equal(isPresenceFresh(true, now - 6 * 60000, now, 5), false);
  assert.equal(isPresenceFresh(false, now, now, 5), false);
  assert.equal(isPresenceFresh(true, null, now, 5), false);
  assert.equal(isPresenceFresh(true, now + 3 * 60000, now, 5), false);
});

test('presencia: Online? de GAS y online de Supabase son la misma clave', () => {
  assert.equal(normPresenceKey('Online?'), normPresenceKey('online'));
  assert.equal(normPresenceKey('activo?'), normPresenceKey('activo'));
  assert.equal(normPresenceKey('Ultima_Conexion'), normPresenceKey('ultima_conexion'));
  assert.equal(pickPresenceValue({ 'Online?': 'TRUE', online: 'FALSE' }, 'online'), 'FALSE');
  assert.equal(pickPresenceValue({ 'Online?': 'TRUE' }, 'online'), 'TRUE');
  assert.deepEqual(collapsePresenceKeys({ 'Online?': 'TRUE', online: 'FALSE', 'Ultima_Conexion': 'a', ultima_conexion: 'b' }), {
    online: 'FALSE', ultima_conexion: 'b',
  });
});
