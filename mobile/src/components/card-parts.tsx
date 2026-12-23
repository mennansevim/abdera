// Delikli kartın ortak parçaları: yönetici Aidatlar listesi, kart ekranı ve veli Aidat ekranı.
import { Text, View } from 'react-native';

import { Pill, type PillTone, Row, T } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { formatDateOnly } from '@/lib/format';
import { CARD_STATUS_LABEL, type CardState, type CardStatus, cardStatus } from '@/lib/queries';

export const STATUS_TONE: Record<CardStatus, PillTone> = { owed: 'danger', soon: 'warning', ok: 'success', new: 'neutral' };
export const ORDER: Record<CardStatus, number> = { owed: 0, soon: 1, ok: 2, new: 3 };

const daysSince = (isoDate: string) => Math.floor((Date.now() - new Date(`${isoDate}T00:00:00+03:00`).getTime()) / 86_400_000);

// dueDate: en eski ödenmemiş dönemin vadesi.
export function cardNote(card: { state: CardState; filled: number }, dueDate: string | null) {
  if (card.state === 'Unpaid') {
    if (!dueDate) return null;
    const late = daysSince(dueDate);
    return late > 0 ? `${late} gün gecikti` : late === 0 ? 'vadesi bugün' : `vade ${formatDateOnly(dueDate)}`;
  }
  if (card.state === 'AwaitingPayment') return 'yeni kart başlıyor';
  if (card.state === 'LastLesson') return '1 ders kaldı';
  if (card.state === 'NextPrepaid') return 'sonraki kart peşin';
  if (card.state === 'InProgress') return `${4 - card.filled} ders hakkı`;
  return 'ilk ders yazılmadı';
}

export function Holes({ filled, size = 28 }: { filled: number; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }} accessibilityLabel={`4 dersin ${filled} tanesi işlendi`}>
      {[0, 1, 2, 3].map((i) => (
        <View
          key={i}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: i < filled ? colors.success : 'transparent',
            borderWidth: i < filled ? 0 : 2,
            borderStyle: 'dashed',
            borderColor: colors.line,
          }}>
          <Text style={{ color: i < filled ? '#fff' : colors.muted, fontWeight: '700', fontSize: 12 }}>{i < filled ? '✓' : i + 1}</Text>
        </View>
      ))}
    </View>
  );
}

function Coin({ status, size = 34 }: { status: CardStatus; size?: number }) {
  const look =
    status === 'owed'
      ? { bg: colors.danger, fg: '#fff', border: colors.danger, dashed: false }
      : status === 'new'
        ? { bg: 'transparent', fg: colors.muted, border: colors.muted, dashed: true }
        : { bg: colors.successSoft, fg: colors.successStrong, border: colors.success, dashed: false };
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: look.bg,
        borderWidth: 2,
        borderStyle: look.dashed ? 'dashed' : 'solid',
        borderColor: look.border,
      }}>
      <Text style={{ color: look.fg, fontWeight: '800', fontSize: 15 }}>₺</Text>
    </View>
  );
}

export const cardBorder = (status: CardStatus) => (status === 'owed' ? { borderWidth: 1, borderColor: colors.danger } : undefined);

// Web'deki kartla aynı düzen (docs/10-decisions.md BC): ad + kaçıncı kart, 4 delik, para yuvası, durum.
export function PunchCard({ studentName, instrumentName, teacherName, card }: {
  studentName: string;
  instrumentName: string;
  teacherName: string;
  card: { number: number; filled: number; state: CardState; dueDate: string | null };
}) {
  const status = cardStatus(card);
  return (
    <>
      <Row style={{ justifyContent: 'space-between' }}>
        <T tone="title" style={{ flex: 1 }} numberOfLines={1}>
          {studentName}
        </T>
        {card.number > 0 ? <T tone="muted">{card.number}. kart</T> : null}
      </Row>
      <T tone="muted">
        {instrumentName} · {teacherName}
      </T>
      <Row>
        <Holes filled={card.filled} />
        {/* iOS tek kenara noktalı çizgi çizmez: dört kenarlı kutunun yalnızca üst çizgisi görünür bırakılır. */}
        <View style={{ flex: 1, height: 2, overflow: 'hidden', marginHorizontal: space.xs }}>
          <View style={{ height: 8, borderWidth: 2, borderStyle: 'dotted', borderColor: colors.line }} />
        </View>
        <Coin status={status} />
      </Row>
      <Row style={{ justifyContent: 'space-between' }}>
        <Pill label={CARD_STATUS_LABEL[status]} tone={STATUS_TONE[status]} />
        <T tone="muted" style={{ fontSize: 13, flexShrink: 1, textAlign: 'right' }} numberOfLines={2}>
          {cardNote(card, card.dueDate)}
        </T>
      </Row>
    </>
  );
}
