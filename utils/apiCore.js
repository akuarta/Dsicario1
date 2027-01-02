import { CONFIG } from '../constants/Config';
import { collapsePresenceKeys, normPresenceKey } from './presence';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { createClient } from '@supabase/supabase-js';

export // Caché temporal para evitar race-conditions en el monitor de cocina
const pendingUpdates = {};

export const UPDATE_LOCK_MS = 10000; // 10 segundos de bloqueo post-update

export const apiState = { cachedDeliverySheet: 'Deliverys' };

export // --- NUEVO: Caché en memoria para evitar saturar la cuota de Google Sheets ---
const apiCache = {
  users: { data: [], timestamp: 0 },
  kitchenOrders: { data: [], timestamp: 0 }, // timestamp=0 fuerza refresh en cada inicio
  deliveries: { data: [], timestamp: 0 },
  tables: { data: [], timestamp: 0 },
  business: { data: null, timestamp: 0 },
  products: { data: [], timestamp: 0 },
  suggested: { data: [], timestamp: 0 },
  allData: { data: null, timestamp: 0 }
};

export const API_TTL_MS = 45000; // 45 segundos de vida de caché

// Tras una escritura exitosa se invalida la cache completa: la proxima
// lectura va fresca a la red en vez de servir la copia vencida.
let wholeDataInvalidated = false;
export const invalidateWholeDataCache = () => {
  wholeDataInvalidated = true;
  if (apiCache.allData) apiCache.allData.timestamp = 0;
  // Presencia (Online?/Ultima_Conexion): un latido o un cambio en
  // usuarios debe verse al instante, no esperar los 45s de cache.
  if (apiCache.users) apiCache.users.timestamp = 0;
};

// Senal "Inicio ya monto": la pantalla de carga (overlay) no se retira
// hasta que la pantalla principal monta y pinta — nunca negro entre medias.
let _homeReadyFired = false;
let _homeReadyResolve = null;
export const markHomeReady = () => {
  _homeReadyFired = true;
  if (_homeReadyResolve) {
    const resolve = _homeReadyResolve;
    _homeReadyResolve = null;
    resolve();
  }
};
export const whenHomeReady = () =>
  _homeReadyFired ? Promise.resolve() : new Promise((res) => { _homeReadyResolve = res; });

const PERSIST_CACHE_KEY = '@dsicario_persistent_api_data';

/**
 * 🧹 Limpia toda la caché en memoria y en AsyncStorage.
 * Úsala cuando los datos de Sheets cambien externamente (ej: borrar un producto manualmente).
 */
export const clearAllCache = async () => {
  // 1. Resetear caché en memoria
  Object.keys(apiCache).forEach(key => {
    apiCache[key] = { data: Array.isArray(apiCache[key].data) ? [] : null, timestamp: 0 };
  });
  // 2. Borrar caché persistente del teléfono/navegador
  await AsyncStorage.removeItem(PERSIST_CACHE_KEY);
  console.log('🧹 [CACHE] Caché completa limpiada. El próximo fetch traerá datos frescos de Google Sheets.');
};

/**
 * ⏱️ Timeout para las llamadas a Google Apps Script.
 * Los cold starts de GAS llegan a 6-10s y si la ejecución se cuelga el usuario
 * se quedaba mirando el spinner sin límite. 15s es holgado para un POST normal.
 */
const GAS_TIMEOUT_MS = 15000;

export /**
 * fetch con timeout. Lanza un error legible si Apps Script no responde a tiempo.
 */
const fetchWithTimeout = async (url, options = {}, timeoutMs = GAS_TIMEOUT_MS) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error(`El servidor tardó más de ${Math.round(timeoutMs / 1000)}s en responder`);
      timeoutError.isTimeout = true;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * ✅ POST centralizado al GAS API — SIEMPRE usa text/plain para evitar CORS preflight en Web.
 * GAS soporta JSON en body aunque el Content-Type sea text/plain.
 * Sin este header, los browsers envían un preflight OPTIONS que GAS no responde → CORS error.
 */
// ── Transporte Supabase (primario) con respaldo Google ──
// RLS Fase 0 (puente de identidad): la sesion de Supabase se persiste
// en el aparato y sbRequest usa su JWT cuando existe; sin sesion sigue
// mandando la anon key (transicion tolerante hasta la Fase 1). La
// identidad puente la abre la Edge Function firebase-session tras el
// login de Firebase (ver supabase/functions/firebase-session/).
let _supabaseClient = null;
let _sbAccessToken = null;
let _sbTokenReady = null;
const sbStorage = {
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  removeItem: (k) => AsyncStorage.removeItem(k),
};
export const getSupabaseClient = () => {
  if (!_supabaseClient) {
    _supabaseClient = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, storage: sbStorage },
    });
    _sbTokenReady = _supabaseClient.auth.getSession()
      .then(({ data }) => { _sbAccessToken = data?.session?.access_token || null; })
      .catch(() => { _sbAccessToken = null; });
    _supabaseClient.auth.onAuthStateChange((_evt, session) => {
      _sbAccessToken = session?.access_token || null;
    });
  }
  return _supabaseClient;
};

