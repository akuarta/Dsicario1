# DSicario — Plan de protección de Supabase (RLS)

> Estado: **Fase 0 desplegada y verificada (15/12/2026)**. La Edge Function
> `firebase-session` está activa y la cuenta espejo del Owner ya se creó vía
> el puente (`bridged_from: firebase-session`). El SQL de Fase 1 **no** se
> corre hasta que la build con el puente esté instalada en todos los
> aparatos. Se aplica por fases, verificando el flujo completo (cliente →
> Centro → cocina → inventario → rider → Mis Compras) tras cada fase, en web
> **y** en teléfono, antes de pasar a la siguiente.

## 1. Estado medido (10/12/2026)

- Todas las tablas responden `200` con la **anon key pública**
  (`sb_publishable_...`, embebida en `constants/Config.js` y por tanto ya
  publicada en GitHub): cualquiera con esa key puede leer y escribir:
  `pedidos`, `pedido_detalle`, `tratos`, `usuarios` (incluye `pushtoken`),
  `productos`, `almacen`, `recetas`.
- Velocidad medida: Supabase directo 438–789 ms/tabla vs GAS 2.056–2.301 ms.
  **Por eso no se vuelve a GAS**: la protección debe hacerse con RLS,
  manteniendo el acceso directo de la app a Supabase.
- La app **no tiene sesión en Supabase**: `getSupabaseClient` usa
  `persistSession: false` y `sbRequest` manda siempre la anon key.
  La identidad real vive en **Firebase Auth** (`contexts/AuthContext.js`) y
  el rol sale de la tabla `usuarios` (`emailuser` → `usertype`/`id_usertype`,
  ver `UserContext.syncUserRole`). Supabase hoy no sabe quién es el usuario:
  por eso RLS por usuario exige una identidad puente (ver §4).

## 2. Inventario de tablas (columnas vivas)

| Tabla | Columnas clave | Escritura hoy |
|---|---|---|
| `pedidos` | `id_pedido, estado, email, id_usuario, id_rider, id_repartidor, id_mesa, total, pedido_items` | checkout, Centro, cocina, rider, historial |
| `pedido_detalle` | `id_pedido, id_producto, cantidad, estado, pedido_items` | checkout/deducción |
| `tratos` | `id_trato, id_pedido, estado, id_pedido_formal, email, id_usuario, id_rider` | `archiveTrato`, `syncTratoCancel`, watchdog |
| `usuarios` | `id_user, emailuser, usertype, id_usertype, pushtoken, online` | login/registro/push |
| `productos` | `id_producto, nombre, precio, categoria…` | catálogo/admin |
| `almacen` | `idmp, materia_prima, cant_en_almacen, stock_minimo…` | inventario/deducción |
| `recetas` | `idrecetas, productos_terminados, ingrediente, cant_pocion` | inventario |

Columnas de identidad por tabla: `pedidos`/`tratos` → `email` + `id_usuario`;
`usuarios` → `emailuser` + `id_user`. **Sin `auth.users` hoy**, el puente debe
ligar `email` (lowercase) contra la sesión.

## 3. Estrategia en 3 fases (nunca cerrar todo de golpe)

### Fase 0 — Preparación (sin tocar permisos) — HECHA en código
1. Respaldar la base (export SQL completo → va a R6/GitHub).
2. Puente por **Edge Function** (`firebase-session`, elegida 15/12/2026):
   la función verifica el ID token de Firebase con Google, crea la
   cuenta espejo en Supabase Auth con id determinista desde el uid de
   Firebase y devuelve un `token_hash` de magiclink. Funciona igual con
   login de Google (sin contraseñas espejo en los aparatos). Service
   role solo en el servidor, jamás en la app ni el repo.
3. En la app (ya implementado): sesión Supabase persistente en el
   aparato (`persistSession: true` + AsyncStorage); tras el login de
   Firebase, `syncSupabaseSessionFromFirebase` canjea el puente con
   `verifyOtp`; `sbRequest` manda el JWT de sesión si existe, si no la
   anon key. **Sin cambio visual ni de flujo para el usuario.** Si la
   función aún no está desplegada, el puente falla en silencio
   (`console.warn`) y todo sigue como hoy.
4. Desplegar la función (pasos en su README) e instalar la build con el
   puente en todos los aparatos ANTES de la Fase 1.

### Fase 1 — RLS permisiva de transición (sigue funcionando igual)
Activar RLS en todas las tablas y crear políticas **que permiten lo mismo
que hoy** pero ya con el andamiaje montado. Si algo falla, se revierte
quitando una policy, sin perder datos. Sirve para probar el puente en
producción sin riesgo.

```sql
-- Ejecutar en el SQL Editor de Supabase (Fase 1: andamiaje, sin restriccion)
alter table public.pedidos        enable row level security;
alter table public.pedido_detalle enable row level security;
alter table public.tratos         enable row level security;
alter table public.usuarios       enable row level security;
alter table public.productos      enable row level security;
alter table public.almacen        enable row level security;
alter table public.recetas        enable row level security;

-- Transicion: autenticado puede lo mismo que hoy; anon nada.
create policy "auth_all_pedidos"  on public.pedidos        for all to authenticated using (true) with check (true);
create policy "auth_all_detalle"  on public.pedido_detalle for all to authenticated using (true) with check (true);
create policy "auth_all_tratos"   on public.tratos         for all to authenticated using (true) with check (true);
create policy "auth_all_usuarios" on public.usuarios       for all to authenticated using (true) with check (true);
create policy "auth_all_productos" on public.productos     for all to authenticated using (true) with check (true);
create policy "auth_all_almacen"  on public.almacen        for all to authenticated using (true) with check (true);
create policy "auth_all_recetas"  on public.recetas        for all to authenticated using (true) with check (true);
```

