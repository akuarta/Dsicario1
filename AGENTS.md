# Reglas de trabajo — DSicario (no romper lo anterior)

Estas reglas existen porque ya pasó: arreglar una cosa rompió otra
(defecto "solo local" → pedidos invisibles al admin; migración a
Supabase → `gasPost` sin exportar rompió el guardado de inventario).
Se cumplen en **todo** cambio, sin excepción:

1. **Mapa de impacto antes de tocar.** Antes de editar una función,
   exportación, caché o valor por defecto, buscar con grep/código
   quiénes la usan (importadores, llamadas, pantallas). Si otro
   flujo depende de eso, el cambio lo contempla o no se hace.
2. **Nunca cambiar un defecto global a la ligera.** Valores por
   defecto de transporte, caché, guardado o permisos afectan a
   todos los aparatos y cuentas: se justifican con evidencia y se
   verifica el flujo completo (cliente → servidor → admin) antes
   de darlo por bueno.
3. **Cambios mínimos y reversibles.** Una cosa por vez, el diff más
   chico que resuelve, sin reescribir lo que funciona. Si algo sale
   mal, se revierte esa pieza sin arrastrar el resto.
4. **Verificación cruzada obligatoria tras cada arreglo.** Además
   del flujo tocado, comprobar que siguen bien los vecinos
   frecuentes: arranque/carga, login, crear pedido y que aparezca
   en el Centro del admin, guardar en Inventario, notificaciones
   y borrado/limpieza. Bundle/compilación sin errores no basta:
   se piensa qué otro flujo comparte el código tocado.
5. **Evidencia antes que suposición.** Si algo falla, primero medir
   con datos (logs, consultas al servidor, capturas) y recién
   después tocar código. Nada de arreglos "por si acaso".
   En lecturas, un fallo transitorio de red se registra con
   `console.warn` (nunca `console.error`, que abre el overlay rojo
   en desarrollo); el error rojo queda para fallos reales de escritura.
6. **UI según el skill `dsicario-ui`** (`.opencode/skills/dsicario-ui/SKILL.md`):
   botones en `ButtonRow` centrados que envuelven, `AppButton` con
   spinner interno al guardar, barra superior al refrescar. Nada de
   filas `space-between` con botones de texto.

## Regla estricta: confirmar solo tras guardar en servidor

Ningún cambio se muestra como confirmado (alerta de éxito, cierre de
modal, lista actualizada) hasta que la escritura responde éxito
desde Supabase o su respaldo Google. Prohibido el optimismo que
confirma antes de la respuesta: se puede mostrar progreso
(spinner del botón), jamás el resultado como hecho. Si el servidor
falla o no responde éxito, la UI no cambia y se avisa error.
Única excepción: modo SOLO LOCAL (opt-in por aparato), donde la
confirmación es el guardado en el aparato y la UI debe decirlo.

El pedido se formaliza (número PED y servicio/mesa) solo tras
aceptación del rider y confirmación de pago/transferencia; antes
es propuesta temporal reutilizable sin número formal.
Los tratos rechazados/cancelados/vencidos se archivan en Tratos
con su propio ID y salen de Pedidos; al aceptarse quedan archivados
con el ID del pedido formal creado.

Orden de trabajo por cambio: impacto → diff mínimo → verificar lo
tocado **y** los vecinos → recién entonces reportar como listo.

## Reglas del propietario (anotar tal cual se dictan)

Se suman a las anteriores y rigen todo desarrollo. Si un cambio las
contradice, se detiene y se consulta antes de aplicar.

R1. **El pedido solo se genera tras confirmar el pedido completo.**
El pedido se genera con su código solo cuando está confirmado y
aprobado. Nada de crear el pedido antes eligiendo si es
transferencia, si es trato, ni ningún otro camino: el código del
pedido nace en la confirmación/aprobación, no antes.

R2. **Transferencia en espera = pedido NO aprobado ni confirmado.**
Cuando un pedido está en espera de la transferencia no puede ser
aprobado ni confirmado. La transferencia tiene que llegarle al
propietario, y el propietario verificar que la transferencia llegó;
recién entonces se confirma el pedido.
- El comprobante que adjunta el cliente **no** es confirmación: es
  evidencia pendiente de verificación del propietario.
