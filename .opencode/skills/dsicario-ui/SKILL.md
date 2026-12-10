---
name: dsicario-ui
description: Skin y reglas de interfaz de DSicario: botones responsive y simétricos (AppButton/ButtonRow), tokens del tema y checklist de layout. Usar en cualquier cambio de UI, pantallas, botones o tarjetas.
---

# DSicario UI — Skin y regla de botones

Toda pantalla nueva o editada sigue esta piel. Si un cambio de UI
rompe estas reglas, se rehace antes de entregar.

## La regla (botones)

1. **Toda fila de botones va en `<ButtonRow>`** (`components/ui/ButtonRow.js`):
   envuelve a la siguiente línea y centra siempre. **Nunca**
   `justifyContent: 'space-between'` con botones de texto: en pantallas
   angostas el último botón se sale por la derecha (pasó en Centro de
   Pedidos e Inventario).
2. **Usa `<AppButton>`** (`components/ui/AppButton.js`) en vez de
   `TouchableOpacity` con estilos sueltos:
   - `variant`: `primary` (principal), `success` (avanzar/recibir),
     `warning` (atención/recibo), `error` (cancelar/eliminar),
     `neutral` (secundario). `solid` para fondo lleno + texto blanco.
   - `size`: `sm` (38 px, en tarjetas) o `md` (44 px, acciones de pantalla).
   - `icon` + `iconLib` (`'fa5'` por defecto, `'mci'` para MaterialCommunityIcons).
   - `loading`: muestra spinner y deshabilita solo ese botón.
3. **Anchos intrínsecos:** nunca `width` fijo en botones de texto.
   `AppButton` ya trae `flexShrink: 1`; si no cabe, baja de línea centrado.
4. **Etiquetas cortas, una línea, centradas** (`numberOfLines={1}` ya viene).
   Si un texto no cabe junto a los demás, acorta el texto, no lo fuerces.
5. **Gaps y radios solo de tokens:** gap lo pone `ButtonRow` (`spacing.sm`=8);
   radio `borders.radius.md` (12); alturas 38/44 de este skill.

## Tokens (theme/theme.js + constants/Colors.js)

- `getThemeColors(darkMode)` → `colors.primary/success/warning/error/text...`
- `spacing`: xs 4 · sm 8 · md 16 · lg 24 · xl 32
- `typography.sizes`: xs 12 · sm 14 · md 16 · lg 18 ·
  botones: `typography.button` (14/600); en tarjeta `sm` = xs/700.
- `borders.radius`: sm 8 · md 12 · lg 16 · xl 24 · round 999
- `shadows.small/medium/large`, `glass` para paneles translúcidos.

## Ejemplo mínimo

```jsx
import AppButton from '../components/ui/AppButton';
import ButtonRow from '../components/ui/ButtonRow';

<ButtonRow style={styles.actions /* solo márgenes/bordes locales */}>
  <AppButton size="sm" variant="primary" icon="map-marker-alt" title="Rastrear" onPress={...} />
  <AppButton size="sm" variant="success" title="Preparar" loading={busy} onPress={...} />
  <AppButton size="sm" variant="error" title="Cancelar" onPress={...} />
</ButtonRow>
```

## Animaciones de carga (fluidez)

1. **Guardar/actualizar/borrar:** spinner **dentro del botón**
   (`AppButton loading`), sin cambiar su tamaño ni tapar la pantalla.
   Nunca `setIsLoading(true)` de pantalla completa para una mutación:
   la lista sigue visible y el botón muestra su propio progreso.
2. **Refrescar/sincronizar:** `<TopLoadingBar visible={refreshing} />`
   justo bajo el encabezado (desliza, driver nativo). La lista no salta.
3. **Animación temática:** el loader es un **cuchillo cortando**
   (`components/ui/CuttingKnifeLoader.js`: icono `knife` en vaivén
   con rotación) en botones, barra superior y pantallas de carga.
4. **Pantalla completa con el cuchillo** solo en la **primera carga
   sin datos** (sin caché que mostrar). Todo lo demás, con la lista visible.
   La pantalla inicial se mantiene hasta que Inicio está **realmente
   listo** (auth + rol + productos cargados en `AppNavigator`), con un
   piso mínimo de 2,5 s (`minLoadingDone`) para ver el corte en bucle.
   Si algo no carga (red), el cuchillo sigue siempre — nunca negro.
5. Animaciones solo con `transform`/`opacity` (driver nativo, 60 fps):
   nada de animar `width/top/left` en Javascript.

## Checklist antes de entregar UI

- [ ] Ningún botón ni texto se sale del borde en **360 dp** de ancho.
- [ ] Filas de botones centradas (ButtonRow), sin `space-between` con texto.
- [ ] Altura táctil ≥ 38 px; etiquetas de una línea, centradas.
- [ ] Estados con la misma altura: cargando = spinner del mismo botón.
- [ ] Colores semánticos por acción (no inventar hex sueltos).
- [ ] Verificado en web (Metro) **y** en teléfono dev (ambas apps).
