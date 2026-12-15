# DSicario — Punto de restauración (11/12/2026)

> **Tag estable:** `restauracion-2026-12-11`
> **Rama:** `master`
> **Commit padre:** `fd8d4b7` (docs: reglas del propietario R1-R6 y arquitectura)
> **Fecha:** 11/12/2026 13:21 AST
> **Actualizado:** 11/12/2026 13:39 AST — push confirmado y conexión GitHub documentada.
> **Actualizado:** 12/12/2026 — tutorial spotlight v4 multitapantalla (incluye drawer, demo local y switch abierto/cerrado), validado en web.
> **Estado:** todo el código del lote R2/R8–R12 + horario + documentación
> queda commiteado. `git status` debe quedar limpio después del commit.

Este documento existe para que restaurar este punto **no dependa de la
memoria** y para distinguir con claridad lo que ya está hecho de lo que
sigue pendiente. Si algo no aparece aquí como hecho, no se considera hecho.

---

## 1. Cómo restaurar este punto

```bash
cd /data/data/com.termux/files/home/Dsicario1

# Traer el tag si se restauró desde otro equipo
git fetch --tags

# Opción A — solo mirar / probar sin perder trabajo:
git switch --detach restauracion-2026-12-11

# Opción B — crear una rama desde este punto:
git switch -c restaurar-2026-12-11 restauracion-2026-12-11

# Opción C — volver a este punto exacto descartando cambios locales
# (¡borra trabajo no commiteado!):
git reset --hard restauracion-2026-12-11
```

Comprobación después de restaurar:

```bash
git log -1 --oneline
git status --short          # debe salir vacío
npm install                 # si el equipo es nuevo
npx expo start --web        # o el arranque habitual del proyecto
```

---

## 2. Qué incluye este punto (resumen ejecutivo)

| Área | Estado |
|---|---|
| Reglas del propietario R1–R12 en `AGENTS.md` | Hecho |
| Documento rector del flujo `FLUJO-PEDIDOS.md` + skill `dsicario-flujo` | Hecho |
| R2 — transferencia queda en espera de verificación, no formaliza | Hecho en código |
| R10 — aviso al propietario al subir comprobante | Hecho en código |
| R11 — vuelto visible para rider y mesero | Hecho |
| R1 — `PED…` solo después de confirmar (rider + pago) | Hecho |
| R8 — `TRT-…` propio; rechazado no se guarda; Centro/Cocina solo `PED…` | Hecho |
| R9/R12 — textos y datos desde servidor (`businessInfo.texts`) | Hecho en código; falta columna `TextosNegocio` |
| Horario real 17:00–02:00, modos y formato 12/24 | Hecho y verificado contra servidor |
| Override “Forzar abierto/cerrado” | Eliminado de UI y de la evaluación |
| Persistencia de navegación y roles (R5) | Hecho |
| Pre-orden, filtros, “Especial del día”, SUGERIR | Hecho |
| Backend GAS (`VERIFY_TRANSFER`, `DELETE_MANY`, R10, abandonados) | Hecho en código; **sin redeploy** |
| Push a GitHub (`master` + tag) | **Hecho** (11/12/2026 13:36 AST) |
| Conexión GitHub persistente | **Hecha y verificada** (§9) |
| RLS de Supabase | **No aplicado** (solo plan) |
| APK con estos cambios | **No compilado** (APK instalado es viejo) |
| Tutorial spotlight (todas las pantallas del cliente + drawer) | **Implementado en código**; validado en web |
| Inicio Owner/Admin: tarjetas de personal en vivo | **Implementado en código**; validado en web |

---

## 3. Recuento por área

### 3.1 Reglas y documentación

- `AGENTS.md`: se añadieron las reglas **R7–R12** (volver al chat,
  pedido = factura / trato = negociación, datos dinámicos, aviso de
  comprobante, vuelto visible, textos desde servidor).
- `FLUJO-PEDIDOS.md`: documento rector del flujo cliente → trato →
  pedido → cocina → entrega, con vocabulario, guardas y R12.
- `.opencode/skills/dsicario-flujo/SKILL.md`: skill que obliga a leer el
  flujo antes de tocar checkout, rider, cocina, Centro, pagos o tratos.
