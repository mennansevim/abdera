// Ders durum rozetlerinin ortak etiket/renkleri (çizelge, Bugün kartı, ders ekranı).
import { type PillTone } from '@/components/ui';
import { type AttendanceStatus, type RsvpResponse } from '@/lib/queries';

export const RSVP_PILL: Partial<Record<RsvpResponse, { label: string; tone: PillTone }>> = {
  Attending: { label: 'Geliyor', tone: 'success' },
  AttendingLate: { label: 'Geç kalacak', tone: 'warning' },
  NotAttending: { label: 'Gelmiyor', tone: 'danger' },
};

export const ATTENDANCE_TONE: Record<AttendanceStatus, PillTone> = { Present: 'success', Absent: 'danger', Excused: 'warning' };
