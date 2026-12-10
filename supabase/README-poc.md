# PoC Supabase — DSicario (medir antes de migrar)

Objetivo: comprobar con tus datos reales si Supabase responde más
rápido que Google Sheets/Apps Script (hoy: leer todas las hojas
~10–15 s; un borrado ~3 s). No toca la producción actual.

## Pasos (5 minutos)

1. Entra a https://supabase.com → **New project** (plan gratis).
   - Nombre: `dsicario`
   - Região: **South America (São Paulo)** o **US East** (la más cercana).
   - Database password: genera una y guárdala.
2. Espera a que el proyecto termine de aprovisionarse (~2 min).
3. En el panel: **SQL Editor → New query**.
   Pega TODO el contenido de `supabase/import-poc.sql` y pulsa **Run**.
   Debe crear 6 tablas: `productos` (74), `pedidos` (19),
   `pedido_detalle` (20), `almacen` (36), `recetas` (32), `usuarios` (15).
4. **Settings → API**: copia `Project URL` y la `anon public` key.
   **No** compartas la `service_role` key.
5. Pásame por el chat la **Project URL** y la **anon key**.

## Qué mido yo desde aquí (sin tocar tu hoja de Google)

- `GET /rest/v1/pedidos?select=*` (equivalente a leer Pedidos)
- Lectura de todas las tablas en paralelo (equivalente al refresco completo)
- Insert + delete de una fila de prueba en `pedidos` (equivalente a guardar/borrar)

Si los tiempos bajan a ~0,1–0,5 s, migramos el transporte en
`utils/apiCore.js` (la app no cambia de pantalla ni de flujo) y la
hoja queda como respaldo histórico hasta cortar del todo.

## Notas

- Las columnas van en `snake_case` a propósito: el buscador de
  columnas de la app (`getRobustProp`) normaliza igual, así que los
  mapeos actuales siguen funcionando sin reescribir pantallas.
- Todo va como texto en la PoC; los tipos correctos (numéricos,
  fechas) se definen en la migración real.
