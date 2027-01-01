# İlk REST API Yüzeyi

Master prompt'un önerdiği yüzeye ek olarak ücret tarifesi/indirim politikası, MakeupCredit, TeacherTimeOff ve Banking uç noktaları var (A1→H1, A2, A3, E1 — Banking master prompt'ta hiç yoktu, sonradan onaylanan bir kapsam genişlemesi). `✅` işaretli satırlar gerçekten uygulandı (Phase 1–6, Dashboard denetim sonrası E2).

```
POST   /api/auth/login                          ✅ gövde: { email, password, expectedRole? } - rol uyuşmazsa 403, oturum açılmaz
POST   /api/auth/logout                         ✅
GET    /api/auth/me                             ✅
POST   /api/auth/change-password                ✅ B4: ilk girişte geçici şifre değişimi
POST   /api/users/{userId}/reset-password       ✅ Admin, öğretmen şifresini sıfırlar (B4)

GET    /api/students                            ✅ Teacher yalnızca kendi öğrencilerini görür
POST   /api/students                            ✅
GET    /api/students/{studentId}                ✅
GET    /api/students/search?query=            ✅ satır başına KURS KAYDI döner (enrollmentId + courseKind dahil) - toplu ödeme ekranının girişi
PATCH  /api/students/{studentId}                ✅ siblingDiscount (bool?) - yalnızca Admin, gönderilmezse alana dokunulmaz; Active → Inactive geçişi kurs kayıtlarını bitirir ve gelecek dersleri kaldırır (AI), endReason/endNote? ayrılma nedeni
GET    /api/students/{studentId}/deactivation-impact ✅ AI - pasife alma onayının sayıları; Teacher kapsamında öğretmen adı dönmez, başka öğretmen varsa requiresAdmin
GET    /api/students/{studentId}/timeline       -- Progress modülü (Phase 6)
GET    /api/students/{studentId}/guardians       ✅ eklendi - docs'ta yoktu, People'ın temel ilişkisi
POST   /api/students/{studentId}/guardians       ✅ eklendi
PATCH  /api/students/{studentId}/guardians/{guardianId}  ✅ yalnızca yakınlık; boş metin temizler, kardeşin bağına dokunmaz
GET    /api/students/{studentId}/enrollments     ✅ eklendi - Enrollment her zaman bir öğrenciye bağlı
POST   /api/students/{studentId}/enrollments     ✅ eklendi - H16: aktif kayıt açılınca o ayın aidatı da hemen açılır (tarife yoksa kayıt yine 201, aidat açılmaz)
POST   /api/students/{studentId}/enrollments/{enrollmentId}/end ✅ #14 - { reason, note? } ayrılma nedeniyle sonlandırır (arayüzün yolu); neden zorunlu, not ≤500
DELETE /api/students/{studentId}/enrollments/{enrollmentId} ✅ kursu silmeden enrollment'ı sonlandırır (eski istemciler; neden boş kalır)
GET    /api/students/attention-needed            ✅ Admin/Teacher scope; açıklanabilir son-devamsızlık sinyali

GET    /api/guardians                           ✅
POST   /api/guardians                           ✅
PATCH  /api/guardians/{guardianId}              ✅

GET    /api/teachers                            ✅
POST   /api/teachers                            ✅ email verilirse giriş hesabı da açılır (B4)
PATCH  /api/teachers/{teacherId}                ✅
GET    /api/teachers/{teacherId}/availability   ✅
POST   /api/teachers/{teacherId}/availability   ✅ eklendi - Teacher yalnızca kendisi (K1)
GET    /api/teachers/{teacherId}/time-off       ✅ A3
POST   /api/teachers/{teacherId}/time-off       ✅ A3

GET    /api/instruments                         ✅
POST   /api/instruments                         ✅

GET    /api/calendar                            ✅ ?from=&to=&teacherId=&instrumentId= - aralık en fazla 3 ay (ARC-3), aşarsa 400
GET    /api/lessons                             ✅ /api/calendar ile aynı handler
GET    /api/scheduling/open-slots               ✅ AdminOnly - ?instrumentId=&durationMinutes=(15-180, vars. 45)&from= - Müsaitlik ekranı: uygunluk penceresi eksi aktif ders serileri (haftalık boş başlangıç saatleri, 15 dk adım) + ilk boş tarih (izin/tatil/tek seferlik ders sonrası, 8 hafta). Uygunluk tanımlamamış öğretmen sayılmaz, adı ayrı döner
POST   /api/lesson-series                       ✅ oluşturur + ilk rolling window'u üretir - Teacher yalnızca kendi enrollment'ı (K2)
PATCH  /api/lesson-series/{seriesId}            ✅ seriyi sonlandırır (EffectiveUntil) - Teacher yalnızca kendi serisi
POST   /api/lesson-series/{seriesId}/generate   ✅ eklendi - üretim penceresini elle uzatır - Teacher yalnızca kendi serisi
POST   /api/lesson-series/{seriesId}/reschedule ✅ eklendi - programı yeni gün/saate taşır (eskisini kapatır, yenisini açar) - K7/K8
GET    /api/students/{studentId}/lesson-series  ✅ eklendi - öğrenci künyesindeki haftalık program listesi - Teacher yalnızca kendi kayıtları
POST   /api/lessons/{lessonId}/change-requests  ✅ Teacher(kendi dersi)/Admin açar
GET    /api/change-requests                     ✅ eklendi - Admin onay kuyruğu (?status=); öğrenci, öğretmen, enstrüman ve dersin şu anki saati satırda
POST   /api/change-requests/{requestId}/approve ✅ reschedule: eski ders RESCHEDULED, yeni NORMAL
POST   /api/change-requests/{requestId}/reject  ✅
GET    /api/guardian-lesson-requests            ✅ BI - Admin: bekleyen veli talepleri (`problem` doluysa onaylanamaz)
POST   /api/guardian-lesson-requests/{id}/approve ✅ BI - iptal ya da telafi planı aynı transaction'da
POST   /api/guardian-lesson-requests/{id}/reject  ✅ BI - gövde: {note?}
POST   /api/lessons/{lessonId}/cancel           ✅ eklendi - doğrudan iptal, A2 kredi mantığı burada; grantMakeupCredit? ile telafi kararı açıkça verilir
POST   /api/lessons/{lessonId}/restore          ✅ eklendi - iptali geri alır: ders kendi gününe döner (startAt? ile aynı gün başka saat), kullanılmamış telafi hakkı geri alınır - AZ
PATCH  /api/lessons/{lessonId}                  ✅ Admin; öğrenci/öğretmen/tarih/süre/durum, sürümleme + audit

GET    /api/school-calendar-days                ✅ A3: tatiller ve okul etkinlikleri
POST   /api/school-calendar-days                ✅

GET    /api/lessons/{lessonId}/rsvp             ✅ eklendi - source=ADMIN (Phase 3) veya source=WHATSAPP (Phase 5, buton yanıtı)
POST   /api/lessons/{lessonId}/rsvp             ✅ eklendi
GET    /api/lessons/{lessonId}/attendance       ✅
POST   /api/lessons/{lessonId}/attendance       ✅ Teacher(kendi)/Admin(override, audit'e düşer)
GET    /api/attendance/history                  ✅ eklendi - "Yoklama" ekranı: geçmiş dersler + öğretmen kırılımı (?from=&to=&teacherId=&studentId=&status=&page=&pageSize=); Teacher yalnızca kendi dersleri
GET    /api/lessons/{lessonId}/notes            ✅ Admin salt okuma, Teacher kendi dersi
POST   /api/lessons/{lessonId}/notes            ✅ yalnızca Teacher
PUT    /api/lesson-notes/{noteId}/parent-comment ✅ taslak kaydeder; Approve=true ise veliye açar
POST   /api/lesson-notes/{noteId}/parent-comment/revoke ✅ onayı geri çeker, audit'e yazar
DELETE /api/lesson-notes/{noteId}                 ✅ yalnızca notu yazan Teacher (Admin 403) - kalıcı siler, audit'e yazar, öğrencinin gelişim yorumu önbelleğini düşürür
GET    /api/skill-definitions                        ✅ ortak + enstrümana özel yetenek tanımları (?instrumentId=)
GET    /api/students/{studentId}/skill-assessments   ✅ Teacher kendi öğrencisi, Admin salt okuma
POST   /api/students/{studentId}/skill-assessments   ✅ yalnızca Teacher; puan 1–5, ders bağı isteğe bağlı
GET    /api/students/{studentId}/progress            ✅ ders notu + yetenek değerlendirmeleri, rol kapsamlı
GET    /api/lessons/{lessonId}/practice-assignments  ✅ Admin salt okuma, Teacher kendi dersi
POST   /api/lessons/{lessonId}/practice-assignments  ✅ yalnızca Teacher
PATCH  /api/practice-assignments/{id}/complete       ✅ yalnızca dersi atanan Teacher; tek yönlü tamamlama
GET    /api/students/{studentId}/practice-journal    ✅ Teacher kendi öğrencisi, Admin okul geneli
POST   /api/students/{studentId}/practice-journal   ✅ staff girişi; süre 1–600 dk
GET    /api/guardian/me/students/{studentId}/practice-journal ✅ yalnızca bağlı öğrenci
POST   /api/guardian/me/students/{studentId}/practice-journal ✅ veli girişi
POST   /api/guardian/me/practice-journal/{entryId}/approve    ✅ veli onayı

GET    /api/tuition-rates                       ✅ H1 - yürürlükteki + geçmiş tarifeler
POST   /api/tuition-rates                       ✅ zam = yeni satır; öncekisi bir gün öncesinden otomatik kapanır
GET    /api/billing-policy                      ✅ H5 - çoklu kurs/kardeş %, vade günü, peşin kademeleri
PUT    /api/billing-policy                      ✅ kademeler tam değişimle yazılır

PATCH  /api/students/{studentId}/enrollments/{enrollmentId}  ✅ H1/H5 - ders türü + kursa özel elle indirim

GET    /api/receivables                         ✅ ?status= filtresiyle
POST   /api/receivables                         ✅ tarife + indirimlerden hesaplanır, satıra donar; dönemin ilk gününde geçerli tarife yoksa 409 (mesaj ders türü + dönemi söyler) - Aylık aidatlar → Detay → "Bu ayın aidatını aç"
POST   /api/receivables/{receivableId}/cancel   ✅ eklendi - PAID iptal edilemez
POST   /api/receivables/{receivableId}/payments ✅ CASH/TRANSFER/CARD/OTHER, durumu yeniden hesaplar
GET    /api/receivables/monthly-run             ✅ ?period=yyyy-MM - açılacak/zaten var/tarifesiz dökümü + indirim toplamı
POST   /api/receivables/monthly-run             ✅ dönemin aidatını tüm aktif kayıtlar için tek çağrıda açar; yeni kayıt yoksa 409
                                                    (H14: rutin akış artık MonthlyReceivableGenerator'ın günlük otomatik çalışması -
                                                    bu uç yalnızca AdminOnly elle telafi/kaçış kapısı olarak duruyor)
POST   /api/payments/{paymentId}/corrections    ✅ değiştirilemez düzeltme satırı; fazla ödeme reddi + audit
GET    /api/students/{studentId}/billing        ✅ tüm kayıtların aidat/ödeme geçmişi tek ekranda
POST   /api/receivables/{receivableId}/send-reminder   ✅ Phase 5 - elle PAYMENT_REMINDER job'ı kurar; `outcome` sonucu söyler (Scheduled/AlreadyQueued/NoGuardian/NoConsent), gönderilmiş/başarısız/iptal job aynı satırda yeniden kuyruğa alınır, ödenmiş/iptal aidatta 409
GET    /api/receivables/{receivableId}/reminder-preview   ✅ veliye gidecek aidat hatırlatmasının doldurulmuş metni, alıcı ve engel (veli yok / izin kapalı / şablon pasif); job açmaz

GET    /api/students/{studentId}/makeup-credits  ✅ A2
POST   /api/makeup-credits/{creditId}/use        ✅ yeni bir MAKEUP dersi açar

GET    /api/me/notifications                     ✅ oturumdaki personelin ekran içi bildirimleri {items,unreadCount}
POST   /api/me/notifications/{id}/read            ✅ yalnızca kendi bildirimi - başkasınınki 404
POST   /api/me/notifications/read-all             ✅ zili sıfırlar
GET    /api/me/notification-preferences          ✅ AN: Bildirimlerim - numara + başlık başına WhatsApp/e-posta (yalnızca kendi)
PUT    /api/me/notification-preferences          ✅ {phoneNumber? (yalnızca Admin), topics?[]} - öğretmen numara gönderirse 403
GET    /api/me/pending-lesson-notes               ✅ yalnızca Teacher (Admin 403) - yoklaması GELDİ girilmiş, bitmiş, notu yazılmamış dersler (son 14 gün) {items,lookbackDays} - N1

GET    /api/notifications                        ✅ ?status=&page=&pageSize= (varsayılan 50, en fazla 200) - yanıt {items,totalCount,page,pageSize} zarfında (ARC-3)
                                                    ?view=Recent|Upcoming|Problems|Cancelled - Mesaj Merkezi görünümleri (AP); view yoksa eski sıralama
GET    /api/notifications/summary                ✅ görünüm sayıları, 7 günlük gönderim/sıradaki, en yakın/en uzak bekleyen, hatırlatma dakikası (AP)
POST   /api/notifications/{notificationId}/retry ✅ yalnızca FAILED durumundan
GET    /api/webhooks/whatsapp                    ✅ Meta abonelik doğrulama handshake'i
POST   /api/webhooks/whatsapp                    ✅ imza doğrulama + idempotency + RSVP/opt-out/intent yönlendirme
POST   /api/dev/whatsapp/simulate-text           ✅ yalnızca Development - serbest metin/opt-out testi
POST   /api/dev/whatsapp/simulate-rsvp           ✅ yalnızca Development - imzalı RSVP butonu testi ("Faz 3'ten itibaren rsvp_attending_late de kabul eder)

(kaldırıldı) /api/message-templates             ❌ şablon editörü kaldırıldı - Meta şablonu sabit, gövde migration'la (10-decisions T1)

GET    /api/notification-automation-settings     ✅ Faz 3 - hatırlatma süresi/aktiflik/3. RSVP seçeneği (tek satırlık kurum ayarı)
PUT    /api/notification-automation-settings     ✅ günceller; bekleyen LessonReminder job'larını yeniden hesaplar veya (kapatılırsa) iptal eder, audit_log'a yazar

GET    /api/enrollments/{enrollmentId}/prepay-preview ✅ H7/H8 - ?startPeriod=&months= - taban/indirim/net toplam, sunucu hesaplar
POST   /api/enrollments/{enrollmentId}/prepay-plans   ✅ H8 - 1-24 ay peşin tahsilat; expectedTotal ekranla sunucu ayrışmışsa 409
GET    /api/billing/board?year=2026                  ✅ H17 - Aidatlar ekranının tek kaynağı: yılın her kurs kaydı × ayı (durum, tutar, ödenen, son ödeme tarihi) + kardeş/çoklu kurs olguları
GET    /api/enrollments/{enrollmentId}/collection-preview ✅ H17 - ?periods=2026-09&periods=2026-10&sibling=&multiCourse=&prepay=&manualPercent= - seçilen ayların sunucu hesabı
POST   /api/enrollments/{enrollmentId}/collections    ✅ H17 - seçilen aylar + indirim seçimi (null = donmuş tutar), expectedTotal, agreedTotal (küsürat) veya partialAmount (tek ay, kısmi); Idempotency-Key zorunlu; tek transaction

GET    /api/instrument-maintenance-settings      ✅ Admin; bakım periyodu/aktiflik/kanal ve rızalı veli sayısı
PUT    /api/instruments/{instrumentId}/maintenance-setting ✅ Admin upsert + audit
POST   /api/instrument-maintenance-settings/run-due ✅ vadesi gelen rızalı veli job'larını idempotent planlar

GET    /api/expenses                             ✅ Faz 2 - Maliyet Takibi gider defteri, ?from=&to= filtresiyle
POST   /api/expenses                             ✅ maaş/elektrik-su/kira/diğer - kayıtlar silinmez
GET    /api/recurring-expenses                   ✅ M9 - her ay tekrar eden gider kalemleri + tutar geçmişi (aylar "YYYY-MM")
POST   /api/recurring-expenses                   ✅ kalem + ilk aylık tutar (effectiveFrom ayından itibaren)
POST   /api/recurring-expenses/{id}/amounts      ✅ seçilen aydan itibaren yeni tutar; eskisi kapanır, silinmez (geçmişe 409)
POST   /api/recurring-expenses/{id}/end          ✅ kalemi lastMonth ayının sonunda bitirir
GET    /api/teacher-payouts/week                 ✅ O1 - bir ödeme haftasının (pazartesi→cumartesi) öğretmen tablosu; ?weekStart= yoksa bu hafta
POST   /api/teacher-payouts                      ✅ haftanın ödemesini Maaş gideri olarak yazar; (teacher_id, week_start) tekil, tutarı sunucu hesaplar
GET    /api/lessons/{lessonId}                   ✅ #20 - tek ders, takvim satırıyla aynı biçim (bildirimden derse gitmek için); öğretmen yalnızca kendi dersi, başkasınınki 404
GET    /api/term-reports                         ✅ Z - ?term=2025-1 (yoksa bu dönem): karne yazılacak kurs kayıtları ve durumları; öğretmen yalnızca kendi kayıtlarını görür
GET    /api/enrollments/{id}/term-reports/{term}  ✅ Z - karne + dönem verileri (taslakta canlı, yayında dondurulmuş)
PUT    /api/enrollments/{id}/term-reports/{term}  ✅ Z - { comment } taslağı kaydeder; yayındaysa 409
POST   /api/enrollments/{id}/term-reports/{term}/publish    ✅ Z - verileri dondurup yayınlar; yorum zorunlu
POST   /api/enrollments/{id}/term-reports/{term}/unpublish  ✅ Z - yayından kaldırır (veli artık görmez)
GET    /api/guardian/me/students/{studentId}/term-reports   ✅ Z - veli: yalnızca yayınlanmış karneler
GET    /api/teacher-payouts/my-week              ✅ Y1 - öğretmenin kendi ödeme haftası: tamamlanan/yoklaması eksik ders sayısı, Ödendi/Ödenmedi, haftanın başlamış dersleri yoklama durumlarıyla; tutar YOK. ?weekStart=
PUT    /api/teacher-payouts/rates/{teacherId}    ✅ öğretmenin ders başı ücreti (öğretmen başına tek satır, eski değer audit'e)

POST   /api/guardians/{guardianId}/virtual-iban  ✅ Phase 6 (E1) - veliye sanal IBAN atar, aktifken tekrar atanamaz
GET    /api/guardians/{guardianId}/virtual-iban  ✅ atanmışsa döner, yoksa 404
GET    /api/bank-transactions                    ✅ ?status=&page=&pageSize= (varsayılan 50, en fazla 200) - yanıt {items,totalCount,page,pageSize} zarfında (ARC-3)
GET    /api/bank-transactions/{transactionId}/candidates   ✅ Elle çözüm için velinin açık aidatları (dönem, öğrenci, enstrüman, kalan bakiye, tutarın sığıp sığmadığı)
POST   /api/bank-transactions/{transactionId}/resolve   ✅ NeedsReview'ı elle bir Receivable'a bağlar (veya "hiçbirine sayma")
POST   /api/webhooks/bank                        ✅ paylaşılan-sır başlığı ile doğrulama + idempotency + eşleştirme (gerçek sağlayıcı seçilince imza şeması değişecek)
POST   /api/dev/bank/simulate-transaction        ✅ yalnızca Development - eşleştirme mantığını gerçek sağlayıcı olmadan test eder

POST   /api/guardian/otp/request                 ✅ yalnızca kayıtlı veli telefonu için WhatsApp OTP
POST   /api/guardian/otp/verify                  ✅ GuardianOnly cookie oturumu açar
GET    /api/guardian/me                          ✅ oturumdaki veliyi döner (+ canSetPasswordWithCode, docs/10-decisions.md AU5)
POST   /api/guardian/change-password             ✅ veli kendi şifresini değiştirir (mevcut + yeni, en az 6 karakter) - Q1
GET    /api/guardian/me/students                 ✅ yalnızca bağlı öğrenciler
GET    /api/guardian/me/students/{studentId}/calendar ✅ yalnızca bağlı öğrencinin takvimi
POST   /api/guardian/me/lessons/{lessonId}/rsvp  ✅ yalnızca bağlı ders için veli RSVP'si
GET    /api/guardian/me/lesson-requests          ✅ BI - {noticeHours, requests}: bekleyenler + son 30 günde sonuçlananlar
POST   /api/guardian/me/lessons/{lessonId}/cancel-request ✅ BI - {note?}
GET    /api/guardian/me/makeup-credits/{creditId}/slots   ✅ BI - seçilebilir telafi saatleri
POST   /api/guardian/me/makeup-credits/{creditId}/request ✅ BI - {startAt, note?}
POST   /api/guardian/me/lesson-requests/{id}/withdraw     ✅ BI
GET    /api/guardian/me/recap                    ✅ BL4 - {period, studentIds}: açık dönem ve o dönemde dersi olan çocuklar
GET    /api/guardian/me/students/{studentId}/recap ✅ BL4 - çocuğun yıl özeti; okul açmadıysa 404
GET    /api/guardian/me/billing                  ✅ yalnızca bağlı öğrencilerin salt-okunur aidat/telafi/IBAN görünümü + birebir dersin delikli kartı (`card`)
GET    /api/guardian/me/messages                 ✅ yalnızca velinin giden WhatsApp bildirim geçmişi (son 50)

GET    /api/dashboard/today                     ✅ rol bazlı kapsam (docs/04-permissions.md) - denetim E2/ARC-6

GET    /api/system/health                       ✅ DB + yedek tazeliği + sır içermeyen sağlayıcı durumları
GET    /api/backup-runs                         ✅ Faz 4 - ?page=&pageSize= (varsayılan 20) - yanıt {items,totalCount,page,pageSize} zarfında
POST   /api/backup-runs/trigger                 ✅ Faz 4 - manuel yedeklemeyi arka planda başlatır, hemen 202 döner
```

