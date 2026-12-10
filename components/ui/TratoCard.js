/**
 * Tarjeta minimalista de trato (negociación): solo ID, estado, cliente,
 * fecha/artículos y total. Sin botones (sin rastrear ni recibo).
 * Ver skill `dsicario-ui`.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import GlassPanel from '../GlassPanel';
import { useThemeMode } from '../../contexts/ThemeContext';
import { getThemeColors, spacing, borders, shadows } from '../../theme/theme';

const TratoCard = ({ item }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);

  const tratoId = item?.ID_Pedido || item?.id || item?.ID_Orden || '';
  const st = String(item?.estado || item?.Estado || '').toLowerCase();
  const labels = {
    proposal: 'En negociación',
    propuesta: 'En negociación',
    rejected: 'Rechazado',
    rechazado: 'Rechazado',
    cancelled: 'Cancelado',
    cancelado: 'Cancelado',
    cancelado_cliente: 'Cancelado',
    accepted: 'Esperando el pedido',
    aceptado: 'Esperando el pedido',
    borrador: 'Borrador',
    vencido: 'Vencido',
    pending: 'Pendiente',
    pendiente: 'Pendiente',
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
