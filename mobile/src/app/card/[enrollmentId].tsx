// Bir öğrencinin tüm kartları, tarihleriyle. Tarih düzeltme ve karta elle ders yazma şimdilik web'de.
import { router, Stack, useLocalSearchParams } from 'expo-router';

import { cardNote, Holes, STATUS_TONE } from '@/components/card-parts';
import { Button, Card, Pill, type PillTone, QueryState, Row, Screen, SectionTitle, T } from '@/components/ui';
import { formatDateOnly, formatMoney, formatPeriod, isCyclePeriod } from '@/lib/format';
import { ATTENDANCE_LABELS, CARD_STATUS_LABEL, cardStatus, type CardCycle, type ReceivableStatus, unpaidCycles, useAttendanceCards } from '@/lib/queries';

const RECEIVABLE: Record<ReceivableStatus, { label: string; tone: PillTone }> = {
  Unpaid: { label: 'Ödenmedi', tone: 'danger' },
  Overdue: { label: 'Ödenmedi', tone: 'danger' },
  Partial: { label: 'Kısmi', tone: 'warning' },
  Paid: { label: 'Ödendi', tone: 'success' },
  Cancelled: { label: 'İptal', tone: 'neutral' },
};

const shortDate = (iso: string) => formatDateOnly(iso).split(' ').slice(0, 2).join(' ');

export default function CardScreen() {
  const { enrollmentId } = useLocalSearchParams<{ enrollmentId: string }>();
  const cards = useAttendanceCards();
  const card = cards.data?.cards.find((c) => c.enrollmentId === enrollmentId);
  const status = card ? cardStatus(card) : null;

  return (
    <Screen edges={['bottom']} refreshing={cards.isRefetching} onRefresh={() => cards.refetch()}>
      <Stack.Screen options={{ title: card?.studentName ?? 'Kart' }} />
      <QueryState isLoading={cards.isLoading} error={cards.error} onRetry={() => cards.refetch()} />
      {card && status ? (
        <>
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <T tone="title">{card.studentName}</T>
              <Pill label={CARD_STATUS_LABEL[status]} tone={STATUS_TONE[status]} />
            </Row>
            <T tone="muted">
              {card.instrumentName} · {card.teacherName}
            </T>
            <T tone="muted">{cardNote({ state: card.state, filled: card.filledInCurrent }, unpaidCycles(card)[0]?.receivable?.dueDate ?? null)}</T>
            {card.unpaidAmount > 0 ? <T tone="danger">Açık borç: {formatMoney(card.unpaidAmount, card.currency)}</T> : null}
            <Button label="Ödeme al" onPress={() => router.push(`/collect/${card.enrollmentId}`)} />
            <Button label="Öğrenci künyesi" tone="quiet" onPress={() => router.push(`/student/${card.studentId}`)} />
          </Card>
          <SectionTitle>Kartlar</SectionTitle>
          {[...card.cycles].reverse().map((cycle) => (
            <CycleCard key={cycle.number} cycle={cycle} />
          ))}
        </>
      ) : null}
      {cards.data && !card ? <T tone="muted">Kart bulunamadı.</T> : null}
    </Screen>
  );
}

function CycleCard({ cycle }: { cycle: CardCycle }) {
  const r = cycle.receivable;
  const look = r ? RECEIVABLE[r.status] : null;
  return (
    <Card>
      <Row style={{ justifyContent: 'space-between' }}>
        <T tone="title">
          {cycle.number}. kart{r && !isCyclePeriod(r.period) ? ` · ${formatPeriod(r.period)} aidatı` : ''}
        </T>
        {look ? <Pill label={look.label} tone={look.tone} /> : null}
      </Row>
      <Holes filled={cycle.filled.length} size={24} />
      {cycle.filled.map((lesson, i) => (
        <T key={`${lesson.lessonId ?? lesson.entryId}`} tone="muted">
          {i + 1}. ders · {shortDate(lesson.date)}
        </T>
      ))}
      {cycle.misses.map((lesson) => (
        <T key={`m-${lesson.lessonId ?? lesson.entryId}`} tone="muted" style={{ fontSize: 13 }}>
          {shortDate(lesson.date)} · {ATTENDANCE_LABELS[lesson.status]}
        </T>
      ))}
      {r ? (
        <T style={{ fontVariant: ['tabular-nums'] }}>
          {formatMoney(r.amount, r.currency)}
          {r.paid > 0 && r.paid < r.amount ? ` · ${formatMoney(r.paid, r.currency)} ödendi` : ''}
          {r.paidOn ? ` · ödeme ${shortDate(r.paidOn)}` : r.status !== 'Paid' ? ` · vade ${shortDate(r.dueDate)}` : ''}
        </T>
      ) : null}
    </Card>
  );
}
