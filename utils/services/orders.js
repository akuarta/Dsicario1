import { CONFIG } from '../../constants/Config';
import { ref } from 'firebase/storage';
import { pendingUpdates, UPDATE_LOCK_MS, apiCache, API_TTL_MS, gasPost, fetchWholeData, STATUS_MAP, queueOfflineAction, resolveSheetData, getRobustProp, getNextId, apiState, purgeOrderFromAllDataCache, getOrderSaveMode, insertOrderIntoAllDataCache, fetchSheetRows } from '../apiCore';
import { blacklistUser, setUserOnlineStatus } from './users';
import { fetchAlmacen, updateAlmacenItem, fetchRecetas, resolveUsoGroup, sortUsoFifo } from './inventory';
import { showAlert } from '../showAlert';
import { geocodeAddress } from './geo';

/**
 * Common order data mapper to ensure consistency across all screens
 */
export const mapOrderData = (order, itemsMap = {}) => {
  const orderId = getRobustProp(order, 'ID_Pedido') || getRobustProp(order, 'ID_Orden') || Math.random().toString();
  const excelStatus = (getRobustProp(order, 'Estado') || getRobustProp(order, 'estado') || 'Pendiente').toLowerCase();
  
  // Detección de Items (JSON o de la hoja 'pedido detalle')
  let items = itemsMap[orderId] || [];
  
  if (items.length === 0) {
    const rawItemsOrder = getRobustProp(order, 'Pedido_Items') || getRobustProp(order, 'productos') || '';
    if (rawItemsOrder && typeof rawItemsOrder === 'string' && rawItemsOrder.trim().startsWith('[')) {
      try { items = JSON.parse(rawItemsOrder); } catch (e) {}
    }
  }

  // Normalizar items
  const normalizedItems = items.map(it => ({
    nombre: it.nombre || it.name || it.product || it['Pedido_Items'] || 'Producto',
    cantidad: parseFloat(it.cantidad || it.quantity || it['Cantidad']) || 1,
    notas: it.notas || it.notes || '',
    precio: parseFloat(it.precio || it.price) || 0
  }));

  const riderIdFromOrder = String(getRobustProp(order, 'Delivery') || getRobustProp(order, 'ID_Rider') || getRobustProp(order, 'ID_Delivery') || getRobustProp(order, 'id_repartidor') || '').trim();

  const normalizedStatus = STATUS_MAP.fromExcel(excelStatus);

  return {
    id: orderId,
    id_orden: getRobustProp(order, 'ID_Orden') || orderId,
    // Nombre del cliente — ambos campos que usan Cocina y Central
    cliente: getRobustProp(order, 'Cliente') || getRobustProp(order, 'NombreUser') || 'Desconocido',
    NombreUser: getRobustProp(order, 'Cliente') || getRobustProp(order, 'NombreUser') || 'Desconocido',
    email: String(getRobustProp(order, 'Email') || getRobustProp(order, 'Usuario') || '').toLowerCase().trim(),
    id_user: getRobustProp(order, 'ID_Usuario') || getRobustProp(order, 'id_user') || '',
    // Staff que atendió el pedido
    id_cocinero: getRobustProp(order, 'ID_Cocinero') || getRobustProp(order, 'id_cocinero') || '',
    id_mesero: getRobustProp(order, 'ID_Mesero') || getRobustProp(order, 'id_mesero') || '',
    total: parseFloat(getRobustProp(order, 'Total')) || 0,
    Total: parseFloat(getRobustProp(order, 'Total')) || 0,
    // ✅ UNIFICADO: Estado y estado usan el mismo valor normalizado en inglés
    // Esto resuelve el desacuerdo entre KitchenScreen (usa o.estado) y
    // OrderCenterScreen (usa o.Estado || o.status)
    estado: normalizedStatus,
    Estado: normalizedStatus,
    status: normalizedStatus,
    estado_original: excelStatus,
    envio: parseFloat(getRobustProp(order, 'Envio') || getRobustProp(order, 'Costo_Envio') || 0) || 0,
    Envio: parseFloat(getRobustProp(order, 'Envio') || getRobustProp(order, 'Costo_Envio') || 0) || 0,
    fecha: getRobustProp(order, 'Fecha') || '',
    Fecha: getRobustProp(order, 'Fecha') || '',
    hora: getRobustProp(order, 'Entrada') || getRobustProp(order, 'Hora') || '',
    tipo: (() => {
      const isDelivBool = getRobustProp(order, 'Delivery?');
      const t = getRobustProp(order, 'Tipo');
      if (isDelivBool === true || String(isDelivBool).toUpperCase() === 'TRUE') return 'delivery';
      if (t === true || String(t).toUpperCase() === 'TRUE') return 'delivery';
      if (t === false || String(t).toUpperCase() === 'FALSE') return 'local';
      return String(t || 'delivery').toLowerCase();
    })(),
    Tipo: (() => {
      const isDelivBool = getRobustProp(order, 'Delivery?');
      const t = getRobustProp(order, 'Tipo');
      if (isDelivBool === true || String(isDelivBool).toUpperCase() === 'TRUE') return 'Delivery';
      if (t === true || String(t).toUpperCase() === 'TRUE') return 'Delivery';
      if (t === false || String(t).toUpperCase() === 'FALSE') return 'Local';
      return String(t || 'Delivery');
    })(),
    direccion: getRobustProp(order, 'Direccion') || getRobustProp(order, 'Ubicacion') || '',
    Direccion: getRobustProp(order, 'Direccion') || getRobustProp(order, 'Ubicacion') || '',
    whatsapp: getRobustProp(order, 'whatsapp') || getRobustProp(order, 'Telefono') || '',
    items: normalizedItems,
    riderId: riderIdFromOrder,
    id_repartidor: riderIdFromOrder,
    // R8: el trato expone su ID propio (TRT-...) y el formal ligado.
    ID_Trato: getRobustProp(order, 'ID_Trato') || getRobustProp(order, 'id_trato') || '',
    ID_Pedido_Formal: getRobustProp(order, 'ID_Pedido_Formal') || getRobustProp(order, 'id_pedido_formal') || '',
    // Compatibilidad legacy
    ID_Pedido: orderId,
    Cliente: getRobustProp(order, 'Cliente') || getRobustProp(order, 'NombreUser') || 'Desconocido',
    TipoPago: getRobustProp(order, 'Metodo') || getRobustProp(order, 'metodo') || '',
    inventarioDescontado: getRobustProp(order, 'Inventario_Descontado') || '',
    propinaMonto: parseFloat(getRobustProp(order, 'Propina_Monto')) || 0,
    propinaPara: String(getRobustProp(order, 'Propina_Para') || '').trim().toLowerCase(),
  };
};

/**
 * Generador centralizado de IDs con acrónimo
 */
export const generateOrderId = (prefix = 'W') => {
  return `${prefix}-${Date.now()}`;
};

/**
 * Update order status inside Google Sheets (allows extra fields like ID_Rider)
 */
export const updateOrderStatus = async (orderId, newStatus, extraData = {}, silent = false) => {
  try {
    const idStr = String(orderId).split('.')[0].trim(); // Unificar ID (quitar .0 si existe)
    const excelStatus = STATUS_MAP.toExcel(newStatus);
    
    const payload = {
      action: "UPDATE",
      sheet: "pedidos",
      data: {
        'ID_Pedido': idStr,
        'Estado': excelStatus,
        ...extraData
      }
    };
    
    console.log('[UPDATE] Enviando a GAS -> ID:', idStr, '| Estado:', excelStatus, '| Extra:', JSON.stringify(extraData));
    const response = await gasPost(payload);
    console.log('[UPDATE] Respuesta GAS:', JSON.stringify(response));

    // Confirmado por el servidor: recien ahora se refleja en cache local.
    if (!response?.success) {
      return response || { success: false };
    }
    pendingUpdates[idStr] = {
      status: newStatus,
      extraData: extraData || {},
      time: Date.now(),
    };
    if (apiCache.kitchenOrders.data.length > 0) {
      const isCancelledStatus = ['cancelled', 'cancelado_cliente'].includes(newStatus);
      if (isCancelledStatus) {
        apiCache.kitchenOrders.data = apiCache.kitchenOrders.data.filter(order =>
          String(order.id).split('.')[0].trim() !== idStr
        );
      } else {
        apiCache.kitchenOrders.data = apiCache.kitchenOrders.data.map(order => {
          if (String(order.id).split('.')[0].trim() === idStr) {
            return { ...order, estado: newStatus, Estado: excelStatus, ...extraData };
          }
          return order;
        });
      }
    }

    // Pedido formal cancelado: su trato ligado tambien se marca cancelado.
    if (['cancelled', 'cancelado_cliente'].includes(newStatus)) {
      syncTratoCancel(idStr).catch(() => {});
      // Si ya se habia descontado (entró a cocina), reponer el grupo.
      restoreSoldInventory(idStr).catch(err => console.warn('[INVENTARIO] reposicion al cancelar:', err?.message || err));
    }

    // 📢 Crear notificación local
    try {
      const { addNotification } = require('../notifications');
      const statusLabels = {
        pending: 'Pendiente',
        preparing: 'En preparación',
        ready: 'Listo',
        delivered: 'Entregado',
        cancelled: 'Cancelado',
        'cancelado_cliente': 'Cancelado por cliente',
      };
      await addNotification({
        title: `Pedido #${idStr}`,
        message: `Estado: ${statusLabels[newStatus] || newStatus}`,
        type: newStatus === 'preparing' ? 'kitchen' : newStatus === 'delivered' ? 'delivery' : 'order',
        data: { orderId: idStr, status: newStatus },
      });
    } catch (e) {}

    // También actualizar detalle para consistencia en segundo plano
    gasPost({
        action: "UPDATE",
        sheet: "pedido detalle",
        data: { 'ID_Pedido': idStr, 'Estado': excelStatus, ...extraData }
      }).catch(() => {});

    // 🚀 [AUTO-DESCUENTO] El stock se descuenta UNA sola vez al
    // empezar Cocina (preparing): ahi los ingredientes salen fisicamente
    // del almacen. Antes (formalizar) una cancelacion perdia el numero;
    // despues (despacho) el stock iria atrasado. El flag
    // Inventario_Descontado='SI' evita doble descuento de este y del
    // respaldo al completar/pagar pedidos que saltaron preparacion.
    if (newStatus === 'preparing' || newStatus === 'completed' || newStatus === 'paid') {
      console.log(`🚀 [INVENTARIO] Pedido ${idStr} ${newStatus === 'preparing' ? 'entró a cocina' : 'completado'}. Iniciando deducción automática...`);
      processInventoryDeduction(idStr)
        .then((res) => {
          if (res && !res.success && !res.skipped) {
            showAlert('Inventario', `No se descontó todo el inventario del pedido ${idStr}. Revisa Inventario (grupo por uso): ${(res.failed || []).join(', ')}.`);
          }
        })
        .catch(err =>
          console.error('❌ [INVENTARIO] Fallo en deducción automática:', err)
        );
    }

    // 🚀 [AUTO-COMISION] Si el pedido se marca como ENTREGADO, procesar pago al repartidor
    if (newStatus === 'delivered' || newStatus === 'entregado') {
      console.log(`🚀 [COMISION] Pedido ${idStr} entregado. Procesando comisión...`);
      processRiderCommission(idStr).catch(err => 
        console.error('❌ [COMISION] Fallo en pago automático:', err)
      );
    }

    // 🚀 Post-update: fetch orders ONCE and reuse for all checks
    if (!silent || newStatus === 'cancelado_cliente' || newStatus === 'ready' || newStatus === 'listo' || newStatus === 'pending') {
      try {
        const allOrders = await fetchOrders();
        const order = allOrders.find(o => String(o.id).split('.')[0].trim() === idStr);
        
        // 🚀 [BLACKLIST] Si el cliente cancela, poner en lista negra
        if (newStatus === 'cancelado_cliente' && order && order.email) {
          blacklistUser(order.email).catch(err => console.error('❌ [BLACKLIST] Fallo:', err));
        }

        // 🚀 [NOTIFICACION CLIENTE] Enviar alerta local al cliente del cambio de estado
        if (!silent && order) {
          const { notifyOrderStatus } = require('../notifications');
          notifyOrderStatus(idStr, newStatus).catch(err => console.warn('[NOTIF CLIENTE] Fallo en background:', err));
        }

        // 🚀 [BROADCAST REPARTIDORES] Avisar a todos los repartidores si es un delivery libre
        if ((newStatus === 'ready' || newStatus === 'listo' || newStatus === 'pending') && order) {
          const isDelivery = String(order.tipo || order.Tipo || '').toLowerCase() === 'delivery';
          const hasRider = order.ID_Rider && String(order.ID_Rider).toLowerCase() !== 'n/a' && String(order.ID_Rider).toLowerCase() !== 'pendiente' && String(order.ID_Rider).trim() !== '';
          if (isDelivery && !hasRider) {
            const { broadcastToAllRiders } = require('../notifications');
            broadcastToAllRiders(order).catch(e => console.warn('[BROADCAST] Error:', e));
          }
        }
      } catch (e) {
        console.warn('[POST-UPDATE] Error:', e);
      }
    }

    return response;
  } catch (error) {
    console.error('Error updating status:', error);
    if (error.message && (error.message.includes('Network') || error.message.includes('Failed to fetch') || error.message.includes('Network request failed'))) {
       console.warn('⚠️ No hay conexión. Guardando actualización de estado offline...');
       const idStr = String(orderId).split('.')[0].trim();
       const excelStatus = STATUS_MAP.toExcel(newStatus);
       const payload = {
         action: "UPDATE",
         sheet: "pedidos",
         data: {
           'ID_Pedido': idStr,
           'Estado': excelStatus,
           ...extraData
         }
       };
       await queueOfflineAction(payload);
       return { success: true, offline: true };
    }
    throw error;
  }
};

