// Yönetici Aidatlar: birebir öğrencinin delikli kartı (docs/10-decisions.md AD, AD18). Kartı ve
// durumunu sunucu kurar; burada çizilir. Durum dili web ile aynı dört kelime. "Ödeme al" yalnızca
// borçlu/yaklaşan kartta durur ve tek tahsilat yolu olan sade pencereyi açar.
// Grup dersi "Aylık aidatlar" listesi ve tam ödeme penceresi şimdilik web'dedir.
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';

import { cardNote, Holes, ORDER, STATUS_TONE } from '@/components/card-parts';
import { Button, Card, Empty, Field, HeroTitle, Pill, QueryState, Row, Screen, StatTile, T } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { formatMoney } from '@/lib/format';
import { CARD_STATUS_LABEL, type CardStatus, cardStatus, useAttendanceCards } from '@/lib/queries';

export default function AdminBilling() {
  const cards = useAttendanceCards();
  const [filter, setFilter] = useState<CardStatus | null>(null);
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    return (cards.data?.cards ?? [])
      .map((card) => ({ card, status: cardStatus(card) }))
      .filter(({ card }) => !needle || card.studentName.toLocaleLowerCase('tr-TR').includes(needle))
      .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.card.studentName.localeCompare(b.card.studentName, 'tr'));
  }, [cards.data, query]);

  const counts = rows.reduce<Record<CardStatus, number>>((acc, row) => ({ ...acc, [row.status]: acc[row.status] + 1 }), { owed: 0, soon: 0, ok: 0, new: 0 });
  const totalOwed = (cards.data?.cards ?? []).reduce((sum, card) => sum + card.unpaidAmount, 0);
  const visible = filter ? rows.filter((row) => row.status === filter) : rows;

  return (
    <Screen
      hero={
        <>
          <HeroTitle title="Aidatlar" subtitle="Birebir dersler · 4 ders bir kart" />
          <Row>
            <StatTile value={counts.owed} label="Ödenmedi" tone="danger" onPress={() => setFilter(filter === 'owed' ? null : 'owed')} />
            <StatTile value={counts.soon} label="Yaklaşıyor" tone="warning" onPress={() => setFilter(filter === 'soon' ? null : 'soon')} />
            <StatTile value={formatMoney(totalOwed)} label="Açık borç" tone="ink" />
          </Row>
        </>
      }
      refreshing={cards.isRefetching}
      onRefresh={() => cards.refetch()}>
      <Field label="Öğrenci ara" testID="billing-search" value={query} onChangeText={setQuery} placeholder="Ad soyad" autoCorrect={false} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
        {(['owed', 'soon', 'ok', 'new'] as CardStatus[]).map((status) => {
          const selected = filter === status;
          return (
            <Pressable
              key={status}
              testID={`billing-filter-${status}`}
              onPress={() => setFilter(selected ? null : status)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={{
                paddingHorizontal: space.md,
                paddingVertical: space.sm,
                borderRadius: radius.pill,
                borderWidth: 1.5,
                borderColor: selected ? colors.ink : colors.line,
                backgroundColor: colors.surface,
              }}>
              <Text style={{ fontWeight: '700', color: colors.ink }}>
                {CARD_STATUS_LABEL[status]} · {counts[status]}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <QueryState isLoading={cards.isLoading} error={cards.error} onRetry={() => cards.refetch()} />
      {cards.data && visible.length === 0 ? <Empty title="Bu filtrede öğrenci yok" /> : null}
      {visible.map(({ card, status }) => (
        <Card key={card.enrollmentId} onPress={() => router.push(`/card/${card.enrollmentId}`)}>
          <Row style={{ justifyContent: 'space-between' }}>
            <T tone="title" style={{ flex: 1 }} numberOfLines={1}>
              {card.studentName}
            </T>
            <Pill label={CARD_STATUS_LABEL[status]} tone={STATUS_TONE[status]} />
          </Row>
          <T tone="muted">
            {card.instrumentName} · {card.teacherName}
          </T>
          <Row style={{ justifyContent: 'space-between' }}>
            <Holes filled={card.filledInCurrent} />
            <T tone="muted" style={{ fontSize: 13, flexShrink: 1, textAlign: 'right' }} numberOfLines={2}>
              {cardNote(card, status)}
            </T>
          </Row>
          {status === 'owed' || status === 'soon' ? (
            <Button
              testID="billing-collect"
              label={card.unpaidAmount > 0 ? `Ödeme al · ${formatMoney(card.unpaidAmount, card.currency)}` : 'Ödeme al'}
              tone={status === 'owed' ? 'primary' : 'quiet'}
              onPress={() => router.push(`/collect/${card.enrollmentId}`)}
            />
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
