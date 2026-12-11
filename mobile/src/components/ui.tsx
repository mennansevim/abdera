// Uygulamanın küçük arayüz takımı - web'deki app-card/btn/pill sınıflarının native karşılığı.
// Yeni bir UI kütüphanesi eklenmedi (CLAUDE.md: gereksiz bağımlılık ekleme).
import { type ReactNode, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { brandGradient, colors, radius, space } from '@/constants/theme';
import { errorText } from '@/lib/api';

// hero: ekranın üstünde kimlik geçişiyle (pembe → mor → mavi) çizilen, alt kenarı yuvarlatılmış
// karşılama alanı (selam + özet kutuları). Durum çubuğunun arkası da aynı yatay geçişle boyanır, iki
// parça aynı genişlikte olduğu için dikiş görünmez. Desen Envato "Education Mobile App UX and UI Kit"ten,
// renkler remifa panelinden.
export function Screen({
  title,
  subtitle,
  children,
  onRefresh,
  right,
  hero,
  edges = ['top'],
}: {
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** Yok sayılır: yenileme simgesi yalnızca kullanıcı aşağı çekince döner (aşağıdaki not). */
  refreshing?: boolean;
  onRefresh?: () => unknown;
  right?: ReactNode;
  hero?: ReactNode;
  edges?: ('top' | 'bottom')[];
}) {
  // Simge yalnızca kullanıcı aşağı çektiğinde döner. Sorguların 30 sn'lik arka plan yenilemesi
  // (isRefetching) RefreshControl'e bağlıyken iOS içeriği aşağı itip simgeyi takılı bırakıyordu -
  // özellikle ekran başka sekmedeyken yenileme başlayınca sayfa yarı boş görünüyordu.
  const [pulling, setPulling] = useState(false);
  const pull = async () => {
    setPulling(true);
    try {
      await onRefresh?.();
    } finally {
      setPulling(false);
    }
  };
  return (
    <SafeAreaView style={[styles.safe, hero ? styles.heroBackdrop : null]} edges={edges}>
      <ScrollView
        style={hero ? { backgroundColor: colors.paper } : undefined}
        contentContainerStyle={[styles.scroll, hero ? { paddingTop: 0 } : null]}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={onRefresh ? <RefreshControl refreshing={pulling} onRefresh={pull} tintColor={colors.brand} /> : undefined}>
        {hero ? (
          <View style={styles.hero}>
            {/* Aşağı çekince (yenileme) başlığın üstü lavanta boşluk değil, aynı geçiş görünsün. */}
            <View pointerEvents="none" style={styles.heroOverscroll} />
            {hero}
          </View>
        ) : null}
        {title && !hero ? (
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.display} accessibilityRole="header">
                {title}
              </Text>
              {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
            </View>
            {right}
          </View>
        ) : null}
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function HeroTitle({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md }}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.display, { color: '#fff' }]} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? <Text style={[styles.subtitle, { color: 'rgba(255,255,255,0.92)' }]}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

// Büyük rakamlı özet kutusu; hero içinde beyaz zeminli durur.
export function StatTile({ value, label, tone = 'ink', onPress }: { value: string | number; label: string; tone?: 'ink' | 'danger' | 'success' | 'warning' | 'brand'; onPress?: () => void }) {
  // Sıfır sakindir (remifa DESIGN.md): değeri sıfır olan sayaç durum rengi taşımaz.
  const isZero = /^[^1-9]*$/.test(String(value));
  const color = isZero ? colors.muted : { ink: colors.ink, danger: colors.dangerStrong, success: colors.successStrong, warning: colors.warningStrong, brand: colors.brandStrong }[tone];
  const body = (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
        {label}
      </Text>
    </View>
  );
  if (!onPress) return <View style={{ flex: 1 }}>{body}</View>;
  return (
    <Pressable style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.8 }]} onPress={onPress} accessibilityRole="button">
      {body}
    </Pressable>
  );
}

export function Card({ children, style, onPress, tint }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; tint?: string }) {
  const body = <View style={[styles.card, tint ? { backgroundColor: tint } : null, style]}>{children}</View>;
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => (pressed ? { opacity: 0.75 } : null)} accessibilityRole="button">
      {body}
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={styles.section}>{children}</Text>;
}

export function T({ children, style, tone, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; tone?: 'muted' | 'title' | 'danger' | 'success'; numberOfLines?: number }) {
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[
        styles.body,
        tone === 'muted' && styles.muted,
        tone === 'title' && styles.title,
        tone === 'danger' && { color: colors.dangerStrong, fontWeight: '600' },
        tone === 'success' && { color: colors.successStrong, fontWeight: '600' },
        style,
      ]}>
      {children}
    </Text>
  );
}

type ButtonTone = 'primary' | 'quiet' | 'success' | 'danger' | 'warning';

const BUTTON_LOOK: Record<ButtonTone, { bg: string; fg: string; border?: string }> = {
  primary: { bg: colors.brandStrong, fg: '#fff' },
  quiet: { bg: colors.surface, fg: colors.ink, border: colors.line },
  success: { bg: colors.success, fg: '#fff' },
  danger: { bg: colors.danger, fg: '#fff' },
  warning: { bg: colors.warningSoft, fg: colors.warningStrong, border: colors.warning },
};