/**
 * Procesa la comisión del repartidor basada en el costo de envío
 */
export const processRiderCommission = async (orderId) => {
  try {
    const orders = await fetchOrders();
    const idStr = String(orderId).split('.')[0].trim();
    const order = orders.find(o => String(o.id).split('.')[0].trim() === idStr);
    
    if (!order) {
      console.warn(`[COMISION] No se encontró el pedido ${orderId} para pagar comisión.`);
      return;
    }

    const riderId = order.riderId || order.id_repartidor;
    const envio = parseFloat(order.envio || order.Envio || 0);

    if (riderId && envio > 0) {
      console.log(`[COMISION] Intentando pagar RD$${envio} al rider ${riderId}`);
      const stats = await fetchRiderStats(riderId);
      
      // Actualizar cartera del rider
      const currentCartera = parseFloat(stats.cartera) || 0;
      const newCartera = currentCartera + envio;
      
      await updateDelivery({
        ...stats.fullData,
        id_delivery: riderId,
        ID_UserType: riderId, // Asegurar que el ID field esté presente
        cartera: newCartera
      });
      
      console.log(`✅ [COMISION] Pago completado. Nueva cartera: RD$${newCartera}`);
    } else {
      console.log(`[COMISION] Pedido ${orderId} sin rider o sin costo de envío (Envio: ${envio}). No se procesa pago.`);
    }
  } catch (error) {
    console.error('Error in processRiderCommission:', error);
  }
};

/**
 * Intelligent Inventory Deduction:
 * Matches order items with Recipes and subtracts from Warehouse stock.
 * Se invoca al entrar el pedido a Cocina (preparing) y de respaldo al
 * completar/pagar; una sola vez por pedido (Inventario_Descontado).
 */
export const processInventoryDeduction = async (orderId, knownItems = null) => {
  const result = { success: false, deducted: [], failed: [] };
  try {
    const cleanId = String(orderId).split('.')[0].trim();
    const details = await fetchOrderDetails(cleanId).catch(() => null);
    if (details?.inventarioDescontado === 'SI') {
      console.log(`[INVENTARIO] Pedido ${cleanId} ya descontado, se omite.`);
      result.success = true;
      result.skipped = true;
      return result;
    }
    const productos = (Array.isArray(knownItems) && knownItems.length > 0)
      ? knownItems
      : (details?.productos || details?.items || []);
    if (!productos.length) {
      console.warn(`[INVENTARIO] Sin productos para deducir en ${cleanId}`);
      return result;
    }

    const [recetas, almacen] = await Promise.all([fetchRecetas(), fetchAlmacen()]);

    // Agrupar por ingrediente ANTES de escribir: una sola escritura por insumo.
    const totals = new Map();
    for (const prod of productos) {
      const productName = String(prod.nombre || prod.name || '').trim();
      const quantity = parseFloat(prod.cantidad || prod.quantity) || 1;
      if (!productName) continue;
      const receta = (recetas || []).filter(r =>
        String(getRobustProp(r, 'productos terminados') || getRobustProp(r, 'Producto') || '').toLowerCase().trim() === productName.toLowerCase()
      );
      for (const ing of receta) {
        const ingredientName = String(getRobustProp(ing, 'ingrediente') || getRobustProp(ing, 'Ingrediente') || '').trim();
        const amountPerUnit = parseFloat(getRobustProp(ing, 'cant. pocion') || getRobustProp(ing, 'Cantidad') || getRobustProp(ing, 'cantidad')) || 0;
        const total = amountPerUnit * quantity;
        if (!ingredientName || total <= 0) continue;
        const key = ingredientName.trim().toLowerCase().replace(/\s+/g, ' ');
        totals.set(key, (totals.get(key) || 0) + total);
      }
    }

    // Descuento desde "Usado como": el ingrediente de la receta es
    // un uso; se descuenta del grupo completo (todas las marcas con
    // ese uso), primero el mas viejo (FIFO). Si el grupo no alcanza,
    // se descuenta lo disponible del grupo y queda en fallos (sin
    // marcar el pedido descontado): nada de numeros tapados en cero.
    // Multi-uso: si dos usos del pedido caen en el mismo lote, las
    // tomas se AGREGAN por lote y se escribe una sola vez por lote
    // (nada de descontar dos veces sobre la misma foto del stock).
    const lotTakes = new Map();
    for (const [key, totalToDeduct] of totals.entries()) {
      const grupo = sortUsoFifo(resolveUsoGroup(almacen || [], key));
      if (!grupo.length) {
        console.warn(`[INVENTARIO] Uso/ingrediente "${key}" sin grupo en Almacen`);
        result.failed.push(key);
        continue;
      }
      let remaining = totalToDeduct;
      for (const almacenItem of grupo) {
        if (remaining <= 0) break;
        const usePorciones = (almacenItem.cantidadPorciones || 0) > 0;
        const current = usePorciones ? almacenItem.cantidadPorciones : (almacenItem.stockActual || 0);
        const yaApartado = lotTakes.get(almacenItem.id)?.take || 0;
        const disponible = current - yaApartado;
        if (!(disponible > 0)) continue;
        const take = Math.min(disponible, remaining);
        const prev = lotTakes.get(almacenItem.id);
        lotTakes.set(almacenItem.id, { item: almacenItem, take: (prev?.take || 0) + take, usePorciones, current });
        remaining -= take;
      }
      if (remaining > 0) {
        console.warn(`[INVENTARIO] Grupo "${key}" insuficiente: faltan ${remaining}`);
        result.failed.push(key);
      }
    }
    for (const { item: almacenItem, take, usePorciones, current } of lotTakes.values()) {
      const next = current - take;
      const payload = usePorciones
        ? { 'cant. porcion': next }
        : { 'cant. en almacen': next, 'cant. de salida': (almacenItem.salidas || 0) + take };
      const res = await updateAlmacenItem(almacenItem.id, payload);
      if (res?.success) {
        result.deducted.push({ id: almacenItem.id, nombre: almacenItem.nombre, cantidad: take, uso: almacenItem.uso || '' });
      } else {
        result.failed.push(almacenItem.nombre);
      }
    }

    if (result.failed.length === 0 && result.deducted.length > 0) {
      await gasPost({
        action: 'UPSERT',
        sheet: 'Pedidos',
        idField: 'ID_Pedido',
        data: { 'ID_Pedido': cleanId, 'Inventario_Descontado': 'SI' },
      }).catch(() => null);
      result.success = true;
    } else if (result.failed.length === 0) {
      result.success = true;
    }
    console.log(`[INVENTARIO] Deduccion ${cleanId}: ${result.deducted.length} insumos, fallos ${result.failed.length}`);
  } catch (error) {
    console.warn('[INVENTARIO] Error en deduccion:', error?.message || error);
  }
  return result;
};

