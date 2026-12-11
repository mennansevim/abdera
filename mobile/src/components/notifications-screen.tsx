// Personelin ekran içi bildirimleri (zil). Derse bağlı bildirim (yoklama sorusu, veli yanıtı,
// ders değişikliği) dokununca dersi açar. "Öğrenci geldi mi?" okundu işaretiyle kapanmaz;
// yoklama girilince sunucu kapatır.
import { router } from 'expo-router';

import { Button, Card, Empty, Pill, QueryState, Row, Screen, T } from '@/components/ui';
import { formatDayShort, formatTime } from '@/lib/format';
import { useMarkAllNotificationsRead, useMarkNotificationRead, useStaffNotifications } from '@/lib/queries';

export function NotificationsScreen() {
  const notifications = useStaffNotifications();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const items = notifications.data?.items ?? [];
  const unread = notifications.data?.unreadCount ?? 0;

  return (
    <Screen
      title="Bildirimler"
      subtitle={unread ? `${unread} okunmamış` : undefined}
      refreshing={notifications.isRefetching}
      onRefresh={() => notifications.refetch()}
      right={unread ? <Button label="Tümü okundu" tone="quiet" onPress={() => markAll.mutate()} loading={markAll.isPending} /> : undefined}>
      <QueryState isLoading={notifications.isLoading} error={notifications.error} onRetry={() => notifications.refetch()} />
      {notifications.data && items.length === 0 ? <Empty title="Bildirim yok" /> : null}
      {items.map((item) => {
        const opensLesson = item.referenceType === 'lesson';
        return (
          <Card
            key={item.id}
            onPress={() => {
              if (!item.readAt && item.type !== 'AttendanceMissing') markRead.mutate(item.id);
              if (opensLesson) router.push(`/lesson/${item.referenceId}`);
            }}
            style={item.readAt ? { opacity: 0.7 } : undefined}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T tone="title" style={{ flex: 1 }}>
                {item.title}
              </T>
              {!item.readAt ? <Pill label="Yeni" tone="brand" /> : null}
            </Row>
            <T>{item.body}</T>
            <T tone="muted" style={{ fontSize: 12 }}>
              {formatDayShort(item.createdAt)} {formatTime(item.createdAt)}
            </T>
          </Card>
        );
      })}
    </Screen>
  );
}
