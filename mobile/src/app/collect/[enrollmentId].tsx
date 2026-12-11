// "Ödeme al" sade pencere - web'deki QuickCollect'in birebir karşılığı (docs/10-decisions.md AD16,
// AD17): yalnızca tarih + tutar. Tutarı sunucu hesaplar (collection-preview), istemci gördüğü toplamı
// expectedTotal olarak teyit eder. Az alınırsa tek dönemde kalan borç kalır (partialAmount), birden
// çok dönemde fark indirim yazılır (agreedTotal). Tek tahsilat yolu: POST .../collections.
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';

import { Button, Card, Field, Message, QueryState, Row, Screen, T } from '@/components/ui';
import { errorText } from '@/lib/api';
import { cycleKey, formatMoney, formatPeriod, todaySchool } from '@/lib/format';
import { collectPeriods, useAttendanceCards, useCollect, useCollectionPreview } from '@/lib/queries';

export default function CollectScreen() {
  const { enrollmentId } = useLocalSearchParams<{ enrollmentId: string }>();
  const cards = useAttendanceCards();
  const card = cards.data?.cards.find((c) => c.enrollmentId === enrollmentId);
  const periods = useMemo(() => (card ? [...collectPeriods(card, cycleKey)].sort() : []), [card]);
  const labels = useMemo(() => {
    const map: Record<string, string> = {};
    card?.cycles.forEach((cycle) => {
      if (cycle.receivable) map[cycle.receivable.period] = `${cycle.number}. kart`;
    });
    if (card && !map[cycleKey(card.currentCycle + 1)]) map[cycleKey(card.currentCycle + 1)] = `${card.currentCycle + 1}. kart · sıradaki 4 ders`;
    return map;
  }, [card]);

  const preview = useCollectionPreview(enrollmentId, periods);
  const quote = preview.data;
  const collect = useCollect();
  const [paymentDate, setPaymentDate] = useState(todaySchool());
  const [amountText, setAmountText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const total = quote?.total ?? 0;
  const text = amountText ?? (quote ? String(total) : '');
  const amount = Number(text.replace(',', '.'));
  const valid = Number.isFinite(amount) && amount > 0 && amount <= total;
  const less = valid && amount < total;
  const blocked = !!quote && quote.blockers.length > 0;
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(paymentDate) && paymentDate <= todaySchool();

  async function submit() {
    if (!quote || !valid || blocked || !dateValid) return;
    setError(null);
    try {
      const result = await collect.mutateAsync({
        enrollmentId,
        periods,
        discounts: { sibling: quote.defaults.sibling, multiCourse: quote.defaults.multiCourse, prepay: false, manualPercent: quote.defaults.manualPercent },
        paymentDate,
        method: 'Cash',
        expectedTotal: quote.total,
        partialAmount: less && periods.length === 1 ? amount : undefined,
        agreedTotal: less && periods.length > 1 ? amount : undefined,
      });
      setDone(`${card?.studentName ?? ''}: ${formatMoney(result.total, result.currency)} tahsil edildi`);
      setTimeout(() => router.back(), 1200);
    } catch (err) {
      setError(errorText(err, 'Tahsilat kaydedilemedi.'));
    }
  }

  return (
    <Screen edges={['bottom']}>
      <QueryState isLoading={cards.isLoading || preview.isLoading} error={cards.error ?? preview.error} onRetry={() => preview.refetch()} />
      {card ? <T tone="title">{card.studentName}</T> : null}
      {quote ? (
        <Card>
          {quote.rows.map((row) => (
            <Row key={row.period} style={{ justifyContent: 'space-between' }}>
              <T style={{ fontWeight: '700', flex: 1 }}>{labels[row.period] ?? formatPeriod(row.period)}</T>
              {row.blockedReason ? <T tone="danger">{row.blockedReason}</T> : <T style={{ fontVariant: ['tabular-nums'] }}>{formatMoney(row.due, quote.currency)}</T>}
            </Row>
          ))}
        </Card>
      ) : null}
      <Field label="Tarih" testID="collect-date" value={paymentDate} onChangeText={setPaymentDate} placeholder="YYYY-AA-GG" keyboardType="numbers-and-punctuation" hint={!dateValid ? 'Tarih YYYY-AA-GG biçiminde ve bugünden ileri olmamalı.' : undefined} />
      <Field label="Tutar (₺)" testID="collect-amount" value={text} onChangeText={setAmountText} keyboardType="decimal-pad" editable={!!quote} />
      {quote && amount > total ? <Message text={`Tutar ${formatMoney(total, quote.currency)} değerini aşamaz.`} /> : null}
      {quote && less ? (
        <Message
          tone="warning"
          text={
            periods.length === 1
              ? `Kalan ${formatMoney(total - amount, quote.currency)} borç olarak kalır.`
              : `Dönemler ödendi sayılır; ${formatMoney(total - amount, quote.currency)} fark indirim olarak yazılır.`
          }
        />
      ) : null}
      {blocked ? <Message text={quote!.blockers.join(' ')} /> : null}
      {error ? <Message text={error} testID="collect-error" /> : null}
      {done ? <Message tone="success" text={done} testID="collect-done" /> : null}
      <Button
        testID="collect-submit"
        label={quote && valid ? `${formatMoney(amount, quote.currency)} al` : 'Ödeme al'}
        onPress={submit}
        disabled={!quote || !valid || blocked || !dateValid || !!done}
        loading={collect.isPending}
      />
    </Screen>
  );
}