// Puente Firebase -> Supabase: pide a la Edge Function un enlace de
// acceso para la cuenta espejo y lo canjea por sesion local. Nunca
// bloquea el flujo: si algo falla, se sigue con la anon key (Fase 0).
export const syncSupabaseSessionFromFirebase = async (firebaseIdToken) => {
  try {
    if (!firebaseIdToken) return { success: false, skipped: true };
    const client = getSupabaseClient();
    const { data } = await client.auth.getSession();
    if (data?.session?.access_token) return { success: true, reused: true };
    const resp = await fetchWithTimeout(`${CONFIG.SUPABASE_URL}/functions/v1/firebase-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: CONFIG.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${CONFIG.SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ firebase_token: firebaseIdToken }),
    }, 20000);
    const json = await resp.json().catch(() => null);
    const tokenHash = json?.token_hash || json?.hashed_token;
    if (!resp.ok || !tokenHash) {
      console.warn('[SB-BRIDGE] la Edge Function no devolvio sesion:', resp.status, json?.error || '');
      return { success: false };
    }
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });
    if (error) {
      console.warn('[SB-BRIDGE] verifyOtp fallo:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (e) {
    console.warn('[SB-BRIDGE] puente no disponible:', e?.message || e);
    return { success: false, error: e?.message };
  }
};

export const clearSupabaseSession = async () => {
  _sbAccessToken = null;
  try { await getSupabaseClient().auth.signOut(); } catch (e) {}
};

const SUPABASE_CORE_TABLES = {
  'pedidos': 'pedidos',
  'pedido detalle': 'pedido_detalle',
  'almacen': 'almacen',
  'recetas': 'recetas',
  'usuarios': 'usuarios',
  'productos': 'productos',
  'ajustesinventario': 'ajustes_inventario',
  // Archivo de tratos: primario en Supabase (el rider lo lee de ahi);
  // sin esta entrada todo UPSERT caia a GAS sin aplicar y el trato
  // jamas cambiaba de estado en la tabla real.
  'tratos': 'tratos',
};
const sbTableForSheet = (sheet) => SUPABASE_CORE_TABLES[String(sheet || '').toLowerCase().trim()] || null;

const sbSanitizeColumn = (col, used) => {
  let c = String(col).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'col';
  if (/^\d/.test(c)) c = 'c_' + c;
  const base = c;
  let i = 2;
  while (used.has(c)) { c = `${base}_${i}`; i++; }
  used.add(c);
  return c;
};

const sbSanitizeRow = (data) => {
  const used = new Set();
  const out = {};
  Object.keys(data || {}).forEach((k) => { out[sbSanitizeColumn(k, used)] = data[k]; });
  return out;
};

const sbRequest = async (path, opts = {}) => {
  if (_sbTokenReady) { try { await _sbTokenReady; } catch (e) {} }
  // Si el JWT de sesion caduco (pestaña abierta por horas), renovarlo
  // antes de pedir: sin esto Supabase responde 401 y la escritura cae
  // solo a Google, dividiendo el dato (R13).
  if (_sbAccessToken) {
    try {
      const mid = _sbAccessToken.split('.')[1];
      if (mid) {
        const payload = JSON.parse(atob(mid.replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.exp && payload.exp * 1000 < Date.now() + 60000) {
          const { data } = await getSupabaseClient().auth.refreshSession();
          if (data?.session?.access_token) _sbAccessToken = data.session.access_token;
        }
      }
    } catch (e) {}
  }
  const res = await fetchWithTimeout(`${CONFIG.SUPABASE_URL}/rest/v1/${path}`, {
    method: opts.method || 'GET',
    headers: {
      apikey: CONFIG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${_sbAccessToken || CONFIG.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) {}
  if (!res.ok) {
    throw new Error(`Supabase ${res.status}: ${text.slice(0, 200)}`);
  }
  return json;
};

const sbUpsertRow = async (table, row, idCol, idVal) => {
  if (idVal !== undefined && idVal !== null && String(idVal) !== '') {
    const existing = await sbRequest(`${table}?select=${idCol}&${idCol}=eq.${encodeURIComponent(String(idVal))}&limit=1`);
    if (Array.isArray(existing) && existing.length > 0) {
      await sbRequest(`${table}?${idCol}=eq.${encodeURIComponent(String(idVal))}`, {
        method: 'PATCH',
        body: row,
        headers: { Prefer: 'return=minimal' },
      });
      return { success: true, data: [] };
    }
  }
  try {
    const created = await sbRequest(`${table}`, {
      method: 'POST',
      body: row,
      headers: { Prefer: 'return=representation' },
    });
    return { success: true, data: created };
  } catch (e) {
    // Carrera entre aparatos: la fila aparecio despues del chequeo y el
    // indice unico la rechazo (409/23505). Actualizar esa misma fila en
    // vez de duplicar o caer al respaldo (R13: nada duplicado).
    const msg = String(e?.message || '');
    if (/Supabase 409|23505|duplicate key/i.test(msg) && idVal !== undefined && idVal !== null && String(idVal) !== '') {
      const patched = await sbRequest(`${table}?${idCol}=eq.${encodeURIComponent(String(idVal))}`, {
        method: 'PATCH',
        body: row,
        headers: { Prefer: 'return=representation' },
      });
      return { success: true, data: patched, deduped: true };
    }
    throw e;
  }
};

const sbExecuteAction = async (table, payload, action) => {
  const data = payload.data || {};
  const idFieldRaw = payload.idField || 'ID_Pedido';
  const usedCols = new Set();
  const idCol = sbSanitizeColumn(idFieldRaw, usedCols);
  const idVal = data[payload.idField] ?? data[idCol] ?? data['ID_Pedido'] ?? data['id_pedido'] ?? data.id ?? data.ID ?? payload.idValue;

  if (action === 'DELETE_MANY') {
    const ids = ((data && data.ids) || payload.ids || []).map((x) => String(x).split('.')[0].trim()).filter(Boolean);
    if (!ids.length) return { success: true, deleted: 0 };
    await sbRequest(`${table}?${idCol}=in.(${ids.map((x) => encodeURIComponent(x)).join(',')})`, { method: 'DELETE' });
    return { success: true, deleted: ids.length };
  }

  if (action === 'DELETE') {
    if (idVal === undefined || idVal === null || String(idVal) === '') {
      return { success: true, deleted: 0 };
    }
    await sbRequest(`${table}?${idCol}=eq.${encodeURIComponent(String(idVal).split('.')[0].trim())}`, { method: 'DELETE' });
    return { success: true, deleted: 1 };
  }

  const row = sbSanitizeRow(data);
  const run = async () => {
    if (action === 'UPDATE') {
      const patched = await sbRequest(`${table}?${idCol}=eq.${encodeURIComponent(String(idVal))}`, {
        method: 'PATCH',
        body: row,
        headers: { Prefer: 'return=representation' },
      });
      if (Array.isArray(patched) && patched.length > 0) return { success: true, data: patched };
    }

    // ADD de detalle = una fila por linea (nunca sobrescribir la anterior).
    if (action === 'ADD' && table === 'pedido_detalle') {
      const created = await sbRequest(`${table}`, {
        method: 'POST',
        body: row,
        headers: { Prefer: 'return=representation' },
      });
      return { success: true, data: created };
    }

    // ADD / UPSERT
    return await sbUpsertRow(table, row, idCol, idVal);
  };
  // Columna aun no creada en Supabase: quitarla y reintentar TODAS las
  // faltantes en bucle. Antes solo quitaba una; con dos o mas columnas
  // nuevas la escritura fallaba y caia al respaldo Google, dividiendo
  // los datos (el aparato A escribia en Google y todos leian Supabase).
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      return await run();
    } catch (e) {
      const m = String(e?.message || '').match(/'([^']+)' column/);
      if (m && m[1] in row) {
        delete row[m[1]];
        console.log('[Supabase] columna no existe aun, reintentando sin ella:', m[1]);
        continue;
      }
      throw e;
    }
  }
  throw new Error('Supabase: demasiadas columnas inexistentes');
};

const sbMirrorToGas = (payload, action) => {
  // R13: se agrega/cambia/borra en una parte y es en todo. El espejo
  // reintenta hasta 3 veces para que Google nunca quede atras de
  // Supabase (nada atrapado en una sola fuente).
  const doGas = async (p) => {
    for (let intento = 1; intento <= 3; intento++) {
      try {
        const resp = await fetchWithTimeout(CONFIG.GAS_API_URL, {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(p),
        });
        let ok = resp?.ok !== false;
        if (ok && resp?.json) {
          try {
            const j = await resp.json();
            if (j && j.success === false) ok = false;
          } catch (e) {}
        }
        if (ok) return;
        console.log(`[Supabase] mirror GAS sin confirmar (intento ${intento})`);
      } catch (e) {
        console.log(`[Supabase] mirror GAS fallo (intento ${intento}):`, e?.message);
      }
      if (intento < 3) await new Promise((res) => setTimeout(res, 1200 * intento));
    }
  };
  if (action === 'DELETE_MANY') {
    const ids = ((payload.data && payload.data.ids) || payload.ids || []);
    const idField = payload.idField || 'ID_Pedido';
    (async () => {
      for (const id of ids) {
        await doGas({ action: 'DELETE', sheet: payload.sheet, idField, data: { [idField]: id } });
      }
    })().catch(() => {});
    return;
  }
  doGas(payload);
};

export const fetchSheetRows = async (sheetName) => {
  if (CONFIG.DATA_SOURCE === 'supabase') {
    const table = sbTableForSheet(sheetName);
    if (table) {
      try {
        const rows = await sbRequest(`${table}?select=*`);
        return Array.isArray(rows) ? rows : [];
      } catch (e) {
        console.log('[Supabase] fetchSheetRows fallo, respaldo GAS:', sheetName, e?.message);
      }
    }
  }
  const response = await fetch(`${CONFIG.GAS_API_URL}?sheet=${sheetName}`, { redirect: 'follow' });
  const data = await response.json();
  return resolveSheetData(data, sheetName);
};

const sbFetchCoreTables = async () => {
  const entries = Object.entries(SUPABASE_CORE_TABLES);
  const results = await Promise.all(entries.map(async ([sheetKey, table]) => {
    const rows = await sbRequest(`${table}?select=*`);
    return [sheetKey, Array.isArray(rows) ? rows : []];
  }));
  const out = {};
  results.forEach(([sheetKey, rows]) => { out[sheetKey] = rows; });
  return out;
};

// Fusion de filas del nucleo: Supabase manda en la EXISTENCIA de la
// fila y en los valores de sus columnas; el respaldo (cache previa o
// Google) solo aporta los campos que Supabase aun no tiene como
// columna (propina, ultima conexion, comisiones...). Asi el MISMO
// dato se lee completo en toda la app y ninguna escritura queda a
// medias entre dos fuentes mientras falten esas columnas.
const CORE_ID_FIELDS = {
  pedidos: ['id_pedido', 'ID_Pedido'],
  tratos: ['id_trato', 'ID_Trato'],
  usuarios: ['emailuser', 'EmailUser'],
  productos: ['id_producto', 'ID_Producto'],
  almacen: ['idmp', 'IDmp'],
  recetas: ['idrecetas', 'IDRecetas'],
};
const normRowKey = normPresenceKey;
const mergeCoreRows = (prevRows, newRows, tableKey) => {
  const fields = CORE_ID_FIELDS[String(tableKey || '').toLowerCase()];
  if (!fields || !Array.isArray(newRows)) return newRows;
  const idOf = (row) => {
    if (!row || typeof row !== 'object') return '';
    for (const f of fields) {
      const v = row[f];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim().toLowerCase();
    }
    return '';
  };
  const prevById = new Map();
  (Array.isArray(prevRows) ? prevRows : []).forEach((r) => {
    const id = idOf(r);
    if (id && !prevById.has(id)) prevById.set(id, r);
  });
  return newRows.map((row) => {
    const prev = prevById.get(idOf(row));
    if (!prev) return row;
    const present = new Set(Object.keys(row).map(normRowKey));
    const merged = { ...prev };
    // Supabase (newRows) manda en TODOS los campos comunes: un campo
    // viejo de Google con la misma clave normalizada NO tapa el fresco
    // (precio 150 de GAS tapaba el 250 de Supabase tras el refresco).
    for (const k of Object.keys(row)) merged[k] = row[k];
    for (const k of Object.keys(prev)) {
      if (!present.has(normRowKey(k))) merged[k] = prev[k];
    }
    return tableKey === 'usuarios' ? collapsePresenceKeys(merged) : merged;
  });
};

export const gasPost = async (payload) => {
  if (CONFIG.DATA_SOURCE === 'supabase' && payload && typeof payload === 'object') {
    const table = sbTableForSheet(payload.sheet);
    const action = String(payload.action || '').toUpperCase();
    if (table && ['ADD', 'UPSERT', 'UPDATE', 'DELETE', 'DELETE_MANY'].includes(action)) {
      try {
        const sbResult = await sbExecuteAction(table, payload, action);
        invalidateWholeDataCache();
        sbMirrorToGas(payload, action);
        return sbResult;
      } catch (e) {
        console.log('[Supabase] escritura fallo, usando respaldo Google:', e?.message);
      }
    }
  }
  const response = await fetchWithTimeout(CONFIG.GAS_API_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });
  const gasResult = await response.json();
  if (gasResult?.success && ['ADD', 'UPSERT', 'UPDATE', 'DELETE', 'DELETE_MANY'].includes(String(payload?.action || '').toUpperCase())) {
    invalidateWholeDataCache();
  }
  return gasResult;
};

/**
 * Fetch whole data from GAS API with caching and persistence
 * @param {boolean} forceRefresh - If true, ignores memory cache and fetches from network
 * @param {boolean} returnCacheImmediately - If true, returns cache if available and fetches in background
 */
let activeFetchPromise = null;

let backgroundFetchInProgress = false;

export const fetchWholeData = async (forceRefresh = false, returnCacheImmediately = false) => {
  const now = Date.now();

  // En modo Supabase la copia persistente NUNCA manda sobre el servidor
  // (R13): al arrancar se ignora SIEMPRE (solo se lee como respaldo si
  // la red falla, mas abajo). Sin esto, el arranque restauraba la
  // copia vieja y el precio 150 tapaba el 250 fresco del servidor.
  // Tambien se descarta la copia EN MEMORIA restaurada (restauracion
  // de sesion/pestana): el primer pintado ya sale del servidor.
  if (CONFIG.DATA_SOURCE === 'supabase') {
    if (apiCache.allData?.data) apiCache.allData = { data: null, timestamp: 0 };
    if (apiCache.products?.data) apiCache.products = { data: [], timestamp: 0 };
  }

  // 1. Intentar desde caché en memoria (rápido)
  if (!forceRefresh && !wholeDataInvalidated && CONFIG.DATA_SOURCE !== 'supabase' && apiCache.allData.data && (now - apiCache.allData.timestamp < API_TTL_MS)) {
    return apiCache.allData.data;
  }

  // Deduplicación: Si ya hay una petición en vuelo, la reutilizamos para no hacer 3 peticiones a la vez
  if (activeFetchPromise && !forceRefresh) {
    console.log('⏳ Reutilizando petición en vuelo para evitar llamadas duplicadas a la API...');
    return activeFetchPromise;
  }

  const executeFetch = async () => {
    // Orden acordado (R9): PRIMERO el servidor vivo; la cache SOLO
    // entra si la red falla (sin conexion). Ningun atajo sirve datos
    // viejos antes que el servidor: ni returnCacheImmediately ni la
    // memoria vencida. fetchAndPersistData ya cae a cache al final
    // si todo falla, en un solo punto.
    if (CONFIG.DATA_SOURCE === 'supabase') {
      console.log('📡 Supabase: servidor vivo primero (cache solo sin red)...');
      return await fetchAndPersistData();
    }

    // 2. Si no hay en memoria, intentar cargar desde AsyncStorage
    if (!apiCache.allData.data) {
      console.log('🔍 Buscando caché persistente con clave:', PERSIST_CACHE_KEY);
      try {
        const saved = await AsyncStorage.getItem(PERSIST_CACHE_KEY);
        console.log(`🔍 Resultado de AsyncStorage: ${saved ? 'Encontrado (' + saved.length + ' bytes)' : 'No encontrado (Nulo o vacío)'}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          // Actualizar caché en memoria y poner timestamp "fresco" para evitar fetch inmediato si no es necesario
          apiCache.allData = { data: parsed, timestamp: now };
          
          if (returnCacheImmediately && CONFIG.DATA_SOURCE !== 'supabase') {
            // Disparamos el fetch en background sin await (con dedup)
            if (!backgroundFetchInProgress) {
              backgroundFetchInProgress = true;
              console.log('🔄 Cargado de AsyncStorage, actualizando en segundo plano...');
              fetchAndPersistData().finally(() => { backgroundFetchInProgress = false; }).catch((e) => console.log('[API] Background fetch falló:', e.message));
            }
            return parsed;
          }

          // Si no queremos forzar refresco, retornamos caché, pero IGUAL iniciamos un fetch en background
          // para mantener el AsyncStorage y memory cache actualizados para la próxima vez.
          // En modo Supabase NO: fresco primero (abajo se lee el nucleo de la red).
          if (!forceRefresh && CONFIG.DATA_SOURCE !== 'supabase') {
            if (!backgroundFetchInProgress) {
              backgroundFetchInProgress = true;
              console.log('✅ Usando caché persistente de AsyncStorage, actualizando en background...');
              fetchAndPersistData().finally(() => { backgroundFetchInProgress = false; }).catch((e) => console.log('[API] Background fetch falló:', e.message));
            }
            return parsed;
          }
        }
      } catch (e) {
        console.warn('Error loading persistent cache:', e);
      }
    }

    // 2b. Memoria con datos pero vencida: devolverla al instante y
    // refrescar en segundo plano (antes se esperaba la red, ~10s+,
    // en cada pantalla tras 45s de TTL — p. ej. el Historial).
    if (apiCache.allData.data && !wholeDataInvalidated && CONFIG.DATA_SOURCE !== 'supabase') {
      if (!forceRefresh && !backgroundFetchInProgress) {
        backgroundFetchInProgress = true;
        console.log('🔄 Usando memoria (stale), actualizando en segundo plano...');
        fetchAndPersistData().finally(() => { backgroundFetchInProgress = false; }).catch((e) => console.log('[API] Background fetch falló:', e.message));
      }
      return apiCache.allData.data;
    }

    // 3. Si llegamos aquí, es que necesitamos el fetch real
    console.log('📡 Solicitando datos frescos de la red...');
    return await fetchAndPersistData();
  };

  activeFetchPromise = executeFetch().finally(() => {
    activeFetchPromise = null;
  });

  return activeFetchPromise;
};

