// Velinin birden fazla çocuğu olabilir; seçili çocuk veli sekmeleri arasında ortak tutulur.
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';

import { colors, radius, space } from '@/constants/theme';
import { type GuardianStudent, useGuardianStudents } from './queries';

const Ctx = createContext<{ selectedId: string | null; setSelectedId: (id: string) => void } | null>(null);

export function SelectedStudentProvider({ children }: { children: ReactNode }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  return <Ctx.Provider value={{ selectedId, setSelectedId }}>{children}</Ctx.Provider>;
}

export function useSelectedStudent(): { student: GuardianStudent | undefined; students: GuardianStudent[]; isLoading: boolean; error: unknown; refetch: () => void; select: (id: string) => void } {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('SelectedStudentProvider missing');
  const query = useGuardianStudents();
  const students = query.data ?? [];
  const student = students.find((s) => s.studentId === ctx.selectedId) ?? students[0];
  return { student, students, isLoading: query.isLoading, error: query.error, refetch: query.refetch, select: ctx.setSelectedId };
}

export function StudentPicker() {
  const { student, students, select } = useSelectedStudent();
  if (students.length < 2) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
      {students.map((s) => {
        const selected = s.studentId === student?.studentId;
        return (
          <Pressable
            key={s.studentId}
            testID={`student-${s.firstName}`}
            onPress={() => select(s.studentId)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            style={{
              paddingHorizontal: space.lg,
              paddingVertical: space.sm,
              borderRadius: radius.pill,
              borderWidth: 1.5,
              borderColor: selected ? colors.brand : colors.line,
              backgroundColor: selected ? colors.brandSoft : colors.surface,
            }}>
            <Text style={{ fontWeight: '700', color: selected ? colors.brandStrong : colors.ink }}>{s.firstName}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