// Reposición al cancelar un pedido YA descontado (entró a cocina):
// devuelve el total de cada uso al lote más viejo del grupo (FIFO,
// mismo criterio que el descuento) y marca el pedido como no
// descontado. Si nunca se descontó, no toca nada.
export const restoreSoldInventory = async (orderId) => {
  const result = { success: false, restored: [], failed: [], skipped: false };
  try {
    const cleanId = String(orderId).split('.')[0].trim();
    const details = await fetchOrderDetails(cleanId).catch(() => null);
    if (details?.inventarioDescontado !== 'SI') {
      result.skipped = true;
      result.success = true;
      return result;
    }
    const productos = details?.productos || details?.items || [];
    if (!productos.length) {
      result.failed.push('sin_detalle');
      return result;
    }
    const [recetas, almacen] = await Promise.all([fetchRecetas(), fetchAlmacen()]);
    const totals = new Map();
    for (const prod of productos) {
      const productName = String(prod.nombre || prod.name || '').trim();
      const quantity = parseFloat(prod.cantidad || prod.quantity) || 1;
      if (!productName) continue;
      const receta = (recetas || []).filter(r =>
        String(getRobustProp(r, 'productos terminados') || getRobustProp(r, 'Producto') || '').toLowerCase().trim() === productName.toLowerCase()
      );
      for (const ing of receta) {
        const ingredientName = String(getRobustProp(ing, 'ingrediente') || getRobustProp(ing, 'Ingrediente') || '').trim();
        const amountPerUnit = parseFloat(getRobustProp(ing, 'cant. pocion') || getRobustProp(ing, 'Cantidad') || getRobustProp(ing, 'cantidad')) || 0;
        const total = amountPerUnit * quantity;
        if (!ingredientName || total <= 0) continue;
        const key = ingredientName.toLowerCase().replace(/\s+/g, ' ').trim();
        totals.set(key, (totals.get(key) || 0) + total);
      }
    }
    // Agregar por lote antes de escribir (varios usos del mismo
    // lote no se pisan entre si; una escritura por lote).
    const lotAdds = new Map();
    for (const [key, totalToRestore] of totals.entries()) {
      const grupo = sortUsoFifo(resolveUsoGroup(almacen || [], key));
      const primero = grupo[0];
      if (!primero) {
        result.failed.push(key);
        continue;
      }
      const prev = lotAdds.get(primero.id);
      lotAdds.set(primero.id, { item: primero, add: (prev?.add || 0) + totalToRestore });
    }
    for (const { item: primero, add: totalToRestore } of lotAdds.values()) {
      const usePorciones = (primero.cantidadPorciones || 0) > 0;
      const current = usePorciones ? primero.cantidadPorciones : (primero.stockActual || 0);
      const payload = usePorciones
        ? { 'cant. porcion': current + totalToRestore }
        : { 'cant. en almacen': current + totalToRestore, 'cant. de salida': Math.max(0, (primero.salidas || 0) - totalToRestore) };
      const res = await updateAlmacenItem(primero.id, payload);
      if (res?.success) {
        result.restored.push({ id: primero.id, nombre: primero.nombre, cantidad: totalToRestore, uso: primero.uso || '' });
      } else {
        result.failed.push(primero.nombre);
      }
    }
    if (result.failed.length === 0) {
      await gasPost({
        action: 'UPSERT',
        sheet: 'Pedidos',
        idField: 'ID_Pedido',
        data: { 'ID_Pedido': cleanId, 'Inventario_Descontado': 'NO' },
      }).catch(() => null);
      result.success = true;
    }
    console.log(`[INVENTARIO] Reposicion ${cleanId}: ${result.restored.length} insumos, fallos ${result.failed.length}`);
  } catch (error) {
    console.warn('[INVENTARIO] Error en reposicion:', error?.message || error);
  }
  return result;
};

/**
 * Responder a una propuesta de despacho (Aceptar/Rechazar)
 */
// R8 (propietario): Pedido = factura/orden interna de cocina (solo
// tras confirmarse, con codigo formal). Trato = negociacion previa
// con su PROPIO ID (TRT-...): guarda activos y cancelados. Un trato
// RECHAZADO no se guarda jamas: ni archivo ni fila.
// Limpia claves duplicadas por mayusculas (row de Supabase puede traer
// 'estado' y al agregar 'Estado' se crearia estado_2 en la tabla).
const tratoRowForWrite = (row, forced = {}) => {
  const out = {};
  const forcedLower = new Set(Object.keys(forced).map(k => k.toLowerCase()));
  for (const [k, v] of Object.entries(row || {})) {
    const kl = k.toLowerCase();
    if (forcedLower.has(kl) && k !== Object.keys(forced).find(f => f.toLowerCase() === kl)) continue;
    out[k] = v;
  }
  return { ...out, ...forced };
};

export const archiveTrato = async (orderId, finalEstado, formalId = '') => {
  if (String(finalEstado || '').toLowerCase() === 'rechazado') return;
  try {
    const rows = await fetchSheetRows('Pedidos');
    const cleanId = String(orderId).split('.')[0].trim();
    const row = (rows || []).find(r => String(r.ID_Pedido || r.id_pedido || r.id || '').split('.')[0].trim() === cleanId);
    if (!row) return;
    await gasPost({
      action: 'UPSERT',
      sheet: 'Tratos',
      idField: 'ID_Trato',
      data: tratoRowForWrite(row, {
        ID_Trato: `TRT-${cleanId.replace(/^ORD-/i, '')}`,
        Estado: finalEstado,
        ID_Pedido_Formal: formalId || '',
      }),
    });
  } catch (e) {
    console.warn('[Trato] archivo fallo:', e?.message || e);
  }
};

// Si el pedido se elimina/cancela, su trato ligado queda cancelado.
// El rider nunca cancela tratos por su cuenta: esto solo corre DESPUES
// de que el servidor confirmo el borrado/cancelacion del pedido.
// Guardas: un trato ya terminal (rechazado/vencido/cancelado) no se
// toca, y borrar la propuesta temporal tras formalizar NO cancela el
// trato aceptado (ese sigue ligado a su PED formal).
export const syncTratoCancel = async (formalId) => {
  try {
    const rows = await fetchSheetRows('Tratos');
    const cleanFormal = String(formalId).split('.')[0].trim();
    const row = (rows || []).find(r => {
      const formal = String(r.id_pedido_formal || r.ID_Pedido_Formal || '').split('.')[0].trim();
      const pedido = String(r.id_pedido || r.ID_Pedido || '').split('.')[0].trim();
      return formal === cleanFormal || (pedido === cleanFormal && !formal);
    });
    if (!row) return;
    const estadoTrato = String(row.estado || row.Estado || '').toLowerCase().trim();
    if (['rechazado', 'rejected', 'cancelado', 'cancelled', 'vencido'].includes(estadoTrato)) return;
    await gasPost({
      action: 'UPSERT',
      sheet: 'Tratos',
      idField: 'ID_Trato',
      data: tratoRowForWrite(row, {
        ID_Trato: String(row.id_trato || row.ID_Trato || cleanFormal),
        Estado: 'cancelado',
      }),
    });
  } catch (e) {
    console.warn('[Trato] sync cancel fallo:', e?.message || e);
  }
};

export const respondToOffer = async (orderId, riderId, accept = true) => {
  // Limpiar el lock local para que el polling del cliente vea el estado real
  const lockKey = String(orderId);
  delete pendingUpdates[lockKey];

  const res = await updateOrderStatus(orderId, accept ? 'Aceptado' : 'rechazado', {
    ID_Rider: accept ? riderId : '',
    ID_Pedido: orderId,
    Delivery: accept ? riderId : '', // Aseguramos que se guarde en la columna Delivery también
  });

  // R8: el rechazo NO se guarda (sin fila en Tratos); la propuesta
  // simplemente sale de Pedidos.
  if (!accept && res?.success) {
    await deleteOrder(orderId).catch(() => {});
  }

  return res;
};

/**
 * Lee el estado de un pedido específico directamente del Excel.
 * No usa el cache pendingUpdates — siempre devuelve el valor real del servidor.
 * Usado por el CheckoutScreen para detectar la respuesta del repartidor.
 */
export const fetchOrderStatus = async (orderId) => {
  try {
    const rawOrders = await fetchSheetRows('Pedidos');
    console.log('[POLL] Total pedidos encontrados:', rawOrders.length, '| Buscando ID:', orderId);
    const order = rawOrders.find(o => {
      const id = getRobustProp(o, 'ID_Pedido');
      return String(id).trim().toLowerCase() === String(orderId).trim().toLowerCase();
    });
    if (!order) {
      console.log('[POLL] Pedido NO encontrado. IDs disponibles:', rawOrders.slice(0, 5).map(o => getRobustProp(o, 'ID_Pedido')));
      return null;
    }
    const excelStatus = getRobustProp(order, 'Estado') || '';
    const mappedStatus = STATUS_MAP.fromExcel(excelStatus);
    console.log('[POLL] Pedido encontrado. Estado Excel:', excelStatus, '-> Estado app:', mappedStatus);
    return mappedStatus;
  } catch (e) {
    console.warn('[fetchOrderStatus] Error:', e.message);
    return null;
  }
};

const processKitchenOrders = (rawOrders, rawItems) => {
  const itemsMap = {};
  rawItems.forEach(item => {
    const pid = getRobustProp(item, 'ID_Pedido');
    if (pid) {
      if (!itemsMap[pid]) itemsMap[pid] = [];
      itemsMap[pid].push(item);
    }
  });

  return rawOrders
    .filter(order => {
      const rawId = getRobustProp(order, 'ID_Pedido') || getRobustProp(order, 'ID_Orden');
      const hasId = rawId && String(rawId).trim() !== '' && String(rawId).trim() !== '-';
      const hasCliente = !!(getRobustProp(order, 'Cliente') || getRobustProp(order, 'NombreUser') || getRobustProp(order, 'Email'));
      const hasTotal = parseFloat(getRobustProp(order, 'Total') || 0) > 0;
      const hasItems = !!(getRobustProp(order, 'Pedido_Items'));
      if (!hasId || (!hasCliente && !hasTotal && !hasItems)) return false;
      return true;
    })
    .filter(order => {
      const excelStatus = getRobustProp(order, 'Estado') || getRobustProp(order, 'estado pedido') || '';
      const status = STATUS_MAP.fromExcel(excelStatus);
      const isCancelled = ['cancelled', 'cancelado_cliente'].includes(status);
      if (isCancelled) return false;
      // Los entregados NO se ocultan por fecha: la Central (pestaña
      // ENTREGADO) debe verlos igual que el cliente en Mis Compras,
      // sin depender del formato de fecha de cada aparato.
      return true;
    })
    .map(order => {
      const mapped = mapOrderData(order, itemsMap);
      const lockKey = mapped.id ? String(mapped.id).split('.')[0].trim() : null;
      if (lockKey && pendingUpdates[lockKey]) {
        const update = pendingUpdates[lockKey];
        const elapsed = Date.now() - update.time;
        if (elapsed < UPDATE_LOCK_MS) {
          mapped.estado = update.status;
          mapped.Estado = STATUS_MAP.toExcel(update.status);
        } else {
          delete pendingUpdates[lockKey];
        }
      }
      return mapped;
    });
};

export const fetchKitchenOrders = async () => {
  try {
    const now = Date.now();
    // Orden acordado: servidor vivo primero; la cache de cocina solo
    // es respaldo si la red falla (el catch de abajo). Antes servia
    // hasta 45s de datos viejos sin tocar el servidor.
    if (CONFIG.DATA_SOURCE !== 'supabase' && apiCache.kitchenOrders.data.length > 0 && (now - apiCache.kitchenOrders.timestamp) < API_TTL_MS) {
      return apiCache.kitchenOrders.data
        .filter(order => {
          if (!order.id && !order.ID_Pedido) return false;
          const st = (order.estado || '').toLowerCase();
          if (st === 'cancelled' || st === 'cancelado_cliente') return false;
          return true;
        })
        .map(order => {
          const lockKey = order.id ? String(order.id).split('.')[0].trim() : null;
          if (lockKey && pendingUpdates[lockKey]) {
              const update = pendingUpdates[lockKey];
              const elapsed = Date.now() - update.time;
              if (elapsed < UPDATE_LOCK_MS) {
                  return { ...order, estado: update.status, Estado: STATUS_MAP.toExcel(update.status), ...update.extraData };
              } else {
                  delete pendingUpdates[lockKey];
              }
          }
          return order;
        });
    }

    const wholeData = await fetchWholeData(false, false);
    let rawOrders = wholeData ? resolveSheetData(wholeData, 'Pedidos') : [];
    let rawItems = wholeData ? resolveSheetData(wholeData, 'pedido detalle') : [];

    const hasPedidosData = wholeData && Object.keys(wholeData).some(k => k.toLowerCase() === 'pedidos');
    if (!hasPedidosData) {
      [rawOrders, rawItems] = await Promise.all([
        fetchSheetRows('Pedidos'),
        fetchSheetRows('pedido detalle')
      ]);
    }

    const result = processKitchenOrders(rawOrders, rawItems);
      
      apiCache.kitchenOrders = { data: result, timestamp: now };
      return result;
  } catch (error) {
    console.warn('[API] fetchKitchenOrders sin respuesta (se usa caché):', error?.message || error);
    return apiCache.kitchenOrders.data || [];
  }
};

