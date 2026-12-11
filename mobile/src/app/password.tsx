import { router } from 'expo-router';

import { PasswordForm } from '@/components/password-form';
import { Screen } from '@/components/ui';

export default function PasswordScreen() {
  return (
    <Screen edges={['bottom']}>
      <PasswordForm onDone={() => setTimeout(() => router.back(), 900)} />
    </Screen>
  );
}
