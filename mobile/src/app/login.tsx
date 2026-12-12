// Giriş: tek kimlik alanı, rol seçimi yok (docs/10-decisions.md AT3). Yazılan değer neyse giriş yolu odur:
// e-posta (@ içeren) → personel (`/api/auth/login`, rolü hesap belirler: Öğretmen ya da Yönetici),
// telefon numarası → veli (`/api/guardian/login`). Veli personel seçeneklerini hiç görmez.
// Şifresini bilmeyen veli "Şifremi unuttum"a basınca WhatsApp'tan tek kullanımlık kod gelir (AU);
// şifre alanı kod alanına döner ve veli kodla girer (`/api/guardian/otp/*`).
//
// Görünüm: koyu çivit zemin üzerinde degrade üçgenler (assets/images/login-bg.jpg), ortada buzlu cam
// kart, beyaz hap alanlar, mavi hap buton. Yalnızca giriş bu görünümde; uygulamanın içi açık temada kalır.
// Buzlu cam için ek paket yok: kartın içinde aynı zemin görseli bulanık çizilir ve kartın ekrandaki
// konumuna göre kaydırılır, böylece arkadaki üçgenlerle hizalı durur.
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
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
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BrandLogo } from '@/components/brand-logo';
import { fonts } from '@/constants/theme';
import { errorText } from '@/lib/api';
import { useBranding } from '@/lib/branding';
import { useSession } from '@/lib/session';

type LoginKind = 'guardian' | 'staff';
type IconName = SymbolViewProps['name'];

const BACKGROUND = require('@/assets/images/login-bg.jpg');

