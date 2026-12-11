// Gün çizelgesi (Takvim ve Bugün ortak): solda saat sütunu, ortada durum noktalı ray, sağda ders.
// Durum tek yerden okunur (lessonPhase): iptal → soluk ve üstü çizili, yoklaması bekleyen → mor,
// şu an süren → canlı nokta, işlenmiş → yeşil. Bugünün çizelgesinde "Şimdi" çizgisi geçmiş ile
// geleceği ayırır. Satıra dokununca ders ekranı açılır; yoklama oradan girilir.
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ATTENDANCE_TONE, RSVP_PILL } from '@/components/lesson-list';
import { Pill } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { formatTime } from '@/lib/format';
import { ATTENDANCE_LABELS, type CalendarLesson, isAttendanceOpen, isCancelled } from '@/lib/queries';

export type LessonPhase = 'cancelled' | 'done' | 'waiting' | 'live' | 'upcoming';

export function lessonPhase(lesson: CalendarLesson, now = new Date()): LessonPhase {
  if (isCancelled(lesson.status)) return 'cancelled';
  if (lesson.attendanceStatus) return 'done';
  const start = new Date(lesson.startAt).getTime();
  const end = new Date(lesson.endAt).getTime();
  if (start <= now.getTime() && now.getTime() < end) return 'live';
  if (isAttendanceOpen(lesson.startAt, now)) return 'waiting';
  return 'upcoming';
}

// Yoklaması alınabilir ve alınmamış: süren ders de buraya girer (yoklama dersten 15 dk önce açılır).
export const needsAttendance = (lesson: CalendarLesson, now = new Date()) => {
  const phase = lessonPhase(lesson, now);
  return phase === 'waiting' || (phase === 'live' && isAttendanceOpen(lesson.startAt, now));
};

const DOT: Record<LessonPhase, string> = {
  cancelled: colors.lineStrong,
  done: colors.success,
  waiting: colors.brand,
  live: colors.accent,
  upcoming: colors.surface,
};

export function minutesUntil(iso: string, now = new Date()) {
  return Math.round((new Date(iso).getTime() - now.getTime()) / 60_000);
}

export function relativeStart(iso: string, now = new Date()) {
  const min = minutesUntil(iso, now);
  if (min <= 0) return 'başladı';
  if (min < 60) return `${min} dk sonra`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} sa ${m} dk sonra` : `${h} saat sonra`;
}

export function AgendaRow({ lesson, showTeacher, now = new Date(), last }: { lesson: CalendarLesson; showTeacher?: boolean; now?: Date; last?: boolean }) {
  const phase = lessonPhase(lesson, now);
  const cancelled = phase === 'cancelled';
  const rsvp = lesson.rsvpResponse && !cancelled ? RSVP_PILL[lesson.rsvpResponse] : undefined;
  const who = lesson.lessonGroupName ? `${lesson.lessonGroupName} · ${lesson.studentName}` : lesson.studentName;
  const detail = showTeacher ? `${lesson.instrumentName} · ${lesson.teacherName}` : lesson.instrumentName;
  const label = `${formatTime(lesson.startAt)}, ${who}, ${detail}`;

  return (
    <Pressable
      onPress={() => router.push(`/lesson/${lesson.id}`)}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <View style={styles.timeCol}>
        <Text style={[styles.start, cancelled && styles.struck]}>{formatTime(lesson.startAt)}</Text>
        <Text style={styles.end}>{formatTime(lesson.endAt)}</Text>
      </View>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: DOT[phase], borderColor: phase === 'upcoming' ? colors.lineStrong : DOT[phase] }]} />
        {!last ? <View style={styles.railLine} /> : null}
      </View>
      <View
        style={[
          styles.body,
          phase === 'waiting' && { borderColor: colors.brand, backgroundColor: colors.todayTint },
          phase === 'live' && { borderColor: colors.accent },
          cancelled && { opacity: 0.55 },
        ]}>
        <Text style={[styles.who, cancelled && styles.struck]} numberOfLines={2}>
          {who}
        </Text>
        <Text style={styles.detail} numberOfLines={1}>
          {detail}
        </Text>
        <View style={styles.pills}>
          {cancelled ? <Pill label={lesson.status === 'Cancelled' ? 'İptal' : 'Taşındı'} tone="danger" /> : null}
          {phase === 'live' ? <Pill label="Şu an" tone="brand" /> : null}
          {phase === 'waiting' ? <Pill label="Yoklama bekliyor" tone="brand" /> : null}
          {lesson.attendanceStatus ? <Pill label={ATTENDANCE_LABELS[lesson.attendanceStatus]} tone={ATTENDANCE_TONE[lesson.attendanceStatus]} /> : null}
          {lesson.status === 'Makeup' ? <Pill label="Telafi" tone="brand" /> : null}
          {rsvp ? <Pill label={rsvp.label} tone={rsvp.tone} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

// "Şimdi" çizgisi: yalnızca bugünün çizelgesinde, saati geçmiş dersler ile gelecek dersler arasında.
function NowLine({ now }: { now: Date }) {
  return (
    <View style={styles.nowRow} accessibilityLabel={`Şimdi ${formatTime(now.toISOString())}`}>
      <Text style={styles.nowText}>{formatTime(now.toISOString())}</Text>
      <View style={styles.nowDot} />
      <View style={styles.nowLine} />
    </View>
  );
}

export function Agenda({ lessons, showTeacher, now = new Date(), isToday }: { lessons: CalendarLesson[]; showTeacher?: boolean; now?: Date; isToday?: boolean }) {
  const sorted = [...lessons].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const nowIndex = isToday ? sorted.findIndex((l) => new Date(l.startAt).getTime() > now.getTime()) : -2;
  return (
    <View>
      {sorted.map((lesson, i) => (
        <View key={lesson.id}>
          {i === nowIndex && i > 0 ? <NowLine now={now} /> : null}
          <AgendaRow lesson={lesson} showTeacher={showTeacher} now={now} last={i === sorted.length - 1} />
        </View>
      ))}
      {isToday && nowIndex === -1 && sorted.length > 0 && new Date(sorted[sorted.length - 1].endAt).getTime() < now.getTime() ? <NowLine now={now} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch', minHeight: 72 },
  timeCol: { width: 52, paddingTop: 12, alignItems: 'flex-end' },
  start: { fontSize: 15, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  end: { fontSize: 12, color: colors.muted, fontVariant: ['tabular-nums'], marginTop: 2 },
  struck: { textDecorationLine: 'line-through', color: colors.muted },
  rail: { width: 28, alignItems: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, marginTop: 16 },
  railLine: { flex: 1, width: 2, backgroundColor: colors.line, marginTop: 4 },
  body: {
    flex: 1,
    marginBottom: space.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    gap: 2,
  },
  who: { fontSize: 16, fontWeight: '700', color: colors.ink },
  detail: { fontSize: 14, color: colors.muted },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  nowRow: { flexDirection: 'row', alignItems: 'center', marginBottom: space.sm },
  nowText: { width: 52, textAlign: 'right', fontSize: 12, fontWeight: '700', color: colors.accent, fontVariant: ['tabular-nums'] },
  nowDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent, marginLeft: 10, marginRight: 0 },
  nowLine: { flex: 1, height: 2, backgroundColor: colors.accent, marginLeft: 0 },
});
