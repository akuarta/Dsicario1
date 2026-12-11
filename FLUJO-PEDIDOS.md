# DSicario — Flujo completo de pedidos (cliente → empresa → entrega)

> Documento rector del flujo. Las reglas del propietario (R1–R12 en
> `AGENTS.md`) y la skill `dsicario-flujo` (`.opencode/skills/dsicario-flujo/SKILL.md`)
> se derivan de aquí. Si el código contradice este documento, manda
> este documento y el código se corrige.

## 0. Vocabulario (R8)

| Concepto | ID | Qué es |
|---|---|---|
| **Trato** | `TRT-…` (propio, desde que nace la negociación) | Negociación previa con el rider: propuesta, espera de aceptación/pago. Guarda activos y cancelados. **Rechazado: no se guarda.** |
| **Propuesta** | `ORD-…` (temporal, interna) | La oferta que ve el rider. Nunca es pedido ni factura. |
| **Pedido** | `PED…` (formal, solo tras confirmar) | Factura + orden interna de cocina. Solo existe tras aprobación (efectivo en mano o transferencia verificada por el propietario). |

## 1. Inicio y selección (sin pedido todavía)

1. El cliente entra con su cuenta (Firebase Auth; rol desde `usuarios`).
2. Ve catálogo/productos desde el servidor. **Servidor vivo primero;
   caché solo sin conexión** (un solo punto de respaldo).
3. Agrega al carrito; el carrito persiste en el aparato. Si la app se
   cierra, vuelve con el carrito intacto.
4. **No hay pedido.** Nada de esto crea servicio en Centro/Cocina.

## 2. Checkout: nace el trato

1. Elige **domicilio + repartidor** (o recogida local) y método de pago.
2. Se crea la propuesta `ORD-…` en el servidor (estado `Propuesta`).
3. La negociación se persiste en el aparato (`waiting_rider`) **solo
   tras** la respuesta del servidor (confirmación tras guardar).
4. Se notifica al rider; arranca `startWaitingCycle` (cuenta regresiva
   + polling de estado cada 5 s). El trato ya tiene su `TRT-…` ligado.
5. Reintentos **reutilizan** la misma propuesta (mismo `ORD-…`): nunca
   se duplica una negociación viva.

## 3. Respuesta del rider

| Resultado | Qué pasa |
|---|---|
| **Acepta** | Estado `Aceptado` en servidor → sesión `awaiting_payment`. El rider queda en “Esperando el pedido”: **sin PED**, porque falta confirmar el pago. |
| **Rechaza** | El trato **no se guarda**; la propuesta sale de Pedidos. Cero rastro (R8). |
| **No responde (25 s)** | Trato **vencido** archivado, propuesta fuera; el cliente elige otro rider. |

## 4. Pago del cliente

### 4a. Efectivo (con posible vuelto)
1. Rider aceptado + efectivo en mano → **formalización**: nace el
   `PED…`, el trato queda `aceptado` ligado a ese PED y la propuesta
   temporal se borra.
2. Se guardan `Pagado` (recibido) y `Devuelta` (vuelto = recibido −
   total, ≥ 0) en el pedido.
3. **R11:** quien entrega (rider/mesero) ve el vuelto destacado en su
   tarjeta hasta confirmar la entrega. Nunca entrega a ciegas.

### 4b. Transferencia (R2 + R10)
1. El cliente sube el comprobante (imagen) y/o la referencia.
2. El comprobante es **evidencia pendiente**, no confirmación: se
   guarda la fila en `Transferencias` (`Estado_Verif='esperando'`,
   `Pagado?=NO`, `Continuar?=NO`) y la sesión pasa a
   `awaiting_verification`. **Sin PED, sin “Pedido Exitoso”, sin
   entrar a cocina.**
3. **R10 (obligatorio):** el servidor avisa de inmediato al
   propietario/encargado (push + local en sus aparatos staff) con
   pedido, monto, banco y comprobante. Deduplicado por transferencia.