/**
 * Función interna para realizar el fetch y guardar en caché
 */
const fetchAndPersistData = async () => {
  try {
    let data = null;
    if (CONFIG.DATA_SOURCE === 'supabase') {
      try {
        // FRESCA PRIMERO: el nucleo se lee siempre de Supabase (~0,7s);
        // el resto de hojas viene de la cache y se refresca en
        // segundo plano desde Google (sin tapar el nucleo fresco).
        const core = await sbFetchCoreTables();
        const base = (apiCache.allData?.data && typeof apiCache.allData.data === 'object') ? apiCache.allData.data : {};
        data = { ...base, success: true };
        const keyMap = { productos: 'productos', pedidos: 'Pedidos', pedido_detalle: 'pedido detalle', almacen: 'Almacen', recetas: 'Recetas', usuarios: 'Usuarios', tratos: 'Tratos' };
        Object.entries(core).forEach(([t, rows]) => { data[keyMap[t] || t] = mergeCoreRows(base[keyMap[t] || t], rows, t); });
        if (!backgroundFetchInProgress) {
          backgroundFetchInProgress = true;
          fetch(`${CONFIG.GAS_API_URL}`, { redirect: 'follow' })
            .then((r) => r.json())
            .then((gasData) => {
              if (gasData && typeof gasData === 'object' && apiCache.allData?.data) {
                const merged = { ...gasData };
                // Supabase manda TAMBIEN en el refresco de fondo:
                // Google solo completa campos que aun no son columna
                // en Supabase. Antes gasData era la base y su precio
                // viejo (150) tapaba el fresco (250).
                Object.entries(keyMap).forEach(([t, k]) => { if (Array.isArray(data[k])) merged[k] = mergeCoreRows(gasData[k], data[k], t); });
                apiCache.allData = { data: merged, timestamp: Date.now() };
                AsyncStorage.setItem(PERSIST_CACHE_KEY, JSON.stringify(merged)).catch(() => {});
              }
            })
            .catch(() => {})
            .finally(() => { backgroundFetchInProgress = false; });
        }
      } catch (e) {
        console.log('[Supabase] fetch core fallo, usando solo Google:', e?.message);
      }
    }
    if (!data) {
      const url = `${CONFIG.GAS_API_URL}`;
      const response = await fetch(url, { redirect: 'follow' });
      data = await response.json();
    }
    
    // Guardar en memoria y persistir solo si los datos cambiaron
    apiCache.allData = { data, timestamp: Date.now() };
    wholeDataInvalidated = false;
    
    // Comparar con AsyncStorage antes de escribir
    try {
      const existing = await AsyncStorage.getItem(PERSIST_CACHE_KEY);
      const existingData = existing ? JSON.parse(existing) : null;
      const newDataStr = JSON.stringify(data);
      const existingStr = existing ? JSON.stringify(existingData) : null;
      
      if (newDataStr !== existingStr) {
        AsyncStorage.setItem(PERSIST_CACHE_KEY, newDataStr)
          .then(() => console.log(`💾 ✅ Datos actualizados en AsyncStorage (${data?.productos?.length || 0} productos)`))
          .catch(e => console.warn('❌ Error guardando en AsyncStorage:', e));
      } else {
        console.log('💾 ⏭ AsyncStorage sin cambios, omitiendo escritura');
      }
    } catch (e) {
      // Si falla la lectura, guardar de todos modos
      AsyncStorage.setItem(PERSIST_CACHE_KEY, JSON.stringify(data)).catch(() => {});
    }
    
    return data;
  } catch (error) {
    // Fallo de red del backend (Apps Script a ratos devuelve HTML o tarda).
    // No usar console.error: en desarrollo abre el overlay rojo y el toast.
    // Se devuelve el caché y el próximo ciclo reintenta.
    console.log('[API] Backend sin respuesta, usando caché:', error.message);
    return apiCache.allData.data || null;
  }
};

