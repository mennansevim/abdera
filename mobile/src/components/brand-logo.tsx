// Okulun logosu; yoksa kısa adının baş harfleri, kimlik geçişli marka işaretinde (remifa .brand-mark).
import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { brandMarkGradient, colors } from '@/constants/theme';
import type { Branding } from '@/lib/branding';

export function BrandLogo({ brand, size, radius }: { brand: Branding; size: number; radius: number }) {
  if (brand.logo) {
    return <Image source={brand.logo} style={{ width: size, height: size, borderRadius: radius }} contentFit="contain" transition={150} />;
  }
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: radius }]} accessibilityLabel={brand.shortName}>
      <Text style={[styles.initials, { fontSize: size * 0.38 }]}>{brand.initials}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { backgroundColor: colors.brand, backgroundImage: brandMarkGradient, alignItems: 'center', justifyContent: 'center' },
  initials: { color: '#fff', fontWeight: '800' },
});
