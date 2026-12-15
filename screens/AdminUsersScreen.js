import { showAlert } from '../utils/showAlert';
import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Modal,
  ActivityIndicator,
  Alert,
  Platform,
  StatusBar,
  Switch
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import GlassPanel from '../components/GlassPanel';
import { fetchAllUsers, saveUser } from '../utils/api';
import { useDataSync, useCart } from '../contexts/AppContext';
import { useUser } from '../contexts/UserContext';
import AccessDeniedScreen from '../components/AccessDeniedScreen';

const AdminUsersScreen = ({ navigation }) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const { role } = useUser();
  const isAdmin = role?.toLowerCase() === 'admin' || role?.toLowerCase() === 'owner';

  // El gate de rol va DESPUES de todos los hooks: `role` se resuelve de forma
  // asincrona, y un return temprano hace que el numero de hooks cambie entre
  // renders -> "Rendered more hooks than during the previous render" (pantalla en blanco).
  const { users, isSyncing, syncAllData, setUsers } = useDataSync();
  const { businessInfo } = useCart() || {};
  const txt = businessInfo?.texts || {};
  const [searchText, setSearchText] = useState('');
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [isSaving, setIsSaving] = useState(false);

  // Form State
  const [userName, setUserName] = useState('');
  const [userId, setUserId] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [comisionActiva, setComisionActiva] = useState(false);
  const [comisionPct, setComisionPct] = useState('');

  const toBool = (v) => v === true || ['true', 'si', 'sí', '1', 'yes'].includes(String(v ?? '').toLowerCase().trim());

  // La comisión/incentivo aplica al personal, no a clientes.
  const isStaffRole = (u) => {
    const r = String(u?.UserType || u?.Rol || u?.role || u?.usertype || '').toLowerCase();
    return ['admin', 'owner', 'dueño', 'cocina', 'cosina', 'cocinero', 'mesero', 'delivery', 'repartidor', 'rider'].some((k) => r.includes(k));
  };

  const filteredUsers = useMemo(() => {
    if (!searchText) return users;
    const search = searchText.toLowerCase();
    return users.filter(u => 
      (u.NombreUser || '').toLowerCase().includes(search) || 
      (u.EmailUser || '').toLowerCase().includes(search) ||
      (u.ID_User || '').toLowerCase().includes(search)
    );
  }, [users, searchText]);

  const handleEdit = (user) => {
    setEditingUser(user);
    setUserName(user.NombreUser || '');
    setUserId(user.ID_User || '');
    setUserEmail(user.EmailUser || '');
    const activa = toBool(user['Comision_Activa'] ?? user.comision_activa);
    const pctVal = user['Comision_Porcentaje'] ?? user.comision_porcentaje;
    setComisionActiva(activa);
    setComisionPct(pctVal === '' || pctVal == null ? '' : String(pctVal));
    setIsModalVisible(true);
  };

  const handleSave = async () => {
    if (!userName || !userId) {
      showAlert('Error', 'ID y Nombre son obligatorios');
      return;
    }

    const staffEditing = isStaffRole(editingUser);
    const pctNum = comisionPct === '' ? 0 : parseFloat(String(comisionPct).replace(',', '.'));
    if (staffEditing && comisionActiva && (!Number.isFinite(pctNum) || pctNum <= 0 || pctNum > 100)) {
      showAlert('Error', txt.commissionInvalid || 'El porcentaje de comisión debe estar entre 1 y 100.');
      return;
    }

    setIsSaving(true);
    try {
      const updatedUser = {
        ...editingUser,
        NombreUser: userName,
        ID_User: userId,
        EmailUser: userEmail
      };
      // Switch + % por empleado: se guardan como datos del servidor (R9).
      if (staffEditing) {
        updatedUser['Comision_Activa'] = comisionActiva;
        updatedUser['Comision_Porcentaje'] = Number.isFinite(pctNum) ? pctNum : 0;
      }

      await saveUser(updatedUser);
      
      // Update local state
      setUsers(prev => prev.map(u => u.ID_User === editingUser.ID_User ? updatedUser : u));
      
      showAlert('Éxito', 'Usuario actualizado correctamente');
      setIsModalVisible(false);
      syncAllData();
    } catch (error) {
      showAlert('Error', 'No se pudo actualizar el usuario');
    } finally {
      setIsSaving(false);
    }
  };

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: spacing.md,
      paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 0) + spacing.md : spacing.md,
      justifyContent: 'space-between',
    },
    headerTitle: { color: '#FFF', fontSize: 18, fontWeight: 'bold' },
    backBtn: { padding: 5 },
    searchContainer: {
      padding: spacing.md,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 15,
      height: 50,
      borderRadius: 15,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    searchInput: {
      flex: 1,
      marginLeft: 10,
      fontSize: 16,
      color: colors.text.primary,
    },
    list: { paddingHorizontal: spacing.md, paddingBottom: 20 },
    userCard: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: spacing.md,
      borderRadius: 20,
      marginBottom: spacing.md,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.small,
    },
    userAvatar: {
      width: 50,
      height: 50,
      borderRadius: 25,
      backgroundColor: colors.primary + '20',
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 15,
    },
    userInfo: { flex: 1 },
    userName: { fontSize: 16, fontWeight: 'bold', color: colors.text.primary },
    userId: { fontSize: 12, color: colors.text.secondary, marginTop: 2 },
    userEmail: { fontSize: 12, color: colors.primary, marginTop: 2 },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'center',
      padding: spacing.xl,
    },
    modalContent: {
      padding: spacing.xl,
      borderRadius: 30,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    modalTitle: { 
      fontSize: 22, 
      fontWeight: 'bold', 
      marginBottom: 25, 
      textAlign: 'center',
      color: colors.text.primary 
    },
    inputLabel: {
      fontSize: 12,
      fontWeight: 'bold',
      color: colors.text.secondary,
      marginBottom: 8,
      marginLeft: 5,
    },
    inputField: {
      height: 55,
      borderRadius: 15,
      paddingHorizontal: 15,
      marginBottom: 20,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.background,
      color: colors.text.primary,
    },
    commissionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 12,
    },
    commissionTextWrap: { flex: 1, paddingRight: 12 },
    commissionHint: { fontSize: 12, color: colors.text.secondary },
    modalActions: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 10,
    },
    modalBtn: {
      flex: 0.48,
      height: 55,
      borderRadius: 15,
      justifyContent: 'center',
      alignItems: 'center',
    },
    btnText: { fontWeight: 'bold', fontSize: 16 }
  }), [colors]);

  const renderUser = ({ item }) => (
    <TouchableOpacity onPress={() => handleEdit(item)}>
      <GlassPanel intensity={10} style={styles.userCard}>
        <View style={styles.userAvatar}>
          <FontAwesome5 name="user" size={20} color={colors.primary} />
        </View>
        <View style={styles.userInfo}>
          <Text style={styles.userName}>{item.NombreUser || 'Sin Nombre'}</Text>
          <Text style={styles.userId}>ID: {item.ID_User}</Text>
          <Text style={styles.userEmail}>{item.EmailUser || 'Sin Email'}</Text>
          {toBool(item['Comision_Activa'] ?? item.comision_activa) ? (
            <Text style={{ fontSize: 11, color: colors.primary, marginTop: 2, fontWeight: 'bold' }}>
              {`${txt.commissionLabel || 'Comisión'}: ${item['Comision_Porcentaje'] ?? item.comision_porcentaje ?? 0}%`}
            </Text>
          ) : null}
        </View>
        <FontAwesome5 name="edit" size={14} color={colors.text.secondary} />
      </GlassPanel>
    </TouchableOpacity>
  );

  if (!isAdmin) return <AccessDeniedScreen navigation={navigation} />;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['left', 'right', 'bottom']}>
      <View style={[styles.header, { backgroundColor: colors.primary }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <FontAwesome5 name="arrow-left" size={20} color="#FFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Gestión de Usuarios</Text>
        <TouchableOpacity onPress={syncAllData}>
          <FontAwesome5 name="sync" size={18} color="#FFF" />
        </TouchableOpacity>
      </View>

      <View style={styles.searchContainer}>
        <View style={styles.searchBar}>
          <FontAwesome5 name="search" size={16} color={colors.primary} />
          <TextInput
            placeholder="Buscar por ID, nombre o email..."
            placeholderTextColor="#999"
            style={styles.searchInput}
            value={searchText}
            onChangeText={setSearchText}
          />
        </View>
      </View>

      <FlatList
        data={filteredUsers}
        renderItem={renderUser}
        keyExtractor={item => item.ID_User}
        contentContainerStyle={styles.list}
        refreshing={isSyncing}
        onRefresh={syncAllData}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', marginTop: 50 }}>
            <FontAwesome5 name="users-slash" size={50} color={colors.border} />
            <Text style={{ marginTop: 15, color: colors.text.secondary }}>No se encontraron usuarios</Text>
          </View>
        }
      />

      <Modal visible={isModalVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <GlassPanel intensity={40} style={styles.modalContent}>
            <Text style={styles.modalTitle}>Editar Usuario</Text>
            
            <Text style={styles.inputLabel}>ID DE USUARIO (ID_User)</Text>
            <TextInput
              style={[styles.inputField, { opacity: 0.6 }]}
              value={userId}
              editable={false}
            />

            <Text style={styles.inputLabel}>NOMBRE COMPLETO (NombreUser)</Text>
            <TextInput
              style={styles.inputField}
              value={userName}
              onChangeText={setUserName}
              placeholder="Ej. Juan Pérez"
              placeholderTextColor="#999"
            />

            <Text style={styles.inputLabel}>CORREO ELECTRÓNICO (EmailUser)</Text>
            <TextInput
              style={styles.inputField}
              value={userEmail}
              onChangeText={setUserEmail}
              placeholder="correo@ejemplo.com"
              placeholderTextColor="#999"
              autoCapitalize="none"
              keyboardType="email-address"
            />

            {isStaffRole(editingUser) ? (
              <>
                <View style={styles.commissionRow}>
                  <View style={styles.commissionTextWrap}>
                    <Text style={styles.inputLabel}>{txt.commissionLabel || 'INCENTIVO / COMISIÓN'}</Text>
                    <Text style={styles.commissionHint}>
                      {txt.commissionHint || 'Actívalo y define el % que gana por su trabajo.'}
                    </Text>
                  </View>
                  <Switch
                    value={comisionActiva}
                    onValueChange={setComisionActiva}
                    trackColor={{ false: colors.border, true: colors.primary + '80' }}
                    thumbColor={comisionActiva ? colors.primary : '#F4F3F4'}
                  />
                </View>

                <Text style={styles.inputLabel}>{txt.commissionPercent || 'PORCENTAJE (%)'}</Text>
                <TextInput
                  style={[styles.inputField, !comisionActiva && { opacity: 0.5 }]}
                  value={comisionPct}
                  onChangeText={setComisionPct}
                  editable={comisionActiva}
                  keyboardType="numeric"
                  placeholder="Ej. 5"
                  placeholderTextColor="#999"
                />
              </>
            ) : null}

            <View style={styles.modalActions}>
              <TouchableOpacity 
                style={[styles.modalBtn, { backgroundColor: colors.border }]}
                onPress={() => setIsModalVisible(false)}
              >
                <Text style={[styles.btnText, { color: colors.text.primary }]}>Cerrar</Text>
              </TouchableOpacity>
              
              <TouchableOpacity 
                style={[styles.modalBtn, { backgroundColor: colors.primary }]}
                onPress={handleSave}
                disabled={isSaving}
              >
                {isSaving ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={[styles.btnText, { color: '#FFF' }]}>Guardar</Text>
                )}
              </TouchableOpacity>
            </View>
          </GlassPanel>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

export default AdminUsersScreen;