/**
 * Horario avanzado del local (datos del servidor, R9).
 * Formato: { mode:'diario'|'interdiario'|'lun-vie'|'fin-semana'|'personalizado'|'same',
 *            format:'24h'|'12h',
 *            days:[...],                        // interdiario
 *            same:{open,close,days},            // compat / diario / interdiario
 *            weekdays:{open,close},             // lun-vie
 *            weekend:{open,close},              // sab-dom
 *            custom:{ '0':{open,close}, ... } } // personalizado por dia (domingo=0)
 * Las horas se guardan SIEMPRE en 24h ("17:00"); "format" solo decide
 * como se muestran y se aceptan en pantalla (12h AM/PM o 24h).
 * Regla de medianoche: si cierra pasada las 12:00 AM, la pierna de cierre
 * pertenece al DIA DE APERTURA (el tramo cruza al dia siguiente).
 */
export const BUSINESS_DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
export const BUSINESS_MODE_LABELS = {
  diario: 'Todos los días',
  interdiario: 'Interdiario',
  'lun-vie': 'Lunes a viernes',
  'fin-semana': 'Fin de semana',
  personalizado: 'Personalizado',
  same: 'Horario fijo',
};

const _parseHm = (s) => {
  const txt = String(s || '').trim();
  // 12h: "5:00 PM", "05:00 p.m.", "12:30 AM"
  const m12 = txt.match(/^(\d{1,2}):(\d{2})\s*([AaPp])\.?\s*[Mm]\.?$/);
  if (m12) {
    const h12 = parseInt(m12[1], 10);
    const min = parseInt(m12[2], 10);
    if (h12 < 1 || h12 > 12 || min > 59) return null;
    let h = h12 % 12;
    if (/p/i.test(m12[3])) h += 12;
    return h * 60 + min;
  }
  // 24h: "17:00", "2:00"
  const m = txt.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
};

