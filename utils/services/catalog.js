import { CONFIG } from '../../constants/Config';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ref, uploadString, getDownloadURL } from 'firebase/storage';
import { doc, setDoc, collection, getDocs, writeBatch } from 'firebase/firestore';
import { storage, db, auth } from '../../config/firebaseConfig';
import { apiCache, fetchWithTimeout, gasPost, fetchWholeData, fetchSheetRows, resolveSheetData, getRobustProp, getProxyImage, productsEqual, getNextId } from '../apiCore';

/**
 * Map product data to UI model
 */
export const mapProductData = (item) => {
  const price = parseFloat(getRobustProp(item, 'Precio')) || 0;
  const discount = parseFloat(getRobustProp(item, 'Descuento')) || 0;
  
  return {
    ...item,
    id: getRobustProp(item, 'ID_Producto') || getRobustProp(item, 'ID') || Math.random().toString(),
    nombre: getRobustProp(item, 'Nombre') || 'Producto sin nombre',
    precio: price,
    descripcion: getRobustProp(item, 'Descripcion') || '',
    imagen: getProxyImage(getRobustProp(item, 'Imagen')),
    categoria: getRobustProp(item, 'Categoria') || 'General',
    subcategoria: getRobustProp(item, 'Subcategoria') || '',
    rating: parseFloat(getRobustProp(item, 'Rating')) || 5,
    agotado: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'Agotado') || getRobustProp(item, 'agotado') || '').toLowerCase().trim()),
    isAvailable: !['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'Agotado') || getRobustProp(item, 'agotado') || '').toLowerCase().trim()),
    enOferta: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'enOferta') || getRobustProp(item, 'En_Oferta') || '').toLowerCase().trim()),
    descuento: discount,
    discountPrice: discount > 0 ? price * (1 - discount / 100) : price,
    masVendido: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'masVendido') || getRobustProp(item, 'Mas_Vendidos') || '').toLowerCase().trim()),
    delaCasa: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'delaCasa') || getRobustProp(item, 'De_La_Casa') || '').toLowerCase().trim()),
    isPreOrder: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'pre_orden?') || getRobustProp(item, 'tipo_orden') || getRobustProp(item, 'isPreOrder') || '').toLowerCase().trim()),
    // Edicion especial/limitada del dia: bandera de DATOS (columna del
    // servidor). Encenderla/apagarla es editar el dato, cero recompilar.
    edicionEspecial: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'Edicion_Especial') || getRobustProp(item, 'edicion_especial') || getRobustProp(item, 'EdicionEspecial') || '').toLowerCase().trim()),
    recomendado: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(item, 'recomendado') || getRobustProp(item, 'Recomendado') || '').toLowerCase().trim()),
    isSuggestion: false
  };
};

/**
 * Fetch products from Google Sheets
 */
export const fetchProducts = async (returnCacheImmediately = false, forceRefresh = false) => {
  try {
    const data = await fetchWholeData(forceRefresh, returnCacheImmediately);
    if (!data) return [];
    
    // Obtener productos normales
    const normalProducts = resolveSheetData(data, 'productos') || [];
    const mappedNormal = normalProducts.map(mapProductData);
    
    // Obtener sugerencias
    const suggestedProducts = resolveSheetData(data, 'productos sugeridos') || [];
    const mappedSuggested = suggestedProducts.map(item => ({
      ...mapSuggestedProductData(item),
      isSuggestion: true
    }));
    
    const combined = [...mappedNormal, ...mappedSuggested].map(p => ({
      ...p,
      _fromFirebaseBackup: true // 👈 Se marca para que el Admin sepa que está respaldado
    }));

    // 🔥 Backup completo a Firestore SOLO si el catálogo cambió realmente.
    // Antes se disparaba en CADA lectura, escribiendo todos los productos en
    // lotes de 450 (commit de Firestore por lote). Con el autosync de 60s eso
    // era tráfico constante que competía con el guardado del usuario.
    // Ahora comparamos contra el catálogo en caché y solo respaldamos si difiere.
    const previousCount = apiCache.products?.data?.length ?? -1;
    const contentChanged = !productsEqual(apiCache.products?.data, combined);

    apiCache.products = { data: combined, timestamp: Date.now() };

    // El servidor manda (R13): el respaldo de Firestore solo entra si
    // el catalogo vino VACIO de verdad. Antes tapaba precios frescos
    // (150 viejo tapaba el 250 del servidor al fallar un fetch).
    if (combined.length === 0) {
      const restored = await restoreProductsFromFirestore();
      if (restored && restored.length > 0) {
        apiCache.products = { data: restored, timestamp: Date.now() };
        return restored;
      }
    }
    // NUNCA Firestore por encima de datos del servidor: si hay
    // catalogo (aunque sea corto), manda el servidor.

    if (!returnCacheImmediately && combined.length > 0 && contentChanged) {
      console.log(`[🔥 BACKUP FULL] Catálogo cambió (${previousCount} → ${combined.length}). Respaldando ${combined.length} productos...`);
      backupProductsToFirestore(combined).catch(err => console.warn('[🔥 BACKUP FULL] Falló backup en background:', err));
    }

    return combined;
  } catch (error) {
    console.log('[API] Sheets sin respuesta, usando caché/Firestore:', error?.message || error);
    // Sin red: primero la ultima copia buena EN MEMORIA de esta sesion
    // (ya validada contra el servidor al llegar); Firestore solo si
    // no hay nada en memoria. Nunca al reves.
    if (apiCache.products && apiCache.products.data && apiCache.products.data.length > 0) {
      console.log('🔄 Recuperando productos desde caché local debido a error.');
      return apiCache.products.data;
    }
    const restored = await restoreProductsFromFirestore().catch(() => []);
    if (restored && restored.length > 0) {
      apiCache.products = { data: restored, timestamp: Date.now() };
      return restored;
    }
    
    return [];
  }
};

