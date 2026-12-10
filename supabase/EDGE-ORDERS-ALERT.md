# Aviso de pedido nuevo con app cerrada (fase 2, aún no desplegada)

La app ya avisa en realtime al instante con la app abierta
(polling de 60 s como respaldo). Esto es para que el aviso de
pedido nuevo llegue al staff/admin/owner **con la app cerrada**:

1. Edge Functions → Create function `order-alerts` → pega el código
   de `functions/order-alerts/index.ts` → Deploy.
   (`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` ya vienen inyectadas
   por Supabase; no pegues la service key en el código.)
2. Database → Webhooks → Create webhook:
   - Tabla: `pedidos`, eventos: **INSERT**
   - Tipo: **Edge Function** → `order-alerts`
3. Prueba: crea un pedido nuevo desde otra cuenta/sesión; debe llegar
   el push a los teléfonos del personal que hayan iniciado sesión
   (su token queda en `usuarios.pushtoken`), excepto a quien pidió.

Sin desplegar esto, el aviso de pedido nuevo sigue funcionando con
la app abierta (Realtime en cliente + polling). Los avisos al cliente
y al rider por cambio de estado ya llegan con la app cerrada vía
Google (espejo de cada escritura), como hasta ahora.
