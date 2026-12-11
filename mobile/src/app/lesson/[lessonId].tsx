// Ders ekranı ve yoklama. Kurallar sunucudadır, ekran aynı kuralı önden gösterir:
// - Yoklama dersten en fazla 15 dk önce açılır (erken basılırsa sunucu 409 döner).
// - Öğretmen Geldi yazarken öğrenci hakkında yorum zorunludur (docs/10-decisions.md AN11); derse
//   daha önce not yazılmışsa ya da zaten Geldi ise gerekmez. Yöneticinin düzeltmesi muaftır.
// - Geldi'de "Bu ders nasıldı?" derecesi ve hızlı not cümleleri (web'deki QuickNoteBar); derece
//   varsayılanı Standart, cümle seçilince öğretmen elle seçmediyse cümlenin derecesine geçer.
//   Web'deki gibi yorum yoklamayla birlikte ders notu olarak da açılır ve derece o nota yazılır;
//   gelişim çizgisi bu dereceyi okur (docs/10-decisions.md AS).
// Yoklama birebir derste dönem kartını doldurur ve gerekiyorsa aidatı açar - bu sunucuda olur.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { ATTENDANCE_TONE, RSVP_PILL } from '@/components/lesson-list';
import { PHRASE_RATINGS, PhraseChips, RatingPicker, toggleSentence } from '@/components/quick-note';
import { Button, Card, Field, Message, Pill, QueryState, Row, Screen, SectionTitle, T } from '@/components/ui';
import { space } from '@/constants/theme';
import { errorText } from '@/lib/api';
import { formatDayLong, formatTime } from '@/lib/format';
import {
  ATTENDANCE_LABELS,
  type AttendanceStatus,
  DEFAULT_LESSON_RATING,
  isAttendanceOpen,
  useCreateLessonNote,
  useLesson,
  useMarkAttendance,
} from '@/lib/queries';
import { useSession } from '@/lib/session';

