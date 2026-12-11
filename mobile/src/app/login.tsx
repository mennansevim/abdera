// Giriş: tek kimlik alanı, rol seçimi yok. Yazılan değer neyse giriş yolu odur:
// e-posta (@ içeren) → personel (`/api/auth/login`, rolü hesap belirler: Öğretmen ya da Yönetici),
// telefon numarası → veli (`/api/guardian/login`). Veli personel seçeneklerini hiç görmez.
// Görünüm "Mobile Login UI Kit"in "Welcome Back" artboard'unun birebir uyarlaması (lisans kullanıcıya ait):
// üstte 68 pt'lik şerit, 24 pt yuvarlatılmış beyaz kart, 32 pt başlık + gri alt satır, iki satırı tek
// çerçevede birleştiren 8 pt köşeli form, sola yaslı "şifremi unuttum", 48 pt mor buton. Kitteki sosyal
// giriş ve "kayıt ol" alanları bilinçli olarak yok: uygulamada karşılıkları yok (hesabı okul açar).
// Algılanan giriş türünü yazı değil kimlik satırının ikonu (telefon / zarf) söyler.
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Message } from '@/components/ui';
import { colors, fonts, loginHeroGradient } from '@/constants/theme';
import { errorText } from '@/lib/api';
import { useBranding } from '@/lib/branding';
import { useSession } from '@/lib/session';

type LoginKind = 'guardian' | 'staff';
type IconName = SymbolViewProps['name'];

// Kitin kendi değerleri (XD artboard'undan okunmuş).
const kit = {
  title: '#121212',
  subtitle: '#888888',
  text: '#262626',
  hint: '#999999',
  border: '#e3e3e3',
  button: '#7d00d0',
  buttonPressed: '#6500a8',
} as const;

/** E-posta → personel, telefon numarası (en az 10 hane) → veli; ikisi de değilse belirsiz. */
function detectLoginKind(value: string): LoginKind | null {
  const text = value.trim();
  if (text.includes('@')) return 'staff';
  if (/^[\d\s()+-]+$/.test(text) && text.replace(/\D/g, '').length >= 10) return 'guardian';
  return null;
}

const ICONS = {
  person: { ios: 'person', android: 'person' },
  phone: { ios: 'phone', android: 'phone' },
  mail: { ios: 'envelope', android: 'mail' },
  lock: { ios: 'lock', android: 'lock' },
  show: { ios: 'eye', android: 'visibility' },
  hide: { ios: 'eye.slash', android: 'visibility_off' },
} satisfies Record<string, IconName>;

function FormRow({ icon, trailing, iconTestID, ...props }: TextInputProps & { icon: IconName; trailing?: React.ReactNode; iconTestID?: string }) {
  return (
    <View style={styles.row}>
      <View testID={iconTestID}>
        <SymbolView name={icon} size={18} tintColor={kit.text} />
      </View>
      <TextInput placeholderTextColor={kit.text} {...props} style={styles.input} />
      {trailing}
    </View>
  );
}

