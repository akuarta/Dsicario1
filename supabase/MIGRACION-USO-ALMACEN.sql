-- "Usado como" por materia prima (inventario global por uso):
-- marcas/versiones distintas comparten la misma aplicacion de uso
-- (ej. Aceite WALA / Aceite X -> 'Freir'). Texto libre normalizado
-- desde la app con sugerencias de usos existentes.
-- NULL = aun sin asignar (no pisa nada). El espejo GAS (Almacen)
-- recibe la columna 'Uso' por el mismo UPSERT.

alter table public.almacen add column if not exists uso text;

comment on column public.almacen.uso is 'Uso/aplicacion compartido entre marcas y versiones (R5/R13)';

-- Verificacion:
-- select column_name, data_type, is_nullable
-- from information_schema.columns
-- where table_schema = 'public' and table_name = 'almacen' and column_name = 'uso';
