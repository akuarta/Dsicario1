import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Platform,
  StatusBar
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import GlassPanel from '../components/GlassPanel';
import { useAuth } from '../contexts/AuthContext';
import { useUser } from '../contexts/UserContext';
import { useTutorial } from '../contexts/TutorialContext';
import { useCart } from '../contexts/AppContext';
import { getProposalAgeMs, CHECKOUT_TTL_MS } from '../utils/checkoutSession';
import { fetchOrders, fetchKitchenOrders, deleteOrdersBatch, archiveTrato, updateOrderStatus } from '../utils/api';
import ButtonRow from '../components/ui/ButtonRow';
import AppButton from '../components/ui/AppButton';
import { showAlert } from '../utils/showAlert';
import CuttingKnifeLoader from '../components/ui/CuttingKnifeLoader';
import TopLoadingBar from '../components/ui/TopLoadingBar';

const PurchaseHistoryScreen = ({ navigation }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const { user: authUser } = useAuth();
  const { userId, email: contextUserEmail, role, isClientMode } = useUser();
  const { activeStaffMode } = useCart();
  const { registerTarget: registerTourTarget, unregisterTarget: unregisterTourTarget } = useTutorial();
  const tourHistoryRef = useRef(null);

  useEffect(() => {
    registerTourTarget('historial-lista', tourHistoryRef);
    return () => unregisterTourTarget('historial-lista');
  }, [registerTourTarget, unregisterTourTarget]);
  
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [cancellingId, setCancellingId] = useState(null);

  useEffect(() => {
    loadOrders();
  }, [userId, contextUserEmail]);

  const loadOrders = async () => {
    try {
      // Si no hay identidad, no intentamos cargar nada por seguridad
      if (!userId && !contextUserEmail) {
        setOrders([]);
        setIsLoading(false);
        return;
      }

      const allOrders = await fetchOrders();

      // Regla unica de abandono (15 min): una propuesta ORD-… Aceptado
      // sin formalizar que vencio = el cliente perdio el pedido (app
      // cerrada sin reanudar). Se archiva como cancelado en Tratos y
      // sale de Pedidos ANTES de mostrar el historial: Mis Compras
      // nunca muestra "vivo" un pedido abandonado del servidor.
      // El borrado es del servidor primero; el refresco de la lista
      // viene despues, nunca al reves (confirmar solo tras guardar).
      try {
        const stale = (allOrders || []).filter(o => {
          const oid = String(o.ID_Pedido || o.id || '');
          const st = String(o.estado || o.Estado || '').toLowerCase();
          if (!/^ORD-/i.test(oid)) return false;
          if (st !== 'aceptado' && st !== 'accepted' && st !== 'propuesta' && st !== 'proposal') return false;
          const age = getProposalAgeMs({ id: oid, fecha: o.Fecha || o.fecha, hora: o.hora || o.Entrada });
          return age != null && age > CHECKOUT_TTL_MS;
        });
        if (stale.length > 0) {
          for (const o of stale) {
            const oid = String(o.ID_Pedido || o.id || '');
            const st = String(o.estado || '').toLowerCase();
            await archiveTrato(oid, (st === 'aceptado' || st === 'accepted') ? 'cancelado' : 'vencido').catch(() => {});
          }
          await deleteOrdersBatch(stale.map(o => o.ID_Pedido || o.id), {});
          console.log('[Historial] Propuestas abandonadas canceladas:', stale.map(o => o.ID_Pedido || o.id).join(', '));
          const fresh = await fetchKitchenOrders().catch(() => null);
          if (fresh && fresh.length) {
            // Re-derivar la lista visible desde el servidor ya limpio.
            allOrders.length = 0;
            allOrders.push(...fresh.map(o => ({
              ...o,
              email: String(o.email || o.Email || '').toLowerCase(),
              EmailUser: String(o.email || o.Email || '').toLowerCase(),
              ID_Usuario: o.id_user || o.ID_Usuario || '',
            })));
          }
        }
      } catch (e) {
        console.warn('[Historial] limpieza de abandonados fallo:', e?.message || e);
      }
      const roleLow = (role || '').toLowerCase();
      const myId = String(userId || '').trim();
      const myEmail = String(contextUserEmail || authUser?.email || '').trim().toLowerCase();

      // Historial NUNCA compartido: cada cuenta ve solo lo suyo, incluso
      // admin/owner en modo cliente. El "ve todo" del admin vive solo en
      // el Centro de Pedidos (staff), no en Mis Compras.
      const inClientView = isClientMode || roleLow === 'cliente' || !roleLow;
      const isAdmin = !inClientView && (roleLow === 'admin' || roleLow === 'owner' || roleLow === 'administrador');

      const filtered = isAdmin ? allOrders : allOrders.filter(o => {
        // Cliente: pedidos propios
        if (roleLow === 'cliente' || !roleLow.includes('cocina') && !roleLow.includes('mesero') && !roleLow.includes('delivery') && !roleLow.includes('repartidor')) {
          const orderUserId = String(o.id_user || o.ID_Usuario || '').trim();
          const orderEmail = String(o.EmailUser || o.email || '').trim().toLowerCase();
          return (myId !== '' && orderUserId === myId) || (myEmail !== '' && orderEmail === myEmail);
        }
        // Cocinero: pedidos que él preparó
        if (roleLow.includes('cocina') || roleLow.includes('cosina')) {
          const orderCocinero = String(o.ID_Cocinero || '').trim().toLowerCase();
          return orderCocinero !== '' && orderCocinero === myEmail;
        }
        // Mesero: pedidos que él atendió
        if (roleLow.includes('mesero')) {
          const orderMesero = String(o.ID_Mesero || '').trim().toLowerCase();
          return orderMesero !== '' && orderMesero === myEmail;
        }
        // Repartidor: pedidos que él entregó
        if (roleLow.includes('delivery') || roleLow.includes('repartidor')) {
          const orderRider = String(o.ID_Repartidor || o.repartidorId || '').trim().toLowerCase();
          return orderRider !== '' && (orderRider === myEmail || orderRider === myId);
        }
        return false;
      }).sort((a, b) => {
        const dateA = new Date(a.Fecha || a.timestamp || 0);
        const dateB = new Date(b.Fecha || b.timestamp || 0);
        return dateB - dateA;
      });
      
      setOrders(filtered);
    } catch (error) {
      console.log('Error loading history:', error);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  // Limpiar historial: solo pedidos finalizados (rechazados, cancelados
  // y entregados) de la lista visible; los activos no se tocan.
  const TERMINAL_HISTORY_STATES = ['rechazado', 'rejected', 'cancelado', 'cancelled', 'cancelado_cliente', 'entregado', 'delivered', 'finalizado', 'completed'];
  const eligibleToClear = orders.filter(o => {
    // fetchOrders deja Estado en español del Excel ('Entregado', ...) y
    // estado normalizado ('delivered', ...): revisar ambos campos.
    const st = (o.estado || '').toLowerCase();
    const stEs = (o.Estado || '').toLowerCase();
    const oid = String(o.ID_Pedido || o.id || '');
    const isTemp = !!oid && !/^PED/i.test(oid);
    const terminal = TERMINAL_HISTORY_STATES.includes(st) || TERMINAL_HISTORY_STATES.includes(stEs);
    const tempAccepted = isTemp && (st === 'aceptado' || stEs === 'aceptado' || st === 'accepted');
    return (terminal || tempAccepted) && oid;
  });

  const handleClearHistory = () => {
    if (clearing) return;
    if (!eligibleToClear.length) {
      showAlert(
        'Nada que limpiar',
        orders.length === 0
          ? 'No tienes pedidos en tu historial.'
          : 'No hay pedidos finalizados para limpiar. Los pedidos en curso (aceptados, preparando, en camino) no se borran desde aquí: primero deben entregarse o cancelarse.'
      );
      return;
    }
    const runClear = async (localOnly) => {
      setClearing(true);
      setIsLoading(true);
      let ok = 0;
      try {
        ok = await deleteOrdersBatch(
          eligibleToClear.map(o => o.ID_Pedido || o.id),
          { localOnly }
        );
      } finally {
        await loadOrders();
        setClearing(false);
        setIsLoading(false);
      }
      showAlert(
        'Éxito',
        localOnly
          ? `Historial limpio en este aparato: ${ok} pedidos ocultos aquí (siguen en la hoja).`
          : `Historial limpio: ${ok} pedidos eliminados de tu cuenta.`
      );
    };
    showAlert(
      'Limpiar historial',
      `Hay ${eligibleToClear.length} pedidos finalizados (rechazados, cancelados y entregados). Elige dónde limpiarlos:`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Solo local', onPress: () => runClear(true) },
        { text: 'Mi cuenta', style: 'destructive', onPress: () => runClear(false) },
      ]
    );
  };

  // Cancelar un pedido en curso desde el propio historial. Nada se
  // confirma ni se oculta antes de la respuesta del servidor: primero
  // updateOrderStatus (que ademas cancela su trato ligado), despues
  // se recarga fresco desde el servidor.
  const handleCancelOrder = (item) => {
    const oid = String(item.ID_Pedido || item.id || '');
    if (!oid || cancellingId) return;
    const runCancel = async () => {
      setCancellingId(oid);
      try {
        await updateOrderStatus(oid, 'cancelled', {});
        await loadOrders();
        showAlert('Pedido cancelado', `El pedido #${oid.slice(-6)} fue cancelado. Ya puedes limpiarlo con el botón Limpiar.`);
      } catch (e) {
        console.warn('[Historial] cancelacion fallo:', e?.message || e);
        showAlert('Error', 'No se pudo cancelar el pedido. Verifica tu conexión e inténtalo de nuevo.');
      } finally {
        setCancellingId(null);
      }
    };
    showAlert(
      'Cancelar pedido',
      `¿Cancelar el pedido #${oid.slice(-6)}?\nEl servidor lo marcará cancelado y su trato se cancelará.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Sí, cancelar', style: 'destructive', onPress: runCancel },
      ]
    );
  };

  const getStatusConfig = (status) => {
    const s = (status || '').toLowerCase();
    if (['pending', 'pendiente', 'nuevo', 'nueva'].includes(s)) return { label: 'Recibido', color: colors.primary };
    if (['preparing', 'preparando'].includes(s)) return { label: 'Preparando', color: '#FF8C00' };
    if (['ready', 'listo'].includes(s)) return { label: 'Listo', color: colors.success };
    if (['accepted', 'aceptado'].includes(s)) return { label: 'Aceptado', color: colors.primary };
    if (['shipping', 'ruta', 'transito', 'on_the_way', 'en camino'].includes(s)) return { label: 'En camino', color: '#457B9D' };
    if (['delivered', 'finalizado', 'entregado'].includes(s)) return { label: 'Entregado', color: colors.success };
    if (['cancelled', 'cancelado', 'cancelado_cliente'].includes(s)) return { label: 'Cancelado', color: colors.error };
    if (['rechazado', 'rejected'].includes(s)) return { label: 'Rechazado', color: colors.error };
    if (['proposal', 'propuesta', 'borrador'].includes(s)) return { label: 'Procesando', color: colors.text.secondary };
    return { label: 'Pendiente', color: colors.text.secondary };
  };

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      padding: spacing.md,
      paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 0) + spacing.md : spacing.md,
      flexDirection: 'row',
      alignItems: 'center',
    },
    headerTitle: { 
      color: colors.text.primary, 
      fontSize: 22, 
      fontWeight: 'bold',
      marginLeft: 15
    },
    backBtn: { 
      padding: 10,
      backgroundColor: colors.surface,
      borderRadius: 12,
      ...shadows.small
    },
    clearBtn: {
      marginLeft: 'auto',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: colors.error + '15',
    },
    clearBtnText: { color: colors.error, fontSize: 13, fontWeight: 'bold' },
    list: { padding: spacing.md, paddingBottom: 120 },
    orderCard: {
      padding: spacing.md,
      borderRadius: 20,
      marginBottom: spacing.md,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.small,
    },
    orderHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },
    orderId: { fontWeight: 'bold', color: colors.text.primary, flexShrink: 1, marginRight: 8 },
    statusBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 8,
      flexShrink: 0,
    },
    statusText: { color: '#FFF', fontSize: 10, fontWeight: 'bold' },
    orderFooter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 15,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    orderDate: { fontSize: 12, color: colors.text.secondary },
    orderTotal: { fontSize: 16, fontWeight: 'bold', color: colors.success },
    emptyContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      marginTop: 100,
      opacity: 0.5
    },
    emptyText: {
      marginTop: 20,
      fontSize: 16,
      color: colors.text.secondary,
      textAlign: 'center'
    }
  }), [colors, darkMode]);

  const renderOrder = ({ item }) => {
    const s = (item.Estado || item.status || '').toLowerCase();
    const status = getStatusConfig(s);
    const oid = String(item.ID_Pedido || item.id || '');
    const ACTIVE_STATES = ['pending', 'pendiente', 'accepted', 'aceptado', 'preparing', 'preparando', 'ready', 'listo', 'proposal', 'propuesta'];
    const canCancel = ACTIVE_STATES.includes(s) && !cancellingId;
    const isCancelling = cancellingId === oid;
    return (
      <View>
        <TouchableOpacity
          onPress={() => navigation.navigate('DeliveryTracking', { orderId: item.ID_Pedido || item.id })}
        >
          <GlassPanel intensity={10} style={styles.orderCard}>
            <View style={styles.orderHeader}>
              <Text numberOfLines={1} style={styles.orderId}>Orden #{String(item.ID_Orden || item.ID_Pedido || item.id || '').toUpperCase()}</Text>
              <View style={[styles.statusBadge, { backgroundColor: status.color }]}>
                <Text style={styles.statusText}>{status.label}</Text>
              </View>
            </View>

            <Text style={{ color: colors.text.secondary, fontSize: 13 }}>
              {item.Items || 'Pedido realizado'}
            </Text>

            <View style={styles.orderFooter}>
              <Text style={styles.orderDate}>{item.Fecha || item.timestamp}</Text>
              <Text style={styles.orderTotal}>${item.Total || item.total}</Text>
            </View>
          </GlassPanel>
        </TouchableOpacity>
        {canCancel && (
          <ButtonRow style={{ marginTop: 8, marginBottom: 12 }}>
            <AppButton
              size="sm"
              variant="danger"
              icon="times-circle"
              title="Cancelar pedido"
              loading={isCancelling}
              disabled={isCancelling}
              onPress={() => handleCancelOrder(item)}
            />
          </ButtonRow>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView ref={tourHistoryRef} style={styles.container} edges={['left', 'right', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <FontAwesome5 name="chevron-left" size={18} color={colors.text.primary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {role?.toLowerCase().includes('cocina') || role?.toLowerCase().includes('cosina') ? 'Mis Preparaciones 👨‍🍳'
            : role?.toLowerCase().includes('mesero') ? 'Mis Servicios 🤵'
            : role?.toLowerCase().includes('delivery') || role?.toLowerCase().includes('repartidor') ? 'Mis Entregas 🏍️'
            : 'Mis Compras'}
        </Text>
        <TouchableOpacity onPress={handleClearHistory} disabled={clearing} style={[styles.clearBtn, eligibleToClear.length === 0 && { opacity: 0.35 }]}>
          {clearing
            ? <ActivityIndicator size="small" color={colors.error} />
            : <FontAwesome5 name="trash-alt" size={16} color={colors.error} />}
          <Text style={styles.clearBtnText}>Limpiar</Text>
        </TouchableOpacity>
      </View>

      <TopLoadingBar visible={isRefreshing || clearing} />

      {isLoading ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <CuttingKnifeLoader size={56} />
        </View>
      ) : (
        <FlatList
          data={orders}
          renderItem={renderOrder}
          keyExtractor={(item, index) => (item.id || item.ID_Orden || index).toString()}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl 
              refreshing={isRefreshing} 
              onRefresh={() => {
                setIsRefreshing(true);
                loadOrders();
              }}
              tintColor={colors.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <FontAwesome5 
                name={role?.toLowerCase().includes('cocina') || role?.toLowerCase().includes('cosina') ? 'utensils'
                  : role?.toLowerCase().includes('mesero') ? 'concierge-bell'
                  : role?.toLowerCase().includes('delivery') || role?.toLowerCase().includes('repartidor') ? 'motorcycle'
                  : 'shopping-bag'} 
                size={60} color={colors.border} 
              />
              <Text style={styles.emptyText}>
                {role?.toLowerCase().includes('cocina') || role?.toLowerCase().includes('cosina') 
                  ? 'No has preparado pedidos aún.' 
                  : role?.toLowerCase().includes('mesero') 
                  ? 'No tienes servicios registrados aún.' 
                  : role?.toLowerCase().includes('delivery') || role?.toLowerCase().includes('repartidor')
                  ? 'No has realizado entregas aún.'
                  : 'Aún no has realizado ninguna compra.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
};

export default PurchaseHistoryScreen;
