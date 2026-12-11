import { router } from 'expo-router';
import { useMemo, useState } from 'react';

import { Card, Empty, Field, Pill, QueryState, Row, Screen, T } from '@/components/ui';
import { useStudentOverviews } from '@/lib/queries';

export default function AdminStudents() {
  const students = useStudentOverviews();
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const rows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr-TR');
    return (students.data ?? [])
      .filter((s) => showInactive || s.student.status === 'Active')
      .filter((s) => !needle || `${s.student.firstName} ${s.student.lastName}`.toLocaleLowerCase('tr-TR').includes(needle))
      .sort((a, b) => `${a.student.firstName} ${a.student.lastName}`.localeCompare(`${b.student.firstName} ${b.student.lastName}`, 'tr'));
  }, [students.data, query, showInactive]);

  const activeCount = (students.data ?? []).filter((s) => s.student.status === 'Active').length;

  return (
    <Screen title="Öğrenciler" subtitle={students.data ? `${activeCount} aktif öğrenci` : undefined} refreshing={students.isRefetching} onRefresh={() => students.refetch()}>
      <Field label="Ara" testID="students-search" value={query} onChangeText={setQuery} placeholder="Ad soyad" autoCorrect={false} />
      <Card onPress={() => setShowInactive((v) => !v)} style={{ paddingVertical: 10 }}>
        <T tone="muted">{showInactive ? 'Pasif öğrencileri gizle' : 'Pasif öğrencileri de göster'}</T>
      </Card>
      <QueryState isLoading={students.isLoading} error={students.error} onRetry={() => students.refetch()} />
      {students.data && rows.length === 0 ? <Empty title="Öğrenci bulunamadı" /> : null}
      {rows.map(({ student, instruments }) => (
        <Card key={student.id} onPress={() => router.push(`/student/${student.id}`)}>
          <Row style={{ justifyContent: 'space-between' }}>
            <T tone="title" style={{ flex: 1 }} numberOfLines={1}>
              {student.firstName} {student.lastName}
            </T>
            {student.status === 'Inactive' ? <Pill label="Pasif" /> : null}
          </Row>
          {instruments.length ? <T tone="muted">{instruments.map((i) => i.instrumentName).join(' · ')}</T> : <T tone="muted">Aktif kurs yok</T>}
        </Card>
      ))}
    </Screen>
  );
}
