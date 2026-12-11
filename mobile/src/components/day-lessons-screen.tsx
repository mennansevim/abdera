// Bugün ekranı (öğretmen ve yönetici ortak): bugünün dersleri, yoklaması bekleyenler üstte vurgulu.
import { LessonsByDay } from '@/components/lesson-list';
import { HeroTitle, QueryState, Row, Screen, StatTile } from '@/components/ui';
import { addDays, dayStartUtc, formatDayLong, todaySchool } from '@/lib/format';
import { isAttendanceOpen, useCalendar } from '@/lib/queries';
import { displayName, useSession } from '@/lib/session';

export function TodayScreen({ showTeacher }: { showTeacher?: boolean }) {
  const { session } = useSession();
  const today = todaySchool();
  const calendar = useCalendar(dayStartUtc(today), dayStartUtc(addDays(today, 1)));
  const lessons = calendar.data ?? [];
  const waiting = lessons.filter((l) => l.status !== 'Cancelled' && l.status !== 'Rescheduled' && !l.attendanceStatus && isAttendanceOpen(l.startAt)).length;
  const first = displayName(session).split(' ')[0];
  const active = lessons.filter((l) => l.status !== 'Cancelled' && l.status !== 'Rescheduled');
  const done = active.filter((l) => l.attendanceStatus).length;

  return (
    <Screen
      hero={
        <>
          <HeroTitle title={`Merhaba ${first}`} subtitle={formatDayLong(new Date().toISOString())} />
          <Row>
            <StatTile value={active.length} label="Ders" />
            <StatTile value={waiting} label="Yoklama bekliyor" tone={waiting ? 'brand' : 'ink'} />
            <StatTile value={done} label="Yoklandı" tone="success" />
          </Row>
        </>
      }
      refreshing={calendar.isRefetching}
      onRefresh={() => calendar.refetch()}>
      <QueryState isLoading={calendar.isLoading} error={calendar.error} onRetry={() => calendar.refetch()} />
      {calendar.data ? <LessonsByDay lessons={lessons} showTeacher={showTeacher} emptyTitle="Bugün ders yok" /> : null}
    </Screen>
  );
}

// Pazartesiden başlayan hafta (öğretmen ödeme haftası da Pzt-Cmt; burada pazar da gösterilir).
export function WeekScreen({ showTeacher }: { showTeacher?: boolean }) {
  const today = todaySchool();
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const monday = addDays(today, -weekday);
  const calendar = useCalendar(dayStartUtc(monday), dayStartUtc(addDays(monday, 7)));
  return (
    <Screen title="Bu hafta" refreshing={calendar.isRefetching} onRefresh={() => calendar.refetch()}>
      <QueryState isLoading={calendar.isLoading} error={calendar.error} onRetry={() => calendar.refetch()} />
      {calendar.data ? <LessonsByDay lessons={calendar.data} showTeacher={showTeacher} emptyTitle="Bu hafta ders yok" /> : null}
    </Screen>
  );
}
