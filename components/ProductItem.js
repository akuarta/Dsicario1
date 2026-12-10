// Product Item Component - DSicario Branding
import React, { memo, useMemo, useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  Animated,
  Linking
} from 'react-native';
import { Image } from 'expo-image';
import { FontAwesome5 } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useProducts, useCart } from '../contexts/AppContext';
import { useUser } from '../contexts/UserContext';
import { formatPrice, calculateDiscountedPrice, voteSuggestion, updateProduct, toggleProductStock } from '../utils/api';
import { useThemeMode } from '../contexts/ThemeContext';
import { useFavorites } from '../contexts/FavoritesContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import { showAlert } from '../utils/showAlert';

/**
 * Enhanced Product Item Component with independent tab styles
 */
const ProductItem = memo(({
  product,
  onPress,
  style,
  showCategory = true,
  showBadges = true,
  showRating = true,
  imageStyle,
  compact = false,
  placeholderSource
}) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const { products, isEditorMode, refetchProducts, updateProductLocally } = useProducts();
  const { cart, addToCart, updateCartItemQuantity, businessInfo, isWaiterMode, waiterActiveSession } = useCart();
  const { toggleFavorite, isFavorite } = useFavorites();
  const { role, isClientMode } = useUser(); // 🛡️ Seguridad

  const isClosed = businessInfo?.closed === true;
  const isSuggestion = product.isSuggestion;

  const isAdmin = role?.toLowerCase() === 'admin' || role?.toLowerCase() === 'owner';
  const activeEditorMode = isEditorMode && isAdmin && !isClientMode;

  // 📸 Tarjetas pequeñas: pedir la miniatura w600 a Google (lh3) en vez de la
  // foto completa w1200 (2.7 MB -> 0.96 MB en 12 fotos, ~0.5 s vs ~1 s).
  // El detalle conserva la URL completa original (product.imagen).
  const cardImageUri = product.imagen?.includes('googleusercontent.com')
    ? product.imagen.replace(/=w\d+$/, '=w600')
    : product.imagen;

  const handleVote = async (type) => {
    try {
      const currentCount = type === 'like' ? (product.likes || 0) : (product.dislikes || 0);
      const result = await voteSuggestion(product.id, type, currentCount);
      if (result.success || result.status === 'success') {
        refetchProducts();
      }
    } catch (error) {
      console.error('Error in handleVote:', error);
    }
  };

  // 🔗 Modo editor: abrir la URL real de la imagen para saber si está activa.
  const handleOpenImageUrl = async (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    const uri = product.imagen;
    if (!uri || uri.startsWith('data:')) {
      showAlert('Sin enlace', uri ? 'Esta imagen aún no tiene URL (es una imagen local sin subir).' : 'Este producto no tiene imagen asignada.');
      return;
    }
    try {
      if (await Linking.canOpenURL(uri)) await Linking.openURL(uri);
      else showAlert('Enlace no válido', 'No hay una aplicación capaz de abrir este enlace.');
    } catch (err) {
      console.warn('[IMG] No se pudo abrir la URL:', uri, err?.message);
      showAlert('No se pudo abrir', 'La URL de la imagen no respondió o no es válida.');
    }
  };

  const agotadoAnim = useRef(new Animated.Value(product.agotado ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(agotadoAnim, {
      toValue: product.agotado ? 1 : 0,
      duration: 350,
      useNativeDriver: true,
    }).start();
  }, [product.agotado]);

  const [togglingStock, setTogglingStock] = useState(false);

  const handleToggleStock = async (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (togglingStock) return;
    
    setTogglingStock(true);
    const productId = product.id || product.ID_Producto || product.id_producto;
    const newAgotadoState = !product.agotado;
    const oldAgotadoState = product.agotado;

    // 🚀 Actualización Optimista: Cambia la UI INMEDIATAMENTE
    if (updateProductLocally) {
      updateProductLocally({ ...product, agotado: newAgotadoState, isAvailable: !newAgotadoState });
    }

    try {
      await toggleProductStock(productId, oldAgotadoState);
      // Opcional: refetchProducts() en background, pero ya actualizamos localmente
    } catch (err) {
      console.error('❌ Error toggling stock:', err);
      // Revertir si falla
      if (updateProductLocally) {
        updateProductLocally({ ...product, agotado: oldAgotadoState, isAvailable: !oldAgotadoState });
      }
    } finally {
      setTogglingStock(false);
    }
  };
  
  const originalPrice = parseFloat(product.precio) || 0;
  const finalPrice = product.descuento > 0 
    ? calculateDiscountedPrice(originalPrice, product.descuento)
    : originalPrice;

  // 🛡️ Puede comprar si es cliente o si el mesero tiene una sesión activa (cliente seleccionado)
  const isWaiterWithSession = isWaiterMode && waiterActiveSession?.cliente;
  const canPurchase = isClientMode || isWaiterWithSession || role?.toLowerCase() === 'cliente';

  const styles = useMemo(() => StyleSheet.create({
    gridCard: {
      flex: 1,
      backgroundColor: colors.surface,
      borderRadius: borders.radius.lg,
      margin: spacing.xs,
      overflow: 'hidden',
      ...shadows.medium,
      maxWidth: Platform.OS === 'web' ? 240 : undefined,
    },
    gridImageContainer: {
      width: '100%',
      aspectRatio: 1,
      position: 'relative',
    },
    compactCard: {
      width: 180,
      marginRight: spacing.md,
      backgroundColor: colors.surface,
      borderRadius: borders.radius.lg,
      overflow: 'hidden',
      ...shadows.medium,
    },
    compactImageContainer: {
      width: 180,
      height: 180, 
      position: 'relative',
    },
    image: {
      width: '100%',
      height: '100%',
      backgroundColor: colors.background,
    },
    gradient: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      height: '60%', 
      justifyContent: 'flex-end',
      padding: spacing.sm,
    },
    productName: {
      ...typography.bodyMedium,
      fontWeight: 'bold',
      color: '#FFFFFF',
      textShadow: '0px 1px 3px rgba(0, 0, 0, 0.75)',
      lineHeight: 20,
    },
    topRightBadge: {
      position: 'absolute',
      top: 6,
      right: 6,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.6)',
      borderRadius: borders.radius.full,
      paddingHorizontal: 8,
      paddingVertical: 4,
      zIndex: 10,
    },
    firebaseBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      backgroundColor: 'rgba(230, 81, 0, 0.85)',
      borderRadius: borders.radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 2,
      marginTop: 3,
      marginBottom: 2,
    },
    firebaseBadgeText: {
      fontSize: 9,
      fontWeight: 'bold',
      color: '#FFFFFF',
      marginLeft: 4,
    },
    ratingText: {
      fontSize: 10,
      fontWeight: 'bold',
      color: '#FFFFFF',
      marginLeft: 4,
    },
    favoriteItemBtn: {
      position: 'absolute',
      top: 6,
      left: 6,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: 'rgba(255,255,255,0.85)',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 25,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.2,
      shadowRadius: 2,
      elevation: 3,
    },
    openImageUrlBtn: {
      top: 42,
      backgroundColor: 'rgba(41,128,185,0.9)',
      zIndex: 26,
    },
    outOfStockContainer: { opacity: 0.8 },
    outOfStockImage: { opacity: 0.5 },
    outOfStockOverlay: {
      position: 'absolute',
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0,0,0,0.3)',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 2,
    },
    outOfStockText: { color: '#DDDDDD' },
    infoContainer: {
      padding: spacing.sm,
      paddingTop: spacing.xs,
      backgroundColor: colors.surface,
    },
    categoryRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 2,
    },
    categoryText: {
      fontSize: 10,
      textTransform: 'uppercase',
      fontWeight: '700',
    },
    subcategoryText: {
      fontSize: 9,
      color: colors.text.light,
    },
    priceContainer: {
      flexDirection: 'row',
      alignItems: 'baseline',
      height: 24, 
    },
    priceText: {
      fontSize: 18,
      fontWeight: '900',
      letterSpacing: -0.5,
    },
    discountPriceContainer: {
      flexDirection: 'row',
      alignItems: 'baseline',
      height: 24,
    },
    originalPrice: {
      fontSize: 12,
      textDecorationLine: 'line-through',
      marginRight: spacing.xs,
      fontWeight: '500',
    },
    discountedPrice: {
      fontSize: 18,
      fontWeight: '900',
      letterSpacing: -0.5,
    },
    quickAddBtn: {
      position: 'absolute',
      bottom: 12,
      right: 12,
      backgroundColor: colors.primary,
      width: 36,
      height: 36,
      borderRadius: 18,
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 30,
      ...shadows.medium,
      borderWidth: 1.5,
      borderColor: 'rgba(255,255,255,0.3)',
    },
    stockToggleBtn: {
      position: 'absolute',
      bottom: 12,
      right: 98,
      width: 36,
      height: 36,
      borderRadius: 18,
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 30,
      ...shadows.medium,
      borderWidth: 1.5,
      borderColor: 'rgba(255,255,255,0.3)',
    },
    preOrderBtn: {
      backgroundColor: '#6A5ACD',
      width: 40,
      height: 40,
      borderRadius: 12,
    },
    suggestionOverlay: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: 'rgba(0,0,0,0.7)',
      padding: 6,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      borderBottomLeftRadius: 15,
      borderBottomRightRadius: 15,
      zIndex: 40,
    },
    suggestedByText: {
      color: '#FFF',
      fontSize: 10,
      fontWeight: '600',
      opacity: 0.9,
    },
    voteContainer: {
      flexDirection: 'row',
      gap: 6,
    },
    voteBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 8,
      gap: 4,
    },
    voteCount: {
      color: '#FFF',
      fontSize: 10,
      fontWeight: 'bold',
      gap: 4,
    },
    voteCountText: {
      color: '#FFF',
      fontSize: 10,
      fontWeight: 'bold',
    },
  }), [colors, darkMode]);

  const handlePress = () => {
    if (product.agotado && !activeEditorMode) return;
    
    // 🤵 Bloqueo para meseros sin sesión
    if (isWaiterMode && !waiterActiveSession?.cliente && !activeEditorMode) {
      return; // No hacer nada, el banner ya indica que debe elegir mesa
    }

    onPress?.(product);
  };

  const renderSharedImageContent = () => {
    if (product.imagen) {
      console.log(`[IMG DEPURACIÓN] Intentando cargar imagen de producto "${product.nombre}":`, product.imagen.substring(0, 150) + (product.imagen.length > 150 ? '...' : ''));
    }

    return (
    <>
      <Image 
        source={cardImageUri ? { uri: cardImageUri } : require('../assets/logo.png')}
        placeholder={require('../assets/logo.png')}
        style={[
          styles.image, 
          imageStyle, 
          product.agotado && styles.outOfStockImage,
          !product.imagen && { opacity: 0.8 }
        ]}
        contentFit="cover"
        transition={300}
        cachePolicy="memory-disk"
        {...(Platform.OS === 'web' ? { referrerPolicy: 'no-referrer' } : {})}
        onError={(err) => {
          console.warn(`[IMG ERROR] Falló la carga de imagen para "${product.nombre}"! URL intentada: ${product.imagen}`);
          console.warn(`[IMG ERROR Detalles]:`, err);
        }}
      />
      
      {/* ❤️ Favorito (modo cliente) | 🚫 Stock (modo editor) */}
      {activeEditorMode ? (
        <TouchableOpacity
          style={[
            styles.favoriteItemBtn,
            { backgroundColor: product.agotado ? 'rgba(39,174,96,0.9)' : 'rgba(231,76,60,0.9)' },
            togglingStock && { opacity: 0.5 }
          ]}
          onPress={handleToggleStock}
          activeOpacity={0.7}
          disabled={togglingStock}
        >
          <FontAwesome5
            name={product.agotado ? 'check' : 'ban'}
            size={12}
            color="#FFF"
          />
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={styles.favoriteItemBtn}
          onPress={(e) => {
            if (e && e.stopPropagation) e.stopPropagation();
            toggleFavorite(product);
          }}
          activeOpacity={0.7}
        >
          <FontAwesome5
            name="heart"
            solid={isFavorite(product.id || product.ID_Producto || product.id_producto)}
            size={12}
            color={isFavorite(product.id || product.ID_Producto || product.id_producto) ? '#E74C3C' : '#95A5A6'}
          />
        </TouchableOpacity>
      )}

      {/* 🔗 Solo modo editor: comprobar si la URL de la imagen está activa */}
      {activeEditorMode && (
        <TouchableOpacity
          style={[styles.favoriteItemBtn, styles.openImageUrlBtn]}
          onPress={handleOpenImageUrl}
          activeOpacity={0.7}
        >
          <FontAwesome5 name="external-link-alt" size={12} color="#FFF" />
        </TouchableOpacity>
      )}

      {showRating && product.rating > 0 && (
        <View style={styles.topRightBadge}>
          <FontAwesome5 name="star" size={8} color={colors.accent} solid />
          <Text style={styles.ratingText}>{product.rating}</Text>
        </View>
      )}
      <Animated.View 
        style={[
          styles.outOfStockOverlay, 
          { opacity: agotadoAnim },
          Platform.OS === 'web' && { pointerEvents: product.agotado ? 'auto' : 'none' }
        ]} 
        {...(Platform.OS !== 'web' ? { pointerEvents: product.agotado ? 'auto' : 'none' } : {})}
      >
        <FontAwesome5 name="times-circle" size={24} color="rgba(255,255,255,0.7)" />
      </Animated.View>
      

      <LinearGradient colors={['transparent', 'rgba(0,0,0,0.85)']} style={styles.gradient}>
        <Text
          style={[
            styles.productName,
            product.agotado && styles.outOfStockText,
            { paddingRight: 35 },
            // Teléfonos con fuente del sistema muy ampliada (1.45x): el tope
            // global 1.25x no basta para "Hamburguesa". Aquí 14px + tope 1.15.
            Platform.OS !== 'web' && { fontSize: 14, lineHeight: 18 },
          ]}
          numberOfLines={2}
          maxFontSizeMultiplier={1.15}
        >
          {product.nombre}
        </Text>
      </LinearGradient>
      {!isSuggestion && (
        activeEditorMode ? (
          // En modo editor: solo botón de editar (el de stock ya está arriba-izquierda)
          <TouchableOpacity
            style={[styles.quickAddBtn, { backgroundColor: colors.info }]}
            onPress={(e) => {
              if (e && e.stopPropagation) e.stopPropagation();
              handlePress();
            }}
            activeOpacity={0.7}
          >
            <FontAwesome5 name="edit" size={14} color="#FFF" />
          </TouchableOpacity>
        ) : (
          !product.agotado && canPurchase && (
            <TouchableOpacity 
              style={[styles.quickAddBtn, isClosed && styles.preOrderBtn]}
              onPress={(e) => {
                if (e && e.stopPropagation) e.stopPropagation();
                addToCart(product);
              }}
              activeOpacity={0.7}
            >
              <FontAwesome5 name={isClosed ? "moon" : "plus"} size={14} color="#FFF" />
            </TouchableOpacity>
          )
        )
      )}

      {/* 🗳️ Sección de Sugerencia (Autor y Votos) */}
      {isSuggestion && (
        <View style={styles.suggestionOverlay}>
          <Text style={styles.suggestedByText}>🗣️ {product.suggestedBy || 'Anónimo'}</Text>
          <View style={styles.voteContainer}>
            <TouchableOpacity 
              style={[styles.voteBtn, { backgroundColor: 'rgba(74, 222, 128, 0.2)' }]} 
              onPress={(e) => {
                if (e && e.stopPropagation) e.stopPropagation();
                handleVote('like');
              }}
            >
              <FontAwesome5 name="thumbs-up" size={12} color="#4ADE80" />
              <Text style={styles.voteCount}>{product.likes || 0}</Text>
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={[styles.voteBtn, { backgroundColor: 'rgba(248, 113, 113, 0.2)' }]} 
              onPress={(e) => {
                if (e && e.stopPropagation) e.stopPropagation();
                handleVote('dislike');
              }}
            >
              <FontAwesome5 name="thumbs-down" size={12} color="#F87171" />
              <Text style={styles.voteCount}>{product.dislikes || 0}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </>
  );
};

  const renderSharedInfoContent = () => (
    <View style={styles.infoContainer}>
      <View style={styles.categoryRow}>
         <View style={{ flex: 1 }}>
            {showCategory && product.categoria && (
              <Text style={[styles.categoryText, { color: colors.text.secondary }]} numberOfLines={1}>
                {product.categoria}
              </Text>
            )}
         </View>
         <View style={{ flex: 1, alignItems: 'flex-end', paddingLeft: 4 }}>
            {product.subcategoria && (
              <Text style={styles.subcategoryText} numberOfLines={1}>
                {product.subcategoria}
              </Text>
            )}
         </View>
      </View>
      {/* 🔥 Badge Firebase inline bajo la imagen */}
      {(role === 'Owner' || role === 'Admin') && product._fromFirebaseBackup && (
        <View style={styles.firebaseBadge}>
          <FontAwesome5 name="fire" size={9} color="#FFD54F" solid />
          <Text style={styles.firebaseBadgeText}>Firebase</Text>
        </View>
      )}
      <View style={styles.priceContainer}>
        {product.descuento > 0 ? (
          <View style={styles.discountPriceContainer}>
            <Text style={[styles.originalPrice, { color: colors.text.light }]}>
              {formatPrice(originalPrice)}
            </Text>
            <Text style={[styles.discountedPrice, { color: colors.accent }]}>
              {formatPrice(finalPrice)}
            </Text>
          </View>
        ) : (
          <Text style={[styles.priceText, { color: colors.primary }]}>
            {formatPrice(finalPrice)}
          </Text>
        )}
      </View>
    </View>
  );

  if (compact) {
    return (
      <TouchableOpacity
        style={[styles.compactCard, product.agotado && styles.outOfStockContainer, style]}
        activeOpacity={(product.agotado && !activeEditorMode) ? 1 : 0.8}
        onPress={handlePress}
        disabled={product.agotado && !activeEditorMode}
      >
        <View style={styles.compactImageContainer}>
          {renderSharedImageContent()}
        </View>
        {renderSharedInfoContent()}
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      style={[styles.gridCard, product.agotado && styles.outOfStockContainer, style]}
        activeOpacity={(product.agotado && !activeEditorMode) ? 1 : 0.8}
        onPress={handlePress}
        disabled={product.agotado && !activeEditorMode}
    >
      <View style={styles.gridImageContainer}>
        {renderSharedImageContent()}
      </View>
      {renderSharedInfoContent()}
    </TouchableOpacity>
  );
});

ProductItem.displayName = 'ProductItem';

export default ProductItem;