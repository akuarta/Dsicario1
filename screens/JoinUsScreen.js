import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Modal,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, shadows } from '../theme/theme';
import { showAlert } from '../utils/showAlert';
import { gasPost, fetchSheetRows } from '../utils/apiCore';
import { useUser } from '../contexts/UserContext';
import { useCart } from '../contexts/AppContext';
import AppButton from '../components/ui/AppButton';

const DEPARTMENTS = [
  { id: 'Cocina', icon: 'utensils' },
  { id: 'Mesero', icon: 'concierge-bell' },
  { id: 'Delivery', icon: 'motorcycle' },
];

// Terminos de EMPLEADO (distintos de los del usuario normal): la empresa
// se reserva aceptar/rechazar solicitudes y prescindir de personal;
// prohibido el uso indebido y el fraude.
const EMPLOYEE_TERMS = [
  {
    title: '1. Solicitud sin garantía de empleo',
    body: 'Enviar esta solicitud no garantiza un puesto. DSicario se reserva el derecho de aceptar, retener o rechazar cualquier solicitud, con o sin justificación, y de pedir información adicional antes de decidir.',
  },
  {
    title: '2. Prescindir del personal',
    body: 'La empresa puede prescindir de cualquier empleado o usuario en cualquier momento, con el pago de lo ya devengado según lo acordado. Ninguna solicitud aprobada crea un vínculo permanente.',
  },
  {
    title: '3. Uso debido y fraude',
    body: 'Está prohibido el uso indebido de la aplicación, de los datos de clientes y del negocio. El fraude —comprobantes falsos, suplantación, robo de dinero o productos— está condenado: será sancionado con el retiro inmediato y podrá ser denunciado ante las autoridades.',
  },
  {
    title: '4. Obligaciones del empleado',
    body: 'Cumplir las asignaciones y horarios, cuidar el dinero y los activos entregados (incluida la cartera de garantía), reportar incidencias de inmediato y guardar confidencialidad sobre clientes y operaciones.',
  },
  {
    title: '5. Obligaciones del negocio',
    body: 'Pagar lo acordado por el trabajo realizado. La propina obligatoria se reconoce según la modalidad elegida: individual (lo que generen tus pedidos) o generalizada (repartida en partes iguales entre quienes la eligieron).',
  },
  {
    title: '6. Usuarios en general',
    body: 'Tanto empleados como clientes deben usar la app con información veraz y fines lícitos. Ante cualquier abuso, la empresa puede suspender cuentas y pedidos sin aviso previo.',
  },
];

const norm = (v) => String(v ?? '').trim().toLowerCase();

