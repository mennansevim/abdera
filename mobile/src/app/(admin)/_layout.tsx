import { NativeTabs } from 'expo-router/native-tabs';

import { colors } from '@/constants/theme';

// Web'in telefon menüsüyle aynı sıra (Bugün · Takvim · Aidatlar · Öğrenciler); bildirimler Bugün'deki
// zilde (okunmamış sayısı rozetle), Hesap beşinci sekme. iOS beşten fazla sekmeyi "Diğer"e saklar.
export default function AdminTabs() {
  return (
    <NativeTabs tintColor={colors.brandStrong} backgroundColor={colors.surface}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Bugün</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="sun.max" md="today" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="calendar">
        <NativeTabs.Trigger.Label>Takvim</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_month" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="billing">
        <NativeTabs.Trigger.Label>Aidatlar</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="turkishlirasign.circle" md="payments" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="students">
        <NativeTabs.Trigger.Label>Öğrenciler</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.2" md="group" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="account">
        <NativeTabs.Trigger.Label>Hesap</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.crop.circle" md="account_circle" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