- `supabase/RLS-PLAN.md`: plan de protección en 3 fases, **sin aplicar**.

### 3.2 R2 + R10 — transferencias

- La transferencia queda en `awaiting_verification`: **no** acuña `PED`,
  **no** entra a Centro/Cocina, **no** se confirma al cliente.
- `Transferencias` guarda `Estado_Verif='esperando'`, `Pagado?=NO`,
  `Continuar?=NO` hasta que el propietario verifique.
- `verifyTransfer(orderId, approved, verifierEmail)` y
  `fetchPendingTransfers()` en `utils/services/catalog.js`, exportados en
  `utils/api.js`.
- `ConfigPaymentMethodsScreen`: sección «Transferencias por verificar»
  con aprobar/rechazar y confirmación solo tras respuesta del servidor.
- El TTL de abandono **no** vence una transferencia en espera
  (`utils/checkoutSession.js` y guardas del backend).
- GAS: acción `VERIFY_TRANSFER`, `verificarTransferencia_` y
  `avisarComprobanteAlPropietario_` (R10, deduplicado).
- **Bloqueo:** el `Code.gs` desplegado todavía no tiene esto; hasta
  redeplegar, R2/R10 no están activos en producción.

### 3.3 R1 + R8 — pedidos y tratos

- El `PED…` nace solo al formalizar (rider aceptado + pago confirmado /
  transferencia verificada). Antes es propuesta `ORD-…`.
- Sin rider, la propuesta queda `ORD-…` (`Estado:'Propuesta'`) y no se
  llama `handleFinalSuccess`.
- Trato con ID propio `TRT-…`; el pedido formal queda ligado a su trato.
- `archiveTrato('rechazado')` es **no-op**: un rechazo no se guarda.
- Centro, Cocina y rider filtran solo `PED…`; los tratos viven en la
  pestaña TRATOS del rider.
- Reparaciones de datos: `ORD-MXHX4LWD`→`TRT-MXHX4LWD`,
  `ORD-MXGMPVID`→`TRT-MXGMPVID`, `TRT-MXHX5970` creado, `PED02` ligado a
  `TRT-MXHW6ZR9`.

### 3.4 R11 — vuelto en efectivo

- `fetchRiderOrders` trae `Pagado`, `Devuelta` y `Metodo`.
- Rider (RECOGER / EN CAMINO) y mesero muestran
  `💵 VUELTO: $X (pagó $Y)` antes de entregar.

### 3.5 R9 + R12 — textos y datos desde servidor

- `fetchBusinessInfo` lee `businessInfo.texts` desde `TextosNegocio`
  (`Principal`), con respaldo local solo si el servidor no tiene el mapa.
- `saveBusinessInfo` escribe `TextosNegocio`.
- Centro, Cocina, `TratoCard`, Inicio, pre-orden y Configuración consumen
  `businessInfo.texts`.
- **Bloqueo:** la columna `TextosNegocio` todavía no existe en
  `Principal`; sin ella las pantallas caen al respaldo local y R12 no se
  cumple al 100% en producción.

### 3.6 Horario del local (lo último trabajado)

- Horario real restaurado: **17:00–02:00**, días `[0,1,2,4,5,6]`
  (miércoles cerrado), modo `personalizado`.
- Se eliminó de `ConfigPersonalDataScreen` el bloque
  «Seguir horario / Forzar abierto / Forzar cerrado», el estado
  `aperturaMode` y el override al guardar.
- `evalBusinessOpen` ya no usa `aperturaManual`; solo el horario y el
  cierre manual de emergencia (`closed === true`).
- `GestionScreen` muestra el estado calculado por el horario; el
  interruptor es cierre manual de emergencia, no “forzar abierto”.
- Modos: diario, interdiario, lunes a viernes, fin de semana y
  personalizado, con abre/cierra por día.
- Cruce de medianoche: el tramo que cierra después de las 12:00 AM
  pertenece al **día de apertura**.
- Formato **12/24**: selector visible; internamente las horas se guardan
  en 24h (`17:00`, `02:00`) y se muestran/aceptan en 12h (`5:00 PM`,
  `2:00 AM`) o 24h.