/**
 * Fetch suggested products from its specific sheet
 */
export const fetchSuggestedProducts = async (forceRefresh = false) => {
  try {
    const data = await fetchWholeData(forceRefresh, false);
    if (!data) return [];
    const suggested = resolveSheetData(data, 'productos sugeridos');
    return (suggested || []).map(mapSuggestedProductData);
  } catch (error) {
    console.log('[API] Sugeridos sin respuesta:', error.message);
    return [];
  }
};

/**
 * Map suggested product data to UI model
 */
export const mapSuggestedProductData = (item) => {
  return {
    id: getRobustProp(item, 'ID_Sugerido') || Math.random().toString(),
    nombre: getRobustProp(item, 'Nombre') || 'Sugerencia sin nombre',
    precio: parseFloat(getRobustProp(item, 'Precio_sugerido')) || 0,
    descripcion: getRobustProp(item, 'Descripcion') || '',
    imagen: getRobustProp(item, 'Imagen'),
    categoria: getRobustProp(item, 'Categoria') || 'Sugerencia',
    subcategoria: getRobustProp(item, 'Subcategoria') || '',
    suggestedBy: getRobustProp(item, 'Sugerido_por') || 'Anónimo',
    likes: parseInt(getRobustProp(item, 'like')) || 0,
    dislikes: parseInt(getRobustProp(item, 'dislike')) || 0,
    isSuggestion: true,
    isPreOrder: false,
    isAvailable: true 
  };
};

/**
 * Vote for a suggested product
 */
export const voteSuggestion = async (id, type, currentCount) => {
  try {
    const payload = {
      action: 'UPSERT',
      sheet: 'productos sugeridos',
      idField: 'ID_Sugerido',
      data: {
        'ID_Sugerido': id,
        [type === 'like' ? 'like' : 'dislike']: currentCount + 1
      }
    };
    
    return await gasPost(payload);

  } catch (error) {
    console.error('Error voting:', error);
    return { success: false };
  }
};

/**
 * Fetch business information
 */
