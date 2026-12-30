import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, AppState, Platform, ToastAndroid } from 'react-native';
import NotificationService from '../utils/notificationService';
import {
  notifyOrderReady,
  registerForPushNotifications,
  savePushToken,
} from '../utils/notifications';
import { onFCMForegroundMessage, getFCMToken } from '../utils/fcm';
import { 
  fetchProducts, 
  fetchSuggestedProducts, 
  mapSuggestedProductData,
  fetchBusinessInfo, 
  saveWaiterCartItem, 
  fetchAllUsers,
  setUserStaffMode,
  fetchKitchenOrders,
  fetchAlmacen,
  fetchDeliveries, 
  fetchTables,
  syncOfflineActions,
  clearAllCache
} from '../utils/api';
import { getSupabaseClient, STATUS_MAP, apiCache, invalidateWholeDataCache } from '../utils/apiCore';
import { registerProductsRefreshHandler, triggerProductsRefresh } from '../utils/productsRefresh';
import { useUser, UserContext } from './UserContext';
import { useAuth } from './AuthContext';
import { CONFIG } from '../constants/Config';

// Context para productos
export const ProductsContext = createContext();

// Tasas de cambio por defecto (mismas que usaba la version de abril).
// Se sobrescriben desde ConfigExchangeRatesScreen y se persisten.
const DEFAULT_EXCHANGE_RATES = { USD: 58.00, EUR: 63.00, COP: 0.015, MXN: 3.50 };

// Context para carrito
export const CartContext = createContext({
  cart: [], addToCart: () => {}, removeFromCart: () => {}, clearCart: () => {},
  getTotalCost: () => 0, getTotalItems: () => 0,
  updateCartItemQuantity: () => {}, updateCartItemNote: () => {},
  businessInfo: null, updateBusinessInfo: () => {}, refreshBusiness: () => {},
  waiterActiveSession: null, setWaiterActiveSession: () => {},
  activeStaffMode: null, setActiveStaffMode: () => {},
  isWaiterMode: false, isSubmitting: false,
  getCartSummary: () => ({ items: [], totalItems: 0, totalCost: 0, isEmpty: true }),
  isInCart: () => false, getProductQuantity: () => 0,
});

// 🌐 CONTEXTO DE SINCRONIZACIÓN GLOBAL
export const DataSyncContext = createContext();

