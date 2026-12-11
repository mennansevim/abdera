import { NativeTabs } from 'expo-router/native-tabs';

import { colors } from '@/constants/theme';
import { useStaffNotifications } from '@/lib/queries';

export default function AdminTabs() {
  const notifications = useStaffNotifications();
  const unread = notifications.data?.unreadCount ?? 0;
  return (
    <NativeTabs tintColor={colors.brandStrong} backgroundColor={colors.surface}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Bugün</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="sun.max" md="today" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="billing">
        <NativeTabs.Trigger.Label>Aidatlar</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="turkishlirasign.circle" md="payments" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="students">
        <NativeTabs.Trigger.Label>Öğrenciler</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.2" md="group" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="notifications">
        <NativeTabs.Trigger.Label>Bildirimler</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="bell" md="notifications" />
        {unread > 0 ? <NativeTabs.Trigger.Badge>{String(unread)}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="account">
        <NativeTabs.Trigger.Label>Hesap</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.crop.circle" md="account_circle" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
