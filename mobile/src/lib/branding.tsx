// Uygulamanın içinde görünen okul adı ve logosu. Kaynak okulun kendi sunucusudur
// (`GET /api/instance/config`, docs/multi-tenant/ARCHITECTURE.md §5.1): her okul kendi kopyasını
// çalıştırdığı için aynı uygulama hangi okula bağlanırsa onun adıyla açılır. Uç anonimdir, giriş
// ekranı oturum açılmadan da okul adını gösterir.
//
// Değiştirme yalnızca Yönetici'ye açıktır: `PUT /api/instance/profile` sunucuda AdminOnly'dir ve
// audit_log'a yazar; buradaki rol koruması yalnızca ekranı gizler.
//
// Bu uçları vermeyen sunucuda (bugünkü tek okullu backend, 404) derlemedeki marka kullanılır
// (app.config.ts → extra.brand) ve düzenleme ekranı gizlenir.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import type { ImageSource } from 'expo-image';

import { api, ApiError, apiBaseUrl } from '@/lib/api';

type ProfileResponse = {
  name: string;
  shortName: string;
  primaryColor: string | null;
  logoUrl: string | null;
};

type ConfigResponse = { profile: ProfileResponse };

export type Branding = {
  name: string;
  shortName: string;
  // Büyük ad altında küçük satır: "Abdera Sanat Akademi" + kısa ad "Abdera" → "Sanat Akademi".
  tagline: string | null;
  // Okulun logosu; okul profili destekleniyor ama logo yüklenmemişse null (baş harfler gösterilir,
  // ürünün kendi logosu bir okulun adının yanında görünmez - ARCHITECTURE.md §5.1).
  logo: ImageSource | number | null;
  initials: string;
  // Sunucu okul profilini destekliyor mu (düzenleme ekranı yalnızca o zaman açılır).
  editable: boolean;
  // İlk yanıt gelmeden başka bir okulun adı/logosu bir an bile görünmesin diye.
  loading: boolean;
  primaryColor: string | null;
  // Okul kendi logosunu yüklediyse true; değilse derlemedeki logo gösterilir.
  hasOwnLogo: boolean;
};

// Yalnızca okul profili uçlarını vermeyen sunucuda (bugünkü tek okullu canlı) kullanılır.
// Köşeleri saydam daire logo: açık zeminde ve gradyan üstünde beyaz kare kalmasın.
const BUNDLED_LOGO = require('@/assets/images/logo.png');

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2);
  return letters.toLocaleUpperCase('tr-TR');
}

function buildBranding(name: string, shortName: string, logoUrl: string | null, editable: boolean, primaryColor: string | null): Branding {
  const rest = name.startsWith(shortName) ? name.slice(shortName.length).trim() : name;
  return {
    name,
    shortName,
    tagline: rest && rest !== shortName ? rest : null,
    // logoUrl göreli gelir (/api/instance/logo?v=...); ?v= logo değişince önbelleği kırar.
    logo: logoUrl ? { uri: `${apiBaseUrl()}${logoUrl}` } : editable ? null : BUNDLED_LOGO,
    initials: initialsOf(shortName),
    editable,
    loading: false,
    primaryColor,
    hasOwnLogo: logoUrl !== null,
  };
}

function bundledBranding(): Branding {
  const brand = (Constants.expoConfig?.extra?.brand ?? {}) as { name?: string; shortName?: string };
  const shortName = brand.shortName ?? Constants.expoConfig?.name ?? 'Okul';
  return buildBranding(brand.name ?? shortName, shortName, null, false, null);
}

const BRANDING_KEY = ['instance-config'] as const;

export function useBranding(): Branding {
  const query = useQuery({
    queryKey: BRANDING_KEY,
    queryFn: async () => {
      try {
        const config = await api.get<ConfigResponse>('/api/instance/config');
        return config.profile;
      } catch (error) {
        // Uç yoksa okul profili desteklenmiyor demektir: kalıcı sonuç, tekrar sormaya gerek yok.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

  const profile = query.data;
  if (query.isPending) return { ...bundledBranding(), loading: true };
  if (!profile) return bundledBranding();
  return buildBranding(profile.name, profile.shortName, profile.logoUrl, true, profile.primaryColor);
}

export function useUpdateSchoolName() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; shortName: string; primaryColor: string | null }) =>
      // Renk gönderilmezse sunucu temizler; mevcut rengi aynen geri yolluyoruz.
      api.put<ProfileResponse>('/api/instance/profile', input),
    onSuccess: (profile) => queryClient.setQueryData(BRANDING_KEY, profile),
  });
}

// Logo dosyası: sunucu türü ilk baytlardan çıkarır (PNG/JPEG/WebP), en fazla 512 KB.
export const MAX_LOGO_BYTES = 512 * 1024;

export function useUploadLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: { uri: string; mimeType: string; fileName: string }) => {
      const form = new FormData();
      // React Native'in FormData'sı dosyayı { uri, name, type } nesnesiyle alır.
      form.append('file', { uri: file.uri, name: file.fileName, type: file.mimeType } as unknown as Blob);
      return api.upload<ProfileResponse>('/api/instance/logo', form);
    },
    onSuccess: (profile) => queryClient.setQueryData(BRANDING_KEY, profile),
  });
}

export function useRemoveLogo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<void>('/api/instance/logo'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BRANDING_KEY }),
  });
}