- Mientras la transferencia espera verificación, **no se acuña código
  formal (`PED…`), no entra al Centro/Cocina como pedido, no se
  asigna al rider como servicio, no se confirma al cliente**:
  el pedido queda en espera de verificación (solo visible a su dueño
  y al propietario), con su voucher guardado.
- El plazo de abandono de tratos (15 min / TTL) **nunca** cancela ni
  formaliza una transferencia en espera: vencido el plazo, el trato de
  *negociación de despacho* puede vencer, pero la espera de
  verificación del propietario sigue abierta hasta que el propietario
  la apruebe o la rechace. Nadie confirma por silencio, por plazo ni
  por reintento del cliente.

R3. **Pedido confirmado + app caída = el pedido reaparece al abrir.**
Si una aplicación tiene el pedido confirmado y se cae, al volver a
abrir la aplicación el pedido confirmado debe aparecer ya en la
aplicación finalizada. Cachear en el aparato el carrito y demás
productos es opción de implementación, pero el pedido confirmado
nunca puede perderse por un cierre o reinicio de la app.

R4. **Toda petición al servidor lleva su animación de carga, sí o sí.**
Todas las peticiones y servicios del servidor que se vayan
actualizando y generando deben tener su animación de carga. La
pantalla no puede quedarse congelada simplemente sin acción: debe
tener alguna clase de animación (la que resulte más conveniente
crear) siempre, cuando haga una petición del servidor o cuando haya
un cambio que necesite una carga.

R5. **Roles completamente modulados e independientes, con
persistencia fundamental.** Los roles deben estar completamente
modulados e independientes: no se liga un rol con otro rol. La
persistencia es fundamental en la aplicación: cuando salga de un
rol no vuelvo a entrar en él, y si el teléfono se cae o se apaga,
cuando vuelva a entrar la aplicación debe mostrar el rol
persistente, así como su pedido y sus tareas. Una persona es una
sola fila en Usuarios por correo: todo guardado de sesión, rol o
perfil busca primero la fila por correo (normalizado) y actualiza
esa misma conservando su `ID_User`; nunca se crea otra fila para la
misma cuenta (al leer se deduplica por correo conservando la mejor
fila). Duplicar filas rompe esta persistencia: la misma cuenta con
IDs distintos puede heredar modos/roles ajenos.

R6. **Todo el proyecto en GitHub (akuarta/Dsicario1), con la base de
datos actualizada por completo.** Todo el proyecto debe estar en
GitHub: el repositorio guarda el proyecto y la base de datos debe
estar actualizada completamente, de modo que si en algún momento
cambia el teléfono o el proyecto, solo haya que clonar el
repositorio y descargar los archivos y la aplicación quede tal
cual está ahora. Ninguna parte del proyecto (código, esquema y
datos) puede vivir solo en este teléfono.

R7. **Volver al chat: seguir hablando en esta conversación, sí o sí.**
El agente vuelve a esta conversación de OpenCode para seguir hablando
con el propietario y **no** la abandona por otra pantalla, app o
sesión. Al reabrir OpenCode —en Termux o en la app— debe aterrizar en
la última conversación abierta (la de trabajo en curso), no en una
nueva ni en la pantalla de inicio. Si la interfaz no lo hace sola,
se deja el camino listo (alias/`--continue` en Termux y la sesión
identificada) y se comprueba; perder el hilo de la conversación es
un fallo, no un detalle.

R8. **Pedido = factura y orden interna de cocina; Trato = negociación.**
- **Pedido:** es la factura y la orden interna de cocina. Solo existe
  como pedido tras confirmarse/aprobarse (con su código formal), para
  facturar y para que cocina lo prepare. Sin confirmación no hay
  pedido: no entra al Centro/Cocina como servicio.
- **Trato:** es la negociación previa (propuesta al rider, espera de
  aceptación/pago). Nace con su **propio ID de trato** desde que la
  negociación empieza y guarda el historial de tratos **activos y
  cancelados**. El pedido formal, al crearse, queda ligado a su trato.