export default function LessonScreen() {
  const { lessonId } = useLocalSearchParams<{ lessonId: string }>();
  const { session } = useSession();
  const isAdmin = session.status === 'signedIn' && session.role === 'Admin';
  const lessonQuery = useLesson(lessonId);
  const mark = useMarkAttendance(lessonId);
  const createNote = useCreateLessonNote(lessonId);
  const [choice, setChoice] = useState<AttendanceStatus | null>(null);
  const [note, setNote] = useState('');
  const [rating, setRating] = useState<number>(DEFAULT_LESSON_RATING);
  // Öğretmen dereceyi kendisi seçtiyse hızlı not cümleleri onu değiştirmez (varsayılan seçim sayılmaz).
  const [ratingPicked, setRatingPicked] = useState(false);
  // Yoklama yazıldı ama not yazılamadıysa yeniden basış yalnızca notu dener: yoklamayı tekrar
  // göndermek Geldi sonrası veliye giden yorumu ikinci kez tetikleyebilir.
  const [attendanceSavedAs, setAttendanceSavedAs] = useState<AttendanceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const lesson = lessonQuery.data;
  const cancelled = lesson?.status === 'Cancelled' || lesson?.status === 'Rescheduled';
  const open = lesson ? isAttendanceOpen(lesson.startAt) : false;
  const noteRequired = !isAdmin && choice === 'Present' && !lesson?.hasNote && lesson?.attendanceStatus !== 'Present';

  async function save() {
    if (!choice) return;
    const trimmed = note.trim();
    if (noteRequired && !trimmed) {
      setError('Geldi olarak kaydetmek için öğrenci hakkında yorum yazmalısın.');
      return;
    }
    setError(null);
    setSaved(null);
    if (attendanceSavedAs !== choice) {
      try {
        await mark.mutateAsync({ status: choice, note: trimmed || undefined });
        setAttendanceSavedAs(choice);
      } catch (err) {
        setError(errorText(err, 'Yoklama kaydedilemedi.'));
        return;
      }
    }
    if (trimmed) {
      try {
        await createNote.mutateAsync({ note: trimmed, rating: choice === 'Present' ? rating : undefined });
      } catch (err) {
        setError(`Yoklama kaydedildi ama ders notu kaydedilemedi: ${errorText(err, 'tekrar dene.')}`);
        return;
      }
    }
    setSaved(`${ATTENDANCE_LABELS[choice]} olarak kaydedildi.`);
    setAttendanceSavedAs(null);
    setChoice(null);
    setNote('');
    setRating(DEFAULT_LESSON_RATING);
    setRatingPicked(false);
  }

  const rsvp = lesson?.rsvpResponse ? RSVP_PILL[lesson.rsvpResponse] : undefined;

  return (
    <Screen edges={['bottom']} refreshing={lessonQuery.isRefetching} onRefresh={() => lessonQuery.refetch()}>
      <Stack.Screen options={{ title: lesson?.studentName ?? 'Ders' }} />
      <QueryState isLoading={lessonQuery.isLoading} error={lessonQuery.error} onRetry={() => lessonQuery.refetch()} />
      {lesson ? (
        <>
          <Card>
            <T tone="title">{lesson.studentName}</T>
            <T>
              {formatDayLong(lesson.startAt)} · {formatTime(lesson.startAt)} – {formatTime(lesson.endAt)}
            </T>
            <T tone="muted">
              {lesson.instrumentName} · {lesson.teacherName}
            </T>
            <Row style={{ flexWrap: 'wrap' }}>
              {cancelled ? <Pill label={lesson.status === 'Cancelled' ? 'İptal edildi' : 'Taşındı'} tone="danger" /> : null}
              {lesson.status === 'Makeup' ? <Pill label="Telafi dersi" tone="brand" /> : null}
              {rsvp ? <Pill label={`Veli: ${rsvp.label}`} tone={rsvp.tone} /> : null}
              {lesson.attendanceStatus ? (
                <Pill label={`Yoklama: ${ATTENDANCE_LABELS[lesson.attendanceStatus]}`} tone={ATTENDANCE_TONE[lesson.attendanceStatus]} />
              ) : null}
            </Row>
          </Card>

          {!cancelled ? (
            <>
              <SectionTitle>{lesson.attendanceStatus ? 'Yoklamayı düzelt' : 'Yoklama'}</SectionTitle>
              {!open ? (
                <Message tone="warning" text="Yoklama dersten 15 dakika önce açılır." />
              ) : (
                <Card>
                  <Row>
                    {(['Present', 'Absent', 'Excused'] as AttendanceStatus[]).map((status) => (
                      <Button
                        key={status}
                        testID={`attendance-${status}`}
                        label={ATTENDANCE_LABELS[status]}
                        tone={choice === status ? (status === 'Present' ? 'success' : status === 'Absent' ? 'danger' : 'warning') : 'quiet'}
                        style={{ flex: 1, paddingHorizontal: 4 }}
                        onPress={() => {
                          setChoice(status);
                          setError(null);
                          setSaved(null);
                        }}
                      />
                    ))}
                  </Row>
                  {choice ? (
                    <>
                      <Field
                        testID="attendance-note"
                        label={choice === 'Present' ? `${lesson.studentName} hakkında yorum${noteRequired ? ' · zorunlu' : ''}` : 'Not (isteğe bağlı)'}
                        value={note}
                        onChangeText={setNote}
                        multiline
                        placeholder={choice === 'Present' ? 'Dersteki ilerleme, dikkat edilmesi gerekenler…' : choice === 'Excused' ? 'Mazeret (telafi hakkı doğar)' : ''}
                      />
                      {choice === 'Present' ? (
                        <>
                          <PhraseChips
                            note={note}
                            onToggle={(phrase, adding) => {
                              setNote((current) => toggleSentence(current, phrase));
                              if (adding && !ratingPicked && PHRASE_RATINGS[phrase]) setRating(PHRASE_RATINGS[phrase]);
                            }}
                          />
                          <RatingPicker
                            value={rating}
                            onChange={(value) => {
                              setRating(value);
                              setRatingPicked(true);
                            }}
                          />
                          {!note.trim() ? <T tone="muted" style={{ fontSize: 12 }}>Derece yorumla birlikte kaydedilir.</T> : null}
                        </>
                      ) : null}
                      <Button label={`${ATTENDANCE_LABELS[choice]} olarak kaydet`} testID="attendance-save" onPress={save} loading={mark.isPending || createNote.isPending} />
                    </>
                  ) : null}
                </Card>
              )}
            </>
          ) : null}
          {error ? <Message text={error} testID="attendance-error" /> : null}
          {saved ? <Message tone="success" text={saved} testID="attendance-saved" /> : null}
          <T tone="muted" style={{ fontSize: 13, marginTop: space.sm }}>
            Ders taşıma, iptal ve ödev/hedef gibi not ayrıntıları şimdilik web panelinden yapılır.
          </T>
        </>
      ) : null}
    </Screen>
  );
}

