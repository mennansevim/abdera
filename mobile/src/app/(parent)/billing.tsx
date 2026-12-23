// Veli aidat görünümü: salt okunur (online ödeme kapsam dışı, CLAUDE.md). Havale için sanal IBAN
// gösterilir; gelen havaleyi sunucu otomatik eşler (docs/12-bank-integration.md).
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';

import { cardBorder, PunchCard } from '@/components/card-parts';
import { Button, Card, Empty, Pill, type PillTone, QueryState, Row, Screen, SectionTitle, T } from '@/components/ui';
import { formatDateOnly, formatLastDay, formatMoney, formatPeriod } from '@/lib/format';
import { cardStatus, type ReceivableStatus, useGuardianBilling } from '@/lib/queries';

const STATUS: Record<ReceivableStatus, { label: string; tone: PillTone }> = {
  Unpaid: { label: 'Ödenmedi', tone: 'warning' },
  Overdue: { label: 'Gecikti', tone: 'danger' },
  Partial: { label: 'Kısmi ödendi', tone: 'warning' },
  Paid: { label: 'Ödendi', tone: 'success' },
  Cancelled: { label: 'İptal', tone: 'neutral' },
};

const remainingOf = (r: { amount: number; totalPaid: number }) => Math.max(0, r.amount - r.totalPaid);

export default function ParentBilling() {
  const billing = useGuardianBilling();
  const [copied, setCopied] = useState(false);
  const data = billing.data;
  // Web panelindeki "Ödenecek tutar" ile aynı: açık aidatların KALAN kısmı.
  const open = (data?.enrollments ?? []).flatMap((e) => e.receivables).filter((r) => r.status !== 'Paid' && r.status !== 'Cancelled');
  const openTotal = open.reduce((sum, r) => sum + remainingOf(r), 0);
  const studentNames = new Map((data?.enrollments ?? []).map((e) => [e.studentId, e.studentName]));

  return (
    <Screen title="Aidat" refreshing={billing.isRefetching} onRefresh={() => billing.refetch()}>
      <QueryState isLoading={billing.isLoading} error={billing.error} onRetry={() => billing.refetch()} />
      {open.length ? (
        <Card>
          <T tone="muted">Ödenecek tutar</T>
          <T tone="title" style={{ fontVariant: ['tabular-nums'] }}>
            {formatMoney(openTotal, open[0].currency)}
          </T>
        </Card>
      ) : null}
      {data?.virtualIban ? (
        <Card>
          <T tone="muted">Havale için IBAN</T>
          <T tone="title" style={{ fontVariant: ['tabular-nums'] }}>
            {data.virtualIban.iban}
          </T>
          <Button
            label={copied ? 'Kopyalandı' : 'IBAN’ı kopyala'}
            tone="quiet"
            onPress={async () => {
              await Clipboard.setStringAsync(data.virtualIban!.iban.replace(/\s/g, ''));
              setCopied(true);
            }}
          />
        </Card>
      ) : null}
      {data && data.enrollments.length === 0 ? <Empty title="Aidat kaydı yok" /> : null}
      {data?.enrollments.map((enrollment) => {
        const rows = enrollment.receivables.filter((r) => r.status !== 'Cancelled').sort((a, b) => b.dueDate.localeCompare(a.dueDate));
        return (
          <Card key={enrollment.enrollmentId} style={enrollment.card ? cardBorder(cardStatus(enrollment.card)) : undefined}>
            {enrollment.card ? (
              <PunchCard studentName={enrollment.studentName} instrumentName={enrollment.instrumentName} teacherName={enrollment.teacherName} card={enrollment.card} />
            ) : (
              <>
                <T tone="title">{enrollment.studentName}</T>
                <T tone="muted">
                  {enrollment.instrumentName} · {enrollment.teacherName}
                </T>
              </>
            )}
            {rows.length === 0 ? <T tone="muted">Açılmış aidat yok.</T> : null}
            {rows.map((r) => (
              <Row key={r.id} style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
                <Row style={{ flex: 1, flexWrap: 'wrap' }}>
                  <T style={{ fontWeight: '700' }}>{formatPeriod(r.period)}</T>
                  <T tone="muted">vade {formatDateOnly(r.dueDate)}</T>
                </Row>
                <Row>
                  <T style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>{formatMoney(r.status === 'Paid' ? r.totalPaid : remainingOf(r), r.currency)}</T>
                  <Pill label={STATUS[r.status].label} tone={STATUS[r.status].tone} />
                </Row>
              </Row>
            ))}
          </Card>
        );
      })}
      {data?.makeupCredits.length ? (
        <>
          <SectionTitle>Telafi hakları</SectionTitle>
          {data.makeupCredits.map((credit) => (
            <Card key={credit.id}>
              {studentNames.size > 1 && studentNames.has(credit.studentId) ? <T tone="title">{studentNames.get(credit.studentId)}</T> : null}
              <T>Son gün: {formatLastDay(credit.expiresAt)}</T>
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}
