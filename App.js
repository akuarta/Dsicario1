import React, { useEffect } from 'react';
import { Platform, Text } from 'react-native';
import { StatusBar } from 'expo-status-bar';
// ✅ Importar logger al inicio para monkey-patch console.log
// antes de cualquier otro módulo, para capturar todos los logs.
import './utils/logger';
// ✅ Importar notificaciones al inicio para registrar setNotificationHandler
// antes de que cualquier pantalla o contexto monte.
import './utils/notifications';
import { ProductsProvider, CartProvider, DataSyncProvider } from './contexts/AppContext';
import { OrderProvider } from './contexts/OrderContext';
import AppNavigator from './navigation/AppNavigator';
import { UserProvider } from './contexts/UserContext';
import { ThemeProvider, useThemeMode } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import { FavoritesProvider } from './contexts/FavoritesContext';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useKeepAwake } from 'expo-keep-awake';
import RiderProposalOverlay from './components/RiderProposalOverlay';
import BrowserNotificationBanner from './components/BrowserNotificationBanner';
import { TutorialProvider } from './contexts/TutorialContext';
import GuidedTour from './components/GuidedTour';
import WhatsNewModal from './components/WhatsNewModal';
import { detectInstallKind } from './utils/tutorialStorage';

// Reanimated 3 Web fix
if (Platform.OS === 'web') {
  global._WORKLET = false;
}

// 🖼️ Web: Google (lh3) devuelve 429 si el Referer es localhost. Sin referer
// responde la imagen (200). Se fija la política antes de montar pantallas,
// así cubre <img> y fondos CSS de todas las imágenes del sitio.
if (Platform.OS === 'web' && typeof document !== 'undefined' && document.head) {
  if (!document.querySelector('meta[name="referrer"]')) {
    const referrerMeta = document.createElement('meta');
    referrerMeta.setAttribute('name', 'referrer');
    referrerMeta.setAttribute('content', 'no-referrer');
    document.head.appendChild(referrerMeta);
  }
}

// Tope global de escala de fuente del sistema.
// El teléfono amplía la letra al 1.45x y agranda la pantalla (461 vs 440):
// TODO se veía gigante y roto (columnas de 40px, textos encimados, cortes
// a media palabra). La app usa su propio tamaño (1.0x) para verse como fue
// diseñada. Quien necesite letra más grande, que la suba en el teléfono:
// eso la agranda en todas las apps sin romper ningún diseño.
if (!Text.defaultProps) Text.defaultProps = {};
Text.defaultProps.maxFontSizeMultiplier = 1;
Text.defaultProps.allowFontScaling = false;

const AppContent = () => {
  // Pantalla siempre encendida mientras la app esté abierta (repartos).
  useKeepAwake();
  const { darkMode } = useThemeMode();

  // Detectar si es instalación nueva, reinstalación con datos restaurados
  // o actualización. Se hace antes del login para no confundir un cliente
  // nuevo con uno que ya tenía sesión guardada.
  useEffect(() => {
    detectInstallKind();
  }, []);

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <FavoritesProvider>
          <UserProvider>
            <DataSyncProvider>
              <ProductsProvider>
                <CartProvider>
                  <OrderProvider>
                    <TutorialProvider>
                      {/* Barra translúcida global: cada header sube hasta el borde
                          superior con su propio fondo (CustomHeader, Inicio,
                          Rider). Iconos blancos: todos los headers son oscuros
                          (rojo/cristal) en la zona superior. */}
                      <StatusBar style={darkMode ? "light" : "dark"} translucent backgroundColor="transparent" />
                      <AppNavigator />
                      <RiderProposalOverlay />
                      <BrowserNotificationBanner />
                      <GuidedTour />
                      <WhatsNewModal />
                    </TutorialProvider>
                  </OrderProvider>
                </CartProvider>
              </ProductsProvider>
            </DataSyncProvider>
          </UserProvider>
        </FavoritesProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <AppContent />
    </ThemeProvider>
  );
}
