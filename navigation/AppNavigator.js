import React, { useEffect, useState, useRef } from 'react';
import { View, Platform, KeyboardAvoidingView, ActivityIndicator, BackHandler, ToastAndroid } from 'react-native';
import { NavigationContainer, DefaultTheme, DarkTheme, useNavigation } from '@react-navigation/native';
import { navigationRef } from '../utils/navigationRef';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createStackNavigator } from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createDrawerNavigator, DrawerActions } from '@react-navigation/drawer';
import { Home, Compass, ShoppingCart, User, ClipboardList, History, CalendarClock } from 'lucide-react-native';

import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useUser } from '../contexts/UserContext';
import { ProductsContext, useCart } from '../contexts/AppContext';
import { markHomeReady, whenHomeReady } from '../utils/apiCore';
import { showAlert } from '../utils/showAlert';

import InicioStack from './InicioStack';
import CartStack from './CartStack';
import ProfileStack from './ProfileStack';
import PurchaseHistoryStack from './PurchaseHistoryStack';
import FavoritesStack from './FavoritesStack';
import ConfigStack from './ConfigStack';
import GestionStack from './GestionStack';
import StaffModeScreen from '../screens/StaffModeScreen';
import ProfileDrawerContent from '../components/ProfileDrawerContent';
import OwnerHomeScreen from '../screens/OwnerHomeScreen';
import PrivacyPolicyScreen from '../screens/PrivacyPolicyScreen';
import DeliveryTrackingScreen from '../screens/DeliveryTrackingScreen';
import ProductDetailScreen from '../screens/ProductDetailScreen';
import LoadingModal from '../components/LoadingModal';
import { CustomTabBar } from '../components/CustomTabBar';
import FloatingCartButton from '../components/FloatingCartButton';
import LoginScreen from '../screens/LoginScreen';
import RegisterScreen from '../screens/RegisterScreen';
import KitchenScreen from '../screens/KitchenScreen';
import RiderScreen from '../screens/RiderScreen';
import ChatScreen from '../screens/ChatScreen';
import ChatListScreen from '../screens/ChatListScreen';
import WaiterScreen from '../screens/WaiterScreen';
import ProductListScreen from '../screens/ProductListScreen';
import OrderCenterScreen from '../screens/OrderCenterScreen';
import ProductEditorScreen from '../screens/ProductEditorScreen';
import InventoryScreen from '../screens/InventoryScreen';
import UpdateService from '../utils/UpdateService';

const Tab = createBottomTabNavigator();
const Drawer = createDrawerNavigator();
const Stack = createStackNavigator();

// Deep links: dsicario://carrito, dsicario://rider, dsicario://chat?orderId=.. etc.
// La config JS funciona en el acto; en Android el sistema entrega el intent
// a la app solo si el manifiesto registra el esquema (prebuild).
// Atrás web: si React Navigation ya procesó el popstate y aterrizó en
// Inicio desde otra pantalla, abrimos el drawer justo después (el
// handler en captura no siempre llega antes que el de RN).
const drawerNavRef = { current: null };
let __prevLeafForBack = null;
let __pendingDrawerAfterPop = false;
let __pendingDrawerAt = 0;
const leafNameOfState = (state) => {
  let s = state;
  let leaf = null;
  while (s) {
    const r = s.routes?.[s.index ?? 0];
    if (!r) break;
    leaf = r.name;
    s = r.state;
  }
  return leaf;
};

