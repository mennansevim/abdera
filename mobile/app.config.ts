// Uygulamanın telefondaki adı, simgesi ve kimliği DERLEME anında belirlenir: mağazadaki tek bir
// uygulamanın ana ekran adını/simgesini bir yönetici sonradan değiştiremez (iOS/Android izin vermez).
// Çok kiracılı yapıda (docs/multi-tenant/ARCHITECTURE.md) okula özel bir derleme bu ortam
// değişkenleriyle alınır; hiçbiri verilmezse ürünün kendi derlemesi (Miredo) çıkar. Paket kimliği
// com.miredo.app mağazaya çıktıktan sonra değişmez (docs/10-decisions.md AT13).
//
// Uygulamanın İÇİNDE görünen okul adı ve logosu ise sunucudan gelir (src/lib/branding.tsx) ve
// yönetici değiştirebilir; buradaki marka yalnızca sunucu bu bilgiyi vermezse kullanılan yedektir.
import type { ExpoConfig } from 'expo/config';

const env = process.env;

const name = env.APP_NAME ?? 'Miredo';
const appId = env.APP_ID ?? 'com.miredo.app';
// App Store imzası: yayın Rotori ile aynı Apple geliştirici takımından yapılır.
const appleTeamId = env.APP_TEAM_ID ?? 'L3Z9U2B39K';
// icon: mağaza simgesi, opak kare (App Store saydam simgeyi reddeder).
// logo: köşeleri saydam daire; açılış ekranında ve Android adaptif simgede kullanılır.
const icon = env.APP_ICON ?? './assets/images/icon.png';
const logo = env.APP_LOGO ?? './assets/images/logo.png';
const adaptiveIcon = env.APP_ADAPTIVE_ICON ?? './assets/images/adaptive-icon.png';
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
    appleTeamId,
    buildNumber: env.APP_BUILD_NUMBER ?? '1',
    // Ekranlar telefon için; iPad desteği mağazada ayrı ekran görüntüleri ve iPad düzeni ister.
    supportsTablet: false,
    icon,
    // Yalnızca HTTPS (işletim sisteminin şifrelemesi): ihracat beyanı sorusu her yüklemede sorulmasın.
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: appId,
    adaptiveIcon: {
      backgroundColor: background,
      foregroundImage: adaptiveIcon,
    },
    predictiveBackGestureEnabled: false,
    // Expo şablonunun eklediği ama uygulamanın kullanmadığı izinler; Play incelemesinde gerekçe istenir.
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.WRITE_EXTERNAL_STORAGE'],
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
        image: logo,
        imageWidth: 120,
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