// --- PRODUCT PROVIDER CON ACTUALIZACIÓN SUBJETIVA ---
export const ProductsProvider = ({ children }) => {
  const { isClientMode } = useUser();
  const [products, setProducts] = useState([]);
  const [suggestedProducts, setSuggestedProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [hasUpdates, setHasUpdates] = useState(false);
  const [pendingData, setPendingData] = useState(null);
  const [isEditorMode, setIsEditorModeState] = useState(false);

  // Wrapper para guardar en AsyncStorage cada vez que cambie
  const setIsEditorMode = async (value) => {
    setIsEditorModeState(value);
    try {
      await AsyncStorage.setItem('@dsicario_editor_mode', JSON.stringify(value));
    } catch (e) {
      console.warn('Error saving editor mode:', e);
    }
  };

  useEffect(() => {
    if (isClientMode) setIsEditorMode(false);
  }, [isClientMode]);

  // ─── FASE 1: Cargar caché de AsyncStorage INMEDIATAMENTE ───────────────────
  // Siempre llama setIsLoading(false) al terminar, con o sin datos.
  // Así la UI nunca queda bloqueada esperando la red.
  useEffect(() => {
    const loadCache = async () => {
      let initialProducts = [];
      let initialSuggested = [];
      let hasCache = false;
      try {
        const [cachedProducts, cachedSuggested, cachedEditorMode] = await Promise.all([
          AsyncStorage.getItem('@dsicario_products_cache'),
          AsyncStorage.getItem('@dsicario_suggested_cache'),
          AsyncStorage.getItem('@dsicario_editor_mode')
        ]);

        if (cachedProducts) {
          initialProducts = JSON.parse(cachedProducts);
          setProducts(initialProducts);
          hasCache = true;
        }
        if (cachedSuggested) {
          initialSuggested = JSON.parse(cachedSuggested);
          setSuggestedProducts(initialSuggested);
        }
        if (cachedEditorMode) {
          setIsEditorModeState(JSON.parse(cachedEditorMode));
        }
      } catch (e) {
        console.warn('⚠️ Error leyendo caché local:', e);
      } finally {
        console.log(`📦 Caché cargado: ${initialProducts.length} productos, ${initialSuggested.length} sugeridos`);
        // Si hay caché, desbloqueamos la UI para mostrarlo rápido
        if (hasCache && initialProducts.length > 0) {
          console.log('🚀 Desbloqueando UI con datos de caché');
          setIsLoading(false);
          if (typeof window !== 'undefined' && window.__hideSplash) {
            window.__hideSplash();
          }
        } else {
          console.log('empty_cache', 'Caché vacío o inexistente, esperando a la red...');
        }
      }

      // ─── FASE 2: Actualizar desde la red ─────────────────
      // Si no hubo caché, descargamos de la red y esperamos a que termine
      if (!hasCache || initialProducts.length === 0) {
        await refreshFromNetwork(initialProducts, initialSuggested);
      } else {
        // Hay caché: se muestra de inmediato y se revalida contra Sheets en
        // segundo plano (Sheets manda; Firebase es respaldo vía api.js).
        console.log('🔄 Caché disponible: revalidando contra Sheets en segundo plano...');
        refreshFromNetwork(initialProducts, initialSuggested).catch((e) =>
          console.warn('[Products] Revalidación en background falló, se mantiene caché:', e?.message)
        );
      }
      
      // Aseguramos que isLoading sea false al final
      setIsLoading(false);
      if (typeof window !== 'undefined' && window.__hideSplash) {
        window.__hideSplash();
      }
    };
    loadCache();
  }, []);


  // Descarga silenciosa desde la API; no bloquea la UI ni pone loading=true.
  const refreshFromNetwork = async (currentProducts = [], currentSuggested = []) => {
    try {
      const [newProducts, newSuggested] = await Promise.all([
        fetchProducts(false, true),
        fetchSuggestedProducts(true)
      ]);

      // Guard: si la API devuelve vacío y ya tenemos datos, ignoramos
      if ((!newProducts || newProducts.length === 0) && currentProducts.length > 0) {
        console.log('📦 Red devolvió vacío, manteniendo caché local');
        return;
      }

      const mappedSuggested = (newSuggested || []); // Ya vienen mapeados de api.js
      const productsToSave = newProducts && newProducts.length > 0 ? newProducts : currentProducts;
      const suggestedToSave = mappedSuggested.length > 0 ? mappedSuggested : currentSuggested;

      // Comparamos con el caché actual para decidir si aplicar directo o notificar
      const currentHash = JSON.stringify(currentProducts);
      const newHash = JSON.stringify(productsToSave);

      console.log(`📡 Red respondió: ${newProducts?.length} productos. Cambio detectado: ${currentHash !== newHash}`);

      if (CONFIG.DATA_SOURCE === 'supabase' || isEditorMode || currentHash === '[]' || currentHash === newHash || currentProducts.length === 0) {
        // Primera carga real, sin cambios, editor — o Supabase (R13:
        // el servidor manda SIEMPRE; nada de dejar el dato fresco
        // atrapado en "pendiente" tras el banner).
        console.log('💾 Aplicando y persistiendo productos...');
        setProducts(productsToSave);
        setSuggestedProducts(suggestedToSave);
        await Promise.all([
          AsyncStorage.setItem('@dsicario_products_cache', JSON.stringify(productsToSave)),
          AsyncStorage.setItem('@dsicario_suggested_cache', JSON.stringify(suggestedToSave))
        ]).then(() => console.log('💾 ✅ Caché específico de AppContext guardado exitosamente.'));
        setPendingData(null);
        setHasUpdates(false);
      } else {
        // Hay cambios reales: notificar al usuario con el banner
        console.log('✨ Detectadas actualizaciones en la nube (Pendiente de aplicar)');
        setPendingData({ products: productsToSave, suggested: suggestedToSave });
        setHasUpdates(true);
      }
    } catch (err) {
      console.error('🔴 Error actualizando desde red:', err);
      // No hacemos nada: el usuario ya tiene el caché local visible
    }
  };

  // Función pública para forzar un refresco (ej. desde pull-to-refresh)
  const checkForUpdates = async (forceApply = false) => {
    try {
      const [newProducts, newSuggested] = await Promise.all([
        fetchProducts(false, true),
        fetchSuggestedProducts(true)
      ]);

      if (!newProducts || (newProducts.length === 0 && products.length > 0)) {
        console.log('📦 Ignorando actualización vacía para proteger el cache');
        return;
      }

      const mappedSuggested = (newSuggested || []).map(mapSuggestedProductData);
      const currentHash = JSON.stringify(products);
      const newHash = JSON.stringify(newProducts);

      if (CONFIG.DATA_SOURCE === 'supabase' || forceApply || isEditorMode || currentHash === '[]' || currentHash === newHash) {
        setProducts(newProducts);
        setSuggestedProducts(mappedSuggested);
        await Promise.all([
          AsyncStorage.setItem('@dsicario_products_cache', JSON.stringify(newProducts)),
          AsyncStorage.setItem('@dsicario_suggested_cache', JSON.stringify(mappedSuggested))
        ]);
        setPendingData(null);
        setHasUpdates(false);
      } else {
        console.log('✨ Detectadas actualizaciones en la nube');
        setPendingData({ products: newProducts, suggested: mappedSuggested });
        setHasUpdates(true);
      }
    } catch (err) {
      console.error('Update check fail:', err);
    }
  };

  // Función para actualizar un producto individualmente en el estado local (MUCHO MÁS RÁPIDO)
  const updateProductLocally = async (updatedProduct) => {
    setProducts(prev => {
      const next = prev.map(p => {
        const pId = p.id || p.ID_Producto || p.id_producto;
        const uId = updatedProduct.id || updatedProduct.ID_Producto || updatedProduct.id_producto;
        return pId === uId ? { ...p, ...updatedProduct } : p;
      });
      // Persistir el cambio local de forma inmediata
      AsyncStorage.setItem('@dsicario_products_cache', JSON.stringify(next)).catch(console.error);
      return next;
    });
  };

  // Registro para el realtime de DataSyncProvider (padre en el árbol):
  // al llegar un cambio de productos en Supabase, este handler refresca
  // el catálogo con aplicación forzada (sin banner intermedio).
  useEffect(() => registerProductsRefreshHandler(() => checkForUpdates(true)), []);

  // Función para aplicar los cambios manualmente (desde el banner de UI)
  const applyUpdates = async () => {
    if (pendingData) {
      setProducts(pendingData.products);
      setSuggestedProducts(pendingData.suggested);
      await Promise.all([
        AsyncStorage.setItem('@dsicario_products_cache', JSON.stringify(pendingData.products)),
        AsyncStorage.setItem('@dsicario_suggested_cache', JSON.stringify(pendingData.suggested))
      ]);
      setPendingData(null);
      setHasUpdates(false);
    }
  };

  // Helpers de filtrado (se mantienen igual)
  const getProductsByCategory = (category) => (!category || category === 'all' ? products : products.filter(p => p.categoria?.toLowerCase() === category.toLowerCase()));
  const getFeaturedProducts = () => products.filter(p => p.recomendado || p.masVendido || p.delaCasa);
  const getAvailableProducts = () => products.filter(p => p.disponible);

  // 🧹 Limpia TODO el caché y fuerza una recarga fresca desde Google Sheets
  const hardRefreshProducts = async () => {
    console.log('🧹 [HARD REFRESH] Limpiando toda la caché y recargando desde Sheets...');
    setProducts([]);
    setSuggestedProducts([]);
    await Promise.all([
      AsyncStorage.removeItem('@dsicario_products_cache'),
      AsyncStorage.removeItem('@dsicario_suggested_cache'),
    ]);
    await checkForUpdates(true);
    console.log('✅ [HARD REFRESH] Recarga completada.');
  };

  const value = React.useMemo(() => ({
    products,
    suggestedProducts,
    isLoading,
    error,
    hasUpdates,
    applyUpdates,
    refetchProducts: (force) => checkForUpdates(force),
    hardRefreshProducts,
    updateProductLocally,
    isEditorMode,
    setIsEditorMode,
    getProductsByCategory,
    getFeaturedProducts,
    getAvailableProducts,
  }), [products, suggestedProducts, isLoading, error, hasUpdates, isEditorMode]);

  return <ProductsContext.Provider value={value}>{children}</ProductsContext.Provider>;
};

// --- CART PROVIDER (INFO NEGOCIO) ---
export const CartProvider = ({ children }) => {
  const { user } = useAuth();
  const { role, username, email, userId, staffModeServer, setStaffModeServer } = useUser();
  const [allCarts, setAllCarts] = useState({ default: [] });
  const [isLoaded, setIsLoaded] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [waiterActiveSession, setWaiterActiveSession] = useState(null);
  const [businessInfo, setBusinessInfo] = useState({ name: 'DSicario', closed: false });
  const [activeStaffMode, setActiveStaffModeState] = useState(null);
  const [paymentType, _setPaymentType] = useState('Efectivo');
  const setPaymentType = useCallback((value) => _setPaymentType(value || 'Efectivo'), []);
  // Tasas de cambio: objeto indexado por código de moneda ({ USD: 58, EUR: 63, ... }).
  // NO un array: useCheckout lo lee como exchangeRates?.[currency] y
  // ConfigExchangeRatesScreen con Object.entries(tempRates). El guard anterior
  // (Array.isArray) descartaba el objeto y dejaba las tasas en [] -> tasa 1.
  const [exchangeRates, _setExchangeRates] = useState(DEFAULT_EXCHANGE_RATES);
  const setExchangeRates = useCallback((value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      _setExchangeRates(value);
    } else {
      console.warn('[AppContext] setExchangeRates ignorado: se esperaba un objeto { MONEDA: tasa }, llegó', typeof value);
      _setExchangeRates(DEFAULT_EXCHANGE_RATES);
    }
  }, []);
  const [deliveryRates, _setDeliveryRates] = useState({});
  const setDeliveryRates = useCallback((value) => _setDeliveryRates(value && typeof value === 'object' && !Array.isArray(value) ? value : {}), []);

  // Radio-button: activa un modo y desactiva el resto. Persiste en AsyncStorage.
  const setActiveStaffMode = async (mode) => {
    // Si ya está activo, lo apaga (toggle off)
    const next = activeStaffMode === mode ? null : mode;
    setActiveStaffModeState(next);
    if (next !== 'mesero') setWaiterActiveSession(null);
    try {
      await AsyncStorage.setItem('@dsicario_staff_mode', next || '');
    } catch (e) {
      console.warn('Error saving staff mode:', e);
    }
    // R5: el modo tambien se persiste en servidor por cuenta, para
    // que el mismo usuario lo recupere en cualquier aparato.
    if (email) {
      setUserStaffMode(email, next || '', userId, username)
        .then((r) => {
          if (r?.success) setStaffModeServer?.(next || '');
          else console.warn('[AppContext] modo staff no confirmado en servidor:', r?.result || '');
        })
        .catch((e) => console.warn('[AppContext] modo staff sin confirmar en servidor:', e?.message || e));
    }
  };

  const activeCartId = activeStaffMode === 'mesero' && waiterActiveSession?.id_carrito
    ? waiterActiveSession.id_carrito
    : 'default';

  const cart = allCarts[activeCartId] || [];

  const updateActiveCart = (updaterOrNewCart) => {
    setAllCarts(prev => {
      const currentCart = prev[activeCartId] || [];
      const updatedCart = typeof updaterOrNewCart === 'function' ? updaterOrNewCart(currentCart) : updaterOrNewCart;
      return { ...prev, [activeCartId]: updatedCart };
    });
  };

  useEffect(() => {
    const init = async () => {
      const [savedAllCarts, savedBusiness, savedStaffMode, savedRates, savedPaymentType, savedProfile] = await Promise.all([
        AsyncStorage.getItem('@dsicario_all_carts'),
        AsyncStorage.getItem('@dsicario_business_cache'),
        AsyncStorage.getItem('@dsicario_staff_mode'),
        AsyncStorage.getItem('@dsicario_exchange_rates'),
        AsyncStorage.getItem('@dsicario_payment_type'),
        AsyncStorage.getItem('@dsicario_user_profile')
      ]);

      if (savedAllCarts) {
        try {
          setAllCarts(JSON.parse(savedAllCarts));
        } catch (e) {
          setAllCarts({ default: [] });
        }
      } else {
        // Fallback for legacy cart migration
        const savedLegacyCart = await AsyncStorage.getItem('@dsicario_cart');
        if (savedLegacyCart) {
          try {
            setAllCarts({ default: JSON.parse(savedLegacyCart) });
          } catch(e) {}
        }
      }

      if (savedBusiness) setBusinessInfo(JSON.parse(savedBusiness));
      if (savedStaffMode) setActiveStaffModeState(savedStaffMode || null);
      // R5 persistencia: el modo de empleado guardado se restaura tal
      // cual al arrancar. La validacion anti-herencia se hace contra el
      // rol del PERFIL persistido (misma fuente que UserContext carga),
      // nunca contra el estado en memoria: al montar, `role` aun es el
      // valor inicial 'Cliente' y comparar contra el borraba el modo
      // guardado en cada arranque en frio (perdida de persistencia).
      // Solo se limpia si el perfil dice un rol conocido NO staff; si
      // no hay perfil, el efecto de rol confirmado (abajo) valida cuando
      // la sesion y el rol reales lleguen.
      let rolPerfil = null;
      try { rolPerfil = savedProfile ? (JSON.parse(savedProfile)?.role || null) : null; } catch (e) {}
      const rolStaffPerfil = rolPerfil
        ? ['admin', 'owner', 'administrador', 'cocina', 'cosina', 'mesero', 'delivery', 'repartidor']
            .includes(String(rolPerfil).trim().toLowerCase())
        : null;
      if (rolStaffPerfil === false) {
        setActiveStaffModeState(null);
        AsyncStorage.setItem('@dsicario_staff_mode', '').catch(() => {});
      }
      if (savedRates) { try { setExchangeRates(JSON.parse(savedRates)); } catch (e) {} }
      if (savedPaymentType) _setPaymentType(savedPaymentType);
      setIsLoaded(true);
      refreshBusiness();
    };
    init();
  }, []);

  // La ubicacion del local es dato del servidor (Principal): al cargar
  // businessInfo se refleja en CONFIG para que mapas y rutas usen la
  // del servidor (el valor de Config queda solo como respaldo inicial).
  const syncStoreLocation = (info) => {
    const loc = info?.location;
    if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
      CONFIG.STORE_LOCATION.latitude = loc.latitude;
      CONFIG.STORE_LOCATION.longitude = loc.longitude;
    }
  };

  const refreshBusiness = async () => {
    try {
      const info = await fetchBusinessInfo();
      if (info) {
        setBusinessInfo(info);
        syncStoreLocation(info);
        await AsyncStorage.setItem('@dsicario_business_cache', JSON.stringify(info));
      }
    } catch (e) {}
  };

  // Tasas de cambio del servidor (Principal.TasasCambio): mandan sobre
  // las guardadas en el aparato en cuanto llegan.
  const lastServerRatesRef = useRef('');
  useEffect(() => {
    const rates = businessInfo?.exchangeRates;
    if (rates && typeof rates === 'object' && !Array.isArray(rates) && Object.keys(rates).length > 0) {
      const ser = JSON.stringify(rates);
      if (ser !== lastServerRatesRef.current) {
        lastServerRatesRef.current = ser;
        setExchangeRates(rates);
      }
    }
  }, [businessInfo?.exchangeRates]);

  const updateBusinessInfo = async (newInfo) => {
    setBusinessInfo(newInfo);
    syncStoreLocation(newInfo);
    await AsyncStorage.setItem('@dsicario_business_cache', JSON.stringify(newInfo));
  };

  useEffect(() => {
    if (isLoaded) {
      AsyncStorage.setItem('@dsicario_all_carts', JSON.stringify(allCarts)); 
    }
  }, [allCarts, isLoaded]);

  // Persistencia de tasas de cambio y método de pago (los usa ConfigExchangeRatesScreen,
  // ConfigPaymentMethodsScreen y el checkout para convertir moneda).
  useEffect(() => {
    if (!isLoaded) return;
    AsyncStorage.setItem('@dsicario_exchange_rates', JSON.stringify(exchangeRates)).catch(console.warn);
  }, [exchangeRates, isLoaded]);

  useEffect(() => {
    if (!isLoaded) return;
    AsyncStorage.setItem('@dsicario_payment_type', paymentType).catch(console.warn);
  }, [paymentType, isLoaded]);

  // Solo limpiar en un logout REAL (habia sesion y dejo de haberla).
  // El `user` null transitorio del arranque (Firebase aun resolviendo)
  // no debe borrar de memoria el modo/carrito restaurados del
  // almacenamiento: eso era otra perdida de persistencia al abrir.
  const prevUserRef = useRef(null);
  useEffect(() => {
    if (!user && isLoaded && prevUserRef.current) {
      setAllCarts({ default: [] });
      setWaiterActiveSession(null);
      setActiveStaffModeState(null);
      setPaymentType('Efectivo');
    }
    prevUserRef.current = user;
  }, [user, isLoaded]);

  // R5: el modo de empleado en servidor manda sobre el local al
  // iniciar sesion (misma cuenta = mismo modo en todo aparato).
  // Se aplica una sola vez por cuenta+valor; undefined = el servidor
  // aun no tiene valor registrado y no se pisa lo local.
  const lastServerModeKeyRef = useRef(null);
  useEffect(() => {
    if (!email || staffModeServer === undefined) return;
    const key = `${email}|${staffModeServer || ''}`;
    if (lastServerModeKeyRef.current === key) return;
    lastServerModeKeyRef.current = key;
    const target = staffModeServer || null;
    setActiveStaffModeState(target);
    if (target !== 'mesero') setWaiterActiveSession(null);
    AsyncStorage.setItem('@dsicario_staff_mode', target || '').catch(() => {});
  }, [email, staffModeServer]);

  const addToCart = (product) => {
    updateActiveCart((prevCart) => {
      const prodId = product.id || product.ID_Producto || product.id_producto;
      const isPre = !!product.isPreOrder;
      const note = (product.orderNote || '').trim();
      const cartItemId = `${prodId}_${isPre ? 'pre' : 'norm'}_${note}`;
      const existing = prevCart.find(item => item.cartItemId === cartItemId);
      if (existing) return prevCart.map(item => item.cartItemId === cartItemId ? { ...item, quantity: item.quantity + (product.quantity || 1) } : item);
      return [...prevCart, { ...product, quantity: product.quantity || 1, id: prodId, cartItemId, isPreOrder: isPre }];
    });
  };

  const removeFromCart = (id) => updateActiveCart(p => p.filter(i => i.cartItemId !== id));
  const clearCart = () => updateActiveCart([]);
  
  const updateCartItemQuantity = (cartItemId, quantity) => {
    updateActiveCart(prev => prev.map(item => 
      item.cartItemId === cartItemId ? { ...item, quantity: Math.max(1, quantity) } : item
    ));
  };

  const updateCartItemNote = (cartItemId, note) => {
    updateActiveCart(prev => prev.map(item => 
      item.cartItemId === cartItemId ? { ...item, orderNote: note } : item
    ));
  };

  const getTotalCost = () => cart.reduce((t, i) => t + ((parseFloat(i.descuento) > 0 ? parseFloat(i.precio) * (1 - i.descuento/100) : parseFloat(i.precio)) * i.quantity), 0);
  const getTotalItems = () => cart.reduce((t, i) => t + i.quantity, 0);

  const cartValue = React.useMemo(() => ({
    cart, addToCart, removeFromCart, clearCart, getTotalCost, getTotalItems,
    updateCartItemQuantity, updateCartItemNote,
    businessInfo, updateBusinessInfo, refreshBusiness,
    waiterActiveSession, setWaiterActiveSession,
    activeStaffMode, setActiveStaffMode,
    isWaiterMode: activeStaffMode === 'mesero', // Compatibilidad hacia atrás
    isSubmitting,
    // Estos tres estados se declaraban arriba pero NO se exponían, así que
    // CartScreen, useCheckout y ConfigExchangeRatesScreen los recibían como
    // `undefined`. Se incluyen ahora (con alias) para no romper los call sites.
    paymentType, setPaymentType,
    exchangeRates,
    updateExchangeRates: setExchangeRates, // alias que espera ConfigExchangeRatesScreen
    deliveryRates, setDeliveryRates,
    getCartSummary: () => ({ items: cart, totalItems: getTotalItems(), totalCost: getTotalCost(), isEmpty: cart.length === 0 }),
    isInCart: (id) => cart.some(i => i.id === id),
    getProductQuantity: (id) => cart.find(i => i.id === id)?.quantity || 0,
  }), [cart, businessInfo, waiterActiveSession, activeStaffMode, isSubmitting,
       paymentType, exchangeRates, deliveryRates]);

  return <CartContext.Provider value={cartValue}>{children}</CartContext.Provider>;
};