## `GET /api/dashboard/today` örnek yanıt

```json
{
  "todayLessons": 22,
  "attending": 15,
  "notAttending": 2,
  "noResponse": 5,
  "pendingChangeRequests": 3,
  "overduePayments": 8,
  "upcomingBirthdays": [
    { "studentId": "...", "studentName": "Ela Kaya", "birthDate": "2017-09-16", "nextOccurrence": "2026-09-16", "daysUntil": 5, "turningAge": 9 }
  ],
  "upcomingSchoolEvents": 1
}
```

Rol bazlı davranış: `TEACHER` bu uç noktayı çağırdığında sayılar okul geneli değil, yalnızca kendi dersleri üzerinden hesaplanır (bkz. `docs/04-permissions.md`).

`upcomingBirthdays` önceden yalnızca bir sayıydı (hiçbir ekranda gösterilmiyordu) - kullanıcı isteğiyle 30 günlük pencere içindeki öğrencilerin gerçek listesine (`daysUntil`'e göre artan sırayla) çevrildi, `/dashboard` ana ekranında "Yaklaşan Doğum Günleri" bölümü olarak gösterilir.

## Show — yıl sonu gösterisi (I5–I9)

```
GET    /api/recap/school?period=2026                 ✅ okulun yıl özeti (BL)                 Admin
GET    /api/recap/students/{studentId}?period=2026   ✅ öğrencinin yıl özeti                  Admin
GET    /api/recap/guardian-period                    ✅ {period}: velilere açık dönem, null kapalı  Admin
PUT    /api/recap/guardian-period                    ✅ {period}: "2026" / "2026-2027" / null       Admin
GET    /api/shows                                    ✅ özet liste (sıra/öğrenci/süre)      Teacher+Admin
GET    /api/shows/{showId}                           ✅ tam program                          Teacher+Admin
POST   /api/shows                                    ✅                                      Admin
PATCH  /api/shows/{showId}                           ✅                                      Admin
DELETE /api/shows/{showId}                           ✅ programı da siler (cascade)          Admin
POST   /api/shows/{showId}/items                     ✅ sona ekler                           Admin
PATCH  /api/shows/{showId}/items/{itemId}            ✅                                      Admin
DELETE /api/shows/{showId}/items/{itemId}            ✅ kalan sıraları yeniden numaralar      Admin
POST   /api/shows/{showId}/items/reorder             ✅ tüm sıra tek çağrıda; eksik liste 400 Admin

GET    /api/shows/{showId}/stage                     ✅ ŞU AN / SIRADAKİ / ONDAN SONRAKİ      Teacher+Admin
POST   /api/shows/{showId}/start                     ✅ başlatır ve ilk sıraya geçer          Admin
POST   /api/shows/{showId}/advance                   ✅ program bittiyse 409                  Admin
POST   /api/shows/{showId}/back                      ✅ ilk sıradaysa 409                     Admin
POST   /api/shows/{showId}/goto/{itemId}             ✅ araya atlama                          Admin
POST   /api/shows/{showId}/finish                    ✅                                       Admin
POST   /api/shows/{showId}/reopen                    ✅ yanlışlıkla bitirilirse geri alır     Admin

GET    /api/students/{studentId}/photo                ✅ ETag'li, 304 döner                   Teacher+Admin
PUT    /api/students/{studentId}/photo                ✅ multipart, ≤2 MB, JPEG/PNG/WebP      Admin
DELETE /api/students/{studentId}/photo                ✅                                      Admin
```

## Kalıcı kişi silme (I1–I4)

```
GET    /api/students/{studentId}/deletion-impact      ✅ ne silineceğinin dökümü               Admin
DELETE /api/students/{studentId}[?force=true]         ✅ ödeme varsa force olmadan 409         Admin
GET    /api/teachers/{teacherId}/deletion-impact      ✅                                       Admin
DELETE /api/teachers/{teacherId}[?force=true][&reassignTo=]  ✅ devir varsa hiçbir veri silinmez  Admin
```

## Öğretmen portalı — öğrenci silme talepleri (J2)

```
POST   /api/students/{studentId}/deletion-requests       ✅ öğretmen kendi öğrencisi için; gerekçe zorunlu   Teacher+Admin
GET    /api/student-deletion-requests[?status=]          ✅ öğretmen kendi talepleri, admin tümü + etki dökümü Teacher+Admin
POST   /api/student-deletion-requests/{id}/approve       ✅ onaylar ve siler (PersonEraser)                   Admin
POST   /api/student-deletion-requests/{id}/reject        ✅                                                    Admin
```

İzni gevşetilen mevcut uçlar (J1) — hepsi "kendi öğrencisi" kapsamıyla:
`POST /api/teachers/{id}/students`, `PATCH /api/students/{id}`,
`POST /api/students/{id}/enrollments`, `POST|GET /api/students/{id}/guardians`,
`PATCH /api/students/{id}/guardians/{guardianId}`,
`POST /api/guardians`, `PATCH /api/guardians/{id}`.
`GET /api/guardians` (okul geneli liste) Admin'de kaldı.

## Uygulama içi asistan (AE, AE9)

```
POST   /api/assistant/chat                       ✅ Teacher+Admin - { message (1-1000), history[{role: user|assistant, content}] (≤16, MASKELİ, önceki yanıttan aynen), studentId? } → { reply, cards[{kind: progress|lessons|makeup|reschedule|dues|navigate, student?, move?, navigation?}], history }. Dil modeli (DeepSeek) salt okunur araçlarla çalışır, kayıt değiştirmez; yazma işleri kartta onayla mevcut uçlardan. Model yapılandırılmamışsa 503
```
