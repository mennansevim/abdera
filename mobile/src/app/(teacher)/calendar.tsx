import { CalendarScreen } from '@/components/calendar-screen';

// Öğretmen yalnızca kendi derslerini görür: /api/calendar öğretmen oturumunda sunucuda süzülür.
export default function TeacherCalendar() {
  return <CalendarScreen />;
}