export const fetchBusinessInfo = async () => {
  try {
    const data = await fetchWholeData(false, false);
    if (!data) {
      return {
        name: '',
        phone: '',
        email: '',
        address: '',
        logo: null, appLink: null, closed: false,
        currencies: ['DOP'],
        deliveryCostPerKm: 50, expressPerKm: 30,
        paymentMethods: [],
        paymentNotes: {}, generalPaymentNote: ''
      };
    }
    
    // 'Principal' no es tabla nucleo de Supabase: el merge de Google
    // llega despues de la primera lectura. Se pide directo SIEMPRE
    // (una fila) para que el horario, los textos y los metodos de pago
    // nunca se muestren con valores viejos o de fabrica; si Google no
    // responde, se usa la copia del fetch general.
    let info = [];
    try {
      const rows = await fetchSheetRows('Principal');
      if (Array.isArray(rows) && rows.length > 0) info = rows;
    } catch (e) {
      console.warn('[API] Principal directo sin respuesta:', e?.message || e);
    }
    if (!info || info.length === 0) info = resolveSheetData(data, 'Principal') || [];
    if (!info || info.length === 0) info = resolveSheetData(data, 'inicio') || [];

    // Nuevas hojas específicas para pagos
    const mP = resolveSheetData(data, 'Metodos_pagos').length > 0 ? resolveSheetData(data, 'Metodos_pagos') : (resolveSheetData(data, 'Metodo_pago') || []);
    const tD = resolveSheetData(data, 'Transferencias_detalles') || [];
    
    if (info.length > 0) {
      // Tomamos la ÚLTIMA fila válida para asegurar que se lee la configuración más reciente
      const validRows = info.filter(row => 
        getRobustProp(row, 'NombreLocal') || 
        getRobustProp(row, 'nombrelocal')
      );
      const b = validRows.length > 0 ? validRows[validRows.length - 1] : info[0];

      return {
        ...b,
        // R12: textos visibles del negocio desde el servidor (JSON en
        // TextosNegocio). Las pantallas los leen de aqui; cambiar una
        // letra es editar este dato, nunca recompilar.
        texts: (() => {
          try { return JSON.parse(getRobustProp(b, 'TextosNegocio') || '{}'); }
          catch (e) { return {}; }
        })(),
        name:    getRobustProp(b, 'NombreLocal') || '',
        phone:   getRobustProp(b, 'TelefonoLocal') || '809-000-0000',
        email:   getRobustProp(b, 'EmailLocal') || '',
        address: getRobustProp(b, 'DireccionLocal') || '',
        logo:    getRobustProp(b, 'Logo') || null,
        appLink: getRobustProp(b, 'Link App') || null,
        closed:  (['true', 'si', 'sí', '1', 'yes', 'true'].includes(String(getRobustProp(b, 'Cerrado?') || getRobustProp(b, 'cerrado?') || '').toLowerCase().trim()) || getRobustProp(b, 'Cerrado?') === true),
        // Horario del local (dato del servidor, JSON en Horario).
        // Se evalua en cada sync: manda el horario salvo override manual.
        horario: (() => {
          try { return JSON.parse(getRobustProp(b, 'Horario') || '{}'); } catch (e) { return {}; }
        })(),
        aperturaManual: ['true', 'si', 'sí', '1', 'yes'].includes(String(getRobustProp(b, 'AperturaManual') || '').toLowerCase().trim()) || getRobustProp(b, 'AperturaManual') === true,
        // Nuevos campos de configuración
        currencies: (getRobustProp(b, 'Monedas') || 'DOP').split(',').map(s => s.trim()),
        deliveryCostPerKm: parseFloat(getRobustProp(b, 'CostoEnvioBase')) || 50,
        expressPerKm: parseFloat(getRobustProp(b, 'CostoEnvioExpress')) || 30,
        deliveryMaxRadius: parseFloat(getRobustProp(b, 'RadioEntregaMax')) || 15, // km
        location: (getRobustProp(b, 'LatitudLocal') && getRobustProp(b, 'LongitudLocal')) ? {
          latitude: parseFloat(String(getRobustProp(b, 'LatitudLocal')).replace("'", "")),
          longitude: parseFloat(String(getRobustProp(b, 'LongitudLocal')).replace("'", "")),
          address: getRobustProp(b, 'DireccionLocal')
        } : null,
        paymentMethods: (() => {
          const raw = (getRobustProp(b, 'MetodosPago') || 'Efectivo, Tarjeta').split(',').map(s => s.trim());
          const normalized = raw.map(m => m.toLowerCase().includes('transf') ? 'Transferencia' : m);
          return [...new Set(normalized)]; // deduplicate
        })(),
        paymentMethodsDetailed: mP,
        transferDetails: tD,
        paymentNotes: (() => {
          try {
            return JSON.parse(getRobustProp(b, 'NotasMetodosPago') || '{}');
          } catch(e) {
            return {};
          }
        })(),
        generalPaymentNote: getRobustProp(b, 'NotaGeneralPago') || '',
        // Impuestos configurables
        taxName: getRobustProp(b, 'NombreImpuesto') || 'ITBIS',
        taxRate: parseFloat(getRobustProp(b, 'PorcentajeImpuesto') || '18'),
        taxEnabled: String(getRobustProp(b, 'ImpuestoHabilitado') || 'true').toLowerCase() === 'true',
        taxInclusive: String(getRobustProp(b, 'ImpuestoIncluido') || 'false').toLowerCase() === 'true',
        // Tasas de cambio del servidor (JSON en TasasCambio): ningun
        // valor anclado en el aparato manda sobre este dato.
        exchangeRates: (() => { try { return JSON.parse(getRobustProp(b, 'TasasCambio') || '{}'); } catch (e) { return {}; } })(),
      };
    }
    
    // Fallback completo para evitar undefined
    return {
      name: '',
      phone: '',
      email: '',
      address: '',
      logo: null,
      appLink: null,
      closed: false,
      currencies: ['DOP'],
      deliveryCostPerKm: 50,
      expressPerKm: 30,
      paymentMethods: [],
      paymentNotes: {},
      generalPaymentNote: '',
      taxName: 'ITBIS',
      taxRate: 18,
      taxEnabled: true,
      taxInclusive: false
    };
  } catch (error) {
    console.warn('[API] Info del negocio sin respuesta (se usa caché):', error?.message || error);
    return {
      name: '',
      closed: false,
      paymentMethods: []
    };
  }
};