- `fetchBusinessInfo` pide `Principal` directo a GAS siempre, porque no
  es tabla núcleo de Supabase y el merge llegaba tarde (la app mostraba
  09:00–22:00 de fábrica).
- Formato viejo `same` con días parciales se muestra como Personalizado
  con esos días activos (Mié apagado), sin abrir los 7 días al guardar.

### 3.7 Pre-orden, secciones y SUGERIR

- Pestaña PRE-ORDEN filtra `preorder_only`; cerrado, Inicio y Explorar
  quedan bloqueados a solo pre-orden; abierto, catálogo normal y
  PRE-ORDEN filtrada.
- Chip «Especial del día» y switch «Edición especial (hoy)» en el editor.
- El flotante **SUGERIR** va solo en PRE-ORDEN (no es el carrito).

### 3.8 Persistencia y roles (R5)

- `@dsicario_nav_state` + `initialState`: la app reabre en la pantalla o
  pestaña donde estaba, con su pedido/trayecto.
- Gate `navRestored` para no restaurar antes de cargar auth/rol.
- Modo staff guardado se limpia si la cuenta confirmada no es staff.
- Roles independientes; Owner siempre staff y ve todo el Centro; Centro
  fail-closed; Mis Compras nunca compartido.

### 3.9 Backend GAS (`backend/Code.gs`)

Cambios en código, **pendientes de redeploy manual**:

- `VERIFY_TRANSFER` / `verificarTransferencia_`: al aprobar recién nace
  el `PED`, entra a Centro/Cocina y se liga el trato; al rechazar no
  existe pedido.
- `DELETE_MANY`: borrado por lote para historial/limpieza.
- `avisarComprobanteAlPropietario_`: aviso R10 al subir comprobante.
- Trigger de tratos abandonados con espejo Supabase y excepción
  `awaiting_verification` (R2).
- `_sbReq_` y espejo de estados/tratos.

### 3.10 Android / build

- `android/gradle.properties`: rutas de Java 17/21 de Termux y
  auto-detección (ajuste local de compilación).
- `android/gradlew`: permiso ejecutable (`100644 → 100755`).
- **No se lanzó compilación nueva** con este lote.

---

## 4. Archivos tocados en este punto

### Modificados (23)

| Archivo | Qué cambió |
|---|---|
| `AGENTS.md` | Reglas R7–R12 |
| `android/gradle.properties` | Rutas Java de Termux para Gradle |
| `android/gradlew` | Permiso ejecutable |
| `backend/Code.gs` | VERIFY_TRANSFER, DELETE_MANY, R10, abandonados |
| `components/RiderProposalOverlay.js` | R1: no formalizar sin rider |
| `components/ui/TratoCard.js` | TRT y textos desde servidor |
| `contexts/AppContext.js` | Limpieza de modo staff heredado |
| `navigation/AppNavigator.js` | Persistencia de navegación |
| `screens/ConfigPaymentMethodsScreen.js` | Verificación de transferencias |
| `screens/ConfigPersonalDataScreen.js` | Horario, 12/24, sin override |
| `screens/GestionScreen.js` | Estado según horario, sin forzar |
| `screens/KitchenScreen.js` | Solo `PED…`; textos |
| `screens/OrderCenterScreen.js` | Solo `PED…`; textos |
| `screens/ProductEditorScreen.js` | Edición especial (hoy) |
| `screens/ProductListScreen.js` | Pre-orden, filtros, SUGERIR, horario |
| `screens/RiderScreen.js` | Vuelto R11; tratos |
| `screens/WaiterScreen.js` | Vuelto R11 |
| `screens/useCheckout.js` | R1/R2, transferencia, TTL |
| `utils/api.js` | Exports `verifyTransfer`, `fetchPendingTransfers` |
| `utils/apiCore.js` | Horario 12/24, parseo, evaluación sin override |
| `utils/checkoutSession.js` | TTL no vence `awaiting_verification` |
| `utils/services/catalog.js` | `Principal` directo, textos, verificación |
| `utils/services/orders.js` | TRT, rechazo no archivado, `deleteOrdersBatch` |

### Nuevos (4)