const linking = {
  prefixes: ['dsicario://'],
  config: {
    screens: {
      Main: {
        screens: {
          MainTabs: {
            screens: {
              InicioTab: 'inicio',
              ExplorarTab: 'explorar',
              PreOrdenTab: 'preorden',
              PedidosTab: 'pedidos',
              Historial: 'historial',
              Favoritos: 'favoritos',
              Configuracion: 'config',
              GestionTab: 'gestion',
              StaffModeTab: 'modo',
              DeliveryTracking: 'rastreo',
              CarritoTab: {
                screens: {
                  Carrito: 'carrito',
                  Checkout: 'checkout',
                },
              },
              RiderView: 'rider',
              CocinaAdmin: 'cocina',
              WaiterHome: 'mesero',
              Chat: 'chat',
              ChatList: 'chats',
            },
          },
          Inventory: 'inventario',
        },
      },
      Login: 'ingresar',
      Register: 'registro',
    },
  },
};

const ExplorarStack = () => {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen 
        name="ProductList" 
        component={ProductListScreen} 
        options={{ headerShown: false }}
        initialParams={{ mode: 'explorar' }}
      />
      <Stack.Screen 
        name="ProductDetail" 
        component={ProductDetailScreen} 
        options={{ headerShown: false }}
      />
      <Stack.Screen 
        name="ProductEditor" 
        component={ProductEditorScreen} 
        options={{ headerShown: false }}
      />
    </Stack.Navigator>
  );
};

const PreOrderStack = () => {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen 
        name="PreOrderList" 
        component={ProductListScreen} 
        options={{ headerShown: false }}
        initialParams={{ mode: 'preorder' }}
      />
      <Stack.Screen 
        name="ProductDetail" 
        component={ProductDetailScreen} 
        options={{ headerShown: false }}
      />
      <Stack.Screen 
        name="ProductEditor" 
        component={ProductEditorScreen} 
        options={{ headerShown: false }}
      />
    </Stack.Navigator>
  );
};

