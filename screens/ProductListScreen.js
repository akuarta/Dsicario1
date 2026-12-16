import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { 
  View, 
  Text, 
  StyleSheet, 
  FlatList, 
  TouchableOpacity, 
  Image, 
  ScrollView, 
  RefreshControl,
  Dimensions,
  Platform,
  StatusBar,
  Alert,
  Modal,
  TextInput,
  ActivityIndicator,
  Animated,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FontAwesome5 } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useProducts, useCart } from '../contexts/AppContext';
import ProductItem from '../components/ProductItem';
import SearchBar from '../components/SearchBar';
import AutoCarousel from '../components/AutoCarousel';
import HeroBannerItem from '../components/HeroBannerItem';
import OptimizedFlatList from '../components/OptimizedFlatList';
import GlassPanel from '../components/GlassPanel';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import { showAlert } from '../utils/showAlert';
import { useThemeMode } from '../contexts/ThemeContext';
import { useDataSync } from '../contexts/AppContext';
import { evalBusinessOpen, evalBusinessState } from '../utils/apiCore';
import { useGlobalStyles } from '../styles/globalStyles';
import { useAuth } from '../contexts/AuthContext';
import { useFavorites } from '../contexts/FavoritesContext';
import FloatingCartButton from '../components/FloatingCartButton';
import { useUser } from '../contexts/UserContext';
import { useTutorial } from '../contexts/TutorialContext';
import {
  detectInstallKind,
  getTourSessions,
  hasSeenTour,
  hasRegisteredTourThisRun,
  registerTourSession,
  DEFAULT_TOUR_SESSIONS,
} from '../utils/tutorialStorage';
import { 
  createDraftOrder, 
  updateTableStatus, 
  hardResetTable, 
  deleteOrder, 
  generateOrderId, 
  updateOrderStatus,
  fetchAlmacen
} from '../utils/api';

const { width } = Dimensions.get('window');