export const saveBusinessInfo = async (info) => {
  try {
    const payload = {
      action: "UPSERT",
      sheet: "Principal",
      idField: "NombreLocal", 
      data: {
        'NombreLocal': info.name,
        'TelefonoLocal': info.phone,
        'EmailLocal': info.email,
        'DireccionLocal': info.address,
        'LatitudLocal': info.location?.latitude ? `'${info.location.latitude}` : '',
        'LongitudLocal': info.location?.longitude ? `'${info.location.longitude}` : '',
        'Cerrado?': info.closed ? 'TRUE' : 'FALSE',
        'Horario': (typeof info.horario === 'string' ? info.horario : JSON.stringify(info.horario || {})),
        'AperturaManual': info.aperturaManual ? 'TRUE' : 'FALSE',
        'CostoEnvioBase': info.deliveryCostPerKm,
        'CostoEnvioExpress': info.expressPerKm,
        'Monedas': (info.currencies || []).join(', '),
        'MetodosPago': [...new Set((info.paymentMethods || []).map(m => m.toLowerCase().includes('transf') ? 'Transferencia' : m))].join(', '),
        'NotasMetodosPago': JSON.stringify(info.paymentNotes || {}),
        'NotaGeneralPago': info.generalPaymentNote || '',
        // R12: los textos visibles del negocio viven en esta columna;
        // sin escribirla aqui, lo editado en la app nunca persiste.
        'TextosNegocio': JSON.stringify(info.texts || {}),
        'TasasCambio': info.exchangeRates !== undefined ? JSON.stringify(info.exchangeRates || {}) : undefined,
        'NombreImpuesto': info.taxName || 'ITBIS',
        'PorcentajeImpuesto': String(info.taxRate ?? 18),
        'ImpuestoHabilitado': info.taxEnabled !== false ? 'TRUE' : 'FALSE',
        'ImpuestoIncluido': info.taxInclusive ? 'TRUE' : 'FALSE'
      }
    };

    return await gasPost(payload);
  } catch (error) {
    console.error('Error saving business info:', error);
    return { success: false, error: error.message };
  }
};

export const savePaymentMethod = async (methodData) => {
  try {
    const payload = {
      action: "UPSERT",
      sheet: "Metodos_pagos",
      idField: "Metodo Pago",
      data: {
        'ID_BD': methodData.ID_BD || `DB-${Date.now()}`,
        'Metodo Pago': methodData.name || methodData['Metodo Pago'],
        'Tipo Entrega': methodData.deliveryType || methodData['Tipo Entrega'] || ''
      }
    };
    return await gasPost(payload);
  } catch (error) {
    return { success: false, error: error.message };
  }
};

export const saveTransferDetail = async (transferData) => {
  try {
    const payload = {
      action: "UPSERT",
      sheet: "Transferencias_detalles",
      idField: "Id_transf",
      data: {
        'Id_transf': transferData.Id_transf || `TRNF-${Date.now()}`,
        'Banco': transferData.Banco,
        'No_Cuenta': transferData.No_Cuenta,
        'Titular': transferData.Titular,
        'Disponible?': transferData['Disponible?'] || 'TRUE'
      }
    };
    return await gasPost(payload);
  } catch (error) {
    return { success: false, error: error.message };
  }
};

export const deleteTransferDetail = async (transferId) => {
  try {
    const payload = {
      action: "DELETE",
      sheet: "Transferencias_detalles",
      idField: "Id_transf",
      data: {
        'Id_transf': transferId
      }
    };
    return await gasPost(payload);
  } catch (error) {
    return { success: false, error: error.message };
  }
};

export const uploadVoucherImage = async (base64Data, orderId) => {
  try {
    const fileName = `voucher_${orderId}_${Date.now()}.jpg`;
    console.log('[API] Intentando subir comprobante a Google Drive...');
    const response = await gasPost({
      action: "UPLOAD_IMAGE",
      base64Data: base64Data,
      fileName: fileName
    });
    if (response && response.success && response.url) {
      console.log('[API] Comprobante subido exitosamente a Google Drive:', response.url);
      return response.url;
    }
    console.warn('[API] Falló subida a Google Drive, intentando Firebase Storage...');
  } catch (err) {
    console.warn('[API] Error subiendo a Google Drive, intentando Firebase Storage:', err);
  }

  try {
    const cleanBase64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
    const fileName = `vouchers/${orderId}_${Date.now()}.jpg`;
    const storageRef = ref(storage, fileName);
    await uploadString(storageRef, cleanBase64, 'base64');
    const downloadURL = await getDownloadURL(storageRef);
    return downloadURL;
  } catch (error) {
    console.error('Error uploading to Firebase Storage:', error);
    return null;
  }
};

