import { db } from '../config/firebaseConfig';
import { doc, getDoc } from 'firebase/firestore';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import * as IntentLauncher from 'expo-intent-launcher';
import NotificationService from './notificationService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Platform } from 'react-native';

const APP_CONFIG_COLLECTION = 'app_config';
const VERSION_CONTROL_DOC = 'version_control';
const LAST_SEEN_VERSION_KEY = '@dsicario_last_seen_version';
// Base de comparacion la primera vez que corre esta funcion: las apps
// instaladas venian de 1.2.2 (no guardaban version vista).
const WHATSNEW_BASELINE = '1.2.2';

const currentAppVersion = () =>
  Constants.expoConfig?.version || Constants.manifest?.version || '1.0.0';

/**
 * UpdateService
 * Compara la versión local con la de Firestore y avisa si hay actualización.
 */
export const UpdateService = {
  /**
   * Novedades tras actualizar: si la version actual difiere de la ultima
   * vista, devuelve las notas de la version (Firestore) para mostrar el
   * modal de "Novedades" una sola vez. Null si no toca mostrarlo.
   */
  checkWhatsNew: async () => {
    try {
      const currentVersion = currentAppVersion();
      const lastSeen = await AsyncStorage.getItem(LAST_SEEN_VERSION_KEY);
      const previous = lastSeen || WHATSNEW_BASELINE;
      if (previous === currentVersion) return null;
      const docRef = doc(db, APP_CONFIG_COLLECTION, VERSION_CONTROL_DOC);
      const docSnap = await getDoc(docRef);
      if (!docSnap.exists()) return null;
      const data = docSnap.data();
      const notes = String(data?.release_notes || '').trim();
      return { version: currentVersion, notes };
    } catch (e) {
      console.log('[UpdateService] Sin novedades para mostrar:', e?.message || e);
      return null;
    }
  },

  markWhatsNewSeen: async () => {
    try {
      await AsyncStorage.setItem(LAST_SEEN_VERSION_KEY, currentAppVersion());
    } catch {}
  },

  /**
   * Checks if a new version is available in Firestore.
   * @param {boolean} showAlways - If true, shows an alert even if up to date.
   */
  checkUpdate: async (showAlways = false) => {
    // Solo verificar en plataformas nativas
    if (Platform.OS === 'web') return false;

    try {
      const docRef = doc(db, APP_CONFIG_COLLECTION, VERSION_CONTROL_DOC);
      const docSnap = await getDoc(docRef);

      if (!docSnap.exists()) {
        console.warn('[UpdateService] Documento version_control no encontrado en Firestore.');
        return false;
      }

      const data = docSnap.data();
      const latestVersion = data?.latest_version;
      const currentVersion =
        Constants.expoConfig?.version ||
        Constants.manifest?.version ||
        '1.0.0';
      const forceUpdate = data?.force_update || false;

      const hasUpdate = latestVersion && UpdateService.isNewerVersion(latestVersion, currentVersion);

      if (!hasUpdate) {
        // La app local es igual o más nueva — no es un error, solo loguear si se pidió explícitamente
        if (showAlways) {
          Alert.alert('App al día ✅', `Ya tienes la última versión instalada (v${currentVersion}).`);
        }
        return false;
      }

      console.log(`[UpdateService] 🚀 Actualización disponible: v${currentVersion} → v${latestVersion}`);

      // Notificación local
      try {
        await NotificationService.sendLocalNotification(
          '🚀 Actualización disponible',
          `La versión ${latestVersion} de DSicario ya está lista para descargar.`
        );
      } catch (e) {
        console.warn('[UpdateService] No se pudo enviar notificación de actualización:', e);
      }

      // Botones del alert
      const buttons = [
        {
          text: 'Actualizar Ahora',
          onPress: async () => {
            if (data.download_url) {
              try {
                if (Platform.OS === 'android') {
                  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
                    data: data.download_url,
                    mimeType: 'application/vnd.android.package-archive',
                  });
                } else {
                  Linking.openURL(data.download_url);
                }
              } catch (e) {
                console.warn('[UpdateService] Intent falló, abriendo navegador:', e);
                Linking.openURL(data.download_url);
              }
            } else {
              Alert.alert('Error', 'No se encontró el enlace de descarga.');
            }
          },
          style: 'default',
        },
      ];

      if (!forceUpdate) {
        buttons.unshift({ text: 'Más tarde', style: 'cancel' });
      }

      Alert.alert(
        forceUpdate ? '¡Actualización Obligatoria!' : '¡Nueva Versión Disponible!',
        `Hay una nueva versión (${latestVersion}) disponible.\n\n${data.release_notes || 'Mejoras de rendimiento y correcciones.'}`,
        buttons,
        { cancelable: !forceUpdate }
      );

      return true;
    } catch (error) {
      // Chequeo de fondo: console.log (no overlay rojo en desarrollo).
      // Incluye la pista de permisos de la otra rama cuando aplique.
      console.log('[UpdateService] Sin actualización disponible o sin acceso:', error.code || error.message);
      if (error.code === 'permission-denied') {
        console.log('[UpdateService] Sin permisos: verifica las reglas de Firestore para /app_config/version_control');
      }
      return false;
    }
  },

  /**
   * Compara dos versiones semánticas.
   * @returns {boolean} true si v1 > v2
   */
  isNewerVersion: (v1, v2) => {
    if (!v1 || !v2) return false;
    const parse = (v) => String(v).split('.').map((n) => parseInt(n, 10) || 0);
    const a = parse(v1);
    const b = parse(v2);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) > (b[i] || 0)) return true;
      if ((a[i] || 0) < (b[i] || 0)) return false;
    }
    return false;
  },
};

export default UpdateService;