/**
 * Fetch ALL orders from the sheet (for History)
 */
export const fetchOrders = async () => {
  try {
    const wholeData = await fetchWholeData(false, false);
    let rawOrders = wholeData ? resolveSheetData(wholeData, 'pedidos') : [];
    let rawItems = wholeData ? resolveSheetData(wholeData, 'pedido detalle') : [];

    const hasPedidosData = wholeData && Object.keys(wholeData).some(k => k.toLowerCase() === 'pedidos');
    if (!hasPedidosData) {
      [rawOrders, rawItems] = await Promise.all([
        fetchSheetRows('pedidos'),
        fetchSheetRows('pedido detalle')
      ]);
    }

    const itemsMap = {};
    rawItems.forEach(item => {
      const pid = getRobustProp(item, 'ID_Pedido');
      if (pid) {
        if (!itemsMap[pid]) itemsMap[pid] = [];
        itemsMap[pid].push(item);
      }
    });

    return rawOrders.map(order => {
      const orderId = getRobustProp(order, 'ID_Pedido');
      const orderItems = itemsMap[orderId] || [];
      
      let itemsDetectados = [];
      
      // Intentar JSON
      const rawItemsOrder = getRobustProp(order, 'Pedido_Items');
      if (rawItemsOrder && typeof rawItemsOrder === 'string' && rawItemsOrder.trim().startsWith('[')) {
        try { itemsDetectados = JSON.parse(rawItemsOrder); } catch (e) {}
      }

      if (itemsDetectados.length === 0 && orderItems.length > 0) {
        const rawItemsCell = getRobustProp(orderItems[0], 'Pedido_Items');
        if (rawItemsCell && typeof rawItemsCell === 'string' && rawItemsCell.trim().startsWith('[')) {
          try { itemsDetectados = JSON.parse(rawItemsCell); } catch (e) {}
        }
      }

      return {
        id: orderId || Math.random().toString(),
        ID_Pedido: orderId,
        ID_Orden: getRobustProp(order, 'ID_Orden') || orderId,
        Cliente: getRobustProp(order, 'Cliente'),
        email: String(getRobustProp(order, 'Email') || getRobustProp(order, 'Usuario') || '').toLowerCase(),
        EmailUser: String(getRobustProp(order, 'Email') || getRobustProp(order, 'Usuario') || '').toLowerCase(),
        ID_Usuario: getRobustProp(order, 'ID_Usuario') || '',
        id_user: getRobustProp(order, 'ID_Usuario') || '',
        total: parseFloat(getRobustProp(order, 'Total')) || 0,
        Estado: getRobustProp(order, 'Estado') || 'Pendiente',
        estado: STATUS_MAP.fromExcel(getRobustProp(order, 'Estado') || 'Pendiente'),
        Fecha: getRobustProp(order, 'Fecha') || '',
        hora: getRobustProp(order, 'Entrada') || '',
        tipo: (() => {
          const t = getRobustProp(order, 'Tipo');
          if (t === true || String(t).toUpperCase() === 'TRUE') return 'Delivery';
          if (t === false || String(t).toUpperCase() === 'FALSE') return 'Local';
          return String(t || 'Delivery');
        })(),
        direccion: getRobustProp(order, 'Direccion') || '',
        items: itemsDetectados.length > 0 ? itemsDetectados : orderItems.map(i => ({
          nombre: getRobustProp(i, 'Pedido_Items') || 'Producto',
          cantidad: 1
        }))
      };
    });
  } catch (error) {
    console.warn('[API] Historial sin respuesta (se usa caché):', error?.message || error);
    return [];
  }
};

/**
 * Specialized function for Riders to pick up an order
 */
export const pickupOrder = async (orderId, riderId) => {
  return await updateOrderStatus(orderId, 'on_the_way', {
    'ID_Rider': riderId,
    'Salida': new Date().toLocaleTimeString() 
  });
};

/**
 * Fetch rider orders
 */
export const fetchRiderOrders = async (riderId, forceRefresh = false) => {
  try {
    const wholeData = await fetchWholeData(forceRefresh, false);
    let rawOrders = wholeData ? resolveSheetData(wholeData, 'pedidos') : [];
    let rawItems = wholeData ? resolveSheetData(wholeData, 'pedido detalle') : [];

    if (!rawOrders || rawOrders.length === 0) {
      const [ordersRes, itemsRes] = await Promise.all([
        fetch(`${CONFIG.GAS_API_URL}?sheet=pedidos`, { redirect: 'follow' }),
        fetch(`${CONFIG.GAS_API_URL}?sheet=pedido detalle`, { redirect: 'follow' })
      ]);

      const ordersData = await ordersRes.json();
      const itemsData = await itemsRes.json();

      rawOrders = resolveSheetData(ordersData, 'pedidos');
      rawItems = resolveSheetData(itemsData, 'pedido detalle');
    }

    const itemsMap = {};
    rawItems.forEach(item => {
      const pid = getRobustProp(item, 'ID_Pedido');
      if (pid) {
        if (!itemsMap[pid]) itemsMap[pid] = [];
        
        let subItems = [];
        const rawItemsCell = getRobustProp(item, 'Pedido_Items');
        if (rawItemsCell && typeof rawItemsCell === 'string' && rawItemsCell.trim().startsWith('[')) {
          try { subItems = JSON.parse(rawItemsCell); } catch (e) {}
        }

        if (subItems.length > 0) {
          itemsMap[pid] = [...(itemsMap[pid] || []), ...subItems];
        } else {
          itemsMap[pid].push({
            nombre: getRobustProp(item, 'Pedido_Items') || 'Producto',
            cantidad: 1
          });
        }
      }
    });
    
    return rawOrders
      .filter(d => {
        const orderId = getRobustProp(d, 'ID_Pedido');
        const lockKey = orderId ? String(orderId).split('.')[0].trim() : null;
        
        let dRiderId = String(getRobustProp(d, 'Delivery') || getRobustProp(d, 'ID_Rider') || getRobustProp(d, 'ID_Delivery') || getRobustProp(d, 'id_repartidor') || '').trim().toLowerCase();
        let excelStatus = (getRobustProp(d, 'Estado') || '').toLowerCase();

        // 🛡️ Aplicar candados locales para que el Rider vea cambios instantáneamente sin recargar
        if (lockKey && pendingUpdates[lockKey]) {
             const update = pendingUpdates[lockKey];
             if ((Date.now() - update.time) < UPDATE_LOCK_MS) {
                 excelStatus = STATUS_MAP.toExcel(update.status).toLowerCase();
                 if (update.extraData && update.extraData.ID_Rider) {
                     dRiderId = String(update.extraData.ID_Rider).trim().toLowerCase();
                 }
                 if (update.extraData && update.extraData.Delivery) {
                     dRiderId = String(update.extraData.Delivery).trim().toLowerCase();
                 }
             }
        }

        const rIdClean = String(riderId || '').trim().toLowerCase();

        const cleanDRiderId = dRiderId.replace(/^0+/, '').trim().toLowerCase();
        const cleanRId = rIdClean.replace(/^0+/, '').trim().toLowerCase();
        const cleanDRiderIdAlt = dRiderId.replace(/[^a-z0-9]/g, '');
        const cleanRIdAlt = rIdClean.replace(/[^a-z0-9]/g, '');

        const isMatch = (cleanDRiderId === cleanRId && cleanRId !== '') || 
                        (cleanDRiderIdAlt === cleanRIdAlt && cleanRIdAlt !== '');
        
        const normalizedExcelStatus = STATUS_MAP.fromExcel(excelStatus);
        const isReadyStatus = excelStatus === 'listo' || excelStatus === 'ready' || normalizedExcelStatus === 'ready';
        const rawDeliveryBool = getRobustProp(d, 'Delivery?');
        const rawTipo = getRobustProp(d, 'Tipo');
        const tipoEntrega = String(rawTipo || '').toLowerCase().trim();
        
        // ✅ Prioridad total al booleano 'Delivery?'
        const isDeliveryType = (rawDeliveryBool === true || String(rawDeliveryBool).toUpperCase() === 'TRUE') || 
                               ((rawDeliveryBool === null || rawDeliveryBool === undefined) && 
                                (tipoEntrega !== 'local' && tipoEntrega !== 'mesa' && tipoEntrega !== 'recogida' && tipoEntrega !== 'pickup'));


        const isAssignedToMe = isMatch && excelStatus !== 'propuesta' && excelStatus !== 'liquidado';
        const isProposalForMe = isMatch && excelStatus === 'propuesta';
        
        // siempre que no tenga a nadie asignado aún (o diga 'pendiente')
        // Solo permitimos recoger si es tipo DELIVERY
        const isAvailableToPick = (dRiderId === '' || dRiderId === 'n/a' || dRiderId === 'pendiente' || dRiderId === '0') && 
                                  isReadyStatus && isDeliveryType;

        return isAssignedToMe || isAvailableToPick || isProposalForMe;
      })
      .map(d => {
        const orderId = getRobustProp(d, 'ID_Pedido');
        let excelStatus = (getRobustProp(d, 'Estado') || 'Listo').toLowerCase();
        let finalStatus = STATUS_MAP.fromExcel(excelStatus);
        
        const lockKey = orderId ? String(orderId).split('.')[0].trim() : null;
        if (lockKey && pendingUpdates[lockKey]) {
            const update = pendingUpdates[lockKey];
            if ((Date.now() - update.time) < UPDATE_LOCK_MS) {
                finalStatus = update.status;
            } else {
                delete pendingUpdates[lockKey];
            }
        }
        
        // --- Mejorado: Detección de Items ---
        let itemsBrief = itemsMap[orderId] || [];
        
        // Fallback: Si no hay items en 'pedido detalle', buscar el JSON en la columna 'Pedido_Items' de la fila del pedido
        if (itemsBrief.length === 0) {
          const rawItemsOrder = getRobustProp(d, 'Pedido_Items');
          if (rawItemsOrder && typeof rawItemsOrder === 'string' && rawItemsOrder.trim().startsWith('[')) {
            try { itemsBrief = JSON.parse(rawItemsOrder); } catch (e) {}
          }
        }

        return {
          id: orderId,
          riderId: getRobustProp(d, 'ID_Rider') || getRobustProp(d, 'ID_Repartidor') || '',
          cliente: getRobustProp(d, 'Cliente') || 'Desconocido',
          // R11: el vuelto viaja en el pedido para quien entrega.
          Pagado: parseFloat(getRobustProp(d, 'Pagado')) || 0,
          pagado: parseFloat(getRobustProp(d, 'Pagado')) || 0,
          Devuelta: parseFloat(getRobustProp(d, 'Devuelta')) || 0,
          devuelta: parseFloat(getRobustProp(d, 'Devuelta')) || 0,
          metodo: getRobustProp(d, 'Metodo') || getRobustProp(d, 'metodo') || '',
          TipoPago: getRobustProp(d, 'Metodo') || getRobustProp(d, 'metodo') || '',
          total: parseFloat(getRobustProp(d, 'Total')) || 0,
          whatsapp: getRobustProp(d, 'whatsapp') || getRobustProp(d, 'Telefono') || '',
          direccion: getRobustProp(d, 'direccion') || getRobustProp(d, 'Direccion') || getRobustProp(d, 'Dirección') || getRobustProp(d, 'Ubicacion') || getRobustProp(d, 'Ubicación') || '',
          estado: finalStatus,
          envio: parseFloat(getRobustProp(d, 'Envio') || getRobustProp(d, 'Costo_Envio') || 0) || 0,
          items: itemsBrief.map(it => {
            const name = it.nombre || it.name || it.product || (it['Pedido_Items'] || 'Producto');
            const qty = it.cantidad || it.quantity || (it['Cantidad'] || 1);
            return {
              nombre: String(name),
              cantidad: parseInt(qty) || 1,
              precio: parseFloat(it.precio || 0) || 0
            };
          }),
        };
      });
  } catch (error) {
    console.warn('[API] Rider orders sin respuesta (se usa caché):', error?.message || error);
    return [];
  }
};