/** Minutos desde medianoche o null. Acepta 12h (AM/PM) y 24h. */
export const parseBusinessTime = (s) => _parseHm(s);

/** Muestra una hora guardada (24h) en el formato pedido. */
export const formatBusinessTime = (s, format = '24h') => {
  const v = _parseHm(s);
  if (v == null) return '';
  const h = Math.floor(v / 60) % 24;
  const min = v % 60;
  if (String(format) === '12h') {
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(min).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
};

/** Normaliza a 24h "HH:MM" (lo que se guarda); fallback si no es valida. */
export const normalizeBusinessTime = (s, fallback = '') => {
  const v = _parseHm(s);
  if (v == null) return fallback;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
};

/** Normaliza cualquier horario guardado al formato avanzado. */
export const normalizeBusinessSchedule = (raw) => {
  const h = (raw && typeof raw === 'object') ? raw : {};
  let mode = h.mode || 'same';
  if (!['diario', 'interdiario', 'lun-vie', 'fin-semana', 'personalizado', 'same'].includes(mode)) mode = 'same';
  const same = h.same && typeof h.same === 'object' ? h.same : {};
  const daysOf = (mode === 'diario') ? [0, 1, 2, 3, 4, 5, 6]
    : (mode === 'lun-vie') ? [1, 2, 3, 4, 5]
    : (mode === 'fin-semana') ? [0, 6]
    : (mode === 'interdiario')
      ? (Array.isArray(h.days) ? h.days.map(Number) : (Array.isArray(same.days) ? same.days.map(Number) : [0, 2, 4, 6]))
    : (Array.isArray(same.days) ? same.days.map(Number) : [0, 1, 2, 3, 4, 5, 6]);
  const block = (b, fbOpen, fbClose) => ({
    open: normalizeBusinessTime(b?.open, fbOpen),
    close: normalizeBusinessTime(b?.close, fbClose),
  });
  const custom = {};
  const srcCustom = h.custom && typeof h.custom === 'object' ? h.custom : {};
  for (let d = 0; d <= 6; d++) {
    const c = srcCustom[String(d)] || srcCustom[d];
    // Personalizado: sin bloque explicito ese dia = CERRADO (null,
    // nunca un horario inventado 09:00-22:00 del formato viejo).
    custom[String(d)] = c ? block(c, '09:00', '22:00') : null;
  }
  return {
    mode,
    format: h.format === '12h' ? '12h' : '24h',
    days: daysOf,
    same: { open: normalizeBusinessTime(same.open, '09:00'), close: normalizeBusinessTime(same.close, '22:00'), days: daysOf },
    weekdays: block(h.weekdays, '09:00', '22:00'),
    weekend: block(h.weekend, '11:00', '23:00'),
    custom,
  };
};

/** ¿Está abierto el tramo definido por (openMin, closeMin) para el día de apertura? */
const _inSpan = (openMin, closeMin, curAbsMin) => {
  // curAbsMin = minutos absolutos dentro del tramo (dia*1440 + hora).
  if (closeMin === openMin) return false;
  if (closeMin > openMin) return curAbsMin >= openMin && curAbsMin < closeMin;
  // Cruza medianoche: cierre = manana closeMin.
  return curAbsMin >= openMin && curAbsMin < (1440 + closeMin);
};

export const evalBusinessOpen = (businessInfo, now = new Date()) => {
  const info = businessInfo || {};
  // Interruptor manual del local (drawer/Gestion, guardado en servidor):
  // cerrar manda siempre; abrir manualmente abre aunque el horario este
  // fuera de tramo. Sin manual, manda el horario configurado.
  if (info.closed === true) return false;
  if (info.aperturaManual === true) return true;
  const h = normalizeBusinessSchedule(info.horario);
  const dow = now.getDay();
  const curMin = now.getHours() * 60 + now.getMinutes();

  const blockFor = (dayIdx) => {
    if (h.mode === 'personalizado') return h.custom[String(dayIdx)];
    if (h.mode === 'lun-vie') return dayIdx >= 1 && dayIdx <= 5 ? h.weekdays : null;
    if (h.mode === 'fin-semana') return (dayIdx === 0 || dayIdx === 6) ? h.weekend : null;
    if (h.mode === 'interdiario') return h.same.days.includes(dayIdx) ? h.same : null;
    if (h.mode === 'diario') return h.same;
    // 'same' (compat): solo los dias listados.
    return h.same.days.includes(dayIdx) ? h.same : null;
  };

  // Tramo que abre HOY:
  const todayBlock = blockFor(dow);
  if (todayBlock) {
    const o = _parseHm(todayBlock.open), c = _parseHm(todayBlock.close);
    if (o != null && c != null && _inSpan(o, c, curMin)) return true;
  }
  // Tramo que abrio AYER y cierra hoy (solo si cruza medianoche):
  const prevDow = (dow + 6) % 7;
  const yBlock = blockFor(prevDow);
  if (yBlock) {
    const o = _parseHm(yBlock.open), c = _parseHm(yBlock.close);
    if (o != null && c != null && c <= o && curMin < c) return true;
  }
  return false;
};

// Estado efectivo del negocio segun datos del servidor (R9). Manual y
// horario mandan igual: solo cambia quien decide (el interruptor o el
// reloj), nunca el comportamiento del cliente:
//  - 'abierto'  : apertura manual o dentro del horario — todo normal.
//  - 'cerrado'  : interruptor manual apagado — Inicio/Explorar
//                 bloqueados; el catalogo completo se pide como
//                 pre-orden desde la pestaña Pre-orden.
//  - 'preorden' : fuera de horario sin override manual — mismo
//                 comportamiento de cliente que 'cerrado'.
export const evalBusinessState = (businessInfo, now = new Date()) => {
  const info = businessInfo || {};
  if (info.closed === true) return 'cerrado';
  if (info.aperturaManual === true) return 'abierto';
  return evalBusinessOpen(info, now) ? 'abierto' : 'preorden';
};

/** Config de propina obligatoria (10% por defecto) desde datos del servidor. */
export const getTipConfig = (businessInfo) => {
  const raw = businessInfo?.texts?.tipConfig;
  let cfg = {};
  if (raw && typeof raw === 'object') cfg = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try { cfg = JSON.parse(raw); } catch { cfg = {}; }
  }
  const pctRaw = Number(cfg.pct ?? businessInfo?.propinaPct ?? 10);
  // Decisión del propietario: la propina obligatoria es SOLO para el
  // mesero. Delivery no recibe propina aunque un dato viejo traiga
  // `delivery: true`.
  return {
    pct: Number.isFinite(pctRaw) && pctRaw >= 0 && pctRaw <= 100 ? pctRaw : 10,
    mesero: cfg.mesero !== false,
    delivery: false,
  };
};

