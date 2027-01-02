// Carga un modulo de produccion (ESM+JSX) en Node sin instalar runner:
// transpila con Babel a CJS y evalua capturando module.exports.
// Los imports de react-native/servicios con efectos se sustituyen por
// stubs vacios: aqui solo se prueban funciones puras.
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

const ROOT = path.join(__dirname, '..', '..');
const stub = () => new Proxy(function () {}, {
  get: (t, p) => (p === '__esModule' ? true : stubFn),
  apply: () => ({}),
});
const stubFn = () => ({});

function loadSource(relPath) {
  const abs = path.join(ROOT, relPath);
  const src = fs.readFileSync(abs, 'utf8');
  const { code } = babel.transformSync(src, {
    presets: ['babel-preset-expo'],
    filename: abs,
    cwd: ROOT,
    root: ROOT,
    configFile: false,
    babelrc: false,
  });
  const moduleObj = { exports: {} };
  const realRequire = require('module').createRequire(abs);
  const fakeRequire = (id) => {
    if (id.startsWith('.') || id.startsWith('/')) {
      // Solo se permite cargar services puros ya conocidos sin efectos.
      const resolved = path.resolve(path.dirname(abs), id);
      const withJs = resolved.endsWith('.js') ? resolved : `${resolved}.js`;
      if (['utils/services/inventory.js', 'utils/backGuard.js', 'utils/presence.js'].some((f) => withJs === path.join(ROOT, f))) return loadSource(withJs.slice(ROOT.length + 1));
      return stub();
    }
    // Paquetes reales (ej. @babel/runtime): dejar que Node los resuelva.
    return realRequire(id);
  };
  const fn = new Function('module', 'exports', 'require', '__dirname', '__filename', code);
  fn(moduleObj, moduleObj.exports, fakeRequire, path.dirname(abs), abs);
  return moduleObj.exports;
}

module.exports = { loadSource };
