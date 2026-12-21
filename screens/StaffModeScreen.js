import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  Dimensions,
  Platform,
  Animated,
  Modal
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesome5, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useUser } from '../contexts/UserContext';
import { useCart } from '../contexts/AppContext';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, shadows } from '../theme/theme';
import { LinearGradient } from 'expo-linear-gradient';
import { CONFIG } from '../constants/Config';

const { width } = Dimensions.get('window');

const StaffModeScreen = () => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const navigation = useNavigation();
  const { role, email, username, isClientMode, setIsClientMode } = useUser();
  const { activeStaffMode, setActiveStaffMode } = useCart();
  // Animación de cambio de modo (mismo patrón que el overlay de
  // Modo Cliente en UserContext): tarjeta con icono girando.
  const [switchingMode, setSwitchingMode] = useState(null);
  const overlayOpacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.85)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const switchTimerRef = useRef(null);
  useEffect(() => () => { if (switchTimerRef.current) clearTimeout(switchTimerRef.current); }, []);
  const cambiarModo = (mode) => {
    if (switchingMode) return;
    const turningOff = activeStaffMode === mode.id;
    setSwitchingMode({ ...mode, turningOff });
    overlayOpacity.setValue(0);
    cardScale.setValue(0.85);
    spinAnim.setValue(0);
    Animated.parallel([
      Animated.timing(overlayOpacity, { toValue: 1, duration: 240, useNativeDriver: true }),
      Animated.spring(cardScale, { toValue: 1, friction: 6, tension: 90, useNativeDriver: true }),
    ]).start();
    Animated.timing(spinAnim, { toValue: 1, duration: 850, useNativeDriver: true }).start();
    switchTimerRef.current = setTimeout(() => {
      setActiveStaffMode(mode.id);
      Animated.parallel([
        Animated.timing(overlayOpacity, { toValue: 0, duration: 220, useNativeDriver: true }),
        Animated.timing(cardScale, { toValue: 0.9, duration: 220, useNativeDriver: true }),
      ]).start(() => {
        setSwitchingMode(null);
        navigation.navigate('MainTabs', { screen: turningOff ? 'InicioTab' : mode.screen });
      });
    }, 900);
  };

  const roleLow = role ? role.toLowerCase() : '';
  const isAdmin = roleLow.includes('admin') || roleLow === 'owner';
  const isDelivery = roleLow.includes('delivery') || roleLow.includes('repartidor');
  const isCocina = roleLow.includes('cocina') || roleLow.includes('cosina');
  const isMesero = roleLow.includes('mesero');
  
  const isOwner = email?.toLowerCase()?.trim() === CONFIG.OWNER_EMAIL?.toLowerCase()?.trim();
  const isStaff = isCocina || isDelivery || isMesero || isAdmin || isOwner;
  const insets = useSafeAreaInsets();
  const topBleed = Platform.OS === 'web' ? 0 : (insets.top || 0);

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      paddingTop: topBleed + spacing.xl + 10,
      paddingBottom: spacing.xl,
      paddingHorizontal: spacing.lg,
      borderBottomLeftRadius: 35,
      borderBottomRightRadius: 35,
      ...shadows.large,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    backBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: 'rgba(255,255,255,0.2)',
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: spacing.md,
    },
    headerTitle: { 
      fontSize: 24, 
      fontWeight: '900', 
      color: '#FFFFFF',
      letterSpacing: -0.5,
    },
    headerSub: {
      color: 'rgba(255,255,255,0.8)',
      fontSize: 14,
      marginTop: 2,
    },
    content: { 
      padding: spacing.lg,
      marginTop: -20,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 24,
      padding: spacing.lg,
      marginBottom: spacing.lg,
      ...shadows.medium,
      borderWidth: 1,
      borderColor: colors.border,
    },
    sectionLabel: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.text.secondary,
      textTransform: 'uppercase',
      letterSpacing: 1.5,
      marginBottom: spacing.md,
      marginLeft: spacing.xs,
    },
    modeCard: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: spacing.lg,
      backgroundColor: colors.surface,
      borderRadius: 22,
      marginBottom: spacing.md,
      ...shadows.small,
      borderWidth: 1,
      borderColor: colors.border,
    },
    iconBox: {
      width: 52,
      height: 52,
      borderRadius: 16,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: spacing.md,
    },
    modeText: { flex: 1, flexShrink: 1, minWidth: 0 },
    modeTitle: {
      fontSize: 17,
      fontWeight: 'bold',
      color: colors.text.primary,
    },
    modeDesc: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 2,
    },
    clientBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: spacing.lg,
      borderRadius: 24,
      marginBottom: spacing.xl,
      borderWidth: 1,
      borderColor: colors.primary + '40',
      ...shadows.medium,
    },
    adminShortcut: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: spacing.lg,
      backgroundColor: colors.surface,
      borderRadius: 20,
      marginBottom: spacing.md,
      borderLeftWidth: 5,
      ...shadows.small,
    },
    shortcutIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: spacing.md,
    }
  }), [colors, shadows, topBleed]);

  const staffModes = [
    {
      id: 'cocina',
      label: 'Monitor de Cocina',
      sub: 'Gestión de órdenes en tiempo real',
      icon: 'pot-steam',
      color: '#FF6B6B',
      visible: isStaff,
      screen: 'CocinaAdmin'
    },
    {
      id: 'mesero',
      label: 'Modo Mesero',
      sub: 'Toma de pedidos en mesa',
      icon: 'room-service',
      color: '#4ECDC4',
      visible: isStaff,
      screen: 'WaiterHome'
    },
    {
      id: 'repartidor',
      label: 'Vista de Repartidor',
      sub: 'Entregas y rutas de delivery',
      icon: 'motorbike',
      color: '#45B7D1',
      visible: isStaff,
      screen: 'RiderView'
    }
  ];

  if (!isStaff) {
    return (
      <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
        <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
        <LinearGradient colors={[colors.primary, colors.primary + 'DD']} style={styles.header}>
          <View style={styles.headerRow}>
            <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
              <FontAwesome5 name="arrow-left" size={18} color="#FFF" />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Acceso Restringido</Text>
          </View>
        </LinearGradient>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 }}>
          <View style={[styles.iconBox, { backgroundColor: colors.error + '20', width: 80, height: 80, borderRadius: 40, marginBottom: 20 }]}>
            <FontAwesome5 name="lock" size={30} color={colors.error} />
          </View>
          <Text style={{ fontSize: 20, fontWeight: 'bold', color: colors.text.primary, textAlign: 'center' }}>
            Personal Autorizado Solamente
          </Text>
          <Text style={{ fontSize: 14, color: colors.text.secondary, textAlign: 'center', marginTop: 10 }}>
            Tu cuenta actual ({role}) no tiene permisos para acceder al panel de gestión.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <LinearGradient 
        colors={[colors.primary, '#2C3E50']} 
        start={{ x: 0, y: 0 }} 
        end={{ x: 1, y: 1 }} 
        style={styles.header}
      >
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => navigation.canGoBack() ? navigation.goBack() : navigation.navigate('InicioTab')} style={styles.backBtn}>
            <FontAwesome5 name="chevron-left" size={16} color="#FFF" />
          </TouchableOpacity>
          <View>
            <Text style={styles.headerTitle}>Modo Empleado</Text>
            <Text style={styles.headerSub}>{username} • {role}</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {/* MODO CLIENTE TOGGLE */}
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={() => setIsClientMode(!isClientMode)}
        >
          <LinearGradient
            colors={isClientMode ? [colors.primary + '15', colors.primary + '05'] : [colors.surface, colors.surface]}
            style={styles.clientBanner}
          >
            <View style={[styles.iconBox, { backgroundColor: isClientMode ? colors.primary : '#475569' }]}>
              <MaterialCommunityIcons name={isClientMode ? "account-eye" : "shield-account"} size={26} color="#FFF" />
            </View>
            <View style={styles.modeText}>
              <Text style={[styles.modeTitle, isClientMode && { color: colors.primary }]}>
                {isClientMode ? 'Modo Cliente Activo' : 'Perfil de Trabajo'}
              </Text>
              <Text style={styles.modeDesc}>
                {isClientMode ? 'Estás viendo la app como un usuario' : 'Las herramientas de personal están activas'}
              </Text>
            </View>
            {/* Badge de acción tipo InDrive */}
            <View style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 12,
              backgroundColor: isClientMode ? '#1E293B' : colors.primary,
              marginLeft: 8,
              flexShrink: 0,
            }}>
              <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800', letterSpacing: 0.5 }}>
                {isClientMode ? 'TRABAJAR' : 'VER APP'}
              </Text>
            </View>
          </LinearGradient>
        </TouchableOpacity>

        {!isClientMode && (
          <>
            <Text style={styles.sectionLabel}>Módulos Operativos</Text>
            {staffModes.map((mode) => (
              <TouchableOpacity 
                key={mode.id} 
                activeOpacity={0.8}
                onPress={() => cambiarModo(mode)}
              >
                <View style={[
                  styles.modeCard, 
                  activeStaffMode === mode.id && { borderColor: mode.color, borderWidth: 2, backgroundColor: mode.color + '0A' }
                ]}>
                  <View style={[styles.iconBox, { backgroundColor: mode.color }]}>
                    <MaterialCommunityIcons name={mode.icon} size={26} color="#FFF" />
                  </View>
                  <View style={styles.modeText}>
                    <Text style={styles.modeTitle} numberOfLines={2}>{mode.label}</Text>
                    <Text style={styles.modeDesc} numberOfLines={2}>{mode.sub}</Text>
                  </View>
                  <View style={{ 
                    width: 24, 
                    height: 24, 
                    borderRadius: 12, 
                    borderWidth: 2, 
                    borderColor: activeStaffMode === mode.id ? mode.color : colors.border,
                    justifyContent: 'center',
                    alignItems: 'center'
                  }}>
                    {activeStaffMode === mode.id && (
                      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: mode.color }} />
                    )}
                  </View>
                </View>
              </TouchableOpacity>
            ))}
          </>
        )}

        <View style={{ height: 60 }} />
      </ScrollView>

      {/* Transición animada al cambiar de modo de empleado */}
      <Modal visible={!!switchingMode} transparent animationType="none" statusBarTranslucent>
        <Animated.View style={{ flex: 1, backgroundColor: 'rgba(10,10,14,0.88)', justifyContent: 'center', alignItems: 'center', opacity: overlayOpacity, padding: 24 }}>
          <Animated.View style={{ width: '100%', maxWidth: 340, alignItems: 'center', transform: [{ scale: cardScale }] }}>
            <View style={{ width: '100%', paddingVertical: 36, paddingHorizontal: 24, alignItems: 'center', borderRadius: 32, borderWidth: 1.5, borderColor: (switchingMode?.color || colors.primary) + '73', backgroundColor: 'rgba(26,26,34,0.95)' }}>
              <Animated.View style={{
                width: 120, height: 120, borderRadius: 60,
                backgroundColor: (switchingMode?.color || colors.primary) + '26',
                borderWidth: 2, borderColor: (switchingMode?.color || colors.primary) + '88',
                alignItems: 'center', justifyContent: 'center', marginBottom: 26,
                transform: [{ rotate: spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
              }}>
                <MaterialCommunityIcons name={switchingMode?.icon || 'pot-steam'} size={48} color={switchingMode?.color || colors.primary} />
              </Animated.View>
              <Text style={{ color: '#FFF', fontSize: 24, fontWeight: '900', letterSpacing: 0.5, textAlign: 'center', marginBottom: 8 }}>
                {switchingMode?.turningOff ? 'Saliendo de' : 'Cambiando a'}
              </Text>
              <Text style={{ fontSize: 20, fontWeight: '800', color: switchingMode?.color || colors.primary, textTransform: 'uppercase', letterSpacing: 1, textAlign: 'center' }}>
                {switchingMode?.label || ''}
              </Text>
            </View>
          </Animated.View>
        </Animated.View>
      </Modal>
    </SafeAreaView>
  );
};

export default StaffModeScreen;