export const uploadProfileImage = async (base64Data, email) => {
  // Foto de perfil como DATO del servidor: la URL queda en la fila del
  // usuario (Foto_URL) y la app solo la muestra. Cambiarla nunca
  // requiere recompilar (R9).
  try {
    const cleanBase64 = String(base64Data || '').replace(/^data:image\/\w+;base64,/, '');
    if (!cleanBase64) return null;
    const safe = String(email || 'user').replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileName = `profile-photos/${safe}_${Date.now()}.jpg`;
    const storageRef = ref(storage, fileName);
    await uploadString(storageRef, cleanBase64, 'base64');
    return await getDownloadURL(storageRef);
  } catch (error) {
    console.error('Error uploading profile image:', error);
    return null;
  }
};

export const uploadProductImage = async (base64Data, productId) => {
  console.log(`[UPLOAD DEBUG] Iniciando uploadProductImage para producto: ${productId}. Longitud: ${base64Data?.length || 0}`);
  
  // 🚫 SE DESHABILITÓ LA SUBIDA A GOOGLE DRIVE PORQUE SUS ENLACES YA NO SIRVEN PARA MOSTRAR IMÁGENES.
  // 🚀 FORZANDO SUBIDA DIRECTA A FIREBASE STORAGE.

  try {
    console.log(`[UPLOAD DEBUG] Iniciando proceso de Firebase Storage...`);
    // Ruta única por subida: si la foto cambia, la URL también cambia y la
    // caché de imágenes (memory-disk) no puede servir la foto anterior.
    const storageRef = ref(storage, `products/${productId}_${Date.now()}.jpg`);
    const cleanBase64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
    console.log(`[UPLOAD DEBUG] Datos limpios listos. Tamaño: ${cleanBase64.length}. Subiendo a Firebase...`);
    
    await uploadString(storageRef, cleanBase64, 'base64');
    console.log(`[UPLOAD DEBUG] Subida (uploadString) completada con éxito. Solicitando URL pública...`);
    
    const downloadURL = await getDownloadURL(storageRef);
    console.log(`[UPLOAD DEBUG] ¡ÉXITO! URL obtenida de Firebase:`, downloadURL);
    return downloadURL;
  } catch (error) {
    console.error('❌ [UPLOAD ERROR CRÍTICO] Error subiendo imagen de producto a Firebase:', error);
    if (error.code) console.error('Código de Error Firebase:', error.code);
    if (error.message) console.error('Mensaje de Error:', error.message);
    if (error.customData) console.error('Datos adicionales:', error.customData);
    console.error('Objeto de error completo:', JSON.stringify(error, Object.getOwnPropertyNames(error)));
    return null;
  }
};

export const saveTransferRecord = async (transferData) => {
  try {
    const payload = {
      action: "ADD",
      sheet: "Transferencias",
      data: {
        'Id_tranf': `TRF-${Date.now()}`,
        'Id_transfd': transferData.bankId || '',
        'ID_Pedido': transferData.orderId,
        'Banco': transferData.banco,
        'No_Cuenta': transferData.cuenta,
        'Titular': transferData.titular,
        'Total': transferData.total,
        'fecha': new Date().toISOString(),
        'Pagado?': 'NO',
        'Imag_voucher': transferData.voucherImage || '',
        'Continuar?': 'NO',
        // R2: la espera de verificacion se marca EN el registro de la
        // transferencia; sin verificacion del propietario el pedido
        // nunca se formaliza (sin codigo PED ni "Pedido Exitoso").
        'Estado_Verif': 'esperando',
        'Email_Cliente': transferData.email || '',
        'ID_Usuario': transferData.userId || '',
        'ID_Rider': transferData.riderId || '',
      }
    };
    return await gasPost(payload);
  } catch (error) {
    console.error('Error saving transfer record:', error);
    return { success: false, error: error.message };
  }
};

/**
 * R2: el propietario verifica (o rechaza) una transferencia en espera.
 * El servidor GAS marca Pagado?/Continuar?/Estado_Verif y SOLO entonces
 * formaliza: acuña el codigo PED, crea el pedido Pendiente visible y
 * notifica al cliente. Sin esa llamada el pedido jamas se confirma.
 */
