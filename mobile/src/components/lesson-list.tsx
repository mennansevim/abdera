// Personelin ders listesi (öğretmen: kendi dersleri - sunucu süzer; yönetici: herkesinki).
// Satıra dokununca ders ekranı açılır; yoklama oradan girilir.
import { router } from 'expo-router';
import { View } from 'react-native';

import { Card, Empty, Pill, type PillTone, Row, SectionTitle, T } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { formatDayLong, formatTime, schoolDate, todaySchool } from '@/lib/format';
import { ATTENDANCE_LABELS, type AttendanceStatus, type CalendarLesson, isAttendanceOpen, type RsvpResponse } from '@/lib/queries';

export const RSVP_PILL: Partial<Record<RsvpResponse, { label: string; tone: PillTone }>> = {
  Attending: { label: 'Geliyor', tone: 'success' },
  AttendingLate: { label: 'Geç kalacak', tone: 'warning' },
  NotAttending: { label: 'Gelmiyor', tone: 'danger' },
};

export const ATTENDANCE_TONE: Record<AttendanceStatus, PillTone> = { Present: 'success', Absent: 'danger', Excused: 'warning' };

export function LessonCard({ lesson, showTeacher }: { lesson: CalendarLesson; showTeacher?: boolean }) {
  const cancelled = lesson.status === 'Cancelled' || lesson.status === 'Rescheduled';
  const rsvp = lesson.rsvpResponse ? RSVP_PILL[lesson.rsvpResponse] : undefined;
  const awaitingAttendance = !cancelled && !lesson.attendanceStatus && isAttendanceOpen(lesson.startAt);

  return (
    <Card onPress={() => router.push(`/lesson/${lesson.id}`)} style={[cancelled && { opacity: 0.55 }, awaitingAttendance && { borderColor: colors.brand }]}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T tone="title" style={{ fontVariant: ['tabular-nums'], flexShrink: 1 }} numberOfLines={1}>
          {formatTime(lesson.startAt)} – {formatTime(lesson.endAt)}
        </T>
        {cancelled ? (
          <Pill label={lesson.status === 'Cancelled' ? 'İptal' : 'Taşındı'} tone="danger" />
        ) : lesson.attendanceStatus ? (
          <Pill label={ATTENDANCE_LABELS[lesson.attendanceStatus]} tone={ATTENDANCE_TONE[lesson.attendanceStatus]} />
        ) : awaitingAttendance ? (
          <Pill label="Yoklama bekliyor" tone="brand" />
        ) : null}
      </Row>
      <T style={{ fontWeight: '700' }} numberOfLines={2}>{lesson.lessonGroupName ? `${lesson.lessonGroupName} · ${lesson.studentName}` : lesson.studentName}</T>
      <Row style={{ flexWrap: 'wrap' }}>
        <T tone="muted">{showTeacher ? `${lesson.instrumentName} · ${lesson.teacherName}` : lesson.instrumentName}</T>
        {lesson.status === 'Makeup' ? <Pill label="Telafi" tone="brand" /> : null}
        {rsvp && !cancelled ? <Pill label={rsvp.label} tone={rsvp.tone} /> : null}
      </Row>
    </Card>
  );
}

export function LessonsByDay({ lessons, showTeacher, emptyTitle }: { lessons: CalendarLesson[]; showTeacher?: boolean; emptyTitle: string }) {
  if (lessons.length === 0) return <Empty title={emptyTitle} />;
  const today = todaySchool();
  const byDay = new Map<string, CalendarLesson[]>();
  for (const lesson of [...lessons].sort((a, b) => a.startAt.localeCompare(b.startAt))) {
    const key = schoolDate(lesson.startAt);
    byDay.set(key, [...(byDay.get(key) ?? []), lesson]);
  }
  return (
    <>
      {[...byDay.entries()].map(([day, items]) => (
        <View key={day} style={{ gap: space.sm }}>
          <SectionTitle>{day === today ? `Bugün · ${formatDayLong(items[0].startAt)}` : formatDayLong(items[0].startAt)}</SectionTitle>
          {items.map((lesson) => (
            <LessonCard key={lesson.id} lesson={lesson} showTeacher={showTeacher} />
          ))}
        </View>
      ))}
    </>
  );
}