// --- DATA SYNC PROVIDER ---
export const DataSyncProvider = ({ children }) => {
  const { email, role, userId, username } = useUser();
  const userContextRef = useRef({ email, role, userId, username });

  // Actualizar ref cuando cambie el contexto de usuario
  useEffect(() => {
    userContextRef.current = { email, role, userId, username };
  }, [email, role, userId, username]);

  const [users, setUsers] = useState([]);
  const prevKitchenOrdersRef = useRef([]);
  const prevInventoryRef = useRef([]);
  // Antiduplicado realtime↔polling: misma clave avisada una sola vez.
  const notifiedKeysRef = useRef(new Set());
  const markNotified = useCallback((key) => {
    const s = notifiedKeysRef.current;
    if (s.has(key)) return false;
    s.add(key);
    if (s.size > 300) {
      const first = s.values().next().value;
      s.delete(first);
    }
    return true;
  }, []);
  const [kitchenOrders, setKitchenOrders] = useState([]);
  const [deliveries, setDeliveries] = useState([]);
  const [tables, setTables] = useState([]); // 👈 Agregado
  const [isSyncing, setIsSyncing] = useState(false);
  // DeliveryTrackingScreen y RiderScreen lo leen para arrancar su setInterval de
  // refresco. No estaba expuesto, así que era siempre `undefined` y el polling
  // nunca se creaba. Default true para recuperar ese comportamiento.
  // KitchenScreen lo alterna con el interruptor ON/OFF de su cabecera.
  const [isAutoSyncEnabled, setIsAutoSyncEnabledState] = useState(true);
  const setIsAutoSyncEnabled = useCallback((value) => {
    setIsAutoSyncEnabledState(value);
    AsyncStorage.setItem('@dsicario_autosync', value ? '1' : '0').catch(console.warn);
  }, []);
  // Ref para que el intervalo global (creado una sola vez, deps []) pueda leer
  // el valor actual sin tener que recrearse en cada toggle.
  const autoSyncRef = useRef(true);
  useEffect(() => { autoSyncRef.current = isAutoSyncEnabled; }, [isAutoSyncEnabled]);

  // Restaurar la preferencia guardada
  useEffect(() => {
    AsyncStorage.getItem('@dsicario_autosync')
      .then(v => { if (v !== null) setIsAutoSyncEnabledState(v === '1'); })
      .catch(() => {});
  }, []);

  // Realtime: alerta de stock bajo al instante del cruce (sin esperar
  // el ciclo de 60s). Misma foto previa que el polling (prevInventoryRef)
  // para no duplicar; el polling queda como respaldo si se cae el socket.
  useEffect(() => {
    const roleLowRt = (role || '').toLowerCase();
    const isAdminOwnerRt = roleLowRt.includes('admin') || roleLowRt.includes('owner') || roleLowRt.includes('administrador');
    if (!isAdminOwnerRt || !userId) return undefined;

    let channel;
    try {
      const supabase = getSupabaseClient();
      channel = supabase
        .channel('stock-low-alerts')
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'almacen' }, (payload) => {
          try {
            const row = payload.new || {};
            const id = String(row.idmp || '');
            if (!id) return;
            const prevItem = prevInventoryRef.current.find(p => String(p.id) === id);
            const newStock = parseFloat(row.cant_en_almacen) || 0;
            const newMin = parseFloat(row.stock_minimo) || 0;
            if (prevItem) {
              const prevMin = prevItem.stockMinimo > 0 ? prevItem.stockMinimo : 10;
              const effMin = newMin > 0 ? newMin : 10;
              const wasNormal = prevItem.stockActual >= prevMin;
              const nowLow = newStock < effMin;
              if (wasNormal && nowLow) {
                NotificationService.sendLocalNotification(
                  '⚠️ Stock bajo',
                  `${String(row.materia_prima || prevItem.nombre || '').trim()}: ${newStock} (mínimo ${effMin})`,
                  {},
                  { force: true }
                );
              }
              prevInventoryRef.current = prevInventoryRef.current.map(p =>
                String(p.id) === id
                  ? { ...p, stockActual: newStock, stockMinimo: newMin, stockMaximo: parseFloat(row.stock_maximo) || 0, cantidadUnidades: parseFloat(row.cant_de_und) || p.cantidadUnidades }
                  : p
              );
            }
          } catch (e) {}
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') console.log('[Realtime] alertas de stock activo');
        });
    } catch (e) {
      console.log('[Realtime] no disponible:', e?.message);
    }

    return () => {
      if (channel) {
        try { getSupabaseClient().removeChannel(channel); } catch (e) {}
      }
    };
  }, [role, userId]);

  // Realtime: pedidos/detalle al instante (nuevo pedido a staff, estado
  // al cliente, listo de cocina, repartidor y cancelacion) + refresco
  // inmediato de listas. Dedupe compartido con el polling (markNotified);
  // el polling de 60s queda como respaldo si el socket se cae.
  useEffect(() => {
    if (!userId) return undefined;
    let channel;
    try {
      const supabase = getSupabaseClient();
      const isStaffNow = () => {
        const r = String(userContextRef.current?.role || '').toLowerCase();
        return ['admin', 'owner', 'staff', 'mesero', 'cocina', 'delivery', 'repartidor'].some((x) => r.includes(x));
      };
      const isMineRow = (row) => {
        const c = userContextRef.current || {};
        const myEmail = String(c.email || '').toLowerCase().trim();
        const rowEmail = String(row.email || '').toLowerCase().trim();
        if (myEmail && rowEmail && myEmail === rowEmail) return true;
        return !!c.userId && !!row.id_usuario && String(row.id_usuario).trim() === String(c.userId).trim();
      };

      channel = supabase
        .channel('orders-realtime')
        // Todo lo que vive en el servidor se comporta como AppSheet
        // (R13): cambio en un aparato = reflejo al instante en todos.
        // El refresco es global (invalida cache + sync), sin importar
        // que tabla haya cambiado, para que ningun dato quede atrapado.
        .on('postgres_changes', { event: '*', schema: 'public', table: 'productos' }, () => {
          // ProductsProvider (hijo) es dueño del catálogo: se dispara
          // vía el puente registrado, no una función de este ámbito.
          try { invalidateWholeDataCache(); triggerProductsRefresh().catch(() => {}); } catch (e) {}
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'almacen' }, () => {
          try { invalidateWholeDataCache(); triggerProductsRefresh().catch(() => {}); syncAllData(); } catch (e) {}
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'recetas' }, () => {
          try { invalidateWholeDataCache(); triggerProductsRefresh().catch(() => {}); } catch (e) {}
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'usuarios' }, () => {
          try { invalidateWholeDataCache(); syncAllData(); } catch (e) {}
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tratos' }, () => {
          try { invalidateWholeDataCache(); triggerProductsRefresh().catch(() => {}); syncAllData(); } catch (e) {}
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pedidos' }, (payload) => {
          try {
            const row = payload.new || {};
            const idStr = String(row.id_pedido || '');
            if (!idStr) return;
            const estadoLow = String(row.estado || '').toLowerCase();
            const isProposal = estadoLow.includes('propuesta') || estadoLow.includes('proposal');
            if (!isProposal && isStaffNow() && !isMineRow(row) && markNotified(`new:${idStr}`)) {
              NotificationService.sendLocalNotification(
                '¡Nuevo Pedido! 🔔',
                `El pedido #${idStr} acaba de ingresar.`,
                {},
                { force: true }
              );
            }
            apiCache.kitchenOrders.timestamp = 0;
            syncAllData();
          } catch (e) {}
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pedidos' }, (payload) => {
          try {
            const row = payload.new || {};
            const idStr = String(row.id_pedido || '');
            if (!idStr) return;
            const prev = prevKitchenOrdersRef.current.find(o => String(o.ID_Pedido || o.id) === idStr);
            if (prev) {
              const mapped = STATUS_MAP.fromExcel(row.estado || '');
              const mine = isMineRow(row);
              const staffNow = isStaffNow();
              if (mine && !staffNow && mapped !== prev.estado && markNotified(`status:${idStr}:${mapped}`)) {
                NotificationService.notifyOrderStatus(idStr, mapped, null);
              }
              const readyStates = ['ready', 'listo'];
              const wasReady = readyStates.some(s => String(prev.estado || '').toLowerCase().includes(s));
              const isNowReady = readyStates.some(s => String(mapped || '').toLowerCase().includes(s));
              if (isNowReady && !wasReady && markNotified(`ready:${idStr}`)) {
                notifyOrderReady({
                  id: idStr,
                  cliente: row.cliente || '',
                  mesa_nombre: row.id_mesa ? `Mesa ${row.id_mesa}` : '',
                });
              }
              const newEstadoLow = String(mapped || '').toLowerCase();
              if ((newEstadoLow === 'cancelled' || newEstadoLow === 'cancelado_cliente') && staffNow && !mine && markNotified(`cancel:${idStr}:${mapped}`)) {
                NotificationService.sendLocalNotification(
                  '❌ Pedido Cancelado',
                  `El pedido #${idStr} fue cancelado por el cliente.`,
                  {},
                  { force: true }
                );
              }
              const newRider = String(row.id_rider || '');
              const prevRider = String(prev.ID_Rider || prev.id_repartidor || '');
              if (newRider && newRider !== prevRider && mine && !staffNow && markNotified(`rider:${idStr}:${newRider}`)) {
                NotificationService.sendLocalNotification(
                  'Repartidor Asignado 🛵',
                  `Un repartidor ha tomado tu pedido #${idStr}.`,
                  {},
                  { force: true }
                );
              }
              prevKitchenOrdersRef.current = prevKitchenOrdersRef.current.map(o =>
                String(o.ID_Pedido || o.id) === idStr ? { ...o, estado: mapped, Estado: mapped, status: mapped, ID_Rider: row.id_rider || o.ID_Rider } : o
              );
            }
            apiCache.kitchenOrders.timestamp = 0;
            syncAllData();
          } catch (e) {}
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'pedido_detalle' }, () => {
          try { apiCache.kitchenOrders.timestamp = 0; syncAllData(); } catch (e) {}
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') console.log('[Realtime] pedidos activo');
        });
    } catch (e) {
      console.log('[Realtime] pedidos no disponible:', e?.message);
    }

    return () => {
      if (channel) {
        try { getSupabaseClient().removeChannel(channel); } catch (e) {}
      }
    };
  }, [userId]);
  const isSyncingRef = useRef(false);
  const mountedRef = useRef(false);

  if (!mountedRef.current) {
    mountedRef.current = true;
  }

  const syncAllData = async () => {
    if (isSyncingRef.current) return; // ✅ Usa ref, no estado (evita stale closure)
    isSyncingRef.current = true;
    setIsSyncing(true);
    try {
      // 👈 Sincronizar acciones offline previas
      await syncOfflineActions();
      
      const currentRole = userContextRef.current.role || '';
      const isStaff = ['admin', 'owner', 'staff', 'mesero', 'delivery', 'repartidor'].includes(currentRole.toLowerCase());

      // 🚀 Optimización de Recursos: Los clientes normales no descargan las tablas, deliveries y usuarios
      const [u, k, t, d] = await Promise.all([
        isStaff ? fetchAllUsers().catch(() => []) : Promise.resolve([]), 
        fetchKitchenOrders().catch(() => []),
        isStaff ? fetchTables().catch(() => []) : Promise.resolve([]),
        isStaff ? fetchDeliveries().catch(() => []) : Promise.resolve([])
      ]);

      // 🛎️ Lógica de Notificaciones 🛎️
      // Filtrar pedidos en estado Propuesta — no son visibles hasta que el cliente pague
      const visibleOrders = k.filter(o => {
        const st = (o.estado || '').toLowerCase();
        return !st.includes('proposal') && !st.includes('propuesta');
      });

      if (prevKitchenOrdersRef.current.length > 0) {
        visibleOrders.forEach(newOrder => {
          const oldOrder = prevKitchenOrdersRef.current.find(o => o.ID_Pedido === newOrder.ID_Pedido);
          
          const currentUserEmail = userContextRef.current.email;
          const currentUserId = userContextRef.current.userId;
          const currentRole = userContextRef.current.role;

          // 1. Notificación a Empleados (nuevo pedido)
          // OJO: aviso local de este aparato. Si quien pide es esta misma
          // cuenta (p. ej. pruebas en Vista Cliente con cuenta admin), el
          // aviso de empleado NO debe salir aqui: le llega al negocio en
          // sus aparatos de staff, no a quien hizo el pedido.
          const _roleLowerNewOrder = (currentRole || '').toLowerCase();
          const _isStaffNewOrder = ['admin', 'administrador', 'owner', 'staff', 'emplead', 'mesero', 'cocina', 'delivery', 'repartidor'].some((r) => _roleLowerNewOrder.includes(r));
          const _orderEmailNew = (newOrder.email || newOrder.Email || '').toLowerCase().trim();
          const _myEmailNew = (currentUserEmail || '').toLowerCase().trim();
          const _newOrderIsMine = (_orderEmailNew && _myEmailNew && _orderEmailNew === _myEmailNew) ||
            (newOrder.userId && currentUserId && String(newOrder.userId) === String(currentUserId)) ||
            (newOrder.ID_User && currentUserId && String(newOrder.ID_User) === String(currentUserId));
          if (!oldOrder && _isStaffNewOrder && !_newOrderIsMine && markNotified('new:' + newOrder.ID_Pedido)) {
            NotificationService.sendLocalNotification(
              '¡Nuevo Pedido! 🔔',
              `El pedido #${newOrder.ID_Pedido} acaba de ingresar.`,
              {},
              { force: true }
            );
          }

          if (oldOrder) {
            // ✅ FIX: api.js normaliza el email a minúscula en el campo 'email'
            // Comparamos ambos campos por si alguna versión usa Email (capital)
            const normalizedEmail = (currentUserEmail || '').toLowerCase().trim();
            const orderEmail = (
              newOrder.email ||
              (newOrder.Email ? newOrder.Email.toLowerCase() : '') ||
              ''
            ).trim();
            const isMyOrder = (
              (orderEmail && normalizedEmail && orderEmail === normalizedEmail) ||
              (newOrder.userId && currentUserId && String(newOrder.userId) === String(currentUserId))
            );

            // 2. Notificación al cliente (Cambio de estado)
            if (oldOrder.estado !== newOrder.estado) {
              const wasProposal = (oldOrder.estado || '').toLowerCase().includes('proposal') || (oldOrder.estado || '').toLowerCase().includes('propuesta');
              const isNowPending = (newOrder.estado || '').toLowerCase() === 'pending' || (newOrder.estado || '').toLowerCase() === 'pendiente';
              const skipNotify = wasProposal && isNowPending;

              if (isMyOrder && !_isStaffNewOrder && !skipNotify && markNotified(`status:${newOrder.ID_Pedido}:${newOrder.estado}`)) {
                console.log('[🔔 Notify] Estado cambió:', oldOrder.estado, '->', newOrder.estado, '| Pedido:', newOrder.ID_Pedido);
                NotificationService.notifyOrderStatus(
                  newOrder.ID_Pedido,
                  newOrder.estado,
                  null
                );
              }

              // 3. Notificación cocina→mesero cuando un pedido queda listo
              const readyStates = ['ready', 'listo', '✅ listo', 'preparado'];
              const isNowReady = readyStates.some(s => (newOrder.estado || '').toLowerCase().includes(s));
              const wasReady   = readyStates.some(s => (oldOrder.estado  || '').toLowerCase().includes(s));
              if (isNowReady && !wasReady && markNotified(`ready:${newOrder.ID_Pedido}`)) {
                notifyOrderReady({
                  id: newOrder.ID_Pedido,
                  cliente: newOrder.cliente || newOrder.Nombre || '',
                  mesa_nombre: newOrder.mesa_nombre || newOrder.Mesa || '',
                });
              }

              // 4. Notificación al admin/staff cuando el cliente cancela
              const isCancelled = newOrder.estado === 'cancelled' || newOrder.estado === 'cancelado_cliente';
              if (isCancelled && _isStaffNewOrder && !isMyOrder && markNotified(`cancel:${newOrder.ID_Pedido}:${newOrder.estado}`)) {
                NotificationService.sendLocalNotification(
                  '❌ Pedido Cancelado',
                  `El pedido #${newOrder.ID_Pedido} fue cancelado por el cliente.`,
                  {},
                  { force: true }
                );
              }
            }

            // 3. Notificación al cliente (Repartidor asignado)
            if (oldOrder.ID_Rider !== newOrder.ID_Rider && newOrder.ID_Rider && isMyOrder && !_isStaffNewOrder && markNotified(`rider:${newOrder.ID_Pedido}:${newOrder.ID_Rider}`)) {
              NotificationService.sendLocalNotification(
                'Repartidor Asignado 🛵',
                `Un repartidor ha tomado tu pedido #${newOrder.ID_Pedido}.`
              );
            }
          }
        });
      }
      prevKitchenOrdersRef.current = visibleOrders;

      // 📦 Alerta de stock bajo (solo admin/owner, solo en el cruce):
      // avisa una vez cuando un insumo pasa de normal a bajo stock;
      // no repite mientras siga bajo y se rearma al volver sobre el minimo.
      if (isStaff) {
        try {
          const almNow = await fetchAlmacen();
          const prevAlm = prevInventoryRef.current;
          const roleLowSync = (currentRole || '').toLowerCase();
          const isAdminOwnerSync = roleLowSync.includes('admin') || roleLowSync.includes('owner') || roleLowSync.includes('administrador');
          if (isAdminOwnerSync && prevAlm.length > 0) {
            almNow.forEach(item => {
              const prevItem = prevAlm.find(p => String(p.id) === String(item.id));
              if (!prevItem) return;
              const prevMin = prevItem.stockMinimo > 0 ? prevItem.stockMinimo : 10;
              const newMin = item.stockMinimo > 0 ? item.stockMinimo : 10;
              const wasNormal = prevItem.stockActual >= prevMin;
              const nowLow = item.stockActual < newMin;
              if (wasNormal && nowLow) {
                NotificationService.sendLocalNotification(
                  '⚠️ Stock bajo',
                  `${item.nombre}: ${item.stockActual} (mínimo ${newMin})`,
                  {},
                  { force: true }
                );
              }
            });
          }
          prevInventoryRef.current = almNow;
        } catch (e) {}
      }

      setUsers(prev => {
        const same = prev.length === u.length && prev.every((p, i) => JSON.stringify(p) === JSON.stringify(u[i]));
        return same ? prev : u;
      }); 
      setKitchenOrders(prev => {
        const same = prev.length === visibleOrders.length && prev.every((p, i) => JSON.stringify(p) === JSON.stringify(visibleOrders[i]));
        return same ? prev : visibleOrders;
      });
      setTables(prev => {
        const same = prev.length === t.length && prev.every((p, i) => JSON.stringify(p) === JSON.stringify(t[i]));
        return same ? prev : t;
      });
      setDeliveries(prev => {
        const same = prev.length === d.length && prev.every((p, i) => JSON.stringify(p) === JSON.stringify(d[i]));
        return same ? prev : d;
      }); 
    } catch (e) {
      console.error('Sync Error:', e);
    } finally { 
      isSyncingRef.current = false; // ✅ Liberar el ref guard
      setIsSyncing(false); 
    }
  };

  useEffect(() => { 
    NotificationService.requestPermissions().catch(console.warn);

    // El registro de tokens se movió a su propio useEffect dependiente de userId

    mountedRef.current = true;
    syncAllData();
    
    // Sondeo ligero SOLO en primer plano: garantiza que los pedidos y
    // cambios se vean entre dispositivos aunque el realtime no llegue.
    // En segundo plano no corre (el sistema no mata el proceso).
    let appState = AppState.currentState;
    const SYNC_INTERVAL_MS = 20000;
    const interval = setInterval(() => {
      if (appState === 'active' && mountedRef.current && autoSyncRef.current) {
        syncAllData();
      }
    }, SYNC_INTERVAL_MS);
    const handleAppStateChange = (nextState) => {
      appState = nextState;
      if (nextState === 'active' && mountedRef.current && autoSyncRef.current) {
        syncAllData();
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);

    let unsubFCM = null;
    onFCMForegroundMessage((payload) => {
      const { title, body } = payload.notification || {};
      if (title) NotificationService.sendLocalNotification(title, body || '');
    }).then((u) => { unsubFCM = u; });

    return () => {
      mountedRef.current = false;
      clearInterval(interval);
      subscription.remove();
      if (typeof unsubFCM === 'function') unsubFCM();
    };
  }, []);


  // ── Auto-guardado del Token Push al iniciar sesión ──
  useEffect(() => {
    const isNative = Platform.OS !== 'web';
    const hasValidUserId = userId && userId !== 'N/A' && userId.trim() !== '';

    if (!hasValidUserId) return; // Esperar hasta tener un userId real

    (async () => {
      let savedToken = null;

      // En nativo (Expo), usamos registerForPushNotifications
      try {
        const token = await registerForPushNotifications();
        console.log('[PushReg] Token Expo obtenido:', token || 'null');
        if (token) savedToken = token;
      } catch (e) {
        console.warn('[PushReg] Error obteniendo token Expo:', e);
      }

      // En web también intentamos FCM
      if (!savedToken && !isNative) {
        try {
          const fcmToken = await getFCMToken();
          if (typeof window !== 'undefined') window.__FCM_TOKEN__ = fcmToken || null;
          console.log('[PushReg] Token FCM obtenido:', fcmToken || 'null');
          if (fcmToken) savedToken = '{FCM}' + fcmToken;
        } catch (e) {
          console.warn('[PushReg] Error FCM token:', e);
        }
      }

      if (savedToken) {
        const targetSheet = role?.toLowerCase() === 'delivery' ? 'Deliverys' : 'Usuarios';
        const idField = role?.toLowerCase() === 'delivery' ? 'ID_Delivery' : 'ID_User';
        await savePushToken(userId, savedToken, targetSheet, idField, username);
        console.log(`[PushReg] ✅ Token guardado automáticamente para ${username}`);
      } else {
        console.warn('[PushReg] ⚠️ No se obtuvo ningún token.');
        if (Platform.OS === 'android') {
          ToastAndroid.show('No se pudo generar Token de notificaciones', ToastAndroid.SHORT);
        }
      }
    })();
  }, [userId, role, username]);


  const value = React.useMemo(() => ({ 
    users, setUsers, 
    kitchenOrders, setKitchenOrders, 
    deliveries, setDeliveries,
    tables, setTables, // 👈 Expuesto en el contexto
    isSyncing, syncAllData,
    isAutoSyncEnabled, setIsAutoSyncEnabled,
  }), [users, kitchenOrders, deliveries, tables, isSyncing, isAutoSyncEnabled, setIsAutoSyncEnabled]);

  return <DataSyncContext.Provider value={value}>{children}</DataSyncContext.Provider>;
};

export const useProducts = () => useContext(ProductsContext);
export const useCart = () => useContext(CartContext);
export const useDataSync = () => useContext(DataSyncContext);