const ProductListScreen = ({ navigation, route, mode = 'explorar' }) => {
  // 1. Context Hooks
  const { darkMode } = useThemeMode();
  const insets = useSafeAreaInsets();
  const { role, isClientMode } = useUser();
  const { isAuthenticated } = useAuth();
  const { toggleFavorite } = useFavorites();
  const { syncAllData } = useDataSync();
  const globalStyles = useGlobalStyles();
  
  const { 
    products = [], 
    suggestedProducts = [], 
    isLoading, 
    error, 
    refetchProducts, 
    isEditorMode, 
    setIsEditorMode,
    hasUpdates,
    applyUpdates
  } = useProducts();

  const { 
    waiterActiveSession, 
    setWaiterActiveSession, 
    businessInfo, 
    cart = [], 
    getTotalCost, 
    clearCart, 
    removeFromCart, 
    updateCartItemQuantity,
    isWaiterMode, 
    activeStaffMode,
    setActiveStaffMode
  } = useCart();

  // 2. Local State Hooks (Hoisted to top to avoid ReferenceErrors)
  const [searchTerm, setSearchTerm] = useState('');
  const { registerTarget, unregisterTarget, registerAction, unregisterAction, notifyInteraction, startTour, active: tourActive, stopTour: stopTourFn } = useTutorial();
  const tourLogoRef = useRef(null);
  const tourSearchRef = useRef(null);
  const tourFilterRef = useRef(null);
  const tourProductRef = useRef(null);
  const tourExploreRef = useRef(null);
  const tourStartedRef = useRef(false);
  const tourActiveRef = useRef(false);
  const tourSearchClearRef = useRef(null);
  const [selectedFilter, setSelectedFilter] = useState('all');
  const [showFilters, setShowFilters] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showMesaModal, setShowMesaModal] = useState(false);
  const [isOpeningMesa, setIsOpeningMesa] = useState(false);
  const [isClosingMesa, setIsClosingMesa] = useState(false);
  const [mesaClienteNombre, setMesaClienteNombre] = useState('');
  const [isSendingToKitchen, setIsSendingToKitchen] = useState(false);

  // 3. Derived Constants & Helpers
  const colors = getThemeColors(darkMode);
  const activeWaiterSession = waiterActiveSession;
  const isAdmin = role?.toLowerCase().includes('admin') || role?.toLowerCase().includes('owner');
  const isOwner = role?.toLowerCase() === 'owner';
  const isStaff = isAdmin ||
    role?.toLowerCase().includes('cocina') ||
    role?.toLowerCase().includes('cosina') ||
    role?.toLowerCase().includes('delivery') ||
    role?.toLowerCase().includes('repartidor') ||
    role?.toLowerCase().includes('mesero');
  // Condicion del propietario (datos del servidor): manual y horario
  // mandan igual — ABIERTO explora todo como siempre; CERRADO (manual
  // o fuera de horario) bloquea Inicio/Explorar y deja TODO el
  // catalogo como pre-orden (pestaña Pre-orden, con banner). La
  // pestaña Pre-orden sola filtra solo los marcados pre_orden.
  const businessState = evalBusinessState(businessInfo);
  const isBusinessOpenNow = businessState === 'abierto';
  const isBusinessClosedNow = businessState !== 'abierto';
  const isPreorderTab = mode === 'preorder' || route.params?.mode === 'preorder';
  // Pre-orden por PESTAÑA o por estado cerrado: al agregar todo se
  // marca [PRE] y el checkout va como pre-orden.
  const isPreOrderMode = isPreorderTab || isBusinessClosedNow;
  // Jerarquia por ROL + MODO, siempre en este orden: sin rol staff la
  // vista es de cliente; con rol staff solo es cliente si el propio
  // empleado activo el modo cliente (Owner en modo personal = pantalla
  // de empleado, nunca bloqueada). El bloqueo de Inicio/Explorar en
  // cerrado aplica ONLY a la vista de cliente; el editor tampoco se
  // bloquea (sigue viendo el catalogo para trabajar).
  const isClientView = !isStaff || isClientMode;
  // El editor solo exime en modo personal: en modo cliente manda el
  // bloqueo aunque un editor residual quedara encendido al arrancar.
  const isClientBlocked = isBusinessClosedNow && !isPreorderTab && isClientView && (!isEditorMode || isClientMode);
  const isInicio = mode === 'inicio' || route.params?.mode === 'inicio';
  const isExplorar = mode === 'explorar' || route.params?.mode === 'explorar';
  const isWaiterWorkFlow = isWaiterMode && !!activeWaiterSession?.cliente;
  const hasActiveSearch = searchTerm.length > 0;

  // 4. Memoized Helpers
  const staffModeDetails = useMemo(() => {
    if (!activeStaffMode) return null;
    switch (activeStaffMode) {
      case 'cocina': return { label: 'MODO COCINA', color: '#E67E22', icon: 'utensils' };
      case 'mesero': return { label: 'MODO MESERO', color: '#FF8C00', icon: 'concierge-bell' };
      case 'repartidor': return { label: 'MODO REPARTIDOR', color: '#2980B9', icon: 'motorcycle' };
      case 'rideradmin': return { label: 'ADMIN DE REPARTIDORES', color: '#8E44AD', icon: 'map-marked-alt' };
      case 'personal': return { label: 'GESTIÓN DE PERSONAL', color: '#16A085', icon: 'users' };
      default: return null;
    }
  }, [activeStaffMode]);

  const filterOptions = useMemo(() => {
    // Textos de negocio desde el servidor (R12). El respaldo solo vive
    // mientras TextosNegocio aun no existe en Principal; en cuanto el
    // dato llega, la pantalla lo usa sin recompilar.
    const specialLabel = businessInfo?.texts?.specialTodayLabel || '';
    const sugerenciaLabel = businessInfo?.texts?.suggestionsLabel || '';
    if (isPreOrderMode) {
      return [
        { key: 'all', label: businessInfo?.texts?.preorderAllLabel || '', icon: 'list' },
        { key: 'preorder_only', label: businessInfo?.texts?.preorderOnlyLabel || '', icon: 'clock' },
        { key: 'special-today', label: specialLabel, icon: 'star' },
        { key: 'suggestions', label: sugerenciaLabel, icon: 'thumbs-up' },
      ];
    }
    return [
      { key: 'all', label: businessInfo?.texts?.exploreAllLabel || '', icon: 'th-large' },
      // Edicion especial/limitada del dia: bandera de DATOS del servidor
      // (Edicion_Especial). La seccion se muestra siempre en Explorar;
      // su texto viene de TextosNegocio y gana en cuanto el dato existe.
      { key: 'special-today', label: specialLabel, icon: 'star' },
      { key: 'available', label: 'Disponibles', icon: 'check-circle' },
      { key: 'offers', label: 'Ofertas', icon: 'tag' },
      { key: 'bestsellers', label: 'Más Vendidos', icon: 'fire' },
      { key: 'recommended', label: 'Recomendados', icon: 'thumbs-up' },
      { key: 'house-specials', label: 'De la Casa', icon: 'home' },
      { key: 'high-rated', label: 'Mejor Valorados', icon: 'star' },
    ];
    // businessInfo.texts/password: la seccion aparece apenas llega el dato.
  }, [isPreOrderMode, businessInfo?.texts]);

  // 5. Callbacks
  const clearSearch = useCallback(() => {
    setSearchTerm('');
  }, []);

  // Buscador del tour: avisar cada tecla; al terminar de escribir el
  // producto de ejemplo, limpiar tras una pausa para seguir el recorrido
  // con el catalogo completo (sin busqueda activa).
  const handleTourSearchChange = useCallback((value) => {
    setSearchTerm(value);
    notifyInteraction('search', value);
    const demo = (Array.isArray(products) ? products.find((p) => !p.agotado) : null) || products?.[0];
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (demo?.nombre && norm(value) && norm(value) === norm(demo.nombre)) {
      if (tourSearchClearRef.current) clearTimeout(tourSearchClearRef.current);
      tourSearchClearRef.current = setTimeout(() => setSearchTerm(''), 700);
    }
  }, [products, notifyInteraction]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetchProducts();
    } catch (err) {
      console.error('Refresh error:', err);
    } finally {
      setRefreshing(false);
    }
  }, [refetchProducts]);

  const handleProductPress = useCallback((product) => {
    if (!product) return;
    notifyInteraction();
    
    // Si estamos en modo sugerencias y es una sugerencia, navegar al detalle
    if (selectedFilter === 'suggestions' && product.isSuggestion) {
      navigation.navigate('ProductDetail', { product });
      return;
    }

    if (isEditorMode && isAdmin && !isClientMode) {
      navigation.navigate('ProductEditor', { product });
    } else {
      navigation.navigate('ProductDetail', { 
        product,
        target_pos_id: activeWaiterSession?.id_carrito,
        target_client: activeWaiterSession?.cliente,
        isPreOrder: isPreOrderMode
      });
    }
  }, [navigation, activeWaiterSession, isEditorMode, isPreOrderMode]);

  // 6. Effects
  useEffect(() => {
    if (route.params?.cliente) {
      setWaiterActiveSession({
        id_carrito: route.params.orderId || route.params.mesaId || `POS-${Date.now()}`,
        cliente: route.params.cliente,
        mesa_id: route.params.mesaId,
        mesa_nombre: route.params.mesaNombre,
        orderId: route.params.orderId
      });
    }
  }, [route.params, setWaiterActiveSession]);

  useEffect(() => {
    if (route.params?.filter) {
      setSelectedFilter(route.params.filter);
    }
  }, [route.params?.filter]);

  // Filtro inicial por estado (servidor): CERRADO entra con todo el
  // catalogo (all) como pre-orden; la pestaña Pre-orden abierta filtra
  // solo pre_orden; al ABRIR se suelta cualquier filtro forzado previo.
  useEffect(() => {
    if (isBusinessClosedNow) setSelectedFilter('all');
    else if (isPreorderTab) setSelectedFilter('preorder_only');
    else setSelectedFilter((prev) => (prev === 'preorder_only' ? 'all' : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPreOrderMode, isBusinessClosedNow, isPreorderTab]);

  // Anclas reales del tour en Inicio: logo, buscador, filtro y primer
  // producto. El overlay mide estos refs en vivo, no coordenadas fijas.
  useEffect(() => {
    if (!isInicio) return undefined;
    registerTarget('inicio-logo', tourLogoRef);
    registerTarget('inicio-buscar', tourSearchRef);
    registerTarget('inicio-filtros', tourFilterRef);
    registerTarget('inicio-producto', tourProductRef);
    return () => {
      unregisterTarget('inicio-logo');
      unregisterTarget('inicio-buscar');
      unregisterTarget('inicio-filtros');
      unregisterTarget('inicio-producto');
    };
  }, [isInicio, registerTarget, unregisterTarget]);

  // Ancla del tour en Explorar (misma pantalla, otra pestana).
  useEffect(() => {
    if (!isExplorar) return undefined;
    registerTarget('explorar-buscar', tourExploreRef);
    return () => unregisterTarget('explorar-buscar');
  }, [isExplorar, registerTarget, unregisterTarget]);

  // Acciones del drawer para el tour (abrir/cerrar desde Inicio).
  useEffect(() => {
    if (!isInicio) return undefined;
    registerAction('open-drawer', () => navigation.openDrawer?.());
    registerAction('close-drawer', () => navigation.closeDrawer?.());
    return () => {
      unregisterAction('open-drawer');
      unregisterAction('close-drawer');
    };
  }, [isInicio, navigation, registerAction, unregisterAction]);

  // Si Inicio se desmonta a media tour (p. ej. Owner cambia a vista
  // personal y entra OwnerHome), el tour se detiene: el overlay nunca
  // queda flotando sobre otra pantalla con textos de Inicio.
  useEffect(() => {
    tourActiveRef.current = tourActive;
  }, [tourActive]);

  useEffect(() => {
    return () => {
      if (tourActiveRef.current) stopTourFn();
    };
  }, [stopTourFn]);

  // Tour spotlight multitapantalla del cliente (todas las pantallas
  // disponibles para cliente, incluido el drawer).
  // Condiciones del propietario:
  //  1) cliente nuevo -> el tour recorre Inicio, Explorar, ficha,
  //     Checkout de ejemplo, drawer, historial, favoritos y pedidos;
  //  2) boton Saltar: en la primera vez en este tour aparece recien
  //     despues de Inicio + Checkout de ejemplo; si el cliente vuelve
  //     al tour en otra sesion, Saltar sale inmediatamente (skipFromIndex);
  //  3) cliente que actualiza a esta version -> se repite hasta 4 sesiones.
  // Se marca visto solo al completar el recorrido; "Saltar" no lo marca.
  useEffect(() => {
    if (!isInicio || !isAuthenticated) return undefined;
    if (isStaff && !isClientMode) return undefined;
    if (tourStartedRef.current || hasRegisteredTourThisRun()) return undefined;
    if (!Array.isArray(products) || products.length === 0) return undefined;

    let cancelled = false;
    (async () => {
      try {
        const [seen, sessions, installKind] = await Promise.all([
          hasSeenTour(),
          getTourSessions(),
          detectInstallKind(),
        ]);
        if (cancelled || tourStartedRef.current) return;
        if (seen || sessions >= DEFAULT_TOUR_SESSIONS) return;

        const sessionNumber = await registerTourSession();
        if (cancelled || sessionNumber > DEFAULT_TOUR_SESSIONS) return;

        tourStartedRef.current = true;
        const txt = businessInfo?.texts || {};
        const demoProduct = (Array.isArray(products) ? products.find((p) => !p.agotado) : null) || products[0];
        const toTabs = (screen, innerParams) => ({
          name: 'Main',
          params: {
            screen: 'MainTabs',
            params: innerParams ? { screen, params: innerParams } : { screen },
          },
        });
        startTour([
          {
            target: 'inicio-logo',
            delay: 500,
            title: txt.tourWelcomeTitle || '',
            body: txt.tourWelcomeBody || '',
          },
          {
            target: 'inicio-buscar',
            interact: true,
            action: 'close-drawer',
            expect: demoProduct?.nombre,
            title: txt.tourSearchTitle || '',
            body: (txt.tourSearchBody || '').replace('{producto}', demoProduct?.nombre || 'el producto'),
          },
          {
            target: 'inicio-filtros',
            interact: true,
            action: 'close-drawer',
            title: txt.tourFilterTitle || '',
            body: txt.tourFilterBody || '',
          },
          {
            target: 'inicio-producto',
            interact: true,
            action: 'close-drawer',
            title: txt.tourProductTitle || '',
            body: txt.tourProductBody || '',
          },
          {
            target: 'explorar-buscar',
            interact: true,
            route: toTabs('ExplorarTab'),
            delay: 700,
            title: txt.tourExploreTitle || '',
            body: txt.tourExploreBody || '',
          },
          {
            target: 'detalle-agregar',
            interact: true,
            route: toTabs('ExplorarTab', { screen: 'ProductDetail', params: { product: demoProduct } }),
            delay: 850,
            title: txt.tourDetailTitle || '',
            body: txt.tourDetailBody || '',
          },
          {
            target: 'carrito-checkout',
            interact: true,
            route: toTabs('CarritoTab'),
            demoProduct,
            delay: 850,
            title: txt.tourDemoCartTitle || '',
            body: txt.tourDemoCartBody || '',
          },
          {
            target: 'drawer-perfil',
            route: toTabs('InicioTab'),
            action: 'open-drawer',
            delay: 850,
            title: txt.tourDrawerTitle || '',
            body: txt.tourDrawerBody || '',
          },
          {
            target: 'drawer-abierto',
            action: 'open-drawer',
            delay: 450,
            title: txt.tourOpenTitle || '',
            body: txt.tourOpenBody || '',
          },
          {
            target: 'drawer-menu',
            interact: true,
            action: 'open-drawer',
            delay: 450,
            title: txt.tourMenuTitle || '',
            body: txt.tourMenuBody || '',
          },
          {
            target: 'historial-lista',
            route: toTabs('Historial'),
            action: 'close-drawer',
            delay: 850,
            title: txt.tourHistoryTitle || '',
            body: txt.tourHistoryBody || '',
          },
          {
            target: 'favoritos-lista',
            route: toTabs('Favoritos'),
            delay: 750,
            title: txt.tourFavoritesTitle || '',
            body: txt.tourFavoritesBody || '',
          },
          {
            target: 'pedidos-lista',
            route: toTabs('PedidosTab'),
            delay: 750,
            title: txt.tourOrdersTitle || '',
            body: txt.tourOrdersBody || '',
          },
          {
            target: 'inicio-tabs',
            route: toTabs('InicioTab'),
            delay: 750,
            title: txt.tourTabsTitle || '',
            body: txt.tourTabsBody || '',
          },
        // Saltar (propietario): en la primera vez en este tour el boton
        // aparece recien despues de Inicio + Explorar + ficha + Checkout
        // de ejemplo (paso 7 en adelante); si el cliente vuelve al tour
        // en otra sesion, Saltar sale inmediatamente.
        ], { skipFromIndex: sessions === 0 ? 7 : 0 });
      } catch (e) {
        // Un fallo leyendo el tour nunca debe romper Inicio.
      }
    })();

    return () => { cancelled = true; };
  }, [isInicio, isAuthenticated, isStaff, isClientMode, products, businessInfo?.texts, startTour]);

  // 7. Action Handlers
  const handleIniciarMesa = async () => {
    if (!mesaClienteNombre.trim()) {
      showAlert('Error', 'Ingresa el nombre del cliente.');
      return;
    }
    setIsOpeningMesa(true);
    try {
      const orderId = generateOrderId('W');
      const cName = mesaClienteNombre.trim();
      await createDraftOrder({ orderId, cliente: cName, mesa_id: null, usuario: 'Owner' });
      setWaiterActiveSession({
        id_carrito: orderId,
        cliente: cName,
        mesa_id: null,
        mesa_nombre: 'Mostrador',
        orderId
      });
      setMesaClienteNombre('');
      setShowMesaModal(false);
    } catch (e) {
      showAlert('Error', 'No se pudo iniciar la orden.');
    } finally {
      setIsOpeningMesa(false);
    }
  };

  const handleCerrarMesaBanner = () => {
    const orderId = activeWaiterSession?.orderId;
    const mesaId = activeWaiterSession?.mesa_id;
    const isDraft = !!activeWaiterSession?.isDraft;
    
    const processLiberacion = async (finalStatus = null, shouldDelete = false) => {
      setIsClosingMesa(true);
      try {
        if (shouldDelete && orderId) {
          await deleteOrder(orderId);
        } else if (finalStatus && orderId) {
          await updateOrderStatus(orderId, finalStatus);
        }

        if (mesaId != null && mesaId !== '' && !['1','2','3','4'].includes(String(mesaId))) {
          const currentMesaNombre = activeWaiterSession?.mesa_nombre || mesaId;
          await hardResetTable(mesaId, currentMesaNombre);
        }
        
        clearCart();
        setWaiterActiveSession(null);
        await syncAllData();
        navigation.navigate('WaiterHome');
      } catch (error) {
        console.error('❌ [CIERRE] ERROR:', error);
        showAlert('Error', 'No se pudo completar el cierre.');
        navigation.navigate('WaiterHome');
      } finally {
        setIsClosingMesa(false);
      }
    };

    if (isDraft) {
      showAlert('Cerrar Mesa', '¿Borrar borrador y liberar mesa?', [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Borrar', onPress: () => processLiberacion(null, true), style: 'destructive' }
      ]);
    } else {
      showAlert('Finalizar Mesa', '¿Qué deseas hacer con este pedido?', [
        { text: 'Solo Liberar', onPress: () => processLiberacion() },
        { text: 'CANCELAR ❌', onPress: () => processLiberacion('cancelled'), style: 'destructive' },
        { text: 'COBRADA ✅', onPress: () => processLiberacion('completed'), style: 'default' }
      ]);
    }
  };

  const handleFavoritePress = (productId) => {
    if (!isAuthenticated) {
      showAlert('¡Atención!', 'Inicia sesión para guardar favoritos', [
        { text: 'Cancelar', style: 'cancel' },
        // 'Login' vive en el Stack raiz de AppNavigator (solo se registra cuando
        // !isAuthenticated). Antes se usaba 'Configuracion' > 'Login', ruta que
        // no existe en ConfigStack -> el boton no llevaba a ninguna parte.
        { text: 'Iniciar sesión', onPress: () => navigation.navigate('Login') },
      ]);
      return;
    }
    toggleFavorite(productId);
  };

  const handleSendToKitchen = async () => {
    if (cart.length === 0) {
      showAlert('Vacío', 'Agrega productos antes de enviar a cocina.');
      return;
    }
    setIsSendingToKitchen(true);
    try {
      const orderId = activeWaiterSession?.orderId;
      const total = getTotalCost();
      const itemsJson = JSON.stringify(cart.map(item => ({ 
        nombre: item.isPreOrder ? `[PRE] ${item.nombre}` : item.nombre, 
        cantidad: item.quantity, 
        precio: item.precio,
        isPreOrder: !!item.isPreOrder
      })));
      
      const success = await updateOrderStatus(orderId, 'pending', {
        'Pedido_Items': itemsJson,
        'Total': total
      });
      
      if (success) {
        clearCart();
        navigation.navigate('InicioTab');
        showAlert('¡Enviado!', 'La orden ha sido enviada a cocina.');
      }
    } catch (e) {
      showAlert('Error', 'No se pudo enviar la orden a cocina.');
    } finally {
      setIsSendingToKitchen(false);
    }
  };

  // Filtrado y búsqueda
  const processedProducts = useMemo(() => {
    // Si estamos en la pestaña de sugerencias, usamos la lista de sugeridos directamente
    if (selectedFilter === 'suggestions') {
      let sugResult = suggestedProducts || [];
      if (hasActiveSearch) {
        const term = searchTerm.toLowerCase();
        sugResult = sugResult.filter(p => 
          (p.nombre || p.name)?.toLowerCase().includes(term) || 
          (p.categoria || p.category)?.toLowerCase().includes(term)
        );
      }
      return sugResult;
    }

    let result = products || [];
    
    // Búsqueda
    if (hasActiveSearch) {
      const term = searchTerm.toLowerCase();
      result = result.filter(p => 
        p.nombre?.toLowerCase().includes(term) || 
        p.categoria?.toLowerCase().includes(term) ||
        p.subcategoria?.toLowerCase().includes(term)
      );
    }

    // Filtros específicos
    if (selectedFilter !== 'all') {
      if (selectedFilter === 'special-today') result = result.filter(p => p.edicionEspecial);
      if (selectedFilter === 'available') result = result.filter(p => !p.agotado);
      if (selectedFilter === 'offers') result = result.filter(p => p.enOferta || p.descuento > 0);
      if (selectedFilter === 'bestsellers') result = result.filter(p => p.masVendido);
      if (selectedFilter === 'recommended') result = result.filter(p => p.recomendado);
      if (selectedFilter === 'house-specials') result = result.filter(p => p.delaCasa);
      if (selectedFilter === 'preorder_only') result = result.filter(p => p.isPreOrder);
    }

    // ↕️ Ordenamiento Final: la edicion especial va primero; agotados al final.
    return [...result].sort((a, b) => {
      if (!!a.edicionEspecial !== !!b.edicionEspecial) return a.edicionEspecial ? -1 : 1;
      if (a.agotado === b.agotado) return 0;
      return a.agotado ? 1 : -1;
    });
  }, [products, suggestedProducts, searchTerm, selectedFilter, hasActiveSearch]);

  const styles = useMemo(() => StyleSheet.create({
    headerContainer: {
      // Barra translúcida: el rojo llega hasta el borde superior y los
      // iconos del sistema flotan sobre él (insets.top ya los despeja).
      paddingTop: insets.top,
      paddingBottom: 6,
      backgroundColor: colors.primary,
      ...shadows.medium,
    },
    updateBanner: {
      marginHorizontal: spacing.md,
      marginTop: spacing.sm,
      borderRadius: 12,
      overflow: 'hidden',
      elevation: 4,
      ...shadows.medium,
    },
    updateGradient: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      gap: 10,
    },
    updateText: {
      color: '#FFF',
      fontWeight: 'bold',
      fontSize: 12,
    },
    homeLogoSection: {
      // header_black.png (2172x724, fondo transparente): va directo sobre el
      // rojo, a sangre y sin ampliar de más. Sin cajas ni franjas.
      // Igual en web y movil (mismo header en ambas plataformas).
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
      paddingVertical: 6,
      marginHorizontal: 0,
      marginTop: 0,
      borderRadius: 0,
    },
    homeLogoBadge: {
      height: 76,
      aspectRatio: 2172 / 724,
      justifyContent: 'center',
      alignItems: 'center',
      overflow: 'hidden',
    },
    homeLogo: {
      height: 76,
      aspectRatio: 2172 / 724,
    },
    chipsWrapper: {
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    chipsScrollContainer: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    listContainer: {
      paddingHorizontal: spacing.sm,
      paddingBottom: 120,
      maxWidth: 1200,
      width: '100%',
      alignSelf: 'center',
    },
    sectionContainer: {
      marginTop: spacing.sm,
      paddingLeft: spacing.md,
    },
    sectionHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingRight: spacing.md,
      marginBottom: spacing.sm,
    },
    sectionTitle: {
      ...typography.h6,
      fontWeight: 'bold',
      color: colors.text.primary,
    },
    seeMoreButton: {
      paddingVertical: spacing.xs,
    },
    seeMoreText: {
      ...typography.bodySmall,
      color: colors.primary,
      fontWeight: 'bold',
    },
    horizontalProductItem: {
      width: 180,
      marginRight: spacing.md,
    },
    sectionSeparator: {
      height: 1,
      backgroundColor: colors.border,
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
      opacity: 0.3,
    },
    waiterModeBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: spacing.sm,
      justifyContent: 'center',
      gap: 10,
    },
    waiterModeText: {
      color: '#FFF',
      fontWeight: 'bold',
      fontSize: 14,
    },
    // Missing Styles Added
    sortChip: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.card,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
      borderRadius: borders.radius.round,
      marginRight: spacing.sm,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.small,
    },
    activeSortChip: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    filterIcon: {
      marginRight: spacing.xs,
    },
    filterText: {
      ...typography.bodySmall,
      color: colors.text.secondary,
      fontWeight: '500',
    },
    activeFilterText: {
      color: '#FFFFFF',
    },
    editorToggleBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    editorToggleText: {
      fontSize: 12,
      fontWeight: 'bold',
      flex: 1,
      marginLeft: 10,
    },
    fabAdd: {
      position: 'absolute',
      bottom: 100,
      right: 20,
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: colors.primary,
      justifyContent: 'center',
      alignItems: 'center',
      elevation: 10,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.3,
      shadowRadius: 5,
      zIndex: 100,
    }
  }), [colors, darkMode, insets]);

  const renderFilterChip = useCallback((filter) => (
    <TouchableOpacity
      key={filter.key}
      style={[
        styles.sortChip,
        selectedFilter === filter.key && styles.activeSortChip
      ]}
      onPress={() => setSelectedFilter(filter.key)}
    >
      <FontAwesome5 
        name={filter.icon} 
        size={12} 
        color={selectedFilter === filter.key ? '#FFFFFF' : colors.text.secondary} 
        opacity={0.8}
        style={styles.filterIcon}
      />
      <Text style={[
        styles.filterText, 
        selectedFilter === filter.key && styles.activeFilterText
      ]}>
        {filter.label}
      </Text>
    </TouchableOpacity>
  ), [selectedFilter, colors, styles]);

  // filterOptions moved to Memo section

  // 🔄 1. Manejo de Estado de Carga Inicial
  if (isLoading && products.length === 0) {
    return (
      <View style={[globalStyles.container, { 
        backgroundColor: colors.background, 
        justifyContent: 'center', 
        alignItems: 'center',
        padding: 40
      }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ 
          marginTop: 20, 
          color: colors.text.primary, 
          fontSize: 18, 
          fontWeight: 'bold',
          textAlign: 'center'
        }}>
          Cargando catálogo...
        </Text>
        <Text style={{ 
          marginTop: 10, 
          color: colors.text.secondary, 
          fontSize: 14,
          textAlign: 'center',
          opacity: 0.8
        }}>
          Estamos preparando el menú más fresco para ti.
        </Text>
      </View>
    );
  }

  // ❌ 2. Manejo de Errores Críticos
  if (error && products.length === 0) {
    return (
      <View style={[globalStyles.container, { 
        backgroundColor: colors.background, 
        justifyContent: 'center', 
        alignItems: 'center',
        padding: 40
      }]}>
        <View style={{ backgroundColor: colors.error + '15', padding: 25, borderRadius: 100, marginBottom: 20 }}>
          <FontAwesome5 name="exclamation-triangle" size={40} color={colors.error} />
        </View>
        <Text style={{ 
          color: colors.text.primary, 
          fontSize: 20, 
          fontWeight: 'bold',
          textAlign: 'center'
        }}>
          ¡Vaya! Algo salió mal
        </Text>
        <Text style={{ 
          marginTop: 12, 
          color: colors.text.secondary, 
          fontSize: 15,
          textAlign: 'center',
          marginBottom: 30,
          lineHeight: 22
        }}>
          No pudimos conectar con el servidor para obtener los productos.
        </Text>
        <TouchableOpacity 
          activeOpacity={0.8}
          onPress={() => refetchProducts(true)}
          style={{ 
            backgroundColor: colors.primary, 
            paddingVertical: 16, 
            paddingHorizontal: 32, 
            borderRadius: 15,
            ...shadows.medium
          }}
        >
          <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 16 }}>REINTENTAR AHORA</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (isInicio && !hasActiveSearch) {
    const sectionRules = [
      { key: 'recommended', label: 'Recomendados', filter: (p) => p.recomendado && !p.agotado, filterKey: 'recommended' },
      { key: 'offers', label: 'En oferta', filter: (p) => (p.enOferta || p.descuento > 0) && !p.agotado, filterKey: 'offers' },
      { key: 'high-rated', label: 'Mejor Valorados', filter: (p) => p.rating >= 4 && !p.agotado, filterKey: 'high-rated' },
      { key: 'bestsellers', label: 'Más Vendidos', filter: (p) => p.masVendido && !p.agotado, filterKey: 'bestsellers' },
      { key: 'house-specials', label: 'De la casa', filter: (p) => p.delaCasa && !p.agotado, filterKey: 'house-specials' },
    ];

    const secciones = sectionRules.map(rule => ({
      key: rule.key,
      label: rule.label,
      productos: products.filter(rule.filter).slice(0, 5),
      filterKey: rule.filterKey,
    }));

    // Nuevos ingresos solo si no están agotados
    const nuevosIngresos = [...(Array.isArray(products) ? products : [])]
      .filter(p => !p.agotado)
      .reverse()
      .slice(0, 5);

    if (isClientBlocked) {
      return (
        <View style={[globalStyles.container, { backgroundColor: colors.background }]}>
          <StatusBar translucent backgroundColor="transparent" barStyle="light-content" />
          <View style={styles.headerContainer}>
            <View style={styles.homeLogoSection}>
              <View style={styles.homeLogoBadge}>
                <Image
                  source={require('../assets/header_final.png')}
                  style={styles.homeLogo}
                  resizeMode="contain"
                />
              </View>
            </View>
          </View>
          <View style={{ backgroundColor: darkMode ? colors.primary + '30' : '#2D0050', paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <FontAwesome5 name="moon" size={14} color={darkMode ? colors.primary : '#B19CD9'} />
            <Text style={{ color: darkMode ? colors.text.primary : '#E6E6FA', fontWeight: 'bold', fontSize: 13 }}>{businessInfo?.texts?.closedBanner || ''}</Text>
          </View>
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
            <FontAwesome5 name="moon" size={40} color={colors.primary} />
            <Text style={{ color: colors.text.primary, fontWeight: '800', fontSize: 18, marginTop: 14, textAlign: 'center' }}>
              {businessInfo?.texts?.closedBlockedTitle || ''}
            </Text>
            <Text style={{ color: colors.text.secondary, fontSize: 14, marginTop: 8, textAlign: 'center' }}>
              {businessInfo?.texts?.closedBlockedBody || ''}
            </Text>
          </View>
        </View>
      );
    }

    return (
      <View style={[globalStyles.container, { backgroundColor: colors.background }]}>
        <StatusBar translucent backgroundColor="transparent" barStyle="light-content" />
        <View style={styles.headerContainer}>
          <View ref={tourLogoRef} collapsable={false} style={styles.homeLogoSection}>
             <View style={styles.homeLogoBadge}>
                <Image 
                  source={require('../assets/header_final.png')} 
                  style={styles.homeLogo} 
                  resizeMode="contain" 
                />
             </View>
          </View>
          <View ref={tourSearchRef} collapsable={false} style={{ marginTop: 2, zIndex: 1 }}>
            <SearchBar
              value={searchTerm}
              onChangeText={handleTourSearchChange}
              onClear={clearSearch}
              showFilterButton={true}
              onFilterPress={() => { setShowFilters(prev => !prev); notifyInteraction(); }}
              filterActive={showFilters}
              filterRef={tourFilterRef}
              onMenuPress={() => navigation.openDrawer()}
              placeholder="Buscar productos..."
              style={{ backgroundColor: darkMode ? colors.surface + 'F2' : 'rgba(255,255,255,0.95)' }}
            />
            {showFilters && (
              <ScrollView 
                horizontal 
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsScrollContainer}
              >
                {filterOptions.map(renderFilterChip)}
              </ScrollView>
            )}
          </View>
        </View>
        
        {/* 🔘 Botón de Actualización Sutil */}
        {hasUpdates && (
          <TouchableOpacity 
            activeOpacity={0.8}
            onPress={applyUpdates}
            style={styles.updateBanner}
          >
            <LinearGradient
              colors={[colors.primary, '#D62828']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.updateGradient}
            >
              <FontAwesome5 name="sync-alt" size={12} color="#FFF" />
              <Text style={styles.updateText}>Actualizaciones disponibles. Toca para refrescar</Text>
            </LinearGradient>
          </TouchableOpacity>
        )}

        {isBusinessClosedNow && (
          <View style={{ backgroundColor: darkMode ? colors.primary + '30' : '#2D0050', paddingVertical: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <FontAwesome5 name="moon" size={14} color={darkMode ? colors.primary : '#B19CD9'} />
            <Text style={{ color: darkMode ? colors.text.primary : '#E6E6FA', fontWeight: 'bold', fontSize: 13 }}>{businessInfo?.texts?.closedBanner || ''}</Text>
          </View>
        )}

        {/* 🤵 Banner de Sesión Activa (Mesero) */}
        {isWaiterWorkFlow && activeWaiterSession && (
          <View style={[styles.waiterModeBanner, { 
            backgroundColor: '#FF8C00', 
            flexDirection: 'row', 
            alignItems: 'center', 
            justifyContent: 'space-between', 
            paddingHorizontal: 14,
            paddingVertical: 12,
            zIndex: 1000,
            borderBottomWidth: 1,
            borderBottomColor: 'rgba(0,0,0,0.1)'
          }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ backgroundColor: 'rgba(255,255,255,0.2)', padding: 6, borderRadius: 20 }}>
                <FontAwesome5 name="user-tie" size={14} color="#FFF" />
              </View>
              <View>
                <Text style={{ color: '#FFF', fontSize: 10, opacity: 0.9 }}>ATENDIENDO A:</Text>
                <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 14 }}>{activeWaiterSession.cliente}</Text>
              </View>
            </View>

            <TouchableOpacity 
              onPress={handleCerrarMesaBanner}
              style={{ 
                backgroundColor: 'rgba(255,255,255,0.2)', 
                paddingVertical: 6, 
                paddingHorizontal: 12, 
                borderRadius: 20,
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.4)'
              }}
            >
              <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 11 }}>CERRAR MESA</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* 🛠️ Banner de Modo Editor para Administradores (Vista Inicio) */}
        {isAdmin && !isClientMode && (
          <EditorModeToggleBtn
            isEditorMode={isEditorMode}
            onToggle={setIsEditorMode}
            colors={colors}
          />
        )}

        {/* 👨‍💼 Banner de Modo Personal Activo (Vista Inicio) */}
        {!isClientMode && isStaff && staffModeDetails && !(activeStaffMode === 'mesero' && activeWaiterSession) && (
          <GlassPanel
            intensity={25}
            borderRadius={20}
            tint={darkMode ? 'dark' : 'light'}
            style={{
              marginHorizontal: 16,
              marginTop: 10,
              paddingVertical: 10,
              paddingHorizontal: 16,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: staffModeDetails.color + (darkMode ? '28' : '18'),
              borderColor: staffModeDetails.color + '55',
              borderWidth: 1.5,
            }}
          >
            <FontAwesome5 name={staffModeDetails.icon} size={15} color={staffModeDetails.color} />
            <Text style={[styles.editorToggleText, { color: colors.text?.primary || (darkMode ? '#FFF' : '#111'), marginLeft: 10 }]}>
              <Text style={{ fontWeight: '900', color: staffModeDetails.color }}>{staffModeDetails.label}</Text>
              {" ACTIVO"}
            </Text>
          </GlassPanel>
        )}

        <ScrollView 
          style={{ flex: 1 }} 
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 120 }}
        >
          {nuevosIngresos.length > 0 && (
            <View style={[styles.sectionContainer, { marginTop: spacing.md, paddingLeft: 0 }]}>
              <View style={[styles.sectionHeader, { paddingLeft: spacing.md }]}>
                <Text style={styles.sectionTitle}>Agregado Reciente</Text>
              </View>
              <AutoCarousel 
                data={nuevosIngresos}
                autoPlayInterval={4500}
                renderItem={({ item, index }) => (
                  <View ref={index === 0 ? tourProductRef : undefined} collapsable={false}>
                    <HeroBannerItem product={item} onPress={handleProductPress} />
                  </View>
                )}
              />
              <View style={[styles.sectionSeparator, { marginHorizontal: spacing.md }]} />
            </View>
          )}

          {secciones.filter(s => s.productos.length > 0).map(seccion => (
            <View key={seccion.key} style={styles.sectionContainer}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>{seccion.label}</Text>
                <TouchableOpacity
                  onPress={() => navigation.navigate('Explorar', {
                    screen: 'ProductList',
                    params: { filter: seccion.filterKey, sectionLabel: seccion.label }
                  })}
                  style={styles.seeMoreButton}
                >
                  <Text style={styles.seeMoreText}>Más</Text>
                </TouchableOpacity>
              </View>
              <FlatList
                data={seccion.productos}
                horizontal
                showsHorizontalScrollIndicator={false}
                keyExtractor={(item, index) => item.id?.toString() || `prod-${index}`}
                renderItem={({ item }) => (
                  <ProductItem
                    product={item}
                    onPress={handleProductPress}
                    compact
                    style={styles.horizontalProductItem}
                  />
                )}
              />
            </View>
          ))}
        </ScrollView>
        {/* ➕ Botón Flotante para Añadir Producto (Vista Inicio) */}
        {isAdmin && !isClientMode && isEditorMode && (
          <TouchableOpacity 
            style={styles.fabAdd}
            onPress={() => navigation.navigate('ProductEditor')}
          >
            <FontAwesome5 name="plus" size={24} color="#FFF" />
          </TouchableOpacity>
        )}
      </View>
    );
  }

  return (
    <View style={[globalStyles.container, { backgroundColor: colors.background }]}>
      <View ref={tourExploreRef} collapsable={false} style={styles.headerContainer}>
        <SearchBar
          value={searchTerm}
          onChangeText={handleTourSearchChange}
          onClear={clearSearch}
          onFilterPress={() => { setShowFilters(prev => !prev); notifyInteraction(); }}
          onMenuPress={() => navigation.openDrawer()}
          placeholder="Buscar en DSicario..."
          filterRef={tourFilterRef}
          filterActive={showFilters}
        />
        {isBusinessClosedNow && (
          <View style={{ backgroundColor: darkMode ? colors.primary + '30' : '#2D0050', paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <FontAwesome5 name="moon" size={12} color={darkMode ? colors.primary : '#B19CD9'} />
            <Text style={{ color: darkMode ? colors.text.primary : '#E6E6FA', fontWeight: 'bold', fontSize: 12 }}>{businessInfo?.texts?.closedBannerShort || ''}</Text>
          </View>
        )}

        {showFilters && (
          <ScrollView 
            horizontal 
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsScrollContainer}
          >
            {filterOptions.map(renderFilterChip)}
          </ScrollView>
        )}
      </View>

      {/* 🛠️ Banner de Modo Editor para Administradores */}
      {isAdmin && !isClientMode && (
        <EditorModeToggleBtn
          isEditorMode={isEditorMode}
          onToggle={setIsEditorMode}
          colors={colors}
        />
      )}

      {/* 🤵 BLOQUEO TOTAL PARA MESEROS SIN SESIÓN (Como View absoluto para no tapar toda la App) */}
      {isWaiterMode && !activeWaiterSession?.cliente && (
        <View style={{ 
          position: 'absolute', 
          top: 0, left: 0, right: 0, bottom: 0, 
          backgroundColor: 'rgba(0,0,0,0.85)', 
          zIndex: 9999, 
          justifyContent: 'center', 
          alignItems: 'center', 
          padding: 20 
        }}>
          <GlassPanel intensity={25} style={{ width: '100%', maxWidth: 350, padding: 35, alignItems: 'center', borderRadius: 30, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}>
            <View style={{ backgroundColor: colors.primary + '25', padding: 20, borderRadius: 100, marginBottom: 20 }}>
              <FontAwesome5 name="concierge-bell" size={40} color={colors.primary} />
            </View>
            
            <Text style={{ fontSize: 22, fontWeight: 'bold', color: '#FFF', textAlign: 'center', marginBottom: 10 }}>
              Atención Requerida 🤵
            </Text>
            
            <Text style={{ fontSize: 14, color: 'rgba(255,255,255,0.7)', textAlign: 'center', marginBottom: 30, lineHeight: 22 }}>
              Debes seleccionar una mesa en el panel de servicio para poder tomar pedidos.
            </Text>

            <TouchableOpacity 
              activeOpacity={0.8}
              onPress={() => setShowMesaModal(true)}
              style={{ 
                backgroundColor: colors.primary, 
                width: '100%', 
                paddingVertical: 16, 
                borderRadius: 16, 
                alignItems: 'center',
                marginBottom: 15,
                shadowColor: colors.primary,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.3,
                shadowRadius: 5,
                elevation: 6
              }}
            >
              <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 16 }}>ORDEN RÁPIDA (MOSTRADOR) 🥡</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              onPress={() => navigation.navigate('WaiterHome')}
              style={{ 
                backgroundColor: 'rgba(255,255,255,0.1)',
                width: '100%',
                paddingVertical: 14,
                borderRadius: 16,
                alignItems: 'center',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.2)'
              }}
            >
              <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 14 }}>IR AL MAPA DE MESAS 📍</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              onPress={() => {
                setActiveStaffMode(null);
                navigation.navigate('InicioTab');
              }}
              style={{ marginTop: 25 }}
            >
              <Text style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13, textDecorationLine: 'underline' }}>
                Regresar al Inicio (Salir del Modo Mesero)
              </Text>
            </TouchableOpacity>
          </GlassPanel>
        </View>
      )}

      {/* 🤵 Banner de Modo Personal Activo (Resto de modos) */}
      {!isClientMode && isStaff && staffModeDetails && activeStaffMode !== 'mesero' && (
        <GlassPanel
          intensity={25}
          borderRadius={20}
          tint={darkMode ? 'dark' : 'light'}
          style={{
            marginHorizontal: 16,
            marginTop: 8,
            marginBottom: 4,
            paddingVertical: 10,
            paddingHorizontal: 16,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: staffModeDetails.color + (darkMode ? '28' : '18'),
            borderColor: staffModeDetails.color + '55',
            borderWidth: 1.5,
          }}
        >
          <FontAwesome5 name={staffModeDetails.icon} size={15} color={staffModeDetails.color} />
          <Text style={[styles.editorToggleText, { color: colors.text?.primary || (darkMode ? '#FFF' : '#111'), marginLeft: 10 }]}>
            <Text style={{ fontWeight: '900', color: staffModeDetails.color }}>{staffModeDetails.label}</Text>
            {" ACTIVO"}
          </Text>
        </GlassPanel>
      )}

      {/* 🤵 Banner de Sesión Activa (Mesero) */}
      {isWaiterWorkFlow && activeWaiterSession && (
        <View style={[styles.waiterModeBanner, { 
          backgroundColor: '#FF8C00', 
          flexDirection: 'row', 
          alignItems: 'center', 
          justifyContent: 'space-between', 
          paddingHorizontal: 14,
          paddingVertical: 12,
          zIndex: 1000,
          borderBottomWidth: 1,
          borderBottomColor: 'rgba(0,0,0,0.1)'
        }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ backgroundColor: 'rgba(255,255,255,0.2)', padding: 6, borderRadius: 20 }}>
              <FontAwesome5 name="user-tie" size={14} color="#FFF" />
            </View>
            <View>
              <Text style={{ color: '#FFF', fontSize: 10, opacity: 0.9 }}>ATENDIENDO A:</Text>
              <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 14 }}>{activeWaiterSession.cliente}</Text>
            </View>
          </View>

          <TouchableOpacity 
            onPress={handleCerrarMesaBanner}
            style={{ 
              backgroundColor: 'rgba(255,255,255,0.2)', 
              paddingVertical: 6, 
              paddingHorizontal: 12, 
              borderRadius: 20,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.4)'
            }}
          >
            <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 11 }}>CERRAR MESA</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Modal para iniciar orden de mesa */}
      <Modal visible={showMesaModal} transparent animationType="fade" onRequestClose={() => setShowMesaModal(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
          <View style={{ width: '100%', maxWidth: 380, backgroundColor: colors.surface, borderRadius: 20, padding: 25 }}>
            <Text style={{ fontSize: 18, fontWeight: 'bold', color: colors.text.primary, marginBottom: 5 }}>🤵 Nueva Orden</Text>
            <Text style={{ color: colors.text.secondary, marginBottom: 15, fontSize: 13 }}>¿Para quién es el pedido?</Text>
            <TextInput
              placeholder="Nombre del cliente..."
              placeholderTextColor={colors.text.secondary}
              value={mesaClienteNombre}
              onChangeText={setMesaClienteNombre}
              style={{ backgroundColor: colors.background, padding: 12, borderRadius: 12, color: colors.text.primary, borderWidth: 1, borderColor: colors.border, marginBottom: 20 }}
              autoFocus
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity onPress={() => setShowMesaModal(false)} style={{ flex: 1, padding: 12, alignItems: 'center' }}>
                <Text style={{ color: colors.text.secondary, fontWeight: 'bold' }}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleIniciarMesa}
                disabled={isOpeningMesa}
                style={{ flex: 1, backgroundColor: colors.primary, padding: 12, borderRadius: 12, alignItems: 'center' }}
              >
                {isOpeningMesa
                  ? <ActivityIndicator color="#FFF" size="small" />
                  : <Text style={{ color: '#FFF', fontWeight: 'bold' }}>INICIAR</Text>
                }
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>


      <View style={{ flex: 1, flexDirection: width > 800 ? 'row' : 'column' }}>
        <View style={{ flex: 1 }}>
          {isClientBlocked ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
              <FontAwesome5 name="moon" size={40} color={colors.primary} />
              <Text style={{ color: colors.text.primary, fontWeight: '800', fontSize: 18, marginTop: 14, textAlign: 'center' }}>
                {businessInfo?.texts?.closedBlockedTitle || ''}
              </Text>
              <Text style={{ color: colors.text.secondary, fontSize: 14, marginTop: 8, textAlign: 'center' }}>
                {businessInfo?.texts?.closedBlockedBody || ''}
              </Text>
            </View>
          ) : (
          <OptimizedFlatList 
            data={processedProducts}
            renderItem={({ item }) => (
              <ProductItem 
                product={item} 
                onPress={handleProductPress}
                style={{ flex: 1, margin: 4 }}
              />
            )}
            numColumns={width > 1000 ? 4 : width > 700 ? 3 : 2}
            key={width > 1000 ? 'cols4' : width > 700 ? 'cols3' : 'cols2'}
            keyExtractor={(item, index) => item.id?.toString() || `opt-${index}`}
            contentContainerStyle={styles.listContainer}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            }
          />
          )}
        </View>

        {/* Lado derecho/inferior: Split Screen para el Mesero */}
        {isWaiterWorkFlow && activeWaiterSession && (
          <View style={[{ 
            backgroundColor: colors.surface, 
            borderLeftWidth: width > 800 ? 1 : 0, 
            borderTopWidth: width <= 800 ? 1 : 0, 
            borderColor: colors.border,
            width: width > 800 ? 320 : '100%',
            height: width <= 800 ? (cart.length > 0 ? 250 : 80) : '100%',
            padding: 10
          }]}>
            <Text style={{ fontSize: 16, fontWeight: 'bold', color: colors.text.primary, marginBottom: 10 }}>Cuenta ({cart.length})</Text>
            
            {cart.length === 0 ? (
              <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                <Text style={{ color: colors.text.secondary }}>Selecciona productos del menú</Text>
              </View>
            ) : (
              <>
                <FlatList
                  data={cart}
                  keyExtractor={(item, idx) => `cart-${item.id}-${idx}`}
                  style={{ flex: 1 }}
                  renderItem={({ item }) => (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colors.text.primary, fontSize: 13, fontWeight: 'bold' }} numberOfLines={1}>{item.nombre}</Text>
                        <Text style={{ color: colors.text.secondary, fontSize: 11 }}>RD$ {(item.precio * item.quantity).toFixed(2)}</Text>
                      </View>
                      
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 10 }}>
                        <TouchableOpacity 
                          onPress={() => updateCartItemQuantity(item.cartItemId, item.quantity - 1)}
                          style={{ backgroundColor: colors.error + '20', width: 24, height: 24, borderRadius: 12, justifyContent: 'center', alignItems: 'center' }}
                        >
                          <FontAwesome5 name="minus" size={10} color={colors.error} />
                        </TouchableOpacity>
                        
                        <Text style={{ color: colors.text.primary, fontSize: 14, fontWeight: 'bold', marginHorizontal: 8 }}>{item.quantity}</Text>
                        
                        <TouchableOpacity 
                          onPress={() => updateCartItemQuantity(item.cartItemId, item.quantity + 1)}
                          style={{ backgroundColor: colors.primary + '20', width: 24, height: 24, borderRadius: 12, justifyContent: 'center', alignItems: 'center' }}
                        >
                          <FontAwesome5 name="plus" size={10} color={colors.primary} />
                        </TouchableOpacity>
                      </View>

                      <TouchableOpacity onPress={() => removeFromCart(item.cartItemId || item.id)} style={{ padding: 5 }}>
                        <FontAwesome5 name="times" size={14} color={colors.error} />
                      </TouchableOpacity>
                    </View>
                  )}
                />
                <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, marginTop: 10 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 }}>
                    <Text style={{ fontSize: 16, fontWeight: 'bold', color: colors.text.primary }}>Total:</Text>
                    <Text style={{ fontSize: 16, fontWeight: 'bold', color: colors.primary }}>RD$ {getTotalCost().toFixed(2)}</Text>
                  </View>
                  <TouchableOpacity 
                    style={{ backgroundColor: colors.success, padding: 12, borderRadius: 8, alignItems: 'center', opacity: isSendingToKitchen ? 0.7 : 1 }}
                    onPress={handleSendToKitchen}
                    disabled={isSendingToKitchen}
                  >
                    <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 14 }}>
                      {isSendingToKitchen ? 'ENVIANDO...' : '🔥 ENVIAR A COCINA'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        )}
      </View>

      {/* Flotante SUGERIR — SOLO en PRE-ORDEN (cliente propone un producto
          que le gustaría que vendiéramos; se guarda en 'productos sugeridos').
          El '+' de editor del admin se mantiene separado. */}
      {(isPreOrderMode || (isEditorMode && isAdmin && !isClientMode)) && (
        <TouchableOpacity
          style={[styles.fabAdd, isPreOrderMode && { backgroundColor: colors.primary }]}
          onPress={() => {
            if (isPreOrderMode) {
              navigation.navigate('ProductEditor', {
                product: { isSuggestion: true },
                isSuggestionFlow: true
              });
            } else {
              navigation.navigate('ProductEditor');
            }
          }}
        >
          <FontAwesome5 name={isPreOrderMode ? "lightbulb" : "plus"} size={24} color="#FFF" />
          {isPreOrderMode && (
            <Text style={{ color: '#FFF', fontSize: 10, fontWeight: 'bold' }}>SUGERIR</Text>
          )}
        </TouchableOpacity>
      )}
      {/* Modal de Carga para Cierre de Mesa */}
      <Modal transparent visible={isClosingMesa} animationType="fade">
        <View style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.5)',
          justifyContent: 'center',
          alignItems: 'center'
        }}>
          <View style={{
            padding: 30,
            backgroundColor: darkMode ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.9)',
            borderRadius: 20,
            alignItems: 'center'
          }}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={{ marginTop: 15, color: darkMode ? '#fff' : '#333', fontWeight: 'bold' }}>Cerrando mesa...</Text>
          </View>
        </View>
      </Modal>

    </View>
  );
};

