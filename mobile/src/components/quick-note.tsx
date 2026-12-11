// Geldi yorumunun kısayolları - web'deki QuickNoteBar'ın (frontend/src/components/quick-note-bar.tsx)
// mobil karşılığı: "Bu ders nasıldı?" derecesi ve hızlı not cümleleri. Cümle dokununca yoruma
// eklenir/çıkarılır; öğretmen dereceyi kendisi seçmediyse cümlenin önerdiği derece seçilir.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space } from '@/constants/theme';
import { LESSON_RATINGS } from '@/lib/queries';

export const NOTE_PHRASES = [
  'Verimli bir ders oldu.',
  'Ödevini yapmış.',
  'Ödevini yapmamış.',
  'Evde daha çok çalışmalı.',
  'Belirgin ilerleme var.',
  'Dikkati dağınıktı.',
] as const;

// Web ile aynı eşleme; sunucu derecesiz eski notlarda aynı cümlelerden çıkarım yapar (GrowthTrack.InferRating).
export const PHRASE_RATINGS: Record<string, number> = {
  'Belirgin ilerleme var.': 5,
  'Verimli bir ders oldu.': 4,
  'Ödevini yapmış.': 4,
  'Ödevini yapmamış.': 2,
  'Evde daha çok çalışmalı.': 2,
  'Dikkati dağınıktı.': 2,
};

export function toggleSentence(text: string, sentence: string): string {
  if (text.includes(sentence)) return text.replace(sentence, '').replace(/\s{2,}/g, ' ').trim();
  const trimmed = text.trim();
  return trimmed ? `${trimmed} ${sentence}` : sentence;
}

export function PhraseChips({ note, onToggle }: { note: string; onToggle: (phrase: string, adding: boolean) => void }) {
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.title}>Hızlı not</Text>
      <View style={styles.chips}>
        {NOTE_PHRASES.map((phrase) => {
          const active = note.includes(phrase);
          return (
            <Pressable
              key={phrase}
              testID={`phrase-${NOTE_PHRASES.indexOf(phrase)}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onToggle(phrase, !active)}
              style={[styles.chip, active && styles.chipActive]}>
              <Text style={[styles.chipText, active && { color: colors.brandStrong }]}>{phrase.replace(/\.$/, '')}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const RATING_TONE = {
  down: { bg: colors.dangerSoft, fg: colors.dangerStrong },
  flat: { bg: colors.surfaceMuted, fg: colors.ink },
  up: { bg: colors.successSoft, fg: colors.successStrong },
} as const;

export function RatingPicker({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.title}>Bu ders nasıldı?</Text>
      <View style={styles.ratingRow} accessibilityRole="radiogroup">
        {LESSON_RATINGS.map((item) => {
          const selected = item.value === value;
          const tone = RATING_TONE[item.tone];
          return (
            <Pressable
              key={item.value}
              testID={`rating-${item.value}`}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={item.label}
              onPress={() => onChange(item.value)}
              style={[styles.rating, selected && { backgroundColor: tone.bg, borderColor: tone.fg }]}>
              <Text style={[styles.ratingGlyph, { color: selected ? tone.fg : colors.muted }]}>{item.glyph}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.ratingLabel, selected && { color: tone.fg }]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 13, fontWeight: '700', color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 12, paddingVertical: 7 },
  chipActive: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  ratingRow: { flexDirection: 'row', gap: 6 },
  rating: {
    flex: 1,
    minHeight: 54,
    borderRadius: radius.control,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
    gap: 2,
  },
  ratingGlyph: { fontSize: 12, fontWeight: '800', letterSpacing: -1 },
  ratingLabel: { fontSize: 12, fontWeight: '700', color: colors.ink },
});