export default function LoginScreen() {
  const { session, signInGuardian, signInStaff } = useSession();
  const brand = useBranding();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const insets = useSafeAreaInsets();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expired = session.status === 'signedOut' && session.expired;
  const kind = detectLoginKind(identifier);

  async function submit() {
    if (pending) return;
    if (!identifier.trim() || !password) {
      setError('Telefon numaranı ya da e-posta adresini ve şifreni yaz.');
      return;
    }
    if (!kind) {
      setError('Veliysen telefon numaranı, öğretmen ya da yöneticiysen e-posta adresini yaz.');
      return;
    }
    setError(null);
    setPending(true);
    try {
      if (kind === 'guardian') await signInGuardian(identifier, password);
      else await signInStaff(identifier, password);
    } catch (err) {
      setError(errorText(err, 'Giriş yapılamadı.'));
    } finally {
      setPending(false);
    }
  }

  function forgotPassword() {
    Alert.alert(
      'Şifremi unuttum',
      kind === 'staff' ? 'Okul yöneticisine haber ver, yeni şifre versin.' : 'Okul yönetiminden yeni şifre isteyebilirsin.',
    );
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.root}
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        // Telefon klavyesinde (phone-pad) kapatma tuşu yok: boş yere dokunmak ya da kaydırmak kapatır.
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        bounces={false}>
        {/* Kitteki üst şerit; gri yer tutucu yerine okulun gece sahnesi geçişi. */}
        <View style={[styles.hero, { height: insets.top + 48 }]} />

        <View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
          <Text style={styles.title} accessibilityRole="header">
            Hoş geldin
          </Text>
          {/* Kitteki alt satır: açıklama cümlesi yerine yalnızca okulun adı. Yüklenirken yer tutar, form kaymaz. */}
          <Text style={styles.subtitle} numberOfLines={1}>
            {brand.loading ? ' ' : brand.name}
          </Text>

          {expired ? (
            <View style={{ marginTop: 24 }}>
              <Message tone="warning" text="Oturumun sona erdi." />
            </View>
          ) : null}

          <View style={styles.form}>
            <FormRow
              icon={kind === 'guardian' ? ICONS.phone : kind === 'staff' ? ICONS.mail : ICONS.person}
              iconTestID={kind ? `login-kind-${kind}` : undefined}
              testID="login-identifier"
              accessibilityLabel="Telefon numarası ya da e-posta"
              placeholder="Telefon ya da e-posta"
              value={identifier}
              onChangeText={(text) => {
                setIdentifier(text);
                setError(null);
              }}
              // Tek alan iki türü de alır: e-posta klavyesinde hem @ hem rakamlar var.
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
            />
            <View style={styles.divider} />
            <FormRow
              icon={ICONS.lock}
              testID="login-password"
              accessibilityLabel="Şifre"
              placeholder="Şifre"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
              trailing={
                <Pressable
                  onPress={() => setShowPassword((v) => !v)}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                  hitSlop={12}>
                  <SymbolView name={showPassword ? ICONS.hide : ICONS.show} size={18} tintColor={kit.hint} />
                </Pressable>
              }
            />
          </View>

          <Pressable onPress={forgotPassword} accessibilityRole="button" hitSlop={8} style={styles.forgot}>
            <Text style={styles.forgotText}>Şifremi unuttum</Text>
          </Pressable>

          {error ? (
            <View style={{ marginTop: 16 }}>
              <Message text={error} testID="login-error" />
            </View>
          ) : null}

          <Pressable
            testID="login-submit"
            accessibilityRole="button"
            accessibilityLabel="Giriş yap"
            accessibilityState={{ busy: pending }}
            onPress={submit}
            style={({ pressed }) => [styles.button, pressed && { backgroundColor: kit.buttonPressed }]}>
            {pending ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Giriş yap</Text>}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  hero: { backgroundColor: colors.ink, backgroundImage: loginHeroGradient },
  sheet: {
    flex: 1,
    marginTop: -24,
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 26,
  },
  title: { fontSize: 32, lineHeight: 42, fontFamily: fonts.bold, color: kit.title },
  subtitle: { fontSize: 14, fontFamily: fonts.medium, color: kit.subtitle, marginTop: 4 },
  form: { marginTop: 36, borderWidth: 1, borderColor: kit.border, borderRadius: 8, backgroundColor: '#fff' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 60, paddingHorizontal: 16 },
  input: { flex: 1, height: '100%', fontSize: 14, fontFamily: fonts.medium, color: kit.text },
  divider: { height: 1, backgroundColor: kit.border, marginHorizontal: 16 },
  forgot: { alignSelf: 'flex-start', marginTop: 14 },
  forgotText: { fontSize: 12, fontFamily: fonts.regular, color: kit.hint },
  button: {
    marginTop: 44,
    height: 48,
    borderRadius: 8,
    backgroundColor: kit.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 14, fontFamily: fonts.semibold, color: '#fff' },
});
