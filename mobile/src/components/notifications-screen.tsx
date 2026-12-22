// Personelin ekran içi bildirimleri (zil). Güne göre gruplu (Bugün / Dün / tarih), her satırda türünü
// anlatan simge ve okunmamış noktası. Derse bağlı bildirim (yoklama sorusu, veli yanıtı, ders
// değişikliği) dokununca dersi açar. "Öğrenci geldi mi?" okundu işaretiyle kapanmaz; yoklama
// girilince sunucu kapatır. Öğretmende sekme, yöneticide Bugün'deki zilden açılan ekran (inStack).
import { router } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Empty, QueryState, Row, Screen, SectionTitle } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { addDays, formatDayLong, formatTime, schoolDate, todaySchool } from '@/lib/format';
import { type StaffNotification, useMarkAllNotificationsRead, useMarkNotificationRead, useStaffNotifications } from '@/lib/queries';

type IconName = SymbolViewProps['name'];

const ICONS: Record<string, IconName> = {
  LessonMoved: { ios: 'calendar.badge.clock', android: 'event_repeat' },
  LessonRestored: { ios: 'checkmark.circle', android: 'event_available' },
  LessonCancelled: { ios: 'calendar.badge.minus', android: 'event_busy' },
  MakeupScheduled: { ios: 'arrow.uturn.backward.circle', android: 'replay' },
  GuardianRsvp: { ios: 'bubble.left', android: 'chat_bubble' },
  AttendanceMissing: { ios: 'checklist', android: 'checklist' },
  LessonNoteMissing: { ios: 'square.and.pencil', android: 'edit_note' },
  StudentDeletionRequested: { ios: 'person.crop.circle.badge.xmark', android: 'person_remove' },
};

export const notificationIcon = (type: string): IconName => ICONS[type] ?? { ios: 'bell', android: 'notifications' };

function dayHeading(date: string) {
  const today = todaySchool();
  if (date === today) return 'Bugün';
  if (date === addDays(today, -1)) return 'Dün';
  return formatDayLong(`${date}T12:00:00Z`);
}

export function NotificationsScreen({ inStack }: { inStack?: boolean }) {
  const notifications = useStaffNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const items = notifications.data?.items ?? [];
  const unread = notifications.data?.unreadCount ?? 0;

  const groups: { day: string; items: StaffNotification[] }[] = [];
  for (const item of [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const day = schoolDate(item.createdAt);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }

  const markAllButton = unread ? (
    <Button label="Tümü okundu" testID="notifications-read-all" tone="quiet" style={{ minHeight: 40, paddingHorizontal: space.md }} onPress={() => markAll.mutate()} loading={markAll.isPending} />
  ) : undefined;

  return (
    <Screen
      title={inStack ? undefined : 'Bildirimler'}
      subtitle={inStack ? undefined : unread ? `${unread} okunmamış` : 'Hepsi okundu'}
      edges={inStack ? [] : undefined}
      refreshing={notifications.isRefetching}
      onRefresh={() => notifications.refetch()}
      right={markAllButton}>
      {inStack ? (
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={styles.count}>{unread ? `${unread} okunmamış` : 'Hepsi okundu'}</Text>
          {markAllButton}
        </Row>
      ) : null}
      <QueryState isLoading={notifications.isLoading} error={notifications.error} onRetry={() => notifications.refetch()} />
      {notifications.data && items.length === 0 ? <Empty title="Bildirim yok" description="Ders iptali, saat değişikliği, telafi ve veli yanıtları burada görünür." /> : null}
      {groups.map((group) => (
        <View key={group.day} style={{ gap: space.sm }}>
          <SectionTitle>{dayHeading(group.day)}</SectionTitle>
          <Card style={{ gap: 0, paddingVertical: space.xs }}>
            {group.items.map((item, i) => {
              const opensLesson = item.referenceType === 'lesson';
              const isUnread = !item.readAt;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${isUnread ? 'Okunmamış. ' : ''}${item.title}. ${item.body}`}
                  onPress={() => {
                    if (isUnread && item.type !== 'AttendanceMissing') markRead.mutate(item.id);
                    if (opensLesson) router.push(`/lesson/${item.referenceId}`);
                  }}
                  style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && { opacity: 0.6 }]}>
                  <View style={[styles.icon, !isUnread && { backgroundColor: colors.surfaceMuted }]}>
                    <SymbolView name={notificationIcon(item.type)} size={17} tintColor={isUnread ? colors.brandStrong : colors.muted} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Row style={{ justifyContent: 'space-between', gap: space.sm }}>
                      <Text style={[styles.title, !isUnread && { fontWeight: '600' }]} numberOfLines={2}>
                        {item.title}
                      </Text>
                      <Text style={styles.time}>{formatTime(item.createdAt)}</Text>
                    </Row>
                    <Text style={styles.body}>{item.body}</Text>
                  </View>
                  {isUnread ? <View style={styles.unreadDot} accessibilityElementsHidden /> : <View style={{ width: 8 }} />}
                </Pressable>
              );
            })}
          </Card>
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  count: { fontSize: 15, fontWeight: '600', color: colors.muted },
  row: { flexDirection: 'row', gap: space.md, paddingVertical: 12, alignItems: 'flex-start' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineStrong },
  icon: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.ink },
  time: { fontSize: 13, color: colors.muted, fontVariant: ['tabular-nums'] },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brand, marginTop: 6 },
});
