import React, { useEffect } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';

const { width: WINDOW_WIDTH, height: WINDOW_HEIGHT } = Dimensions.get('window');
import FullLoadingScreen from './FullLoadingScreen';

// Modal que maneja la pantalla de carga desde JS: el navegador solo
// le dice si la app termino de cargar (visible). El diseño vive en
// FullLoadingScreen.js y se ajusta en depuracion (Metro/web) sin
// compilar APK; lo nativo (fondo previo al JS) no se toca por esto.
const LoadingModal = ({ visible }) => {
  useEffect(() => {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log('[LoadingModal] pantalla de carga visible =', visible);
    }
  }, [visible]);

  if (!visible) return null;

  return (
    <View style={styles.overlay} pointerEvents="auto">
      <FullLoadingScreen />
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    flex: 1,
    zIndex: 9999,
    elevation: 9999,
  },
});

export default LoadingModal;