export const calcMandatoryTip = (subtotal, businessInfo, deliveryType) => {
  const cfg = getTipConfig(businessInfo);
  const isDelivery = deliveryType === 'delivery';
  const applies = isDelivery ? cfg.delivery : cfg.mesero;
  const monto = applies ? Math.round(((parseFloat(subtotal) || 0) * cfg.pct) / 100 * 100) / 100 : 0;
  return { pct: applies ? cfg.pct : 0, monto, applies };
};

/**
 * Purga un pedido de la cache completa en memoria y persistente
 * (todas las hojas) sin llamadas de red: al sincronizar de nuevo,
 * el servidor confirma que ya no esta.
 */
export const purgeOrderFromAllDataCache = async (cleanId) => {
  try {
    const data = apiCache.allData?.data;
    if (!data || typeof data !== 'object') return;
    let changed = false;
    Object.keys(data).forEach((sheetKey) => {
      const arr = data[sheetKey];
      if (!Array.isArray(arr)) return;
      const before = arr.length;
      data[sheetKey] = arr.filter((row) => {
        if (!row || typeof row !== 'object') return true;
        const rid = String(row.ID_Pedido || row.id || '').split('.')[0].trim();
        return !rid || rid !== cleanId;
      });
      if (data[sheetKey].length !== before) changed = true;
    });
    if (changed) {
      apiCache.allData.timestamp = Date.now();
      await AsyncStorage.setItem(PERSIST_CACHE_KEY, JSON.stringify(data)).catch(() => {});
    }
  } catch (e) {}
};

