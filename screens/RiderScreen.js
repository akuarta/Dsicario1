import { showAlert } from '../utils/showAlert';
import { openChat, RIDER_GREETING_KEY, DEFAULT_RIDER_GREETING } from './ChatScreen';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import QRCode from 'react-native-qrcode-svg';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Linking,
  StatusBar,
  Modal,
  TextInput,
  Switch,
  Platform
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome5, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import { fetchRiderOrders, fetchRiderStats, updateOrderStatus, pickupOrder, formatPrice, updateDelivery, pingRider, getRouteDetails, getOptimizedMultiStopRoute, decodePolyline, mapOrderData, setUserAvailability } from '../utils/api';
import { registerForPushNotifications, saveRiderPushToken, setupNotificationResponseListener } from '../utils/notifications';
import { updateRiderLocation } from '../utils/locationService';
import { useDataSync } from '../contexts/AppContext';
import GlassPanel from '../components/GlassPanel';
import TratoCard from '../components/ui/TratoCard';
import { fetchSheetRows, gasPost } from '../utils/apiCore';
import { getProposalAgeMs, CHECKOUT_TTL_MS } from '../utils/checkoutSession';
import { LinearGradient } from 'expo-linear-gradient';
import { darkMapStyle, lightMapStyle } from '../constants/MapStyles';
const MapView = Platform.OS !== 'web' ? require('react-native-maps').default : null;
const MapProvider = Platform.OS === 'android' ? require('react-native-maps').PROVIDER_GOOGLE : undefined;
const Polyline = Platform.OS !== 'web' ? require('react-native-maps').Polyline : null;
const Marker = Platform.OS !== 'web' ? require('react-native-maps').Marker : null;
import { useUser } from '../contexts/UserContext';
import { useAuth } from '../contexts/AuthContext';
import { useIsFocused } from '@react-navigation/native';
import { CONFIG } from '../constants/Config';

// Componente estable para centrar el mapa Leaflet en web (definido a nivel de módulo para evitar remontajes)
const LeafletMapCenterer = ({ useMap, routeSegments, currentRegion, isLoadingRoutes }) => {
  const map = useMap();
  useEffect(() => {
    if (routeSegments.length > 0) {
      const allLatLngs = [
        [CONFIG.STORE_LOCATION.latitude, CONFIG.STORE_LOCATION.longitude],
        ...routeSegments.filter(s => s.points.length > 0).flatMap(s =>
          s.points.map(p => [p.latitude, p.longitude])
        ),
      ];
      map.fitBounds(allLatLngs, { padding: [60, 60], maxZoom: 15 });
    } else if (!isLoadingRoutes) {
      map.flyTo([currentRegion?.latitude || CONFIG.STORE_LOCATION.latitude, currentRegion?.longitude || CONFIG.STORE_LOCATION.longitude], 14, { duration: 1 });
    }
  }, [routeSegments, isLoadingRoutes, currentRegion, map]);
  return null;
};

