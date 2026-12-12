import React, { useState, useMemo, useEffect } from 'react';
import { 
  View, 
  Text, 
  StyleSheet, 
  ScrollView, 
  TouchableOpacity, 
  TextInput,
  Switch,
  ActivityIndicator,
  Platform,
  StatusBar
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome5 } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../contexts/AuthContext';
import { useUser } from '../contexts/UserContext';
import { useThemeMode } from '../contexts/ThemeContext';
import { useCart } from '../contexts/AppContext';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import { showAlert } from '../utils/showAlert';
import { saveUser, saveBusinessInfo } from '../utils/api';
import { normalizeBusinessSchedule, formatBusinessTime, normalizeBusinessTime, parseBusinessTime } from '../utils/apiCore';
import LocationPickerModal from '../components/LocationPickerModal';

const ConfigPersonalDataScreen = () => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const navigation = useNavigation();
  
  const { user } = useAuth();
  const { username, setUsername, address, setAddress, phone, setPhone, role } = useUser();
  const { businessInfo, updateBusinessInfo } = useCart();
  
  const isAdmin = !!(role && (role.toLowerCase() === 'admin' || role.toLowerCase() === 'owner'));
  
  const [isSaving, setIsSaving] = useState(false);
  const [isMapVisible, setIsMapVisible] = useState(false);
  
  const [tempUser, setTempUser] = useState({
    nombre: '',
    direccion: '',
    telefono: '',
    latitude: '',
    longitude: ''
  });
  const [selectedLocation, setSelectedLocation] = useState(null);
  // Horario del local (codigo avanzado): modos diario / interdiario /
  // lun-vie / fin-semana / personalizado y formato de hora 12/24.
  const [scheduleMode, setScheduleMode] = useState('diario');
  const [timeFormat, setTimeFormat] = useState('24h'); // '24h' | '12h'
  const [horaApertura, setHoraApertura] = useState('');
  const [horaCierre, setHoraCierre] = useState('');
  const [horaAperturaWe, setHoraAperturaWe] = useState('');
  const [horaCierreWe, setHoraCierreWe] = useState('');
  const [customDays, setCustomDays] = useState(() => ({})); // { '0': {enabled, open, close}, ... }

  useEffect(() => {
    if (isAdmin && businessInfo) {
      setTempUser({
        nombre: businessInfo.name || '',
        direccion: businessInfo.address || '',
        telefono: businessInfo.phone || '',
        latitude: businessInfo.location?.latitude || '',
        longitude: businessInfo.location?.longitude || ''
      });
      if (businessInfo.location?.latitude && businessInfo.location?.longitude) {
        setSelectedLocation({
          latitude: parseFloat(businessInfo.location.latitude),
          longitude: parseFloat(businessInfo.location.longitude),
          address: businessInfo.address || ''
        });
      }
      const rawHorario = (businessInfo.horario && typeof businessInfo.horario === 'object') ? businessInfo.horario : {};
      const hNorm = normalizeBusinessSchedule(rawHorario);
      const fmt = hNorm.format;
      const display = (v) => formatBusinessTime(v, fmt);
      const legacySame = !rawHorario.mode || rawHorario.mode === 'same';
      const legacyDays = Array.isArray(hNorm.same?.days) ? hNorm.same.days.map(Number) : [];
      // El formato viejo 'same' con dias concretos (p. ej. miercoles
      // cerrado) se muestra como Personalizado con esos dias activos.
      // Antes se pintaba 'Diario' y al guardar abria los 7 dias.
      const legacyPartial = legacySame && legacyDays.length !== 7;
      const mode = legacyPartial ? 'personalizado' : (hNorm.mode === 'same' ? 'diario' : hNorm.mode);
      setScheduleMode(mode);
      setTimeFormat(fmt);
      setHoraApertura(display(hNorm.same?.open));
      setHoraCierre(display(hNorm.same?.close));
      setHoraAperturaWe(display(hNorm.weekend?.open));
      setHoraCierreWe(display(hNorm.weekend?.close));
      const cd = {};
      for (let d = 0; d <= 6; d++) {
        if (mode === 'interdiario') {
          const on = hNorm.same.days.includes(d);
          cd[String(d)] = { enabled: on, open: display(hNorm.same.open), close: display(hNorm.same.close) };
        } else if (legacyPartial) {
          const on = legacyDays.includes(d);
          cd[String(d)] = { enabled: on, open: on ? display(hNorm.same.open) : '', close: on ? display(hNorm.same.close) : '' };
        } else {
          const blk = hNorm.custom?.[String(d)];
          cd[String(d)] = blk
            ? { enabled: true, open: display(blk.open), close: display(blk.close) }
            : { enabled: false, open: '', close: '' };
        }
      }
      setCustomDays(cd);
    } else {
      setTempUser({
        nombre: username || '',
        direccion: address || '',
        telefono: phone || '',
        latitude: '',
        longitude: ''
      });
    }
  }, [isAdmin, businessInfo, username, address, phone]);

  // Cambiar 12/24 convierte lo ya escrito, sin tocar el servidor.
  const changeTimeFormat = (next) => {
    if (next === timeFormat) return;
    const conv = (v) => formatBusinessTime(v, next);
    setHoraApertura((v) => conv(v));
    setHoraCierre((v) => conv(v));
    setHoraAperturaWe((v) => conv(v));
    setHoraCierreWe((v) => conv(v));
    setCustomDays((prev) => {
      const out = {};
      for (let d = 0; d <= 6; d++) {
        const cd = prev[String(d)] || { enabled: false, open: '', close: '' };
        out[String(d)] = { ...cd, open: conv(cd.open), close: conv(cd.close) };
      }
      return out;
    });
    setTimeFormat(next);
  };

  const savePersonalData = async () => {
    if (!tempUser.nombre.trim()) {
      showAlert('Error', isAdmin ? 'El nombre del local es obligatorio' : 'El nombre es obligatorio');
      return;
    }
    const invalidTime = (v) => parseBusinessTime(v) == null;
    const daysOn = Object.keys(customDays).map(Number).filter((d) => customDays[String(d)]?.enabled);
    if (isAdmin) {
      if (scheduleMode === 'personalizado') {
        if (daysOn.length === 0) {
          showAlert('Error', 'Activa al menos un día en el horario personalizado.');
          return;
        }
        for (const d of daysOn) {
          const cd = customDays[String(d)];
          if (invalidTime(cd?.open) || invalidTime(cd?.close)) {
            showAlert('Error', 'Hora inválida en el horario. Usa HH:MM (24h) o h:mm AM/PM (12h).');
            return;
          }
        }
      } else if (scheduleMode === 'interdiario') {
        if (daysOn.length === 0) {
          showAlert('Error', 'Activa al menos un día en el horario interdiario.');
          return;
        }
        if (invalidTime(horaApertura) || invalidTime(horaCierre)) {
          showAlert('Error', 'Hora inválida en el horario. Usa HH:MM (24h) o h:mm AM/PM (12h).');
          return;
        }
      } else if (scheduleMode === 'fin-semana') {
        if (invalidTime(horaAperturaWe) || invalidTime(horaCierreWe)) {
          showAlert('Error', 'Hora inválida en el horario. Usa HH:MM (24h) o h:mm AM/PM (12h).');
          return;
        }
      } else if (invalidTime(horaApertura) || invalidTime(horaCierre)) {
        showAlert('Error', 'Hora inválida en el horario. Usa HH:MM (24h) o h:mm AM/PM (12h).');
        return;
      }
    }

    setIsSaving(true);
    try {
      if (isAdmin) {
        const baseH = normalizeBusinessSchedule(businessInfo.horario);
        const mainOpen = normalizeBusinessTime(horaApertura, baseH.same?.open || '17:00');
        const mainClose = normalizeBusinessTime(horaCierre, baseH.same?.close || '02:00');
        const weOpen = normalizeBusinessTime(horaAperturaWe, baseH.weekend?.open || '11:00');
        const weClose = normalizeBusinessTime(horaCierreWe, baseH.weekend?.close || '23:00');
        const customNuevo = {};
        for (let d = 0; d <= 6; d++) {
          const cd = customDays[String(d)];
          if (cd?.enabled) {
            customNuevo[String(d)] = {
              open: normalizeBusinessTime(cd.open, mainOpen),
              close: normalizeBusinessTime(cd.close, mainClose),
            };
          }
        }
        const finalDays = scheduleMode === 'interdiario' ? daysOn
          : scheduleMode === 'diario' ? [0, 1, 2, 3, 4, 5, 6]
          : scheduleMode === 'lun-vie' ? [1, 2, 3, 4, 5]
          : scheduleMode === 'fin-semana' ? [0, 6]
          : daysOn;
        const horarioNuevo = {
          mode: scheduleMode,
          format: timeFormat,
          days: finalDays,
          same: { open: mainOpen, close: mainClose, days: finalDays },
          weekdays: { open: mainOpen, close: mainClose },
          weekend: { open: weOpen, close: weClose },
          // Al cambiar de modo no se pierden los dias ya configurados.
          custom: scheduleMode === 'personalizado' ? customNuevo : (baseH.custom || {}),
        };
        const payload = {
          ...businessInfo,
          name: tempUser.nombre,
          address: tempUser.direccion,
          phone: tempUser.telefono,
          location: (tempUser.latitude && tempUser.longitude) ? {
            latitude: tempUser.latitude,
            longitude: tempUser.longitude
          } : businessInfo.location,
          // El horario es la unica fuente para abrir. Se limpia el
          // override inventado; "closed" sigue siendo el cierre manual
          // de Gestion (emergencia), no un "forzar cerrado" del horario.
          aperturaManual: false,
          closed: businessInfo.closed,
          horario: horarioNuevo
        };

        const result = await saveBusinessInfo(payload);
        if (result && result.success) {
          updateBusinessInfo(payload);
          showAlert('Éxito', 'Información del local actualizada correctamente.');
          navigation.goBack();
        } else {
          throw new Error('Error al guardar en el servidor');
        }
      } else {
        const payload = {
          id: user?.uid,
          username: tempUser.nombre,
          email: user?.email,
          direccion: tempUser.direccion,
          telefono: tempUser.telefono,
          role: role
        };

        const result = await saveUser(payload);
        
        if (result && result.success) {
          setUsername(tempUser.nombre);
          setAddress(tempUser.direccion);
          setPhone(tempUser.telefono);
          showAlert('Éxito', 'Datos actualizados correctamente.');
          navigation.goBack();
        } else {
          throw new Error('Error al guardar el perfil');
        }
      }
    } catch (error) {
      console.error(error);
      showAlert('Error', 'No se pudieron guardar los datos.');
    } finally {
      setIsSaving(false);
    }
  };

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row', alignItems: 'center', padding: spacing.xl,
      paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 0) + spacing.xl : spacing.xl,
      backgroundColor: colors.primary, borderBottomLeftRadius: 30, borderBottomRightRadius: 30,
      ...shadows.medium, marginBottom: spacing.lg,
    },
    backBtn: { padding: 10, marginRight: spacing.md },
    headerTitle: { fontSize: typography.sizes.xl, fontWeight: typography.weights.bold, color: '#FFFFFF' },
    content: { padding: spacing.lg },
    label: { color: colors.text.secondary, marginBottom: 5, fontSize: typography.sizes.md },
    input: {
      backgroundColor: colors.surface, padding: spacing.md, borderRadius: borders.radius.md,
      color: colors.text.primary, borderWidth: 1, borderColor: colors.border, minHeight: 50, width: '100%'
    },
    inputGroup: { marginBottom: spacing.lg },
    saveBtn: {
      backgroundColor: colors.primary, padding: spacing.md, borderRadius: borders.radius.md,
      alignItems: 'center', marginTop: spacing.xl
    },
    saveBtnText: { color: '#FFF', fontWeight: 'bold', fontSize: typography.sizes.lg }
  }), [colors]);

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <FontAwesome5 name="arrow-left" size={20} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{isAdmin ? 'Información del Local' : 'Datos Personales'}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.inputGroup}>
          <Text style={styles.label}>{isAdmin ? 'Nombre del Negocio' : 'Nombre Completo'}</Text>
          <TextInput
            style={styles.input}
            value={tempUser.nombre}
            onChangeText={(text) => setTempUser(prev => ({ ...prev, nombre: text }))}
            placeholder={isAdmin ? "Nombre del Local" : "Tu nombre"}
            placeholderTextColor={colors.text.light}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={styles.label}>Teléfono</Text>
          <TextInput
            style={styles.input}
            value={String(tempUser.telefono || '')}
            onChangeText={(text) => setTempUser(prev => ({ ...prev, telefono: text }))}
            placeholder="809-000-0000"
            placeholderTextColor={colors.text.light}
            keyboardType="phone-pad"
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={styles.label}>{isAdmin ? 'Dirección del Local' : 'Dirección de Envío'}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
            <TextInput
              style={[styles.input, { height: 80, textAlignVertical: 'top', flex: 1, marginRight: 10 }]}
              value={tempUser.direccion}
              onChangeText={(text) => setTempUser(prev => ({ ...prev, direccion: text }))}
              placeholder={isAdmin ? "Dirección física..." : "Calle, Número, Sector..."}
              placeholderTextColor={colors.text.light}
              multiline
            />
            <TouchableOpacity 
              style={{ 
                backgroundColor: colors.primary, padding: 15, borderRadius: borders.radius.md, 
                justifyContent: 'center', alignItems: 'center', height: 80, width: 60
              }}
              onPress={() => setIsMapVisible(true)}
            >
              <FontAwesome5 name="map-marker-alt" size={24} color="#FFF" />
            </TouchableOpacity>
          </View>
        </View>

        {isAdmin && (
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Horario del local</Text>
            <Text style={{ color: colors.text.secondary, fontSize: 12, marginBottom: 8 }}>
              Elige el tipo de horario. Si el cierre pasa de las 12:00 AM, ese tramo cuenta para el día siguiente.
            </Text>

            <Text style={styles.label}>Formato de hora</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              {[
                { key: '12h', label: (businessInfo?.texts?.hora12 || '12 horas (AM/PM)') },
                { key: '24h', label: (businessInfo?.texts?.hora24 || '24 horas') },
              ].map(opt => (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => changeTimeFormat(opt.key)}
                  style={{
                    paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10,
                    backgroundColor: timeFormat === opt.key ? colors.primary : colors.surface,
                    borderWidth: 1, borderColor: timeFormat === opt.key ? colors.primary : colors.border,
                  }}
                >
                  <Text style={{ color: timeFormat === opt.key ? '#FFF' : colors.text.primary, fontWeight: '700', fontSize: 12 }} numberOfLines={1}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.label, { marginTop: 14 }]}>Tipo de horario</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              {[
                { key: 'diario', label: (businessInfo?.texts?.schedDiario || 'Diario') },
                { key: 'interdiario', label: (businessInfo?.texts?.schedInterdiario || 'Interdiario') },
                { key: 'lun-vie', label: (businessInfo?.texts?.schedLunVie || 'Lunes a viernes') },
                { key: 'fin-semana', label: (businessInfo?.texts?.schedFinSemana || 'Fin de semana') },
                { key: 'personalizado', label: (businessInfo?.texts?.schedPersonalizado || 'Personalizado') },
              ].map(opt => (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => setScheduleMode(opt.key)}
                  style={{
                    paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10,
                    backgroundColor: scheduleMode === opt.key ? colors.primary : colors.surface,
                    borderWidth: 1, borderColor: scheduleMode === opt.key ? colors.primary : colors.border,
                  }}
                >
                  <Text style={{ color: scheduleMode === opt.key ? '#FFF' : colors.text.primary, fontWeight: '700', fontSize: 12 }} numberOfLines={1}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {scheduleMode === 'fin-semana' ? (
              <>
                <Text style={styles.label}>Horario de sábado y domingo</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
                  <TextInput style={[styles.input, { flex: 1 }]} value={horaAperturaWe}
                    onChangeText={setHoraAperturaWe}
                    placeholder={timeFormat === '12h' ? 'h:mm AM/PM' : 'HH:MM'} placeholderTextColor={colors.text.light} />
                  <TextInput style={[styles.input, { flex: 1 }]} value={horaCierreWe}
                    onChangeText={setHoraCierreWe}
                    placeholder={timeFormat === '12h' ? 'h:mm AM/PM' : 'HH:MM'} placeholderTextColor={colors.text.light} />
                </View>
              </>
            ) : scheduleMode === 'personalizado' ? (
              <View style={{ marginBottom: 10 }}>
                <Text style={{ color: colors.text.secondary, fontSize: 12, marginBottom: 8 }}>
                  Activa cada día y ponle su abre/cierra. Si pasa de las 12:00 AM, ese tramo cuenta para el día siguiente.
                </Text>
                {['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map((dia, idx) => {
                  const cd = customDays[String(idx)] || { enabled: false, open: '', close: '' };
                  return (
                    <View key={dia} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <Switch value={!!cd.enabled}
                        onValueChange={(v) => setCustomDays(prev => ({ ...prev, [String(idx)]: { ...cd, enabled: v } }))}
                        trackColor={{ false: '#767577', true: colors.primary + '80' }} thumbColor={cd.enabled ? colors.primary : '#f4f3f4'} />
                      <Text style={{ width: 36, color: colors.text.primary, fontWeight: '700', fontSize: 13 }}>{dia}</Text>
                      <TextInput style={[styles.input, { flex: 1, opacity: cd.enabled ? 1 : 0.4 }]} value={cd.open}
                        onChangeText={(t) => setCustomDays(prev => ({ ...prev, [String(idx)]: { ...cd, open: t } }))}
                        placeholder={timeFormat === '12h' ? 'h:mm AM/PM' : 'HH:MM'} placeholderTextColor={colors.text.light} editable={!!cd.enabled} />
                      <TextInput style={[styles.input, { flex: 1, opacity: cd.enabled ? 1 : 0.4 }]} value={cd.close}
                        onChangeText={(t) => setCustomDays(prev => ({ ...prev, [String(idx)]: { ...cd, close: t } }))}
                        placeholder={timeFormat === '12h' ? 'h:mm AM/PM' : 'HH:MM'} placeholderTextColor={colors.text.light} editable={!!cd.enabled} />
                    </View>
                  );
                })}
              </View>
            ) : (
              <>
                <Text style={styles.label}>
                  {scheduleMode === 'lun-vie' ? 'Horario de lunes a viernes'
                    : scheduleMode === 'interdiario' ? 'Horario de los días que abren'
                    : 'Horario diario'}
                </Text>
                <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
                  <TextInput style={[styles.input, { flex: 1 }]} value={horaApertura}
                    onChangeText={setHoraApertura}
                    placeholder={timeFormat === '12h' ? 'h:mm AM/PM' : 'HH:MM'} placeholderTextColor={colors.text.light} />
                  <TextInput style={[styles.input, { flex: 1 }]} value={horaCierre}
                    onChangeText={setHoraCierre}
                    placeholder={timeFormat === '12h' ? 'h:mm AM/PM' : 'HH:MM'} placeholderTextColor={colors.text.light} />
                </View>
              </>
            )}

            {scheduleMode === 'interdiario' && (
              <View style={{ marginBottom: 10 }}>
                <Text style={{ color: colors.text.secondary, fontSize: 12, marginBottom: 8 }}>
                  Activa los días que abre (interdiario).
                </Text>
                {['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map((dia, idx) => {
                  const cd = customDays[String(idx)] || { enabled: false, open: '', close: '' };
                  return (
                    <View key={dia} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <Switch value={!!cd.enabled}
                        onValueChange={(v) => setCustomDays(prev => ({ ...prev, [String(idx)]: { ...cd, enabled: v } }))}
                        trackColor={{ false: '#767577', true: colors.primary + '80' }} thumbColor={cd.enabled ? colors.primary : '#f4f3f4'} />
                      <Text style={{ color: colors.text.primary, fontWeight: '700', fontSize: 13 }}>{dia}</Text>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}

        {!isAdmin && role?.toLowerCase() === 'cliente' && (
          <TouchableOpacity
            style={[styles.saveBtn, { backgroundColor: '#22C55E', marginBottom: 12 }]}
            onPress={() => navigation.navigate('Únete')}
          >
            <Text style={styles.saveBtnText}>Únete al equipo</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity 
          style={[styles.saveBtn, { opacity: isSaving ? 0.7 : 1 }]} 
          onPress={savePersonalData}
          disabled={isSaving}
        >
          {isSaving ? (
            <ActivityIndicator color="#FFF" size="small" />
          ) : (
            <Text style={styles.saveBtnText}>Guardar Cambios</Text>
          )}
        </TouchableOpacity>
      </ScrollView>

      <LocationPickerModal
        visible={isMapVisible}
        onClose={() => setIsMapVisible(false)}
        onLocationSelected={(loc) => {
          setIsMapVisible(false);
          setSelectedLocation(loc);
          setTempUser(prev => ({
            ...prev,
            direccion: loc.address,
            latitude: loc.latitude.toString(),
            longitude: loc.longitude.toString()
          }));
          showAlert('Ubicación obtenida', 'Recuerda pulsar "Guardar Cambios" para aplicar esta nueva ubicación.');
        }}
        initialLocation={selectedLocation}
      />
    </SafeAreaView>
  );
};

export default ConfigPersonalDataScreen;
