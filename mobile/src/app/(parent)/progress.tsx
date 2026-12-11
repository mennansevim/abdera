import { View } from 'react-native';

import { Card, Empty, QueryState, Row, Screen, SectionTitle, T } from '@/components/ui';
import { colors, space } from '@/constants/theme';
import { formatDayLong } from '@/lib/format';
import { useGuardianProgress } from '@/lib/queries';
import { StudentPicker, useSelectedStudent } from '@/lib/selected-student';

export default function ParentProgress() {
  const { student } = useSelectedStudent();
  const progress = useGuardianProgress(student?.studentId);
  const data = progress.data;

  return (
    <Screen title="Gelişim" subtitle={student?.firstName} refreshing={progress.isRefetching} onRefresh={() => progress.refetch()}>
      <StudentPicker />
      <QueryState isLoading={progress.isLoading} error={progress.error} onRetry={() => progress.refetch()} />
      {data ? (
        <Row>
          <Stat label="Geldi" value={data.presentCount} color={colors.successStrong} />
          <Stat label="Gelmedi" value={data.absentCount} color={colors.dangerStrong} />
          <Stat label="Mazeretli" value={data.excusedCount} color={colors.warningStrong} />
        </Row>
      ) : null}
      {data && data.entries.length === 0 ? <Empty title="Henüz ders notu yok" description="Öğretmen ders sonrası not yazınca burada görünür." /> : null}
      {data?.entries.length ? <SectionTitle>Öğretmen notları</SectionTitle> : null}
      {data?.entries.map((entry) => (
        <Card key={entry.id}>
          <T tone="title">{formatDayLong(entry.lessonStartAt)}</T>
          <T tone="muted">
            {entry.instrumentName} · {entry.teacherName}
          </T>
          {entry.parentComment ? <T>{entry.parentComment}</T> : null}
          <Detail label="Çalışılan" text={entry.practiced} />
          <Detail label="Ödev" text={entry.homework} />
          <Detail label="Sonraki hedef" text={entry.nextGoal} />
          <Detail label="Eser" text={entry.pieceTitle ? [entry.pieceTitle, entry.pieceComposer].filter(Boolean).join(' · ') : null} />
        </Card>
      ))}
    </Screen>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <Card style={{ flex: 1, alignItems: 'center', paddingVertical: space.md, gap: 0 }}>
      <T style={{ fontSize: 26, fontWeight: '800', color }}>{value}</T>
      <T tone="muted">{label}</T>
    </Card>
  );
}

function Detail({ label, text }: { label: string; text: string | null }) {
  if (!text) return null;
  return (
    <View>
      <T style={{ fontSize: 12, fontWeight: '700', color: colors.muted }}>{label}</T>
      <T>{text}</T>
    </View>
  );
}
