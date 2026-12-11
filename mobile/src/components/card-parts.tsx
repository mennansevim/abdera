// Delikli kartın ortak parçaları (Aidatlar listesi ve kart ekranı).
import { Text, View } from 'react-native';

import { type PillTone } from '@/components/ui';
import { colors } from '@/constants/theme';
import { type AttendanceCard, type CardStatus, unpaidCycles } from '@/lib/queries';

export const STATUS_TONE: Record<CardStatus, PillTone> = { owed: 'danger', soon: 'warning', ok: 'success', new: 'neutral' };
export const ORDER: Record<CardStatus, number> = { owed: 0, soon: 1, ok: 2, new: 3 };

const daysSince = (isoDate: string) => Math.floor((Date.now() - new Date(`${isoDate}T00:00:00+03:00`).getTime()) / 86_400_000);

export function cardNote(card: AttendanceCard, status: CardStatus) {
  if (status === 'owed') {
    const receivable = unpaidCycles(card)[0]?.receivable;
    if (!receivable) return null;
    const late = daysSince(receivable.dueDate);
    return late > 0 ? `${late} gün gecikti` : late === 0 ? 'vadesi bugün' : 'vadesi yaklaşıyor';
  }
  if (card.state === 'AwaitingPayment') return 'yeni kart başlıyor';
  if (card.state === 'LastLesson') return '1 ders kaldı';
  if (card.state === 'NextPrepaid') return 'sonraki kart peşin';
  if (card.state === 'InProgress') return `${4 - card.filledInCurrent} ders hakkı`;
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
