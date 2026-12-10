# Arquitectura primero: prompts aplicados a DSicario

Método destilado del video de TikTok `@alienagencia`
(`7701519440915074356`, “01 — Arquitectura de software”), adaptado a este
proyecto y a sus skills locales (`.agents/skills/`).

La idea central: **antes de pedirle código a una IA, tú eliges las piezas.**
Si todo vive junto en un solo archivo, cuando algo se cae no sabes dónde mirar.

## 1. Las piezas (piénsalo como un restaurante)

| Pieza | En software | En DSicario hoy |
|---|---|---|
| **Salón** — el cliente pide | Interfaz (lo que ves) | `screens/`, `components/`, navegación y tabbar flotante. Móvil y web se trabajan por separado: nunca unificar el scroll de uno con el otro. |
| **Cocina** — decide y prepara | Servidor / lógica | Backend GAS en `backend/Code.gs` + lógica de negocio en contextos/hooks (`OrderContext`, `useCheckout`, utilidades de carrito). Nunca lógica de negocio dentro de una pantalla. |
| **Despensa** — guarda todo | Base de datos | Google Sheets (fuente principal de verdad), Firestore (respaldo de productos y `app_config`), Firebase Storage (imágenes nuevas), AsyncStorage (caché/versionado local). |
| **Repartidores** — entregan | Servicios externos | Firebase Auth (login Google/correo), FCM/Expo Push (avisos), Google Maps/geocoding (rutas). |

## 2. La decisión: monolito modular

- **Una sola aplicación** (Expo) y **un solo backend** (GAS): no partir
  esto en 10 servidores, mantener 10 cosas para pocos usuarios no paga.
- **Pero modular por dentro**: cada módulo con límite claro y dueño único.
  Si un módulo crece (reportes, pedidos…), se escala/extrae *ese*, no toda la app.
- Estado actual y rumbo (sin reescribir de golpe, según
  `regression-prevention`): partir `utils/api.js` (3,653 líneas) por dominio
  detrás de la misma API pública, separar los contextos de `AppContext.js`,
  y que ninguna pantalla importe `utils/api` directo (hoy lo hacen 25).
- **Stack para empezar = el que ya tienes, elegido por necesidad**, no por moda:
  Expo (interfaz, móvil+web) · GAS + Sheets (servidor + datos, costo cero) ·
  Firebase (auth, storage, firestore, push) · EAS solo para compilar cuando
  hay cambio nativo o release. Nada de VPS mientras el tráfico no sea constante.

## 3. Las tres reglas prácticas (aplicadas)

### Regla 01 — La base, por la consulta

Diseña la base según **cómo vas a consultar los datos**, no según cómo
te queda cómodo guardarlos.

- Hoy: `fetchWholeData` baja *todas* las hojas en cada refresco
  (~96 KB, 10–11 s medidos en el GAS). Es la deuda principal.
- Rumbo: consultas por pieza (productos por categoría/id, pedidos por
  estado/usuario) servidas desde el GAS; la caché local solo acelera.

### Regla 02 — Secretos fuera del código

Nunca una clave dentro del código, y nunca en GitHub.

Hallazgos en este repo (sin valores, solo rutas):

- `constants/Config.js` — llave privada VAPID dentro del JS que se distribuye.
  Debe vivir solo en el servidor (GAS ya tiene `SET_PROPERTY`/`GET_PROPERTY`
  con `PropertiesService` para esto) y la actual debe rotarse.
- `credentials.json` y varias copias de `google-services.json` están
  versionadas pese a figurar en `.gitignore`: sacarlas del índice
  (`git rm --cached`) en un commit dedicado y rotar lo que corresponda.
- La API key de Google Maps en `app.json` no es secreta si está restringida
  por paquete/huella; verificar la restricción, no esconder la clave.
- La `apiKey` web de Firebase no es un secreto (identifica el proyecto).

### Regla 03 — Lo lento va a una cola

La respuesta al usuario termina rápido; el trabajo lento va aparte,
en un proceso posterior. Ejemplo del video: registro =
recibe → guarda → usuario ya está adentro → en segundo plano se prepara
el correo y se envía.

En DSicario ya existen piezas correctas de esto:

