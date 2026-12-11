// Takvim (öğretmen ve yönetici ortak). Üstte hafta şeridi (Pzt-Paz; okla ya da yana kaydırarak
// hafta değişir, her günün altında ders sayısı kadar nokta), altında seçili günün çizelgesi.
// Öğretmen yalnızca kendi derslerini görür - /api/calendar öğretmen oturumunda sunucuda süzülür.
// Yönetici herkesi görür ve öğretmene göre süzebilir (Bugün ekranındaki öğretmen satırı
// ?teacher=<id> ile buraya o öğretmen seçili gelir). Ders taşıma/iptal web'de kalır (AT6).
import { useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Agenda, lessonPhase, needsAttendance } from '@/components/agenda';
import { Button, Empty, QueryState, Screen } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { addDays, dayStartUtc, formatDayLong, schoolDate, todaySchool } from '@/lib/format';
import { type CalendarLesson, useCalendar } from '@/lib/queries';

const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));
const dayOfMonth = (date: string) => Number(date.slice(8, 10));
const monthLabel = (date: string) =>
  new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
const rangeLabel = (monday: string) => {
  const sunday = addDays(monday, 6);
  const fmt = (d: string, withMonth: boolean) =>
    new Intl.DateTimeFormat('tr-TR', withMonth ? { day: 'numeric', month: 'short', timeZone: 'UTC' } : { day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
  return `${fmt(monday, monday.slice(5, 7) !== sunday.slice(5, 7))} – ${fmt(sunday, true)}`;
};
const firstName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : name;
};

export function CalendarScreen({ showTeacher }: { showTeacher?: boolean }) {
  const params = useLocalSearchParams<{ teacher?: string }>();
  const today = todaySchool();
  const [selected, setSelected] = useState(today);
  const [teacherId, setTeacherId] = useState<string | null>(params.teacher ?? null);
  const monday = mondayOf(selected);
  const calendar = useCalendar(dayStartUtc(monday), dayStartUtc(addDays(monday, 7)));
  const now = new Date();

  // Bugün ekranından başka bir öğretmenle gelinirse süzgeç ona geçer ve takvim bugüne döner
  // (parametre değişimine render sırasında uyulur; efekt içinde setState yok).
  const [seenParam, setSeenParam] = useState(params.teacher);
  if (params.teacher !== seenParam) {
    setSeenParam(params.teacher);
    if (params.teacher) {
      setTeacherId(params.teacher);
      setSelected(today);
    }
  }

  const all = useMemo(() => calendar.data ?? [], [calendar.data]);
  const teachers = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; count: number }>();
    for (const l of all) {
      const t = byId.get(l.teacherId) ?? { id: l.teacherId, name: l.teacherName, count: 0 };
      if (lessonPhase(l) !== 'cancelled') t.count += 1;
      byId.set(l.teacherId, t);
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [all]);
  const visible = showTeacher && teacherId ? all.filter((l) => l.teacherId === teacherId) : all;

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarLesson[]>();
    for (const l of visible) {
      const key = schoolDate(l.startAt);
      map.set(key, [...(map.get(key) ?? []), l]);
    }
    return map;
  }, [visible]);

  const dayLessons = byDay.get(selected) ?? [];
  const active = dayLessons.filter((l) => lessonPhase(l, now) !== 'cancelled');
  const waiting = dayLessons.filter((l) => needsAttendance(l, now)).length;
  const cancelled = dayLessons.length - active.length;
  const summary = [`${active.length} ders`, waiting ? `${waiting} yoklama bekliyor` : null, cancelled ? `${cancelled} iptal` : null].filter(Boolean).join(' · ');
  const nextBusy = [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(selected, n)).find((d) => (byDay.get(d)?.length ?? 0) > 0 && mondayOf(d) === monday);

  const shiftWeek = (weeks: number) => setSelected((d) => addDays(d, weeks * 7));
  // Şeridi yana kaydırmak haftayı değiştirir; dikey kaydırma sayfanın kaydırmasında kalır.
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 18 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
        onPanResponderRelease: (_, g) => {
          if (g.dx < -40) setSelected((d) => addDays(d, 7));
          else if (g.dx > 40) setSelected((d) => addDays(d, -7));
        },
      }),
    [],
  );

  return (
    <Screen
      title="Takvim"
      subtitle={monthLabel(selected)}
      right={selected !== today ? <Button label="Bugün" testID="calendar-today" tone="quiet" style={{ minHeight: 40, paddingHorizontal: space.md }} onPress={() => setSelected(today)} /> : undefined}
      refreshing={calendar.isRefetching}
      onRefresh={() => calendar.refetch()}>
      <View style={styles.strip} {...swipe.panHandlers}>
        <View style={styles.stripHead}>
          <Pressable onPress={() => shiftWeek(-1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Önceki hafta" testID="calendar-prev" style={styles.arrow}>
            <SymbolView name={{ ios: 'chevron.left', android: 'chevron_left' }} size={17} tintColor={colors.ink} weight="semibold" />
          </Pressable>
          <Text style={styles.range}>{rangeLabel(monday)}</Text>
          <Pressable onPress={() => shiftWeek(1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Sonraki hafta" testID="calendar-next" style={styles.arrow}>
            <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right' }} size={17} tintColor={colors.ink} weight="semibold" />
          </Pressable>
        </View>
        <View style={styles.days}>
          {WEEKDAYS.map((name, i) => {
            const date = addDays(monday, i);
            const lessons = (byDay.get(date) ?? []).filter((l) => lessonPhase(l) !== 'cancelled');
            const isSelected = date === selected;
            const isToday = date === today;
            const hasWaiting = (byDay.get(date) ?? []).some((l) => needsAttendance(l, now));
            return (
              <Pressable
                key={date}
                testID={`calendar-day-${date}`}
                onPress={() => setSelected(date)}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`${formatDayLong(`${date}T12:00:00Z`)}, ${lessons.length ? `${lessons.length} ders` : 'ders yok'}`}
                style={styles.day}>
                <Text style={[styles.weekday, isToday && { color: colors.brandStrong }]}>{name}</Text>
                <View style={[styles.dayNum, isToday && !isSelected && styles.dayToday, isSelected && styles.daySelected]}>
                  <Text style={[styles.dayNumText, isToday && { color: colors.brandStrong }, isSelected && { color: '#fff' }]}>{dayOfMonth(date)}</Text>
                </View>
                <View style={styles.dots}>
                  {lessons.slice(0, 3).map((l) => (
                    <View key={l.id} style={[styles.dotSmall, { backgroundColor: hasWaiting ? colors.accent : colors.brand }]} />
                  ))}
                  {lessons.length > 3 ? <Text style={styles.more}>+</Text> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      {showTeacher && teachers.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {[{ id: null as string | null, name: 'Tümü', count: all.filter((l) => lessonPhase(l) !== 'cancelled').length }, ...teachers].map((t) => {
            const on = teacherId === t.id;
            return (
              <Pressable
                key={t.id ?? 'all'}
                testID={`calendar-teacher-${t.id ?? 'all'}`}
                onPress={() => setTeacherId(t.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.chip, on && styles.chipOn]}>
                <Text style={[styles.chipText, on && { color: '#fff' }]} numberOfLines={1}>
                  {t.id ? firstName(t.name) : t.name} · {t.count}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <View style={styles.dayHead}>
        <Text style={styles.dayTitle} accessibilityRole="header">
          {selected === today ? 'Bugün' : formatDayLong(`${selected}T12:00:00Z`)}
        </Text>
        {dayLessons.length ? <Text style={styles.daySummary}>{summary}</Text> : null}
      </View>

      <QueryState isLoading={calendar.isLoading} error={calendar.error} onRetry={() => calendar.refetch()} />
      {calendar.data && dayLessons.length === 0 ? (
        <Empty
          title={selected === today ? 'Bugün ders yok' : 'Bu gün ders yok'}
          description={nextBusy ? `Bu haftaki sonraki ders günü: ${formatDayLong(`${nextBusy}T12:00:00Z`)}.` : 'Bu hafta başka ders yok.'}
        />
      ) : null}
      {calendar.data && nextBusy && dayLessons.length === 0 ? (
        <Button label={`${WEEKDAYS[(new Date(`${nextBusy}T12:00:00Z`).getUTCDay() + 6) % 7]} ${dayOfMonth(nextBusy)} gününe git`} tone="quiet" onPress={() => setSelected(nextBusy)} />
      ) : null}
      {dayLessons.length ? <Agenda lessons={dayLessons} showTeacher={showTeacher && !teacherId} now={now} isToday={selected === today} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  strip: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: colors.line,
    paddingVertical: space.sm,
    paddingHorizontal: space.xs,
    gap: space.xs,
  },
  stripHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xs },
  arrow: { width: 44, height: 36, alignItems: 'center', justifyContent: 'center' },
  range: { fontSize: 15, fontWeight: '700', color: colors.ink },
  days: { flexDirection: 'row' },
  day: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 2 },
  weekday: { fontSize: 12, fontWeight: '600', color: colors.muted },
  dayNum: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  dayToday: { backgroundColor: colors.brandSoft },
  daySelected: { backgroundColor: colors.brandStrong },
  dayNumText: { fontSize: 17, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  dots: { flexDirection: 'row', gap: 3, height: 8, alignItems: 'center' },
  dotSmall: { width: 5, height: 5, borderRadius: 2.5 },
  more: { fontSize: 10, lineHeight: 10, fontWeight: '700', color: colors.brand },
  chip: {
    paddingHorizontal: space.md,
    minHeight: 38,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontWeight: '700', color: colors.ink },
  dayHead: { gap: 2, marginTop: space.xs },
  dayTitle: { fontSize: 20, fontWeight: '800', color: colors.ink },
  daySummary: { fontSize: 14, color: colors.muted },
});