const look = {
  ink: '#1b1446',
  fieldIcon: '#6f6a92',
  placeholder: '#8d88ad',
  faint: 'rgba(255,255,255,0.72)',
  glass: 'rgba(255,255,255,0.10)',
  glassBorder: 'rgba(255,255,255,0.22)',
  button: 'linear-gradient(90deg, #3f86ff 0%, #3a5cff 100%)',
  buttonPressed: 'linear-gradient(90deg, #336fe0 0%, #2f4ad8 100%)',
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

function PillField({ icon, trailing, iconTestID, ...props }: TextInputProps & { icon: IconName; trailing?: React.ReactNode; iconTestID?: string }) {
  return (
    <View style={styles.field}>
      <View testID={iconTestID}>
        <SymbolView name={icon} size={17} tintColor={look.fieldIcon} />
      </View>
      <TextInput placeholderTextColor={look.placeholder} keyboardAppearance="dark" {...props} style={styles.input} />
      {trailing}
    </View>
  );
}

function Notice({ text, testID, tone = 'error' }: { text: string; testID?: string; tone?: 'error' | 'info' }) {
  return (
    <View testID={testID} style={[styles.notice, tone === 'info' && styles.noticeInfo]} accessibilityRole="alert">
      <Text style={styles.noticeText}>{text}</Text>
    </View>
  );
}

export default function LoginScreen() {
  const { session, signInGuardian, signInStaff, requestGuardianCode, signInGuardianWithCode } = useSession();
  const brand = useBranding();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // Kodla giriş: kod istendiği andaki numara. Numara değişirse şifreli girişe dönülür.
  const [codePhone, setCodePhone] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kartın kaydırma içeriğindeki konumu ve kaydırma miktarı: bulanık zemin bunlarla hizalanır.
  const [card, setCard] = useState({ x: 0, y: 0 });
  const [scrollY, setScrollY] = useState(0);

  const expired = session.status === 'signedOut' && session.expired;
  const kind = detectLoginKind(identifier);

  const codeMode = codePhone !== null;

  async function submit() {
    if (pending) return;
    if (codeMode) return submitCode();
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

  async function submitCode() {
    if (code.length !== 6) {
      setError('WhatsApp\'tan gelen 6 haneli kodu yaz.');
      return;
    }
    setError(null);
    setPending(true);
    try {
      await signInGuardianWithCode(codePhone!, code);
    } catch (err) {
      setError(errorText(err, 'Giriş yapılamadı.'));
    } finally {
      setPending(false);
    }
  }

  async function sendCode() {
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      await requestGuardianCode(identifier);
      setCodePhone(identifier);
      setCode('');
      setInfo('Numaran kayıtlıysa WhatsApp\'tan 6 haneli bir kod gelecek. Kod 5 dakika geçerli.');
    } catch (err) {
      setError(errorText(err, 'Kod gönderilemedi.'));
    } finally {
      setPending(false);
    }
  }

  function leaveCodeMode() {
    setCodePhone(null);
    setCode('');
    setInfo(null);
    setError(null);
  }

  function forgotPassword() {
    if (kind === 'staff') {
      Alert.alert('Şifremi unuttum', 'Okul yöneticisine haber ver, yeni şifre versin.');
      return;
    }
    if (kind !== 'guardian') {
      Alert.alert('Şifremi unuttum', 'Önce okula kayıtlı telefon numaranı yaz; WhatsApp\'tan giriş kodu gönderelim.');
      return;
    }
    void sendCode();
  }

  const backdrop = { width: screen.width, height: screen.height };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Image source={BACKGROUND} style={[styles.backdrop, backdrop]} contentFit="cover" pointerEvents="none" accessible={false} />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          // Telefon klavyesinde (phone-pad) kapatma tuşu yok: boş yere dokunmak ya da kaydırmak kapatır.
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          bounces={false}
          scrollEventThrottle={16}
          onScroll={(e) => setScrollY(e.nativeEvent.contentOffset.y)}>
          <View style={styles.card} onLayout={(e) => setCard({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y })}>
            <Image
              source={BACKGROUND}
              blurRadius={28}
              contentFit="cover"
              style={[styles.backdrop, backdrop, { left: -card.x, top: -(card.y - scrollY) }]}
            />
            <View style={styles.cardTint} />

            <View style={styles.cardBody}>
              <View style={styles.logo} accessibilityLabel={brand.loading ? undefined : brand.name}>
                {brand.loading ? null : <BrandLogo brand={brand} size={64} radius={32} />}
              </View>
              {/* Başlık okulun sistemde kayıtlı adıdır (sunucudan, yoksa derlemedeki ad). Yüklenirken yer tutar,
                  form kaymaz; uzun ad iki satıra kırılır, daha uzunsa küçülür. */}
              <Text testID="login-title" style={styles.title} accessibilityRole="header" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7}>
                {brand.loading ? ' ' : brand.name}
              </Text>

              {expired ? <Notice text="Oturumun sona erdi. Tekrar giriş yap." /> : null}

              <View style={styles.fields}>
                <PillField
                  icon={kind === 'guardian' ? ICONS.phone : kind === 'staff' ? ICONS.mail : ICONS.person}
                  iconTestID={kind ? `login-kind-${kind}` : undefined}
                  testID="login-identifier"
                  accessibilityLabel="Telefon numarası ya da e-posta"
                  placeholder="Telefon ya da e-posta"
                  value={identifier}
                  onChangeText={(text) => {
                    setIdentifier(text);
                    setError(null);
                    if (codeMode) leaveCodeMode();
                  }}
                  // Tek alan iki türü de alır: e-posta klavyesinde hem @ hem rakamlar var.
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  textContentType="username"
                />
                {codeMode ? (
                  <PillField
                    icon={ICONS.lock}
                    testID="login-code"
                    accessibilityLabel="WhatsApp giriş kodu"
                    placeholder="6 haneli kod"
                    value={code}
                    onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 6))}
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    returnKeyType="go"
                    onSubmitEditing={submit}
                    autoFocus
                  />
                ) : (
                  <PillField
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
                        <SymbolView name={showPassword ? ICONS.hide : ICONS.show} size={17} tintColor={look.fieldIcon} />
                      </Pressable>
                    }
                  />
                )}
              </View>

              {info && !error ? <Notice text={info} testID="login-info" tone="info" /> : null}
              {error ? <Notice text={error} testID="login-error" /> : null}

              <Pressable
                testID="login-submit"
                accessibilityRole="button"
                accessibilityLabel="Giriş yap"
                accessibilityState={{ busy: pending }}
                onPress={submit}
                style={({ pressed }) => [styles.button, pressed && { backgroundImage: look.buttonPressed }]}>
                {pending ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Giriş yap</Text>}
              </Pressable>

              {codeMode ? (
                <>
                  <Pressable testID="login-resend-code" onPress={sendCode} accessibilityRole="button" hitSlop={8} style={[styles.forgot, { marginTop: 22 }]}>
                    <Text style={styles.forgotText}>Kodu yeniden gönder</Text>
                  </Pressable>
                  <Pressable testID="login-use-password" onPress={leaveCodeMode} accessibilityRole="button" hitSlop={8} style={styles.forgot}>
                    <Text style={styles.forgotText}>Şifreyle gir</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Text style={styles.help}>Giriş yaparken sorun mu yaşıyorsun?</Text>
                  <Pressable testID="login-forgot" onPress={forgotPassword} accessibilityRole="button" hitSlop={8} style={styles.forgot}>
                    <Text style={styles.forgotText}>{kind === 'guardian' ? 'Şifremi unuttum · WhatsApp ile kod al' : 'Şifremi unuttum'}</Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#1a0f6b' },
  backdrop: { position: 'absolute', left: 0, top: 0 },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22 },
  card: {
    borderRadius: 28,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: look.glassBorder,
    boxShadow: '0 20px 50px rgba(8, 4, 40, 0.45)',
  },
  cardTint: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: look.glass },
  cardBody: { paddingHorizontal: 22, paddingTop: 28, paddingBottom: 26, alignItems: 'center' },
  logo: { width: 64, height: 64, marginBottom: 14 },
  title: { fontSize: 28, lineHeight: 36, fontFamily: fonts.bold, color: '#fff', letterSpacing: -0.3, textAlign: 'center' },
  fields: { alignSelf: 'stretch', gap: 12, marginTop: 26 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 50,
    paddingHorizontal: 18,
    borderRadius: 25,
    backgroundColor: '#fff',
  },
  input: { flex: 1, height: '100%', fontSize: 14, fontFamily: fonts.medium, color: look.ink },
  notice: {
    alignSelf: 'stretch',
    marginTop: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 82, 140, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(255, 140, 180, 0.45)',
  },
  noticeInfo: { backgroundColor: 'rgba(80, 140, 255, 0.22)', borderColor: 'rgba(140, 180, 255, 0.45)' },
  noticeText: { fontSize: 13, lineHeight: 19, fontFamily: fonts.medium, color: '#fff' },
  button: {
    alignSelf: 'stretch',
    marginTop: 20,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#3a6bff',
    backgroundImage: look.button,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 8px 20px rgba(40, 80, 255, 0.35)',
  },
  buttonText: { fontSize: 15, fontFamily: fonts.semibold, color: '#fff' },
  help: { fontSize: 13, fontFamily: fonts.regular, color: look.faint, marginTop: 22, textAlign: 'center' },
  forgot: { marginTop: 4, paddingVertical: 2 },
  forgotText: { fontSize: 13, fontFamily: fonts.semibold, color: '#fff', textDecorationLine: 'underline' },
});
