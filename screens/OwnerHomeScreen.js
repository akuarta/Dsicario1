import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Platform,
  Image,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, shadows } from '../theme/theme';
import { fetchAllUsers, fetchKitchenOrders, fetchAlmacen, saveUser, formatPrice } from '../utils/api';
import { gasPost, fetchSheetRows } from '../utils/apiCore';
import { showAlert } from '../utils/showAlert';
import AppButton from '../components/ui/AppButton';
import ButtonRow from '../components/ui/ButtonRow';
import { useUser } from '../contexts/UserContext';
import { useCart } from '../contexts/AppContext';
import AccessDeniedScreen from '../components/AccessDeniedScreen';

// Inicio del Owner/Admin: lista de tarjetas de empleados con presencia
// (Online? de Usuarios), tarea actual derivada de sus pedidos asignados
// y tiempo en curso de cada tarea. Sin modulo activo y fuera del modo
// cliente, esta pantalla reemplaza el Inicio de catalogo para admin.
const STATE_LABEL = {
  pending: 'Pendiente',
  accepted: 'Aceptado',
  preparing: 'Preparando',
  ready: 'Listo para recoger',
  on_the_way: 'En camino',
  transit: 'En camino',
  delivered: 'Entregado',
  completed: 'Cobrado',
  draft: 'Borrador',
  proposal: 'Propuesta',
  cancelled: 'Cancelado',
};

const normId = (v) => String(v ?? '').trim().toLowerCase();

const parseOnline = (raw) =>
  raw === true || ['true', 'si', 'sí', '1', 'yes'].includes(String(raw ?? '').toLowerCase().trim());

// Ultima_Conexion puede venir como ISO del latido o como fecha de la
// hoja; si no se puede leer, no cuenta como señal reciente.
const parseStamp = (raw) => {
  if (!raw) return null;
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
  const t = Date.parse(String(raw).trim());
  return isNaN(t) ? null : new Date(t);
};

const roleKindOf = (roleRaw) => {
  const r = String(roleRaw || '').toLowerCase();
  if (r.includes('owner') || r === 'dueño') return 'owner';
  if (r.includes('admin') || r.includes('administrador')) return 'admin';
  if (r.includes('cocina') || r.includes('cosina') || r.includes('cocinero')) return 'cocina';
  if (r.includes('mesero')) return 'mesero';
  if (r.includes('delivery') || r.includes('repartidor') || r.includes('rider')) return 'rider';
  return null;
};

const ROLE_COLOR = {
  owner: '#A80015',
  admin: '#E63946',
  cocina: '#2A9D8F',
  mesero: '#FF8C00',
  rider: '#457B9D',
};

const parseOrderDate = (o) => {
  try {
    let fecha = String(o?.fecha || o?.Fecha || '').trim();
    let hora = String(o?.hora || '').trim();
    if (!fecha) return null;
    let datePart = null;
    let timePart = hora;
    const iso = fecha.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](.+))?$/);
    if (iso) {
      datePart = `${iso[1]}-${iso[2]}-${iso[3]}`;
      if (!timePart && iso[4]) timePart = iso[4].trim();
    } else {
      const tokens = fecha.split(/\s+/).filter(Boolean);
      const dparts = String(tokens[0] || '').split('/');
      if (dparts.length === 3) {
        datePart = `${dparts[2].slice(0, 4)}-${dparts[1].padStart(2, '0')}-${dparts[0].padStart(2, '0')}`;
        if (!timePart && tokens.length > 1) timePart = tokens.slice(1).join(' ');
      }
    }
    if (!datePart) return null;
    let hh = 0, mm = 0, ss = 0;
    const tm = String(timePart).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])\.?\s*[Mm]\.?/);
    const tm24 = String(timePart).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (tm) {
      hh = parseInt(tm[1], 10) % 12;
      if (/p/i.test(tm[4])) hh += 12;
      mm = parseInt(tm[2], 10);
      ss = parseInt(tm[3] || '0', 10);
    } else if (tm24) {
      hh = parseInt(tm24[1], 10);
      mm = parseInt(tm24[2], 10);
      ss = parseInt(tm24[3] || '0', 10);
    }
    const d = new Date(datePart + 'T00:00:00');
    d.setHours(hh, mm, ss, 0);
    return isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
};

const formatElapsed = (ms) => {
  if (ms == null || !isFinite(ms) || ms < 0) return '—';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return '<1m';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
};