const MainTabs = () => {
  const { colors } = useTheme();
  const { role, isClientMode } = useUser();
  const { activeStaffMode } = useCart();
  const tabNav = useNavigation();
  useEffect(() => {
    // MainTabs se monta como pantalla del Drawer: su navegacion ES la
    // del drawer (con openDrawer). getParent() daria la raiz (sin el).
    drawerNavRef.current = tabNav?.openDrawer ? tabNav : (tabNav.getParent?.() || tabNav);
  }, [tabNav]);

  useEffect(() => { markHomeReady(); }, []);
  const roleLow = role ? role.toLowerCase() : '';
  
  const isCocina = roleLow.includes('cocina') || roleLow.includes('cosina');
  const isDelivery = roleLow.includes('delivery') || roleLow.includes('repartidor');
  const isMesero = roleLow.includes('mesero');
  const isAdmin = roleLow.includes('admin') || roleLow === 'owner';
  const isStaff = isCocina || isDelivery || isMesero || isAdmin;
  
  // La pantalla de Inicio depende del modo activo, no solo del rol
  const getInicioScreen = () => {
    // Bloqueo estricto: Si NO es staff, siempre InicioStack (evita heredar caché de otros usuarios)
    if (!isStaff) return InicioStack;

    if (!isClientMode) {
      // Por modo activo (Cualquier empleado con switch)
      if (activeStaffMode === 'cocina') return KitchenScreen;
      if (activeStaffMode === 'mesero') return WaiterScreen;
      if (activeStaffMode === 'repartidor') return RiderScreen;
      
      // Por rol (empleados sin modo admin por defecto)
      if (isCocina && !isAdmin) return KitchenScreen;
      if (isDelivery && !isAdmin) return RiderScreen;
      if (isMesero && !isAdmin) return WaiterScreen;
    }
    // Owner/Admin sin modulo ni modo cliente: su Inicio es el personal en vivo.
    if (!isClientMode && isAdmin && !activeStaffMode) return OwnerHomeScreen;
    return InicioStack;
  };

  const getInicioLabel = () => {
    if (!isClientMode) {
      if (activeStaffMode === 'cocina') return 'COCINA';
      if (activeStaffMode === 'mesero') return 'MESAS';
      if (activeStaffMode === 'repartidor') return 'REPARTIDOR';

      if (isCocina && !isAdmin) return 'MONITOR';
      if (isDelivery && !isAdmin) return 'ENTREGAS';
      if (isMesero && !isAdmin) return 'SERVICIO';
    }
    return 'INICIO';
  };

  const InicioScreen = getInicioScreen();

  return (
    <Tab.Navigator
      // El atrás NO cambia de pestaña por historial: lo maneja el
      // handler global (drawer → Inicio → doble atrás sale).
      backBehavior="none"
      tabBar={(props) => <CustomTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        // Indicar que el tab es flotante (absolute) para que el Navigator
        // NO añada paddingBottom automático al contenido de las pantallas
        tabBarStyle: { position: 'absolute' },
        // Forzar altura en el contenedor para que el scroll funcione en web
        // cuando el tab bar es flotante (position: absolute)
        sceneStyle: Platform.select({
          web: {
            flex: 1,
            height: '100%',
            overflowY: 'scroll',
            overflowX: 'hidden',
          },
          default: {},
        }),
      }}
    >
      <Tab.Screen
        name="InicioTab"
        component={InicioScreen}
        options={{
          tabBarLabel: getInicioLabel(),
          tabBarIcon: ({ color }) => <Home color={color} size={24} />,
        }}
      />
      <Tab.Screen
        name="ExplorarTab"
        component={ExplorarStack}
        options={{
          tabBarLabel: 'EXPLORAR',
          tabBarIcon: ({ color }) => <Compass color={color} size={24} />,
        }}
      />
      <Tab.Screen
        name="PreOrdenTab"
        component={PreOrderStack}
        options={{
          tabBarLabel: 'PRE-ORDEN',
          tabBarIcon: ({ color }) => <CalendarClock color={color} size={24} />,
        }}
      />
      <Tab.Screen
        name="PedidosTab"
        component={OrderCenterScreen}
        options={{
          tabBarLabel: 'PEDIDOS',
          tabBarIcon: ({ color }) => <ClipboardList color={color} size={24} />,
        }}
      />
      <Tab.Screen 
        name="Historial" 
        component={PurchaseHistoryStack} 
        options={{ 
          tabBarLabel: 'HISTORIAL',
          tabBarIcon: ({ color }) => <History color={color} size={24} />,
        }} 
      />
      <Tab.Screen name="Favoritos" component={FavoritesStack} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Configuracion" component={ConfigStack} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="GestionTab" component={GestionStack} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="StaffModeTab" component={StaffModeScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="DeliveryTracking" component={DeliveryTrackingScreen} options={{ tabBarButton: () => null, unmountOnBlur: false }} />
      <Tab.Screen name="CarritoTab" component={CartStack} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Chat" component={ChatScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="ChatList" component={ChatListScreen} options={{ tabBarButton: () => null }} />
      
      {isStaff ? (
        <React.Fragment>
          <Tab.Screen name="CocinaAdmin" component={KitchenScreen} options={{ tabBarButton: () => null }} />
          <Tab.Screen name="WaiterHome" component={WaiterScreen} options={{ tabBarButton: () => null }} />
          <Tab.Screen name="RiderView" component={RiderScreen} options={{ tabBarButton: () => null }} />
        </React.Fragment>
      ) : null}
    </Tab.Navigator>
  );
};

