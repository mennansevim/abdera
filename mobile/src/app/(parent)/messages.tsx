// Okulun WhatsApp'tan veliye gönderdiği mesajların salt okunur dökümü.
import { Card, Empty, QueryState, Screen, T } from '@/components/ui';
import { colors } from '@/constants/theme';
import { formatDayShort, formatTime } from '@/lib/format';
import { useGuardianMessages } from '@/lib/queries';

export default function ParentMessages() {
  const messages = useGuardianMessages();
  return (
    <Screen title="Mesajlar" subtitle="Okulun WhatsApp mesajları" refreshing={messages.isRefetching} onRefresh={() => messages.refetch()}>
      <QueryState isLoading={messages.isLoading} error={messages.error} onRetry={() => messages.refetch()} />
      {messages.data && messages.data.length === 0 ? <Empty title="Henüz mesaj yok" /> : null}
      {messages.data?.map((message) => {
        const inbound = message.direction === 'Inbound';
        const at = message.sentAt ?? message.createdAt;
        return (
          <Card
            key={message.id}
            tint={inbound ? colors.brandSoft : undefined}
            style={{ alignSelf: inbound ? 'flex-end' : 'flex-start', maxWidth: '88%' }}>
            <T>{message.body}</T>
            <T tone="muted" style={{ fontSize: 12 }}>
              {inbound ? 'Sen · ' : 'Okul · '}
              {formatDayShort(at)} {formatTime(at)}
            </T>
          </Card>
        );
      })}
    </Screen>
  );
}
