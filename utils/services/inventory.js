import { CONFIG } from '../../constants/Config';
import { gasPost, fetchWholeData, resolveSheetData, getRobustProp, fetchSheetRows } from '../apiCore';

/**
 * Fetch all items from Almacen (Raw Materials)
 */
export const fetchAlmacen = async () => {
  try {
    const wholeData = await fetchWholeData(false, false);
    let raw = null;
    if (wholeData) {
      raw = resolveSheetData(wholeData, 'Almacen');
    }
    if (!raw || raw.length === 0) {
      raw = await fetchSheetRows('Almacen');
    }
    
    return raw.filter(item => getRobustProp(item, 'IDmp') || getRobustProp(item, 'Materia prima'))
      .map(item => ({
        id: String(getRobustProp(item, 'IDmp')),
        nombre: getRobustProp(item, 'Materia prima') || 'Sin nombre',
        codigoBarras: getRobustProp(item, 'Codigo de barras') || getRobustProp(item, 'Codigo') || getRobustProp(item, 'Barcode') || '',
        categoria: getRobustProp(item, 'Categoria') || 'Directo',
        uso: String(getRobustProp(item, 'Uso') || getRobustProp(item, 'uso') || getRobustProp(item, 'Usado como') || '').trim(),
        cantidadEmpaque: parseFloat(getRobustProp(item, 'Cant. de empaque')) || 0,
        tipoEmpaque: getRobustProp(item, 'Tipo de empaque') || '',
        unidadesPorEmpaque: parseFloat(getRobustProp(item, 'Und. x empaque')) || 1,
        cantidadUnidades: parseFloat(getRobustProp(item, 'cant. de und.')) || 0,
        stockActual: parseFloat(getRobustProp(item, 'cant. en almacen')) || 0,
        costoUnitario: parseFloat(getRobustProp(item, 'Coste unitario')) || 0,
        entradas: parseFloat(getRobustProp(item, 'cant. entrada')) || 0,
        salidas: parseFloat(getRobustProp(item, 'cant. de salida')) || 0,
        porcionesPorUnidad: parseFloat(getRobustProp(item, 'Porcion x und')) || 1,
        tipoPorcion: getRobustProp(item, 'Porcion') || 'unidad',
        tipoMedida: getRobustProp(item, 'Tipo medida') || getRobustProp(item, 'Porcion') || 'und',
        cantidadPorciones: parseFloat(getRobustProp(item, 'cant. porcion')) || 0,
        costoTotal: parseFloat(getRobustProp(item, 'Coste total')) || 0,
        stockMinimo: parseFloat(getRobustProp(item, 'Stock minimo')) || 0,
        stockMaximo: parseFloat(getRobustProp(item, 'Stock maximo')) || 0,
        fecha: getRobustProp(item, 'Fecha') || getRobustProp(item, 'fecha') || ''
      }));
  } catch (error) {
    console.warn('[API] Almacén sin respuesta (se usa caché):', error?.message || error);
    return [];
  }
};

// Descuento por "Usado como" (grupo global): la receta pide un uso
// y el descuento sale de todas las marcas/versiones con ese uso.
// Compatibilidad: si el ingrediente llega por nombre exacto de un
// insumo con uso, se descuenta de su grupo completo.
// Normalizacion fuerte para comparar usos/nombres: ignora espacios
// (inicio, repetidos o entre palabras), mayusculas/minusculas,
// camelCase, puntuacion y tildes ('Freír' = 'FREIR' = 'usoComo' estilo).
export const normUsoKey = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Una materia puede tener MAS de un uso: se guarda como lista
// separada por comas ('Freír, Cocinar') en el mismo campo uso.
export const usoTokens = (v) => String(v || '').split(/[,;]/).map(s => normUsoKey(s)).filter(Boolean);

export const resolveUsoGroup = (almacen, ingredientName) => {
  // Si el ingrediente trae lista ('Freír, Cocinar'), manda el primer uso.
  const key = usoTokens(ingredientName)[0] || normUsoKey(ingredientName);
  if (!key || !Array.isArray(almacen)) return [];
  const byUso = almacen.filter(a => usoTokens(a.uso).includes(key));
  if (byUso.length) return byUso;
  const exact = almacen.find(a => normUsoKey(a.nombre) === key);
  if (!exact) return [];
  const usosExacto = usoTokens(exact.uso);
  return usosExacto.length ? almacen.filter(a => usoTokens(a.uso).some(t => usosExacto.includes(t))) : [exact];
};

export const itemStockPool = (a) => (Number(a?.cantidadPorciones) > 0 ? Number(a.cantidadPorciones) : (Number(a?.stockActual) || 0));

