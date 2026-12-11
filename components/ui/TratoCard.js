/**
 * Tarjeta minimalista de trato (negociación): solo ID, estado, cliente,
 * fecha/artículos y total. Sin botones (sin rastrear ni recibo).
 * Ver skill `dsicario-ui`.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import GlassPanel from '../GlassPanel';
import { useThemeMode } from '../../contexts/ThemeContext';
import { useCart } from '../../contexts/AppContext';
import { getThemeColors, spacing, borders, shadows } from '../../theme/theme';

const TratoCard = ({ item }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  // R12: las etiquetas visibles vienen del servidor (businessInfo.texts).
  const { businessInfo } = useCart();
  const txt = (businessInfo?.texts || {});

  // R8/R9: el titulo es el ID DE TRATO tal cual viene de la base
  // (ID_Trato); nunca se fabrica un prefijo en el codigo. Si la fila
  // aun no trae ID de trato, se muestra la referencia de la propuesta
  // tal cual — cambiar el formato del ID es cambiar el dato, no el APK.
  const tratoId = String(item?.ID_Trato || item?.id_trato || item?.ID_Pedido || item?.id || item?.ID_Orden || '');
  const st = String(item?.estado || item?.Estado || '').toLowerCase();
  const labels = {
    proposal: txt.tratoProposal || 'En negociación',
    propuesta: txt.tratoProposal || 'En negociación',
    rejected: txt.tratoRejected || 'Rechazado',
    rechazado: txt.tratoRejected || 'Rechazado',
    cancelled: txt.tratoCancelled || 'Cancelado',
    cancelado: txt.tratoCancelled || 'Cancelado',
    cancelado_cliente: txt.tratoCancelled || 'Cancelado',
    accepted: txt.tratoAccepted || 'Esperando el pedido',
    aceptado: txt.tratoAccepted || 'Esperando el pedido',
    borrador: txt.tratoDraft || 'Borrador',
    vencido: txt.tratoExpired || 'Vencido',
    pending: txt.tratoPending || 'Pendiente',
    pendiente: txt.tratoPending || 'Pendiente',
  };
  const label = labels[st] || item?.estado_original || 'Trato';
  const isBad = st.includes('rechaz') || st.includes('cancel') || st === 'vencido';
  const accent = isBad ? colors.error : colors.primary;

  const formatFecha = (v) => {
    const s = String(v || '').trim();
    if (!s) return '';
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
      const d = new Date(s);
      if (!Number.isNaN(d.getTime())) {
        const fechaTxt = d.toLocaleDateString('es-DO', { day: 'numeric', month: 'numeric', year: 'numeric' });
        if (s.includes('T00:00:00')) return fechaTxt;
        return `${fechaTxt}, ${d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' })}`;
      }
    }
    return s;
  };

  return (
    <GlassPanel intensity={10} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.idText, { color: colors.primary }]}>#{String(tratoId).toUpperCase()}</Text>
      <View style={[styles.pill, { backgroundColor: accent + '20' }]}>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.pillText, { color: accent }]}>{label.toUpperCase()}</Text>
      </View>
      {!!(item?.ID_Pedido_Formal || item?.id_pedido_formal) && (
        <Text numberOfLines={1} style={{ color: colors.text.secondary, fontSize: 12, marginTop: 4 }}>
          Pedido formal: {String(item.ID_Pedido_Formal || item.id_pedido_formal).toUpperCase()}
        </Text>
      )}
      <Text numberOfLines={1} style={[styles.name, { color: colors.text.primary }]}>{item?.Cliente || item?.cliente || 'Cliente'}</Text>
      <View style={styles.metaRow}>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.timeText, { color: colors.text.secondary }]}>{formatFecha(item?.Fecha || item?.fecha || '')} · {(item?.items || []).length} artículo(s)</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.totalText, { color: colors.success }]}>${item?.Total || item?.total || 0}</Text>
      </View>
    </GlassPanel>
  );
};

const styles = StyleSheet.create({
  card: {
    padding: spacing.sm,
    borderRadius: borders.radius.xl,
    marginBottom: spacing.md,
    borderWidth: 1,
    ...shadows.small,
  },
  idText: {
    fontWeight: 'bold',
    fontSize: 15,
  },
  pill: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  name: {
    fontSize: 16,
    fontWeight: 'bold',
    marginTop: 8,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  timeText: {
    fontSize: 10,
    flexShrink: 1,
  },
  totalText: {
    fontSize: 18,
    fontWeight: 'bold',
    flexShrink: 0,
  },
});

export default TratoCard;
