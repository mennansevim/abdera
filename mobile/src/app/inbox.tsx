import { NotificationsScreen } from '@/components/notifications-screen';

// Yöneticinin bildirimleri: alt menüde Takvim'e yer açmak için sekmeden çıktı, Bugün'deki zilden açılır.
export default function AdminInbox() {
  return <NotificationsScreen inStack />;
}