const DrawerNavigator = () => {
  const { colors } = useTheme();
  const { isClientMode, role } = useUser();
  const roleLow = role ? role.toLowerCase() : '';
  const isAdmin = roleLow.includes('admin') || roleLow === 'owner';

  // Botón atrás estilo OpenCode (pedido del propietario), nativo y web:
  // - En una pantalla que no es el Inicio: abre el drawer (no salta al Inicio).
  // - Con el drawer abierto: lo cierra y vuelve al Inicio.
  // - Ya en el Inicio: doble atrás confirma la salida.
  // Si un stack interno puede retroceder (detalle, editores), manda el pop normal.
  // En web se intercepta el popstate en captura (antes que el historial de
  // React Navigation) y se revierte con forward() solo al manejar la acción.
  useEffect(() => {
    let lastExitPress = 0;
    const leafOf = (state) => {
      let s = state;
      let leaf = null;
      let stackCanPop = false;
      while (s) {
        const route = s.routes?.[s.index ?? 0];
        if (!route) break;
        leaf = route.name;
        if (s.type === 'stack' && (s.index ?? 0) > 0) stackCanPop = true;
        s = route.state;
      }
      return { leaf, stackCanPop };
    };
    const decide = () => {
      const nav = navigationRef.current;
      if (!nav) return 'default';
      const root = nav.getState();
      const drawerState = root.routes[root.index ?? 0]?.state;
      if (!drawerState) return 'default';
      const { leaf, stackCanPop } = leafOf(drawerState);
      // El Drawer esta anidado bajo la ruta raiz: despachar con target
      // explicito o la accion no lo alcanza y no abre/cierra nada.
      // OJO: el target es la KEY DEL NAVEGADOR drawer, no de la ruta.
      const drawerKey = drawerState.key;
      if (drawerState.status === 'open' || drawerState.open === true) {
        if (drawerNavRef.current?.closeDrawer) drawerNavRef.current.closeDrawer();
        else nav.dispatch({ ...DrawerActions.closeDrawer(), target: drawerKey });
        if (leaf !== 'InicioTab') nav.navigate('MainTabs', { screen: 'InicioTab' });
        return 'handled';
      }
      if (stackCanPop) return 'default';
      if (leaf !== 'InicioTab') {
        if (drawerNavRef.current?.openDrawer) drawerNavRef.current.openDrawer();
        else nav.dispatch({ ...DrawerActions.openDrawer(), target: drawerKey });
        return 'handled';
      }
      const now = Date.now();
      if (now - lastExitPress < 2000) return 'exit';
      lastExitPress = now;
      if (Platform.OS === 'web') showAlert('DSicario', 'Presiona otra vez para salir');
      else ToastAndroid.show('Presiona otra vez para salir', ToastAndroid.SHORT);
      return 'handled';
    };
    if (Platform.OS === 'web') {
      // Entrada centinela: sin ella, el primer atrás sale de la página
      // sin disparar popstate útil. Con ella, el primer atrás cae en
      // la centinela, lo revertimos con forward() y actuamos; el
      // segundo atrás confirmado salta la centinela (go(-2)) y sale.
      try { window.history.pushState({ __dsBackSentinel: true }, '', window.location.href); } catch (e) {}
      let suppress = false;
      let lastHandledAt = 0;
      const onPop = (e) => {
        if (suppress) { suppress = false; return; }
        try {
          const nav0 = navigationRef.current;
          const root0 = nav0?.getState();
          const ds0 = root0?.routes?.[root0.index ?? 0]?.state;
          const info0 = ds0 ? leafOf(ds0) : { leaf: 'sin-estado', stackCanPop: false };
          const b = document.createElement('div');
          b.textContent = `DEBUG-BACK hoja=${info0.leaf} drawer=${ds0?.status || '?'} canPop=${info0.stackCanPop} navDrawer=${!!drawerNavRef.current?.openDrawer} entry=${JSON.stringify(e?.state || null).slice(0, 60)}`;
          b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:999999;background:red;color:#fff;font-size:20px;padding:14px;text-align:center';
          document.body.appendChild(b);
        } catch (err) {}
        const now = Date.now();
        if (now - lastHandledAt < 300) return;
        const act = decide();
        if (act === 'handled') {
          lastHandledAt = now;
          suppress = true;
          e.stopPropagation();
          window.history.forward();
        } else if (act === 'exit') {
          lastHandledAt = now;
          e.stopPropagation();
          try { window.history.go(-2); } catch (err) {}
        }
        // 'default': se deja seguir el pop del historial (lo procesa RN).
      };
      const onPopAfter = () => {
        // RN puede registrar su listener después que este (efectos del
        // padre van tras los del hijo): al momento de correr aquí, la
        // marca __pendingDrawerAfterPop tal vez aún no se armó. Se
        // revisa tras un tick, cuando el pop ya aterrizó en Inicio.
        setTimeout(() => {
          if (!__pendingDrawerAfterPop || Date.now() - __pendingDrawerAt > 600) return;
          __pendingDrawerAfterPop = false;
          const nav = navigationRef.current;
          if (!nav) return;
          const root = nav.getState();
          const dk = root.routes[root.index ?? 0]?.state?.key;
          if (drawerNavRef.current?.openDrawer) drawerNavRef.current.openDrawer();
          else nav.dispatch({ ...DrawerActions.openDrawer(), target: dk });
        }, 50);
      };
      document.addEventListener('popstate', onPop, true);
      window.addEventListener('popstate', onPop, true);
      window.addEventListener('popstate', onPopAfter);
      return () => {
        document.removeEventListener('popstate', onPop, true);
        window.removeEventListener('popstate', onPop, true);
        window.removeEventListener('popstate', onPopAfter);
      };
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const act = decide();
      if (act === 'exit') {
        BackHandler.exitApp();
        return true;
      }
      return act === 'handled';
    });
    return () => sub.remove();
  }, []);

  return (
    <View style={{ 
      flex: 1,
      ...Platform.select({
        web: {
          height: '100%',
          overflow: 'hidden',
        },
        default: {},
      }),
    }}>
      <Drawer.Navigator
        drawerContent={(props) => <ProfileDrawerContent {...props} />}
        screenOptions={{
          headerShown: false,
          drawerActiveTintColor: colors.primary,
          // Fondo del contenedor del drawer = inicio del degradado del perfil:
          // la zona de status queda roja oscura, sin banda clara.
          drawerStyle: { backgroundColor: '#1A0005', width: 300 },
        }}
      >
        <Drawer.Screen name="MainTabs" component={MainTabs} options={{ drawerLabel: 'Inicio' }} />
        <Drawer.Screen name="Inventory" component={InventoryScreen} options={{ drawerLabel: 'Inventario' }} />
      </Drawer.Navigator>
      {(isClientMode || isAdmin) && <FloatingCartButton />}
    </View>
  );
};