export function Button({
  label,
  onPress,
  tone = 'primary',
  disabled,
  loading,
  style,
  selected,
  testID,
}: {
  label: string;
  onPress: () => void;
  tone?: ButtonTone;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  selected?: boolean;
  testID?: string;
}) {
  const look = BUTTON_LOOK[tone];
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading, selected }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: look.bg, borderColor: selected ? colors.ink : look.border ?? look.bg },
        selected && { borderWidth: 2 },
        (disabled || loading) && { opacity: 0.5 },
        pressed && { opacity: 0.8 },
        style,
      ]}>
      {/* Dar butonda (üçlü seçim satırı) yazı iki satıra kırılmaz, sığacak kadar küçülür. */}
      {loading ? (
        <ActivityIndicator color={look.fg} />
      ) : (
        <Text style={[styles.buttonText, { color: look.fg }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export type PillTone = 'danger' | 'warning' | 'success' | 'neutral' | 'brand';

const PILL_LOOK: Record<PillTone, { bg: string; fg: string }> = {
  danger: { bg: colors.dangerSoft, fg: colors.dangerStrong },
  warning: { bg: colors.warningSoft, fg: colors.warningStrong },
  success: { bg: colors.successSoft, fg: colors.successStrong },
  neutral: { bg: colors.surfaceMuted, fg: colors.muted },
  brand: { bg: colors.brandSoft, fg: colors.brandStrong },
};

export function Pill({ label, tone = 'neutral' }: { label: string; tone?: PillTone }) {
  const look = PILL_LOOK[tone];
  return (
    <View style={[styles.pill, { backgroundColor: look.bg }]}>
      <View style={[styles.dot, { backgroundColor: look.fg }]} />
      <Text style={[styles.pillText, { color: look.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.muted} {...props} style={[styles.input, props.multiline && { minHeight: 84, textAlignVertical: 'top' }, props.style]} />
      {hint ? <Text style={[styles.muted, { fontSize: 12 }]}>{hint}</Text> : null}
    </View>
  );
}

export function Message({ text, tone = 'danger', testID }: { text: string; tone?: 'danger' | 'success' | 'warning'; testID?: string }) {
  const look = tone === 'danger' ? PILL_LOOK.danger : tone === 'success' ? PILL_LOOK.success : PILL_LOOK.warning;
  return (
    <View testID={testID} style={[styles.message, { backgroundColor: look.bg }]} accessibilityRole="alert">
      <Text style={{ color: look.fg, fontWeight: '600', fontSize: 14 }}>{text}</Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ paddingVertical: space.xxl, alignItems: 'center' }}>
      <ActivityIndicator color={colors.brand} />
    </View>
  );
}

export function Empty({ title, description }: { title: string; description?: string }) {
  return (
    <Card style={{ alignItems: 'center', paddingVertical: space.xxl }}>
      <T tone="title">{title}</T>
      {description ? <T tone="muted" style={{ textAlign: 'center', marginTop: space.xs }}>{description}</T> : null}
    </Card>
  );
}

export function QueryState({ isLoading, error, onRetry }: { isLoading: boolean; error: unknown; onRetry?: () => void }) {
  if (isLoading) return <Loading />;
  if (!error) return null;
  return (
    <View style={{ gap: space.sm }}>
      <Message text={errorText(error, 'Veriler yüklenemedi.')} />
      {onRetry ? <Button label="Tekrar dene" tone="quiet" onPress={onRetry} /> : null}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space.sm }, style]}>{children}</View>;
}

export const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.paper },
  scroll: { padding: space.lg, paddingBottom: 120, gap: space.md },
  heroBackdrop: { backgroundColor: colors.brand, backgroundImage: brandGradient },
  heroOverscroll: { position: 'absolute', left: 0, right: 0, top: -600, height: 600, backgroundColor: colors.brand, backgroundImage: brandGradient },
  hero: {
    backgroundColor: colors.brand,
    backgroundImage: brandGradient,
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xl,
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
    borderCurve: 'continuous',
    gap: space.lg,
    marginBottom: space.xs,
  },
  stat: { backgroundColor: colors.surface, borderRadius: radius.card, borderCurve: 'continuous', paddingVertical: space.md, paddingHorizontal: space.sm, alignItems: 'center' },
  statValue: { fontSize: 28, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 12, fontWeight: '700', color: colors.muted, marginTop: 2 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, marginBottom: space.xs },
  display: { fontSize: 28, fontWeight: '800', color: colors.ink, letterSpacing: -0.6 },
  subtitle: { fontSize: 14, color: colors.muted, marginTop: 2, fontWeight: '500' },
  section: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, color: colors.muted, textTransform: 'uppercase', marginTop: space.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.lg,
    gap: space.sm,
    shadowColor: colors.shadow,
    shadowOpacity: 0.07,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  body: { fontSize: 15, color: colors.ink, fontWeight: '500', lineHeight: 21 },
  muted: { color: colors.muted, fontSize: 14 },
  title: { fontSize: 17, fontWeight: '700' },
  button: { minHeight: 46, borderRadius: radius.pill, borderCurve: 'continuous', paddingHorizontal: space.lg, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  buttonText: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 12, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '700', color: colors.ink },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.control,
    borderCurve: 'continuous',
    paddingHorizontal: space.md,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  message: { borderRadius: radius.control, borderCurve: 'continuous', padding: space.md },
});
