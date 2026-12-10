/**
 * Barra de progreso superior para refrescos y sincronizaciones:
 * aparece con fundido y se desliza fluida (transform, driver nativo).
 * La pantalla nunca se reemplaza por un spinner completo al
 * actualizar: la lista sigue visible y la barra va arriba.
 * Ver skill `dsicario-ui`.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Dimensions, StyleSheet, View } from 'react-native';
import { useThemeMode } from '../../contexts/ThemeContext';
import { getThemeColors } from '../../theme/theme';
import CuttingKnifeLoader from './CuttingKnifeLoader';

const { width: WINDOW_WIDTH } = Dimensions.get('window');
const BAR_WIDTH = WINDOW_WIDTH * 0.4;

const TopLoadingBar = ({ visible }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const progress = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: visible ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
    if (!visible) return;
    progress.setValue(0);
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 900,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [visible, progress, opacity]);

  return (
    <View style={styles.track}>
      <Animated.View
        style={[
          styles.bar,
          styles.barInner,
          {
            backgroundColor: colors.primary,
            opacity,
            transform: [
              {
                translateX: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-BAR_WIDTH, WINDOW_WIDTH],
                }),
              },
            ],
          },
        ]}
      >
        <CuttingKnifeLoader size={15} color="#FFFFFF" />
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  track: {
    height: 3,
    width: '100%',
    overflow: 'hidden',
  },
  bar: {
    height: '100%',
    width: BAR_WIDTH,
  },
  barInner: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 2,
  },
});

export default TopLoadingBar;
