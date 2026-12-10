# Alerta de stock bajo con app cerrada (fase 2, aún no desplegada)

La app ya avisa en realtime al instante del cruce mientras está
abierta (suscripción en `contexts/AppContext.js`). Esto es para que
también llegue con la app **cerrada**, vía push:

1. SQL Editor (una sola vez):
   `alter table almacen replica identity full;`
2. Edge Functions → Create function `stock-alerts` → pega el código de
   `functions/stock-alerts/index.ts` → Deploy.
   (Las variables `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` ya
   vienen inyectadas por Supabase; no pegues la service key en el código.)
3. Database → Webhooks → Create webhook:
   - Tabla: `almacen`, eventos: **UPDATE**
   - Tipo: **Edge Function** → `stock-alerts`
4. Prueba: baja un insumo de sobre el mínimo a bajo el mínimo desde la
   app u otra sesión; debe llegar el push a los teléfonos admin/owner
   que hayan iniciado sesión (su token queda en `usuarios.pushtoken`).

Sin desplegar esto, la alerta sigue funcionando con la app abierta
(Realtime en cliente + respaldo por sincronización de 60 s).