### Fase 2 — RLS por dueño y rol (el cierre real)
Con el puente probado, reemplazar las policies `auth_all_*` por finas.
Helper: el rol se lee de `usuarios` por el email de la sesión (la misma
fuente que usa `syncUserRole`), nunca del cliente.

```sql
-- Helper: rol actual desde la tabla usuarios (email de la sesion)
create or replace function public.mi_rol() returns text
language sql stable security definer set search_path = public as $$
  select lower(coalesce(usertype, ''))
  from public.usuarios
  where lower(emailuser) = lower(auth.jwt() ->> 'email')
  limit 1;
$$;

-- pedidos/tratos: el cliente solo ve/edita lo suyo; staff segun rol.
create policy "pedidos_dueno" on public.pedidos for select to authenticated using (
  lower(email) = lower(auth.jwt() ->> 'email')
  or id_usuario = (select id_user from public.usuarios where lower(emailuser) = lower(auth.jwt() ->> 'email') limit 1)
  or public.mi_rol() in ('admin','owner','administrador','cocina','mesero','delivery','repartidor')
);
create policy "pedidos_staff_write" on public.pedidos for update to authenticated using (
  public.mi_rol() in ('admin','owner','administrador','cocina','mesero','delivery','repartidor')
) with check (true);
create policy "pedidos_insert_propio" on public.pedidos for insert to authenticated with check (
  lower(email) = lower(auth.jwt() ->> 'email')
  or public.mi_rol() in ('admin','owner','administrador','cocina','mesero','delivery','repartidor')
);
-- detalle y tratos: misma logica por dueno (via pedidos) / rider asignado.
-- usuarios: cada quien lee/edita su fila; staff lee todas (directorio).
-- productos/recetas: lectura publica autenticada; escritura solo staff/admin.
-- almacen: solo staff/admin (el cliente no necesita inventario).
```

> Nota de implementación: `mi_rol()` con `security definer` evita recursión
> de RLS sobre `usuarios`. Probar siempre tras aplicar: si el helper devuelve
> vacío, nadie ve nada (fail-closed, seguro pero-visible al instante).

## 4. Puente de identidad (código, sin tocar pantallas)

1. `config/supabaseClient`: `persistSession: true, autoRefreshToken: true`.
2. Tras `signInWithEmailAndPassword` (Firebase) OK → `supabase.auth.signInWithPassword({ email, password })`
   con la cuenta espejo. Si espejo no existe aún, **no bloquear** el login:
   seguir con anon (Fase 0 tolera ambos mundos).
3. `sbRequest`: `Authorization: Bearer <session.access_token || anon_key>`.
4. Al cerrar sesión Firebase → `supabase.auth.signOut()`.
5. **Nunca** loguear tokens; la sesión vive solo en el aparato (AsyncStorage
   del SDK de Supabase).

Riesgo a vigilar: doble sesión (Firebase + Supabase) si una vence antes que
la otra → re-login silencioso en el espejo cuando haya credencial guardada
en el llavero del aparato, o fallback temporal a anon **solo si** las
policies de Fase 1 lo permiten. En Fase 2 ese fallback desaparece.

## 5. Checklist de verificación (obligatorio tras cada fase)

- [ ] Login cliente entra; ve catálogo (`productos`) y sus pedidos.
- [ ] Crear pedido delivery: propuesta `ORD-…` llega al rider; al pagar se formaliza `PED…` y aparece en Centro.
- [ ] Centro (staff): ve pedidos de todos; cocina solo los de cocina; mesero solo local/suyos.
- [ ] Cocina actualiza estado; rider acepta/recoge/entrega; cliente sigue el tracking.
- [ ] Inventario: guardar stock/min/max; deducción por venta; alerta de stock bajo.
- [ ] Mis Compras: solo lo propio; Cancelar pedido en curso; Limpiar (Solo local / Mi cuenta) borra en servidor y **no resucita** tras recargar.
- [ ] Tratos del rider: solo los suyos; abandonados se cancelan solos tras TTL.
- [ ] Anon sin sesión (otra app/tercero con la key vieja): **0 filas** en todo.
- [ ] Web y teléfono (mismo bundle, dos plataformas).

## 6. Rollback

En cualquier fase, si el flujo se rompe: `alter table … disable row level
security` (vuelve al estado actual) o borrar la policy nueva. Los datos no
se tocan en ninguna fase: RLS solo gobierna acceso, nunca el contenido.

## 7. Qué queda fuera de esta fase

- Sacar la anon key del repo (rojarla tras activar RLS: cambiarla en el
  dashboard y en `Config.js`; la vieja deja de servir sola).
- Redepliegue GAS (`backend/Code.gs`) con properties `SUPABASE_URL/KEY`
  secretas de servidor (service role solo en GAS, jamás en la app).
- R2 (verificación de transferencia por el propietario) y R4 (animación en
  toda petición): reglas de origen anotadas, se implementan en su propio lote.

## 8. Principio Flag del propietario (punto 1, fase de seguridad)

Definido por el propietario: **la llave de acceso a las APIs (Supabase y
Google) la otorga su cuenta de usuario**. Sin el correo del propietario
autenticado (claim `email` del JWT del puente Firebase→Supabase), nadie —
aunque tenga la URL del proyecto y la llave pública — puede validar ni
acceder a la base de datos.

En RLS esto se expresa como: políticas por rol donde el Owner/Admin
verifica su correo contra el correo propietario configurado en el
servidor, y el resto de roles solo accede a lo suyo (pedidos propios,
catálogo público, etc.). La llave pública sola = 0 filas (checklist §5).
Este principio se implementa en la fase de seguridad (RLS Fase 1 en
adelante), no en la app: en el cliente no se confía en ningún flag local.