/**
 * Fetch rider stats
 */
export const fetchRiderStats = async (riderId, email = null) => {
  try {
    const [users, deliveryRes] = await Promise.all([
      fetchSheetRows('Usuarios'),
      fetchDeliveries()
    ]);
    const riderUser = users.find(u => 
      String(getRobustProp(u, 'Usuario')) === String(riderId) || 
      String(getRobustProp(u, 'ID_Usuario')) === String(riderId) ||
      String(getRobustProp(u, 'ID_User')) === String(riderId) ||
      (email && String(getRobustProp(u, 'Email')).toLowerCase() === String(email).toLowerCase()) ||
      (email && String(getRobustProp(u, 'EmailUser')).toLowerCase() === String(email).toLowerCase())
    );
    
    // Buscar datos específicos de delivery
    const deliveryInfo = deliveryRes.find(d => 
      String(d.id) === String(riderId) || 
      String(d.id_delivery) === String(riderId) ||
      String(getRobustProp(d, 'id_user')) === String(riderId) ||
      (email && String(d.email).toLowerCase() === String(email).toLowerCase())
    );
    
    const resolvedName = (riderUser ? (getRobustProp(riderUser, 'NombreUser') || getRobustProp(riderUser, 'Nombre')) : null) || 
                         (deliveryInfo ? (deliveryInfo.nombre || deliveryInfo.Nombre) : null);
    
    // 🛡️ Triple-check: Si no hay nombre resuelto, intentar usar el displayName del sistema si es posible
    // pero el finalName garantiza que no sea nulo.
    
    // 🛡️ Triple-check: No devolver el ID como nombre
    const finalName = (resolvedName && resolvedName !== riderId) ? resolvedName : 'Repartidor';

    return {
      nombre: finalName,
      id_repartidor: riderId,
      cartera: deliveryInfo ? deliveryInfo.cartera : (riderUser ? parseFloat(getRobustProp(riderUser, 'Cartera')) : 0) || 0,
      deuda: deliveryInfo ? deliveryInfo.deuda_efectivo : (riderUser ? parseFloat(getRobustProp(riderUser, 'Deuda')) : 0) || 0,
      cupo: (parseFloat(getRobustProp(riderUser, 'Limite')) || 5000) - (deliveryInfo ? deliveryInfo.deuda_efectivo : 0),
      activo: deliveryInfo ? deliveryInfo.activo : false,
      disponible: deliveryInfo ? deliveryInfo.disponible : false,
      fullData: deliveryInfo || {}
    };
  } catch (error) {
    console.warn('[API] Rider stats sin respuesta (reintentará en el próximo ciclo):', error?.message || error);
    return { cartera: 0, deuda: 0, cupo: 0, nombre: 'Repartidor', activo: false };
  }
};

/**
 * Fetch all delivery riders
 */
export const fetchDeliveries = async () => {
  try {
    const now = Date.now();
    if (apiCache.deliveries.data.length > 0 && (now - apiCache.deliveries.timestamp) < API_TTL_MS) {
      return apiCache.deliveries.data;
    }

    let raw = [];
    let foundSheet = 'Deliverys';

    const wholeData = await fetchWholeData(false, false);
    if (wholeData) {
      const sheetNames = ['Deliverys', 'Delivery', 'Repartidores'];
      for (const name of sheetNames) {
        raw = resolveSheetData(wholeData, name);
        if (raw && raw.length > 0) {
          foundSheet = name;
          break;
        }
      }
    }

    if (!raw || raw.length === 0) {
      const sheetsToTry = ['Deliverys', 'Delivery', 'Repartidores'];
      for (const sheetName of sheetsToTry) {
        try {
          const response = await fetch(`${CONFIG.GAS_API_URL}?sheet=${sheetName}`, { redirect: 'follow' });
          const data = await response.json();
          raw = resolveSheetData(data, sheetName);
          if (raw && raw.length > 0) {
            foundSheet = sheetName;
            break;
          }
        } catch (e) {
          console.warn(`Error trying sheet ${sheetName}:`, e);
        }
      }
      if (!raw || raw.length === 0) {
        try {
          const response = await fetch(`${CONFIG.GAS_API_URL}`, { redirect: 'follow' });
          const data = await response.json();
          const firstKey = Object.keys(data).find(k => k.toLowerCase().includes('delivery') || k.toLowerCase().includes('repartid'));
          if (firstKey) raw = data[firstKey];
        } catch (e) {
          console.warn('[API] Final fallback fetch sin respuesta:', e?.message || e);
        }
      }
    }
    
    apiState.cachedDeliverySheet = foundSheet;
    
    if (!raw || !Array.isArray(raw)) return [];

    const mapped = raw.map(d => {
      const id = getRobustProp(d, 'ID_UserType') || getRobustProp(d, 'ID_Delivery') || getRobustProp(d, 'ID_Rider') || getRobustProp(d, 'ID');
      const fallbackId = getRobustProp(d, 'id') || getRobustProp(d, 'id_user') || Math.random().toString();
      const finalRiderId = id ? String(id) : String(fallbackId);
      
      const rawActivo = String(getRobustProp(d, 'Activo') || '').toLowerCase().trim();
      const rawDisponible = String(getRobustProp(d, 'Disponible') || '').toLowerCase().trim();
      const rawEstado = String(getRobustProp(d, 'Estado') || '').toLowerCase().trim();

      const isActive = rawActivo === 'true' || rawActivo === 'si' || rawActivo === 'activo' || rawActivo === '1' || rawEstado === 'activo';
      const isAvailable = rawDisponible === 'true' || rawDisponible === 'si' || rawDisponible === 'disponible' || rawDisponible === '1' || rawDisponible === ''; 

      const nombreDetectado = getRobustProp(d, 'Nombre') || getRobustProp(d, 'Rider') || getRobustProp(d, 'NombreUser') || id;
      const apellidoDetectado = getRobustProp(d, 'Apellido') || '';
      const vehiculo = getRobustProp(d, 'Vehiculo') || getRobustProp(d, 'Moto') || getRobustProp(d, 'Transporte') || 'Moto';

      return {
        id: String(finalRiderId),
        id_delivery: String(finalRiderId),
        nombre: String(nombreDetectado),
        apellido: String(apellidoDetectado),
        id_user: String(getRobustProp(d, 'id_user') || '').trim(),
        email: String(getRobustProp(d, 'EmailUser') || getRobustProp(d, 'Email') || getRobustProp(d, 'Correo') || getRobustProp(d, 'Usuario') || '').trim(),
        telefono: String(getRobustProp(d, 'Telefono') || String(getRobustProp(d, 'WhatsApp') || '')),
        whatsapp: String(getRobustProp(d, 'WhatsApp') || String(getRobustProp(d, 'Telefono') || '')),
        vehiculo: vehiculo,
        costo_pedido: parseFloat(getRobustProp(d, 'Costo_Pedido')) || 50,
        cartera: parseFloat(getRobustProp(d, 'Cartera')) || 0,
        deuda_efectivo: parseFloat(getRobustProp(d, 'Deuda_Efectivo')) || 0,
        rapidez: parseFloat(getRobustProp(d, 'Rapidez')) || 5.0,
        servicio: parseFloat(getRobustProp(d, 'Servicio')) || 5.0,
        honestidad: parseFloat(getRobustProp(d, 'Honestidad')) || 5.0,
        activo: isActive,
        disponible: isAvailable,
        foto: getRobustProp(d, 'Foto') || '',
        pushToken: getRobustProp(d, 'PushToken') || null,
        callmebotKey: getRobustProp(d, 'CallmebotKey') || null,
        ultima_conexion: getRobustProp(d, 'Ultima_Conexion') || getRobustProp(d, 'UltimaConexion') || null,
        online: null,
      };
    });

    try {
      let usuarios = wholeData ? resolveSheetData(wholeData, 'Usuarios') : [];
      if (!usuarios || usuarios.length === 0) {
        const usuariosResp = await fetch(`${CONFIG.GAS_API_URL}?sheet=Usuarios`, { redirect: 'follow' });
        const usuariosData = await usuariosResp.json();
        usuarios = resolveSheetData(usuariosData, 'Usuarios');
      }

      const parseStatus = (raw) =>
        raw === null || raw === '' ? null : (String(raw).toUpperCase() === 'TRUE' || raw === true);

      const normalizeId = (id) => (id || '').toUpperCase().trim();

      const usuarioMapEmail = {};
      const usuarioMapType = {};

      usuarios.forEach(u => {
        const correo = (getRobustProp(u, 'EmailUser') || getRobustProp(u, 'Email') || '').toLowerCase().trim();
        const typeId  = normalizeId(getRobustProp(u, 'ID_UserType'));
        const rawOnline = getRobustProp(u, 'Online?') || null;
        const rawActivo = getRobustProp(u, 'activo?') || getRobustProp(u, 'Activo?') || null;
        const entry = { online: parseStatus(rawOnline), activo: parseStatus(rawActivo), typeId };
        if (correo) usuarioMapEmail[correo] = entry;
        if (typeId)  usuarioMapType[typeId]  = entry;
      });

      mapped.forEach(r => {
        const correo = (r.email || '').toLowerCase().trim();
        const normalizedDeliveryId = normalizeId(r.id_delivery);
        const emailMatch = correo ? usuarioMapEmail[correo] : null;
        if (emailMatch) {
          r.online = emailMatch.online;
          if (emailMatch.activo !== null) r.activo = emailMatch.activo;
          // 🔧 Si el id_delivery parece Firebase UID (>20 chars sin prefijo DS/DLV), usar el ID_UserType de Usuarios
          if (r.id_delivery.length > 20 && !r.id_delivery.startsWith('DS') && !r.id_delivery.startsWith('DLV')) {
            if (emailMatch.typeId) {
              console.log(`[fetchDeliveries] Corrigiendo id_delivery de ${r.id_delivery} a ${emailMatch.typeId} para ${correo}`);
              r.id_delivery = emailMatch.typeId;
              r.id = emailMatch.typeId;
            }
          }
        } else {
          const typeMatch = usuarioMapType[normalizedDeliveryId] ?? null;
          if (typeMatch) r.online = typeMatch.online;
        }
      });
    } catch (e) {
      console.warn('[fetchDeliveries] Cross-ref error:', e);
    }

    const unique = [];
    const seenUids = new Set();
    const sortedMapped = [...mapped].sort((a, b) => (b.activo ? 1 : 0) - (a.activo ? 1 : 0));

    sortedMapped.forEach(r => {
      if (r.id_user && r.id_user.length > 20 && !seenUids.has(r.id_user)) {
        if (r.id_delivery.startsWith('DLV') || r.id_delivery.startsWith('DS')) {
          unique.push(r);
          seenUids.add(r.id_user);
        }
      }
    });

    sortedMapped.forEach(r => {
      const alreadyIn = unique.find(u => u.id_delivery === r.id_delivery || (r.id_user && u.id_user === r.id_user));
      if (!alreadyIn) {
        unique.push(r);
        if (r.id_user) seenUids.add(r.id_user);
      }
    });

    apiCache.deliveries = { data: unique, timestamp: now };
    return unique;
  } catch (error) {
    console.warn('[API] Deliveries sin respuesta (se usa caché):', error?.message || error);
    return apiCache.deliveries.data || [];
  }
};

