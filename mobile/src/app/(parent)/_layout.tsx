import { NativeTabs } from 'expo-router/native-tabs';

import { colors } from '@/constants/theme';
import { SelectedStudentProvider } from '@/lib/selected-student';

export default function ParentTabs() {
  return (
    <SelectedStudentProvider>
      <NativeTabs tintColor={colors.brandStrong} backgroundColor={colors.surface}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>Dersler</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'calendar', selected: 'calendar' }} md="calendar_month" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="progress">
          <NativeTabs.Trigger.Label>Gelişim</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="chart.line.uptrend.xyaxis" md="trending_up" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="billing">
          <NativeTabs.Trigger.Label>Aidat</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="turkishlirasign.circle" md="payments" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="messages">
          <NativeTabs.Trigger.Label>Mesajlar</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="message" md="chat" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="account">
          <NativeTabs.Trigger.Label>Hesap</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="person.crop.circle" md="account_circle" />
        </NativeTabs.Trigger>
      </NativeTabs>
    </SelectedStudentProvider>
  );
}