// FIFO: primero el mas viejo del grupo (fecha de registro si existe;
// si no, el orden de registro tal como viene de Almacen).
export const sortUsoFifo = (group) => {
  const ts = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : null; };
  return (group || []).map((a, idx) => ({ a, idx }))
    .sort((x, y) => {
      const tx = ts(x.a.fecha), ty = ts(y.a.fecha);
      if (tx !== null && ty !== null && tx !== ty) return tx - ty;
      return x.idx - y.idx;
    })
    .map(x => x.a);
};

// ===== Conteo físico al recibir la compra (sistema vs. físico) =====
// Motor puro: nada de red aquí. El conteo se hace por insumo/lote en
// porciones; la diferencia se valora al costo del lote y entra al
// costo real con merma. Sin diferencia no hay ajuste ni auditoría.
const round2 = (n) => {
  const v = (Number(n) || 0) * 100;
  // Half-up decimal (88.885 -> 88.89), sin binario flotante hacia abajo.
  return (Math.sign(v) * Math.floor(Math.abs(v) + 0.5 + 1e-9)) / 100;
};

export const normalizeCount = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export const buildPhysicalAdjustment = ({ item, physicalPorciones, systemPorciones }) => {
  const fisico = normalizeCount(physicalPorciones);
  const sistema = normalizeCount(systemPorciones);
  if (fisico === null || sistema === null) return null;
  const diferencia = round2(fisico - sistema);
  if (diferencia === 0) return null;
  const costo = Number(item?.costoUnitario) || 0;
  return {
    idItem: String(item?.id || ''),
    nombre: String(item?.nombre || ''),
    uso: String(item?.uso || ''),
    sistema,
    fisico,
    diferencia,
    costoUnitario: costo,
    valor: round2(diferencia * costo),
  };
};

// La merma atribuible a productos vendidos nunca supera el ajuste:
// si no hay consumo teórico en el periodo, queda como desviación
// del insumo (registrada, pero sin inventar asignación por producto).
export const buildCostAttribution = ({ valorAjuste = 0, costeTeoricoDelPeriodo = 0 } = {}) => {
  const valor = round2(valorAjuste);
  const teorico = round2(costeTeoricoDelPeriodo);
  if (!(teorico > 0)) return { atribuible: 0, noAtribuible: valor, costeTeoricoDelPeriodo: teorico };
  return { atribuible: valor, noAtribuible: 0, costeTeoricoDelPeriodo: teorico };
};

// Margen mínimo del servidor (Principal.TextosNegocio.minMarginPct).
// El 10% es solo el valor inicial del dato cuando el servidor aún no
// lo trae; jamás un porcentaje anclado en código como regla de negocio.
export const resolveMinMarginPct = (businessInfo) => {
  const raw = Number(businessInfo?.texts?.minMarginPct ?? businessInfo?.minMarginPct);
  return Number.isFinite(raw) && raw >= 0 && raw < 100 ? raw : 10;
};

export const minPriceForMargin = (costoTotal, margenPct = 10) => {
  const costo = Number(costoTotal) || 0;
  const pct = Number(margenPct);
  if (!(costo > 0) || !Number.isFinite(pct) || pct < 0 || pct >= 100) return costo > 0 ? round2(costo) : 0;
  return round2(costo / (1 - pct / 100));
};

export const calcProductMargin = ({
  precio = 0,
  costeDirecto = 0,
  costeDesechables = 0,
  costeMermaAtribuida = 0,
  margenMinimoPct = 10,
} = {}) => {
  const p = Number(precio) || 0;
  const costoTotal = round2((Number(costeDirecto) || 0) + (Number(costeDesechables) || 0) + (Number(costeMermaAtribuida) || 0));
  const margenPct = p > 0 ? round2(((p - costoTotal) / p) * 100) : 0;
  const minimo = Number(margenMinimoPct) || 0;
  return {
    precio: p,
    costoTotal,
    margenPct,
    margenMinimoPct: minimo,
    porDebajoMinimo: p > 0 && margenPct < minimo,
    precioMinimo: minPriceForMargin(costoTotal, minimo),
  };
};

// Costo FIFO de UNA porción de un uso: recorre el grupo del más
// viejo al más nuevo tomando el costo unitario del primer lote con
// stock (el que la venta consumirá). Sin stock, costo del más viejo.
export const fifoUnitCostForUso = (almacen, ingredientName) => {
  const ordenado = sortUsoFifo(resolveUsoGroup(almacen || [], ingredientName));
  if (!ordenado.length) return 0;
  const conStock = ordenado.find((a) => itemStockPool(a) > 0);
  return Number((conStock || ordenado[0])?.costoUnitario) || 0;
};

