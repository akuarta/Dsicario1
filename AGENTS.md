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
persistente, así como su pedido y sus tareas.

R6. **Todo el proyecto en GitHub (akuarta/Dsicario1), con la base de
datos actualizada por completo.** Todo el proyecto debe estar en
GitHub: el repositorio guarda el proyecto y la base de datos debe
estar actualizada completamente, de modo que si en algún momento
cambia el teléfono o el proyecto, solo haya que clonar el
repositorio y descargar los archivos y la aplicación quede tal
cual está ahora. Ninguna parte del proyecto (código, esquema y
datos) puede vivir solo en este teléfono.