4. **Verificación del propietario** (Configuración → Métodos de Pago →
   «Transferencias por verificar»):
   - **Verificar** → `VERIFY_TRANSFER` aprobado: recién ahí nace el
     `PED…`, el pedido entra `Pendiente` al Centro/Cocina, el trato
     queda `aceptado` ligado y el cliente recibe aviso de confirmación.
   - **Rechazar** → el pedido jamás existe; el trato queda cancelado.
5. El TTL de abandono (15 min) **nunca** vence esta espera: la cierra
   el propietario aprobando/rechazando, no el reloj.

## 5. La empresa recibe y cocina trabaja

1. Al formalizarse, el pedido aparece en el **Centro** (solo `PED…`) y
   en **Cocina** como comanda (solo `PED…` — un trato en negociación
   nunca es comanda).
2. Cocina: `Pendiente → Preparando → Listo`. Cada estado se confirma
   en el servidor antes de reflejarse (regla estricta).

## 6. Entrega

### 6a. Domicilio
1. Centro: **Listo → Enviar Pedido** (`on_the_way`). El rider lo ve en
   **RECOGER** (solo `PED…`).
2. Recoge (`pickupOrder`) → **EN CAMINO**: tracking con mapa/QR.
3. Si el cliente cancela el formal, su trato ligado se cancela en
   cadena **tras** la confirmación del servidor (`syncTratoCancel`).
   El rider nunca cancela tratos por su cuenta.
4. **Entrega:** el rider confirma con QR (`RECIBIR PEDIDO`) → `delivered`.
   Si hay vuelto en efectivo, la tarjeta del rider lo mostró antes de
   entregar (R11). El cliente califica al rider.

### 6b. Recogida local / mesa
1. Centro: **Entregar al Cliente** directo (sin rider).
2. El mesero ve `Pagado`/`Devuelta` en la orden y devuelve el vuelto
   al entregar (R11).

## 7. Guardas anti-pérdida (pedido y dinero)

| Riesgo | Guarda |
|---|---|
| App se cierra a mitad | Sesión de checkout persistida **tras** cada confirmación del servidor; al reabrir restaura el mismo paso sin duplicar propuesta (R3/R5). |
| Rider espera para siempre | Watchdog TTL 15 min: lo abandonado se archiva (cancelado/vencido) **tras éxito del servidor** y sale de Pedidos — overlay, historial y trigger GAS. **Excepción R2:** transferencia en espera nunca vence por TTL. |
| Dinero sin verificar | Transferencia jamás formaliza por comprobante del cliente: sin `VERIFY_TRANSFER` aprobado no hay `PED`, cocina ni éxito. |
| Comprobante ignorado | Aviso obligatorio al propietario al subirlo (R10), deduplicado. |
| Vuelto ignorado | `Pagado`/`Devuelta` visibles para rider y mesero hasta entregar (R11). |
| Doble pedido al reintentar | La propuesta se reutiliza mientras no se concrete. |
| Historial/roles cruzados | Mis Compras por cuenta (nunca compartido); Centro fail-closed sin identidad; modo staff heredado se limpia si la cuenta no es staff; Owner siempre ve todo (R5). |
| Datos viejos en pantalla | Servidor vivo primero; caché solo sin conexión, en un único punto (R9). |
| Rechazo que ensucia | Rechazado no se guarda: ni fila ni archivo (R8). |

## 8. Datos dinámicos (R9)

Todo dato/flujo de datos vive en el servidor (Supabase primario, GAS
respaldo, Firestore) y se refleja sin recompilar: productos, precios,
métodos de pago y cuentas, estados, plazos/TTLs, mensajes, saldos,
riders, inventario. **Recompilar solo** por cambios estructurales/
visuales (botón, ventana, pestaña, excepción nueva, nativo).

## 9. Textos visibles (R12)

Ninguna letra de negocio está pintada en el código: títulos, etiquetas,
estados, mensajes, banners y avisos se leen de `businessInfo.texts`
(columna `TextosNegocio` de `Principal`), con respaldo local solo si el
servidor todavía no tiene el mapa. Cambiar una letra es editar el dato,
no recompilar. Excepción: textos estructurales genéricos ("Aceptar").