- **Rechazados:** un trato rechazado **no se guarda** en Tratos: ni su
  archivo ni su fila quedan registrados; la propuesta simplemente
  desaparece. Solo se conservan tratos activos y cancelados.
- Corolario operativo: nunca crear un pedido formal para “guardar” una
  negociación, y nunca archivar un rechazo como si fuera un trato.

R9. **Datos dinámicos: ningún dato obliga a recompilar.**
Todo dato y flujo de datos debe poder modificarse sobre la marcha sin
recompilar: textos, etiquetas, métodos de pago, cuentas bancarias,
estados y sus equivalencias, plazos/TTLs, mensajes, saldos, riders,
productos, inventario y cualquier valor de negocio vive en los datos
del servidor (Supabase/GAS/Firestore), y la app lo lee en vivo.
- **Recompilar solo** cuando cambie algo **estructural/visual**:
  un botón o ventana nueva, una pestaña nueva, una excepción/pantalla
  nueva, un módulo nativo o un cambio de esquema que la app no sepa
  interpretar.
- **Nunca recompilar por un dato:** cambiar una letra, un precio, un
  estado, un método de pago o un plazo jamás exige build: se edita el
  dato en el servidor y la app lo refleja al sincronizar.
- Si un valor de negocio está *hardcodeado* en el código, es un bug
  de esta regla: se mueve a datos antes de dar el cambio por listo.

R10. **Comprobante de transferencia: aviso obligatorio al propietario.**
Cuando un cliente sube un comprobante de transferencia, el servidor
debe avisar **de inmediato** al propietario/encargado (push + local
en sus aparatos de staff), con pedido, monto, banco y enlace al
comprobante. Sin ese aviso, la verificación de R2 depende de que el
dueño abra Configuración por casualidad: eso es un fallo. El aviso
se registra/deduplica por transferencia y nunca sustituye la
verificación manual: solo la anuncia.

R11. **Efectivo con vuelto: quien entrega ve cuánto devolver.**
Cuando el cliente paga en efectivo por encima del total, el monto
recibido y la devolución (`Pagado`/`Devuelta`) viajan en el pedido
desde el checkout y deben verse **en la pantalla de quien entrega**
(rider en RECOGER/EN CAMINO y mesero en mesa), antes de entregar.
Ningún repartidor ni mesero entrega dinero sin saber el vuelto: si
el pedido trae devolución > 0, su tarjeta lo muestra destacado hasta
que la entrega se confirma. El vuelto en efectivo lo lleva quien
entrega; nunca se asume que el cliente “se arregla solo”.

R12. **Ninguna letra visible está pintada en el código: todo texto
viene del servidor.** Todo lo que se lee en la app — títulos,
etiquetas, estados, mensajes, botones con texto de negocio, montos
con su formato, avisos — se resuelve desde los datos del servidor
(Supabase/GAS/Firestore) en cada sincronización; el código solo
aporta la estructura (layout, componentes, navegación). Cambiar una
letra, una etiqueta o un mensaje es editar el dato en el servidor,
jamás recompilar. Si un texto visible está *hardcodeado* en una
pantalla, es un bug de esta regla: se mueve a datos del servidor
(mapa de textos del negocio) antes de dar el cambio por listo.
Excepción única: textos puramente estructurales sin significado de
negocio (p. ej. el nombre técnico de un botón genérico “Aceptar”)
pueden vivir en el código; todo lo demás, a datos.

R13. **Se agrega en una parte y es en todo: nada atrapado ni
duplicado.** Todo dato se maneja igual en toda la app desde el
servidor: lo que se crea, cambia o borra en un aparato o pantalla
aparece igual en todos los demás (Supabase primario + espejo
Google), sin quedarse atrapado en una sola fuente y sin duplicarse
ni en filas ni en columnas. Si un dato existe solo en un lado, está
atrapado: se replica o se elimina en ambos lados hasta que las
fuentes coincidan. Borrar en una parte = borrar en todas.


