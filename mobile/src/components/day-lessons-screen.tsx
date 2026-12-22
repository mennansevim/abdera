// Bugün ekranı (öğretmen ve yönetici ortak). Sıra "şimdi ne yapmalıyım"a göre:
//   1. Yoklaması bekleyen dersler (iş kalan tek liste, en üstte).
//   2. Öğretmen: sıradaki/süren ders kartı (kaç dakika kaldı, veli yanıtı).
//      Yönetici: öğretmen başına bugünkü ders ve yoklama durumu; satır Takvim'i o öğretmenle açar.
//   3. Okunmamış ders bildirimleri (iptal, taşıma, telafi, veli yanıtı) - en fazla üçü.
//   4. Günün geri kalan programı ("Şimdi" çizgili çizelge).
//   5. Gün bittiyse ya da ders yoksa yarına kısa bakış.
// Yoklama sorusu (AttendanceMissing) ve ders notu hatırlatması bildirim önizlemesine girmez:
// ikisi de 1. bölümde zaten iş olarak görünür.
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Agenda, AgendaRow, lessonPhase, needsAttendance, relativeStart } from '@/components/agenda';
import { RSVP_PILL } from '@/components/lesson-list';
import { notificationIcon } from '@/components/notifications-screen';
import { Card, Empty, HeroTitle, Pill, QueryState, Row, Screen, SectionTitle, StatTile, T } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { addDays, dayStartUtc, formatDayLong, formatTime, schoolDate, todaySchool } from '@/lib/format';
import { type CalendarLesson, useCalendar, useStaffNotifications } from '@/lib/queries';
import { displayName, useSession } from '@/lib/session';

const PREVIEW_TYPES = new Set(['LessonCancelled', 'LessonRestored', 'LessonMoved', 'MakeupScheduled', 'GuardianRsvp', 'StudentDeletionRequested']);

