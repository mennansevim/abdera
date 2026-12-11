import { PasswordForm } from '@/components/password-form';
import { Button, Screen, T } from '@/components/ui';
import { useSession } from '@/lib/session';

// İlk girişte zorunlu şifre belirleme. Kaydedince oturum yeniden okunur ve rolün ana ekranı açılır.
export default function ChangePasswordScreen() {
  const { session, signOut } = useSession();
  const isGuardian = session.status === 'signedIn' && session.role === 'Guardian';
  return (
    <Screen edges={['bottom']}>
      <T tone="muted">
        {isGuardian
          ? 'Hâlâ okulun verdiği ilk şifreyle giriyorsun. Devam etmeden önce yalnızca senin bildiğin bir şifre belirle.'
          : 'Devam etmeden önce geçici şifreni kendi şifrenle değiştir.'}
      </T>
      <PasswordForm />
      <Button label="Çıkış yap" tone="quiet" onPress={signOut} />
    </Screen>
  );
}
