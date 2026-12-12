// Üç rolün tek oturum kaynağı. Personel (Yönetici/Öğretmen) e-posta + şifreyle, veli telefon +
// şifreyle girer; sunucu ikisinde de aynı httpOnly cookie'yi kurar, Role claim'i ayırır.
// Mobilde rol seçimi yoktur: giriş yolu kimlik alanından çıkar (e-posta → personel, telefon → veli),
// personelin Öğretmen/Yönetici rolünü hesabın kendisi belirler, bu yüzden expectedRole gönderilmez
// (sunucu alan boşken denetimi atlar). Yönetici+öğretmen iki ayrı hesaptır, uygulama içinde rol değiştirme yok.
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { api, ApiError, onSessionLost } from './api';

export type Role = 'Admin' | 'Teacher' | 'Guardian';

export interface StaffMe {
  id: string;
  email: string;
  role: 'Admin' | 'Teacher';
  mustChangePassword: boolean;
  teacherId: string | null;
  displayName: string | null;
  name: string | null;
}

export interface GuardianMe {
  id: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  usesDefaultPassword: boolean;
  /** WhatsApp koduyla girdi (AU5): mevcut şifre sorulmadan kendi şifresini belirler. */
  canSetPasswordWithCode: boolean;
}

export type Session =
  | { status: 'loading' }
  | { status: 'signedOut'; expired?: boolean }
  | { status: 'signedIn'; role: 'Admin' | 'Teacher'; staff: StaffMe; mustChangePassword: boolean }
  | { status: 'signedIn'; role: 'Guardian'; guardian: GuardianMe; mustChangePassword: boolean };

interface SessionApi {
  session: Session;
  signInStaff: (email: string, password: string) => Promise<void>;
  signInGuardian: (phoneNumber: string, password: string) => Promise<void>;
  /** Kayıtlı veli numarasına WhatsApp'tan tek kullanımlık giriş kodu ister (AU). */
  requestGuardianCode: (phoneNumber: string) => Promise<void>;
  signInGuardianWithCode: (phoneNumber: string, code: string) => Promise<void>;
  /** currentPassword null: kodla girişten sonraki şifre belirleme (AU5). */
  changePassword: (currentPassword: string | null, newPassword: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionApi | null>(null);

async function loadSession(): Promise<Session> {
  try {
    const staff = await api.get<StaffMe>('/api/auth/me');
    return { status: 'signedIn', role: staff.role, staff, mustChangePassword: staff.mustChangePassword };
  } catch (error) {
    if (error instanceof ApiError && error.status === 0) throw error;
  }
  try {
    const guardian = await api.get<GuardianMe>('/api/guardian/me');
    return { status: 'signedIn', role: 'Guardian', guardian, mustChangePassword: guardian.usesDefaultPassword || guardian.canSetPasswordWithCode };
  } catch (error) {
    if (error instanceof ApiError && error.status === 0) throw error;
    return { status: 'signedOut' };
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      setSession(await loadSession());
    } catch {
      // Sunucuya ulaşılamadı: giriş ekranı açılır, kullanıcı bağlantı gelince tekrar dener.
      setSession({ status: 'signedOut' });
    }
  }, []);

  // Açılışta oturumu bir kez yükle; durum sözün (promise) içinde yazılır, effect gövdesinde değil.
  useEffect(() => {
    let active = true;
    loadSession()
      .then((loaded) => active && setSession(loaded))
      .catch(() => active && setSession({ status: 'signedOut' }));
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () =>
      onSessionLost(() => {
        queryClient.clear();
        setSession((current) => (current.status === 'signedIn' ? { status: 'signedOut', expired: true } : current));
      }),
    [queryClient],
  );

  const value = useMemo<SessionApi>(
    () => ({
      session,
      refresh,
      async signInStaff(email, password) {
        await api.post('/api/auth/login', { email: email.trim(), password });
        queryClient.clear();
        await refresh();
      },
      async signInGuardian(phoneNumber, password) {
        await api.post('/api/guardian/login', { phoneNumber: phoneNumber.trim(), password });
        queryClient.clear();
        await refresh();
      },
      async requestGuardianCode(phoneNumber) {
        await api.post('/api/guardian/otp/request', { phoneNumber: phoneNumber.trim() });
      },
      async signInGuardianWithCode(phoneNumber, code) {
        await api.post('/api/guardian/otp/verify', { phoneNumber: phoneNumber.trim(), code: code.trim() });
        queryClient.clear();
        await refresh();
      },
      async changePassword(currentPassword, newPassword) {
        const path = session.status === 'signedIn' && session.role === 'Guardian' ? '/api/guardian/change-password' : '/api/auth/change-password';
        await api.post(path, { currentPassword, newPassword });
        // Şifre değişince sunucu güvenlik damgasını yeniler; oturum yeniden okunur.
        await refresh();
      },
      async signOut() {
        const path = session.status === 'signedIn' && session.role === 'Guardian' ? '/api/guardian/logout' : '/api/auth/logout';
        await api.post(path).catch(() => undefined);
        queryClient.clear();
        setSession({ status: 'signedOut' });
      },
    }),
    [session, refresh, queryClient],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}

export function displayName(session: Session): string {
  if (session.status !== 'signedIn') return '';
  if (session.role === 'Guardian') return `${session.guardian.firstName} ${session.guardian.lastName}`;
  return session.staff.displayName || session.staff.name || session.staff.email.split("@")[0];
}
