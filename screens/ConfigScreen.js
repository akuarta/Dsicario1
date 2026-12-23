import { showAlert } from '../utils/showAlert';
import React, { useState, useMemo, useEffect } from 'react';
import { 
  View, 
  Text, 
  StyleSheet, 
  ScrollView, 
  TouchableOpacity, 
  Switch, 
  Alert,
  Platform
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../contexts/AuthContext';
import { useUser } from '../contexts/UserContext';
import { useThemeMode } from '../contexts/ThemeContext';
import { useCart } from '../contexts/AppContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import { TextInput, Modal, ActivityIndicator } from 'react-native';
import { saveUser, getOrderSaveMode, setOrderSaveMode } from '../utils/api';
import Constants from 'expo-constants';
import UpdateService from '../utils/UpdateService';
import NotificationService from '../utils/notificationService';
import LoggerModal from '../components/LoggerModal';
import { getFCMToken } from '../utils/fcm';
import { CONFIG } from '../constants/Config';
import { useBackOpensDrawer } from '../hooks/useBackOpensDrawer';

const ConfigScreen = () => {
  useBackOpensDrawer();
  const [loggerModalVisible, setLoggerModalVisible] = useState(false);
  const [fcmToken, setFcmToken] = useState(null);
  const { darkMode, setThemeMode, themeMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const navigation = useNavigation();
  const { user, signOut } = useAuth();
  const { 
    username, setUsername, 
    address, setAddress, 
    phone, setPhone, 
    role, userTypeId, syncUserRole,
    isSyncing: isUserSyncing
  } = useUser();
  const isAdmin = !!(role && (role.toLowerCase() === 'admin' || role.toLowerCase() === 'owner'));

  useEffect(() => {
    if (Platform.OS === 'web') {
      getFCMToken().then(t => setFcmToken(t || null)).catch(() => {});
    }
  }, []);
  // Inicializar estado de notificaciones según el permiso actual del browser
  const getInitialNotifState = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && 'Notification' in window) {
      return window.Notification.permission === 'granted';
    }
    return true;
  };
  const [notifications, setNotifications] = useState(getInitialNotifState);
  const [saveLocalOnly, setSaveLocalOnly] = useState(false);
  useEffect(() => {
    getOrderSaveMode().then((m) => setSaveLocalOnly(m === 'local')).catch(() => {});
  }, []);
  const handleSaveModeToggle = async (val) => {
    if (!val) {
      // Activar sincronizado: avisar que guardar y limpiar tardaran mas
      showAlert(
        'Modo sincronizado',
        'Guardar en tu cuenta y limpiar el historial tardará más: cada operación se comunica con el servidor (hoja) y puede demorar varios segundos por pedido. En modo solo local es inmediato en este aparato.\n\n¿Activar el modo sincronizado?',
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Sincronizar',
            onPress: async () => {
              setSaveLocalOnly(false);
              await setOrderSaveMode('cuenta');
            },
          },
        ]
      );
      return;
    }
    setSaveLocalOnly(true);
    await setOrderSaveMode('local');
    showAlert('Guardado de pedidos', 'Los pedidos nuevos se guardarán SOLO en este aparato (no subirán a la hoja ni se verán en otros aparatos).');
  };
  const { businessInfo } = useCart();
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const insets = useSafeAreaInsets();
  const topBleed = Platform.OS === 'web' ? 0 : (insets.top || 0);

  const handleSyncProfile = async () => {
    if (!user?.email) return;
    try {
      await syncUserRole(user.email);
      showAlert('Sincronización', 'Tus datos han sido actualizados desde el servidor.');
    } catch (error) {
      showAlert('Error', 'No se pudieron sincronizar los datos.');
    }
  };

  // (Aqui vivia `handleGetLocation`, que rellenaba lat/lng del negocio con el GPS.
  //  Se elimino: era codigo muerto del modal de datos del negocio que ya no
  //  existe, y llamaba a `setTempUser`, un setter que no esta definido en ningun
  //  sitio -> reventaria si alguien lo reactivaba. La ubicacion del negocio se
  //  gestiona ahora con LocationPickerModal desde ConfigPersonalDataScreen.)

  const handleCheckUpdates = async () => {
    setIsCheckingUpdates(true);
    try {
      await UpdateService.checkUpdate(true);
    } catch (error) {
      console.error('Error checking updates:', error);
      showAlert('Error', 'No se pudo verificar la actualización.');
    } finally {
      setIsCheckingUpdates(false);
    }
  };

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      // Igual que Inicio: el rojo nace en el borde (paddingTop = inset),
      // sin margen negativo ni SafeArea intermedio.
      paddingTop: topBleed + 12,
      paddingBottom: spacing.xl,
      paddingHorizontal: spacing.xl,
      alignItems: 'center', backgroundColor: colors.primary,
      borderBottomLeftRadius: 30, borderBottomRightRadius: 30, ...shadows.medium, marginBottom: spacing.lg,
    },
    backBtn: { position: 'absolute', top: spacing.xl, left: spacing.md, zIndex: 10, padding: 10 },
    avatarContainer: {
      width: 80, height: 80, borderRadius: 40, backgroundColor: '#FFFFFF',
      justifyContent: 'center', alignItems: 'center', marginBottom: spacing.md, ...shadows.small,
    },
    avatarText: { fontSize: 32, fontWeight: 'bold', color: colors.primary },
    userName: { fontSize: typography.sizes.xl, fontWeight: typography.weights.bold, color: '#FFFFFF' },
    userEmail: { fontSize: typography.sizes.sm, color: 'rgba(255,255,255,0.8)' },
    section: { paddingHorizontal: spacing.md, marginBottom: spacing.xl },
    sectionTitle: {
      fontSize: typography.sizes.sm, fontWeight: typography.weights.bold, color: colors.primary,
      textTransform: 'uppercase', marginBottom: spacing.md, marginLeft: spacing.xs,
    },
    menuItem: {
      flexDirection: 'row', alignItems: 'center', padding: spacing.md, backgroundColor: colors.surface,
      borderRadius: borders.radius.lg, marginBottom: spacing.sm, ...shadows.small,
    },
    iconContainer: {
      width: 36, height: 36, borderRadius: 10, backgroundColor: colors.primary + '15',
      justifyContent: 'center', alignItems: 'center', marginRight: spacing.md,
    },
    menuText: { flex: 1, fontSize: typography.sizes.md, color: colors.text.primary, fontWeight: typography.weights.medium },
    themeSelector: {
      flexDirection: 'row', backgroundColor: darkMode ? '#2C2C2E' : '#E9E9EB', padding: 3,
      borderRadius: borders.radius.md, borderWidth: 1, borderColor: colors.border, gap: 2,
    },
    themeBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: borders.radius.sm + 2 },
    themeBtnActive: { backgroundColor: colors.primary, ...shadows.small },
    logoutButton: {
      margin: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
      padding: spacing.md, borderRadius: borders.radius.lg, backgroundColor: colors.error + '15',
      borderWidth: 1, borderColor: colors.error + '30',
    },
    logoutText: { fontSize: typography.sizes.md, fontWeight: typography.weights.bold, color: colors.error, marginLeft: spacing.sm },
    footerText: { textAlign: 'center', color: colors.text.secondary, fontSize: 10, marginBottom: spacing.xl },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: spacing.lg },
    modalContent: { backgroundColor: colors.background, borderRadius: borders.radius.lg, padding: spacing.xl, ...shadows.large },
    modalTitle: { fontSize: typography.sizes.lg, fontWeight: 'bold', color: colors.text.primary, marginBottom: spacing.lg, textAlign: 'center' },
    rateInputRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
    rateCurrency: { fontSize: typography.sizes.md, fontWeight: 'bold', color: colors.primary, width: 60 },
    rateInput: { backgroundColor: colors.surface, padding: spacing.md, borderRadius: borders.radius.md, color: colors.text.primary, borderWidth: 1, borderColor: colors.border, minHeight: 50, width: '100%' },
    modalBtnRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.lg },
    modalBtn: { flex: 1, padding: spacing.md, borderRadius: borders.radius.md, alignItems: 'center' },
    modalBtnCancel: { backgroundColor: colors.surface, marginRight: spacing.sm },
    modalBtnSave: { backgroundColor: colors.primary, marginLeft: spacing.sm }
  }), [colors, darkMode, topBleed]);

  const handleLogout = () => {
    showAlert('Cerrar Sesión', '¿Estás seguro de que deseas salir?', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Salir', style: 'destructive', onPress: async () => {
        try { await signOut(); } catch (error) { showAlert('Error', 'No se pudo cerrar la sesión'); }
      }}
    ]);
  };

  const SettingItem = ({ icon, title, onPress, isSwitch, value }) => (
    <TouchableOpacity style={styles.menuItem} onPress={onPress} disabled={isSwitch} activeOpacity={0.7}>
      <View style={styles.iconContainer}>
        <FontAwesome5 name={icon} size={16} color={colors.primary} />
      </View>
      <Text style={styles.menuText}>{title}</Text>
      {isSwitch ? (
        <Switch value={value} onValueChange={onPress} trackColor={{ false: colors.border, true: colors.primary }} thumbColor="white" />
      ) : (
        <FontAwesome5 name="chevron-right" size={12} color={colors.text.secondary} />
      )}
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 100 }}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
            <FontAwesome5 name="arrow-left" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.avatarContainer}>
            {isAdmin && businessInfo?.logo ? (
              <TextInput style={{ display: 'none' }} /> // Hack to avoid potential issues with empty views
            ) : null}
            <Text style={styles.avatarText}>
              {isAdmin ? (businessInfo?.name || 'D')[0].toUpperCase() : (user?.displayName || user?.email || 'U')[0].toUpperCase()}
            </Text>
          </View>
          <Text style={styles.userName}>{isAdmin ? (businessInfo?.name || 'Local DSicario') : (username || 'Usuario DSicario')}</Text>
          <Text style={styles.userEmail}>{isAdmin ? (businessInfo?.email || 'admin@dsicario.com') : (userTypeId ? `Código: ${userTypeId}` : (user?.email || 'cliente@dsicario.com'))}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{isAdmin ? 'Perfil del Local' : 'Mi Cuenta'}</Text>
          <SettingItem 
            icon={isAdmin ? "store" : "user-edit"} 
            title={isAdmin ? "Información del Local" : "Datos Personales"} 
            onPress={() => navigation.navigate('ConfigPersonalData')} 
          />
          <SettingItem 
            icon={isUserSyncing ? "spinner" : "sync"} 
            title={isUserSyncing ? "Sincronizando..." : "Sincronizar Perfil"} 
            onPress={handleSyncProfile} 
          />
          <SettingItem icon="history" title="Historial de Pedidos" onPress={() => navigation.navigate('Historial')} />
          <SettingItem icon="heart" title="Mis Favoritos" onPress={() => navigation.navigate('Favoritos')} />
        </View>

        {isAdmin && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>⚙️ ADMINISTRACIÓN</Text>
            <SettingItem icon="tools" title="Panel de Gestión" onPress={() => navigation.navigate('GestionTab')} />
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Ajustes de App</Text>
          <View style={styles.menuItem}>
            <View style={styles.iconContainer}>
              <FontAwesome5 name={darkMode ? "moon" : "sun"} size={16} color={colors.primary} />
            </View>
            <Text style={styles.menuText}>Tema Visual</Text>
            <View style={styles.themeSelector}>
              <TouchableOpacity onPress={() => setThemeMode('light')} style={[styles.themeBtn, themeMode === 'light' && styles.themeBtnActive]}>
                <FontAwesome5 name="sun" size={12} color={themeMode === 'light' ? '#FFF' : colors.text.secondary} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setThemeMode('dark')} style={[styles.themeBtn, themeMode === 'dark' && styles.themeBtnActive]}>
                <FontAwesome5 name="moon" size={12} color={themeMode === 'dark' ? '#FFF' : colors.text.secondary} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setThemeMode('system')} style={[styles.themeBtn, themeMode === 'system' && styles.themeBtnActive]}>
                <FontAwesome5 name="adjust" size={12} color={themeMode === 'system' ? '#FFF' : colors.text.secondary} />
              </TouchableOpacity>
            </View>
          </View>
          <SettingItem 
            icon="bell" 
            title="Notificaciones" 
            onPress={() => navigation.navigate('Notifications')} 
          />
          <SettingItem
            icon="shield-alt"
            title="Privacidad y términos"
            onPress={() => navigation.navigate('Privacidad')}
          />
          <SettingItem
            icon="save"
            title={saveLocalOnly ? 'Pedidos: solo este aparato' : 'Pedidos: en mi cuenta'}
            isSwitch
            value={saveLocalOnly}
            onPress={handleSaveModeToggle}
          />

          {/* Token FCM debug */}
          <TouchableOpacity style={[styles.menuItem, { backgroundColor: colors.surface + '80', paddingVertical: 8 }]} onPress={async () => {
            try {
              setFcmToken('Obteniendo...');
              const token = await getFCMToken();
              setFcmToken(token || null);
              if (!token && typeof window !== 'undefined' && window.__FCM_TOKEN_ERROR__) {
                setFcmToken(null);
                showAlert('Error FCM', window.__FCM_TOKEN_ERROR__);
              }
            } catch { setFcmToken(null); }
          }}>
            <View style={styles.iconContainer}>
              <FontAwesome5 name="fingerprint" size={14} color={colors.text.secondary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.menuText, { fontSize: 11 }]}>Token FCM (Firebase)</Text>
              <Text style={{ fontSize: 9, color: colors.text.secondary, marginTop: 2 }} numberOfLines={2} selectable>
                {fcmToken === 'Obteniendo...' 
                  ? 'Cargando Firebase...'
                  : fcmToken 
                    ? fcmToken 
                    : typeof window !== 'undefined' && window.__FCM_TOKEN_ERROR__
                      ? window.__FCM_TOKEN_ERROR__
                      : 'Toca para obtener token FCM'}
              </Text>
            </View>
          </TouchableOpacity>
          {/* Expo Push Token debug */}
          <View style={[styles.menuItem, { backgroundColor: colors.surface + '30', paddingVertical: 8 }]}>
            <View style={styles.iconContainer}>
              <FontAwesome5 name="bell" size={14} color={colors.text.secondary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.menuText, { fontSize: 11 }]}>Token Expo Push</Text>
              <Text style={{ fontSize: 9, color: colors.text.secondary, marginTop: 2 }} numberOfLines={1} selectable>
                {typeof window !== 'undefined' && window.__PUSH_TOKEN__ 
                  ? window.__PUSH_TOKEN__ 
                  : 'No disponible en localhost (CORS)'}
              </Text>
            </View>
          </View>

          {Platform.OS === 'web' && (
            <SettingItem
              icon="bug"
              title="Control de Logs"
              onPress={() => setLoggerModalVisible(true)}
            />
          )}
          <LoggerModal visible={loggerModalVisible} onClose={() => setLoggerModalVisible(false)} />
          <SettingItem 
            icon={isCheckingUpdates ? "spinner" : "download"} 
            title={isCheckingUpdates ? "Buscando..." : "Buscar Actualizaciones"} 
            onPress={handleCheckUpdates} 
          />
        </View>

        <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
          <FontAwesome5 name="power-off" size={16} color={colors.error} />
          <Text style={styles.logoutText}>Cerrar Sesión</Text>
        </TouchableOpacity>
        
        <Text style={styles.footerText}>
          DSicarioApp v{Constants.expoConfig?.version || '1.0.0'} • Hecho con amor 🇩🇴
        </Text>
      </ScrollView>


    </View>
  );
};

export default ConfigScreen;
