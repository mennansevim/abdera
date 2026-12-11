// Öğrenci künyesi (salt okunur): haftalık ders programı ve veliler (arama / WhatsApp kısayolu).
// Künye düzenleme, kurs kaydı ve kişi silme web panelinde kalır.
import { Stack, useLocalSearchParams } from 'expo-router';
import { Linking } from 'react-native';

import { Button, Card, Empty, Pill, QueryState, Row, Screen, SectionTitle, T } from '@/components/ui';
import { formatDateOnly } from '@/lib/format';
import { DAY_NAMES_TR, useStudentGuardians, useStudentLessonSeries, useStudentOverviews } from '@/lib/queries';

export default function StudentScreen() {
  const { studentId } = useLocalSearchParams<{ studentId: string }>();
  const overviews = useStudentOverviews();
  const guardians = useStudentGuardians(studentId);
  const series = useStudentLessonSeries(studentId);
  const overview = overviews.data?.find((o) => o.student.id === studentId);
  const student = overview?.student;
  const activeSeries = (series.data ?? []).filter((s) => s.status === 'Active');
  const lastWeeks = overview?.recentAttendance ?? [];
  const present = lastWeeks.reduce((n, w) => n + w.presentCount, 0);
  const absent = lastWeeks.reduce((n, w) => n + w.absentCount, 0);

  return (
    <Screen edges={['bottom']} refreshing={guardians.isRefetching} onRefresh={() => Promise.all([overviews.refetch(), guardians.refetch(), series.refetch()])}>
      <Stack.Screen options={{ title: student ? `${student.firstName} ${student.lastName}` : 'Öğrenci' }} />
      <QueryState isLoading={overviews.isLoading} error={overviews.error} onRetry={() => overviews.refetch()} />
      {student ? (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <T tone="title">
              {student.firstName} {student.lastName}
            </T>
            <Pill label={student.status === 'Active' ? 'Aktif' : 'Pasif'} tone={student.status === 'Active' ? 'success' : 'neutral'} />
          </Row>
          {overview?.instruments.length ? <T tone="muted">{overview.instruments.map((i) => i.instrumentName).join(' · ')}</T> : null}
          {overview?.enrolledSince ? <T tone="muted">{formatDateOnly(overview.enrolledSince)} tarihinden beri</T> : null}
          {lastWeeks.length ? <T tone="muted">Son 4 hafta: {present} geldi · {absent} gelmedi</T> : null}
          {student.siblingDiscount ? <Pill label="Kardeş indirimi" tone="brand" /> : null}
        </Card>
      ) : null}

      <SectionTitle>Haftalık program</SectionTitle>
      <QueryState isLoading={series.isLoading} error={series.error} />
      {series.data && activeSeries.length === 0 ? <Empty title="Aktif ders programı yok" /> : null}
      {activeSeries.map((s) => (
        <Card key={s.id}>
          <T tone="title">
            {DAY_NAMES_TR[s.dayOfWeek] ?? s.dayOfWeek} {s.startTime.slice(0, 5)} · {s.durationMinutes} dk
          </T>
          <T tone="muted">
            {s.instrumentName} · {s.teacherName}
          </T>
        </Card>
      ))}

      <SectionTitle>Veliler</SectionTitle>
      <QueryState isLoading={guardians.isLoading} error={guardians.error} />
      {guardians.data && guardians.data.length === 0 ? <Empty title="Kayıtlı veli yok" /> : null}
      {guardians.data?.map((g) => {
        const digits = g.phoneNumber.replace(/[^\d+]/g, '');
        return (
          <Card key={g.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T tone="title">
                {g.firstName} {g.lastName}
              </T>
              {g.isPrimary ? <Pill label="Birincil" tone="brand" /> : null}
            </Row>
            <T tone="muted">
              {g.relationship ? `${g.relationship} · ` : ''}
              {g.phoneNumber}
            </T>
            <Row>
              <Button label="Ara" tone="quiet" style={{ flex: 1 }} onPress={() => Linking.openURL(`tel:${digits}`)} />
              <Button label="WhatsApp" tone="quiet" style={{ flex: 1 }} onPress={() => Linking.openURL(`https://wa.me/${digits.replace('+', '')}`)} />
            </Row>
          </Card>
        );
      })}
    </Screen>
  );
}
