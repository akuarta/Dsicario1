import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { useDataSync } from '../contexts/AppContext';
import { useUser } from '../contexts/UserContext';
import { countUnseenNewOrders, isMineOrder, loadSeenOrderIds } from '../utils/ordersBadge';
import { useTutorial } from '../contexts/TutorialContext';

// Solo mostramos los tabs que tengan un tabBarIcon definido
export function CustomTabBar({ state, descriptors, navigation }) {
  const insets = useSafeAreaInsets();
  const { colors, darkMode } = useTheme();
  const isDark = darkMode;
  const { registerTarget, unregisterTarget } = useTutorial();
  const barRef = useRef(null);

  useEffect(() => {
    registerTarget('inicio-tabs', barRef);
    return () => unregisterTarget('inicio-tabs');
  }, [registerTarget, unregisterTarget]);

  // Contador de pedidos nuevos (tipo WhatsApp) en el tab PEDIDOS:
  // ordenes nuevas no vistas; se limpia al abrir el Centro de Pedidos.
  const dataSync = useDataSync();
  const kitchenOrders = dataSync?.kitchenOrders || [];
  const { role, userId, email, isClientMode } = useUser();
  const [seenOrderIds, setSeenOrderIds] = useState(() => new Set());

  useEffect(() => {
    let alive = true;
    loadSeenOrderIds().then((seen) => {
      if (alive) setSeenOrderIds(seen);
    });
    return () => {
      alive = false;
    };
  }, [state?.index]);

  const isStaffForBadge = !isClientMode && ['Admin', 'Owner', 'Cocina', 'Mesero'].includes(role || '');
  const newOrdersCount = useMemo(() => {
    const visibles = isStaffForBadge
      ? kitchenOrders
      : (kitchenOrders || []).filter((o) => isMineOrder(o, userId, email));
    return countUnseenNewOrders(visibles, seenOrderIds);
  }, [kitchenOrders, seenOrderIds, isStaffForBadge, userId, email]);

  // Obtener el nombre de la ruta actual (incluso dentro de sub-stacks)
  const currentTabName = state?.routes?.[state?.index]?.name || '';

  // Buscar el nombre más profundo en el state anidado
  const getDeepRouteName = (navState) => {
    if (!navState) return '';
    let route = navState.routes[navState.index];
    while (route && route.state && typeof route.state.index === 'number' && route.state.routes) {
      route = route.state.routes[route.state.index];
    }
    return route ? route.name : '';
  };
  const deepRouteName = getDeepRouteName(state);

  // Pantallas donde NO debe aparecer la barra de pestañas
  const screensWithoutTabBar = [
    'ProductDetail', 'ProductEditor', 'Checkout', 'DeliveryTracking',
    'Carrito', 'Cart', 'CarritoTab', 'Configuracion', 'Config', 'Chat',
    'AdminDeliveryScreen', 'AdminStaff', 'StaffModeSettings',
    'ConfigPersonalData', 'ConfigDeliveryRates', 'ConfigExchangeRates',
    'ConfigPaymentMethods', 'GestionTab', 'Gestion', 'AdminUsers',
    'AdminKitchen', 'AdminWaiter',
  ];

  if (
    screensWithoutTabBar.includes(currentTabName) ||
    screensWithoutTabBar.includes(deepRouteName)
  ) {
    return null;
  }

  const visibleRoutes = state.routes.filter((route) => {
    const { options } = descriptors[route.key];
    return !!options.tabBarIcon;
  });

  // Colores del cristal según modo
  const glassBackground = isDark ? 'rgba(14, 14, 18, 0.78)' : 'rgba(252, 252, 255, 0.78)';
  const glassBorder = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.95)';
  const inactiveColor = isDark ? 'rgba(255,255,255,0.40)' : 'rgba(25,25,35,0.36)';

  const TabItems = (
    <View style={styles.inner}>
      {visibleRoutes.map((route) => {
        const { options } = descriptors[route.key];
        const isFocused = state.index === state.routes.indexOf(route);

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!isFocused && !event.defaultPrevented) {
            navigation.navigate(route.name);
          }
        };

        return (
          <TouchableOpacity
            key={route.key}
            style={styles.tab}
            onPress={onPress}
            activeOpacity={0.7}
          >
            <View style={styles.iconWrap}>
              {isFocused ? (
                <View
                  style={[
                    styles.activeIconContainer,
                    {
                      backgroundColor: colors.primary,
                      shadowColor: colors.primary,
                    },
                  ]}
                >
                  {options.tabBarIcon({ color: '#FFFFFF', size: 20, focused: true })}
                </View>
              ) : (
                <View style={styles.inactiveIconContainer}>
                  {options.tabBarIcon({ color: inactiveColor, size: 22, focused: false })}
                </View>
              )}
              {route.name === 'PedidosTab' && newOrdersCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{newOrdersCount > 99 ? '99+' : newOrdersCount}</Text>
                </View>
              )}
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  // iOS → BlurView nativo real
  if (Platform.OS === 'ios') {
    return (
      <BlurView
        ref={barRef}
        intensity={isDark ? 55 : 65}
        tint={isDark ? 'dark' : 'light'}
        style={[
          styles.container,
          { borderColor: glassBorder, bottom: insets.bottom + 14 },
        ]}
      >
        {TabItems}
      </BlurView>
    );
  }

  // Android / Web → semi-transparente + backdrop-filter (web moderno)
  return (
    <View
      ref={barRef}
      style={[
        styles.container,
        {
          backgroundColor: glassBackground,
          borderColor: glassBorder,
          bottom: insets.bottom + 14,
          // backdrop-filter funciona en web moderno sin librerías extra
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
        },
      ]}
    >
      {TabItems}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 18,
    right: 18,
    borderRadius: 32,
    borderWidth: 1,
    // Sombra profunda para efecto de elevación glass
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.20,
    shadowRadius: 32,
    elevation: 18,
    overflow: Platform.OS === 'ios' ? 'hidden' : 'visible',
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 9,
    paddingHorizontal: 6,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
  },
  iconWrap: {
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    backgroundColor: '#E11D2E',
    borderRadius: 999,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  activeIconContainer: {
    width: 50,
    height: 50,
    borderRadius: 25,
    justifyContent: 'center',
    alignItems: 'center',
    // Glow del color primario
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.48,
    shadowRadius: 14,
    elevation: 12,
  },
  inactiveIconContainer: {
    width: 50,
    height: 50,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
