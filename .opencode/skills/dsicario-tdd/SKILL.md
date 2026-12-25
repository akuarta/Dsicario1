---
name: dsicario-tdd
description: TDD obligatorio para DSicario (adaptado de ub-mode de Uncle Bob): test que falla primero, refactor con causa raíz y commits pequeños. Usar en todo cambio de lógica (descuentos, usos, duplicados, navegación, pedidos).
---

# DSicario TDD — test primero, siempre

Adaptado de la skill `ub-mode` (Uncle Bob / Clean Code) al flujo con
**test runner nativo de Node** (`node --test`, sin dependencias nuevas).

## La regla

1. **Test que falla primero.** Antes de tocar código de producción,
   escribe el test del comportamiento esperado y ejecútalo: debe fallar.
   Un test que nació pasando no prueba nada.
2. **Implementación mínima.** Código mínimo para pasar el test.
3. **Refactor con causa raíz.** Si algo falla, arregla la causa en el
   motor (no parches en la pantalla llamadora). Commits pequeños,
   uno por comportamiento.
4. **Nunca tocar producción para “que el test pase”** salvo que el test
   exprese la regla de negocio correcta (R1–R13 / FLUJO-PEDIDOS.md).

## Cómo correrlos

```bash
# desde la raíz del repo
node --experimental-vm-modules --test tests/inventory.test.js
```

Los tests importan el código fuente transpildado con Babel
(`tests/helpers/loadSource.js`): el código de producción es ESM con
JSX; el helper lo convierte a CommonJS en memoria. **No** dupliques la
lógica en el test: se importa la función real (`normUsoKey`,
`resolveUsoGroup`, `sortUsoFifo`, `itemStockPool`…).

Si una función toca red/plataforma (AsyncStorage, fetch), no la metas
en unit: extrae primero la parte pura (como ya hicimos con
`resolveUsoGroup`) y testea eso. Lo demás se verifica en web + teléfono.

## Alcance (qué entra a TDD aquí)

- **Inventario**: normalización de usos (espacios, mayúsculas,
  camelCase, tildes), grupos FIFO multi-uso, agregación por lote,
  duplicados por nombre/código.
- **Pedidos**: descuento al entrar a cocina, reposición al cancelar,
  formalización solo tras pago/verificación (R1/R2/R8).
- **Navegación**: atrás abre drawer (decisión por hoja/stack).

## Jueces automáticos (del video ub-mode)

Los 3 jueces del video (crapper/dryer/mutator) **no** se instalan en
este repo por ahora: son costo extra para un solo dev. Aquí el juez es
esta suite + la verificación cruzada de AGENTS.md regla 4 (web y
teléfono) antes de dar un cambio por listo.

## Checklist por cambio

- [ ] ¿Hay test nuevo que fallaba antes del arreglo?
- [ ] `node --experimental-vm-modules --test tests/inventory.test.js` en verde.
- [ ] Commit chico separado (test + implementación del mismo arreglo).
- [ ] Verificado en web y teléfono (regla 4 de AGENTS.md).