// showTeacher = yönetici görünümü (derslerde öğretmen adı yazar).
export function TodayScreen({ showTeacher }: { showTeacher?: boolean }) {
  const { session } = useSession();
  const today = todaySchool();
  const tomorrow = addDays(today, 1);
  const calendar = useCalendar(dayStartUtc(today), dayStartUtc(addDays(today, 2)));
  const notifications = useStaffNotifications();
  const now = new Date();

  const all = calendar.data ?? [];
  const lessons = all.filter((l) => schoolDate(l.startAt) === today);
  const tomorrowLessons = all.filter((l) => schoolDate(l.startAt) === tomorrow && lessonPhase(l, now) !== 'cancelled');
  const active = lessons.filter((l) => lessonPhase(l, now) !== 'cancelled');
  const waiting = lessons.filter((l) => needsAttendance(l, now)).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const rest = lessons.filter((l) => !needsAttendance(l, now));
  const done = active.filter((l) => l.attendanceStatus).length;
  const dayOver = active.length > 0 && active.every((l) => new Date(l.endAt).getTime() < now.getTime());
  const first = displayName(session).split(' ')[0];

  const unread = notifications.data?.unreadCount ?? 0;
  const fresh = (notifications.data?.items ?? []).filter((n) => !n.readAt && PREVIEW_TYPES.has(n.type)).slice(0, 3);
  const notificationsHref = showTeacher ? '/inbox' : '/notifications';

  return (
    <Screen
      hero={
        <>
          <HeroTitle
            title={`Merhaba ${first}`}
            subtitle={formatDayLong(now.toISOString())}
            right={showTeacher ? <BellButton unread={unread} onPress={() => router.push('/inbox')} /> : undefined}
          />
          <Row>
            <StatTile value={active.length} label="Ders" />
            <StatTile value={waiting.length} label="Yoklama bekliyor" tone={waiting.length ? 'brand' : 'ink'} />
            <StatTile value={done} label="Yoklandı" tone="success" />
          </Row>
        </>
      }
      refreshing={calendar.isRefetching}
      onRefresh={() => Promise.all([calendar.refetch(), notifications.refetch()])}>
      <QueryState isLoading={calendar.isLoading} error={calendar.error} onRetry={() => calendar.refetch()} />

      {waiting.length ? (
        <View style={{ gap: space.sm }}>
          <SectionTitle>Yoklama bekliyor</SectionTitle>
          <View>
            {waiting.map((lesson, i) => (
              <AgendaRow key={lesson.id} lesson={lesson} showTeacher={showTeacher} now={now} last={i === waiting.length - 1} />
            ))}
          </View>
        </View>
      ) : null}

      {!showTeacher && calendar.data ? <NextLessonCard lessons={rest} now={now} /> : null}
      {showTeacher && active.length ? <TeacherSummary lessons={lessons} now={now} /> : null}

      {fresh.length ? (
        <View style={{ gap: space.sm }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <SectionTitle>Yeni bildirimler</SectionTitle>
            <Pressable onPress={() => router.push(notificationsHref)} hitSlop={8} accessibilityRole="button">
              <Text style={styles.link}>Tümü</Text>
            </Pressable>
          </Row>
          <Card style={{ gap: 0, paddingVertical: space.xs }}>
            {fresh.map((n, i) => (
              <Pressable
                key={n.id}
                onPress={() => (n.referenceType === 'lesson' ? router.push(`/lesson/${n.referenceId}`) : router.push(notificationsHref))}
                accessibilityRole="button"
                style={({ pressed }) => [styles.noteRow, i > 0 && styles.divider, pressed && { opacity: 0.6 }]}>
                <View style={styles.noteIcon}>
                  <SymbolView name={notificationIcon(n.type)} size={16} tintColor={colors.brandStrong} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {n.title}
                  </Text>
                  <Text style={styles.rowBody} numberOfLines={2}>
                    {n.body}
                  </Text>
                </View>
              </Pressable>
            ))}
          </Card>
        </View>
      ) : null}

      {calendar.data && lessons.length === 0 ? <Empty title="Bugün ders yok" description="Takvim sekmesinden diğer günlere bakabilirsin." /> : null}

      {rest.length ? (
        <View style={{ gap: space.sm }}>
          <SectionTitle>{waiting.length ? 'Günün geri kalanı' : 'Bugünün programı'}</SectionTitle>
          <Agenda lessons={rest} showTeacher={showTeacher} now={now} isToday />
        </View>
      ) : null}

      {calendar.data && (dayOver || lessons.length === 0) ? (
        <Card onPress={() => router.navigate('/calendar')}>
          <Row style={{ justifyContent: 'space-between' }}>
            <T tone="title">Yarın</T>
            <T tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
              {formatDayLong(`${tomorrow}T12:00:00Z`)}
            </T>
          </Row>
          <T tone="muted">
            {tomorrowLessons.length
              ? `${tomorrowLessons.length} ders · ilki ${formatTime([...tomorrowLessons].sort((a, b) => a.startAt.localeCompare(b.startAt))[0].startAt)}`
              : 'Yarın ders yok.'}
          </T>
        </Card>
      ) : null}
    </Screen>
  );
}

function BellButton({ unread, onPress }: { unread: number; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      testID="today-notifications"
      accessibilityRole="button"
      accessibilityLabel={unread ? `Bildirimler, ${unread} okunmamış` : 'Bildirimler'}
      hitSlop={6}
      style={({ pressed }) => [styles.bell, pressed && { opacity: 0.7 }]}>
      <SymbolView name={{ ios: 'bell', android: 'notifications' }} size={20} tintColor="#fff" />
      {unread ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

// Öğretmenin sıradaki (ya da süren) dersi: saat, kalan süre ve velinin yanıtı tek bakışta.
function NextLessonCard({ lessons, now }: { lessons: CalendarLesson[]; now: Date }) {
  const next = [...lessons]
    .filter((l) => {
      const phase = lessonPhase(l, now);
      return phase === 'live' || phase === 'upcoming';
    })
    .sort((a, b) => a.startAt.localeCompare(b.startAt))[0];
  if (!next) return null;
  const live = lessonPhase(next, now) === 'live';
  const rsvp = next.rsvpResponse ? RSVP_PILL[next.rsvpResponse] : undefined;
  return (
    <Card onPress={() => router.push(`/lesson/${next.id}`)} tint={colors.todayTint} style={{ borderColor: colors.brand }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={styles.eyebrow} numberOfLines={1}>
          {live ? 'Şu an derstesin' : `Sıradaki ders · ${relativeStart(next.startAt, now)}`}
        </Text>
        {next.status === 'Makeup' ? <Pill label="Telafi" tone="brand" /> : null}
      </Row>
      <Text style={styles.nextTime}>
        {formatTime(next.startAt)} – {formatTime(next.endAt)}
      </Text>
      <T style={{ fontWeight: '700', fontSize: 17 }} numberOfLines={2}>
        {next.lessonGroupName ? `${next.lessonGroupName} · ${next.studentName}` : next.studentName}
      </T>
      <Row style={{ justifyContent: 'space-between' }}>
        <T tone="muted" style={{ flexShrink: 1 }} numberOfLines={1}>
          {next.instrumentName}
        </T>
        {rsvp ? <Pill label={`Veli: ${rsvp.label}`} tone={rsvp.tone} /> : <Pill label="Veli yanıtlamadı" />}
      </Row>
    </Card>
  );
}

// Yöneticinin gün özeti: her öğretmen için ders ve yoklama durumu. Yoklaması eksik olan üstte.
function TeacherSummary({ lessons, now }: { lessons: CalendarLesson[]; now: Date }) {
  const byTeacher = new Map<string, { id: string; name: string; total: number; waiting: number; done: number; nextAt?: string }>();
  for (const l of lessons) {
    if (lessonPhase(l, now) === 'cancelled') continue;
    const t = byTeacher.get(l.teacherId) ?? { id: l.teacherId, name: l.teacherName, total: 0, waiting: 0, done: 0 };
    t.total += 1;
    if (l.attendanceStatus) t.done += 1;
    if (needsAttendance(l, now)) t.waiting += 1;
    if (new Date(l.startAt).getTime() > now.getTime() && (!t.nextAt || l.startAt < t.nextAt)) t.nextAt = l.startAt;
    byTeacher.set(l.teacherId, t);
  }
  const rows = [...byTeacher.values()].sort((a, b) => b.waiting - a.waiting || a.name.localeCompare(b.name, 'tr'));
  if (rows.length === 0) return null;
  return (
    <View style={{ gap: space.sm }}>
      <SectionTitle>Öğretmenler bugün</SectionTitle>
      <Card style={{ gap: 0, paddingVertical: space.xs }}>
        {rows.map((t, i) => (
          <Pressable
            key={t.id}
            testID={`today-teacher-${t.id}`}
            onPress={() => router.navigate({ pathname: '/calendar', params: { teacher: t.id } })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.teacherRow, i > 0 && styles.divider, pressed && { opacity: 0.6 }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {t.name}
              </Text>
              <Text style={styles.rowBody} numberOfLines={1}>
                {t.done}/{t.total} yoklandı{t.nextAt ? ` · sıradaki ${formatTime(t.nextAt)}` : ''}
              </Text>
            </View>
            {t.waiting ? <Pill label={`${t.waiting} bekliyor`} tone="brand" /> : t.done === t.total ? <Pill label="Tamam" tone="success" /> : null}
            <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right' }} size={13} tintColor={colors.muted} />
          </Pressable>
        ))}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  link: { fontSize: 14, fontWeight: '700', color: colors.brandStrong },
  noteRow: { flexDirection: 'row', gap: space.md, paddingVertical: 10, alignItems: 'flex-start' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineStrong },
  noteIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  rowBody: { fontSize: 14, color: colors.muted, marginTop: 1 },
  teacherRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 10, minHeight: 52 },
  eyebrow: { fontSize: 13, fontWeight: '700', color: colors.brandStrong, flexShrink: 1 },
  nextTime: { fontSize: 26, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  bell: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