| Archivo | Qué es |
|---|---|
| `FLUJO-PEDIDOS.md` | Documento rector del flujo completo |
| `supabase/RLS-PLAN.md` | Plan RLS en 3 fases (sin aplicar) |
| `.opencode/skills/dsicario-flujo/SKILL.md` | Skill del flujo para futuros cambios |
| `RESTAURACION-2026-12-11.md` | Este documento (recuento y punto de restauración) |

---

## 5. Verificaciones realizadas

### 5.1 Sintaxis

- 19 archivos `.js` modificados/nuevos revisados con Babel: **0 errores**.

### 5.2 Bundle web

- `http://localhost:8081` respondió **200**.
- Bundle descargado: **14.435.578 bytes**.
- Contiene: `Formato de hora` (1), `Principal directo sin respuesta` (1),
  `verifyTransfer` (8), `awaiting_verification` (4), `Horario del local` (3).
- **No** contiene: `Forzar abierto` (0), `Forzar cerrado` (0),
  `Seguir horario` (0), `02:33` (0).

### 5.3 Horario contra el servidor real

`fetchBusinessInfo()` respondió en **4.722 ms** con:

- `horario.same.open = "17:00"`, `close = "02:00"`.
- Días `[0,1,2,4,5,6]`, modo `personalizado`.
- `aperturaManual = false`, `closed = false`.

Casos evaluados con `evalBusinessOpen` (todos OK):

| Caso | Resultado |
|---|---|
| Viernes 18:00 | ABIERTO |
| Sábado 01:00 (cierre del viernes) | ABIERTO |
| Sábado 03:00 | CERRADO |
| Miércoles 18:00 (no abre) | CERRADO |
| Miércoles 01:00 (cierre del martes) | ABIERTO |
| Jueves 16:59 | CERRADO |
| Jueves 17:00 | ABIERTO |
| `closed: true` | CERRADO |

También se probaron 12h (`5:00 PM`/`2:00 AM`), interdiario, lunes a
viernes y fin de semana.

### 5.4 Teléfono / web

- Se abrió `http://localhost:8081/config/ConfigPersonalData` en el
  teléfono y se verificó el selector 12/24 y el horario sin los botones
  de “forzar”.
- Capturas de esa revisión: `config-final1.png`, `config-final2.png`,
  `config-12h.png`, `config-now.png` (en el temp del agente, **no** en el
  repositorio).
- El APK instalado es viejo; estas pantallas se vieron por la **web**
  servida por Metro, no por el APK.

---

## 6. Datos vivos del servidor (11/12/2026)

`Principal` en Google Sheets (leído por GAS; en la hoja `Horario` y
`HorarioOrig` son strings JSON, aquí se muestran como objeto para leerlos):

```json
{
  "Horario": {
    "mode": "personalizado",
    "format": "12h",
    "days": [0, 1, 2, 4, 5, 6],
    "same": { "open": "17:00", "close": "02:00", "days": [0, 1, 2, 4, 5, 6] },
    "weekdays": { "open": "17:00", "close": "02:00" },
    "weekend": { "open": "17:00", "close": "02:00" },
    "custom": {
      "0": { "open": "17:00", "close": "02:00" },
      "1": { "open": "17:00", "close": "02:00" },
      "2": { "open": "17:00", "close": "02:00" },
      "4": { "open": "17:00", "close": "02:00" },
      "5": { "open": "17:00", "close": "02:00" },
      "6": { "open": "17:00", "close": "02:00" }
    }
  },
  "HorarioOrig": { "orig": "mismo horario guardado en format 24h" },
  "AperturaManual": false,
  "Cerrado?": false,
  "TextosNegocio": null
}
```

Notas:

- El `format: "12h"` se guardó al probar el selector; las horas siguen
  almacenadas en 24h y se convierten solo al mostrar/editar.
- El miércoles (día 3) no tiene bloque: está cerrado.
- `HorarioOrig` conserva la copia de restauración; ya no tiene el valor
  inventado `02:33`.

---

## 7. Lo que NO está hecho / está bloqueado

Marcar esto como pendiente evita dar por cerrado lo que no lo está:

- [ ] **Redeplegar `backend/Code.gs`** en Google Apps Script. Sin eso,
      `VERIFY_TRANSFER`, `DELETE_MANY`, el aviso R10 y el trigger de
      abandonados **no están activos en producción**.