// Únete al equipo: solicitud de empleo del cliente (si no es empleado).
// El departamento y la preferencia de propina viajan en la solicitud;
// el Owner aprueba o rechaza desde su Inicio. Nada se confirma sin
// respuesta de éxito del servidor.
const JoinUsScreen = ({ navigation }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const insets = useSafeAreaInsets();
  const { username, email, phone } = useUser() || {};
  const { businessInfo } = useCart() || {};
  const txt = businessInfo?.texts || {};

  const [dept, setDept] = useState('Cocina');
  const [tipPref, setTipPref] = useState('individual');
  const [mensaje, setMensaje] = useState('');
  const [telefono, setTelefono] = useState(phone || '');
  const [submitting, setSubmitting] = useState(false);
  const [pendingAlready, setPendingAlready] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [termsVisible, setTermsVisible] = useState(false);

  const employeeTerms = useMemo(() => {
    const fromServer = txt.joinTermsSections;
    if (Array.isArray(fromServer) && fromServer.length > 0) {
      return fromServer.filter((s) => s && (s.title || s.body)).map((s) => ({ title: String(s.title || ''), body: String(s.body || '') }));
    }
    return EMPLOYEE_TERMS;
  }, [txt.joinTermsSections]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const rows = await fetchSheetRows('Solicitudes');
        if (!alive) return;
        const mine = (rows || []).find((r) =>
          norm(r.Email || r.email) === norm(email) &&
          norm(r.Estado || r.estado) === 'pendiente'
        );
        if (mine) setPendingAlready(true);
      } catch {}
    })();
    return () => { alive = false; };
  }, [email]);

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
    label: { fontSize: 12, fontWeight: '900', color: colors.text.secondary, marginTop: spacing.md, marginBottom: 8 },
    optionRow: { flexDirection: 'row', gap: 10 },
    optionCard: {
      flex: 1,
      borderWidth: 1.5,
      borderColor: colors.border,
      borderRadius: 16,
      padding: 14,
      alignItems: 'center',
      backgroundColor: colors.surface,
    },
    optionCardActive: { borderColor: colors.primary, backgroundColor: colors.primary + '14' },
    optionTitle: { fontSize: 14, fontWeight: '900', color: colors.text.primary, marginTop: 8, textAlign: 'center' },
    optionDesc: { fontSize: 11, color: colors.text.secondary, marginTop: 4, textAlign: 'center', lineHeight: 15 },
    input: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 12,
      color: colors.text.primary,
      fontSize: 14,
    },
    pendingBox: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 16,
      padding: 16,
      alignItems: 'center',
      marginTop: spacing.md,
    },
  }), [colors]);

  const deptLabel = (id) => {
    if (id === 'Cocina') return txt.joinDeptKitchen || 'Cocina';
    if (id === 'Mesero') return txt.joinDeptWaiter || 'Mesero';
    return txt.joinDeptDelivery || 'Delivery';
  };

  const handleSubmit = async () => {
    if (submitting) return;
    if (!dept) {
      showAlert(txt.joinErrorTitle || 'Error', txt.joinErrorDept || 'Elige el departamento que quieres ocupar.');
      return;
    }
    if (!acceptedTerms) {
      showAlert(txt.joinErrorTitle || 'Error', txt.joinTermsRequired || 'Debes aceptar los términos de empleado para enviar la solicitud.');
      return;
    }
    if (!String(telefono || '').trim()) {
      showAlert(txt.joinErrorTitle || 'Error', txt.joinErrorPhone || 'Escribe un teléfono de contacto.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await gasPost({
        action: 'UPSERT',
        sheet: 'Solicitudes',
        idField: 'ID_Solicitud',
        data: {
          'ID_Solicitud': `SOL-${Date.now().toString(36).toUpperCase()}`,
          'Nombre': username || 'Cliente',
          'Email': email || '',
          'Telefono': String(telefono).trim(),
          'Departamento': dept,
          'Propina_Pref': tipPref,
          'Acepta_Terminos': 'SI',
          'Terminos_Fecha': new Date().toISOString(),
          'Mensaje': String(mensaje || '').trim(),
          'Estado': 'Pendiente',
          'Fecha': new Date().toLocaleDateString(),
          'Entrada': new Date().toLocaleTimeString(),
        },
      });
      if (res?.success) {
        showAlert(txt.joinSuccessTitle || '✅ Solicitud enviada', txt.joinSuccessBody || 'El propietario revisará tu solicitud. Te avisaremos la decisión.');
        navigation.goBack();
      } else {
        showAlert(txt.joinErrorTitle || 'Error', txt.joinErrorSave || 'No se pudo enviar la solicitud. Inténtalo de nuevo.');
      }
    } catch (e) {
      showAlert(txt.joinErrorTitle || 'Error', txt.joinErrorSave || 'No se pudo enviar la solicitud. Inténtalo de nuevo.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <View style={[styles.header, { paddingTop: (insets.top || 0) + spacing.md }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Volver">
          <FontAwesome5 name="arrow-left" size={18} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {txt.joinTitle || 'Únete al equipo'}
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          {txt.joinIntro || 'Cuéntanos en qué departamento te gustaría trabajar. Tu solicitud le llega al propietario, quien la aprueba o rechaza.'}
        </Text>

        {pendingAlready ? (
          <View style={styles.pendingBox}>
            <FontAwesome5 name="clock" size={30} color={colors.primary} />
            <Text style={[styles.optionTitle, { marginTop: 10 }]}>
              {txt.joinPendingTitle || 'Ya tienes una solicitud en curso'}
            </Text>
            <Text style={styles.optionDesc}>
              {txt.joinPendingBody || 'El propietario está revisándola. Te avisaremos cuando decida.'}
            </Text>
          </View>
        ) : (
          <>
            <Text style={styles.label}>{txt.joinDeptLabel || 'DEPARTAMENTO QUE QUIERES OCUPAR'}</Text>
            <View style={styles.optionRow}>
              {DEPARTMENTS.map((d) => (
                <TouchableOpacity
                  key={d.id}
                  activeOpacity={0.8}
                  onPress={() => setDept(d.id)}
                  style={[styles.optionCard, dept === d.id && styles.optionCardActive]}
                >
                  <FontAwesome5 name={d.icon} size={24} color={dept === d.id ? colors.primary : colors.text.secondary} />
                  <Text style={styles.optionTitle}>{deptLabel(d.id)}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.label}>{txt.joinTipLabel || 'CÓMO QUIERES TU PROPINA'}</Text>
            <View style={styles.optionRow}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setTipPref('individual')}
                style={[styles.optionCard, tipPref === 'individual' && styles.optionCardActive]}
              >
                <FontAwesome5 name="user" size={24} color={tipPref === 'individual' ? colors.primary : colors.text.secondary} />
                <Text style={styles.optionTitle}>{txt.joinTipIndividual || 'Individual'}</Text>
                <Text style={styles.optionDesc}>{txt.joinTipIndividualDesc || 'Te quedas con la propina de tus pedidos.'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setTipPref('generalizada')}
                style={[styles.optionCard, tipPref === 'generalizada' && styles.optionCardActive]}
              >
                <FontAwesome5 name="users" size={24} color={tipPref === 'generalizada' ? colors.primary : colors.text.secondary} />
                <Text style={styles.optionTitle}>{txt.joinTipPooled || 'Generalizada'}</Text>
                <Text style={styles.optionDesc}>{txt.joinTipPooledDesc || 'Se reparte en partes iguales entre quienes elijan esta opción.'}</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.label}>{txt.joinPhoneLabel || 'TELÉFONO DE CONTACTO'}</Text>
            <TextInput
              style={styles.input}
              value={telefono}
              onChangeText={setTelefono}
              placeholder="809-000-0000"
              placeholderTextColor={colors.text.secondary}
              keyboardType="phone-pad"
            />

            <Text style={styles.label}>{txt.joinMessageLabel || 'MENSAJE (OPCIONAL)'}</Text>
            <TextInput
              style={[styles.input, { minHeight: 84, textAlignVertical: 'top' }]}
              value={mensaje}
              onChangeText={setMensaje}
              placeholder={txt.joinMessagePlaceholder || 'Cuéntanos tu experiencia…'}
              placeholderTextColor={colors.textSecondary}
              multiline
            />

            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: spacing.lg }}>
              <TouchableOpacity onPress={() => setAcceptedTerms((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: acceptedTerms }} style={{ marginTop: 2 }}>
                <FontAwesome5 name={acceptedTerms ? 'check-square' : 'square'} size={22} color={acceptedTerms ? colors.primary : colors.text.secondary} />
              </TouchableOpacity>
              <Text style={[styles.optionDesc, { flex: 1, textAlign: 'left', fontSize: 13, lineHeight: 18 }]}>
                {txt.joinAcceptTermsPrefix || 'Acepto los '}
                <Text onPress={() => setTermsVisible(true)} style={{ color: colors.primary, fontWeight: '900', textDecorationLine: 'underline' }}>
                  {txt.joinTermsLink || 'términos de empleado'}
                </Text>
                {txt.joinAcceptTermsSuffix || ' (distintos a los del usuario normal).'}
              </Text>
            </View>

            <AppButton
              variant="primary"
              solid
              title={txt.joinSubmit || 'Enviar solicitud'}
              icon="paper-plane"
              loading={submitting}
              disabled={submitting}
              onPress={handleSubmit}
              style={{ marginTop: spacing.lg }}
            />
          </>
        )}
      </ScrollView>

      <Modal visible={termsVisible} animationType="slide" onRequestClose={() => setTermsVisible(false)}>
        <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
          <View style={[styles.header, { paddingTop: (insets.top || 0) + spacing.md }]}>
            <TouchableOpacity onPress={() => setTermsVisible(false)} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Cerrar términos">
              <FontAwesome5 name="times" size={18} color="#FFF" />
            </TouchableOpacity>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {txt.joinTermsTitle || 'Términos de empleado'}
            </Text>
          </View>
          <ScrollView contentContainerStyle={styles.content}>
            {employeeTerms.map((s, i) => (
              <View key={`${s.title}-${i}`}>
                <Text style={styles.label}>{s.title}</Text>
                <Text style={styles.intro}>{s.body}</Text>
              </View>
            ))}
            <AppButton
              variant="primary"
              solid
              title={txt.joinTermsAccept || 'Entendido'}
              onPress={() => { setAcceptedTerms(true); setTermsVisible(false); }}
              style={{ marginTop: spacing.md }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

export default JoinUsScreen;