/**
 * Update rider heartbeat/connection
 */
export const pingRider = async (riderId, firebaseUid = null, name = null, email = null) => {
  if (!riderId || riderId === 'N/A') {
    console.warn('[API] Skipping pingRider: Invalid riderId:', riderId);
    return { success: false };
  }

  // 🛡️ Si riderId parece Firebase UID, resolver el ID real de Deliverys
  if (riderId.length > 20 && !riderId.startsWith('DS') && !riderId.startsWith('DLV')) {
    console.warn(`[API] ⚠️ riderId parece Firebase UID: ${riderId}. Resolviendo...`);
    try {
      const deliveries = await fetchDeliveries();
      const match = deliveries.find(d => 
        String(d.id_user || '').trim() === riderId || 
        String(d.email || '').toLowerCase().trim() === (email || '').toLowerCase().trim()
      );
      if (match && match.id_delivery) {
        console.log(`[API] ✅ riderId resuelto: ${riderId} → ${match.id_delivery}`);
        riderId = match.id_delivery;
      } else {
        console.warn('[API] No se encontró delivery match, saltando ping');
        return { success: false };
      }
    } catch (e) {
      console.warn('[API] Error resolviendo riderId:', e.message);
      return { success: false };
    }
  }
  
  try {
    const promises = [];
    
    // 📡 Actualizar hoja de Deliverys
    const payloadDelivery = {
      action: "UPSERT",
      sheet: "Deliverys",
      idField: "ID_UserType",
      data: {
        'ID_UserType': String(riderId),
        'ID_Delivery': String(riderId),
        'ID_Rider': String(riderId),
        'Ultima_Conexion': new Date().toISOString(),
        'Online?': 'TRUE'
      }
    };
    
    if (firebaseUid) {
      payloadDelivery.data['id_user'] = firebaseUid;
    }

    console.log(`[API] 💓 Enviando Ping para ${riderId}...`);
    promises.push(gasPost(payloadDelivery));

    // 👤 Actualizar hoja de Usuarios usando la función robusta (mantiene Online=TRUE)
    if (riderId) {
      promises.push(setUserOnlineStatus(riderId, true, email, name));
    }

    await Promise.all(promises);
    return { success: true };
  } catch (e) {
    // Ping de fondo: un fallo (timeout, red) no debe abrir el overlay rojo
    // de desarrollo. Se registra silencioso y el próximo ciclo reintenta.
    console.log('[API] pingRider falló (reintenta en el próximo ciclo):', e.message);
    return { success: false };
  }
};

/**
 * Mark rider as offline in both sheets
 */
export const setOffline = async (riderId, firebaseUid = null, name = null, email = null) => {
  console.log(`[API] 😴 Marcando OFFLINE a: ${riderId} / UID: ${firebaseUid}`);

  // 🛡️ Si riderId parece Firebase UID, resolver el ID real
  if (riderId && riderId.length > 20 && !riderId.startsWith('DS') && !riderId.startsWith('DLV')) {
    try {
      const deliveries = await fetchDeliveries();
      const match = deliveries.find(d => 
        String(d.id_user || '').trim() === riderId || 
        String(d.email || '').toLowerCase().trim() === (email || '').toLowerCase().trim()
      );
      if (match && match.id_delivery) {
        console.log(`[API] ✅ riderId resuelto (offline): ${riderId} → ${match.id_delivery}`);
        riderId = match.id_delivery;
      } else {
        console.warn('[API] No se encontró delivery match para offline, saltando');
        return { success: false };
      }
    } catch (e) {
      console.warn('[API] Error resolviendo riderId offline:', e.message);
      return { success: false };
    }
  }

  try {
    const promises = [];
    
    // 1. Actualizar hoja Deliverys
    if (riderId && riderId !== 'N/A') {
      const payloadDelivery = {
        action: "UPSERT",
        sheet: "Deliverys",
        idField: "ID_UserType",
        data: {
          'ID_UserType': String(riderId),
          'ID_Delivery': String(riderId),
          'ID_Rider': String(riderId),
          'Online?': 'FALSE'
        }
      };
      promises.push(gasPost(payloadDelivery));
    }

    // 2. Actualizar hoja Usuarios usando la función robusta
    if (riderId) {
      promises.push(setUserOnlineStatus(riderId, false, email, name));
    }

    await Promise.all(promises);
    return { success: true };
  } catch (e) {
    console.error('[API] Error in setOffline:', e);
    return { success: false };
  }
};

/**
 * Liquidate all cash debt for a rider
 */
export const liquidateRiderCash = async (riderId) => {
  try {
    const payload = {
      action: "UPSERT",
      sheet: "Deliverys",
      idField: "ID_UserType",
      data: {
        'ID_UserType': String(riderId),
        'Deuda_Efectivo': 0,
        'UltimaLiquidacion': new Date().toISOString()
      }
    };
    return await gasPost(payload);
  } catch (error) {
    console.error('Error liquidating cash:', error);
    return { success: false };
  }
};

/**
 * Fetch all tables
 */
export const fetchTables = async () => {
  try {
    const now = Date.now();
    if (apiCache.tables.data.length > 0 && (now - apiCache.tables.timestamp) < API_TTL_MS) {
      return apiCache.tables.data;
    }
    const wholeData = await fetchWholeData(false, false);
    let raw = null;
    if (wholeData) {
      raw = resolveSheetData(wholeData, 'Mesas');
    }
    if (!raw || raw.length === 0) {
      const response = await fetch(`${CONFIG.GAS_API_URL}?sheet=Mesas`, { redirect: 'follow' });
      const data = await response.json();
      raw = resolveSheetData(data, 'Mesas');
    }
    
    const result = raw
      .filter(m => getRobustProp(m, 'ID_Mesa') || getRobustProp(m, 'Nombre'))
      .map((m, index) => {
        const id = getRobustProp(m, 'ID_Mesa') || getRobustProp(m, 'ID') || `temp-${index}`;
        return {
          id: String(id),
          nombre: getRobustProp(m, 'Nombre') || getRobustProp(m, 'Mesa') || `Mesa ${id}`,
          estado: (getRobustProp(m, 'Estado') || 'disponible').toLowerCase(),
          pedido_id: getRobustProp(m, 'ID_Pedido') || getRobustProp(m, 'Pedido') || null,
          cliente: getRobustProp(m, 'Cliente') || getRobustProp(m, 'Nombre_Cliente') || null,
          capacidad: parseInt(getRobustProp(m, 'Capacidad')) || 4
        };
      });
    
    apiCache.tables = { data: result, timestamp: now };
    return result;
  } catch (error) {
    console.warn('[API] Mesas sin respuesta (se usa caché):', error?.message || error);
    return apiCache.tables.data || [];
  }
};

/**
 * Update table status
 */
export const updateTableStatus = async (tableId, status, orderId = '', clientName = '') => {
  try {
    const payload = {
      action: "UPSERT",
      sheet: "Mesas",
      idField: "ID_Mesa",
      data: {
        'ID_Mesa': String(tableId),
        'Estado': status,
        'ID_Pedido': orderId,
        'Cliente': clientName,
        'UltimaActualizacion': new Date().toISOString()
      }
    };
    console.log('🚀 ENVIANDO A GOOGLE SHEETS (UPSERT):', JSON.stringify(payload, null, 2));
    const result = await gasPost(payload);
    console.log('📥 RESPUESTA DEL SERVIDOR:', result);
    return result;
  } catch (error) {
    console.error('❌ ERROR EN updateTableStatus:', error);
    return { success: false };
  }
};

/**
 * Hard reset a table: simple UPSERT cleanup
 */
export const hardResetTable = async (tableId, tableName = '', capacity = 4) => {
  try {
    console.log(`🧹 LIMPIANDO MESA (UPSERT): ${tableId} (${tableName})`);
    const payload = {
      action: "UPSERT",
      sheet: "Mesas",
      idField: "ID_Mesa",
      data: {
        'ID_Mesa': String(tableId),
        'Nombre': tableName || String(tableId),
        'Estado': 'disponible',
        'ID_Pedido': '',
        'Cliente': '',
        'Capacidad': capacity,
        'UltimaActualizacion': new Date().toISOString()
      }
    };
    return await gasPost(payload);
  } catch (error) {
    console.error('❌ Error in hardResetTable:', error);
    return { success: false };
  }
};

/**
 * Delete an order from the pedidos sheet
 */
