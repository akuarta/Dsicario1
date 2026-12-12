import React, { useMemo, useCallback, useState, useEffect, useRef } from 'react';
import { 
  View, 
  Text, 
  TouchableOpacity, 
  Image, 
  StyleSheet, 
  FlatList,
  TextInput
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useCart } from '../contexts/AppContext';
import { formatPrice } from '../utils/api';
import { useUser } from '../contexts/UserContext';
import { useTutorial } from '../contexts/TutorialContext';
import { useGlobalStyles } from '../styles/globalStyles';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import { showAlert } from '../utils/showAlert';
import { showConfirm } from '../utils/showConfirm';
import { CustomHeader } from '../components/CustomHeader';
import CartItem from '../components/CartItem';
import AsyncStorage from '@react-native-async-storage/async-storage';

const CartScreen = ({ navigation }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const globalStyles = useGlobalStyles(colors);
  const { email } = useUser();
  const { 
    cart, 
    removeFromCart, 
    updateCartItemQuantity,
    updateCartItemNote,
    clearCart, 
    getTotalCost,
    getTotalItems,
    paymentType,
    setPaymentType 
  } = useCart();
  const { registerTarget: registerTourTarget, unregisterTarget: unregisterTourTarget, notifyInteraction: notifyTourInteraction } = useTutorial();
  const tourCheckoutRef = useRef(null);

  useEffect(() => {
    registerTourTarget('carrito-checkout', tourCheckoutRef);
    return () => unregisterTourTarget('carrito-checkout');
  }, [registerTourTarget, unregisterTourTarget]);

  const [activeNoteId, setActiveNoteId] = useState(null);
  const NOTES_KEY = `@dsicario_product_notes_${email || 'guest'}`;

  useEffect(() => {
    AsyncStorage.getItem(NOTES_KEY)
      .then(raw => {
        if (!raw) return;
        const saved = JSON.parse(raw);
        cart.forEach(item => {
          const savedNote = saved[item.cartItemId || String(item.id)];
          if (savedNote && !item.orderNote) {
            updateCartItemNote(item.cartItemId || item.id, savedNote);
          }
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const notes = {};
    cart.forEach(item => {
      if (item.orderNote && item.orderNote.trim()) {
        notes[item.cartItemId || String(item.id)] = item.orderNote.trim();
      }
    });
    AsyncStorage.setItem(NOTES_KEY, JSON.stringify(notes)).catch(() => {});
  }, [cart]);

  const handleToggleNote = useCallback((itemId) => {
    setActiveNoteId(prev => prev === itemId ? null : itemId);
  }, []);

  const handleConfirmNote = useCallback((cartItemId, noteText) => {
    updateCartItemNote(cartItemId, noteText);
    setActiveNoteId(null);
  }, [updateCartItemNote]);

  const handleClearNote = useCallback((cartItemId) => {
    updateCartItemNote(cartItemId, '');
    setActiveNoteId(null);
    AsyncStorage.getItem(NOTES_KEY).then(raw => {
      const saved = raw ? JSON.parse(raw) : {};
      delete saved[cartItemId];
      AsyncStorage.setItem(NOTES_KEY, JSON.stringify(saved)).catch(() => {});
    }).catch(() => {});
  }, [updateCartItemNote, NOTES_KEY]);

  const totalCost = useMemo(() => getTotalCost(), [cart, getTotalCost]);
  const totalItems = useMemo(() => getTotalItems(), [cart, getTotalItems]);

  const incrementQuantity = useCallback((item) => {
    updateCartItemQuantity(item.cartItemId, item.quantity + 1);
  }, [updateCartItemQuantity]);

  const decrementQuantity = useCallback((item) => {
    if (item.quantity > 1) {
      updateCartItemQuantity(item.cartItemId, item.quantity - 1);
    } else {
      showConfirm(
        'Remover producto',
        `¿Estás seguro de que quieres remover ${item.nombre} del carrito?`,
        () => removeFromCart(item.cartItemId)
      );
    }
  }, [updateCartItemQuantity, removeFromCart]);

  const handleRemoveItem = useCallback((item) => {
    showConfirm(
      'Remover producto',
      `¿Estás seguro de que quieres remover ${item.nombre} del carrito?`,
      () => removeFromCart(item.cartItemId)
    );
  }, [removeFromCart]);

  const handleClearCart = useCallback(() => {
    showConfirm(
      'Vaciar carrito',
      '¿Estás seguro de que quieres vaciar todo el carrito?',
      clearCart
    );
  }, [clearCart]);

  const handleCheckout = useCallback(() => {
    notifyTourInteraction();
    if (cart.length === 0) {
      showAlert('Carrito vacío', 'Agrega productos al carrito antes de continuar');
      return;
    }
    navigation.navigate('Checkout', {
      cart,
      totalCost,
      paymentType,
    });
  }, [cart, totalCost, paymentType, navigation]);

  const styles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerTitle: {
      fontSize: typography.sizes.lg,
      fontWeight: typography.weights.bold,
      color: colors.text.primary,
    },
    listContainer: {
      paddingVertical: spacing.sm,
      paddingBottom: 150,
    },
    emptyList: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    cartItem: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface,
      padding: spacing.sm,
      marginHorizontal: spacing.md,
      marginVertical: spacing.xs,
      borderRadius: borders.radius.lg,
      ...shadows.small,
    },
    itemImage: {
      width: 70,
      height: 70,
      borderRadius: borders.radius.md,
      backgroundColor: colors.background,
    },
    itemInfo: {
      flex: 1,
      marginLeft: spacing.sm,
      justifyContent: 'center',
    },
    preOrderBadge: {
      backgroundColor: colors.primary + '20',
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 4,
      alignSelf: 'flex-start',
      marginBottom: 4,
      borderWidth: 1,
      borderColor: colors.primary + '40',
    },
    preOrderText: {
      fontSize: 10,
      fontWeight: 'bold',
      color: colors.primary,
      textTransform: 'uppercase',
    },
    itemName: {
      fontSize: typography.sizes.md,
      fontWeight: typography.weights.medium,
      color: colors.text.primary,
      marginBottom: spacing.xs,
    },
    itemCategory: {
      fontSize: typography.sizes.sm,
      color: colors.text.light,
      marginBottom: spacing.xs,
    },
    itemPrice: {
      fontSize: typography.sizes.sm,
      color: colors.text.secondary,
    },
    quantityControls: {
      flexDirection: 'row',
      alignItems: 'center',
      marginRight: spacing.sm,
    },
    quantityButton: {
      backgroundColor: colors.error,
      width: 28,
      height: 28,
      borderRadius: borders.radius.sm,
      justifyContent: 'center',
      alignItems: 'center',
    },
    incrementButton: {
      backgroundColor: colors.primary,
    },
    quantityText: {
      fontSize: typography.sizes.md,
      fontWeight: typography.weights.bold,
      color: colors.text.primary,
      marginHorizontal: spacing.sm,
      minWidth: 20,
      textAlign: 'center',
    },
    itemActions: {
      alignItems: 'flex-end',
    },
    subtotalText: {
      fontSize: typography.sizes.md,
      fontWeight: typography.weights.bold,
      color: colors.primary,
      marginBottom: spacing.xs,
    },
    removeButton: {
      padding: spacing.xs,
    },
    separator: {
      height: 1,
      backgroundColor: colors.border,
      marginHorizontal: spacing.md,
    },
    footer: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: colors.surface,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      elevation: 20,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -5 },
      shadowOpacity: 0.2,
      shadowRadius: 10,
      zIndex: 100,
    },
    noteInputContainer: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      backgroundColor: colors.surface,
      marginHorizontal: spacing.md,
      marginBottom: spacing.xs,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: borders.radius.md,
      borderLeftWidth: 3,
      borderLeftColor: colors.primary,
    },
    noteInput: {
      flex: 1,
      fontSize: typography.sizes.sm,
      color: colors.text.primary,
      minHeight: 36,
      textAlignVertical: 'top',
    },
    noteConfirmBtn: {
      backgroundColor: colors.primary,
      width: 34,
      height: 34,
      borderRadius: borders.radius.sm,
      justifyContent: 'center',
      alignItems: 'center',
      marginLeft: 8,
      alignSelf: 'center',
    },
    noteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: 6,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    noteRowActive: {
      borderTopColor: colors.primary + '44',
      backgroundColor: colors.primary + '0D',
    },
    noteRowText: {
      fontSize: 12,
      color: colors.text.light,
    },
    noteRowTextActive: {
      color: colors.primary,
      fontWeight: '500',
    },
    checkoutSection: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    totalContainer: {
      flex: 1,
    },
    totalLabel: {
      fontSize: typography.sizes.md,
      color: colors.text.secondary,
    },
    totalAmount: {
      fontSize: typography.sizes.xl,
      fontWeight: typography.weights.bold,
      color: colors.text.primary,
    },
    checkoutButton: {
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.xl,
      borderRadius: borders.radius.lg,
      ...shadows.medium,
    },
    checkoutButtonText: {
      fontSize: typography.sizes.md,
      fontWeight: typography.weights.bold,
      color: '#FFF',
      marginLeft: spacing.sm,
    },
    emptyStateContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.xl,
    },
    emptyStateTitle: {
      fontSize: typography.sizes.xl,
      fontWeight: typography.weights.bold,
      color: colors.text.primary,
      marginTop: spacing.md,
      marginBottom: spacing.xs,
    },
    emptyStateText: {
      fontSize: typography.sizes.md,
      color: colors.text.secondary,
      textAlign: 'center',
      marginBottom: spacing.xl,
    },
    shopNowButton: {
      backgroundColor: colors.primary,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.xl,
      borderRadius: borders.radius.lg,
      ...shadows.medium,
    },
    shopNowButtonText: {
      fontSize: typography.sizes.md,
      fontWeight: typography.weights.bold,
      color: '#FFF',
    },
  }), [colors, darkMode]);

  const renderItem = useCallback(({ item }) => (
    <CartItem
      item={item}
      isOpen={activeNoteId === (item.cartItemId || String(item.id))}
      colors={colors}
      onToggleNote={handleToggleNote}
      onConfirmNote={handleConfirmNote}
      onClearNote={handleClearNote}
      onIncrement={incrementQuantity}
      onDecrement={decrementQuantity}
      onRemove={handleRemoveItem}
    />
  ), [activeNoteId, colors, handleToggleNote, handleConfirmNote, handleClearNote, incrementQuantity, decrementQuantity, handleRemoveItem]);

  const renderEmptyCart = () => (
    <View style={globalStyles.emptyContainer}>
      <Image 
        source={require('../assets/logo.png')} 
        style={{ width: 120, height: 120, marginBottom: spacing.lg, opacity: 0.6 }} 
        resizeMode="contain" 
      />
      <Text style={globalStyles.emptyText}>Tu carrito está vacío</Text>
      <TouchableOpacity style={globalStyles.primaryButton} onPress={() => navigation.navigate('InicioTab')}>
        <Text style={globalStyles.primaryButtonText}>Ir de compras</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SafeAreaView style={globalStyles.container} edges={['left', 'right', 'bottom']}>
      <CustomHeader 
        showBack={true}
        leftIcon="arrow-left"
        leftAction={() => {
          if (navigation.canGoBack()) {
            navigation.goBack();
          } else {
            navigation.navigate('InicioTab');
          }
        }}
        title={
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <FontAwesome5 name="shopping-cart" size={18} color={colors.text.primary} style={{ marginRight: 8 }} />
            <Text style={styles.headerTitle}>Mi Carrito</Text>
          </View>
        }
        rightIcon={
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <FontAwesome5 name="trash-alt" size={14} color={colors.error} style={{ marginRight: 4 }} />
            <Text style={{ color: colors.error, fontWeight: 'bold' }}>Vaciar</Text>
          </View>
        }
        rightAction={cart.length > 0 ? handleClearCart : null}
      />
      <View style={globalStyles.container}>
        <FlatList
          data={cart}
          renderItem={renderItem}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item, index) => item.cartItemId || item.id?.toString() || `fallback-${index}`}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListEmptyComponent={renderEmptyCart}
          contentContainerStyle={cart.length === 0 ? styles.emptyList : styles.listContainer}
          showsVerticalScrollIndicator={false}
        />

        {cart.length > 0 && (
          <View style={styles.footer}>
            <View style={styles.checkoutSection}>
              <View style={styles.totalContainer}>
                <Text style={styles.totalLabel}>Total:</Text>
                <Text style={styles.totalAmount}>{formatPrice(totalCost)}</Text>
              </View>
              <TouchableOpacity ref={tourCheckoutRef} style={styles.checkoutButton} onPress={handleCheckout} activeOpacity={0.8}>
                <FontAwesome5 name="arrow-right" size={18} color="#FFF" />
                <Text style={styles.checkoutButtonText}>Continuar</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
};

export default CartScreen;