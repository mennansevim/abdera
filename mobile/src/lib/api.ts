// Mobil uygulamanın backend ile konuştuğu tek nokta. Web'deki frontend/src/lib/api.ts ile aynı
// sözleşme: oturum httpOnly cookie'dir (docs/10-decisions.md B4), JWT yok. React Native'in fetch'i
// iOS'ta NSHTTPCookieStorage, Android'de OkHttp cookie jar'ı kullanır; sunucunun kalıcı (persistent)
// oturum cookie'si uygulama kapanıp açılınca da gönderilir. CORS tarayıcıya özgüdür, burada yoktur.
import { Platform } from 'react-native';

// Okula özel derlemede EXPO_PUBLIC_API_BASE_URL verilir (eas.json). Verilmezse mağaza derlemesi
// Abdera'nın canlı adresine gider - localhost'a düşen bir yayın derlemesi hiçbir sunucuya
// bağlanamazdı. Geliştirmede iOS simülatörü Mac'in localhost'unu görür; Android emülatöründe Mac 10.0.2.2'dir.
const PRODUCTION_API = 'https://panel.abderasanat.com';

export function apiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (configured) return configured.replace(/\/$/, '');
  if (!__DEV__) return PRODUCTION_API;
  return Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080';
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public title: string,
    public detail?: string,
    public errors?: Record<string, string[]>,
  ) {
    super(detail ?? title);
  }

  // Ekranda gösterilecek tek satır: alan hatası varsa onu, yoksa ayrıntıyı.
  get userMessage(): string {
    const first = this.errors ? Object.values(this.errors).flat()[0] : undefined;
    return first ?? this.detail ?? this.title;
  }
}

export function errorText(error: unknown, fallback = 'Bir hata oluştu.'): string {
  return error instanceof ApiError ? error.userMessage : fallback;
}

const FALLBACK_MESSAGES: Record<number, { title: string; detail: string }> = {
  401: { title: 'Oturum gerekli', detail: 'Oturumun sona ermiş olabilir; tekrar giriş yap.' },
  403: { title: 'Yetki yok', detail: 'Bu işlem için yetkin yok.' },
  404: { title: 'Bulunamadı', detail: 'Aradığın kayıt bulunamadı; yenilemeyi dene.' },
  409: { title: 'Çakışma', detail: 'Bu işlem mevcut kayıtlarla çakışıyor.' },
  429: { title: 'Çok fazla deneme', detail: 'Güvenlik için bir süre beklemen gerekiyor.' },
  500: { title: 'Sunucu hatası', detail: 'Beklenmeyen bir hata oldu; birazdan tekrar dene.' },
  502: { title: 'Sunucuya ulaşılamadı', detail: 'Sunucu şu an yanıt vermiyor; birazdan tekrar dene.' },
  503: { title: 'Sunucu meşgul', detail: 'Sunucu şu an yanıt vermiyor; birazdan tekrar dene.' },
};

// Bu uçlarda 401 oturum kaybı değil, girilen şifrenin yanlış olduğu anlamına gelir (web ile aynı).
const CREDENTIAL_CHECK_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/change-password',
  '/api/guardian/login',
  '/api/guardian/change-password',
  '/api/auth/me',
  '/api/guardian/me',
]);

const sessionLostListeners = new Set<() => void>();

// Açık ekranda oturum düşerse (süre doldu, şifre başka yerde değişti) ilk 401 giriş ekranına götürür.
export function onSessionLost(listener: () => void): () => void {
  sessionLostListeners.add(listener);
  return () => {
    sessionLostListeners.delete(listener);
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      ...init,
      credentials: 'include',
      // FormData'da Content-Type'ı fetch kendisi koyar (multipart sınırı - boundary - onun içinde).
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        Accept: 'application/json',
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'Sunucuya ulaşılamadı', 'İnternet bağlantını kontrol et ve tekrar dene.');
  }

  if (response.status === 401 && !CREDENTIAL_CHECK_PATHS.has(path)) {
    sessionLostListeners.forEach((listener) => listener());
  }

  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    const fallback = FALLBACK_MESSAGES[response.status];
    throw new ApiError(
      response.status,
      problem?.title ?? fallback?.title ?? 'Bir hata oluştu',
      problem?.detail ?? fallback?.detail,
      problem?.errors,
    );
  }

  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) }),
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: 'PUT', body: form }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) }),
};
