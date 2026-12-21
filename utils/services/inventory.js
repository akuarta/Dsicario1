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