const OwnerHomeScreen = ({ navigation }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const insets = useSafeAreaInsets();
  const { role, email: myEmail } = useUser();
  const { businessInfo } = useCart() || {};
  const txt = businessInfo?.texts || {};
  const isAdmin = role?.toLowerCase() === 'admin' || role?.toLowerCase() === 'owner';

  const [rawUsers, setRawUsers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [almacen, setAlmacen] = useState([]);
  const [solicitudes, setSolicitudes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [nowTick, setNowTick] = useState(Date.now());
  const firstLoadRef = useRef(true);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const [users, ords, alma, sols] = await Promise.all([fetchAllUsers(), fetchKitchenOrders(), fetchAlmacen(), fetchSheetRows('Solicitudes').catch(() => [])]);
      setRawUsers(Array.isArray(users) ? users : []);
      setOrders(Array.isArray(ords) ? ords : []);
      setAlmacen(Array.isArray(alma) ? alma : []);
      setSolicitudes(Array.isArray(sols) ? sols : []);
    } catch (e) {
      console.warn('[OwnerHome] carga sin respuesta (se mantiene lo ultimo):', e?.message || e);
    } finally {
      setLoading(false);
      setRefreshing(false);
      firstLoadRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (isAdmin) loadData(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  useFocusEffect(
    useCallback(() => {
      if (isAdmin && !firstLoadRef.current) loadData(true);
    }, [isAdmin, loadData])
  );

  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const employees = useMemo(() => {
    const formal = (orders || []).filter((o) => /^PED/i.test(String(o.ID_Pedido || o.id || '')));
    const now = new Date(nowTick);
    const ttlRaw = parseFloat(txt.presenceTtlMin ?? txt.presence_ttl_min);
    const ttlMin = Number.isFinite(ttlRaw) ? Math.min(30, Math.max(1, ttlRaw)) : 5;
    const isToday = (d) => d && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();

    // Roster de personal sin duplicados (mismo correo/id = una tarjeta).
    const byKey = new Map();
    for (const u of rawUsers || []) {
      const roleRaw = u.Rol || u.rol || u.UserType || u.usertype || u.role || '';
      const kind = roleKindOf(roleRaw);
      if (!kind) continue;
      const email = normId(u.EmailUser || u.emailuser || u.Email || u.email || '');
      const uid = normId(u.ID_User || u.ID_Usuario || u.id_user || u.id || '');
      const typeId = normId(u.ID_UserType || u.UserTypeId || u.id_usertype || '');
      const key = email || uid || `${normId(u.NombreUser || u.nombreuser || u.username || 'x')}|${kind}`;
      const online = parseOnline(u['Online?'] ?? u.online ?? u.Online);
      // TRES estados distintos:
      // En línea  = la app dio señal (latido) hace menos de TTL.
      // Disponible = switch PERSONAL del empleado.
      // Activo    = autorizado por el Owner.
      const lastSeen = parseStamp(u['Ultima_Conexion'] ?? u.ultima_conexion ?? u['Última_Conexión']);
      const enLinea = !!online && !!lastSeen && (nowTick - lastSeen.getTime()) <= ttlMin * 60000;
      const disponible = parseOnline(u['Disponible_Trabajo'] ?? u.disponible_trabajo);
      // Activo = autorizado por el Owner. Se usa la columna existente
      // `activo?` (la misma del switch en Gestión de Usuarios); si aún
      // no tiene valor, se considera autorizado.
      const autorizadoRaw = u['activo?'] ?? u['Activo?'] ?? u.activo;
      const activo = (autorizadoRaw === undefined || autorizadoRaw === null || autorizadoRaw === '')
        ? true
        : parseOnline(autorizadoRaw);
      const propinaPref = String(u['Propina_Pref'] || u.propinaPref || 'individual').trim().toLowerCase() === 'generalizada' ? 'generalizada' : 'individual';
      // Comisión/incentivo por empleado (datos del servidor, R9): switch
      // y porcentaje viven en la hoja Usuarios; nada fijo en el código.
      const comisionActiva = parseOnline(u['Comision_Activa'] ?? u.comision_activa ?? u.Comision_Activa);
      const comisionPctRaw = parseFloat(u['Comision_Porcentaje'] ?? u.comision_porcentaje ?? u.Comision_Porcentaje);
      const comisionPct = Number.isFinite(comisionPctRaw) ? Math.min(100, Math.max(0, comisionPctRaw)) : 0;
      const fotoUrl = String(u['Foto_URL'] || u.foto_url || u.FotoUrl || '').trim();
      const prev = byKey.get(key);
      if (prev) {
        prev.online = prev.online || online;
        prev.enLinea = prev.enLinea || enLinea;
        prev.disponible = prev.disponible || disponible;
        prev.activo = prev.activo || activo;
        if (propinaPref === 'generalizada') prev.propinaPref = 'generalizada';
        if (comisionActiva) { prev.comisionActiva = true; prev.comisionPct = comisionPct; }
        if (!prev.fotoUrl && fotoUrl) prev.fotoUrl = fotoUrl;
        continue;
      }
      byKey.set(key, {
        key,
        kind,
        roleLabel: String(roleRaw || kind).trim(),
        name: u.NombreUser || u.nombreuser || u.username || u.Nombre || 'Usuario',
        email,
        ids: new Set([email, uid, typeId].filter(Boolean)),
        online,
        enLinea,
        disponible,
        activo,
        lastSeen,
        propinaPref,
        comisionActiva,
        comisionPct,
        fotoUrl,
      });
    }

    const CURRENT_STATES = {
      cocina: ['pending', 'accepted', 'preparing'],
      mesero: ['pending', 'accepted', 'preparing', 'ready'],
      rider: ['ready', 'on_the_way', 'transit'],
      admin: [],
      owner: [],
    };

    const list = Array.from(byKey.values()).map((emp) => {
      const mine = formal.filter((o) => {
        const field = emp.kind === 'cocina' ? o.id_cocinero
          : emp.kind === 'mesero' ? o.id_mesero
          : emp.kind === 'rider' ? (o.riderId || o.id_repartidor)
          : '';
        return field && emp.ids.has(normId(field));
      });
      const current = mine
        .filter((o) => (CURRENT_STATES[emp.kind] || []).includes(String(o.estado || '').toLowerCase()))
        .map((o) => ({ order: o, date: parseOrderDate(o) }))
        .sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0));
      const today = mine.filter((o) => isToday(parseOrderDate(o)));
      const oldestMs = current.length && current[0].date ? nowTick - current[0].date.getTime() : null;
      const propinaHoyOwn = mine
        .filter((o) => isToday(parseOrderDate(o)) && o.propinaPara && emp.ids.has(normId(o.propinaPara)))
        .reduce((s, o) => s + (o.propinaMonto || 0), 0);
      // Base de la comisión: ventas netas de hoy que atendió (sin
      // propina ni envío, y sin pedidos cancelados). El % es el que
      // el Owner fijó por empleado.
      const ventasHoy = today
        .filter((o) => !['cancelled', 'cancelado_cliente'].includes(String(o.estado || '').toLowerCase()))
        .reduce(
          (s, o) => s + Math.max(0, (o.total || 0) - (o.propinaMonto || 0) - (o.envio || 0)),
          0
        );
      const comisionHoy = emp.comisionActiva && emp.comisionPct > 0
        ? Math.round(ventasHoy * emp.comisionPct) / 100
        : 0;
      return {
        ...emp,
        current,
        todayCount: today.length,
        propinaHoy: propinaHoyOwn,
        propinaHoyOwn,
        ventasHoy,
        comisionHoy,
        recentToday: today.slice(-3).reverse(),
        oldestMs,
        slow: oldestMs != null && oldestMs > 15 * 60000,
      };
    });

    list.sort((a, b) =>
      (b.enLinea - a.enLinea) ||
      (b.activo - a.activo) ||
      (b.disponible - a.disponible) ||
      (b.current.length - a.current.length) ||
      String(a.name).localeCompare(String(b.name))
    );

    // Pozo de propina generalizada: solo meseros (decisión del Owner:
    // la propina es para el mesero, delivery no recibe ni reparte pozo).
    const pooled = list.filter((e) => e.kind === 'mesero' && e.propinaPref === 'generalizada');
    if (pooled.length > 0) {
      const pooledIds = new Set();
      pooled.forEach((e) => e.ids.forEach((id) => pooledIds.add(id)));
      const poolTotal = formal
        .filter((o) => isToday(parseOrderDate(o)) && o.propinaPara && pooledIds.has(normId(o.propinaPara)))
        .reduce((s, o) => s + (o.propinaMonto || 0), 0);
      const share = poolTotal / pooled.length;
      pooled.forEach((e) => { e.propinaHoy = share; });
    }
    return list;
  }, [rawUsers, orders, nowTick, txt.presenceTtlMin, txt.presence_ttl_min]);

  const summary = useMemo(() => {
    const activeOrders = (orders || []).filter((o) =>
      /^PED/i.test(String(o.ID_Pedido || o.id || '')) &&
      ['pending', 'accepted', 'preparing', 'ready', 'on_the_way'].includes(String(o.estado || '').toLowerCase())
    ).length;
    return {
      total: employees.length,
      online: employees.filter((e) => e.enLinea).length,
      available: employees.filter((e) => e.disponible).length,
      active: employees.filter((e) => e.activo).length,
      activeOrders,
    };
  }, [employees, orders]);

  // Secciones extra del Inicio Owner: inventario/productos y clientes.
  const extraSections = useMemo(() => {
    const now = new Date(nowTick);
    const ttlRawC = parseFloat(txt.presenceTtlMin ?? txt.presence_ttl_min);
    const ttlMinC = Number.isFinite(ttlRawC) ? Math.min(30, Math.max(1, ttlRawC)) : 5;
    const isToday = (d) => d && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();

    const lowStock = (almacen || [])
      .filter((i) => (i.stockActual || 0) <= (i.stockMinimo || 0))
      .sort((a, b) => ((b.stockMinimo - b.stockActual) - (a.stockMinimo - a.stockActual)) || (a.stockActual - b.stockActual));

    const counts = new Map();
    for (const o of orders || []) {
      if (!/^PED/i.test(String(o.ID_Pedido || o.id || ''))) continue;
      if (!isToday(parseOrderDate(o))) continue;
      for (const it of o.items || []) {
        const key = String(it.nombre || '').trim();
        if (!key) continue;
        counts.set(key, (counts.get(key) || 0) + (parseFloat(it.cantidad) || 1));
      }
    }
    const topProducts = Array.from(counts.entries())
      .map(([nombre, qty]) => ({ nombre, qty }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    const clientByKey = new Map();
    for (const u of rawUsers || []) {
      const roleRaw = u.Rol || u.rol || u.UserType || u.usertype || u.role || '';
      if (roleKindOf(roleRaw)) continue;
      const email = normId(u.EmailUser || u.emailuser || u.Email || u.email || '');
      const uid = normId(u.ID_User || u.ID_Usuario || u.id_user || u.id || '');
      const key = email || uid || normId(u.NombreUser || u.nombreuser || u.username || '');
      if (!key) continue;
      const online = parseOnline(u['Online?'] ?? u.online ?? u.Online);
      const lastSeenC = parseStamp(u['Ultima_Conexion'] ?? u.ultima_conexion ?? u['Última_Conexión']);
      const enLinea = !!online && !!lastSeenC && (nowTick - lastSeenC.getTime()) <= ttlMinC * 60000;
      const prev = clientByKey.get(key);
      if (prev) { prev.online = prev.online || online; prev.enLinea = prev.enLinea || enLinea; continue; }
      clientByKey.set(key, {
        key,
        name: u.NombreUser || u.nombreuser || u.username || u.Nombre || 'Cliente',
        email,
        online,
        enLinea,
      });
    }
    const allClients = Array.from(clientByKey.values());

    return {
      lowStock,
      topProducts,
      clientsTotal: allClients.length,
      clientsOnline: allClients.filter((c) => c.enLinea),
    };
  }, [almacen, orders, rawUsers, nowTick, txt.presenceTtlMin, txt.presence_ttl_min]);

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      backgroundColor: colors.primary,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.md,
      borderBottomLeftRadius: 24,
      borderBottomRightRadius: 24,
      ...shadows.medium,
    },
    headerTitle: { color: '#FFF', fontSize: 20, fontWeight: '900' },
    headerSub: { color: 'rgba(255,255,255,0.75)', fontSize: 12, marginTop: 2 },
    summaryRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
    summaryChip: { flex: 1, backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 14, paddingVertical: 8, paddingHorizontal: 6, alignItems: 'center' },
    summaryNum: { color: '#FFF', fontSize: 17, fontWeight: '900' },
    summaryLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 9, fontWeight: '700', textAlign: 'center' },
    card: {
      flexDirection: 'row',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 18,
      padding: 14,
      marginHorizontal: spacing.md,
      marginTop: spacing.sm,
      ...shadows.medium,
    },
    cardSlow: { borderLeftWidth: 5, borderLeftColor: '#E63946' },
    avatar: { width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
    avatarText: { color: '#FFF', fontWeight: '900', fontSize: 17 },
    cardMain: { flex: 1, minWidth: 0 },
    nameRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
    empName: { fontSize: 16, fontWeight: '900', color: colors.text.primary },
    roleBadge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
    roleBadgeText: { color: '#FFF', fontSize: 10, fontWeight: '800' },
    presenceRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3, flexWrap: 'wrap' },
    dot: { width: 9, height: 9, borderRadius: 5, marginRight: 6 },
    presenceText: { fontSize: 12, fontWeight: '700' },
    emailText: { fontSize: 11, color: colors.text.secondary, flexShrink: 1 },
    menuBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.18)', justifyContent: 'center', alignItems: 'center', marginRight: 10 },
    gestionBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, marginTop: 10 },
    gestionBtnText: { color: '#FFF', fontWeight: '900', fontSize: 13 },
    gestionBtnSub: { color: 'rgba(255,255,255,0.8)', fontSize: 10, marginTop: 1 },
    taskLine: { fontSize: 13, color: colors.text.primary, marginTop: 5 },
    taskSlow: { color: '#E63946', fontWeight: '800' },
    noTask: { fontSize: 13, color: colors.text.secondary, marginTop: 5, fontStyle: 'italic' },
    metricsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
    metricText: { fontSize: 12, color: colors.text.secondary, fontWeight: '700' },
    elapsedChip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: 'rgba(42,157,143,0.15)', alignItems: 'center' },
    elapsedChipSlow: { backgroundColor: 'rgba(230,57,70,0.15)' },
    elapsedText: { fontSize: 13, fontWeight: '900', color: '#2A9D8F' },
    elapsedTextSlow: { color: '#E63946' },
    expandedBox: { marginTop: 10, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 },
    expandedLine: { fontSize: 12, color: colors.text.secondary, marginTop: 3 },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 },
    emptyText: { color: colors.text.secondary, fontSize: 14, textAlign: 'center', marginTop: 10 },
    sectionCard: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 18,
      padding: 14,
      marginHorizontal: spacing.md,
      marginTop: spacing.md,
      ...shadows.medium,
    },
    sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    sectionTitle: { fontSize: 16, fontWeight: '900', color: colors.text.primary },
    subSectionTitle: { fontSize: 13, fontWeight: '900', color: colors.text.primary, marginTop: 12 },
    alertTitle: { fontSize: 13, fontWeight: '900', color: '#E63946', marginTop: 8 },
    sectionLine: { fontSize: 13, color: colors.text.primary, marginTop: 4 },
    okLine: { fontSize: 13, color: colors.text.secondary, marginTop: 6 },
    bigCount: { fontSize: 18, fontWeight: '900', color: colors.text.primary, marginTop: 6 },
  }), [colors]);

  const pendingSolicitudes = solicitudes.filter((s) => String(s.Estado || s.estado || '').toLowerCase() === 'pendiente');

  const handleApproveSolicitud = async (sol) => {
    try {
      const solEmail = normId(sol.Email || sol.email);
      const rawUser = (rawUsers || []).find((u) => normId(u.EmailUser || u.emailuser || u.Email || u.email) === solEmail);
      const dept = String(sol.Departamento || sol.departamento || 'Mesero');
      const userToSave = {
        ...(rawUser || {}),
        NombreUser: sol.Nombre || rawUser?.NombreUser || rawUser?.nombreuser || 'Usuario',
        nombreuser: sol.Nombre || rawUser?.nombreuser || rawUser?.NombreUser || 'Usuario',
        EmailUser: sol.Email || sol.email,
        emailuser: sol.Email || sol.email,
        Rol: dept,
        rol: dept,
        UserType: dept,
        usertype: dept,
        'Activo': true,
        'activo?': true,
        'empleado?': true,
        'Propina_Pref': sol.Propina_Pref || 'individual',
        ID_User: rawUser?.ID_User || rawUser?.id_user || rawUser?.id || '',
        id_user: rawUser?.id_user || rawUser?.ID_User || rawUser?.id || '',
      };
      await saveUser(userToSave);
      await gasPost({
        action: 'UPSERT',
        sheet: 'Solicitudes',
        idField: 'ID_Solicitud',
        data: { 'ID_Solicitud': sol.ID_Solicitud || sol.id, 'Estado': 'Aprobada' },
      });
      showAlert(txt.ownerHomeSolApprovedTitle || '✅ Solicitud aprobada', `${sol.Nombre || ''} ahora es ${dept}.`);
      loadData(true);
    } catch (e) {
      showAlert(txt.ownerHomeSolError || 'Error', txt.ownerHomeSolApproveError || 'No se pudo aprobar la solicitud.');
    }
  };

  const handleRejectSolicitud = async (sol) => {
    try {
      await gasPost({
        action: 'UPSERT',
        sheet: 'Solicitudes',
        idField: 'ID_Solicitud',
        data: { 'ID_Solicitud': sol.ID_Solicitud || sol.id, 'Estado': 'Rechazada' },
      });
      loadData(true);
    } catch (e) {
      showAlert(txt.ownerHomeSolError || 'Error', txt.ownerHomeSolRejectError || 'No se pudo rechazar la solicitud.');
    }
  };

  const idleLabel = (emp) => {
    if (!emp.enLinea) return emp.online ? (txt.ownerHomeStale || 'Sin señal') : (txt.ownerHomeOffline || 'Desconectado');
    if (!emp.activo) return txt.ownerHomeNotAuthorized || 'Sin autorización del Owner';
    if (!emp.disponible) return txt.ownerHomeNotAvailable || 'No disponible';
    if (emp.kind === 'rider') return txt.ownerHomeIdleRider || 'Disponible para ruta';
    if (emp.kind === 'cocina') return txt.ownerHomeIdleKitchen || 'Sin pedidos en cocina';
    if (emp.kind === 'mesero') return txt.ownerHomeIdleWaiter || 'Sin mesas activas';
    return txt.ownerHomeIdleAdmin || 'Coordinando el negocio';
  };

  const renderEmployee = ({ item: emp }) => {
    const isOpen = !!expanded[emp.key];
    const initials = String(emp.name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => setExpanded((prev) => ({ ...prev, [emp.key]: !prev[emp.key] }))}
        style={[styles.card, emp.slow && styles.cardSlow]}
      >
        {emp.fotoUrl ? (
          <Image source={{ uri: emp.fotoUrl }} style={styles.avatar} resizeMode="cover" />
        ) : (
          <View style={[styles.avatar, { backgroundColor: ROLE_COLOR[emp.kind] || '#666' }]}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
        )}
        <View style={styles.cardMain}>
          <View style={styles.nameRow}>
            <Text style={styles.empName} numberOfLines={1}>{emp.name}</Text>
            <View style={[styles.roleBadge, { backgroundColor: ROLE_COLOR[emp.kind] || '#666' }]}>
              <Text style={styles.roleBadgeText}>{emp.roleLabel}</Text>
            </View>
          </View>
          <View style={styles.presenceRow}>
            <View style={[styles.dot, { backgroundColor: emp.enLinea ? '#22C55E' : (emp.online ? '#F59E0B' : '#9CA3AF') }]} />
            <Text style={[styles.presenceText, { color: emp.enLinea ? '#22C55E' : (emp.online ? '#F59E0B' : colors.text.secondary) }]}>
              {emp.enLinea
                ? (txt.ownerHomeOnline || 'En línea')
                : (emp.online ? (txt.ownerHomeStale || 'Sin señal') : (txt.ownerHomeOffline || 'Desconectado'))}
            </Text>
            <View
              style={{
                marginLeft: 8,
                paddingHorizontal: 7,
                paddingVertical: 1,
                borderRadius: 8,
                backgroundColor: emp.disponible ? 'rgba(34,197,94,0.15)' : colors.border + '66',
              }}
            >
              <Text style={{ fontSize: 9, fontWeight: '800', color: emp.disponible ? '#16A34A' : colors.text.secondary }}>
                {emp.disponible ? (txt.ownerHomeAvailable || 'DISPONIBLE') : (txt.ownerHomeUnavailable || 'NO DISP.')}
              </Text>
            </View>
            <View
              style={{
                marginLeft: 6,
                paddingHorizontal: 7,
                paddingVertical: 1,
                borderRadius: 8,
                backgroundColor: emp.activo ? 'rgba(59,130,246,0.15)' : 'rgba(239,68,68,0.12)',
              }}
            >
              <Text style={{ fontSize: 9, fontWeight: '800', color: emp.activo ? '#2563EB' : '#DC2626' }}>
                {emp.activo ? (txt.ownerHomeActive || 'ACTIVO') : (txt.ownerHomeInactive || 'INACTIVO')}
              </Text>
            </View>
            {emp.email ? <Text style={styles.emailText}> · {emp.email}</Text> : null}
          </View>

          {emp.current.length > 0 ? (
            emp.current.slice(0, isOpen ? 8 : 2).map(({ order, date }) => {
              const ms = date ? nowTick - date.getTime() : null;
              const slow = ms != null && ms > 15 * 60000;
              return (
                <Text key={order.id} style={[styles.taskLine, slow && styles.taskSlow]} numberOfLines={2}>
                  {`#${String(order.id || '').slice(-6).toUpperCase()} · ${order.cliente || 'Cliente'} — ${STATE_LABEL[String(order.estado || '').toLowerCase()] || order.estado || ''}${ms != null ? ` · hace ${formatElapsed(ms)}` : ''}`}
                </Text>
              );
            })
          ) : (
            <Text style={styles.noTask}>{idleLabel(emp)}</Text>
          )}
          {emp.current.length > 2 && !isOpen ? (
            <Text style={styles.noTask}>{`+${emp.current.length - 2} ${txt.ownerHomeMore || 'tareas más (toca para ver)'}`}</Text>
          ) : null}

          <View style={styles.metricsRow}>
            <Text style={styles.metricText}>{`${txt.ownerHomeToday || 'Hoy'}: ${emp.todayCount}`}</Text>
            <Text style={styles.metricText}>{`${txt.ownerHomeInProgress || 'En curso'}: ${emp.current.length}`}</Text>
            {(emp.kind === 'mesero') ? (
              <Text style={styles.metricText}>
                {`${txt.ownerHomeTipToday || 'Propina hoy'}: ${formatPrice(emp.propinaHoy || 0)}${emp.propinaPref === 'generalizada' ? ` (${txt.ownerHomeTipPooled || 'generalizada'})` : ''}`}
              </Text>
            ) : null}
            {emp.comisionActiva && emp.comisionPct > 0 ? (
              <Text style={styles.metricText}>
                {`${txt.ownerHomeCommissionToday || 'Comisión hoy'}: ${formatPrice(emp.comisionHoy || 0)} (${emp.comisionPct}%)`}
              </Text>
            ) : null}
            {emp.oldestMs != null ? (
              <Text style={[styles.metricText, emp.slow && styles.taskSlow]}>
                {`${txt.ownerHomeOldest || 'Más antiguo'}: ${formatElapsed(emp.oldestMs)}`}
              </Text>
            ) : null}
          </View>

          {isOpen && emp.recentToday.length > 0 ? (
            <View style={styles.expandedBox}>
              <Text style={styles.expandedLine}>
                {`${txt.ownerHomeToday || 'Hoy'}: ${emp.recentToday.map((o) => `#${String(o.id || '').slice(-6).toUpperCase()}`).join(' · ')}`}
              </Text>
            </View>
          ) : null}
        </View>

        {emp.oldestMs != null ? (
          <View style={[styles.elapsedChip, emp.slow && styles.elapsedChipSlow]}>
            <Text style={[styles.elapsedText, emp.slow && styles.elapsedTextSlow]}>{formatElapsed(emp.oldestMs)}</Text>
          </View>
        ) : null}
      </TouchableOpacity>
    );
  };

  if (!isAdmin) return <AccessDeniedScreen navigation={navigation} />;

  const sectionsFooter = (
    <View>
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeaderRow}>
          <FontAwesome5 name="box-open" size={16} color={colors.primary} />
          <Text style={styles.sectionTitle}>{txt.ownerHomeProductsTitle || 'Productos e inventario'}</Text>
        </View>
        {extraSections.lowStock.length > 0 ? (
          <>
            <Text style={styles.alertTitle}>{`${extraSections.lowStock.length} ${txt.ownerHomeLowStock || 'insumos en bajo stock'}`}</Text>
            {extraSections.lowStock.slice(0, 8).map((i) => (
              <Text key={i.id} style={styles.sectionLine}>
                {`• ${i.nombre}: ${i.stockActual} / mín. ${i.stockMinimo} ${i.tipoMedida || ''}`}
              </Text>
            ))}
          </>
        ) : (
          <Text style={styles.okLine}>{txt.ownerHomeStockOk || 'Inventario sin alertas de stock.'}</Text>
        )}
        <Text style={styles.subSectionTitle}>{txt.ownerHomeTopToday || 'Más usados hoy'}</Text>
        {extraSections.topProducts.length > 0 ? extraSections.topProducts.map((p, idx) => (
          <Text key={p.nombre} style={styles.sectionLine}>{`${idx + 1}. ${p.nombre} ×${p.qty}`}</Text>
        )) : <Text style={styles.okLine}>{txt.ownerHomeNoSalesToday || 'Sin ventas hoy todavía.'}</Text>}
      </View>

      {pendingSolicitudes.length > 0 ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <FontAwesome5 name="user-plus" size={16} color={colors.primary} />
            <Text style={styles.sectionTitle}>{`${txt.ownerHomeSolicitudes || 'Solicitudes para unirse'} (${pendingSolicitudes.length})`}</Text>
          </View>
          {pendingSolicitudes.map((sol) => (
            <View key={sol.ID_Solicitud || sol.id} style={{ marginTop: 10 }}>
              <Text style={styles.sectionLine}>
                {`• ${sol.Nombre || ''} — ${sol.Departamento || ''} · ${String(sol.Propina_Pref || 'individual') === 'generalizada' ? (txt.ownerHomeTipPooled || 'generalizada') : (txt.ownerHomeTipIndividual || 'individual')}`}
              </Text>
              {sol.Email ? <Text style={styles.sectionLine}>{sol.Email}</Text> : null}
              {sol.Telefono ? <Text style={styles.sectionLine}>{sol.Telefono}</Text> : null}
              {sol.Mensaje ? <Text style={styles.sectionLine}>{sol.Mensaje}</Text> : null}
              <ButtonRow>
                <AppButton size="sm" variant="success" icon="check" title={txt.ownerHomeApprove || 'Aprobar'} onPress={() => handleApproveSolicitud(sol)} />
                <AppButton size="sm" variant="error" icon="times" title={txt.ownerHomeReject || 'Rechazar'} onPress={() => handleRejectSolicitud(sol)} />
              </ButtonRow>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.sectionCard}>
        <View style={styles.sectionHeaderRow}>
          <FontAwesome5 name="users" size={16} color={colors.primary} />
          <Text style={styles.sectionTitle}>{txt.ownerHomeClientsTitle || 'Clientes en la app'}</Text>
        </View>
        <Text style={styles.bigCount}>
          {`${extraSections.clientsOnline.length} ${txt.ownerHomeClientsOnline || 'en línea'} · ${extraSections.clientsTotal} ${txt.ownerHomeClientsTotal || 'registrados'}`}
        </Text>
        {extraSections.clientsOnline.length > 0 ? (
          <Text style={styles.sectionLine}>{extraSections.clientsOnline.slice(0, 10).map((c) => c.name).join(' · ')}</Text>
        ) : (
          <Text style={styles.okLine}>{txt.ownerHomeNoClientsOnline || 'Ningún cliente en línea ahora.'}</Text>
        )}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <View style={[styles.header, { paddingTop: (insets.top || 0) + spacing.md }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity onPress={() => navigation.openDrawer?.()} style={styles.menuBtn} accessibilityRole="button" accessibilityLabel="Abrir menú">
            <FontAwesome5 name="bars" size={20} color="#FFF" />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>{txt.ownerHomeTitle || 'Personal en vivo'}</Text>
            <Text style={styles.headerSub}>
              {myEmail ? `${myEmail} · ` : ''}{txt.ownerHomeSubtitle || 'Quién está en línea, disponible y activo'}
            </Text>
          </View>
        </View>
        <View style={styles.summaryRow}>
          <View style={styles.summaryChip}>
            <Text style={styles.summaryNum}>{summary.online}/{summary.total}</Text>
            <Text style={styles.summaryLabel}>{txt.ownerHomeOnlineNow || 'EN LÍNEA'}</Text>
          </View>
          <View style={styles.summaryChip}>
            <Text style={styles.summaryNum}>{summary.available}</Text>
            <Text style={styles.summaryLabel}>{txt.ownerHomeAvailableNow || 'DISPONIBLES'}</Text>
          </View>
          <View style={styles.summaryChip}>
            <Text style={styles.summaryNum}>{summary.active}</Text>
            <Text style={styles.summaryLabel}>{txt.ownerHomeActiveNow || 'ACTIVOS'}</Text>
          </View>
          <View style={styles.summaryChip}>
            <Text style={styles.summaryNum}>{summary.activeOrders}</Text>
            <Text style={styles.summaryLabel}>{txt.ownerHomeActiveOrders || 'PEDIDOS ACTIVOS'}</Text>
          </View>
        </View>
        <TouchableOpacity
          style={styles.gestionBtn}
          onPress={() => navigation.navigate('GestionTab', { screen: 'Gestion' })}
          accessibilityRole="button"
          accessibilityLabel={txt.ownerHomeGestion || 'Panel de Gestión'}
        >
          <FontAwesome5 name="tools" size={16} color="#FFF" />
          <View style={{ flex: 1 }}>
            <Text style={styles.gestionBtnText}>{txt.ownerHomeGestion || 'PANEL DE GESTIÓN'}</Text>
            <Text style={styles.gestionBtnSub}>
              {txt.ownerHomeGestionSub || 'Empleados, pagos y operación'}
            </Text>
          </View>
          <FontAwesome5 name="chevron-right" size={12} color="rgba(255,255,255,0.85)" />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.emptyText}>{txt.ownerHomeLoading || 'Cargando personal…'}</Text>
        </View>
      ) : (
        <FlatList
          data={employees}
          keyExtractor={(item) => item.key}
          renderItem={renderEmployee}
          ListFooterComponent={sectionsFooter}
          contentContainerStyle={{ paddingBottom: 130 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => loadData(false)} tintColor={colors.primary} colors={[colors.primary]} />
          }
          ListEmptyComponent={
            <View style={styles.center}>
              <FontAwesome5 name="users" size={40} color={colors.text.secondary} />
              <Text style={styles.emptyText}>{txt.ownerHomeEmpty || 'No hay personal registrado todavía.'}</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
};

export default OwnerHomeScreen;
