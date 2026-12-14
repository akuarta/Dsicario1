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

## Sistema de diseño DSicario (fuente única, no prompts sueltos)

> Lección aplicada (video de @geradevtech): la app no necesita
> prompts nuevos por pantalla, necesita este sistema. Antes de tocar
> UI: leer esta sección + los tokens. Nada de colores/tamaños inventados.

### Paleta (`constants/Colors.js`, vía `getThemeColors(darkMode)`)

| Rol | Claro | Oscuro | Uso |
|---|---|---|---|
| primary | `#A80015` | `#C90A2A` | Marca, headers rojos, acciones principales |
| secondary/warning | `#FF9500` | `#FF9500` | Atención, pre-orden, listo para recoger |
| success | `#34C759` | `#34C759` | Confirmar, disponible, éxito |
| error | `#FF3B30` | `#FF3B30` | Cancelar/eliminar, alertas, retrasos |
| background | `#F2F2F7` | `#121212` | Fondo de pantalla |
| surface/card | `#FFFFFF` | `#121212`/`#1C1C1E` | Tarjetas y paneles |
| text.primary | `#000000` | `#FFFFFF` | Títulos y cuerpo |
| text.secondary | `#3C3C43` | `#D1D1D6` | Secundario |
| text.light | `#8E8E93` | `#8E8E93` | Terciario/disabled suave |
| border | `#C7C7CC` | `#2C2C2E` | Bordes y divisores |

### Patrones (usarlos tal cual, no reinventar)

- **Header rojo de marca:** fondo `primary`, título blanco en negrita.
  Inicio de catálogo: logo a sangre sobre el rojo + buscador debajo
  (sin caja blanca). El header se ve **igual en web y móvil**: las
  ramas por plataforma solo ajustan safe-area/scroll, nunca el diseño.
- **Header glass** (`CustomHeader`): cristal translúcido + blur,
  logo centrado, botones laterales circulares de 36 px. Variante
  `overlay` flota sobre foto (ficha de producto) en ambas plataformas.
- **Tab bar flotante:** píldora glass inferior, activa en `primary`
  llena; el contenido lleva paddingBottom para no quedar tapado.
- **Tarjetas:** `surface` + borde `border` + radio 20 (pedidos) o
  `borders.radius.lg`, sombra `shadows.medium`. Estados con color
  semántico del token, nunca hex nuevo.
- **Botones:** ver la regla de arriba (`ButtonRow` + `AppButton`).
- **Textos visibles:** siempre desde el servidor (`businessInfo.texts`,
  R12); el sistema solo define estructura/estilos, nunca el copy.

### Checklist de sistema (antes de entregar)

- [ ] ¿Usa tokens de `theme`/`Colors`? Sin hex nuevos.
- [ ] ¿Header/tarjeta/botones siguen los patrones de arriba?
- [ ] ¿Web y móvil se ven iguales en ese componente? (captura web)
- [ ] ¿Textos nuevos vienen del servidor o quedan como fallback R12?
- [ ] ¿360 dp sin desbordes y con ButtonRow centrado?
