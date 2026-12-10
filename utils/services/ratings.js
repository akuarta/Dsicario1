import { CONFIG } from '../../constants/Config';
import { gasPost, fetchWholeData, resolveSheetData, getRobustProp } from '../apiCore';
import { updateDelivery } from './orders';

/**
 * Submit a public product review to the 'Valoraciones' sheet in Google Sheets
 * @param {Object} reviewData - { productId, productName, rating, comment, userName, userEmail }
 */
export const submitReview = async (reviewData) => {
  const payload = {
    action: 'INSERT',
    sheet: 'Valoraciones',
    data: {
      ID_Producto: String(reviewData.productId),
      Producto:    reviewData.productName,
      Calificacion: reviewData.rating,
      Comentario:  reviewData.comment,
      Usuario:     reviewData.userName || 'Anónimo',
      Email:       reviewData.userEmail || '',
      Fecha:       new Date().toLocaleDateString('es-DO'),
    }
  };

  return await gasPost(payload);
};

/**
 * Fetch all public reviews for a given product ID from the 'Valoraciones' sheet.
 * Uses the dedicated ?action=getReviews&id= endpoint for performance.
 * Falls back to full-load + client-side filter if the endpoint fails.
 * @param {string} productId
 * @returns {Array} Array of review objects
 */
export const fetchReviews = async (productId) => {
  try {
    // Usar el endpoint dedicado del GAS (más eficiente)
    const response = await fetch(
      `${CONFIG.GAS_API_URL}?action=getReviews&id=${encodeURIComponent(productId)}`,
      { redirect: 'follow' }
    );
    const data = await response.json();

    // El GAS devuelve { success: true, reviews: [...] }
    if (data && Array.isArray(data.reviews)) {
      return data.reviews;
    }

    // Fallback: leer hoja completa y filtrar en cliente
    const all = resolveSheetData(data, 'Valoraciones');
    return all.filter(r => String(getRobustProp(r, 'ID_Producto')) === String(productId));
  } catch (error) {
    console.warn('[API] Valoraciones sin respuesta (se usa caché):', error?.message || error);
    return [];
  }
};

/**
 * Submit an order rating (client → rider/waiter or staff → client)
 * @param {Object} ratingData
 * @param {string} ratingData.pedidoId - Order ID
 * @param {string} ratingData.deUsuario - ID of the user giving the rating
 * @param {string} ratingData.paraUsuario - ID of the user receiving the rating
 * @param {number} ratingData.estrellas - 1-5 stars
 * @param {string} ratingData.comentario - Optional comment
 * @param {boolean} ratingData.automatica - true if auto-generated (skip)
 * @param {string} ratingData.tipoCalificacion - 'rapidez' | 'servicio' | 'honestidad' | 'general'
 */
export const submitOrderRating = async (ratingData) => {
  try {
    const existing = await hasUserRatedOrder(ratingData.pedidoId, ratingData.deUsuario);
    if (existing) {
      console.warn('[Rating] Ya existe una calificación para este pedido de este usuario');
      return { success: false, reason: 'already_rated' };
    }

    const payload = {
      action: 'INSERT',
      sheet: 'Calificaciones',
      data: {
        ID_Pedido:     String(ratingData.pedidoId),
        De_Usuario:    String(ratingData.deUsuario),
        Para_Usuario:  String(ratingData.paraUsuario),
        Estrellas:     Math.min(5, Math.max(1, Math.round(ratingData.estrellas))),
        Comentario:    ratingData.comentario || '',
        Automatica:    ratingData.automatica ? 'TRUE' : 'FALSE',
        Tipo_Calificacion: ratingData.tipoCalificacion || 'general',
        Fecha:         new Date().toLocaleDateString('es-DO'),
        Hora:          new Date().toLocaleTimeString('es-DO'),
      }
    };

    const result = await gasPost(payload);
    console.log('[Rating] Calificación enviada:', ratingData.pedidoId, ratingData.estrellas, '★');
    return { success: true, result };
  } catch (error) {
    console.error('[Rating] Error enviando calificación:', error);
    return { success: false, reason: 'error' };
  }
};

/**
 * Check if a user already rated a specific order (prevent duplicates)
 */
export const hasUserRatedOrder = async (pedidoId, usuarioId) => {
  try {
    const wholeData = await fetchWholeData(false, false);
    const ratings = wholeData ? resolveSheetData(wholeData, 'Calificaciones') : [];

    if (!ratings || ratings.length === 0) return false;

    return ratings.some(r => {
      const pid = String(getRobustProp(r, 'ID_Pedido') || '').trim();
      const uid = String(getRobustProp(r, 'De_Usuario') || '').trim();
      return pid === String(pedidoId).trim() && uid === String(usuarioId).trim();
    });
  } catch (error) {
    console.error('[Rating] Error verificando calificación existente:', error);
    return false;
  }
};

/**
 * Fetch ratings received by a user (for profile display)
 * @param {string} userId - The user being rated
 * @returns {Object} { promedio, cantidad, calificaciones: [], distribucion: {1:0,2:0,3:0,4:0,5:0} }
 */