// Costo directo teórico de UN producto según receta: por cada
// ingrediente (uso o nombre) suma cantidad × costo FIFO del grupo.
// Los insumos sin grupo/receta no inventan costo: quedan en 0 y el
// llamador decide si avisa por receta incompleta.
export const calcTheoreticalProductCost = (recetas, almacen, productName, quantity = 1) => {
  const qtyProd = normalizeCount(quantity) ?? 1;
  const nombre = String(productName || '').trim().toLowerCase();
  if (!nombre || !(qtyProd > 0)) return { costoDirecto: 0, ingredientes: [] };
  const filas = (recetas || []).filter((r) =>
    String(getRobustProp(r, 'productos terminados') || getRobustProp(r, 'Producto') || '').trim().toLowerCase() === nombre
  );
  const ingredientes = [];
  let costoDirecto = 0;
  for (const ing of filas) {
    const usoOIngrediente = String(getRobustProp(ing, 'ingrediente') || getRobustProp(ing, 'Ingrediente') || '').trim();
    const cantidad = parseFloat(getRobustProp(ing, 'cant. pocion') || getRobustProp(ing, 'Cantidad') || getRobustProp(ing, 'cantidad')) || 0;
    if (!usoOIngrediente || !(cantidad > 0)) continue;
    const costoUnitario = fifoUnitCostForUso(almacen, usoOIngrediente);
    const subtotal = round2(cantidad * qtyProd * costoUnitario);
    costoDirecto = round2(costoDirecto + subtotal);
    ingredientes.push({ ingrediente: usoOIngrediente, cantidad: cantidad * qtyProd, costoUnitario, subtotal });
  }
  return { costoDirecto, ingredientes };
};

// Auditoría de ajustes de conteo: una fila por insumo ajustado,
// guardada en servidor (Supabase primario + espejo GAS por gasPost).
// Hoja/tabla: 'AjustesInventario', clave 'IDAjuste'.
export const fetchInventoryAdjustments = async () => {
  try {
    const rows = await fetchSheetRows('AjustesInventario');
    return Array.isArray(rows) ? rows : [];
  } catch (e) {
    console.warn('[API] AjustesInventario sin respuesta:', e?.message || e);
    return [];
  }
};

export const saveInventoryAdjustment = async (adjustment) => {
  const id = `AJ${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 90 + 10)}`;
  const payload = {
    action: 'UPSERT',
    sheet: 'AjustesInventario',
    idField: 'IDAjuste',
    data: {
      IDAjuste: id,
      IDmp: String(adjustment.idItem || ''),
      MateriaPrima: String(adjustment.nombre || ''),
      Uso: String(adjustment.uso || ''),
      SistemaPorciones: Number(adjustment.sistema) || 0,
      FisicoPorciones: Number(adjustment.fisico) || 0,
      Diferencia: Number(adjustment.diferencia) || 0,
      CostoUnitario: Number(adjustment.costoUnitario) || 0,
      ValorAjuste: Number(adjustment.valor) || 0,
      Fecha: new Date().toISOString(),
      Motivo: String(adjustment.motivo || 'Conteo al recibir compra'),
    },
  };
  const result = await gasPost(payload);
  return { ...(result || {}), idAjuste: id, sheetRowData: payload.data };
};

/**
 * Update Almacen item stock
 */
export const updateAlmacenItem = async (itemId, updateData) => {
  try {
    const payload = {
      action: "UPSERT",
      sheet: "Almacen",
      idField: "IDmp",
      data: {
        'IDmp': String(itemId),
        ...updateData
      }
    };
    
    console.log('🌐 [API] updateAlmacenItem Sending:', payload);
    
    const result = await gasPost(payload);
    console.log('🌐 [API] updateAlmacenItem Result:', result);
    return result;
  } catch (error) {
    console.error('🌐 [API] updateAlmacenItem Error:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Fetch Recetas
 */
export const fetchRecetas = async () => {
  try {
    const wholeData = await fetchWholeData(false, false);
    if (wholeData) {
      const result = resolveSheetData(wholeData, 'Recetas');
      if (result.length > 0) return result;
    }
    return await fetchSheetRows('Recetas');
  } catch (error) {
    console.warn('[API] Recetas sin respuesta (se usa caché):', error?.message || error);
    return [];
  }
};

/**
 * Save or Update a Recipe Ingredient
 */
export const saveRecipeIngredient = async (recipeData) => {
  try {
    const payload = {
      action: "UPSERT",
      sheet: "Recetas",
      idField: "IDrecetas",
      data: {
        'IDrecetas': recipeData.IDrecetas || String(Date.now()),
        'productos terminados': recipeData.productName,
        'ingrediente': recipeData.ingredientName,
        'cant. pocion': recipeData.quantity,
        'tipo de porcion': recipeData.unit
      }
    };
    
    return await gasPost(payload);
  } catch (error) {
    console.error('Error saving recipe ingredient:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Delete a Recipe Ingredient
 */
export const deleteRecipeIngredient = async (idReceta) => {
  try {
    const payload = {
      action: "DELETE",
      sheet: "Recetas",
      idField: "IDrecetas",
      idValue: String(idReceta)
    };
    
    return await gasPost(payload);
  } catch (error) {
    console.error('Error deleting recipe ingredient:', error);
    return { success: false, error: error.message };
  }
};
