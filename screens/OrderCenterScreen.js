import { showAlert } from '../utils/showAlert';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Modal,
  ActivityIndicator,
  Platform,
  StatusBar
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import GlassPanel from '../components/GlassPanel';
import AppButton from '../components/ui/AppButton';
import ButtonRow from '../components/ui/ButtonRow';
import TopLoadingBar from '../components/ui/TopLoadingBar';
import ScannerModal from '../components/ScannerModal';
import { useDataSync, useCart } from '../contexts/AppContext';
import { useUser } from '../contexts/UserContext';
import { useAuth } from '../contexts/AuthContext';
import { updateOrderStatus, deleteOrder } from '../utils/api';
import { generatePDFBase64 } from '../utils/pdfGenerator';
import { useFocusEffect } from '@react-navigation/native';
import { isMineOrder, markOrdersSeen } from '../utils/ordersBadge';
import { useTutorial } from '../contexts/TutorialContext';


const OrderCenterScreen = ({ navigation }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const insets = useSafeAreaInsets();
  const topBleed = Platform.OS === 'web' ? 0 : (insets.top || 0);
  
  const { kitchenOrders: orders, isSyncing, syncAllData, setKitchenOrders: setOrders } = useDataSync();
  const { businessInfo } = useCart();
  const txt = (businessInfo?.texts || {});
  const { role, userId, email: userEmail, isClientMode } = useUser();
  const { user: authUser } = useAuth();
  const { registerTarget: registerTourTarget, unregisterTarget: unregisterTourTarget } = useTutorial();
  const tourOrdersRef = useRef(null);

  useEffect(() => {
    registerTourTarget('pedidos-lista', tourOrdersRef);
    return () => unregisterTourTarget('pedidos-lista');
  }, [registerTourTarget, unregisterTourTarget]);
  
  // R5/propietario: el rol se compara sin importar mayusculas ni
  // espacios ('Owner'/'owner'/'OWNER' es el mismo dueno). Antes la
  // comparacion exacta dejaba al propietario filtrado a "solo lo suyo".
  const roleLowCenter = String(role || '').trim().toLowerCase();
  const isAdmin = roleLowCenter === 'admin' || roleLowCenter === 'owner' || roleLowCenter === 'administrador';
  const isCocina = roleLowCenter === 'cocina' || roleLowCenter === 'cosina';
  const isMesero = roleLowCenter === 'mesero';
  const isOwnerRole = roleLowCenter === 'owner';

  // 🛡️ El propietario (Owner) ve TODO el Centro siempre, incluso si
  // quedo toggleado en modo cliente: el dueno nunca queda filtrado.
  // El resto del staff solo tiene acceso total fuera de modo cliente.
  const isStaff = isOwnerRole || ((isAdmin || isCocina || isMesero) && !isClientMode);

  // Contador del tab PEDIDOS (tipo WhatsApp): al abrir este centro, los
  // pedidos nuevos visibles pasan a vistos y el contador se limpia.
  useFocusEffect(
    useCallback(() => {
      const visibles = isStaff
        ? orders
        : (orders || []).filter((o) => isMineOrder(o, userId, userEmail || authUser?.email));
      markOrdersSeen(visibles);
    }, [orders, isStaff, userId, userEmail, authUser?.email])
  );

  const [activeTab, setActiveTab] = useState('pendientes'); // pendientes, preparando, ruta, entregado
  const [searchText, setSearchText] = useState('');
  const [loadingReceiptId, setLoadingReceiptId] = useState(null); // ID de la orden generando recibo
  const [updatingOrderId, setUpdatingOrderId] = useState(null); // ID de la orden actualizándose
  const [scannerVisible, setScannerVisible] = useState(false);
  const [scannedOrderId, setScannedOrderId] = useState(null);
  const [scanned, setScanned] = useState(false);
  const [isProcessingQR, setIsProcessingQR] = useState(false);

  const handleScanQR = async (data, orderId) => {
    if (scanned || isProcessingQR) return;
    setScanned(true);
    setIsProcessingQR(true);
    try {
      const payload = JSON.parse(data);
      if (payload.action === 'confirm_delivery' && String(payload.orderId) === String(orderId)) {
        await updateOrderStatus(orderId, 'delivered');
        await syncAllData();
        setScannerVisible(false);
        showAlert('Éxito', '¡Pedido recibido correctamente!');
      } else {
        showAlert('Error', 'Este código no corresponde a este pedido.');
        setScanned(false);
      }
    } catch (e) {
      showAlert('Error', 'Código no válido.');
      setScanned(false);
    } finally {
      setIsProcessingQR(false);
    }
  };


  const handleGenerateReceipt = async (item) => {
    const id = item.id || item.ID_Orden;
    setLoadingReceiptId(id);
    try {
      const orderData = {
        idorden: String(id || '').slice(-8).toUpperCase(),
        fecha: item.Fecha ? item.Fecha.split('T')[0] : new Date().toLocaleDateString(),
        hora: item.Fecha ? new Date(item.Fecha).toLocaleTimeString() : new Date().toLocaleTimeString(),
        Cliente: item.NombreUser || item.cliente || 'Invitado',
        metodo: item.TipoPago || item.metodo || 'N/A',
        items: item.items || item.productos || [],
        Subtotal: item.Subtotal || item.subtotal || item.Total || item.total || '0.00',
        ITBIS: item.ITBIS || item.impuesto || '0.00',
        Descuento: item.Descuento || item.descuento || '0.00',
        Propina: item.Propina || item.propina || '0.00',
        Total: item.Total || item.total || '0.00',
        Pagado: item.Pagado || item.pagado || item.Total || '0.00',
        Devuelta: item.Devuelta || item.cambio || '0.00',
      };
      await generatePDFBase64(orderData);
    } catch (e) {
      showAlert('Error', 'No se pudo generar el recibo. Inténtalo de nuevo.');
    } finally {
      setLoadingReceiptId(null);
    }
  };

  const statusMap = {
    'pendientes': ['pending', 'pendiente', 'nuevo', 'nueva'],
    'preparando': ['preparing', 'preparando'],
    'listo': ['ready', 'listo'],
    'ruta': ['shipping', 'transito', 'ruta', 'on_the_way'],
    'entregado': ['delivered', 'finalizado', 'entregado']
  };

  const filteredOrders = useMemo(() => {
    let result = (orders || []);

    // 🛡️ FAIL-CLOSED: sin identidad confirmada (userId/email vacios en
    // arranque o cambio de cuenta) el Centro no muestra NADA: jamas
    // historial compartido por defecto mientras el rol carga.
    const hasIdentity = !!String(userId || '').trim() || !!String(userEmail || authUser?.email || '').trim();
    if (!hasIdentity) return [];

    // 🛡️ FILTRO DE SEGURIDAD POR ROL
    if (!isStaff) {
      // Si no es personal, solo ve sus propios pedidos
      const myId = String(userId || '').trim();
      const myEmail = String(userEmail || authUser?.email || '').trim().toLowerCase();
      
      console.log('🛡️ Aplicando Filtro de Privacidad:', { myId, myEmail });

      result = result.filter(o => {
        // Usamos los nombres exactos que vienen de fetchKitchenOrders en api.js
        const orderUserId = String(o.id_user || o.id_usuario || '').trim();
        const orderEmail = String(o.email || '').trim().toLowerCase();
        
        const matchesId = myId !== '' && orderUserId !== '' && orderUserId === myId;
        const matchesEmail = myEmail !== '' && orderEmail !== '' && orderEmail === myEmail;
        
        return matchesId || matchesEmail;
      });
    } else {
      // 2. Filtro por Rol (Seguridad)
      if (!isAdmin) {
        // Si es cocina, solo ve los que están en cocina (pendientes, preparando, listo)
        if (isCocina) {
          const kitchenStatus = ['pending', 'preparing', 'ready', 'listo'];
          result = result.filter(o => kitchenStatus.includes((o.Estado || o.status || '').toLowerCase()));
        }
        // Si es mesero, solo ve pedidos del local o sus propios pedidos
        else if (isMesero) {
          result = result.filter(o => 
            (String(o.tipo || '').toLowerCase() === 'local') || 
            (String(o.id_user || o.ID_Usuario || '').trim() === String(userId).trim())
          );
        }
      }
    }

    // R1 (propietario): el Centro solo muestra pedidos CON codigo formal.
    // Las propuestas temporales ORD-… aun sin aceptar/pagar jamas salen
    // como pedidos aqui (ni con botones de staff): nacen al formalizar.
    result = result.filter(o => /^PED/i.test(String(o.ID_Pedido || o.id || o.ID_Orden || '')));

    // Filter by tab status
    const allowedStatus = statusMap[activeTab];
    result = result.filter(o => allowedStatus.includes((o.Estado || o.status || '').toLowerCase()));
    
    // Search (Solo para staff)
    if (searchText && isStaff) {
      const search = searchText.toLowerCase();
      result = result.filter(o => 
        (o.id || o.ID_Orden || '').toLowerCase().includes(search) || 
        (o.NombreUser || o.id_user || '').toLowerCase().includes(search)
      );
    }
    
    return result;
  }, [orders, activeTab, searchText, isStaff, userId, userEmail, authUser?.email]);

  const confirmAction = (msg, onConfirm) => {
    if (Platform.OS === 'web') {
      if (window.confirm(msg)) {
        onConfirm();
      }
    } else {
      showAlert('Confirmar', msg, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Aceptar', onPress: onConfirm }
      ]);
    }
  };

  const handleUpdateStatus = async (orderId, newStatus) => {
    setUpdatingOrderId(orderId);
    try {
      const res = await updateOrderStatus(orderId, newStatus);
      if (!res?.success) throw new Error(res?.message || 'El servidor no confirmó el cambio');
      // Confirmado por el servidor: recién ahora se refleja en pantalla
      setOrders(prev => prev.map(o => (o.id || o.ID_Orden) === orderId ? { ...o, Estado: newStatus } : o));
      // No alert if it was fast, just move it
    } catch (err) {
      showAlert('Error', 'No se pudo actualizar el estado');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleDeleteOrder = (orderId) => {
    showAlert(
      '⚠️ Eliminar Pedido',
      `¿Estás seguro de que deseas eliminar permanentemente el pedido #${orderId?.slice(-6)?.toUpperCase()}? Esto no se puede deshacer.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { 
          text: 'Eliminar', 
          style: 'destructive',
          onPress: async () => {
            setUpdatingOrderId(orderId);
            try {
              await deleteOrder(orderId);
              setOrders(prev => prev.filter(o => (o.id || o.ID_Orden) !== orderId));
              showAlert('Éxito', 'Pedido eliminado correctamente.');
            } catch (err) {
              showAlert('Error', 'No se pudo eliminar el pedido. Verifica tu conexión.');
            } finally {
              setUpdatingOrderId(null);
            }
          }
        }
      ]
    );
  };

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      paddingTop: topBleed + 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    headerTitle: { color: colors.text.white, fontSize: 18, fontWeight: 'bold' },
    backBtn: { padding: 5 },
    tabBar: {
      flexDirection: 'row',
      backgroundColor: colors.surface,
      marginHorizontal: spacing.md,
      marginVertical: spacing.xs,
      borderRadius: 15,
      padding: 4,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tabItem: {
      flex: 1,
      paddingVertical: 10,
      alignItems: 'center',
      borderRadius: 10,
    },
    tabItemActive: {
      backgroundColor: colors.primary,
    },
    tabText: {
      fontSize: 10,
      fontWeight: 'bold',
      color: colors.text.secondary,
    },
    tabTextActive: {
      color: '#FFF',
    },
    searchContainer: {
      paddingHorizontal: spacing.md,
      marginBottom: spacing.sm,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      height: 45,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    searchInput: {
      flex: 1,
      color: colors.text.primary,
      marginLeft: 8,
    },
    list: { padding: spacing.md, paddingBottom: 120 },
    orderCard: {
      padding: spacing.sm,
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
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      paddingBottom: 8,
    },
    orderId: { fontWeight: 'bold', color: colors.primary },
    orderTime: { fontSize: 10, color: colors.text.secondary },
    customerName: { fontSize: 16, fontWeight: 'bold', color: colors.text.primary, marginBottom: 5 },
    orderTotal: { fontSize: 18, fontWeight: 'bold', color: colors.success },
    actionRow: {
      marginTop: 15,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 12,
    },
    actionBtn: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: colors.primary + '15',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flexShrink: 1,
    },
    actionText: { color: colors.primary, fontWeight: 'bold', fontSize: 12 },
    itemsBrief: {
      backgroundColor: darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
      padding: 10,
      borderRadius: 12,
      marginVertical: 8,
    },
    itemBriefText: {
      fontSize: 12,
      color: colors.text.secondary,
      lineHeight: 18,
    }
  }), [colors, darkMode, topBleed]);

  const renderOrder = ({ item }) => {
    const id = item.id || item.ID_Orden;
    const s = (item.Estado || item.status || '').toLowerCase();
    return (
      <GlassPanel intensity={10} style={styles.orderCard}>
        <View style={styles.orderHeader}>
          <Text style={styles.orderId}>#{id?.slice(-6).toUpperCase()}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={styles.orderTime}>{item.Fecha || item.timestamp}</Text>
            {isAdmin && (
              <TouchableOpacity onPress={() => handleDeleteOrder(id)} disabled={updatingOrderId === id} style={{ padding: 4, marginLeft: 5 }}>
                {updatingOrderId === id
                  ? <ActivityIndicator size="small" color={colors.error} />
                  : <FontAwesome5 name="trash-alt" size={14} color={colors.error} />}
              </TouchableOpacity>
            )}
          </View>
        </View>
        <Text style={styles.customerName}>{item.NombreUser || item.Cliente || item.Nombre || item.Email || 'Cliente'}</Text>
        
        {/* 📦 RESUMEN DE PRODUCTOS */}
        <View style={styles.itemsBrief}>
          {(item.items || []).map((it, idx) => (
            <Text key={idx} style={styles.itemBriefText}>
              • {it.cantidad || 1}x {it.nombre || it.product}
            </Text>
          ))}
          {(!item.items || item.items.length === 0) && (
             <Text style={[styles.itemBriefText, { fontStyle: 'italic', opacity: 0.5 }]}>Sin detalles de productos</Text>
          )}
        </View>

        <Text style={styles.orderTotal}>${item.Total || item.total}</Text>
        
        <ButtonRow style={styles.actionRow}>
          {!s.includes('cancel') && (
            <AppButton size="sm" variant="primary" icon="map-marker-alt" title="Rastrear" onPress={() => navigation.navigate('DeliveryTracking', { orderId: id })} />
          )}

          {!isStaff && (s === 'ready' || s === 'on_the_way' || s === 'shipping' || s === 'transito' || s === 'ruta') && (
            <AppButton size="sm" variant="success" icon="qrcode" title="Recibir" onPress={() => {
              setScannedOrderId(id);
              setScanned(false);
              setScannerVisible(true);
            }} />
          )}

          {/* 🧾 BOTÓN DE RECIBO — Solo para staff */}
          {isStaff && (
            <AppButton size="sm" variant="warning" icon="file-invoice" title="Recibo" loading={loadingReceiptId === id} disabled={loadingReceiptId === id} onPress={() => handleGenerateReceipt(item)} />
          )}
          
          {activeTab === 'pendientes' && isStaff && (
            <AppButton size="sm" variant="success" title="Preparar" loading={updatingOrderId === id} disabled={updatingOrderId === id} onPress={() => handleUpdateStatus(id, 'preparing')} />
          )}

          {activeTab === 'preparando' && isStaff && (
            <AppButton size="sm" variant="success" title="Marcar Listo" loading={updatingOrderId === id} disabled={updatingOrderId === id} onPress={() => handleUpdateStatus(id, 'ready')} />
          )}

          {/* ❌ BOTÓN DE CANCELACIÓN — Disponible en estados iniciales */}
          {(activeTab === 'pendientes' || activeTab === 'preparando' || activeTab === 'listo') && isStaff && (
            <AppButton size="sm" variant="error" title="Cancelar" onPress={() => {
              showAlert(
                "Cancelar Pedido",
                "¿Quién cancela el pedido?",
                [
                  { text: "Repartidor (Sin Pago)", onPress: () => handleUpdateStatus(id, 'cancelled') },
                  { text: "Cliente (Lista Negra)", onPress: () => handleUpdateStatus(id, 'cancelado_cliente') },
                  { text: "Volver", style: "cancel" }
                ]
              );
            }} />
          )}

          {activeTab === 'listo' && isStaff && (
            (String(item.Tipo || item.tipo || '').toLowerCase() === 'domicilio' || String(item.Tipo || item.tipo || '').toLowerCase() === 'delivery') ? (
              <AppButton size="sm" variant="primary" title="Enviar Pedido" loading={updatingOrderId === id} disabled={updatingOrderId === id} onPress={() => {
                confirmAction(
                  '¿Deseas enviar este pedido? Asegúrate de que sea el cliente correcto.',
                  () => handleUpdateStatus(id, 'on_the_way')
                );
              }} />
            ) : (
              <AppButton size="sm" variant="success" title="Entregar al Cliente" loading={updatingOrderId === id} disabled={updatingOrderId === id} onPress={() => {
                confirmAction(
                  '¿Deseas entregar este pedido? Asegúrate de que sea el cliente correcto.',
                  () => handleUpdateStatus(id, 'delivered')
                );
              }} />
            )
          )}

          {activeTab === 'ruta' && isStaff && (
            <AppButton size="sm" variant="success" title="Finalizar Entrega" loading={updatingOrderId === id} disabled={updatingOrderId === id} onPress={() => {
              confirmAction(
                '¿El pedido ya fue entregado? Asegúrate de que sea el cliente correcto.',
                () => handleUpdateStatus(id, 'delivered')
              );
            }} />
          )}
        </ButtonRow>
      </GlassPanel>
    );
  };

  return (
    <SafeAreaView ref={tourOrdersRef} style={[styles.container, { backgroundColor: colors.background }]} edges={['left', 'right', 'bottom']}>
      <View style={[styles.header, { backgroundColor: colors.primary }]}>
        <TouchableOpacity 
          onPress={() => navigation.canGoBack() ? navigation.goBack() : navigation.navigate('InicioTab')} 
          style={styles.backBtn}
        >
          <FontAwesome5 name="arrow-left" size={20} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {isStaff ? (txt.centerStaffTitle || 'Central de Pedidos') : (txt.centerClientTitle || 'Mis Pedidos Activos')}
        </Text>
        <TouchableOpacity onPress={syncAllData}>
          <FontAwesome5 name="sync" size={18} color="#FFF" />
        </TouchableOpacity>
      </View>

      <TopLoadingBar visible={isSyncing} />

      <View style={styles.tabBar}>
        {Object.keys(statusMap).map(tab => (
          <TouchableOpacity 
            key={tab}
            style={[styles.tabItem, activeTab === tab && styles.tabItemActive]}
            onPress={() => setActiveTab(tab)}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.tabText, activeTab === tab && styles.tabTextActive]}>
              {tab.toUpperCase()}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {isStaff && (
        <View style={styles.searchContainer}>
          <View style={styles.searchBar}>
            <FontAwesome5 name="search" size={14} color={colors.primary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Buscar por ID o Cliente..."
              placeholderTextColor="#999"
              value={searchText}
              onChangeText={setSearchText}
            />
          </View>
        </View>
      )}

      <FlatList
        data={filteredOrders}
        renderItem={renderOrder}
        keyExtractor={(item, index) => (item.id || item.ID_Orden || index).toString()}
        contentContainerStyle={styles.list}
        refreshing={isSyncing}
        onRefresh={syncAllData}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', marginTop: 100, opacity: 0.5 }}>
            <FontAwesome5 name="clipboard-list" size={50} color={colors.text.secondary} />
            <Text style={{ marginTop: 20, color: colors.text.secondary }}>No hay pedidos en esta sección</Text>
          </View>
        }
      />
      
      <ScannerModal
        visible={scannerVisible}
        onClose={() => setScannerVisible(false)}
        onScan={(data) => handleScanQR(data, scannedOrderId)}
        scanned={scanned}
        isProcessing={isProcessingQR}
        colors={colors}
      />
    </SafeAreaView>
  );
};

export default OrderCenterScreen;