export default ProductListScreen;

// ─────────────────────────────────────────────────────────────────
// 🛠️ EditorModeToggleBtn — Estilo InDrive (botón grande + transición)
// ─────────────────────────────────────────────────────────────────
const EditorModeToggleBtn = ({ isEditorMode, onToggle, colors }) => {
  const { darkMode } = useThemeMode?.() ?? { darkMode: false };
  const [transitioning, setTransitioning] = useState(false);
  const [pendingValue, setPendingValue] = useState(null);

  // Animaciones
  const overlayOpacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.85)).current;
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const spinLoop = useRef(null);

  const handlePress = () => {
    const nextValue = !isEditorMode;
    setPendingValue(nextValue);
    setTransitioning(true);

    // Iniciar animación de entrada
    Animated.parallel([
      Animated.timing(overlayOpacity, { toValue: 1, duration: 280, useNativeDriver: Platform.OS !== 'web' }),
      Animated.spring(cardScale, { toValue: 1, friction: 6, tension: 90, useNativeDriver: Platform.OS !== 'web' }),
      Animated.timing(cardOpacity, { toValue: 1, duration: 300, useNativeDriver: Platform.OS !== 'web' }),
    ]).start();

    // Rotación continua del ícono
    spinLoop.current = Animated.loop(
      Animated.timing(spinAnim, { toValue: 1, duration: 900, useNativeDriver: Platform.OS !== 'web' })
    );
    spinLoop.current.start();

    // Aplicar cambio + salida del modal
    setTimeout(() => {
      onToggle(nextValue);
      if (spinLoop.current) spinLoop.current.stop();
      spinAnim.setValue(0);

      Animated.parallel([
        Animated.timing(overlayOpacity, { toValue: 0, duration: 300, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(cardOpacity, { toValue: 0, duration: 250, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(cardScale, { toValue: 0.85, duration: 280, useNativeDriver: Platform.OS !== 'web' }),
      ]).start(() => {
        setTransitioning(false);
        setPendingValue(null);
      });
    }, 1100);
  };

  const spin = spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const activating = pendingValue === true;

  return (
    <>
      {/* ── Banner Glass Modo Editor / Modo Vista Cliente ── */}
      <TouchableOpacity
        onPress={handlePress}
        activeOpacity={0.88}
        style={{
          marginHorizontal: 16,
          marginTop: 12,
          marginBottom: 10,
          borderRadius: 24,
          shadowColor: isEditorMode ? '#22C55E' : (darkMode ? '#000' : '#888'),
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: isEditorMode ? 0.18 : (darkMode ? 0.18 : 0.06),
          shadowRadius: 10,
          elevation: 3,
        }}
      >
        <GlassPanel
          intensity={30}
          borderRadius={24}
          tint={isEditorMode ? (darkMode ? 'dark' : 'light') : 'auto'}
          style={{
            borderWidth: 1.5,
            borderColor: isEditorMode
              ? 'rgba(34, 197, 94, 0.45)'
              : (darkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(255, 255, 255, 0.90)'),
            // Fondo explícito en nativo: el `undefined` + fallback del GlassPanel
            // dejaba una franja blanca fantasma tras el texto en Android.
            ...Platform.select({
              web: {
                backgroundColor: isEditorMode
                  ? (darkMode ? 'rgba(12, 45, 25, 0.70)' : 'rgba(235, 252, 240, 0.82)')
                  : undefined,
              },
              default: {
                backgroundColor: isEditorMode
                  ? (darkMode ? 'rgba(12, 45, 25, 0.95)' : 'rgba(235, 252, 240, 1)')
                  : colors.surface,
              },
            }),
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: 16,
              paddingVertical: 13,
            }}
          >
            {/* Ícono izquierdo con píldora redondeada suave */}
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 14,
                backgroundColor: isEditorMode
                  ? 'rgba(34, 197, 94, 0.22)'
                  : (darkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)'),
                borderWidth: 1,
                borderColor: isEditorMode
                  ? 'rgba(34, 197, 94, 0.40)'
                  : (darkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.06)'),
                alignItems: 'center',
                justifyContent: 'center',
                marginRight: 12,
              }}
            >
              <FontAwesome5
                name={isEditorMode ? 'pencil-alt' : 'eye'}
                size={18}
                color={isEditorMode ? '#22C55E' : (darkMode ? '#FFFFFF' : '#1A1A1A')}
              />
            </View>

            {/* Texto central */}
            <View style={{ flex: 1, flexShrink: 1, minWidth: 0, backgroundColor: 'transparent' }}>
              <Text
                style={{
                  color: isEditorMode
                    ? (darkMode ? '#4ADE80' : '#16A34A')
                    : (colors.text?.primary || (darkMode ? '#FFFFFF' : '#111827')),
                  fontSize: 13,
                  fontWeight: '800',
                  letterSpacing: 0.3,
                  backgroundColor: 'transparent',
                }}
                numberOfLines={1}
              >
                {isEditorMode ? 'Editor ACTIVO' : 'Vista Cliente'}
              </Text>
              <Text
                style={{
                  color: colors.text?.secondary || (darkMode ? 'rgba(255,255,255,0.60)' : 'rgba(0,0,0,0.55)'),
                  fontSize: 11,
                  marginTop: 2,
                  fontWeight: '500',
                  backgroundColor: 'transparent',
                }}
                numberOfLines={1}
              >
                {isEditorMode ? 'Toca para salir' : 'Toca para editar'}
              </Text>
            </View>

            {/* Badge de estado glass */}
            <View
              style={{
                flexShrink: 0,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 20,
                backgroundColor: isEditorMode
                  ? 'rgba(34, 197, 94, 0.20)'
                  : (darkMode ? 'rgba(227, 24, 34, 0.18)' : 'rgba(227, 24, 34, 0.10)'),
                borderWidth: 1,
                borderColor: isEditorMode
                  ? 'rgba(34, 197, 94, 0.40)'
                  : 'rgba(227, 24, 34, 0.30)',
              }}
            >
              <Text
                style={{
                  color: isEditorMode ? '#22C55E' : '#E31822',
                  fontSize: 9,
                  fontWeight: '800',
                  letterSpacing: 0.5,
                }}
                numberOfLines={1}
              >
                {isEditorMode ? '✏️ ON' : 'CLIENTE'}
              </Text>
            </View>
          </View>
        </GlassPanel>
      </TouchableOpacity>

      {/* ── Modal de transición pantalla completa glass ── */}
      <Modal visible={transitioning} transparent animationType="none" statusBarTranslucent>
        <Animated.View style={{
          flex: 1,
          backgroundColor: darkMode ? 'rgba(10, 10, 14, 0.88)' : 'rgba(18, 18, 24, 0.78)',
          justifyContent: 'center',
          alignItems: 'center',
          opacity: overlayOpacity,
          padding: 24,
        }}>
          <Animated.View style={{
            width: '100%',
            maxWidth: 340,
            alignItems: 'center',
            transform: [{ scale: cardScale }],
            opacity: cardOpacity,
          }}>
            <GlassPanel
              intensity={40}
              borderRadius={30}
              tint={darkMode ? 'dark' : 'light'}
              style={{
                width: '100%',
                paddingVertical: 36,
                paddingHorizontal: 24,
                alignItems: 'center',
                borderWidth: 1.5,
                borderColor: activating ? 'rgba(34, 197, 94, 0.45)' : 'rgba(227, 24, 34, 0.45)',
              }}
            >
              {/* Círculo animado */}
              <Animated.View style={{
                width: 110,
                height: 110,
                borderRadius: 55,
                backgroundColor: activating ? 'rgba(34, 197, 94, 0.15)' : 'rgba(227, 24, 34, 0.15)',
                borderWidth: 2,
                borderColor: activating ? 'rgba(34, 197, 94, 0.50)' : 'rgba(227, 24, 34, 0.50)',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 24,
                transform: [{ rotate: spin }],
              }}>
                <FontAwesome5
                  name={activating ? 'pencil-alt' : 'eye'}
                  size={46}
                  color={activating ? '#22C55E' : '#E31822'}
                />
              </Animated.View>

              {/* Título */}
              <Text style={{
                color: colors.text?.primary || (darkMode ? '#FFF' : '#111'),
                fontSize: 24,
                fontWeight: '900',
                letterSpacing: 0.5,
                textAlign: 'center',
                marginBottom: 6,
              }}>
                {activating ? 'Activando' : 'Desactivando'}
              </Text>
              <Text style={{
                fontSize: 18,
                fontWeight: '800',
                color: activating ? '#22C55E' : '#E31822',
                marginBottom: 12,
              }}>
                Modo Editor
              </Text>
              <Text style={{
                color: colors.text?.secondary || (darkMode ? 'rgba(255,255,255,0.65)' : 'rgba(0,0,0,0.6)'),
                fontSize: 13,
                textAlign: 'center',
                maxWidth: 260,
                lineHeight: 18,
              }}>
                {activating ? 'Preparando tu espacio de trabajo...' : 'Volviendo a la vista de cliente...'}
              </Text>
            </GlassPanel>
          </Animated.View>
        </Animated.View>
      </Modal>
    </>
  );
};

