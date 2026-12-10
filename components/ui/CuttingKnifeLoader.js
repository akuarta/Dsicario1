/**
 * Cargador temático DSicario: cuchillo en vaivén de corte.
 * Animación solo con transform (driver nativo) = fluida a 60 fps.
 * Ver skill `dsicario-ui`.
 */
import React, { useEffect, useRef } from 'react';
import { Animated } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useThemeMode } from '../../contexts/ThemeContext';
import { getThemeColors } from '../../theme/theme';

const CuttingKnifeLoader = ({ size = 40, color }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 420, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0, duration: 420, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-size * 0.18, size * 0.18],
  });
  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-size * 0.1, size * 0.05],
  });
  const rotate = anim.interpolate({
    inputRange: [0, 1],
    outputRange: ['-18deg', '12deg'],
  });

  return (
    <Animated.View style={{ transform: [{ translateX }, { translateY }, { rotate }] }}>
      <MaterialCommunityIcons name="knife" size={size} color={color || colors.primary} />
    </Animated.View>
  );
};

export default CuttingKnifeLoader;
