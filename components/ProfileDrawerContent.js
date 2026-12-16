import { showAlert } from '../utils/showAlert';
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Platform, Image, Switch, ActivityIndicator } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { FontAwesome5 } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useUser } from '../contexts/UserContext';
import { useCart } from '../contexts/AppContext';
import { useTutorial } from '../contexts/TutorialContext';
import { useThemeMode } from '../contexts/ThemeContext';
import { CONFIG } from '../constants/Config';
import { saveBusinessInfo, setUserOnlineStatus, setUserAvailability } from '../utils/api';
import { evalBusinessOpen } from '../utils/apiCore';

const ProfileDrawerContent = (props) => {
  const { darkMode } = useThemeMode();
  const { colors } = useTheme();
  const { signOut, user: authUser } = useAuth();
  const { username, email, role, isClientMode, setIsClientMode, userId, userTypeId, firebaseUid, disponibleTrabajo, setDisponibleTrabajo, fotoUrl, googlePhotoUrl } = useUser();
  const { clearCart, getTotalItems, activeStaffMode, setActiveStaffMode, businessInfo, updateBusinessInfo } = useCart();
  const totalItems = getTotalItems();
  const insets = useSafeAreaInsets();
  const topBleed = Platform.OS === 'web' ? 0 : (insets.top || 0);
  const { registerTarget, unregisterTarget, notifyInteraction } = useTutorial();
  const tourProfileRef = useRef(null);
  const tourMenuRef = useRef(null);
  const tourOpenRef = useRef(null);

  useEffect(() => {
    registerTarget('drawer-perfil', tourProfileRef);
    registerTarget('drawer-menu', tourMenuRef);
    registerTarget('drawer-abierto', tourOpenRef);
    return () => {
      unregisterTarget('drawer-perfil');
      unregisterTarget('drawer-menu');
      unregisterTarget('drawer-abierto');
    };
  }, [registerTarget, unregisterTarget]);
  
  const roleLow = role ? role.toLowerCase() : '';
  const isAdmin = roleLow.includes('admin') || roleLow === 'owner';
  const isDelivery = roleLow.includes('delivery') || roleLow.includes('repartidor');
  const isCocina = roleLow.includes('cocina') || roleLow.includes('cosina');
  const isMesero = roleLow.includes('mesero');
  
  const isOwner = email?.toLowerCase()?.trim() === CONFIG.OWNER_EMAIL?.toLowerCase()?.trim();
  // Temporalmente habilitamos el switch para más gente si algo falla
  const isStaff = isCocina || isDelivery || isMesero || isAdmin || isOwner;

  // Abierto/cerrado del local (debajo del ID): MISMO mecanismo que el
  // switch de Gestion, guardado en el servidor tras exito. Apagar =
  // cerrado ya; encender = abierto ya (apertura manual). Sin tocarlo,
  // manda el horario del servidor. Solo el Owner puede verlo y operarlo
  // en el drawer; ningun otro rol lo ve aqui.
  const [isSavingOpen, setIsSavingOpen] = useState(false);
  const [isSavingWork, setIsSavingWork] = useState(false);
  const isOpenNow = evalBusinessOpen(businessInfo);
  const ownerEmailNorm = String(CONFIG.OWNER_EMAIL || '').trim().toLowerCase();
  const authEmailNorm = String(authUser?.email || '').trim().toLowerCase();
  const profileEmailNorm = String(email || '').trim().toLowerCase();
  const isAuthOwner = !!authEmailNorm && authEmailNorm === ownerEmailNorm;
  // SOLO EL OWNER (nadie mas: ni cliente, ni personal, ni cuenta sin rol):
  // exige sesion autenticada del Owner cuyo correo coincida con el
  // perfil cargado (fail-closed en cualquier ventana de sincronizacion).
  const canShowOpenSwitch = !!authUser && isAuthOwner && authEmailNorm === profileEmailNorm;
  const canToggleOpen = canShowOpenSwitch && !isSavingOpen;

  const handleToggleOpen = async (newValue) => {
    if (!canToggleOpen) return;
    setIsSavingOpen(true);
    try {
      const updatedInfo = { ...businessInfo, closed: !newValue, aperturaManual: newValue };
      const res = await saveBusinessInfo(updatedInfo);
      if (res && res.success) {
        updateBusinessInfo?.(updatedInfo);
        const openNow = evalBusinessOpen(updatedInfo);
        showAlert(
          openNow ? '☀️ Negocio Abierto' : '🌙 Modo Pre-orden',
          openNow
            ? 'El local está abierto y operando normalmente.'
            : (!newValue
              ? 'El local ahora está cerrado. Inicio y Explorar quedan bloqueados a solo pre-orden.'
              : 'El horario del local lo mantiene cerrado en este momento.')
        );
      } else {
        throw new Error(res?.message || 'Error en servidor');
      }
    } catch (e) {
      console.warn('[DRAWER] toggle abierto/cerrado:', e?.message || e);
      showAlert('Error', 'No se pudo actualizar el estado en la nube.');
    } finally {
      setIsSavingOpen(false);
    }
  };

  // Disponible: switch personal; si el servidor no confirma, el switch
  // no cambia (nada de optimismo).
  const handleToggleWork = async (value) => {
    if (isSavingWork) return;
    setIsSavingWork(true);
    try {
      const res = await setDisponibleTrabajo(value);
      if (!res?.success) throw new Error(res?.error || 'sin respuesta');
    } catch (e) {
      console.warn('[DRAWER] Disponible_Trabajo:', e?.message || e);
      showAlert(
        businessInfo?.texts?.drawerWorkErrorTitle || 'Error',
        businessInfo?.texts?.drawerWorkError || 'No se pudo cambiar tu estado. Revisa la conexión.'
      );
    } finally {
      setIsSavingWork(false);
    }
  };

  const handleClearCart = () => {
    if (totalItems === 0) {
      showAlert('Carrito vacío', 'No hay productos en el carrito');
      return;
    }
    showAlert(
      'Vaciar carrito',
      '¿Estás seguro de que quieres vaciar todo el carrito?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Vaciar',
          style: 'destructive',
          onPress: () => {
            clearCart();
            showAlert('Carrito vaciado', 'Se han removido todos los productos del carrito');
          }
        }
      ]
    );
  };

  const navigate = (screen) => {
    notifyInteraction();
    props.navigation.navigate('MainTabs', { screen });
    props.navigation.closeDrawer();
  };

  // Igual pero a una ruta del Drawer (no dentro de MainTabs).
  const navigateDirect = (routeName, params) => {
    props.navigation.navigate(routeName, params);
    props.navigation.closeDrawer();
  };

  // Log de depuración para ver cambios de modo en tiempo real
  React.useEffect(() => {
    console.log('[DRAWER] Estado de Modo Personal:', activeStaffMode);
  }, [activeStaffMode]);

  const menuItems = [
    // --- SECCIÓN CLIENTE (PARA TODOS O SI ESTÁ EN MODO CLIENTE) ---
    {
      id: 10,
      title: businessInfo?.texts?.drawerCenter || 'Centro de Pedidos',
      icon: 'map-marked-alt',
      onPress: () => navigate('PedidosTab'),
      visible: (isAdmin || isCocina || isDelivery) && !isClientMode,
    },
    {
      id: 1,
      title: businessInfo?.texts?.drawerBuy || 'Comprar / Menú',
      icon: 'store',
      onPress: () => navigate('InicioTab'),
      visible: isClientMode || !isStaff || isAdmin
    },
    {
      id: 13,
      title: businessInfo?.texts?.drawerCart || 'Mi Carrito',
      icon: 'shopping-cart',
      onPress: () => navigate('CarritoTab'),
      showBadge: totalItems > 0,
      badgeCount: totalItems,
      visible: isClientMode || isAdmin
    },
    {
      id: 2,
      title: businessInfo?.texts?.drawerHistory || 'Historial de Compras',
      icon: 'history',
      onPress: () => navigate('Historial'),
      visible: isClientMode || !isStaff
    },
    {
      id: 3,
      title: businessInfo?.texts?.drawerFavorites || 'Favoritos',
      icon: 'heart',
      onPress: () => navigate('Favoritos'),
      visible: isClientMode || !isStaff
    },
    {
      id: 4,
      title: businessInfo?.texts?.drawerInventory || 'Inventario Inteligente',
      icon: 'boxes',
      onPress: () => navigateDirect('Inventory'),
      visible: isAdmin
    },
    {
      id: 5,
      title: businessInfo?.texts?.drawerSettings || 'Configuraciones',
      icon: 'cog',
      onPress: () => navigate('Configuracion'),
    },
    {
      id: 6,
      title: businessInfo?.texts?.drawerClearCart || 'Vaciar Carrito',
      icon: 'trash',
      onPress: handleClearCart,
      isDestructive: true,
      visible: isClientMode && totalItems > 0
    },
    {
      id: 7,
      title: businessInfo?.texts?.drawerAbout || 'Acerca de',
      icon: 'info-circle',
      onPress: () => showAlert('DSicario v1.0', 'Aplicación de e-commerce desarrollada con React Native\n\n© 2024 DSicario'),
    },
  ];

  const isDark = darkMode;

  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    // Header con imagen de fondo y glassmorphism encima
    headerGradient: {
      paddingTop: 40,
      paddingBottom: 28,
      paddingHorizontal: 20,
      alignItems: 'center',
    },
    avatarRing: {
      width: 88,
      height: 88,
      borderRadius: 44,
      borderWidth: 2.5,
      borderColor: 'rgba(255,255,255,0.50)',
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 14,
      backgroundColor: '#000',   // Negro que hace juego con logo_dark
      overflow: 'hidden',
    },
    avatarImg: {
      width: 88,
      height: 88,
      borderRadius: 44,
    },
    userName: {
      fontSize: 18,
      fontWeight: '800',
      color: '#FFFFFF',
      letterSpacing: 0.4,
      marginBottom: 2,
    },
    userEmail: {
      fontSize: 12,
      color: 'rgba(255,255,255,0.70)',
      marginBottom: 10,
    },
    roleRow: {
      flexDirection: 'row',
      gap: 6,
      flexWrap: 'wrap',
      justifyContent: 'center',
    },
    userRole: {
      fontSize: 10,
      color: '#fff',
      backgroundColor: 'rgba(0,0,0,0.28)',
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 12,
      overflow: 'hidden',
      fontWeight: '700',
      letterSpacing: 0.8,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.18)',
    },
    modeSection: {
      padding: 14,
      marginHorizontal: 12,
      marginTop: 14,
      borderRadius: 16,
      backgroundColor: colors.primary + '15',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    modeText: { fontSize: 14, fontWeight: '700', color: colors.text?.primary },
    modeSub: { fontSize: 11, color: colors.text?.secondary },
    menuContainer: { marginTop: 10 },
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 13,
      paddingHorizontal: 20,
    },
    menuIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.primary + '18',
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 14,
    },
    menuIconWrapDestructive: {
      backgroundColor: (colors.error || '#FF3B30') + '18',
    },
    menuItemTitle: {
      fontSize: 15,
      color: colors.text?.primary,
      flex: 1,
      fontWeight: '500',
    },
    destructiveText: { color: colors.error || '#FF3B30' },
    badge: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingHorizontal: 7,
      paddingVertical: 2,
      marginLeft: 6,
    },
    badgeText: { color: '#fff', fontWeight: '800', fontSize: 10 },
    separator: {
      height: 1,
      backgroundColor: colors.border,
      marginHorizontal: 20,
      marginVertical: 4,
      opacity: 0.6,
    },
  });

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <ScrollView showsVerticalScrollIndicator={false}>
        {/* ── Header con gradiente DSicario brand ── */}
        <LinearGradient
          ref={tourProfileRef}
          colors={['#1A0005', '#A80015', '#8B000F']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.headerGradient, { marginTop: 0, paddingTop: 40 + topBleed }]}
        >
          <View style={styles.avatarRing}>
            <Image
              // Foto personal del servidor; si no hay, la de la cuenta de
              // Google; si tampoco, el logo de la casa.
              source={fotoUrl ? { uri: fotoUrl } : (googlePhotoUrl ? { uri: googlePhotoUrl } : require('../assets/icon.png'))}
              style={styles.avatarImg}
              resizeMode="cover"
            />
          </View>
          <Text style={styles.userName}>{username || 'Usuario'}</Text>
          <Text style={styles.userEmail}>{email}</Text>
          <View style={styles.roleRow}>
            <Text style={styles.userRole}>{role?.toUpperCase() || 'CLIENTE'}</Text>
            {userTypeId ? (
              <Text style={[styles.userRole, { backgroundColor: 'rgba(255,255,255,0.15)' }]}>
                ID: {userTypeId}
              </Text>
            ) : null}
          </View>

          {/* Abierto/Cerrado del local: estado calculado por horario del
              servidor; el switch solo opera el cierre manual (staff). */}
          {/* Abierto/Cerrado del local: SOLO el Owner lo ve y lo opera. */}
          {canShowOpenSwitch ? (
          <View
            ref={tourOpenRef}
            collapsable={false}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              marginTop: 14,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 14,
              backgroundColor: 'rgba(255,255,255,0.12)',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>
              <FontAwesome5 name="store" size={15} color="#FFF" style={{ marginRight: 8 }} />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13, flexShrink: 1 }}>
                {isOpenNow
                  ? (businessInfo?.texts?.estadoAbierto || 'Estado: ABIERTO')
                  : (businessInfo?.texts?.estadoCerrado || 'Estado: CERRADO')}
              </Text>
              {isSavingOpen ? (
                <ActivityIndicator size="small" color="#FFF" style={{ marginLeft: 8 }} />
              ) : null}
            </View>
            <Switch
              value={isOpenNow}
              onValueChange={handleToggleOpen}
              disabled={!canToggleOpen}
              trackColor={{ false: 'rgba(255,255,255,0.25)', true: '#22C55E' }}
              thumbColor="#FFF"
            />
          </View>
          ) : null}
        </LinearGradient>



        {isStaff && (
          <TouchableOpacity 
            style={[styles.modeSection, { backgroundColor: colors.primary + '15', marginTop: 10, borderBottomWidth: 0, borderRadius: 15, marginHorizontal: 10 }]}
            onPress={() => navigate('StaffModeTab')}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
              <View style={{ backgroundColor: colors.primary, padding: 8, borderRadius: 10, marginRight: 12 }}>
                <FontAwesome5 name="user-shield" size={16} color="#FFF" />
              </View>
              <View>
                <Text style={styles.modeText}>MODO EMPLEADO</Text>
                <Text style={styles.modeSub}>{isClientMode ? 'Modo Cliente activo' : 'Modo Personal activo'}</Text>
              </View>
            </View>
            <FontAwesome5 name="chevron-right" size={14} color={colors.primary} />
          </TouchableOpacity>
        )}
        {isStaff && (
          <View
            style={[
              styles.modeSection,
              {
                backgroundColor: (disponibleTrabajo ? '#22C55E' : (colors.text?.secondary || '#6B7280')) + '15',
                marginTop: 8,
                marginBottom: 0,
                borderBottomWidth: 0,
                borderRadius: 15,
                marginHorizontal: 10,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
              <View
                style={{
                  backgroundColor: disponibleTrabajo ? '#22C55E' : (colors.text?.secondary || '#6B7280'),
                  padding: 8,
                  borderRadius: 10,
                  marginRight: 12,
                }}
              >
                <FontAwesome5 name="user-check" size={16} color="#FFF" />
              </View>
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.modeText}>
                  {businessInfo?.texts?.drawerAvailable || 'DISPONIBLE'}
                </Text>
                <Text style={styles.modeSub}>
                  {disponibleTrabajo
                    ? (businessInfo?.texts?.drawerAvailableOn || 'Tomando tareas')
                    : (businessInfo?.texts?.drawerAvailableOff || 'No estás tomando tareas')}
                </Text>
              </View>
            </View>
            {isSavingWork ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Switch
                value={disponibleTrabajo}
                onValueChange={handleToggleWork}
                trackColor={{ false: colors.border, true: '#22C55E80' }}
                thumbColor={disponibleTrabajo ? '#22C55E' : '#F4F3F4'}
              />
            )}
          </View>
        )}
        {!isStaff && (
          <TouchableOpacity
            style={[styles.modeSection, { marginTop: 10, marginBottom: 0, borderBottomWidth: 0, borderRadius: 15 }]}
            onPress={() => { props.navigation.navigate('MainTabs', { screen: 'Configuracion', params: { screen: 'Únete' } }); props.navigation.closeDrawer(); }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
              <View style={{ backgroundColor: colors.primary, padding: 8, borderRadius: 10, marginRight: 12 }}>
                <FontAwesome5 name="user-plus" size={16} color="#FFF" />
              </View>
              <View>
                <Text style={styles.modeText}>¿Quieres ser empleado?</Text>
                <Text style={styles.modeSub}>Únete al equipo DSicario</Text>
              </View>
            </View>
            <FontAwesome5 name="chevron-right" size={14} color={colors.primary} />
          </TouchableOpacity>
        )}
        <View style={styles.menuContainer}>
          {menuItems.map((item, idx) => {
            if (item.visible === false) return null;
            const isLast = idx === menuItems.filter(i => i.visible !== false).length - 1;
            return (
              <React.Fragment key={item.id}>
                <TouchableOpacity
                  ref={item.id === 2 ? tourMenuRef : undefined}
                  style={styles.menuItem}
                  onPress={item.onPress}
                  activeOpacity={0.7}
                >
                  <View style={[
                    styles.menuIconWrap,
                    item.isDestructive && styles.menuIconWrapDestructive,
                  ]}>
                    <FontAwesome5
                      name={item.icon}
                      size={15}
                      color={item.isDestructive ? (colors.error || '#FF3B30') : colors.primary}
                    />
                  </View>
                  <Text style={[
                    styles.menuItemTitle,
                    item.isDestructive && styles.destructiveText,
                  ]}>
                    {item.title}
                  </Text>
                  {item.showBadge && item.badgeCount > 0 && (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>
                        {item.badgeCount > 99 ? '99+' : item.badgeCount}
                      </Text>
                    </View>
                  )}
                  {!item.isDestructive && (
                    <FontAwesome5 name="chevron-right" size={11} color={colors.text?.light} />
                  )}
                </TouchableOpacity>
                {!isLast && <View style={styles.separator} />}
              </React.Fragment>
            );
          })}
        </View>
        
        <View style={[styles.separator, { marginTop: 16, marginBottom: 0 }]} />
        <TouchableOpacity
          style={styles.menuItem}
          onPress={() => {
            const handleLogout = async () => {
              console.log(`[USER_PRESENCE] 🔴 CIERRE DE SESIÓN INICIADO para UID: ${firebaseUid}`);
              try {
                if (email || (userId && userId !== 'N/A') || firebaseUid) {
                  console.log(`[USER_PRESENCE] 🔴 Enviando estado OFFLINE al servidor para UID: ${firebaseUid}, DeliveryID: ${userId}, Name: ${username}`);
                  await setUserOnlineStatus(userId || firebaseUid, false, email, username);
                  if (isStaff && email) {
                    await setUserAvailability(email, false, userId, username);
                  }
                }
              } catch (e) {
                console.warn('[USER_PRESENCE] Error marcando offline al salir:', e);
              }
              console.log(`[USER_PRESENCE] 🔴 Cerrando sesión en Firebase...`);
              signOut();
            };

            if (Platform.OS === 'web') {
              const confirm = window.confirm('¿Estás seguro de que quieres salir?');
              if (confirm) {
                handleLogout();
              }
            } else {
              showAlert(
                "Cerrar Sesión",
                "¿Estás seguro de que quieres salir?",
                [
                  { text: "Cancelar", style: "cancel" },
                  { text: "Salir", onPress: handleLogout, style: "destructive" }
                ]
              );
            }
          }}
        >
          <FontAwesome5 name="sign-out-alt" size={20} color={colors.text?.secondary || '#666'} style={{ marginRight: 16 }} />
          <Text style={[styles.menuItemTitle, { color: colors.text?.secondary || '#666' }]}>{businessInfo?.texts?.drawerLogout || 'Cerrar Sesión'}</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Botón Estilo InDrive fijo en la parte inferior */}
      {isStaff && (
        <View style={{ padding: 16, backgroundColor: colors.background, borderTopWidth: 1, borderTopColor: colors.border || '#eee' }}>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => setIsClientMode(!isClientMode)}
            style={{
              backgroundColor: isClientMode ? '#A3E635' : '#1E293B', // InDrive lime green or dark mode
              borderRadius: 24,
              paddingVertical: 18,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: 12,
              shadowColor: isClientMode ? '#A3E635' : '#000',
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: 0.3,
              shadowRadius: 10,
              elevation: 6,
            }}
          >
            <FontAwesome5 
              name={isClientMode ? "user-shield" : "user"} 
              size={20} 
              color={isClientMode ? '#111' : '#FFF'} 
            />
            <Text style={{ color: isClientMode ? '#111' : '#FFF', fontSize: 18, fontWeight: '900', letterSpacing: 0.5 }}>
              {isClientMode ? 'MODO PERSONAL' : 'MODO CLIENTE'}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
};

export default ProfileDrawerContent;