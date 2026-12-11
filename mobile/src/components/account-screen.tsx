// Üç rolün ortak Hesap sekmesi: kim olarak girildiği, şifre değiştirme, çıkış.
import { router } from 'expo-router';
import Constants from 'expo-constants';

import { Button, Card, Screen, T } from '@/components/ui';
import { apiBaseUrl } from '@/lib/api';
import { useBranding } from '@/lib/branding';
import { displayName, useSession } from '@/lib/session';

const ROLE_LABEL = { Admin: 'Yönetici', Teacher: 'Öğretmen', Guardian: 'Veli' } as const;

export function AccountScreen() {
  const { session, signOut } = useSession();
  const brand = useBranding();
  if (session.status !== 'signedIn') return null;
  const contact = session.role === 'Guardian' ? session.guardian.phoneNumber : session.staff.email;

  return (
    <Screen title="Hesap">
      <Card>
        <T tone="title">{displayName(session)}</T>
        <T tone="muted">
          {ROLE_LABEL[session.role]} · {contact}
        </T>
      </Card>
      {session.role === 'Admin' && brand.editable ? (
        <Button label="Okul adı ve logosu" testID="account-branding" tone="quiet" onPress={() => router.push('/branding')} />
      ) : null}
      <Button label="Şifre değiştir" testID="account-password" tone="quiet" onPress={() => router.push('/password')} />
      <Button label="Çıkış yap" testID="account-logout" tone="quiet" onPress={signOut} />
      <T tone="muted" style={{ fontSize: 12, textAlign: 'center' }}>
        {brand.shortName} · sürüm {Constants.expoConfig?.version} · {apiBaseUrl().replace(/^https?:\/\//, '')}
      </T>
    </Screen>
  );
}