- [ ] **Crear la columna `TextosNegocio`** en `Principal` y poblarla; hoy
      las pantallas usan respaldo local.
- [ ] **Aplicar RLS** en Supabase (ver `supabase/RLS-PLAN.md`). La
      publishable key sigue expuesta y las tablas aceptan escritura anónima.
- [ ] **Compilar una sola preview** e instalar por ADB; el APK actual es
      viejo y no tiene este lote.
- [ ] **Decidir `PED01`** (Transferencia $225, Pendiente): fue formalizado
      antes de R2 y sigue sin verificación del propietario.
- [ ] Limpiar duplicados de `usuarios` (`hairoman28@gmail.com` ×2 Owner,
      `yurydanny45@gmail.com` ×2 una sin rol, `CLN10` ×2) y `PED70`
      (“Usuario”).
- [x] **Push a GitHub** hecho el 11/12/2026 13:36 AST: `master` y el
      tag `restauracion-2026-12-11` están en `akuarta/Dsicario1`.
- [x] **Conexión GitHub persistente** verificada y documentada (§9).
- [x] **Tutorial spotlight** implementado y validado en web (ver §8);
      falta verlo en el APK compilado.
- [x] **Pedido de demostración local** implementado dentro del tour
      (solo en el teléfono, sin tocar el servidor ni los flujos R1/R2).
- [x] **Switch abierto/cerrado del local en el drawer** (debajo del ID),
      conectado como Gestión: horario del servidor manda; cierre manual
      solo tras éxito del servidor; operable solo por personal fuera del
      modo cliente.

---

## 8. Tutorial spotlight — implementado (v4 multitapantalla)

Se reemplazó el tutorial de 6 slides por un **tour spotlight** sobre los
controles reales de **todas las pantallas del cliente, incluido el
drawer**. El componente viejo (`components/OnboardingTutorial.js`)
queda en el repo como respaldo, pero ya **no se monta** en `App.js`.

Reglas del propietario que cumple:

1. **Reinstala con datos restaurados o actualiza a esta versión**: el
   tour vuelve a mostrarse (clave v4) y se repite hasta **4 sesiones**
   o hasta completarlo. Completarlo lo marca como visto; “Saltar” **no**
   lo marca.
2. **Botón “Saltar” (texto)**: en la **primera vez** en este tour aparece
   recién **después de Inicio + Explorar + ficha + Checkout de ejemplo**;
   si el cliente **vuelve** al tour en otra sesión, “Saltar” sale
   **inmediatamente** (`skipFromIndex`: 7 en primera sesión, 0 al volver).
3. **Cliente nuevo** (instalación limpia): mismo tour completo desde su
   primera sesión.

Implementación:

- **14 pasos multitapantalla**: Inicio (bienvenida/logo → buscador →
  filtro → producto) → Explorar → ficha del producto → carrito con
  **pedido de demostración local** → drawer (perfil → **switch
  abierto/cerrado del local debajo del ID** → menú) → Historial →
  Favoritos → Pedidos → cierre en Inicio. El overlay navega con la
  navegación real (`utils/navigationRef.js`) y abre/cierra el drawer
  con acciones registradas por Inicio.
- **Switch abierto/cerrado en el drawer (debajo del ID)**: mismo
  mecanismo que Gestión — `evalBusinessOpen`: sin manual manda el
  horario del servidor; encender guarda apertura manual en el servidor
  (abre ya, hasta volver a apagar) y apagar guarda cierre manual;
  ambos solo tras éxito de `saveBusinessInfo`. **Solo el Owner lo ve y
  lo opera** (nadie más: ni cliente, ni personal): exige sesión
  autenticada del Owner cuyo correo coincide con el perfil cargado
  (fail-closed ante cualquier cuenta sin rol o cambio de cuenta en el
  mismo teléfono); el tour lo alumbra solo cuando el switch es visible.
- **Tour interactivo**: los pasos clave se completan tocando el control
  real (el hueco deja pasar el toque; fuera del hueco el overlay
  bloquea). En el buscador el paso avanza solo al **terminar de escribir
  el producto indicado** por el tour. Al terminar/saltar se restaura el
  carrito previo al tour. El switch de abierto/cerrado es excepción:
  se alumbra sin pulsarlo.
