import { CalendarScreen } from '@/components/calendar-screen';

// Yönetici tüm öğretmenlerin derslerini görür, öğretmene göre süzebilir.
export default function AdminCalendar() {
  return <CalendarScreen showTeacher />;
}
