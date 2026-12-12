import { useState } from 'react';
import { View } from 'react-native';

import { Button, Field, Message } from '@/components/ui';
import { space } from '@/constants/theme';
import { errorText } from '@/lib/api';
import { useSession } from '@/lib/session';

// Şifre değiştirme: personelde ilk girişte zorunlu (mustChangePassword), velide ad soyaddan türeyen
// ilk şifreyle giriliyorsa (usesDefaultPassword). Kural metnini sunucu döner; burada yalnızca eşleşme.
export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const { session, changePassword } = useSession();
  // AU5: WhatsApp koduyla giren veli mevcut şifreyi bilmiyor; sunucu da sormuyor.
  const viaCode = session.status === 'signedIn' && session.role === 'Guardian' && session.guardian.canSetPasswordWithCode;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    if ((!viaCode && !current) || !next) return setError(viaCode ? 'Yeni şifreni yaz.' : 'Mevcut ve yeni şifreni yaz.');
    if (next !== repeat) return setError('Yeni şifreler aynı değil.');
    setError(null);
    setPending(true);
    try {
      await changePassword(viaCode ? null : current, next);
      setDone(true);
      setCurrent('');
      setNext('');
      setRepeat('');
      onDone?.();
    } catch (err) {
      setError(errorText(err, 'Şifre değiştirilemedi.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <View style={{ gap: space.md }}>
      {viaCode ? null : (
        <Field label="Mevcut şifre" testID="password-current" value={current} onChangeText={setCurrent} secureTextEntry textContentType="password" />
      )}
      <Field label="Yeni şifre" testID="password-new" value={next} onChangeText={setNext} secureTextEntry textContentType="newPassword" />
      <Field label="Yeni şifre (tekrar)" testID="password-repeat" value={repeat} onChangeText={setRepeat} secureTextEntry textContentType="newPassword" onSubmitEditing={submit} />
      {error ? <Message text={error} testID="password-error" /> : null}
      {done ? <Message tone="success" text="Şifren değişti." /> : null}
      <Button label="Şifreyi kaydet" testID="password-submit" onPress={submit} loading={pending} />
    </View>
  );
}