/**
 * Modo de guardado de pedidos nuevos: 'local' (solo este aparato,
 * sin subir) o 'cuenta' (hoja sincronizada).
 * Se persiste en AsyncStorage; por defecto 'cuenta' (los pedidos de
 * clientes deben llegar al servidor; 'local' es opt-in por aparato).
 */
const SAVE_MODE_KEY = '@dsicario_save_mode';

/**
 * Inserta una fila de pedido en la cache completa (memoria +
 * persistente) sin red: asi un pedido guardado SOLO LOCAL se ve en
 * este aparato (Centro y Mis Compras) sin subir a la hoja.
 */
export const insertOrderIntoAllDataCache = async (row) => {
  try {
    const data = apiCache.allData?.data;
    if (!data || typeof data !== 'object' || !row) return;
    const key = Object.keys(data).find((k) => k.toLowerCase() === 'pedidos');
    if (!key || !Array.isArray(data[key])) return;
    const rid = String(row.ID_Pedido || row.id || '').split('.')[0].trim();
    if (!rid) return;
    data[key] = data[key].filter((r) => String(r?.ID_Pedido || r?.id || '').split('.')[0].trim() !== rid);
    data[key].unshift(row);
    apiCache.allData.timestamp = Date.now();
    await AsyncStorage.setItem(PERSIST_CACHE_KEY, JSON.stringify(data)).catch(() => {});
  } catch (e) {}
};

export const getOrderSaveMode = async () => {
  try {
    const v = await AsyncStorage.getItem(SAVE_MODE_KEY);
    return v === 'local' ? 'local' : 'cuenta';
  } catch (e) {
    return 'cuenta';
  }
};

export const setOrderSaveMode = async (mode) => {
  try {
    await AsyncStorage.setItem(SAVE_MODE_KEY, mode === 'local' ? 'local' : 'cuenta');
  } catch (e) {}
};

export /**
 * Diccionario de Estados para sincronización con Excel (Español)
 */
const STATUS_MAP = {
  toExcel: (status) => {
    const map = {
      'pending': 'Pendiente',
      'preparing': 'Preparando',
      'ready': 'Listo',
      'on_the_way': 'En Camino',
      'delivered': 'Entregado',
      'draft': 'borrador',
      'accepted': 'Aceptado',
      'proposal': 'Propuesta',
      'cancelled': 'Cancelado',
      'cancelado_cliente': 'Cancelado por Cliente',
      'completed': 'Cobrado'
    };
    return map[status?.toLowerCase()] || status || 'Pendiente';
  },
  fromExcel: (excelStatus) => {
    const map = {
      // Español → inglés
      'pendiente': 'pending',
      'nuevo': 'pending',
      'recibido': 'pending',
      'preparando': 'preparing',
      'cocinando': 'preparing',
      'listo': 'ready',
      'en camino': 'on_the_way',
      'transito': 'on_the_way',
      'ruta': 'on_the_way',
      'entregado': 'delivered',
      'finalizado': 'delivered',
      'completado': 'completed',
      'cobrado': 'completed',
      'cancelado': 'cancelled',
      'cancelado por cliente': 'cancelado_cliente',
      'rechazado': 'cancelled',
      'propuesta': 'proposal',
      'aceptado': 'accepted',
      'borrador': 'draft',
      'pre-orden': 'pre-orden',
      // ✅ Pass-through: valores ya normalizados en inglés
      'pending': 'pending',
      'preparing': 'preparing',
      'ready': 'ready',
      'on_the_way': 'on_the_way',
      'delivered': 'delivered',
      'completed': 'completed',
      'cancelled': 'cancelled',
      'cancelado_cliente': 'cancelado_cliente',
      'proposal': 'proposal',
      'accepted': 'accepted',
      'draft': 'draft',
    };
    return map[excelStatus?.toLowerCase()?.trim()] || 'pending';
  }
};

// ==========================================
// OFFLINE QUEUE
// ==========================================

const OFFLINE_QUEUE_KEY = '@dsicario_offline_actions';

export const queueOfflineAction = async (payload) => {
  try {
    const queueJson = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    const queue = queueJson ? JSON.parse(queueJson) : [];
    queue.push({
      ...payload,
      _timestamp: Date.now()
    });
    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
    console.log('✅ Acción guardada en cola offline', payload.action);
  } catch (error) {
    console.error('Error guardando acción offline:', error);
  }
};

