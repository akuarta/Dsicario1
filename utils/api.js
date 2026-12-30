// Barril público: la API de `utils/api` no cambia; la implementación vive por dominios.
// Núcleo compartido: caché, transporte GAS, helpers y mapeos base.
import * as core from './apiCore';
import * as catalog from './services/catalog';
import * as orders from './services/orders';
import * as users from './services/users';
import * as inventory from './services/inventory';
import * as geo from './services/geo';
import * as ratings from './services/ratings';
export { clearAllCache, fetchWholeData, queueOfflineAction, syncOfflineActions, getNextId, formatPrice, getOrderSaveMode, setOrderSaveMode } from './apiCore';
export { mapProductData, fetchProducts, fetchSuggestedProducts, mapSuggestedProductData, voteSuggestion, fetchBusinessInfo, saveBusinessInfo, savePaymentMethod, saveTransferDetail, deleteTransferDetail, uploadVoucherImage, uploadProfileImage, uploadProductImage, saveTransferRecord, verifyTransfer, fetchPendingTransfers, updateProduct, deleteProduct, toggleProductStock, backupProductsToFirestore, backupSingleProductToFirestore, restoreProductsFromFirestore } from './services/catalog';
export { mapOrderData, generateOrderId, updateOrderStatus, processRiderCommission, processInventoryDeduction, respondToOffer, fetchOrderStatus, fetchKitchenOrders, fetchOrders, pickupOrder, fetchRiderOrders, fetchRiderStats, fetchDeliveries, pingRider, setOffline, liquidateRiderCash, fetchTables, updateTableStatus, hardResetTable, deleteOrder, deleteOrdersBatch, archiveTrato, updateDelivery, updateOrderFinalDetails, saveOrderDetail, saveOrder, createDraftOrder, saveWaiterCartItem, fetchOrderDetails } from './services/orders';
export { blacklistUser, fetchAllUsers, fetchUserRoleByEmail, setUserOnlineStatus, setUserAvailability, setUserStaffMode, setUserClientMode, saveUser, deleteUser } from './services/users';
export { fetchAlmacen, updateAlmacenItem, fetchRecetas, saveRecipeIngredient, deleteRecipeIngredient, resolveUsoGroup, sortUsoFifo, itemStockPool, normUsoKey, usoTokens, normalizeCount, buildPhysicalAdjustment, buildCostAttribution, calcProductMargin, minPriceForMargin, resolveMinMarginPct, fifoUnitCostForUso, calcTheoreticalProductCost, fetchInventoryAdjustments, saveInventoryAdjustment } from './services/inventory';
export { geocodeAddress, getRouteDetails, getOptimizedMultiStopRoute, decodePolyline } from './services/geo';
export { submitReview, fetchReviews, submitOrderRating, hasUserRatedOrder, fetchUserRatings, recalculateUserRatings, calculateTrustScore } from './services/ratings';

const api = {
  fetchProducts: catalog.fetchProducts,
  mapProductData: catalog.mapProductData,
  fetchKitchenOrders: orders.fetchKitchenOrders,
  fetchOrders: orders.fetchOrders,
  updateOrderStatus: orders.updateOrderStatus,
  fetchRiderOrders: orders.fetchRiderOrders,
  fetchRiderStats: orders.fetchRiderStats,
  fetchAllUsers: users.fetchAllUsers,
  fetchDeliveries: orders.fetchDeliveries,
  pingRider: orders.pingRider,
  setOffline: orders.setOffline,
  updateDelivery: orders.updateDelivery,
  liquidateRiderCash: orders.liquidateRiderCash,
  fetchTables: orders.fetchTables,
  updateTableStatus: orders.updateTableStatus,
  formatPrice: core.formatPrice,
  fetchUserRoleByEmail: users.fetchUserRoleByEmail,
  fetchReviews: ratings.fetchReviews,
  getRouteDetails: geo.getRouteDetails,
  fetchOrderDetails: orders.fetchOrderDetails,
  saveWaiterCartItem: orders.saveWaiterCartItem,
  createDraftOrder: orders.createDraftOrder,
  respondToOffer: orders.respondToOffer,
  saveOrder: orders.saveOrder,
  deleteUser: users.deleteUser,
  updateProduct: catalog.updateProduct,
  hardResetTable: orders.hardResetTable,
  fetchAlmacen: inventory.fetchAlmacen,
  updateAlmacenItem: inventory.updateAlmacenItem,
  fetchRecetas: inventory.fetchRecetas,
  processInventoryDeduction: orders.processInventoryDeduction,
  backupProductsToFirestore: catalog.backupProductsToFirestore,
  backupSingleProductToFirestore: catalog.backupSingleProductToFirestore,
  restoreProductsFromFirestore: catalog.restoreProductsFromFirestore,
  verifyTransfer: catalog.verifyTransfer,
  fetchPendingTransfers: catalog.fetchPendingTransfers,
  submitOrderRating: ratings.submitOrderRating,
  hasUserRatedOrder: ratings.hasUserRatedOrder,
  fetchUserRatings: ratings.fetchUserRatings,
  recalculateUserRatings: ratings.recalculateUserRatings,
  calculateTrustScore: ratings.calculateTrustScore,
};

export default api;
