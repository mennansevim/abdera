// Veli: önümüzdeki dersler ve katılım yanıtı (Geliyor / Geç kalacak / Gelemiyor). Yanıt WhatsApp'taki
// hızlı yanıtla aynı kayda yazılır; gelemiyor/gecikecek öğretmene bildirim olarak düşer (sunucuda).
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Empty, HeroTitle, Message, Pill, QueryState, Row, Screen, SectionTitle, StatTile, T } from '@/components/ui';
import { space } from '@/constants/theme';
import { errorText } from '@/lib/api';
import { addDays, dayStartUtc, formatDayLong, formatDayShort, formatTime, schoolDate, todaySchool } from '@/lib/format';
import { type GuardianLesson, type RsvpResponse, useGuardianCalendar, useRespondRsvp } from '@/lib/queries';
import { StudentPicker, useSelectedStudent } from '@/lib/selected-student';
import { useNow } from '@/lib/use-now';

const RSVP_LABEL: Record<RsvpResponse, string> = {
  Unknown: 'Yanıt bekleniyor',
  Attending: 'Geliyor',
  AttendingLate: 'Geç kalacak',
  NotAttending: 'Gelemiyor',
};

export default function ParentLessons() {
  const { student, isLoading, error, refetch } = useSelectedStudent();
  const now = useNow();
  const today = todaySchool();
  const from = dayStartUtc(today);
  const to = dayStartUtc(addDays(today, 28));
  const calendar = useGuardianCalendar(student?.studentId, from, to);

  const lessons = (calendar.data ?? []).filter((l) => new Date(l.endAt).getTime() > now);
  const upcoming = lessons.filter((l) => l.status === 'Normal' || l.status === 'Makeup');
  const next = upcoming[0];
  const awaiting = upcoming.filter((l) => l.status === 'Normal' && l.rsvpResponse === 'Unknown' && new Date(l.startAt).getTime() > now).length;
  const byDay = new Map<string, GuardianLesson[]>();
  for (const lesson of lessons) {
    const key = schoolDate(lesson.startAt);
    byDay.set(key, [...(byDay.get(key) ?? []), lesson]);
  }

  return (
    <Screen
      hero={
        <>
          <HeroTitle
            title="Dersler"
            subtitle={student ? `${student.firstName} ${student.lastName}${student.instrumentName ? ` · ${student.instrumentName}` : ''}` : undefined}
          />
          <Row>
            <StatTile value={next ? formatTime(next.startAt) : '—'} label={next ? (schoolDate(next.startAt) === today ? 'Bugünkü ders' : formatDayShort(next.startAt)) : 'Sıradaki ders'} tone="brand" />
            <StatTile value={awaiting} label="Yanıt bekliyor" tone={awaiting ? 'warning' : 'ink'} />
          </Row>
        </>
      }
      refreshing={calendar.isRefetching}
      onRefresh={() => {
        refetch();
        calendar.refetch();
      }}>
      <StudentPicker />
      <QueryState isLoading={isLoading || calendar.isLoading} error={error ?? calendar.error} onRetry={() => calendar.refetch()} />
      {!isLoading && !student ? <Empty title="Kayıtlı öğrenci yok" description="Okul yönetimi kaydı tamamlayınca dersler burada görünür." /> : null}
      {student && calendar.data && lessons.length === 0 ? <Empty title="Önümüzdeki 4 haftada ders yok" /> : null}
      {[...byDay.entries()].map(([day, items]) => (
        <View key={day} style={{ gap: space.sm }}>
          <SectionTitle>{day === today ? 'Bugün' : formatDayLong(items[0].startAt)}</SectionTitle>
          {items.map((lesson) => (
            <LessonCard key={lesson.id} lesson={lesson} now={now} />
          ))}
        </View>
      ))}
    </Screen>
  );
}

function LessonCard({ lesson, now }: { lesson: GuardianLesson; now: number }) {
  const respond = useRespondRsvp();
  const [error, setError] = useState<string | null>(null);
  const cancelled = lesson.status === 'Cancelled' || lesson.status === 'Rescheduled';
  const canRespond = lesson.status === 'Normal' && new Date(lesson.startAt).getTime() > now;

  async function answer(response: Exclude<RsvpResponse, 'Unknown'>) {
    setError(null);
    try {
      await respond.mutateAsync({ lessonId: lesson.id, response });
    } catch (err) {
      setError(errorText(err, 'Yanıt kaydedilemedi.'));
    }
  }

  const tone = lesson.rsvpResponse === 'Attending' ? 'success' : lesson.rsvpResponse === 'NotAttending' ? 'danger' : lesson.rsvpResponse === 'AttendingLate' ? 'warning' : 'neutral';

  return (
    <Card style={cancelled ? { opacity: 0.6 } : undefined}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T tone="title">
          {formatTime(lesson.startAt)} – {formatTime(lesson.endAt)}
        </T>
        {cancelled ? <Pill label={lesson.status === 'Cancelled' ? 'İptal' : 'Taşındı'} tone="danger" /> : lesson.status === 'Makeup' ? <Pill label="Telafi" tone="brand" /> : null}
      </Row>
      <T tone="muted">
        {lesson.instrumentName} · {lesson.teacherName}
      </T>
      {canRespond ? (
        <>
          <Pill label={RSVP_LABEL[lesson.rsvpResponse]} tone={tone} />
          <Row style={{ marginTop: space.xs }}>
            <Button label="Geliyor" testID="rsvp-Attending" tone="quiet" style={{ flex: 1, paddingHorizontal: 6 }} selected={lesson.rsvpResponse === 'Attending'} onPress={() => answer('Attending')} disabled={respond.isPending} />
            <Button label="Geç kalacak" testID="rsvp-AttendingLate" tone="quiet" style={{ flex: 1, paddingHorizontal: 6 }} selected={lesson.rsvpResponse === 'AttendingLate'} onPress={() => answer('AttendingLate')} disabled={respond.isPending} />
            <Button label="Gelemiyor" testID="rsvp-NotAttending" tone="quiet" style={{ flex: 1, paddingHorizontal: 6 }} selected={lesson.rsvpResponse === 'NotAttending'} onPress={() => answer('NotAttending')} disabled={respond.isPending} />
          </Row>
        </>
      ) : null}
      {error ? <Message text={error} /> : null}
    </Card>
  );
}
