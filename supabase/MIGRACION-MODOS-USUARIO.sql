-- Persistencia en servidor de los modos por cuenta (R5/R13):
-- el modo de empleado activo y el modo cliente vivian solo en el
-- aparato (AsyncStorage). Pasan a la fila del usuario por correo:
--   staff_mode : '' (sin modulo), 'cocina', 'mesero', 'repartidor'
--   client_mode: 'TRUE' / 'FALSE' (switch de vista cliente del staff)
-- NULL = aun no registrado desde un aparato (no pisa lo local).
-- El espejo GAS (Usuarios) recibe las mismas columnas por el UPSERT:
-- backend/Code.gs crea el encabezado si falta.

alter table public.usuarios add column if not exists staff_mode text;
alter table public.usuarios add column if not exists client_mode text;

comment on column public.usuarios.staff_mode is 'Modo de empleado activo persistido por cuenta (R5)';
comment on column public.usuarios.client_mode is 'Modo cliente activo persistido por cuenta (R5)';

-- Verificacion:
-- select column_name, data_type, is_nullable
-- from information_schema.columns
-- where table_schema = 'public' and table_name = 'usuarios'
--   and column_name in ('staff_mode', 'client_mode');