export const deleteOrder = async (orderId) => {
  const cleanId = String(orderId ?? '').split('.')[0].trim();
  console.log('🗑️ BORRANDO PEDIDO:', cleanId);
  const payload = {
    action: 'DELETE',
    sheet: 'Pedidos',
    idField: 'ID_Pedido',
    data: { 'ID_Pedido': cleanId }
  };

  console.log('🗑️ ENVIANDO DELETE A GAS:', JSON.stringify(payload, null, 2));
  // gasPost ya devuelve el JSON parseado (no un Response de fetch)
  const result = await gasPost(payload);
  console.log('📥 RESULTADO DELETE:', result);

  // Si el servidor no borro la fila, propagar el error: antes se
  // devolvia {success:false} y la pantalla igual mostraba exito y
  // ocultaba la tarjeta, pero el pedido reaparecia al sincronizar.
  // Excepcion: "No se encontro" = la fila no esta en el servidor
  // (pedido solo local o ya borrado): se purga la copia local de las
  // caches y el proximo sync confirma que no vuelve.
  if (!result?.success) {
    const msg = String(result?.message || '');
    if (!msg.toLowerCase().includes('no se encontro')) {
      throw new Error(msg || 'No se pudo eliminar el pedido en el servidor');
    }
    console.log('🗑️ Pedido no esta en el servidor; purgando copia local:', cleanId);
  }

  // Limpiar del cache local y invalidar timestamps: sin esto, el
  // proximo sync sirve la copia en cache y el borrado reaparece.
  const matchId = (o) => String(o.id || o.ID_Pedido || o.ID_Orden || '').split('.')[0].trim() === cleanId;
  if (apiCache.kitchenOrders.data.length > 0) {
    apiCache.kitchenOrders.data = apiCache.kitchenOrders.data.filter(o => !matchId(o));
  }
  apiCache.kitchenOrders.timestamp = Date.now();

  // Sanar tambien la cache completa persistente sin recarga de red:
  // el proximo sync contra la hoja confirma el borrado.
  await purgeOrderFromAllDataCache(cleanId);

  // Cascada: el pedido ya fue eliminado en el servidor, asi que su
  // trato ligado se cancela (nunca al reves ni por decision del rider).
  await syncTratoCancel(cleanId).catch(() => {});

  return result;
};

/**
 * Borrado en lote: una sola llamada DELETE_MANY al servidor; si el
 * backend desplegado aun no la tiene, cae al borrado secuencial.
 * Purga las caches locales de cada pedido (servidor o solo-locales).
 */
export const deleteOrdersBatch = async (orderIds, opts = {}) => {
  const cleanIds = [...new Set((orderIds || []).map((id) => String(id ?? '').split('.')[0].trim()).filter(Boolean))];
  if (!cleanIds.length) return 0;

  // Alcance SOLO LOCAL: purgar de este aparato sin tocar el servidor.
  if (opts?.localOnly) {
    for (const cid of cleanIds) {
      if (apiCache.kitchenOrders.data.length > 0) {
        apiCache.kitchenOrders.data = apiCache.kitchenOrders.data.filter(
          (o) => String(o.id || o.ID_Pedido || o.ID_Orden || '').split('.')[0].trim() !== cid
        );
      }
      await purgeOrderFromAllDataCache(cid);
    }
    apiCache.kitchenOrders.timestamp = Date.now();
    return cleanIds.length;
  }

  try {
    const result = await gasPost({
      action: 'DELETE_MANY',
      sheet: 'Pedidos',
      idField: 'ID_Pedido',
      data: { ids: cleanIds },
    });
    if (result?.success) {
      // Recien con el borrado confirmado en el servidor: purgar cache
      // persistente en TODOS los aparatos y recargar fresco, para que
      // el pedido borrado no resucite desde AsyncStorage/localStorage
      // en la siguiente lectura (causa del "no se quiere borrar").
      for (const cid of cleanIds) {
        if (apiCache.kitchenOrders.data.length > 0) {
          apiCache.kitchenOrders.data = apiCache.kitchenOrders.data.filter(
            (o) => String(o.id || o.ID_Pedido || o.ID_Orden || '').split('.')[0].trim() !== cid
          );
        }
        await purgeOrderFromAllDataCache(cid);
      }
      apiCache.kitchenOrders.timestamp = Date.now();
      await fetchWholeData(true).catch(() => {});
      // Cascada: pedidos eliminados en el servidor -> tratos cancelados.
      for (const cid of cleanIds) {
        await syncTratoCancel(cid).catch(() => {});
      }
      return cleanIds.length;
    }
  } catch (e) {
    // Sin endpoint batch (deploy pendiente): caida al secuencial abajo.
  }

  let ok = 0;
  for (const cid of cleanIds) {
    try {
      await deleteOrder(cid);
      ok++;
    } catch (e) {}
  }
  return ok;
};

/**
 * Update or Add a delivery rider
 */
export const updateDelivery = async (deliveryData) => {
  try {
    let finalRiderId = deliveryData.id_delivery || deliveryData.id;
    let idUser = deliveryData.id_user || (deliveryData.id && deliveryData.id.length > 20 ? deliveryData.id : '');

    // 🛡️ REFUERZO DE UNICIDAD: Buscar si este usuario ya existe para NO duplicar filas
    const allDeliveries = await fetchDeliveries();
    
    const existing = allDeliveries.find(d => {
      const dIdUser = String(getRobustProp(d, 'id_user') || '').trim();
      const dIdDelivery = String(d.id || d.id_delivery || '').trim(); // Priorizamos 'id'
      
      return (idUser && dIdUser === idUser) || 
             (idUser && dIdDelivery === idUser) ||
             (finalRiderId && dIdDelivery === finalRiderId);
    });

    if (existing) {
      finalRiderId = existing.id || existing.id_delivery;
      idUser = idUser || getRobustProp(existing, 'id_user');
    } else if (finalRiderId && finalRiderId.length > 20) {
      idUser = finalRiderId;
      finalRiderId = await getNextId('Deliverys', 'DLV');
    }

    if (!finalRiderId) {
      finalRiderId = await getNextId('Deliverys', 'DLV');
    }

    const payload = {
      action: "UPSERT", 
      sheet: apiState.cachedDeliverySheet || "Deliverys", 
      idField: "ID_UserType", 
      data: {
        'id_user': idUser,
        'ID_UserType': finalRiderId, 
        'ID_Delivery': finalRiderId,
        'ID_Rider': finalRiderId,
        'Nombre': deliveryData.nombre || (existing ? existing.nombre : ''),
        'Apellido': deliveryData.apellido || (existing ? existing.apellido : ''),
        'Telefono': deliveryData.telefono || (existing ? existing.telefono : ''),
        'Whatsapp': deliveryData.whatsapp || (existing ? existing.whatsapp : ''),
        'Vehiculo': deliveryData.vehiculo || (existing ? existing.vehiculo : 'Vehículo'),
        'Costo_Pedido': deliveryData.costo_pedido || (existing ? existing.costo_pedido : 50),
        'Cartera': deliveryData.cartera !== undefined ? deliveryData.cartera : (existing ? existing.cartera : 0),
        'Rapidez': deliveryData.rapidez || (existing ? existing.rapidez : 5),
        'Servicio': deliveryData.servicio || (existing ? existing.servicio : 5),
        'Honestidad': deliveryData.honestidad || (existing ? existing.honestidad : 5),
        'Activo': (deliveryData.activo !== undefined ? deliveryData.activo : (existing ? existing.activo : false)) ? 'TRUE' : 'FALSE',
        'Disponible': (deliveryData.activo !== undefined ? deliveryData.activo : (existing ? existing.activo : false)) ? 'TRUE' : 'FALSE',
        'Estado': (deliveryData.activo !== undefined ? deliveryData.activo : (existing ? existing.activo : false)) ? 'Activo' : 'Inactivo',
        'Foto': deliveryData.foto || (existing ? existing.foto : '')
      }
    };

    console.log(`[DEBUG] Enviando UPSERT a Deliverys (ID=${finalRiderId})`);

    const result = await gasPost(payload);
    console.log(`[API] Resultado updateDelivery:`, JSON.stringify(result));
    return result;
  } catch (error) {
    console.error('Error updating delivery:', error);
    throw error;
  }
};

export const updateOrderFinalDetails = async (orderId, details) => {
  try {
    console.log(`[API] Guardando detalles finales para ${orderId}:`, details);
    return await updateOrderStatus(orderId, details.Estado || 'pending', {
        'Metodo': details.metodo,
        'Pagado': details.Pagado,
        'Devuelta': details.Devuelta
    });
  } catch (error) {
    console.error('Error updateOrderFinalDetails:', error);
    throw error;
  }
};

/**
 * DB Writers
 */
export const saveOrderDetail = async (detailData) => {
  try {
    const payload = {
      action: "ADD",
      sheet: "pedido detalle",
      data: {
        'ID_Pedido': detailData.orderId, // Ahora recibe el PEDxx para el vínculo interno
        'Pedido_Items': detailData.nombre,
        'ID_Producto': detailData.productId || '',
        'Estado': 'Pendiente',
        'Cantidad': detailData.cantidad || 1
      }
    };
    return await gasPost(payload);
  } catch (error) {
    return { success: false };
  }
};

