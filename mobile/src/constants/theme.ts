// Remifa paneli paletiyle aynı (remifa-music/DESIGN.md "Lavanta Masa"): açık lavanta zemin, beyaz
// kartlar, gece laciverdi metin, elektrik moru eylem rengi. Renk geçişi (pembe → mor → mavi) yalnızca
// kimlik alanlarında kullanılır: ekran başındaki karşılama alanı ve okulun marka işareti; buton, kart
// ya da başlık zemini olmaz. Uygulama bilinçli olarak açık temada kalır; koyu tema ayrı bir karar.
export const colors = {
  brand: '#7d2eff',
  brandStrong: '#6b14fa',
  brandPressed: '#5a0fd6',
  brandSoft: '#f3ebff',
  accent: '#ff4e8d',
  accentSoft: '#ffe6ef',
  paper: '#faf6fc',
  ink: '#09052f',
  surface: '#ffffff',
  surfaceMuted: '#f5f3fa',
  line: '#e3dcf0',
  lineStrong: '#d6cfe6',
  muted: '#646670',
  success: '#2f9e44',
  successSoft: '#e5f6e8',
  successStrong: '#23753a',
  danger: '#e0115f',
  dangerSoft: '#ffe4ee',
  dangerStrong: '#b30d4c',
  warning: '#f94e41',
  warningSoft: '#ffeae8',
  warningStrong: '#b8332a',
  todayTint: '#f8f3ff',
  shadow: '#09052f',
} as const;

// Kimlik geçişi; RN'in yerleşik backgroundImage desteğiyle çizilir (ek paket yok).
export const brandGradient = 'linear-gradient(90deg, #ff4e8d 0%, #ae34e8 50%, #3e8dff 100%)';
export const brandMarkGradient = 'linear-gradient(135deg, #ff4e8d 0%, #ae34e8 50%, #3e8dff 100%)';
// Giriş ekranının üst alanı ("Gece sahnesi"): gece laciverdi zemin üstünde aynı üç kimlik renginden
// ışık lekeleri. Zemin rengi backgroundColor olarak ayrıca verilir (colors.ink).
export const loginHeroGradient =
  'radial-gradient(circle at 20% 20%, rgba(255, 78, 141, 0.75) 0%, transparent 45%), ' +
  'radial-gradient(circle at 85% 30%, rgba(62, 141, 255, 0.7) 0%, transparent 45%), ' +
  'radial-gradient(circle at 50% 100%, rgba(174, 52, 232, 0.85) 0%, transparent 55%)';

// Butonlar ve rozetler tam hap, kartlar 16, alanlar 12 (web: 1rem / 0.625rem).
export const radius = { badge: 6, control: 12, card: 16, pill: 999 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;

// Giriş ekranının fontu (Mobile Login UI Kit). iOS'ta özel fontta fontWeight değil ağırlık başına aile adı
// kullanılır; dosyalar google/fonts'tan latin + latin-ext (ğ ş İ ı) alt kümesine indirildi.
export const fonts = {
  regular: 'Poppins-Regular',
  medium: 'Poppins-Medium',
  semibold: 'Poppins-SemiBold',
  bold: 'Poppins-Bold',
} as const;

export const fontAssets = {
  [fonts.regular]: require('../../assets/fonts/Poppins-Regular.ttf'),
  [fonts.medium]: require('../../assets/fonts/Poppins-Medium.ttf'),
  [fonts.semibold]: require('../../assets/fonts/Poppins-SemiBold.ttf'),
  [fonts.bold]: require('../../assets/fonts/Poppins-Bold.ttf'),
};
