-- DSicario — Columnas faltantes en Supabase (ejecutar UNA vez)
-- Proyecto: jiwvsomdgdkmaaeivsjy (Supabase > SQL Editor > pegar y correr).
-- Seguro de re-ejecutar: todo es IF NOT EXISTS.
-- APLICADA Y VERIFICADA: 15/12/2026 — 17/17 columnas presentes y
-- escrituras de prueba OK en pedidos, tratos, usuarios, almacen y
-- pedido_detalle (filas de prueba eliminadas tras verificar).
-- Sin esto, la app igual funciona (el escritor quita la columna que
-- falta y el espejo de Google la guarda completa), pero estos datos
-- solo viven en Google hasta que la columna exista aqui.

-- Pedidos / Tratos: propina (solo mesero), mesero que atiende e
-- inventario ya descontado.
alter table public.pedidos add column if not exists propina_monto text;
alter table public.pedidos add column if not exists propina_pct text;
alter table public.pedidos add column if not exists propina_para text;
alter table public.pedidos add column if not exists id_mesero text;
alter table public.pedidos add column if not exists inventario_descontado text;

alter table public.tratos add column if not exists propina_monto text;
alter table public.tratos add column if not exists propina_pct text;
alter table public.tratos add column if not exists propina_para text;
alter table public.tratos add column if not exists id_mesero text;
alter table public.tratos add column if not exists inventario_descontado text;

-- Usuarios: latido de presencia, Disponible (switch personal) y
-- comision/incentivo por empleado.
alter table public.usuarios add column if not exists ultima_conexion text;
alter table public.usuarios add column if not exists disponible_trabajo text;
alter table public.usuarios add column if not exists comision_activa text;
alter table public.usuarios add column if not exists comision_porcentaje text;

-- Almacen: stock maximo (el minimo ya existe).
alter table public.almacen add column if not exists stock_maximo text;

-- Pedido detalle: precio unitario y fecha/hora (carrito de mesero).
alter table public.pedido_detalle add column if not exists precio_unitario text;
alter table public.pedido_detalle add column if not exists fecha_hora text;