export const saveOrder = async (orderData) => {
  try {
    // ID Interno (PEDxx) -> Ahora será el ID_Pedido principal
    const internalId = orderData.internalId || await getNextId('pedidos', 'PED');
    
    // ID Externo (ORD-xxxx) -> Se guardará en ID_Orden
    const externalId = orderData.orderId || orderData.ID_Pedido || `ORD-${Date.now()}`;

    const itemsList = orderData.items || [];
    const itemsJson = JSON.stringify(itemsList.map(it => ({
      nombre: it.nombre,
      cantidad: it.cantidad ?? it.quantity ?? 1,
      precio: it.precio ?? it.price ?? 0,
      notas: it.notas || it.notes || ''
    })));
    
    const payload = {
      action: "ADD",
      sheet: orderData.sheet || "pedidos",
      data: {
        'ID_Pedido': internalId,
        'ID_Orden': externalId,
        'ID_Usuario': orderData.userId || '',
        'Cliente': orderData.Cliente || orderData.cliente || 'Invitado',
        'Email': orderData.Email || orderData.usuario || orderData.email || '',
        'Total': orderData.Total || orderData.total,
        'Estado': orderData.Estado || 'Pendiente',
        'ID_Rider': orderData.ID_Rider || '',
        'ID_Delivery': orderData.ID_Rider || '',
        'Delivery': orderData.ID_Rider || '',
        'id_repartidor': orderData.id_repartidor || orderData.ID_Rider || '',
        'Entrada': orderData.Entrada || orderData.hora || new Date().toLocaleTimeString(),
        'Fecha': orderData.Fecha || new Date().toLocaleDateString(),
        'Pagado?': orderData.metodo === 'Cash' || orderData.metodo === 'Efectivo' ? 'NO' : 'SI',
        'Pedido_Items': orderData.Pedido_Items || itemsJson,
        'Whatsapp': orderData.Whatsapp || orderData.whatsapp || '',
        'Direccion': orderData.Direccion || orderData.direccion || '',
        'Metodo': orderData.Metodo || orderData.metodo || '',
        'Notas': orderData.Notas || orderData.notas || '',
        'Pagado': orderData.Pagado !== undefined ? orderData.Pagado : '',
        'Devuelta': orderData.Devuelta !== undefined ? orderData.Devuelta : '',
        'Ref_Pago': orderData.Ref_Pago || orderData.ref_pago || '',
        'Propina_Monto': orderData.Propina_Monto ?? '',
        'Propina_Pct': orderData.Propina_Pct ?? '',
        'Propina_Para': orderData.Propina_Para || '',
        'ID_Mesero': orderData.id_mesero || orderData.ID_Mesero || '',
        'Delivery?': (orderData['Delivery?'] === true || orderData.tipo === 'delivery' || orderData.Tipo === 'Domicilio' || orderData.Tipo === 'Delivery') ? 'TRUE' : 'FALSE',
        'Tipo': orderData.tipo || orderData.Tipo || 'Local',
        'Envio': orderData.Envio || orderData.costoEnvio || 0,
        'Costo_Envio': orderData.Envio || orderData.costoEnvio || 0
      }
    };

    console.log('[API] Guardando pedido con Estado:', payload.data.Estado, 'Rider:', payload.data.ID_Rider);

    const newOrderForCache = {
      id: internalId,
      ID_Pedido: internalId,
      ID_Orden: externalId,
      id_user: orderData.userId || '',
      email: (orderData.Email || orderData.email || '').toLowerCase().trim(),
      NombreUser: orderData.Cliente || orderData.cliente || 'Invitado',
      Estado: STATUS_MAP.fromExcel(orderData.Estado || 'Pendiente'),
      estado: STATUS_MAP.fromExcel(orderData.Estado || 'Pendiente'),
      Total: orderData.Total || orderData.total || 0,
      total: orderData.Total || orderData.total || 0,
      Fecha: orderData.Fecha || new Date().toLocaleDateString(),
      Tipo: orderData.Tipo || orderData.tipo || 'Local',
      tipo: orderData.Tipo || orderData.tipo || 'Local',
      Direccion: orderData.Direccion || orderData.direccion || '',
      id_repartidor: orderData.ID_Rider || orderData.id_repartidor || '',
      items: orderData.items || [],
      TipoPago: orderData.Metodo || orderData.metodo || '',
      timestamp: Date.now(),
    };

    // Modo SOLO LOCAL: no subir a la hoja; visible en este aparato
    // (Centro y Mis Compras locales), invisible en otros aparatos.
    const saveMode = await getOrderSaveMode();
    if (saveMode === 'local') {
      apiCache.kitchenOrders.data = [newOrderForCache, ...apiCache.kitchenOrders.data];
      apiCache.kitchenOrders.timestamp = Date.now();
      await insertOrderIntoAllDataCache(payload.data);
      console.log('[API] Pedido guardado SOLO LOCAL:', internalId);
      return { success: true, localOnly: true, internalId, externalId };
    }

    const headerResult = await gasPost(payload);

    if (headerResult.success || headerResult.status === 'success') {
      const detailPromises = orderData.items.map(item => 
        saveOrderDetail({ orderId: internalId, ...item })
      );
      try {
        await Promise.all(detailPromises);
      } catch (err) {
        console.warn('[INVENTARIO] guardando detalles:', err?.message || err);
      }
      // Sin descuento aqui: el stock se descuenta al empezar Cocina
      // (preparing via updateOrderStatus), no al formalizar el PED.
      // Asi una cancelacion antes de cocinar no toca el inventario.

      // ✅ MODULARIDAD: Inyectar el pedido nuevo en la caché inmediatamente
      // para que aparezca en la Central de Pedidos sin esperar el ciclo de 45s
      apiCache.kitchenOrders.data = [newOrderForCache, ...apiCache.kitchenOrders.data];
      // Invalidar timestamp para que el próximo sync traiga datos reales de Sheets
      apiCache.kitchenOrders.timestamp = 0;
    }

    return { ...headerResult, internalId: headerResult.internalId || internalId, externalId };
  } catch (error) {
    console.error('Error in saveOrder:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Create a basic draft order to 'reserve' a client/table name
 */
export const createDraftOrder = async (orderData) => {
  try {
    // 1. Marcar Mesa como Ocupada
    if (orderData.mesa_id) {
      const tablePayload = {
        action: "UPSERT",
        sheet: "Mesas",
        idField: "ID_Mesa",
        data: {
          'ID_Mesa': String(orderData.mesa_id),
          'Estado': 'ocupada',
          'ID_Pedido': orderData.orderId,
          'Cliente': orderData.cliente,
          'UltimaActualizacion': new Date().toISOString()
        }
      };
      await gasPost(tablePayload).catch(e => console.warn('Table update fail:', e));
    }

    // 2. Crear cabecera del pedido como Borrador
    const payload = {
      action: "UPSERT",
      sheet: "Pedidos",
      data: {
        'ID_Pedido': orderData.orderId,
        'Cliente': orderData.cliente,
        'Estado': 'borrador',
        'Pagado?': 'NO',
        'Fecha': new Date().toLocaleDateString(),
        'Entrada': new Date().toLocaleTimeString(),
        'Email': orderData.usuario || '',
        'ID_Mesa': orderData.mesa_id ? String(orderData.mesa_id) : ''
      }
    };

    return await gasPost(payload);
  } catch (error) {
    console.error('Error creating draft:', error);
    return { success: false };
  }
};

/**
 * Specialized writer for waiter items (direct to cloud)
 */
export const saveWaiterCartItem = async (data) => {
  try {
    const payload = {
      action: "ADD",
      sheet: "pedido detalle",
      data: {
        'ID_Pedido': data.id_carrito,
        'ID_Producto': data.id_producto,
        'Pedido_Items': data.nombre,
        'Cantidad': data.cantidad,
        'Precio_Unitario': data.precio,
        'Notas': data.orderNote || '',
        'Estado': 'borrador',
        'Fecha_Hora': new Date().toISOString()
      }
    };

    return await gasPost(payload);
  } catch (error) {
    console.error('Error saving waiter item:', error);
    return { success: false };
  }
};

/**
 * Fetch specific order details
 * @param {string} orderId 
 */
export const fetchOrderDetails = async (orderId) => {
  try {
    const wholeData = await fetchWholeData(false, false);
    let rawOrders = wholeData ? resolveSheetData(wholeData, 'pedidos') : [];
    let rawItems = wholeData ? resolveSheetData(wholeData, 'pedido detalle') : [];

    if (!rawOrders || rawOrders.length === 0) {
      const [ordersRes, itemsRes] = await Promise.all([
        fetch(`${CONFIG.GAS_API_URL}?sheet=pedidos`, { redirect: 'follow' }),
        fetch(`${CONFIG.GAS_API_URL}?sheet=pedido detalle`, { redirect: 'follow' })
      ]);

      const ordersData = await ordersRes.json();
      const itemsData = await itemsRes.json();

      rawOrders = resolveSheetData(ordersData, 'pedidos');
      rawItems = resolveSheetData(itemsData, 'pedido detalle');
    }

    const order = rawOrders.find(o => String(getRobustProp(o, 'ID_Pedido')) === String(orderId));
    
    if (!order) {
      // Retornar un mock decente si es un ID de prueba o falló temporalmente
      return {
        id: orderId,
        status: 'on_the_way',
        estimatedTime: '15-20 min',
        rider: { name: 'Juan Pérez', phone: '+1234567890', location: { lat: 18.5001, lng: -69.9880 } },
        restaurantLocation: { lat: CONFIG.STORE_LOCATION.latitude, lng: CONFIG.STORE_LOCATION.longitude },
        items: []
      };
    }

    const orderItems = rawItems.filter(i => String(getRobustProp(i, 'ID_Pedido')) === String(orderId));
    let itemsDetectados = [];
    
    if (orderItems.length > 0) {
      const rawItemsCell = getRobustProp(orderItems[0], 'Pedido_Items');
      if (rawItemsCell && typeof rawItemsCell === 'string' && rawItemsCell.trim().startsWith('[')) {
        try { itemsDetectados = JSON.parse(rawItemsCell); } catch (e) {}
      }
    }

    const excelStatus = getRobustProp(order, 'Estado') || 'Pendiente';
    const finalStatus = STATUS_MAP.fromExcel(excelStatus);

    // Intentar extraer coordenadas de diferentes fuentes
    let clientLocation = null;
    const rawLat = getRobustProp(order, 'Latitud');
    const rawLng = getRobustProp(order, 'Longitud');
    if (rawLat && rawLng) {
      clientLocation = { latitude: Number(rawLat), longitude: Number(rawLng) };
    }
    if (!clientLocation) {
      const direccionRaw = getRobustProp(order, 'Direccion') || getRobustProp(order, 'direccion') || getRobustProp(order, 'Dirección') || getRobustProp(order, 'Ubicacion') || getRobustProp(order, 'Ubicación') || '';
      const coordsMatch = direccionRaw.match(/^(-?\d+\.?\d*),\s*(-?\d+\.?\d*)/);
      if (coordsMatch) {
        clientLocation = { latitude: Number(coordsMatch[1]), longitude: Number(coordsMatch[2]) };
      }
    }
    if (!clientLocation) {
      const direccionText = getRobustProp(order, 'Direccion') || getRobustProp(order, 'direccion') || '';
      const cleanText = direccionText.replace(/^\d+\.?\d*,\s*-?\d+\.?\d*\s*\|\s*/, '').trim();
      if (cleanText) {
        try {
          clientLocation = await geocodeAddress(cleanText);
        } catch (e) {
          console.warn('[fetchOrderDetails] Geocoding failed:', e.message);
        }
      }
    }

    return {
        id: orderId,
        status: finalStatus,
        tipo: getRobustProp(order, 'Tipo') || getRobustProp(order, 'tipo') || 'Domicilio',
        cliente: getRobustProp(order, 'Cliente') || 'Invitado',
        nombre: getRobustProp(order, 'Nombre') || getRobustProp(order, 'NombreUser') || '',
        apellido: getRobustProp(order, 'Apellido') || '',
        vehiculo: getRobustProp(order, 'Vehiculo') || '',
        telefono: getRobustProp(order, 'Telefono') || '',
        whatsapp: getRobustProp(order, 'WhatsApp') || '',
        riderId: getRobustProp(order, 'ID_Rider') || getRobustProp(order, 'Delivery') || getRobustProp(order, 'id_repartidor') || '',
        total: parseFloat(getRobustProp(order, 'Total')) || 0,
        inventarioDescontado: getRobustProp(order, 'Inventario_Descontado') || '',
        estimatedTime: '20-30 min',
        direccion: getRobustProp(order, 'Direccion') || getRobustProp(order, 'direccion') || getRobustProp(order, 'Dirección') || getRobustProp(order, 'Ubicacion') || getRobustProp(order, 'Ubicación') || '',
        location: clientLocation,
        hora: getRobustProp(order, 'Entrada'),
        rider: { name: 'Asignando...', phone: '', location: { lat: 18.5001, lng: -69.9880 } },
        restaurantLocation: { lat: CONFIG.STORE_LOCATION.latitude, lng: CONFIG.STORE_LOCATION.longitude },
        items: itemsDetectados.length > 0 ? itemsDetectados.map(it => ({
            nombre: it.nombre || it.name || it.product || 'Producto',
            cantidad: it.cantidad || it.quantity || 1,
            precio: it.precio || 0
        })) : orderItems.map(i => ({
            nombre: getRobustProp(i, 'Pedido_Items') || 'Producto',
            cantidad: 1,
            precio: 0
        }))
    };
  } catch (error) {
    return null;
  }
};
