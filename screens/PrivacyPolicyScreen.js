import React, { useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, shadows } from '../theme/theme';
import { useCart } from '../contexts/AppContext';
import { useUser } from '../contexts/UserContext';

const FALLBACK_SECTIONS = [
  {
    title: '1. Datos que recopilamos',
    body: 'Nombre, correo, teléfono y dirección de entrega para crear tu cuenta y entregar tus pedidos. Si eres personal (cocina, mesero o repartidor), también registramos tus pedidos asignados, tu disponibilidad y tu conexión a la app.',
  },
  {
    title: '2. Cómo usamos tus datos',
    body: 'Solo para operar tu cuenta, preparar y entregar tus pedidos, mostrarte tu historial y avisarte del estado de cada pedido. No vendemos tu información personal.',
  },
  {
    title: '3. Pagos y comprobantes',
    body: 'Los comprobantes de transferencia que subes se guardan para que el propietario verifique el pago antes de confirmar el pedido. Los montos en efectivo y el vuelto viajan en el pedido para que quien entrega sepa cuánto devolver.',
  },
  {
    title: '4. Ubicación',
    body: 'Usamos tu dirección de entrega para calcular rutas. La ubicación del repartidor se usa únicamente mientras realiza entregas activas.',
  },
  {
    title: '5. Seguridad',
    body: 'Tu sesión se mantiene en tu teléfono y tu rol (cliente o personal) se respeta en cada pantalla. El cambio de contraseña y rol solo lo hacen cuentas autorizadas.',
  },
  {
    title: '6. Tus derechos',
    body: 'Puedes pedir la corrección o eliminación de tus datos escribiéndonos. Al eliminar tu cuenta se borra tu perfil del teléfono y deja de estar activa en el sistema.',
  },
  {
    title: '7. Contacto',
    body: 'DSicario — atención por los canales oficiales de la app (perfil y soporte). Última actualización: 2026-12-12.',
  },
  {
    title: '8. Términos de uso',
    body: 'Al crear tu cuenta y usar DSicario aceptas estos términos. Los pedidos se confirman solo tras su aceptación y la verificación del pago; precios, productos y horarios pueden cambiar según la configuración del negocio. Debes usar la aplicación solo para fines lícitos.',
  },
  {
    title: '9. Responsabilidad y uso indebido',
    body: 'DSicario no se hace responsable por el uso indebido de la aplicación por parte del usuario, ni por daños o pérdidas causados por terceros, ni por interrupciones del servicio o información incorrecta proporcionada por el usuario. Cada persona es responsable de cuidar su cuenta y su contraseña.',
  },
];

const PrivacyPolicyScreen = ({ navigation }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const insets = useSafeAreaInsets();
  const { businessInfo } = useCart() || {};
  const { isClientMode } = useUser() || {};
  const txt = businessInfo?.texts || {};

  const sections = useMemo(() => {
    const fromServer = txt.privacySections;
    if (Array.isArray(fromServer) && fromServer.length > 0) {
      return fromServer
        .filter((s) => s && (s.title || s.body))
        .map((s) => ({ title: String(s.title || ''), body: String(s.body || '') }));
    }
    return FALLBACK_SECTIONS;
  }, [txt.privacySections]);

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.md,
      borderBottomLeftRadius: 24,
      borderBottomRightRadius: 24,
      ...shadows.medium,
    },
    backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', justifyContent: 'center', alignItems: 'center', marginRight: 10 },
    headerTitle: { color: '#FFF', fontSize: 19, fontWeight: '900', flex: 1 },
    content: { padding: spacing.md, paddingBottom: 40 },
    intro: { fontSize: 14, lineHeight: 21, color: colors.text.secondary, marginBottom: spacing.md },
    sectionTitle: { fontSize: 15, fontWeight: '900', color: colors.text.primary, marginTop: spacing.md, marginBottom: 6 },
    sectionBody: { fontSize: 14, lineHeight: 21, color: colors.text.secondary },
  }), [colors]);

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <View style={[styles.header, { paddingTop: (insets.top || 0) + spacing.md }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Volver">
          <FontAwesome5 name="arrow-left" size={18} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {txt.privacyTitle || 'Política de privacidad'}
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          {txt.privacyIntro || 'Esta pantalla explica qué datos trata DSicario, para qué, y los términos de uso. Al usar la app los aceptas; si no estás de acuerdo, no continúes.'}
        </Text>
        {sections.map((s, i) => (
          <View key={`${s.title}-${i}`}>
            <Text style={styles.sectionTitle}>{s.title}</Text>
            <Text style={styles.sectionBody}>{s.body}</Text>
          </View>
        ))}
        <Text style={[styles.intro, { marginTop: spacing.lg }]}>
          {isClientMode === false
            ? (txt.privacyStaffNote || 'Como personal, tu disponibilidad y tus pedidos asignados se muestran en los paneles de trabajo correspondientes.')
            : ''}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
};

export default PrivacyPolicyScreen;
