// Kök yerleşim: oturumun rolüne göre yalnızca o rolün ekranları erişilebilir (Stack.Protected).
// Rol denetimi asıl olarak sunucudadır; buradaki koruma yalnızca yanlış ekranın açılmasını önler.
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { colors, fontAssets } from '@/constants/theme';
import { SessionProvider, useSession } from '@/lib/session';

SplashScreen.preventAutoHideAsync();

// Uygulama ön plana gelince açık sorgular tazelenir (web'deki refetchOnWindowFocus karşılığı).
AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));

function RootNavigator() {
  const { session } = useSession();
  // Giriş ekranının Poppins'i (assets/fonts). Hata olursa sistem fontuyla devam edilir, açılış takılmaz.
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const ready = session.status !== 'loading' && (fontsLoaded || fontError != null);

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  const signedIn = session.status === 'signedIn';
  const mustChange = signedIn && session.mustChangePassword;
  const role = signedIn ? session.role : null;

  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.brandStrong,
        headerStyle: { backgroundColor: colors.paper },
        headerTitleStyle: { color: colors.ink, fontWeight: '700' },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: colors.paper },
      }}>
      <Stack.Protected guard={!signedIn}>
        {/* Üst alan gece laciverdi: saat/pil beyaz. Info.plist'te durum çubuğu ekran denetleyicisine bağlı
            (UIViewControllerBasedStatusBarAppearance), bu yüzden <StatusBar> değil ekran seçeneği geçerli. */}
        <Stack.Screen name="login" options={{ headerShown: false, statusBarStyle: 'light' }} />
      </Stack.Protected>

      <Stack.Protected guard={mustChange}>
        <Stack.Screen name="change-password" options={{ title: 'Şifreni belirle', headerBackVisible: false, gestureEnabled: false }} />
      </Stack.Protected>

      <Stack.Protected guard={signedIn && !mustChange}>
        <Stack.Protected guard={role === 'Guardian'}>
          <Stack.Screen name="(parent)" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={role === 'Teacher'}>
          <Stack.Screen name="(teacher)" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={role === 'Admin'}>
          <Stack.Screen name="(admin)" options={{ headerShown: false }} />
          <Stack.Screen name="card/[enrollmentId]" options={{ title: 'Kart' }} />
          <Stack.Screen name="collect/[enrollmentId]" options={{ title: 'Ödeme al', presentation: 'formSheet', sheetAllowedDetents: [0.75, 1] }} />
          <Stack.Screen name="student/[studentId]" options={{ title: 'Öğrenci' }} />
          <Stack.Screen name="branding" options={{ title: 'Okul adı ve logosu' }} />
          <Stack.Screen name="inbox" options={{ title: 'Bildirimler' }} />
        </Stack.Protected>
        <Stack.Protected guard={role === 'Teacher' || role === 'Admin'}>
          <Stack.Screen name="lesson/[lessonId]" options={{ title: 'Ders' }} />
        </Stack.Protected>
        <Stack.Screen name="password" options={{ title: 'Şifre değiştir' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 15_000 } },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </SessionProvider>
    </QueryClientProvider>
  );
}
