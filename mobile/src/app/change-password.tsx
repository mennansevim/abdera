import { PasswordForm } from '@/components/password-form';
import { Button, Screen, T } from '@/components/ui';
import { useSession } from '@/lib/session';

// İlk girişte zorunlu şifre belirleme. Kaydedince oturum yeniden okunur ve rolün ana ekranı açılır.
export default function ChangePasswordScreen() {
  const { session, signOut } = useSession();
  const isGuardian = session.status === 'signedIn' && session.role === 'Guardian';
  const viaCode = isGuardian && session.guardian.canSetPasswordWithCode;
  return (
    <Screen edges={['bottom']}>
      <T tone="muted">
        {viaCode
          ? 'WhatsApp koduyla girdin. Devam etmeden önce kendi şifreni belirle; bir sonraki girişte telefon numaran ve bu şifreyle gireceksin.'
          : isGuardian
          ? 'Hâlâ okulun verdiği ilk şifreyle giriyorsun. Devam etmeden önce yalnızca senin bildiğin bir şifre belirle.'
          : 'Devam etmeden önce geçici şifreni kendi şifrenle değiştir.'}
      </T>
      <PasswordForm />
      <Button label="Çıkış yap" tone="quiet" onPress={signOut} />
    </Screen>
  );
}