export const fetchUserRatings = async (userId) => {
  try {
    const wholeData = await fetchWholeData(false, false);
    const ratings = wholeData ? resolveSheetData(wholeData, 'Calificaciones') : [];

    if (!ratings || ratings.length === 0) {
      return { promedio: 0, cantidad: 0, calificaciones: [], distribucion: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
    }

    const userRatings = ratings.filter(r => {
      const para = String(getRobustProp(r, 'Para_Usuario') || '').trim().toLowerCase();
      return para === String(userId).trim().toLowerCase();
    });

    if (userRatings.length === 0) {
      return { promedio: 0, cantidad: 0, calificaciones: [], distribucion: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
    }

    let suma = 0;
    const distribucion = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

    const mapped = userRatings.map(r => {
      const estrellas = parseInt(String(getRobustProp(r, 'Estrellas') || 5));
      suma += estrellas;
      distribucion[Math.min(5, Math.max(1, estrellas))]++;
      return {
        estrellas,
        comentario: getRobustProp(r, 'Comentario') || '',
        automatica: String(getRobustProp(r, 'Automatica') || '').toUpperCase() === 'TRUE',
        deUsuario: getRobustProp(r, 'De_Usuario') || '',
        fecha: getRobustProp(r, 'Fecha') || '',
      };
    }).sort((a, b) => b.fecha.localeCompare(a.fecha));

    return {
      promedio: Math.round((suma / userRatings.length) * 10) / 10,
      cantidad: userRatings.length,
      calificaciones: mapped.slice(0, 20),
      distribucion,
    };
  } catch (error) {
    console.error('[Rating] Error fetching user ratings:', error);
    return { promedio: 0, cantidad: 0, calificaciones: [], distribucion: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
  }
};

/**
 * Recalculate a rider's rating fields in the Deliverys sheet
 * Averages all 'rapidez', 'servicio', 'honestidad' ratings received
 */
export const recalculateUserRatings = async (userId) => {
  try {
    const wholeData = await fetchWholeData(true, false);
    const ratings = wholeData ? resolveSheetData(wholeData, 'Calificaciones') : [];
    const deliveries = wholeData ? resolveSheetData(wholeData, 'Deliverys') : [];

    if (!ratings || ratings.length === 0) return;

    const userRatings = ratings.filter(r => {
      const para = String(getRobustProp(r, 'Para_Usuario') || '').trim().toLowerCase();
      return para === String(userId).trim().toLowerCase();
    });

    if (userRatings.length === 0) return;

    let rapidezSum = 0, rapidezCount = 0;
    let servicioSum = 0, servicioCount = 0;
    let honestidadSum = 0, honestidadCount = 0;

    userRatings.forEach(r => {
      const estrellas = parseInt(String(getRobustProp(r, 'Estrellas') || 5));
      const tipo = String(getRobustProp(r, 'Tipo_Calificacion') || 'general').toLowerCase();

      switch (tipo) {
        case 'rapidez':
          rapidezSum += estrellas;
          rapidezCount++;
          break;
        case 'servicio':
          servicioSum += estrellas;
          servicioCount++;
          break;
        case 'honestidad':
          honestidadSum += estrellas;
          honestidadCount++;
          break;
        default:
          // 'general' counts for all three
          rapidezSum += estrellas;
          rapidezCount++;
          servicioSum += estrellas;
          servicioCount++;
          honestidadSum += estrellas;
          honestidadCount++;
      }
    });

    const newRapidez = rapidezCount > 0 ? Math.round((rapidezSum / rapidezCount) * 10) / 10 : 5.0;
    const newServicio = servicioCount > 0 ? Math.round((servicioSum / servicioCount) * 10) / 10 : 5.0;
    const newHonestidad = honestidadCount > 0 ? Math.round((honestidadSum / honestidadCount) * 10) / 10 : 5.0;

    // Find the rider in the Deliverys sheet
    const rider = deliveries.find(d => {
      const did = String(getRobustProp(d, 'ID_UserType') || getRobustProp(d, 'ID_Delivery') || getRobustProp(d, 'id_delivery') || '').trim().toLowerCase();
      return did === String(userId).trim().toLowerCase();
    });

    if (rider) {
      const fullData = {};
      Object.keys(rider).forEach(k => { fullData[k] = rider[k]; });
      fullData.id_delivery = userId;
      fullData.rapidez = newRapidez;
      fullData.servicio = newServicio;
      fullData.honestidad = newHonestidad;
      await updateDelivery(fullData);
      console.log(`[Rating] Ratings actualizados para ${userId}: rapidez=${newRapidez}, servicio=${newServicio}, honestidad=${newHonestidad}`);
    }
  } catch (error) {
    console.error('[Rating] Error recalculando ratings:', error);
  }
};

/**
 * Calculate a trust score combining multiple factors
 * @param {Object} params
 * @param {number} params.promedio - Average rating
 * @param {number} params.cantidad - Number of ratings
 * @param {number} params.pedidosCompletados - Total completed orders
 * @param {number} params.tasaAceptacion - 0-100 percentage
 * @returns {Object} { score, nivel, color }
 */
export const calculateTrustScore = ({ promedio = 0, cantidad = 0, pedidosCompletados = 0, tasaAceptacion = 100 }) => {
  // Weight: 50% avg rating, 25% volume, 25% acceptance rate
  const ratingScore = (promedio / 5) * 50;
  const volumeScore = Math.min(pedidosCompletados / 500, 1) * 25;
  const acceptanceScore = (tasaAceptacion / 100) * 25;
  const totalScore = Math.round(ratingScore + volumeScore + acceptanceScore);

  let nivel, color;
  if (totalScore >= 90) { nivel = 'Leyenda'; color = '#FFD700'; }
  else if (totalScore >= 75) { nivel = 'Elite'; color = '#E63946'; }
  else if (totalScore >= 60) { nivel = 'Experto'; color = '#457B9D'; }
  else if (totalScore >= 40) { nivel = 'Confiable'; color = '#2A9D8F'; }
  else { nivel = 'Novato'; color = '#999'; }

  return { score: totalScore, nivel, color };
};