export const syncOfflineActions = async () => {
  try {
    const netState = await NetInfo.fetch();
    if (!netState.isConnected) return;
    
    const queueJson = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!queueJson) return;
    
    const queue = JSON.parse(queueJson);
    if (queue.length === 0) return;
    
    console.log(`⏳ Sincronizando ${queue.length} acciones offline...`);
    const remainingQueue = [];
    
    for (const action of queue) {
      try {
        const payload = { ...action };
        delete payload._timestamp; // Remove local meta
        
        const response = await gasPost(payload);
        
        if (!response.success) {
           remainingQueue.push(action);
        } else {
           console.log('✅ Acción offline sincronizada con éxito:', action.action);
        }
      } catch (err) {
        remainingQueue.push(action);
      }
    }
    
    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remainingQueue));
  } catch (error) {
    console.error('Error sincronizando cola offline:', error);
  }
};

export /**
 * Utility to resolve sheet data and ensure it's in a consistent format
 */
const resolveSheetData = (data, sheetName) => {
  if (!data) return [];
  
  // Caso 1: La data viene directamente en la clave con el nombre de la hoja
  if (sheetName && data[sheetName]) return data[sheetName];
  
  // Caso 2: La data viene dentro de un wrapper llamado "data" (como en tu script)
  if (data.data && Array.isArray(data.data)) return data.data;
  
  // Caso 3: La data ya es un array
  if (Array.isArray(data)) return data;
  
  // Caso 4: Búsqueda flexible por nombre de hoja
  if (sheetName) {
    const sn = sheetName.toLowerCase().trim();
    const foundKey = Object.keys(data).find(k => {
      const name = k.toLowerCase().trim();
      return name === sn || (name + 's') === sn || name === (sn + 's');
    });
    if (foundKey && Array.isArray(data[foundKey])) return data[foundKey];
  }

  if ((data.status === 'success' || data.success) && data.data) return data.data;
  if (Array.isArray(data)) return data;
  
  return [];
};

export /**
 * Utility to safe-get properties regardless of case
 */
const getRobustProp = (obj, propName) => {
  if (!obj) return null;
  if (obj[propName] !== undefined) return obj[propName];
  
  // Normalización: minúsculas, quitar espacios y símbolos EXCEPTO ?
  const normalize = (s) => s.toLowerCase().replace(/[_\s\(\)\/\.]/g, '').replace(/s$/, '');
  
  const target = normalize(propName);
  const foundKey = Object.keys(obj).find(k => normalize(k) === target);
  
  return foundKey ? obj[foundKey] : null;
};

export /**
 * Automatic Image Proxy
 * Mágicamente desvía las imágenes bloqueadas de Unsplash a través de un proxy CDN
 */
const getProxyImage = (url) => {
  if (!url) return null;
  // Drive: servir la imagen pública directamente vía lh3 en vez del
  // endpoint uc?export=view, que redirige al login de Google.
  const driveId = url.match(/[?&]id=([a-zA-Z0-9_-]+)/)?.[1]
    || url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/)?.[1]
    || url.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/)?.[1];
  if (driveId && (url.includes('drive.google.com') || url.includes('googleusercontent.com'))) {
    return `https://lh3.googleusercontent.com/d/${driveId}=w1200`;
  }
  // Solo aplicar proxy a imágenes de unsplash
  if (url.includes('unsplash.com')) {
    return `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=600&output=webp`;
  }
  return url;
};

export /**
 * Compara dos catálogos de productos ignorando el orden de las filas.
 * Se usa para decidir si vale la pena reescribir el backup completo en Firestore:
 * Sheets no garantiza el mismo orden entre lecturas, así que comparar el array
 * crudo daría "cambió" en falso positivo casi siempre.
 */
const productsEqual = (a, b) => {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;

  const keyOf = (p) => String(p?.id ?? p?.ID_Producto ?? p?.id_producto ?? '');
  const norm = (p) => {
    const { _fromFirebaseBackup, ...rest } = p || {};
    return rest;
  };

  const byId = new Map(a.map(p => [keyOf(p), p]));
  for (const product of b) {
    const prev = byId.get(keyOf(product));
    if (!prev) return false;
    if (JSON.stringify(norm(prev)) !== JSON.stringify(norm(product))) return false;
  }
  return true;
};

/**
 * Helper para obtener el siguiente ID secuencial de una hoja
 */
export const getNextId = async (sheetName, prefix) => {
  try {
    let rows;
    if (CONFIG.DATA_SOURCE === 'supabase' && sbTableForSheet(sheetName)) {
      // Supabase es la fuente primaria: generar el ID contra sus filas
      // y no contra el espejo viejo de Google (que iba atrasado).
      rows = await fetchSheetRows(sheetName);
    } else {
      const response = await fetchWithTimeout(`${CONFIG.GAS_API_URL}?sheet=${sheetName}`, { redirect: 'follow' });
      const data = await response.json();
      rows = resolveSheetData(data, sheetName);
    }
    const upPrefix = String(prefix || '').toUpperCase();
    // Solo cuentan IDs cortos del MISMO prefijo (PED01, PED02…): un
    // ORD-…, un UID de Firebase o una marca de tiempo vieja
    // (PED1780808754310) no deben inflar ni chocar la numeracion.
    const pattern = new RegExp(`^${upPrefix}(\\d{1,5})$`);
    const maxNum = (rows || []).reduce((max, row) => {
      if (!row || typeof row !== 'object') return max;
      for (const v of Object.values(row)) {
        if (typeof v !== 'string' && typeof v !== 'number') continue;
        const m = String(v).trim().toUpperCase().match(pattern);
        if (m) {
          const n = parseInt(m[1], 10);
          if (!isNaN(n) && n > max) max = n;
        }
      }
      return max;
    }, 0);
    return `${prefix}${String(maxNum + 1).padStart(2, '0')}`;
  } catch (error) {
    console.error(`Error generating next ID for ${sheetName}:`, error);
    return `${prefix}${Date.now().toString().slice(-4)}`;
  }
};

/**
 * Formatter and Helpers
 */
export const formatPrice = (price, currency = 'DOP') => {
  if (price === undefined || price === null) return `${currency} $0.00`;
  return `${currency} $${parseFloat(price).toFixed(2)}`;
};
