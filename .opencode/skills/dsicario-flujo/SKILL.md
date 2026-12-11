---
name: dsicario-flujo
description: Flujo completo de pedidos DSicario (trato TRT, pedido PED, verificacion de transferencia R2, aviso al propietario R10 y vuelto en efectivo R11). Usar SIEMPRE que se toque checkout, rider, cocina, Centro, pagos o tratos.
---

# DSicario — Flujo de pedidos (trato → pedido → entrega)

Documento rector: `FLUJO-PEDIDOS.md` (repo). Reglas del propietario:
R1–R12 en `AGENTS.md`. **Sí o sí, en el repositorio, antes de dar
cualquier cambio por listo.**

## Modelo (R8)

- **Trato** (`TRT-…`, ID propio desde que nace la negociación): guarda
  **activos y cancelados**. **Rechazado: no se guarda** (ni fila ni
  archivo; `archiveTrato('rechazado')` es no-op y `respondToOffer(false)`
  solo borra la propuesta).
- **Propuesta** (`ORD-…` temporal): la oferta al rider. Nunca factura.
- **Pedido** (`PED…` formal): factura + orden interna de cocina. Solo
  existe tras confirmarse/aprobarse (R1).

## Flujo obligatorio

1. **Selección:** catálogo desde servidor (vivo primero; caché solo
   sin red, un solo punto de respaldo).
2. **Checkout:** propuesta `ORD-…` en servidor (estado `Propuesta`) +
   sesión local persistida **solo tras** respuesta del servidor
   (`waiting_rider`). Reutilizar la propuesta en reintentos.
3. **Rider:** acepta → `awaiting_payment` (aún sin PED); rechaza →
   no se guarda; no responde (25 s) → trato **vencido** archivado.
4. **Pago:**
   - *Efectivo:* rider aceptó + pago en mano → formaliza (nace `PED…`,
     trato `aceptado` ligado, propuesta borrada). Guarda
     `Pagado`/`Devuelta` (vuelto ≥ 0).
   - *Transferencia (R2):* comprobante = evidencia **pendiente**.
     Fila en `Transferencias` (`Estado_Verif='esperando'`), sesión
     `awaiting_verification`. **Sin PED, sin éxito, sin cocina.**
     Aviso inmediato al propietario (R10, deduplicado).
5. **Verificación del propietario** (`VERIFY_TRANSFER` en GAS, solo
   desde Configuración → Métodos de Pago): aprobado → nace el `PED…`,
   entra `Pendiente` al Centro/Cocina, cliente notificado, trato
   `aceptado` ligado. Rechazado → no existe pedido, trato cancelado.
   **El TTL jamás vence una `awaiting_verification`** (guarda en
   checkout, `checkoutSession.isSessionExpired`, overlay y trigger GAS).
6. **Cocina/Centro:** solo `PED…`. Propuestas `ORD-…` jamás aparecen
   como servicio ni como comanda.
7. **Entrega:** domicilio `Listo → Enviar → RECOGER → EN CAMINO → QR →
   delivered`; local/mesa `Entregar al Cliente`. Cancelación del formal
   cancela su trato **tras** confirmación del servidor
   (`syncTratoCancel`); el rider nunca cancela por su cuenta.
8. **Vuelto (R11):** `Pagado`/`Devuelta` visibles para rider y mesero
   hasta entregar. Ningún entregador entrega a ciegas.

## Guardas que no se rompen

- Nada se confirma/muestra antes de la respuesta del servidor (solo
  spinner/progreso). Excepción única: SOLO LOCAL explícito y avisado.
- Abandono (15 min): archiva cancelado/vencido **tras éxito** y sale
  de Pedidos (overlay, historial Mis Compras, trigger GAS) — **salvo**
  `awaiting_verification` (R2).
- Historial por cuenta, nunca compartido; Centro fail-closed sin
  identidad; modo staff heredado se limpia si la cuenta no es staff;
  Owner siempre ve todo (R5/R7).
- Datos dinámicos (R9): ningún dato obliga a recompilar; solo lo
  estructural/visual (botón, ventana, pestaña, excepción, nativo).

## Checklist por cambio

- [ ] ¿Toca checkout/rider/cocina/Centro/pagos/tratos? Aplicar este flujo.
- [ ] ¿La transferencia sigue sin formalizar hasta `VERIFY_TRANSFER`?
- [ ] ¿El aviso R10 llega al propietario al subir el comprobante?
- [ ] ¿El vuelto se ve para rider/mesero antes de entregar (R11)?
- [ ] ¿Rechazado sin fila? ¿Formal solo `PED…` visible en Centro/Cocina?
- [ ] Verificado en web **y** teléfono, y en la pantalla real del APK.
