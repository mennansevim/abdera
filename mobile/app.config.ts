// Uygulamanın telefondaki adı, simgesi ve kimliği DERLEME anında belirlenir: mağazadaki tek bir
// uygulamanın ana ekran adını/simgesini bir yönetici sonradan değiştiremez (iOS/Android izin vermez).
// Çok kiracılı yapıda (docs/multi-tenant/ARCHITECTURE.md) okula özel bir derleme bu ortam
// değişkenleriyle alınır; hiçbiri verilmezse bugünkü Abdera derlemesi çıkar.
//
// Uygulamanın İÇİNDE görünen okul adı ve logosu ise sunucudan gelir (src/lib/branding.tsx) ve
// yönetici değiştirebilir; buradaki marka yalnızca sunucu bu bilgiyi vermezse kullanılan yedektir.
import type { ExpoConfig } from 'expo/config';

const env = process.env;

const name = env.APP_NAME ?? 'Abdera';
const appId = env.APP_ID ?? 'com.abdera.app';
const icon = env.APP_ICON ?? './assets/images/icon.png';
const background = env.APP_BACKGROUND ?? '#faf6fc';

const config: ExpoConfig = {
  name,
  slug: env.APP_SLUG ?? 'abdera',
  version: '1.0.0',
  orientation: 'portrait',
  icon,
  scheme: env.APP_SCHEME ?? 'abdera',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: appId,
    supportsTablet: true,
    icon,
  },
  android: {
    package: appId,
    adaptiveIcon: {
      backgroundColor: background,
      foregroundImage: icon,
    },
    predictiveBackGestureEnabled: false,
  },
  web: {
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    [
      'expo-image-picker',
      {
        // Yalnızca yöneticinin okul logosu seçmesi için; kamera ve mikrofon kullanılmaz.
        photosPermission: 'Okulun logosunu seçebilmen için fotoğraflarına erişim gerekiyor.',
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    [
      'expo-splash-screen',
      {
        backgroundColor: background,
        image: icon,
        imageWidth: 96,
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    // Sunucu okul profilini vermezse (bugünkü tek okullu backend) giriş ekranında görünen ad.
    brand: {
      name: env.APP_SCHOOL_NAME ?? 'Abdera Sanat Akademi',
      shortName: env.APP_SCHOOL_SHORT_NAME ?? name,
    },
  },
};

export default config;