- **Guía anti-bloqueo**: el overlay valida que el control medido esté
  dentro de la ventana; si no aparece, salta el paso y al salir el tour
  siempre vuelve a Inicio (nunca deja la pantalla oscura sin tarjeta).
- **Pedido de demostración local**: agrega un producto de ejemplo solo
  en el carrito del teléfono (sin GAS/Supabase, sin cocinar nada) y se
  quita solo al terminar/saltar el tour. No toca los flujos R1/R2.
- Overlay oscuro con hueco medido **en vivo** (`measureInWindow` en
  móvil, `getBoundingClientRect` en web), nunca coordenadas fijas.
  Alrededor dibuja **ondas tipo radar/spotlight** con
  `react-native-svg`.
- Si un objetivo no existe en una pantalla, reintenta la medición y
  salta ese paso sin señalar una esquina vacía.
- Textos desde `businessInfo.texts` (`tourWelcome*`, `tourSearch*`,
  `tourFilter*`, `tourProduct*`, `tourExplore*`, `tourDetail*`,
  `tourDemoCart*`, `tourDrawer*`, `tourOpen*`, `tourMenu*`,
  `tourHistory*`, `tourFavorites*`, `tourOrders*`, `tourTabs*`,
  `tourSkip`, `tourBack`, `tourNext`, `tourDone`) con respaldo local
  mientras no exista `TextosNegocio` (R12).
- Persistencia versionada: `@dsicario_tour_inicio_v4_seen`,
  `@dsicario_tour_inicio_v4_sessions` y
  `@dsicario_install_kind_v4`.
- Archivos: `components/GuidedTour.js`, `contexts/TutorialContext.js`,
  `utils/tutorialStorage.js`, `utils/navigationRef.js` (ref en
  `navigation/AppNavigator.js`); anclas en `ProductListScreen`
  (Inicio/Explorar + acciones del drawer), `SearchBar`,
  `FloatingCartButton`, `CustomTabBar`, `ProductDetailScreen`,
  `CartScreen`, `ProfileDrawerContent`, `PurchaseHistoryScreen`,
  `FavoritesScreen` y `OrderCenterScreen`.
- **Validado en web**: Babel en todos los archivos tocados y bundle
  `localhost:8081` con las anclas v4. Falta ver el recorrido completo
  en el APK compilado.

---

## 9. Conexión con GitHub (no perderla)

La autenticación **no vive en el repositorio**: GitHub CLI la guarda en
`~/.config/gh/hosts.yml`, y Git usa el helper
`gh auth git-credential` para `github.com`. Por eso los `push`/`fetch`
siguen funcionando al cerrar OpenCode o Termux.

Comprobar que sigue viva:

```bash
gh auth status
gh api user --jq .login
git fetch origin --tags
```

Reconectar si algún día se pierde (Termux nuevo, `~/.config/gh/`
borrado o token revocado):

```bash
gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key
gh auth setup-git
```

El flujo `--web` muestra un código de 8 caracteres; se pega en
https://github.com/login/device con la cuenta `akuarta` y se autoriza
GitHub CLI. El token tiene scopes `gist`, `read:org` y `repo`; **nunca**
se versiona ni se pega en el chat.

No ejecutar `gh auth logout` ni borrar `~/.config/gh/` si se quiere
mantener la conexión.

---

## 10. Próximo paso sugerido

1. GAS desplegado (v61 en `AKfycbx-cg8…`, verificada en vivo el
   14/12/2026) y trigger de abandonados creado. Pendiente al compilar
   la próxima versión: desplegar el `Code.gs` actual como **nueva
   versión en la implementación `AKfycbyR…`** (la que ya trae la
   config por defecto) antes de publicar, para que ambas URLs sirvan
   el mismo código; no editar nada hasta entonces.
2. Crear/poblar `TextosNegocio` y verificar R12 en web.
3. Validar el horario en web una vez más y luego lanzar **una** preview.
4. Instalar por ADB y verificar en pantalla real.
5. Tutorial spotlight v4: ya está implementado (multitapantalla, demo
   local y switch abierto/cerrado en el drawer) y validado en web; al
   compilar la preview, verificar el recorrido completo en pantalla real.