- Cola offline (`queueOfflineAction`/`syncOfflineActions` en `utils/api.js`).
- Respaldo a Firestore en segundo plano (fire-and-forget) al cambiar el catálogo.
- Revalidación de catálogo en background mostrando primero la caché.
- Post-pedido en segundo plano: descuento de inventario, comisión del rider
  y avisos push — vigilar que si algo falla a medias no quede inconsistente.

Flujo pedido (equivalente al “un registro” del video):

1. Checkout **recibe** la orden.
2. GAS/Sheets **guarda** pedido y detalle.
3. Usuario ve su confirmación enseguida.
4. Proceso aparte: cocina/rider reciben aviso, se descuenta inventario
   y se liquida la comisión.

## 4. Prompts listos para copiar

### Prompt maestro — antes de codificar, elegir las piezas

```text
Antes de escribir código, define la arquitectura de esta funcionalidad:

1. Piezas (inspirado en un restaurante):
   - Salón/interfaz: qué pantallas/componentes ve el usuario.
   - Cocina/servidor: qué lógica decide (reglas, validaciones, procesos).
   - Despensa/datos: dónde se guarda y cómo se consulta.
   - Repartidores/servicios: correos, pagos, push, mapas u otros externos.
2. Forma: monolito modular (una sola app/backend, módulos con límites claros).
   Nada de microservicios por defecto.
3. Para cada pieza externa, justifica por qué esa y no otra (costo, simplicidad).
4. Aplica las tres reglas: base por la consulta, secretos fuera del código,
   lo lento a una cola/proceso aparte.
5. Lista los archivos que tocarás y los que NO tocarás.
Recién después de eso, implementa con cambios mínimos, sin reescribir
archivos completos, preservando scroll, navegación y comportamiento
web/móvil separados. Verifica en dispositivo real, no solo con logs.
```

### Prompt — la base, por la consulta

```text
Diseña/ajusta la capa de datos según cómo se consulta, no según cómo se guarda:
- Lista las consultas reales (qué pantalla pide qué, cada cuánto, con qué filtros).
- Una función por consulta; nada de descargar la base completa para usar una parte.
- La interfaz pide datos al contexto/servicio; nunca lee la base directo.
- Si una lectura actual trae todo, propón la consulta mínima y mide el impacto.
```

### Prompt — secretos fuera del código

```text
Audita secretos antes de seguir:
- Busca claves, tokens y credenciales en el código y en el historial versionado.
- Nada de secretos en el JS que se distribuye ni en GitHub: van a variables
  de entorno del servidor o al almacén de secretos del backend.
- Las claves públicas de cliente solo viven si están restringidas
  (dominio/paquete/huella); verifícalo y anótalo.
- Reporta solo rutas y líneas, nunca los valores. Propón rotación de lo expuesto.
```

### Prompt — lo lento va a una cola

```text
Separa lo inmediato de lo lento:
- La acción del usuario responde apenas termina lo indispensable.
- Correos, PDFs, reportes, pushes, descuentos de inventario y respaldos
  van a una cola o proceso en segundo plano, con reintentos si aplica.
- Si algo lento falla en segundo plano, no debe romper ni revertir
  lo que el usuario ya vio confirmado.
- Muestra siempre el estado del trabajo en proceso cuando sea visible.
```

### Prompt — cambio mínimo (reglas de este proyecto)

```text
Aplica el cambio más pequeño posible:
- No reescribas archivos completos: parches puntuales, código que funciona
  es caja negra intocable.
- Antes: analiza si puede romper scroll, toques, navegación o el
  comportamiento distinto entre web y móvil (pantallas separadas).
- Después: verifica en dispositivo real con captura (adb screencap),
  no solo con logs de Metro.
- Cambios JS se prueban en debug (recarga Metro, sin compilar APK);
  compila con EAS solo cuando haya cambio nativo o release real.
```

## 5. Resumen para llevar

- **Interfaz** = lo que ves · **Servidor** = decide · **Datos** = guardan ·
  **Servicios** = entregan.
- Elige cada pieza por lo que necesitas; monolito modular primero.
- La base se diseña por la consulta, los secretos fuera del código,
  y lo lento a una cola.
