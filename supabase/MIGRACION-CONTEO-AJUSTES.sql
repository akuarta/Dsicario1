-- Conteo físico al recibir compra: auditoría de ajustes sistema vs físico.
-- Una fila por insumo ajustado (también sobrantes). El valor se calcula
-- al costo FIFO del lote y entra al costo real con merma.
-- Espejo GAS: hoja 'AjustesInventario' (la crea el UPSERT genérico).

create table if not exists public.ajustes_inventario (
  idajuste text primary key,
  idmp text,
  materia_prima text,
  uso text,
  sistema_porciones numeric,
  fisico_porciones numeric,
  diferencia numeric,
  costo_unitario numeric,
  valor_ajuste numeric,
  fecha timestamptz,
  motivo text
);

alter table public.ajustes_inventario enable row level security;
