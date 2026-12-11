// Giriş: önce rol seçilir (Veliyim / Öğretmenim / Yöneticiyim), sonra o rolün kimlik bilgisi.
// Veli telefon + şifre, personel e-posta + şifre. Personel seçimi sunucuda bağlayıcıdır.
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandLogo } from '@/components/brand-logo';
import { Button, Field, Message, Screen } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { errorText } from '@/lib/api';
import { useBranding } from '@/lib/branding';
import { type Role, useSession } from '@/lib/session';

const ROLES: { role: Role; label: string; hint: string }[] = [
  { role: 'Guardian', label: 'Veliyim', hint: 'Dersler, gelişim ve aidat' },
  { role: 'Teacher', label: 'Öğretmenim', hint: 'Bugünkü dersler ve yoklama' },
  { role: 'Admin', label: 'Yöneticiyim', hint: 'Takvim, aidat ve öğrenciler' },
];

export default function LoginScreen() {
  const { session, signInGuardian, signInStaff } = useSession();
  const brand = useBranding();
  const [role, setRole] = useState<Role>('Guardian');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expired = session.status === 'signedOut' && session.expired;
  const isGuardian = role === 'Guardian';

  async function submit() {
    if (!identifier.trim() || !password) {
      setError(isGuardian ? 'Telefon numaranı ve şifreni yaz.' : 'E-posta adresini ve şifreni yaz.');
      return;
    }
    setError(null);
    setPending(true);
    try {
      if (isGuardian) await signInGuardian(identifier, password);
      else await signInStaff(identifier, password, role);
    } catch (err) {
      setError(errorText(err, 'Giriş yapılamadı.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']}>
        <View style={styles.brand} accessibilityRole="header" accessibilityLabel={brand.loading ? undefined : brand.name}>
          {brand.loading ? (
            <View style={styles.logo} />
          ) : (
            <>
              <BrandLogo brand={brand} size={76} radius={20} />
              <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit>
                {brand.shortName}
              </Text>
              {brand.tagline ? <Text style={styles.tagline}>{brand.tagline}</Text> : null}
            </>
          )}
        </View>

        {expired ? <Message tone="warning" text="Oturumun sona erdi. Tekrar giriş yap." /> : null}

        <View style={styles.roles} accessibilityRole="radiogroup">
          {ROLES.map((item) => {
            const selected = item.role === role;
            return (
              <Pressable
                key={item.role}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => {
                  setRole(item.role);
                  setIdentifier('');
                  setError(null);
                }}
                style={[styles.role, selected && styles.roleSelected]}>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.roleLabel, selected && { color: colors.brandStrong }]}>{item.label}</Text>
                <Text style={styles.roleHint} numberOfLines={2}>
                  {item.hint}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={{ gap: space.md }}>
          {isGuardian ? (
            <Field
              label="Telefon numarası"
              value={identifier}
              onChangeText={setIdentifier}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              placeholder="05xx xxx xx xx"
            />
          ) : (
            <Field
              label="E-posta"
              value={identifier}
              onChangeText={setIdentifier}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="username"
              placeholder="ad@okul.com"
            />
          )}
          <Field
            label="Şifre"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
          />
          {error ? <Message text={error} /> : null}
          <Button label="Giriş yap" onPress={submit} loading={pending} />
          {isGuardian ? (
            <Text style={styles.help}>Şifreni bilmiyorsan okul yönetiminden yeni şifre isteyebilirsin.</Text>
          ) : null}
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', marginTop: space.xxl, marginBottom: space.lg, minHeight: 150 },
  logo: { width: 76, height: 76, borderRadius: 20 },
  name: { fontSize: 32, fontWeight: '800', letterSpacing: -0.6, color: colors.ink, marginTop: space.md },
  tagline: { fontSize: 14, color: colors.muted, fontWeight: '600', letterSpacing: 0.6 },
  roles: { flexDirection: 'row', gap: space.sm },
  role: {
    flex: 1,
    paddingHorizontal: space.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.control,
    borderWidth: 1.5,
    borderColor: colors.line,
    padding: space.md,
    gap: 2,
    minHeight: 84,
  },
  roleSelected: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  roleLabel: { fontSize: 14, fontWeight: '700', color: colors.ink },
  roleHint: { fontSize: 12, color: colors.muted, fontWeight: '500' },
  help: { fontSize: 13, color: colors.muted, textAlign: 'center' },
});