const AppNavigator = () => {
  const { darkMode } = useTheme();
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const { syncUserRole, isClientMode, role, isSyncing } = useUser();
  const [roleReady, setRoleReady] = useState(false);
  
  // 🔑 Usar el contexto directamente SIN useProducts() para evitar re-renders
  // causados por cambios en isEditorMode que están en el mismo useMemo del contexto.
  // Solo necesitamos saber si los productos ya cargaron una vez al inicio.
  const productsCtx = React.useContext(ProductsContext);
  const productsAlreadyLoadedRef = useRef(false);
  if (productsCtx && !productsCtx.isLoading) {
    productsAlreadyLoadedRef.current = true;
  }
  const productsLoading = !productsAlreadyLoadedRef.current && (productsCtx?.isLoading ?? true);

  const roleLow = role ? role.toLowerCase() : '';
  const isAdmin = roleLow.includes('admin');

  // No duplicar syncUserRole — UserContext ya lo maneja en useEffect([user])
  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      setRoleReady(true);
      return;
    }
    // Mostrar la app inmediatamente — el rol se sincroniza en background
    setRoleReady(true);
  }, [authLoading, isAuthenticated]);

  // Pantalla de carga: se mantiene hasta que Inicio esta realmente
  // listo (auth + rol + productos cargados) con un piso minimo de
  // 2.5s para ver el cuchillo cortar en bucle. Si algo no carga (red),
  // el cuchillo sigue siempre — nunca se pasa a negro.
  const [minLoadingDone, setMinLoadingDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMinLoadingDone(true), 2500);
    return () => clearTimeout(t);
  }, []);

  const isLoading = authLoading || !roleReady || productsLoading || !minLoadingDone;

  useEffect(() => {
    // Check for updates on mount (if not in loading state)
    if (!isLoading) {
      UpdateService.checkUpdate();
    }
  }, [isLoading]);

  // Persistencia de navegacion (R5): al reabrir, la app aterriza en la
  // pantalla/pestana que estabas (con su pedido/trayecto si lo hay),
  // no siempre en Inicio. El estado se guarda en cada cambio y se
  // restaura tras el gate de carga; si falla o no hay sesion, Inicio.
  const [navState, setNavState] = useState(null);
  const [navRestored, setNavRestored] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await AsyncStorage.getItem('@dsicario_nav_state');
        if (!cancelled && saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed === 'object') setNavState(parsed);
        }
      } catch (e) { /* sin estado guardado: arranque normal */ }
      if (!cancelled) setNavRestored(true);
    })();
    return () => { cancelled = true; };
  }, []);
  const routeNameRef = React.useRef('');
  const onNavStateChange = (state) => {
    // Web: reponer la entrada centinela del atrás tras cada cambio de
    // pantalla (RN la pisa con replaceState al navegar entre pestañas).
    if (Platform.OS === 'web') {
      try { window.history.pushState({ __dsBackSentinel: true }, '', window.location.href); } catch (e) {}
    }
    try {
      const leafNow = leafNameOfState(state);
      if (leafNow === 'InicioTab' && __prevLeafForBack && __prevLeafForBack !== 'InicioTab') {
        __pendingDrawerAfterPop = true;
        __pendingDrawerAt = Date.now();
      }
      if (leafNow) __prevLeafForBack = leafNow;
      const route = state?.routes?.[state.index ?? 0];
      const name = route?.name || '';
      // Solo persistir rutas de la app ya montada (Main), nunca Login.
      if (name && routeNameRef.current !== name) routeNameRef.current = name;
      AsyncStorage.setItem('@dsicario_nav_state', JSON.stringify(state)).catch(() => {});
    } catch (e) {}
  };

  // La pantalla de carga va como OVERLAY sobre el arbol principal:
  // este monta debajo mientras tanto y el modal solo se retira
  // cuando auth/rol/productos estan listos Y Inicio ya monto y pinto
  // (homeReady). Asi nunca se ve el negro entre la carga y el Inicio.
  const [homeReady, setHomeReady] = useState(false);
  useEffect(() => {
    let alive = true;
    let t;
    whenHomeReady().then(() => {
      t = setTimeout(() => { if (alive) setHomeReady(true); }, 300);
    });
    return () => { alive = false; if (t) clearTimeout(t); };
  }, []);

  const showLoadingOverlay = isLoading || (isAuthenticated && !homeReady);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
    >
      {!navRestored ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" />
        </View>
      ) : (
        <NavigationContainer ref={navigationRef} theme={darkMode ? DarkTheme : DefaultTheme} linking={linking} initialState={isAuthenticated ? navState : undefined} onStateChange={onNavStateChange}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          {isAuthenticated ? (
            <>
              <Stack.Screen name="Main" component={DrawerNavigator} />
              <Stack.Screen name="Privacidad" component={PrivacyPolicyScreen} />
            </>
          ) : (
            <React.Fragment>
              <Stack.Screen name="Login" component={LoginScreen} />
              <Stack.Screen name="Register" component={RegisterScreen} />
              <Stack.Screen name="Privacidad" component={PrivacyPolicyScreen} />
            </React.Fragment>
          )}
        </Stack.Navigator>
        </NavigationContainer>
      )}
      <LoadingModal visible={showLoadingOverlay} />
    </KeyboardAvoidingView>
  );
};

export default AppNavigator;