const RiderScreen = ({ navigation, route }) => {
  const { user, logout } = useAuth();
  const { username, userId: contextUserId, isClientMode } = useUser();
  const isFocused = useIsFocused();
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const riderId = route.params?.riderId || contextUserId || 'DLV01';
  const [riderTratos, setRiderTratos] = useState([]);
  const expiredTratosRef = useRef(new Set());
  const loadRiderTratos = useCallback(async () => {
    try {
      const rows = await fetchSheetRows('Tratos');
      // Identidad del rider: sus tratos son los asignados a SU id O a SU
      // email. Antes solo el id corto (DS01) y una cuenta rider distinta
      // (DLV01) veia la lista vacia aunque el servidor si los tuviera.
      const myIds = new Set([
        String(riderId || '').trim().toLowerCase(),
        String(contextUserId || '').trim().toLowerCase(),
        String(user?.email || '').trim().toLowerCase(),
      ].filter(Boolean));
      const mine = (rows || []).filter(r => {
        const rid = String(r.id_rider || r.ID_Rider || '').trim().toLowerCase();
        if (rid && myIds.has(rid)) return true;
        const em = String(r.email || r.Email || '').trim().toLowerCase();
        return !!em && myIds.has(em);
      });
      // Trato aceptado sin pedido formal y vencido = el cliente perdio
      // el pedido (app cerrada/sin reanudar): cancelarlo en el servidor
      // y recien entonces reflejarlo aqui; el rider deja de esperar.
      for (const r of mine) {
        const st = String(r.estado || r.Estado || '').toLowerCase().trim();
        const formal = String(r.id_pedido_formal || r.ID_Pedido_Formal || '').trim();
        const tid = String(r.id_pedido || r.ID_Pedido || r.id_trato || r.ID_Trato || '').trim();
        if ((st !== 'aceptado' && st !== 'accepted') || formal || !/^ORD-/i.test(tid)) continue;
        if (expiredTratosRef.current.has(tid)) continue;
        const age = getProposalAgeMs({ id: tid, fecha: r.fecha || r.Fecha, hora: r.entrada || r.Entrada });
        if (age == null || age <= CHECKOUT_TTL_MS) continue;
        expiredTratosRef.current.add(tid);
        try {
          const res = await gasPost({
            action: 'UPSERT',
            sheet: 'Tratos',
            idField: 'ID_Trato',
            data: { ...r, ID_Trato: String(r.id_trato || r.ID_Trato || tid), Estado: 'cancelado' },
          });
          if (res?.success === false) throw new Error(res.message || 'UPSERT fallo');
          r.estado = 'cancelado';
          r.Estado = 'cancelado';
          console.warn('[Tratos] Trato abandonado cancelado:', tid);
          if (Platform.OS !== 'web') {
            const { ToastAndroid } = require('react-native');
            ToastAndroid.show(`Trato cancelado — Pedido #${tid.slice(-6)}`, ToastAndroid.LONG);
          }
        } catch (e) {
          expiredTratosRef.current.delete(tid);
          console.warn('[Tratos] expiracion fallo:', e?.message || e);
        }
      }
      setRiderTratos(mine.map(r => mapOrderData(r)));
      // Si la pestana TRATOS quedo restaurada sin tratos tuyos, no
      // atrapar al rider ahi: volver a RECOGER (donde hay trabajo).
      if (mine.length === 0) setActiveTab(prev => (prev === 'tratos' ? 'ready' : prev));
    } catch (e) { console.warn('[Tratos] load fallo:', e?.message || e); }
  }, [riderId, contextUserId, user?.email]);
  useEffect(() => { loadRiderTratos(); }, [loadRiderTratos]); 
  const [orders, setOrders] = useState([]);
  const [stats, setStats] = useState({ 
    cartera: 0, 
    deuda: 0, 
    cupo: 0, 
    nombre: user?.displayName || user?.email?.split('@')[0] || 'Repartidor', 
    id_repartidor: riderId,
    activo: false 
  });
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState('ready');
  const defaultRegion = { latitude: CONFIG.STORE_LOCATION.latitude, longitude: CONFIG.STORE_LOCATION.longitude, latitudeDelta: 0.0922, longitudeDelta: 0.0421 };
  const [currentRegion, setCurrentRegion] = useState(defaultRegion);
  const [locationPermission, setLocationPermission] = useState(null);
  const [MapComponents, setMapComponents] = useState(null);
  const [routeSegments, setRouteSegments] = useState([]); // [ { points: [{lat,lng},...], orderId, cliente } ]
  const [isLoadingRoutes, setIsLoadingRoutes] = useState(false);
  const mapRef = useRef(null);

  // Helper para extraer coordenadas de la dirección de una orden ("lat,lng")
  const parseOrderCoords = useCallback((direccion) => {
    if (!direccion || typeof direccion !== 'string') return null;
    const coordsMatch = direccion.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
    if (coordsMatch) {
      const lat = parseFloat(coordsMatch[1]);
      const lng = parseFloat(coordsMatch[2]);
      if (!isNaN(lat) && !isNaN(lng)) {
        return { latitude: lat, longitude: lng };
      }
    }
    return null;
  }, []);

  // Obtener la ubicación actual de forma optimizada y robusta
  useEffect(() => {
    const fetchLocation = async () => {
      if (locationPermission === true) {
        try {
          // Intentar obtener primero la última ubicación conocida (rápida, sin consumo excesivo)
          let lastLoc = await Location.getLastKnownPositionAsync({});
          if (lastLoc && lastLoc.coords) {
            setCurrentRegion({
              latitude: lastLoc.coords.latitude,
              longitude: lastLoc.coords.longitude,
              latitudeDelta: 0.015,
              longitudeDelta: 0.015,
            });
          }
          
          // Luego intentar refrescar con la ubicación precisa balanceada
          const preciseLoc = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          });
          if (preciseLoc && preciseLoc.coords) {
            setCurrentRegion({
              latitude: preciseLoc.coords.latitude,
              longitude: preciseLoc.coords.longitude,
              latitudeDelta: 0.015,
              longitudeDelta: 0.015,
            });
          }
        } catch (e) {
          console.warn('Error al obtener la geolocalización:', e);
        }
      }
    };
    fetchLocation();
  }, [locationPermission]);

  // Cargar componentes de Leaflet para Web dinámicamente
  useEffect(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);

      import('react-leaflet').then(mod => setMapComponents(mod));

      return () => {
        try { document.head.removeChild(link); } catch (e) {}
      };
    }
  }, []);

  // Calcular rutas desde el local hasta cada pedido activo con coordenadas
  const loadRoutes = useCallback(async (activeOrders) => {
    const ordersWithCoords = activeOrders.filter(o => parseOrderCoords(o.direccion));
    if (ordersWithCoords.length === 0) { setRouteSegments([]); return; }
    setIsLoadingRoutes(true);
    try {
      const destinations = ordersWithCoords.map(o => parseOrderCoords(o.direccion));
      const routeData = await getOptimizedMultiStopRoute(CONFIG.STORE_LOCATION, destinations);
      
      if (!routeData || !routeData.polyline) {
        setRouteSegments([]);
        setIsLoadingRoutes(false);
        return;
      }

      const points = decodePolyline(routeData.polyline);
      
      // Construir segmentos de ruta ordenados
      const valid = [];
      const waypointOrder = routeData.waypointOrder || [];
      
      // El waypointOrder mapea el índice original (0 a N-1, donde N es número de destinos intermedios)
      // al orden óptimo. El último destino siempre es el último (índice N).
      let sortedDestinations = [];
      if (waypointOrder.length > 0) {
        waypointOrder.forEach(idx => {
          sortedDestinations.push(ordersWithCoords[idx]);
        });
        // Agregar el destino final
        sortedDestinations.push(ordersWithCoords[ordersWithCoords.length - 1]);
      } else {
        sortedDestinations = [...ordersWithCoords];
      }

      // En la UI, mostramos la línea completa pero desglosamos los marcadores
      // Guardaremos la ruta completa en el primer elemento para dibujarla, y los demás solo los datos del pedido
      sortedDestinations.forEach((o, index) => {
        const dest = parseOrderCoords(o.direccion);
        valid.push({
          orderId: o.id,
          cliente: o.cliente,
          estado: o.estado,
          total: o.total,
          distance: index === 0 ? routeData.distance : '', // Solo mostramos distancia total en el primero o lo dividimos si queremos
          duration: index === 0 ? routeData.duration : '',
          dest,
          points: index === 0 ? points : [], // Dibujamos la polilínea completa solo 1 vez
          optimizedIndex: index + 1
        });
      });

      setRouteSegments(valid);

      // En nativo, ajustar el mapa para que entren todos los puntos
      if (Platform.OS !== 'web' && mapRef.current && valid.length > 0) {
        const allCoords = [
          CONFIG.STORE_LOCATION,
          ...points,
          ...valid.map(r => r.dest)
        ];
        setTimeout(() => {
          mapRef.current.fitToCoordinates(allCoords, {
            edgePadding: { top: 80, right: 60, bottom: 80, left: 60 },
            animated: true,
          });
        }, 600);
      }
    } catch (e) {
      console.warn('Error cargando rutas:', e);
    } finally {
      setIsLoadingRoutes(false);
    }
  }, [parseOrderCoords]);

  // Calcular rutas cuando se activa la pestaña RUTA o cuando cambian los pedidos
  useEffect(() => {
    if (activeTab === 'route') {
      const activeOrders = orders.filter(o =>
        ['ready', 'listo', 'on_the_way', 'transit', 'en camino'].includes(String(o.estado).toLowerCase().trim())
      );
      loadRoutes(activeOrders);
    }
  }, [activeTab, orders, loadRoutes]);

  // Centrar mapa nativo en ubicación del rider cuando no hay rutas
  useEffect(() => {
    if (activeTab === 'route' && routeSegments.length === 0 && !isLoadingRoutes && Platform.OS !== 'web' && mapRef.current) {
      mapRef.current.animateToRegion(currentRegion, 800);
    }
  }, [currentRegion, activeTab, routeSegments, isLoadingRoutes]);

  const { isAutoSyncEnabled } = useDataSync();
  const [showQR, setShowQR] = useState(false);
  const [activeQRData, setActiveQRData] = useState(null);
  const [selectedOrders, setSelectedOrders] = useState([]); // ✅ Estado para selección múltiple
  const [greetingEditorVisible, setGreetingEditorVisible] = useState(false);
  const [greetingText, setGreetingText] = useState(DEFAULT_RIDER_GREETING);
  const isFetchingRef = useRef(false); // ✅ Previene llamadas concurrentes que causan stack overflow

  // Editor del mensaje rápido (pulsación larga en el avión azul).
  const openGreetingEditor = async () => {
    try {
      const saved = await AsyncStorage.getItem(RIDER_GREETING_KEY);
      setGreetingText(saved && saved.trim() ? saved : DEFAULT_RIDER_GREETING);
    } catch (_) {
      setGreetingText(DEFAULT_RIDER_GREETING);
    }
    setGreetingEditorVisible(true);
  };

  const saveGreeting = async () => {
    const text = greetingText.trim();
    if (!text) return;
    try {
      await AsyncStorage.setItem(RIDER_GREETING_KEY, text);
    } catch (err) {
      console.error('[Rider] No se pudo guardar el mensaje rápido:', err);
    }
    setGreetingEditorVisible(false);
  };

  const resetGreeting = async () => {
    try {
      await AsyncStorage.removeItem(RIDER_GREETING_KEY);
    } catch (_) {}
    setGreetingText(DEFAULT_RIDER_GREETING);
    setGreetingEditorVisible(false);
  };

  // Sincronización de propuesta y contador
  const requestLocationPermission = async () => {
    if (Platform.OS !== 'web') {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        setLocationPermission(true);
      } else {
        setLocationPermission(false);
        console.warn('Location permission not granted');
      }
    }
  };

  useEffect(() => {
    requestLocationPermission();
  }, []);

  // La sincronizacion de propuestas vive en RiderProposalOverlay (App.js).
  // Aqui solo se detectaba para alimentar el modal duplicado que se elimino.

  const [lastAssignedCount, setLastAssignedCount] = useState(0);

  const loadData = async (silent = false) => {
    // ✅ Guard: si ya hay un fetch en curso, no lanzar otro (previene stack overflow)
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (!silent) setIsLoading(true);
    try {
      const [orderData, statData] = await Promise.all([
        fetchRiderOrders(riderId),
        fetchRiderStats(riderId, user?.email)
      ]);
      
      // Las propuestas ya no se rastrean aqui: RiderProposalOverlay las detecta
      // y las responde (incluido el auto-rechazo a los 20s). Si se rastrearan
      // aqui tambien, el polling de los 15s de esta pantalla marcaria el pedido
      // como visto sin abrir ningun modal.
      const currentAssigned = orderData.filter(o => 
          (String(o.id_repartidor || '').toLowerCase() === String(riderId).toLowerCase()) && 
          ['ready', 'on_the_way'].includes(String(o.estado).toLowerCase())
      ).length;

      if (currentAssigned > lastAssignedCount) {
          console.log('[RiderDebug] 🚚 ¡Nuevo pedido asignado detectado!');
          if (Platform.OS === 'web') {
            import('../utils/notifications').then(m => m.sendWebBrowserNotification({ cliente: 'Admin', total: 'Asignado', orderId: 'NEW' }));
          }
          console.log('[Rider] Nuevo pedido asignado');
      }
      setLastAssignedCount(currentAssigned);
      setOrders(orderData);
      setStats(statData);
    } catch (error) {
      console.error('Error loading rider data:', error);
    } finally {
      isFetchingRef.current = false;
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    let interval = null;
    if (isAutoSyncEnabled) {
      // ✅ 5 segundos — suficiente para detectar cambios sin saturar la API
      interval = setInterval(() => loadData(true), 15000);
    }
    const setupPushNotifications = async () => {
      const token = await registerForPushNotifications();
      if (token) await saveRiderPushToken(riderId, token);
    };
    setupPushNotifications();
    const unsubscribeNotif = setupNotificationResponseListener(() => loadData(true));
    return () => {
      if (interval) clearInterval(interval);
      unsubscribeNotif();
    };
  }, [isAutoSyncEnabled, riderId]);
  
  // 💓 Heartbeat / Ping: Mantener al rider online en las hojas de Excel
  useEffect(() => {
    // Si la pantalla no está enfocada o el usuario está en modo cliente, NO hacer ping
    if (!isFocused || isClientMode) {
      return;
    }

    // 🛡️ IMPORTANTE: No hacer ping si el ID es el valor por defecto o no es válido
    // Esto evita marcar como online a 'DLV01' si el contexto aún está sincronizando
    if (!riderId || riderId === 'N/A' || (riderId === 'DLV01' && !route.params?.riderId && contextUserId !== 'DLV01')) {
      console.log(`[RiderHeartbeat] ⏳ Esperando ID válido para iniciar ping... (Actual: ${riderId})`);
      return;
    }

    const performPing = async () => {
      console.log(`[RiderHeartbeat] 💓 Ping Activo para: ${riderId} (Context ID: ${contextUserId})`);
      try {
        await pingRider(riderId, user?.uid, username, user?.email);
      } catch (e) {
        console.warn('[RiderHeartbeat] Error en ping:', e);
      }
    };

    // Ping inmediato al detectar ID válido
    performPing();

    // Ping cada 45 segundos (un poco más frecuente para mayor fiabilidad)
    const interval = setInterval(performPing, 45000);
    
    return () => {
      console.log(`[RiderHeartbeat] 🛑 Deteniendo ping para: ${riderId}`);
      clearInterval(interval);
    };
  }, [riderId, contextUserId, user?.uid, username, isFocused, isClientMode]);

  // 🛵 Real-time GPS sharing when delivering
  useEffect(() => {
    const hasActiveDelivery = orders.some(o =>
      String(o.id_repartidor || '').toLowerCase() === String(riderId).toLowerCase() &&
      String(o.estado || '').toLowerCase() === 'on_the_way'
    );

    if (!hasActiveDelivery) return;

    let watchSubscription = null;

    const startTracking = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          console.warn('[GPS] Permission denied');
          return;
        }

        watchSubscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 20, timeInterval: 5000 },
          (position) => {
            const { latitude, longitude } = position.coords;
            const activeOrder = orders.find(o =>
              String(o.id_repartidor || '').toLowerCase() === String(riderId).toLowerCase() &&
              String(o.estado || '').toLowerCase() === 'on_the_way'
            );
            updateRiderLocation(riderId, latitude, longitude, activeOrder?.id || null);
          }
        );
      } catch (e) {
        console.warn('[GPS] Error starting tracking:', e.message);
      }
    };

    startTracking();

    return () => {
      if (watchSubscription) watchSubscription.remove();
    };
  }, [orders, riderId]);

  // Cerrar Modal QR si el pedido se confirma (desde el lado del cliente)
  useEffect(() => {
    if (showQR && activeQRData) {
      try {
        const payload = JSON.parse(activeQRData);
        const currentOrder = orders.find(o => String(o.id) === String(payload.orderId));
        if (currentOrder && (String(currentOrder.estado).toLowerCase() === 'delivered' || String(currentOrder.estado).toLowerCase() === 'entregado')) {
          setShowQR(false);
          setActiveQRData(null);
          if (Platform.OS !== 'web') {
             console.log('[Rider] Cliente confirmó recepción');
          }
        }
      } catch (e) {
        console.error("Error parsing QR payload in effect:", e);
      }
    }
  }, [orders, showQR, activeQRData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadData(true), loadRiderTratos()]);
    setRefreshing(false);
  }, [loadRiderTratos]);

  const toggleAvailability = async (value) => {
    try {
      // Usar los datos completos del rider para no perder info al actualizar
      const updatedRider = { 
        ...stats.fullData, 
        id_delivery: riderId, 
        id: riderId, 
        activo: value,
        disponible: value // Sincronizamos activo con disponible por ahora
      };
      const res = await updateDelivery(updatedRider);
      if (!res || !(res.success || res.status === 'success')) {
        console.error('[Rider] Error guardando cambio');
        return;
      }
      setStats(prev => ({ ...prev, activo: value }));
      // Disponible = switch personal: se refleja también en Usuarios
      // para que el Inicio del Owner muestre el estado real.
      if (user?.email) {
        await setUserAvailability(user.email, value, riderId, username);
      }
    } catch (e) {
      console.error('[Rider] Error actualizando disponibilidad');
    }
  };

  const filteredOrders = useMemo(() => {
    // Solo pedidos formalizados (PED…): las propuestas temporales
    // (ORD-…) aun sin aceptar/pagar no son recogidas ni entregas.
    const formalOrders = orders.filter(o => /^PED/i.test(String(o.ID_Pedido || o.id || '')));
    return formalOrders.filter(o => {
      const status = String(o.estado || '').toLowerCase().trim();
      if (activeTab === 'ready') {
        return ['pending', 'accepted', 'ready', 'listo'].includes(status);
      }
      if (activeTab === 'on_the_way') {
        return status === 'on_the_way' || status === 'transit' || status === 'en camino';
      }
      if (activeTab === 'route') {
        return ['on_the_way', 'transit', 'en camino', 'ready', 'listo'].includes(status);
      }
      return status === activeTab;
    });
  }, [orders, activeTab]);

  // Ruta activa: ya hay pedidos formalizados EN CAMINO. Mientras la
  // ruta esta en curso se BLOQUEAN Tratos y Recoger (solo En Camino,
  // Ruta e Historial quedan disponibles); al entregar todo se liberan.
  const routeLocked = orders.some((o) => {
    if (!/^PED/i.test(String(o.ID_Pedido || o.id || ''))) return false;
    const s = String(o.estado || '').toLowerCase().trim();
    return s === 'on_the_way' || s === 'transit' || s === 'en camino';
  });

  useEffect(() => {
    if (routeLocked && (activeTab === 'tratos' || activeTab === 'ready')) {
      setActiveTab('route');
    }
  }, [routeLocked, activeTab]);

  const handleAction = (type, val) => {
    if (type === 'whatsapp') {
      Linking.openURL(`whatsapp://send?phone=${val}&text=Hola, soy tu repartidor de DSicario.`).catch(() => console.warn('[Rider] WhatsApp no instalado'));
    } else if (type === 'gps') {
      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(val)}`).catch(() => console.warn('[Rider] No se pudo abrir el mapa'));
    } else if (type === 'call') {
      Linking.openURL(`tel:${val}`).catch(() => console.warn('[Rider] No se pudo llamar'));
    }
  };

  const handlePickup = async (order) => {
    const orderId = order.id;
    const orderTotal = parseFloat(order.total || order.Total || 0);
    const availableFunds = (parseFloat(stats.cartera) || 0) + (parseFloat(stats.cupo) || 0);

    if (orderTotal > availableFunds) {
      console.warn(`[Rider] Saldo insuficiente: RD$${availableFunds} < RD$${orderTotal}`);
      return;
    }

    const executePickup = async () => {
      setIsLoading(true);
      try {
        await pickupOrder(orderId, riderId);
        await loadData(true);
        setActiveTab('route'); // ruta automatica tras recoger
      } catch (error) {
        showAlert('Error', 'Error al actualizar.');
      } finally {
        setIsLoading(false);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm('¿Confirmas que ya tienes el pedido?')) {
        executePickup();
      }
    } else {
      showAlert('Recoger Pedido', '¿Confirmas que ya tienes el pedido?', [
        { text: 'No', style: 'cancel' },
        { text: 'Sí', onPress: executePickup }
      ]);
    }
  };

  // ✅ Nueva función para recoger múltiples pedidos
  const handleBulkPickup = async () => {
    if (selectedOrders.length === 0) return;

    // Calcular total de los pedidos seleccionados
    const selectedData = orders.filter(o => selectedOrders.includes(o.id));
    const totalBulk = selectedData.reduce((sum, o) => sum + (parseFloat(o.total || o.Total) || 0), 0);
    const availableFunds = (parseFloat(stats.cartera) || 0) + (parseFloat(stats.cupo) || 0);

    if (totalBulk > availableFunds) {
      showAlert(
        'Saldo Insuficiente', 
        `El total (RD$ ${totalBulk}) supera tu saldo disponible (RD$ ${availableFunds}).`
      );
      return;
    }

    const executeBulk = async () => {
      setIsLoading(true);
      try {
        // Ejecutamos todos los pickups en paralelo
        await Promise.all(selectedOrders.map(id => pickupOrder(id, riderId)));
        setSelectedOrders([]); // Limpiar selección
        await loadData(true);
        setActiveTab('route'); // ruta automatica tras recoger
        showAlert('✅ Éxito', `${selectedOrders.length} pedidos recogidos correctamente.`);
      } catch (error) {
        showAlert('Error', 'No se pudieron recoger algunos pedidos.');
      } finally {
        setIsLoading(false);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`¿Confirmas que recoges estos ${selectedOrders.length} pedidos?`)) {
        executeBulk();
      }
    } else {
      showAlert(
        'Recoger Múltiples', 
        `¿Confirmas que ya tienes los ${selectedOrders.length} pedidos seleccionados?`, 
        [
          { text: 'No', style: 'cancel' },
          { text: 'Sí', onPress: executeBulk }
        ]
      );
    }
  };

  const toggleSelection = (orderId) => {
    setSelectedOrders(prev => 
      prev.includes(orderId) 
        ? prev.filter(id => id !== orderId) 
        : [...prev, orderId]
    );
  };

  const handleDeliver = (order) => {
    // En lugar de confirmar nosotros, generamos el QR para que el cliente lo escanee
    const qrPayload = JSON.stringify({
      orderId: order.id,
      riderId: riderId,
      paymentMethod: order.Pago || order.MetodoPago || 'Efectivo',
      action: 'confirm_delivery',
      timestamp: Date.now()
    });
    
    setActiveQRData(qrPayload);
    setShowQR(true);
  };


  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    statsHeader: { 
      paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight + 2) : 10, 
      paddingBottom: 25, 
      paddingHorizontal: spacing.md, 
      borderBottomLeftRadius: 25, 
      borderBottomRightRadius: 25, 
      elevation: 8, 
      shadowColor: '#000', 
      shadowOffset: { width: 0, height: 4 }, 
      shadowOpacity: 0.3, 
      shadowRadius: 5 
    },
    headerTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
    backBtn: { padding: 5 },
    profileBadge: { width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.3)', alignItems: 'center', justifyContent: 'center', marginHorizontal: 10 },
    profileInitial: { color: '#FFF', fontWeight: 'bold', fontSize: 14 },
    riderName: { flex: 1, color: '#FFF', fontSize: 16, fontWeight: 'bold' },
    availabilityCard: { marginHorizontal: spacing.md, marginVertical: 2, padding: 8, borderRadius: 15, borderWidth: 1 },
    availabilityRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    availabilityInfo: { flexDirection: 'row', alignItems: 'center' },
    statusDot: { width: 12, height: 12, borderRadius: 6, marginRight: spacing.sm },
    availabilityText: { fontWeight: '900', fontSize: 16, letterSpacing: 1 },
    statsGrid: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.15)', borderRadius: 20, paddingVertical: 8, marginBottom: 15 },
    statItem: { flex: 1, alignItems: 'center' },
    statDivider: { width: 1, height: '60%', backgroundColor: 'rgba(255,255,255,0.2)' },
    statLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 9, fontWeight: 'bold', marginBottom: 4 },
    statValue: { color: '#FFF', fontSize: 12, fontWeight: '900' },
    tabContainer: { flexDirection: 'row', paddingHorizontal: spacing.md, marginTop: -15, zIndex: 10 },
    tab: { flex: 1, flexShrink: 1, minWidth: 0, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, paddingVertical: 8, paddingHorizontal: 2, marginHorizontal: 2, borderRadius: 15, gap: 2, elevation: 4, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 3 },
    activeTab: { borderBottomWidth: 3, borderBottomColor: colors.primary },
    lockedTab: { opacity: 0.45 },
    tabText: { fontSize: 9, color: colors.text.secondary, flexShrink: 1, textAlign: 'center' },
    badgeCount: { backgroundColor: colors.primary, paddingHorizontal: 6, borderRadius: 10, marginLeft: 4 },
    badgeText: { color: '#FFF', fontSize: 9, fontWeight: 'bold' },
    content: { flex: 1, padding: spacing.md },
    orderCard: { borderRadius: 20, padding: spacing.md, marginBottom: spacing.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
    idBadge: { backgroundColor: colors.primary + '15', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
    orderId: { fontSize: 12, color: colors.primary, fontWeight: 'bold' },
    orderTotal: { fontSize: 18, fontWeight: '900', color: colors.success },
    customerName: { fontSize: 18, fontWeight: 'bold', marginBottom: 8, color: colors.text.primary },
    addressBox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
    infoText: { fontSize: 13, color: colors.text.secondary, flex: 1 },
    itemsBrief: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.background, padding: 8, borderRadius: 12, marginBottom: 15, gap: 8 },
    itemsText: { fontSize: 12, color: colors.text.secondary, flex: 1 },
    actionsRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    mainBtn: { flex: 1, flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 8, borderRadius: 14, gap: 8, elevation: 2 },
    mainBtnText: { color: '#FFF', fontWeight: '900', fontSize: 11, flexShrink: 1, textAlign: 'center' },
    secondaryActions: { flexDirection: 'row', gap: 8 },
    circleBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', elevation: 3 },
    listContainer: { paddingBottom: 120, paddingTop: 20 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    emptyContainer: { alignItems: 'center', justifyContent: 'center', marginTop: 60 },
    emptyText: { marginTop: 15, color: colors.text.disabled, fontSize: 15, textAlign: 'center' },
    refreshBtn: { marginTop: 20, padding: 10 },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'center', padding: 20 },
    proposalCard: { borderRadius: 30, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    proposalHeader: { paddingVertical: 20, alignItems: 'center', gap: 10 },
    proposalTitle: { color: '#FFF', fontSize: 18, fontWeight: '900', letterSpacing: 1 },
    proposalBody: { padding: 20 },
    proposalMainInfo: { alignItems: 'center', marginBottom: 15 },
    proposalPrice: { fontSize: 32, fontWeight: '900', color: colors.success },
    proposalOrderId: { fontSize: 14, color: colors.text.secondary, marginTop: -5 },
    proposalDetailRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
    proposalDetailText: { fontSize: 14, color: colors.text.primary, flex: 1, fontWeight: '500' },
    proposalItemsBox: { backgroundColor: colors.background, padding: 12, borderRadius: 15, marginTop: 10 },
    itemsTitle: { fontSize: 11, fontWeight: 'bold', color: colors.text.secondary, marginBottom: 5 },
    itemsContent: { fontSize: 12, color: colors.text.primary, lineHeight: 18 },
    proposalActions: { flexDirection: 'row', padding: 15, gap: 10 },
    propBtn: { flex: 1, height: 50, borderRadius: 15, alignItems: 'center', justifyContent: 'center', elevation: 4 },
    declineBtn: { backgroundColor: colors.error },
    acceptBtn: { backgroundColor: colors.success },
    propBtnText: { color: '#FFF', fontSize: 14, fontWeight: '900' },
    floatingProposal: { 
      position: 'absolute', 
      top: 60, 
      left: 15, 
      right: 15, 
      zIndex: 9999, 
      elevation: 15, 
      shadowColor: '#000', 
      shadowOffset: { width: 0, height: 10 }, 
      shadowOpacity: 0.5, 
      shadowRadius: 15 
    },
    proposalInner: { padding: 15, borderRadius: 25, borderWidth: 2, borderColor: colors.primary },
    propHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 15 },
    timerBadge: { 
      width: 45, 
      height: 45, 
      borderRadius: 22.5, 
      backgroundColor: colors.primary, 
      alignItems: 'center', 
      justifyContent: 'center',
      borderWidth: 3,
      borderColor: 'rgba(255,255,255,0.3)'
    },
    timerText: { color: '#FFF', fontWeight: '900', fontSize: 16 },
    propTitle: { color: 'rgba(255,255,255,0.6)', fontSize: 10, fontWeight: 'bold', textTransform: 'uppercase' },
    propClient: { color: '#FFF', fontSize: 18, fontWeight: 'bold' },
    propPrice: { color: colors.success, fontSize: 22, fontWeight: '900' },
    propActions: { flexDirection: 'row', gap: 10 },
    miniBtn: { height: 45, borderRadius: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15 },
    qrCard: { padding: 30, borderRadius: 40, alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    closeBtn: { position: 'absolute', top: 20, right: 20, zIndex: 10 },
    qrHeader: { alignItems: 'center', marginBottom: 25 },
    qrTitle: { fontSize: 22, fontWeight: '900', color: colors.text.primary, marginTop: 10, letterSpacing: 1 },
    qrSubtitle: { fontSize: 13, color: colors.text.secondary, textAlign: 'center', marginTop: 8, paddingHorizontal: 20 },
    qrContainer: { padding: 20, backgroundColor: '#FFF', borderRadius: 25, elevation: 5, shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.1, shadowRadius: 15 },
    qrFooter: { marginTop: 25, width: '100%' },
    statusBadge: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 15, borderRadius: 20, width: '100%' },
    // ✅ Badges de tipo
    typeBadge: { 
      paddingHorizontal: 8, 
      paddingVertical: 2, 
      borderRadius: 8, 
      borderWidth: 1, 
      borderColor: 'transparent' 
    },
    typeText: { 
      fontSize: 10, 
      fontWeight: 'bold' 
    },
    // ✅ Estilos para recogida múltiple
    footerAction: { 
      padding: spacing.md, 
      // La tab bar flotante global pasa POR ENCIMA de este pie: sin este
      // colchón el botón queda tapado por ella.
      paddingBottom: 110,
      backgroundColor: colors.surface, 
      borderTopWidth: 1, 
      borderColor: colors.border,
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      elevation: 20,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -4 },
      shadowOpacity: 0.2,
      shadowRadius: 10
    },
    bulkPickupBtn: { 
      borderRadius: 20, 
      overflow: 'hidden',
      elevation: 5
    },
    bulkGradient: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 16,
      paddingHorizontal: 12,
      gap: 8
    },
    bulkPickupText: {
      color: '#FFF',
      fontSize: 13,
      fontWeight: '900',
      letterSpacing: 0.5,
      textAlign: 'center',
      flexShrink: 1,
    },
    markerIconCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 2,
      borderColor: '#FFF',
      elevation: 5,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 3.84,
    }
  }), [colors, darkMode]);

  const renderOrderItem = ({ item }) => {
    const status = String(item.estado || '').toLowerCase();
    const isReady = status === 'ready' || status === 'listo';
    const isPending = status === 'pending';
    const isAccepted = status === 'accepted';
    const isDelivered = status === 'delivered';
    const isCancelled = status === 'cancelado' || status === 'rechazado';
    const isSelected = selectedOrders.includes(item.id);
    const isAssignedToMe = String(item.riderId || '').toLowerCase() === String(riderId).toLowerCase();

    return (
      <TouchableOpacity 
        activeOpacity={isReady ? 0.7 : 1}
        onPress={() => isReady ? toggleSelection(item.id) : null}
      >
        <GlassPanel intensity={20} style={[
          styles.orderCard, 
          isSelected && { borderColor: colors.primary, borderWidth: 2, backgroundColor: colors.primary + '10' }
        ]}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {/* ✅ Checkbox para selección múltiple */}
            {isReady && (
              <View style={{ marginRight: 12 }}>
                <Ionicons 
                  name={isSelected ? "checkbox" : "square-outline"} 
                  size={24} 
                  color={isSelected ? colors.primary : colors.text.disabled} 
                />
              </View>
            )}

            <View style={{ flex: 1 }}>
              <View style={styles.cardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, minWidth: 0 }}>
                  <View style={styles.idBadge}><Text style={styles.orderId}>#{String(item.id).slice(-4)}</Text></View>
                  <View style={[styles.typeBadge, { backgroundColor: (item.tipo || item.Tipo) ? colors.primary + '20' : colors.text.disabled + '20' }]}>
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.typeText, { color: (item.tipo || item.Tipo) ? colors.primary : colors.text.disabled }]}>
                      {String(item.tipo || item.Tipo || 'DESCONOCIDO').toUpperCase()}
                    </Text>
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end', flexShrink: 1, minWidth: 0, marginLeft: 8 }}>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={styles.orderTotal}>{formatPrice(item.Total || item.total)}</Text>
                  {item.envio > 0 && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <FontAwesome5 name="motorcycle" size={10} color={colors.success} />
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ color: colors.success, fontSize: 12, fontWeight: '700' }}>+{formatPrice(item.envio)}</Text>
                    </View>
                  )}
                </View>
              </View>
              <Text style={styles.customerName}>{item.Cliente || item.cliente || 'Desconocido'}</Text>
              <View style={styles.addressBox}>
                <Ionicons name="location-sharp" size={14} color={colors.primary} />
                <Text style={styles.infoText} numberOfLines={2}>
                  {String(item.Direccion || item.direccion || '').split('|').pop().trim() || 'No especificada'}
                </Text>
              </View>
              <View style={styles.itemsBrief}>
                 <Text style={styles.itemsText} numberOfLines={2}>{item.items?.map(i => `${i.cantidad}x ${i.nombre}`).join(', ') || 'Sin items'}</Text>
              </View>

              {/* R11: vuelto en efectivo — quien entrega debe verlo. */}
              {(() => {
                const dev = parseFloat(item.Devuelta ?? item.devuelta ?? 0) || 0;
                const pag = parseFloat(item.Pagado ?? item.pagado ?? 0) || 0;
                const metodo = String(item.metodo || item.TipoPago || '').toLowerCase();
                const esEfectivo = metodo.includes('efectivo') || metodo === 'cash';
                if (!esEfectivo || pag <= 0) return null;
                return (
                  <View style={{ marginTop: 8, backgroundColor: dev > 0 ? colors.warning + '20' : colors.success + '15', borderWidth: 1, borderColor: dev > 0 ? colors.warning : colors.success, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 }}>
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ color: dev > 0 ? colors.warning : colors.success, fontWeight: '800', fontSize: 13 }}>
                      {dev > 0 ? `💵 VUELTO: ${formatPrice(dev)} (pagó ${formatPrice(pag)})` : `💵 Pagado completo: ${formatPrice(pag)}`}
                    </Text>
                  </View>
                );
              })()}

              {isReady && !isAssignedToMe && (
                <TouchableOpacity 
                  style={[styles.mainBtn, { backgroundColor: colors.primary, marginTop: 10 }]} 
                  onPress={() => handlePickup(item)}
                >
                  <FontAwesome5 name="hand-holding-heart" size={16} color="#FFF" />
                  <Text style={styles.mainBtnText}>RECOGER PEDIDO</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
          
          <View style={styles.actionsRow}>
            {isDelivered ? (
              <View style={[styles.mainBtn, { backgroundColor: colors.success + '20', borderWidth: 1, borderColor: colors.success }]}>
                <FontAwesome5 name="check-circle" size={16} color={colors.success} />
                <Text style={[styles.mainBtnText, { color: colors.success }]}>ENTREGADO</Text>
              </View>
            ) : isCancelled ? (
              <View style={[styles.mainBtn, { backgroundColor: colors.error + '20', borderWidth: 1, borderColor: colors.error }]}>
                <FontAwesome5 name="times-circle" size={16} color={colors.error} />
                <Text style={[styles.mainBtnText, { color: colors.error }]}>PEDIDO CANCELADO</Text>
              </View>
            ) : isAccepted ? (
              <View style={[styles.mainBtn, { backgroundColor: colors.text.disabled + '20', borderWidth: 1, borderColor: colors.border }]}>
                <FontAwesome5 name="user-clock" size={16} color={colors.text.disabled} />
                <Text style={[styles.mainBtnText, { color: colors.text.disabled }]}>ESPERANDO CLIENTE</Text>
              </View>
            ) : isPending ? (
              <View style={[styles.mainBtn, { backgroundColor: colors.text.disabled + '20', borderWidth: 1, borderColor: colors.border }]}>
                <FontAwesome5 name="fire" size={16} color={colors.text.disabled} />
                <Text style={[styles.mainBtnText, { color: colors.text.disabled }]}>EN COCINA</Text>
              </View>
            ) : isReady ? (
               <View style={[styles.mainBtn, { backgroundColor: colors.warning + '20', borderWidth: 1, borderColor: colors.warning }]}>
                 <FontAwesome5 name="box-open" size={16} color={colors.warning} />
                 <Text style={[styles.mainBtnText, { color: colors.warning }]}>LISTO PARA RECOGER</Text>
               </View>
            ) : (
              <TouchableOpacity 
                style={[styles.mainBtn, { backgroundColor: colors.success }]} 
                onPress={() => handleDeliver(item)}
              >
                <FontAwesome5 name="qrcode" size={16} color="#FFF" />
                <Text style={styles.mainBtnText}>GENERAR QR</Text>
              </TouchableOpacity>
            )}

            <View style={styles.secondaryActions}>
              <TouchableOpacity style={[styles.circleBtn, { backgroundColor: '#25D366' }]} onPress={() => handleAction('whatsapp', item.whatsapp)}>
                <FontAwesome5 name="whatsapp" size={18} color="#FFF" />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.circleBtn, { backgroundColor: '#4285F4' }]}
                onPress={() => openChat(navigation, {
                  orderId: item.id || item.ID_Pedido,
                  peerName: item.Cliente || item.cliente || 'Cliente',
                  myId: riderId,
                  myName: username || 'Repartidor',
                  myRole: 'rider',
                  itemsSummary: (item.items || [])
                    .slice(0, 3)
                    .map((i) => `${i.cantidad || 1}x ${i.nombre || 'producto'}`)
                    .join(', ') + ((item.items || []).length > 3 ? '…' : ''),
                })}
                onLongPress={openGreetingEditor}
              >
                <FontAwesome5 name="paper-plane" size={16} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>
        </GlassPanel>
      </TouchableOpacity>
    );
  };

  return (
    <View style={{ flex: 1 }}>
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <LinearGradient colors={[colors.primary, '#E63946']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.statsHeader}>
        <View style={styles.headerTop}>
          <TouchableOpacity 
            onPress={() => navigation.canGoBack() ? navigation.goBack() : navigation.openDrawer()} 
            style={styles.backBtn}
          >
            <Ionicons name={navigation.canGoBack() ? "chevron-back" : "menu"} size={26} color="#FFF" />
          </TouchableOpacity>
          <View style={styles.profileBadge}><Text style={styles.profileInitial}>{(stats.nombre !== 'Repartidor' ? stats.nombre : username)?.charAt(0) || 'R'}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.riderName}>{stats.nombre !== 'Repartidor' ? stats.nombre : username}</Text>
          </View>
          <TouchableOpacity onPress={() => navigation.navigate('ChatList', { myId: riderId, myName: username || 'Repartidor' })} style={{ marginRight: 15 }}>
            <Ionicons name="chatbubble-ellipses-outline" size={24} color="#FFF" />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => {
            showAlert('Cerrar Sesión', '¿Estás seguro de que quieres salir?', [
              { text: 'Cancelar', style: 'cancel' },
              { text: 'Salir', onPress: () => logout(), style: 'destructive' }
            ]);
          }} style={{ marginRight: 15 }}>
            <Ionicons name="log-out-outline" size={24} color="#FFF" />
          </TouchableOpacity>
            <View style={{ flexDirection: 'row', gap: 10 }}>


              <TouchableOpacity onPress={() => loadData()} style={styles.syncBtn}>
                <FontAwesome5 name="sync-alt" size={16} color={colors.primary} />
              </TouchableOpacity>
            </View>
        </View>
        <GlassPanel style={[styles.availabilityCard, { borderColor: stats.activo ? colors.success : colors.error }]}>
            <View style={styles.availabilityRow}>
                <View style={styles.availabilityInfo}>
                    <View style={[styles.statusDot, { backgroundColor: stats.activo ? colors.success : colors.error }]} />
                    <Text style={[styles.availabilityText, { color: stats.activo ? colors.success : colors.error }]}>{stats.activo ? 'DISPONIBLE' : 'NO DISPONIBLE'}</Text>
                </View>
                <Switch value={stats.activo} onValueChange={toggleAvailability} trackColor={{ false: '#767577', true: colors.success + '80' }} thumbColor="#f4f3f4" />
            </View>
        </GlassPanel>


        <View style={styles.statsGrid}>
          <View style={styles.statItem}><Text style={styles.statLabel}>CARTERA</Text><Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{formatPrice(stats.cartera)}</Text></View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}><Text style={styles.statLabel}>POR ENTREGAR</Text><Text style={[styles.statValue, { color: '#FFD700' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{formatPrice(stats.deuda)}</Text></View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}><Text style={styles.statLabel}>CREDITO DISP.</Text><Text style={[styles.statValue, { color: '#90EE90' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{formatPrice(stats.cupo)}</Text></View>
        </View>
      </LinearGradient>
      <View style={styles.tabContainer}>
        <TouchableOpacity style={[styles.tab, activeTab === 'tratos' && styles.activeTab, routeLocked && styles.lockedTab]} disabled={routeLocked} onPress={() => { if (!routeLocked) setActiveTab('tratos'); }}>
          <FontAwesome5 name="handshake" size={16} color={activeTab === 'tratos' ? colors.primary : colors.text.secondary} />
          <Text style={[styles.tabText, activeTab === 'tratos' && { color: colors.primary, fontWeight: 'bold' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>TRATOS</Text>
          {riderTratos.length > 0 && <View style={styles.badgeCount}><Text style={styles.badgeText}>{riderTratos.length}</Text></View>}
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, activeTab === 'ready' && styles.activeTab, routeLocked && styles.lockedTab]} disabled={routeLocked} onPress={() => { if (!routeLocked) setActiveTab('ready'); }}>
          <MaterialCommunityIcons name="package-variant" size={16} color={activeTab === 'ready' ? colors.primary : colors.text.secondary} />
          <Text style={[styles.tabText, activeTab === 'ready' && { color: colors.primary, fontWeight: 'bold' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>RECOGER</Text>
          {orders.filter(o => /^PED/i.test(String(o.ID_Pedido || o.id || '')) && ['pending', 'accepted', 'ready', 'listo'].includes(o.estado)).length > 0 && <View style={styles.badgeCount}><Text style={styles.badgeText}>{orders.filter(o => /^PED/i.test(String(o.ID_Pedido || o.id || '')) && ['pending', 'accepted', 'ready', 'listo'].includes(o.estado)).length}</Text></View>}
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, activeTab === 'on_the_way' && styles.activeTab]} onPress={() => setActiveTab('on_the_way')}>
          <MaterialCommunityIcons name="truck-delivery" size={16} color={activeTab === 'on_the_way' ? colors.primary : colors.text.secondary} />
          <Text style={[styles.tabText, activeTab === 'on_the_way' && { color: colors.primary, fontWeight: 'bold' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>EN CAMINO</Text>
          {orders.filter(o => /^PED/i.test(String(o.ID_Pedido || o.id || '')) && o.estado === 'on_the_way').length > 0 && <View style={styles.badgeCount}><Text style={styles.badgeText}>{orders.filter(o => /^PED/i.test(String(o.ID_Pedido || o.id || '')) && o.estado === 'on_the_way').length}</Text></View>}
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, activeTab === 'route' && styles.activeTab]} onPress={() => setActiveTab('route')}>
          <MaterialCommunityIcons name="map-marker-path" size={16} color={activeTab === 'route' ? colors.primary : colors.text.secondary} />
          <Text style={[styles.tabText, activeTab === 'route' && { color: colors.primary, fontWeight: 'bold' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>RUTA</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, activeTab === 'delivered' && styles.activeTab]} onPress={() => setActiveTab('delivered')}>
          <MaterialCommunityIcons name="history" size={16} color={activeTab === 'delivered' ? colors.primary : colors.text.secondary} />
          <Text style={[styles.tabText, activeTab === 'delivered' && { color: colors.primary, fontWeight: 'bold' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>HISTORIAL</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.content}>
        {isLoading && !refreshing ? <View style={styles.center}><ActivityIndicator size="large" color={colors.primary} /></View> : 
          activeTab === 'route' ? (
            <View style={{ flex: 1, borderRadius: 20, overflow: 'hidden', margin: 10 }}>
              {locationPermission === false && (
                <TouchableOpacity style={[styles.mainBtn, { margin: 10 }]} onPress={requestLocationPermission}>
                  <Text style={styles.mainBtnText}>Activar permiso de ubicación</Text>
                </TouchableOpacity>
              )}

              {/* Overlay de carga de rutas */}
              {isLoadingRoutes && (
                <View style={{ position: 'absolute', top: 12, alignSelf: 'center', zIndex: 20, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface + 'EE', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, gap: 8, elevation: 10 }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={{ color: colors.text.primary, fontSize: 12, fontWeight: '700' }}>Calculando rutas...</Text>
                </View>
              )}

              {Platform.OS === 'web' ? (
                MapComponents ? (() => {
                  const { MapContainer, TileLayer, Marker: LeafletMarker, Polyline: LeafletPolyline, Popup, useMap } = MapComponents;
                  const storeCoords = { latitude: CONFIG.STORE_LOCATION.latitude, longitude: CONFIG.STORE_LOCATION.longitude };

                  return (
                    <MapContainer 
                      center={[currentRegion?.latitude || CONFIG.STORE_LOCATION.latitude, currentRegion?.longitude || CONFIG.STORE_LOCATION.longitude]} 
                      zoom={14} 
                      style={{ width: '100%', height: '100%', borderRadius: 20 }}
                      zoomControl={true}
                    >
                      <LeafletMapCenterer useMap={useMap} routeSegments={routeSegments} currentRegion={currentRegion} isLoadingRoutes={isLoadingRoutes} />
                      <TileLayer
                        attribution="&copy; OpenStreetMap contributors"
                        url={darkMode 
                          ? "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                          : "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                        } 
                      />

                      {/* Marcador del Restaurante (origen de todas las rutas) */}
                      <LeafletMarker position={[CONFIG.STORE_LOCATION.latitude, CONFIG.STORE_LOCATION.longitude]}>
                        <Popup><strong>🏪 DSicario Local</strong><br />Origen de entregas</Popup>
                      </LeafletMarker>

                      {/* Rutas + marcadores de destino */}
                      {routeSegments.map((seg, idx) => {
                        const lineColor = seg.estado === 'on_the_way' ? colors.primary : '#FF8C00';
                        return (
                          <React.Fragment key={seg.orderId}>
                            {/* Polilínea de la ruta */}
                            {LeafletPolyline && seg.points.length > 0 && (
                              <LeafletPolyline
                                positions={seg.points.map(p => [p.latitude, p.longitude])}
                                pathOptions={{ color: lineColor, weight: 4, opacity: 0.85, dashArray: seg.estado !== 'on_the_way' ? '8,6' : null }}
                              />
                            )}
                            {/* Marcador de destino */}
                            <LeafletMarker position={[seg.dest.latitude, seg.dest.longitude]}>
                              <Popup>
                                <strong>📦 Pedido #{String(seg.orderId).slice(-4)}</strong><br />
                                Cliente: {seg.cliente}<br />
                                {seg.distance && <span>Distancia: {seg.distance}<br /></span>}
                                {seg.duration && <span>Tiempo estimado: {seg.duration}</span>}
                              </Popup>
                            </LeafletMarker>
                          </React.Fragment>
                        );
                      })}

                      {/* Si no hay rutas calculadas, mostrar marcador del rider */}
                      {routeSegments.length === 0 && (
                        <LeafletMarker position={[currentRegion?.latitude || CONFIG.STORE_LOCATION.latitude, currentRegion?.longitude || CONFIG.STORE_LOCATION.longitude]}>
                          <Popup><strong>🏍️ Tú (Repartidor)</strong><br />Sin pedidos activos con coordenadas</Popup>
                        </LeafletMarker>
                      )}
                    </MapContainer>
                  );
                })() : (
                  <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                    <ActivityIndicator size="large" color={colors.primary} />
                    <Text style={{ color: colors.text.secondary, marginTop: 8 }}>Cargando mapa web...</Text>
                  </View>
                )
              ) : (
                MapView ? (
                  <MapView
                    ref={mapRef}
                    provider={MapProvider}
                    style={{ flex: 1 }}
                    initialRegion={{
                      latitude: CONFIG.STORE_LOCATION.latitude,
                      longitude: CONFIG.STORE_LOCATION.longitude,
                      latitudeDelta: 0.08,
                      longitudeDelta: 0.08,
                    }}
                    showsUserLocation={true}
                    customMapStyle={darkMode ? darkMapStyle : lightMapStyle}
                  >
                    {/* Marcador del Local (origen) */}
                    {Marker && (
                      <Marker
                        coordinate={{ latitude: CONFIG.STORE_LOCATION.latitude, longitude: CONFIG.STORE_LOCATION.longitude }}
                        title="DSicario Local"
                        description="Punto de partida"
                      >
                        <View style={[styles.markerIconCircle, { backgroundColor: '#1A1A1A', borderColor: colors.primary, width: 38, height: 38, borderRadius: 19 }]}>
                          <FontAwesome5 name="store-alt" size={16} color="#FFF" />
                        </View>
                      </Marker>
                    )}

                    {/* Polilíneas y marcadores de destino por cada pedido */}
                    {routeSegments.map((seg) => {
                      const lineColor = seg.estado === 'on_the_way' ? colors.primary : '#FF8C00';
                      return (
                        <React.Fragment key={seg.orderId}>
                          {/* Polilínea de la ruta */}
                          {Polyline && seg.points.length > 0 && (
                            <Polyline
                              coordinates={seg.points}
                              strokeColor={lineColor}
                              strokeWidth={4}
                              lineDashPattern={seg.estado !== 'on_the_way' ? [10, 6] : null}
                            />
                          )}
                          {/* Marcador del cliente */}
                          {Marker && (
                            <Marker
                              coordinate={seg.dest}
                              flat={true}
                              title={`Pedido #${String(seg.orderId).slice(-4)}`}
                              description={`${seg.cliente} · ${seg.distance || ''} · ${seg.duration || ''}`}
                            >
                              <View style={[styles.markerIconCircle, { backgroundColor: lineColor }]}>
                                <FontAwesome5 name="box-open" size={12} color="#FFF" />
                              </View>
                            </Marker>
                          )}
                        </React.Fragment>
                      );
                    })}

                    {/* Fallback: si no hay rutas, mostrar marcador del rider */}
                    {routeSegments.length === 0 && !isLoadingRoutes && Marker && (
                      <Marker coordinate={currentRegion} flat={true} title="Tu Ubicación">
                        <View style={[styles.markerIconCircle, { backgroundColor: colors.primary }]}>
                          <FontAwesome5 name="motorcycle" size={12} color="#FFF" />
                        </View>
                      </Marker>
                    )}
                  </MapView>
                ) : (
                  <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                    <Text style={{ color: colors.text.secondary, fontSize: 16 }}>Mapa nativo no disponible</Text>
                  </View>
                )
              )}

              {/* Panel de info de rutas calculadas */}
              {routeSegments.length > 0 && (
                <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: colors.surface + 'F0', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 12, gap: 6 }}>
                  {routeSegments.map((seg) => (
                    <View key={seg.orderId} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: seg.estado === 'on_the_way' ? colors.primary : '#FF8C00' }} />
                      <Text style={{ flex: 1, color: colors.text.primary, fontSize: 12, fontWeight: '600' }}>
                        #{String(seg.orderId).slice(-4)} · {seg.cliente}
                      </Text>
                      <Text style={{ color: colors.text.secondary, fontSize: 11 }}>{seg.distance}</Text>
                      <Text style={{ color: colors.primary, fontSize: 11, fontWeight: '700' }}>{seg.duration}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          ) : activeTab === 'tratos' ? (
            <FlatList data={riderTratos} renderItem={({ item }) => <TratoCard item={item} />} keyExtractor={(item, index) => item?.ID_Pedido || item?.id || `trato-${index}`} contentContainerStyle={styles.listContainer} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />} ListEmptyComponent={<View style={styles.emptyContainer}><Ionicons name="document-text-outline" size={80} color={colors.border} /><Text style={styles.emptyText}>Sin tratos archivados.</Text></View>} />
          ) : (
            <FlatList data={filteredOrders} renderItem={renderOrderItem} keyExtractor={(item, index) => item?.id?.toString() || `fallback-${index}`} contentContainerStyle={styles.listContainer} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />} ListEmptyComponent={<View style={styles.emptyContainer}><Ionicons name="bicycle-outline" size={80} color={colors.border} /><Text style={styles.emptyText}>Sin entregas activas.</Text></View>} />
          )
        }
      </View>
      {/* 📱 MODAL PARA CÓDIGO QR DE ENTREGA */}
      <Modal visible={showQR} transparent animationType="slide" onRequestClose={() => setShowQR(false)}>
        <View style={styles.modalOverlay}>
          <GlassPanel style={styles.qrCard}>
            <TouchableOpacity style={styles.closeBtn} onPress={() => setShowQR(false)}>
              <Ionicons name="close-circle" size={32} color={colors.text.secondary} />
            </TouchableOpacity>
            
            <View style={styles.qrHeader}>
              <FontAwesome5 name="qrcode" size={30} color={colors.primary} />
              <Text style={styles.qrTitle}>ENTREGA SEGURA</Text>
              <Text style={styles.qrSubtitle}>Pide al cliente que escanee este código para confirmar la entrega.</Text>
            </View>

            <View style={styles.qrContainer}>
              {activeQRData && (
                <QRCode
                  value={activeQRData}
                  size={220}
                  color={colors.text.primary}
                  backgroundColor="transparent"
                />
              )}
            </View>

            <View style={styles.qrFooter}>
              <View style={[styles.statusBadge, { backgroundColor: colors.success + '20' }]}>
                <ActivityIndicator size="small" color={colors.success} style={{ marginRight: 8 }} />
                <Text style={{ color: colors.success, fontWeight: 'bold' }}>ESPERANDO ESCANEO...</Text>
              </View>
            </View>
          </GlassPanel>
        </View>
      </Modal>

      {/* ✏️ Editor del mensaje rápido (pulsación larga en el avión azul) */}
      <Modal
        visible={greetingEditorVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setGreetingEditorVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 20, width: '100%' }}>
            <Text style={{ fontSize: 17, fontWeight: '900', color: colors.text.primary, marginBottom: 6 }}>
              Mensaje rápido
            </Text>
            <Text style={{ fontSize: 12, color: colors.text.secondary, marginBottom: 12 }}>
              Usa {'{cliente}'}, {'{rider}'} y {'{items}'}: se reemplazan solos al enviar.
            </Text>
            <TextInput
              style={{
                backgroundColor: colors.background,
                color: colors.text.primary,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 12,
                padding: 12,
                fontSize: 15,
                minHeight: 110,
                textAlignVertical: 'top',
              }}
              multiline
              value={greetingText}
              onChangeText={setGreetingText}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: colors.border }}
                onPress={() => setGreetingEditorVisible(false)}
              >
                <Text style={{ color: colors.text.secondary, fontWeight: '700' }}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: colors.border }}
                onPress={saveGreeting}
              >
                <Text style={{ color: colors.text.secondary, fontWeight: '700' }}>Guardar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center', backgroundColor: colors.primary }}
                onPress={resetGreeting}
              >
                <FontAwesome5 name="paper-plane" size={16} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 🚀 Las propuestas las muestra RiderProposalOverlay, montado globalmente en App.js.
          Este modal duplicado se elimino: hacia polling por su cuenta, congelaba el
          contador en "20s" y, con el auto-rechazo del overlay, habria disparado DOS
          respuestas al backend para la misma propuesta. */}
      {/* ✅ Botón Global de Recogida (Siempre visible) */}
      {activeTab === 'ready' && (
        <View style={styles.footerAction}>
          <TouchableOpacity 
            style={[
              styles.bulkPickupBtn, 
              { opacity: selectedOrders.length > 0 ? 1 : 0.5 }
            ]} 
            onPress={handleBulkPickup}
            disabled={selectedOrders.length === 0}
          >
            <LinearGradient 
              colors={selectedOrders.length > 0 ? [colors.success, '#2D6A4F'] : [colors.text.disabled, '#666']} 
              start={{ x: 0, y: 0 }} 
              end={{ x: 1, y: 0 }} 
              style={styles.bulkGradient}
            >
              <FontAwesome5 name="motorcycle" size={18} color="#FFF" />
              <Text style={styles.bulkPickupText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                {selectedOrders.length > 0 
                  ? `RECOGER SELECCIONADOS (${selectedOrders.length})` 
                  : 'SELECCIONA PEDIDOS PARA RECOGER'}
              </Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>

    </View>
  );
};

export default RiderScreen;


