import { redirect } from "next/navigation";

// Bildirimlerim artık Ayarlar'ın içinde (docs/10-decisions.md BF2); eski bağlantılar çalışsın.
export default function MyNotificationsPage() {
  redirect("/dashboard/settings#bildirimler");
}