export const verifyTransfer = async (orderId, approved = true, verifierEmail = '') => {
  // El servidor manda (R2): la decision y la escritura ocurren en la
  // Edge Function verify-transfer (valida rol Owner/Admin, formaliza
  // en ambas fuentes y marca la transferencia). La app solo muestra
  // el resultado que el servidor confirma; sin token no se verifica.
  try {
    const firebaseToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!firebaseToken) return { success: false, message: 'Sin sesión activa para verificar' };
    const res = await fetchWithTimeout(`${CONFIG.SUPABASE_URL}/functions/v1/verify-transfer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: CONFIG.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${CONFIG.SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ firebase_token: firebaseToken, orderId, approved: !!approved }),
    }, 60000);
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.success) {
      return { success: false, message: j?.error || `El servidor respondio HTTP ${res.status}` };
    }
    return j;
  } catch (e) {
    return { success: false, message: e?.message || 'Error de red al verificar' };
  }
};

/**
 * Transferencias en espera de verificacion del propietario (R2).
 * Lee la hoja Transferencias tal cual la dejo saveTransferRecord:
 * solo las que siguen en Estado_Verif = 'esperando' (o sin resolver).
 */
export const fetchPendingTransfers = async () => {
  try {
    const { fetchSheetRows } = await import('../apiCore');
    const rows = await fetchSheetRows('Transferencias');
    // Estado real en el servidor: ¿ya hay formal para esta transferencia
    // y ¿existe la propuesta con items? La pantalla solo muestra los
    // botones que el servidor aceptaria (la app es monitor, no decide).
    let pedidosRows = [];
    try { pedidosRows = await fetchSheetRows('pedidos'); } catch (e) {}
    const formalByOrder = new Map();
    const propIds = new Set();
    for (const p of (pedidosRows || [])) {
      const pid = String(getRobustProp(p, 'ID_Pedido') || '').split('.')[0].trim();
      const pord = String(getRobustProp(p, 'ID_Orden') || '').split('.')[0].trim();
      if (pid) propIds.add(pid);
      if (/^PED/i.test(pid)) {
        formalByOrder.set(pid, pid);
        if (pord) formalByOrder.set(pord, pid);
      }
    }
    return (rows || []).filter(r => {
      const ev = String(r.Estado_Verif || r.estado_verif || '').toLowerCase().trim();
      const pagado = String(r['Pagado?'] || r.pagado || '').toUpperCase().trim();
      // Ya resueltas (aprobadas o rechazadas) NUNCA vuelven a la lista
      // de pendientes: antes RECHAZADO contaba como pendiente porque
      // el filtro solo excluia Pagado?=SI y dejaba basura de meses.
      const terminal = ['SI', 'RECHAZADO'].includes(pagado) ||
        ['aprobado', 'rechazado', 'completado', 'verificado'].includes(ev);
      if (terminal) return false;
      return ev === 'esperando' || !ev;
    }).map(r => {
      const orderId = String(r.ID_Pedido || r.id_pedido || '').split('.')[0].trim();
      const yaFormalizado = formalByOrder.get(orderId) || null;
      return {
        idTransferencia: String(r.Id_tranf || r.id_tranf || ''),
        orderId,
        banco: String(r.Banco || r.banco || ''),
        cuenta: String(r.No_Cuenta || r.no_cuenta || ''),
        titular: String(r.Titular || r.titular || ''),
        total: parseFloat(r.Total || r.total) || 0,
        voucher: String(r.Imag_voucher || r.imag_voucher || ''),
        fecha: String(r.fecha || r.Fecha || ''),
        emailCliente: String(r.Email_Cliente || r.email_cliente || r.Email || r.email || ''),
        yaFormalizado,
        sinPropuesta: !yaFormalizado && !propIds.has(orderId),
      };
    });
  } catch (e) {
    console.warn('[API] fetchPendingTransfers fallo:', e?.message || e);
    return [];
  }
};

/**
 * Actualizar un producto en la hoja de Google Sheets.
 * @param {Object} productData - Los datos completos del producto a actualizar.
 */
export const updateProduct = async (productData) => {
  try {
    const isSuggestion = productData.isSuggestion;
    const isNew = !productData.id || String(productData.id).trim() === '';

    let payload;

    if (isSuggestion) {
      // 📝 Mapeo para la hoja de "productos sugeridos"
      let finalSgrId = productData.id || '';
      if (!finalSgrId) {
        finalSgrId = await getNextId('productos sugeridos', 'SGR');
      }
      payload = {
        action: isNew ? 'ADD' : 'UPSERT',
        sheet: 'productos sugeridos',
        ...(isNew ? {} : { idField: 'ID_Sugerido' }),
        data: {
          'ID_Sugerido': finalSgrId,
          'Nombre': productData.nombre || productData.name || '',
          'Descripcion': productData.descripcion || productData.description || '',
          'Categoria': productData.categoria || productData.category || '',
          'Subcategoria': productData.subcategoria || productData.subcategory || '',
          'Imagen': productData.imagen || productData.image || '',
          'Precio_sugerido': productData.precio || productData.price || 0,
          'Sugerido_por': productData.suggestedBy || 'Usuario',
          'like': productData.likes || 0,
          'dislike': productData.dislikes || 0,
        }
      };
    } else {
      // 📦 Mapeo para la hoja principal "productos"
      let finalProdId = productData.id || '';
      if (!finalProdId) {
        finalProdId = await getNextId('productos', 'PRD');
      }

      // 🔧 Google Sheets guarda id_producto como número puro (ej: 72).
      // Si el ID tiene un prefijo de texto (ej: "PRD72"), lo extraemos para que el UPSERT encuentre la fila correcta y no duplique.
      const numericId = String(finalProdId).replace(/[^0-9]/g, '');
      const idForSheet = numericId ? Number(numericId) : finalProdId;
      console.log(`[API] ID original: "${finalProdId}" → ID para Sheets: ${idForSheet}`);

      payload = {
        action: isNew ? 'ADD' : 'UPSERT',
        sheet: 'productos',
        ...(isNew ? {} : { idField: 'id_producto' }),
        data: {
          'id_producto': idForSheet,
          'nombre': productData.nombre || productData.name || '',
          'descripcion': productData.descripcion || productData.description || '',
          'precio': productData.precio || productData.price || 0,
          'descuento': productData.descuento || 0,
          'categoria': productData.categoria || productData.category || '',
          'subcategoria': productData.subcategoria || productData.subcategory || '',
          'imagen': productData.imagen || productData.image || '',
          'agotado': productData.agotado || false,
          'enOferta': productData.enOferta || false,
          'recomendado': productData.recomendado || productData.isSuggestion || false,
          'pre_orden?': productData.isPreOrder || false,
          'tipo_orden': productData.isPreOrder || false,
          'Edicion_Especial': productData.edicionEspecial || false,
          'masVendido': productData.masVendido || false,
          'delaCasa': productData.delaCasa || false,
        }
      };
    }

    console.log(`[API] Guardando en "${payload.sheet}" (id=${productData.id || 'NUEVO'})`, payload);

    const payloadStr = JSON.stringify(payload);
    console.log(`[API UPSERT/ADD] Enviando a Sheets: Acción=${payload.action}, ID=${isSuggestion ? payload.data.ID_Sugerido : payload.data.id_producto}, URL de imagen: ${payload.data.imagen?.substring(0, 50)}`);

    const response = await fetchWithTimeout(CONFIG.GAS_API_URL, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: payloadStr
    });
    const result = await response.json();
    console.log(`[API RESPONSE] Resultado de Sheets:`, result);

    // 🔥 Respaldar en Firestore en segundo plano (fire-and-forget)
    if (!isSuggestion) {
      backupSingleProductToFirestore({ ...payload.data, id: payload.data.id_producto })
        .catch(err => console.warn('[🔥 BACKUP] Falló backup individual:', err));
    }

    return result;
  } catch (error) {
    console.error('Error updating product:', error);
    // 🚨 Timeout = respuesta ambigua. Puede que Sheets SÍ haya escrito antes de
    // que cortáramos la conexión. El ProductEditorScreen trata un timeout como
    // "no guardado" y el usuario podría crear duplicados al reintentar.
    return {
      success: false,
      error: error.message,
      isTimeout: !!error.isTimeout,
    };
  }
};

/**
 * 🗑️ Eliminar un producto de Google Sheets y limpiar la caché local.
 */
export const deleteProduct = async (productId) => {
  try {
    if (!productId) return { success: false, error: 'ID de producto no válido' };

    // Extraer número puro del ID (ej: "PRD72" → 72)
    const numericId = String(productId).replace(/[^0-9]/g, '');
    const idForSheet = numericId ? Number(numericId) : productId;

    console.log(`[API] 🗑️ Eliminando producto ID original: "${productId}" → ID en Sheets: ${idForSheet}`);

    const payload = {
      action: 'DELETE',
      sheet: 'productos',
      idField: 'id_producto',
      data: {
        'id_producto': idForSheet,
      }
    };

    const response = await fetch(CONFIG.GAS_API_URL, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    console.log('[API] 🗑️ Resultado de eliminación en Sheets:', result);

    if (result?.success) {
      // Limpiar caché de productos de AppContext
      await AsyncStorage.removeItem('@dsicario_products_cache');
      // Resetear timestamp del caché en memoria para forzar refresh
      apiCache.products = { data: [], timestamp: 0 };
      apiCache.allData = { data: null, timestamp: 0 };
      console.log('🧹 [CACHE] Caché de productos limpiada tras eliminación.');
    }

    return result;
  } catch (error) {
    console.error('❌ Error eliminando producto:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Cambio rápido de disponibilidad de un producto (agotado ↔ disponible).
 * Solo envía el campo `agotado` para que sea muy rápido.
 */
export const toggleProductStock = async (productId, currentAgotado) => {
  try {
    const payload = {
      action: 'UPSERT',
      sheet: 'productos',
      idField: 'ID_Producto',
      data: {
        'ID_Producto': productId,
        'agotado': !currentAgotado,
      }
    };
    console.log(`[API] Toggle stock: ${productId} → ${!currentAgotado ? 'AGOTADO' : 'DISPONIBLE'}`);
    const response = await fetch(CONFIG.GAS_API_URL, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    return await response.json();
  } catch (error) {
    console.error('Error toggling stock:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Respalda TODOS los productos en Firestore como backup de Google Sheets.
 * Se ejecuta automáticamente al cargar productos de Sheets exitosamente.
 * Usa writeBatch para eficiencia (max 500 docs por batch).
 */
export const backupProductsToFirestore = async (products = []) => {
  try {
    if (!products || products.length === 0) {
      console.log('[🔥 BACKUP] No hay productos para respaldar.');
      return { success: false, reason: 'empty' };
    }

    console.log(`[🔥 BACKUP] Respaldando ${products.length} productos en Firestore...`);
    
    // Firestore writeBatch tiene un límite de 500 operaciones por batch
    const BATCH_SIZE = 450;
    let totalWritten = 0;

    for (let i = 0; i < products.length; i += BATCH_SIZE) {
      const chunk = products.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);

      chunk.forEach(product => {
        const productId = String(product.id || product.ID_Producto || `unknown_${Math.random()}`).trim();
        if (!productId || productId.startsWith('unknown_')) return;

        const docRef = doc(db, 'productos_backup', productId);
        batch.set(docRef, {
          ...product,
          _backupTimestamp: new Date().toISOString(),
          _source: 'google_sheets'
        });
      });

      await batch.commit();
      totalWritten += chunk.length;
    }

    // Guardar timestamp del último backup exitoso
    const metaRef = doc(db, 'app_config', 'backup_meta');
    await setDoc(metaRef, {
      lastProductBackup: new Date().toISOString(),
      totalProducts: products.length,
      status: 'success'
    }, { merge: true });

    console.log(`[🔥 BACKUP] ✅ ${totalWritten} productos respaldados exitosamente en Firestore.`);
    return { success: true, count: totalWritten };
  } catch (error) {
    console.error('[🔥 BACKUP] ❌ Error respaldando productos en Firestore:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Respalda UN SOLO producto en Firestore (se llama al crear/editar un producto).
 */
export const backupSingleProductToFirestore = async (productData) => {
  try {
    const productId = String(productData.id || productData.ID_Producto || '').trim();
    if (!productId) {
      console.warn('[🔥 BACKUP] Producto sin ID, no se puede respaldar.');
      return { success: false };
    }

    const docRef = doc(db, 'productos_backup', productId);
    await setDoc(docRef, {
      ...productData,
      _backupTimestamp: new Date().toISOString(),
      _source: 'google_sheets'
    }, { merge: true });

    console.log(`[🔥 BACKUP] ✅ Producto ${productId} respaldado en Firestore.`);
    return { success: true };
  } catch (error) {
    console.error(`[🔥 BACKUP] ❌ Error respaldando producto ${productData.id}:`, error);
    return { success: false, error: error.message };
  }
};

/**
 * Restaura productos desde Firestore cuando Google Sheets no está disponible.
 * Se usa como fallback si fetchProducts falla.
 */
export const restoreProductsFromFirestore = async () => {
  try {
    console.log('[🔥 RESTORE] Intentando restaurar productos desde Firestore...');
    const querySnapshot = await getDocs(collection(db, 'productos_backup'));
    
    if (querySnapshot.empty) {
      console.warn('[🔥 RESTORE] No hay productos respaldados en Firestore.');
      return [];
    }

    const products = [];
    querySnapshot.forEach(docSnap => {
      const data = docSnap.data();
      // Limpiar campos internos de backup
      delete data._backupTimestamp;
      delete data._source;
      
      // Añadir marca de agua para admin
      data._fromFirebaseBackup = true;
      
      products.push(data);
    });

    console.log(`[🔥 RESTORE] ✅ ${products.length} productos restaurados desde Firestore.`);
    return products;
  } catch (error) {
    console.error('[🔥 RESTORE] ❌ Error restaurando desde Firestore:', error);
    return [];
  }
};

// ─── Sistema de Calificaciones / Reputación ──────────────────────────────
