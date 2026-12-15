import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Modal, ScrollView } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useCart } from '../contexts/AppContext';
import { useThemeMode } from '../contexts/ThemeContext';
import { useTutorial } from '../contexts/TutorialContext';
import { getThemeColors, spacing, shadows } from '../theme/theme';
import UpdateService from '../utils/UpdateService';
import AppButton from './ui/AppButton';

// Modal de novedades: aparece una sola vez tras actualizar la app,
// con las notas de la versión publicadas en el servidor (Firestore
// app_config/version_control.release_notes). Se cierra con Entendido
// y la versión queda marcada como vista.
const WhatsNewModal = () => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const { businessInfo } = useCart() || {};
  const { active: tourActive } = useTutorial();
  const txt = businessInfo?.texts || {};
  const [info, setInfo] = useState(null);
  const [pending, setPending] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const data = await UpdateService.checkWhatsNew().catch(() => null);
      if (alive && data) setPending(data);
    })();
    return () => { alive = false; };
  }, []);

  // Si el tour esta activo, las Novedades esperan y salen al terminar:
  // nunca se montan dos modales a la vez sobre la misma pantalla.
  // `pending` es estado (no ref) para que el check asincrono vuelva a
  // renderizar y el modal aparezca sin depender de otro cambio.
  useEffect(() => {
    if (!tourActive && pending && !info) {
      setInfo(pending);
    }
  }, [tourActive, pending, info]);

  const close = async () => {
    setPending(null);
    setInfo(null);
    await UpdateService.markWhatsNewSeen().catch(() => {});
  };

  if (!info) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primary }]}>
            <FontAwesome5 name="rocket" size={26} color="#FFF" />
          </View>
          <Text style={[styles.title, { color: colors.text.primary }]}>
            {`${txt.whatsNewTitle || 'Novedades'} v${info.version}`}
          </Text>
          <ScrollView style={styles.notesScroll} showsVerticalScrollIndicator={false}>
            <Text style={[styles.notes, { color: colors.text.secondary }]}>
              {info.notes || txt.whatsNewFallback || 'Esta actualización incluye mejoras y correcciones para DSicario.'}
            </Text>
          </ScrollView>
          <AppButton
            variant="primary"
            solid
            title={txt.whatsNewButton || 'Entendido'}
            onPress={close}
            style={{ marginTop: spacing.md, alignSelf: 'stretch' }}
          />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '78%',
    borderRadius: 24,
    borderWidth: 1,
    padding: spacing.lg,
    alignItems: 'center',
    ...shadows.large,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  title: { fontSize: 20, fontWeight: '900', textAlign: 'center', marginBottom: spacing.sm },
  notesScroll: { width: '100%', flexShrink: 1 },
  notes: { fontSize: 14, lineHeight: 21, textAlign: 'left' },
});

export default WhatsNewModal;
