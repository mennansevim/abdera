# Abdera — Çalışma Kuralları

Bu dosya kod yazarken tekrar tekrar anlatılmaması gereken mimari kararları sabitler. Tasarım gerekçeleri için `docs/10-decisions.md`; alan modeli için `docs/02-modules.md` ve `docs/03-erd.md`.

## Stack

.NET 10 (LTS) · ASP.NET Core Minimal API · EF Core 10 + Npgsql · PostgreSQL 16 · elle doğrulama (`ValidationFailedException`; FluentValidation kullanılmıyor, `docs/10-decisions.md` C6) · `PasswordHasher<T>` + httpOnly cookie oturumu (tam ASP.NET Core Identity değil — kendi minimal `users` tablomuz var, bkz. `docs/03-erd.md`) · Serilog · Next.js 16 (App Router) + TypeScript + Tailwind + TanStack Query (shadcn/ui Phase 2'de UI büyüyünce eklenecek).

Yeni bağımlılık eklemeden önce sor: bu ölçekte (6–8 öğretmen, ~150 öğrenci) gerçekten gerekli mi, yoksa `BackgroundService` / `DbContext` / dahili bir sınıfla zaten çözülüyor mu? Şüpheye düşersen eklemeden bırak, `docs/10-decisions.md`'ye not düş.

## Backend yapısı — modül başına dikey dilim

Master prompt'un `api/application/domain/infrastructure` dört katmanını **kullanma**. Bunun yerine modül başına:

```
Modules/Billing/
  Domain/          # entity, enum, invariant — Spring MVC/EF'e bağımlı değil
  Features/        # her use-case tek dosya: request + handler + endpoint kaydı
    RecordPayment.cs
    SendPaymentReminder.cs
  Persistence/      # IEntityTypeConfiguration<T>, seed data
```

- **Repository pattern yok.** `AbderaDbContext` zaten Unit of Work + Repository; handler'lar doğrudan ona bağımlı.
- Tek `AbderaDbContext`, modül başına ayrı context açma.
- **Modül sınırı yazmadadır, okumada değil** (`docs/10-decisions.md` BG1): okuma sorgusu başka modülün tablosuna doğrudan join atabilir (tek DB, tek context; navigation property değil, açık `Join`/`Where`). Başka modülün entity'si doğrudan değiştirilmez; değişiklik o modülün açık fonksiyonundan geçer (`PersonEraser`, `LessonChangeNotice`, `AttendanceRecorder` gibi). Fiyat, telafi, ödeme haftası gibi domain hesapları yalnızca kendi modülündeki tek yerdedir.
- Use-case büyüdüğünde dosyayı böl, ama "her katman için bir dosya" diye önden bölme.

## Veri kuralları

- Para: `decimal(12,2)` + ayrı `currency` kolonu. **`double`/`float` asla.**
- Zaman: veritabanında her zaman `timestamptz` (UTC instant). Yerel gösterim/hesaplama `Europe/Istanbul` ile uygulama katmanında yapılır, saat dilimi konfigürasyondan okunur — hardcode etme.
- Dışa açık kaynak id'leri: UUID. Sıralı int public API'de görünmez.
- Mutasyona açık her tabloda `created_at`, `updated_at`. Eşzamanlı düzenleme riski olan tablolarda optimistic concurrency (`xmin` veya `rowversion` kolonu).
- Finansal/audit kayıt **silinmez** — durum kolonu veya soft delete kullanılır (`CancelledAt`, `Status=INACTIVE`). **Tek istisna:** yöneticinin bir öğrenciyi/öğretmeni kalıcı silmesi (`docs/10-decisions.md` I1) — kullanıcının açık talebi. O yol `Modules/People/Infrastructure/PersonEraser.cs` üzerinden gider; ne silineceğini önce sayar, para varsa açık onay ister ve `audit_log`'a yazar. Başka öğrencisi kalmayan veli de öğrenciyle birlikte silinir (kardeşi olan veya sanal IBAN'ına havale düşmüş veli kalır - `docs/10-decisions.md` M1). `audit_log`'un kendisi bu akışta da asla temizlenmez.
- Para, takvim ve rıza (consent) değiştiren her use-case `audit_log`'a yazar: kim, ne zaman, hangi kayıt, önceki/yeni değer.

## Kritik veritabanı kısıtları (bunları migration'dan düşürme)

```
UNIQUE (lesson_series_id, start_at)                         -- mükerrer ders üretimi engeli
UNIQUE (type, reference_type, reference_id) ON notification_jobs   -- idempotency anahtarı
UNIQUE (user_id, type, reference_type, reference_id) ON staff_notifications  -- ekran içi bildirim idempotency
UNIQUE (provider_event_id) ON whatsapp_webhook_events
UNIQUE (lesson_id) / (makeup_credit_id) WHERE status = 'Pending' ON guardian_lesson_requests  -- tek bekleyen veli talebi
UNIQUE (enrollment_id, period) ON receivables              -- aylıkta "2026-10", birebir dönem aidatında "D003" (AD3)
UNIQUE (teacher_id, period) ON teacher_monthly_group_payouts   -- grup dersi aylık pay çift ödeme engeli
CHECK (end_at > start_at)
CHECK (amount >= 0)
```

`tuition_rates`: aynı ders türü (`course_kind`) için **açık uçlu yalnızca bir tarife** olabilir — `UNIQUE (course_kind) WHERE effective_until IS NULL`. Yeni tarife açılırken öncekisi bir gün öncesinden kapatılır, böylece hiçbir gün iki tarifeye birden düşmez. En eski tarifeden önce başlayan tarife (geçmiş bir ayı kapsamak için) en eski tarifenin bir gün öncesinde kapanır (M3). Tam aralık çakışması kontrolü yine uygulama katmanındadır (genel `EXCLUDE` kısıtıyla ifade edilemeyecek kadar tabloya özel).

## İş kuralları — kodda unutulmaması gerekenler

- **Fiyat snapshot'ı:** `Receivable` oluşurken hesabın TAMAMI satıra donar — `tuitionRateId` + `baseAmount` + `discountPercent` + `discountReason` + `amount`. Sonraki bir zam veya politika değişikliği geçmiş `Receivable`'ları değiştirmez. Bir aidat satırına bakan admin "bu tutar nereden geldi" sorusunu başka tabloya gitmeden yanıtlayabilmeli.
- **Aidat tutarının tek ekseni ders türü:** fiyat enstrümana ve ders süresine göre DEĞİŞMEZ; yalnızca `Enrollment.CourseKind` (Birebir/Grup) belirler (`docs/10-decisions.md` H1). Yeni bir fiyat ekseni eklemeden önce onay al — eski dört katmanlı model (fiyat listesi → kalem → ücret planı → aidat) tam olarak bu yüzden kaldırıldı.
- **İndirim birleşimi:** birden fazla otomatik indirim (çoklu kurs / kardeş) uygulanabiliyorsa **en yükseği** alınır, toplanmaz. `Enrollment.ManualDiscountPercent` doluysa otomatik kuralların **yerine** geçer. Peşin ödeme indirimi bunun **üstüne**, bileşik olarak biner (%5 + %10 = %14,5). Hesabın tek yeri `TuitionCalculator` — kopyasını çıkarma. Kardeş indirimi (%4) seçilen indirimse net tutar en yakın 50 TL'ye yuvarlanır (6.000 → 5.750; peşinle birlikteyse son tutar), çoklu kurs ve elle indirim yuvarlanmaz (`docs/10-decisions.md` AR).
- **Birebir derste aidat 4 derslik dönemle açılır** (`docs/10-decisions.md` AD): Yalnızca Geldi kartın bir satırını doldurur (telafi dersi de Geldi olunca), Gelmedi ve Mazeretli doldurmaz (AD13); n. dönemin ilk dersi işlenince n. dönem aidatı (`period = "D00n"`) tahakkuk eder, vade +7 gün. Tahakkukun tek yeri `CycleReceivableAccruer` - yoklama yazan **her** yol (elle, ders notundan otomatik) kaydettikten sonra `SyncForLessonAsync` çağırır; yeni bir yoklama yolu eklerken unutma. Sayaç öğrencinin ilk giriş gününde başlar (`enrollments.cycle_starts_on`, ay ortası olabilir; boşsa `billing_settings.cycle_billing_starts_on`) - başlangıcın tek hesabı `BillingCycle.StartFor`. O aydan itibaren birebir kayda aylık aidat açılmaz (`TuitionPricer.BillsByCycle`); sayaç ayından beri açılmış aylık aidatlar dönemleri sırayla karşılar - her 4 ders bir ödeme, alınmış ödemeler en erken dönemleri karşılar (önce ödenmiş aylıklar, sonra ödenmemişler); ödeme görmüş D00n kendi dönemini korur, aylık aidat sonrakine kayar (`CycleReceivableAccruer.AssignCoverage`, AD14, AD16). Karttan tahsilat dönemin gerçek aidatıyla yapılır (`receivable.period`); karşılanan dönem `D00n` olarak tahsil edilemez. Karta elle yazılan geçmiş dersler (`manual_attendance_entries`, AD10) de satır doldurur; sayımın tek yeri `CycleReceivableAccruer.LoadCardLessonsAsync`. Ayrı bir "ilk giriş" seçimi yok: karta yazılan en erken satır sayacın başlangıcıdır, geriye dönük yazım geçen ayın 1'ine kadar (`AttendanceCards.EntriesFrom`, AD11). Grup dersi aylık kalır. Gelir raporları dönem aidatını `accrued_on` ayına sayar (`BillingCycle.AccrualMonth`) - `receivables.period`'u ay sanan yeni bir sorgu yazarken buna dikkat et.
- **Aidat ekranı iki sekme, tek görünüm, tek ödeme penceresi** (`docs/10-decisions.md` H17, AD18): **Aidatlar** ve **Fiyat politikası**. Aidatlar tek görünümdür: birebir öğrencinin delikli kartı (4 delik + para yuvası, `app/dashboard/billing/attendance-cards.tsx`), altında kartı olmayan kayıtların (grup dersi) "Aylık aidatlar" listesi; Liste/Çizelge/Kartlar seçimini geri getirme. Durum dili dört kelime: Ödenmedi · Yaklaşıyor · Tamam · Başlamadı. Karta dokununca tüm kartlar tarihleriyle açılır, ders ve ödeme tarihi oradan düzeltilir. Arayüzün tek tahsilat yolu `POST /api/enrollments/{id}/collections` (`Collections.cs`); ikinci bir ödeme formu/giriş noktası açma. "Ödeme al" sade pencere `QuickCollect`'i açar (`collect-sheet.tsx`): yalnızca tarih + tutar (AD16, AD17); tam pencere (`CollectSheet`: aylar/dönemler → indirimler → tahsil et; toplu ödeme birden fazla dönem seçmektir) geçmişteki "Ayrıntılı ödeme"den ya da aylık listede isme dokununca açılır. Borç AÇMAK (`/api/receivables/monthly-run`, otomatik üretim) ile PARA ALMAK (`/collections`) ayrı işlerdir; arayüz metninde ikisini aynı cümlede birleştirme.
- **Kardeş indirimi açık bir işarettir, çıkarım DEĞİL** (`students.sibling_discount`, `docs/10-decisions.md` H13). Öğrenci künyesindeki kutuyu yalnızca Admin işaretler; ortak veliden (`student_guardians`) kardeşlik türetme kuralı kaldırıldı - iki yönde de yanlış sonuç veriyordu. `Students.UpdateRequest.SiblingDiscount` `bool?`: gönderilmezse alana dokunulmaz, Admin değilse yok sayılır (öğretmenin künye düzenlemesi indirimi kapatmasın). **Çoklu kurs indirimi çıkarım olarak kalır** - aktif kurs kaydı sayısı sistemin kendi verisi.
- **Ödeme görmüş aidat yeniden fiyatlanamaz:** `Receivable.Reprice` `Paid`/`Partial`/`Cancelled` durumda `ConflictException` fırlatır. Tek istisna tutarı 0 olduğu için kapanmış aidattır (`IsSettledAtZero`, AW3) - üzerinde para yoktur. Peşin ödeme kampanyası daha önce açılmış ama ödenmemiş bir ayı kampanya oranına çekebilir; para girmiş bir aya dokunamaz.
- **Açık borcun tek okuma yeri `OpenDues`** (`docs/10-decisions.md` AW5): birebir kayıtta borç kartın okuduğu hâlidir. Veliye ya da yöneticiye borç gösteren yeni bir sorgu ham `receivables` okumasın. Net tutarı 0 olan aidat (tam burs) `Paid` doğar (AW3). Ödeme geri alan/düzelten yol kaydettikten sonra `CycleReceivableAccruer.SyncForEnrollmentAsync` çağırır (AW2).
- **Ders satırı kilidi:** dersin durumunu değiştiren her yol `LessonRowLock` (ya da `UpdateLesson`'daki `FOR UPDATE`) ile satırı kilitler; `Lesson`'da concurrency kolonu yok, kilitsiz çift dokunuş iki telafi hakkı açar (AW8).
- **Peşin ödeme tutarını sunucu hesaplar:** istemci yalnızca gördüğü toplamı (`expectedTotal`) teyit eder, ayrışma varsa işlem durur. İstemcinin gönderdiği tutara güvenme. Tek istisna yöneticinin açıkça girdiği `agreedTotal`'dır (küsürat/yuvarlama, M2): sunucu yine önce kendi hesabını yapar, sonra farkı `TuitionCalculator.AdjustToAgreedTotal` ile aylara dağıtır; tutar tarife toplamını aşamaz.
- **Ders değişikliği personel bildirimi:** iptal, saat değişikliği ve telafi planlama `LessonChangeNotice` üzerinden dersin öğretmenine + yöneticilere (işlemi yapan hariç) ekran içi bildirim düşer; e-posta `IStaffNotifier.FlushEmailsAsync` ile SaveChanges'ten **sonra** gönderilir. Yeni bir ders değiştiren yol eklerken ikisini de çağır (M4).
- **Veli talebi takvimi değiştirmez** (`docs/10-decisions.md` BI): portaldan gelen iptal/telafi isteği `guardian_lesson_requests`'e düşer, yönetici onaylayınca `CancelLesson.ApplyAsync` / `MakeupCredits.PlanAsync` çalışır - telafi planlamanın tek yeri `PlanAsync`. 24 saat kuralı talebin açıldığı ana göre işler (`noticeGivenAt`). Dersi iptal eden, taşıyan, kaldıran, yoklamasını yazan ya da telafi hakkını kullanan/geri alan yeni bir yol `GuardianLessonRequestCloser`'ı çağırır; kilit sırası önce ders/hak, sonra talep.
- **Veli yanıtı öğretmene:** gelemiyor/gecikecek yanıtı `RsvpStaffNotice` üzerinden öğretmene ekran içi bildirim + (künyede numara varsa ve Bildirimlerim'de kapatmadıysa) `teacher_rsvp_alert` WhatsApp'ı olarak gider. Yeni bir RSVP yazan yol eklerken bunu çağır (`docs/10-decisions.md` AK).
- **Personel WhatsApp'ı ekran içi satıra bağlıdır** (`docs/10-decisions.md` AN): ders değişikliği ve yoklama sorusu WhatsApp'ı `StaffNotifier` satırı açarken, kişinin Bildirimlerim tercihine (`staff_notification_preferences`) ve numarasına (`StaffContacts`: öğretmende künye, yöneticide `users.phone_number`) bakarak kuyruğa girer; job'ın referansı o satırdır (`reference_type = "staff_notification"`). Yeni bir personel bildirimi WhatsApp'a çıkacaksa `StaffAlertTopics.For`'a başlığını ekle, şablonu `WhatsAppTemplateNames.StaffTemplates`'e koy - onay kapısının personel istisnası yalnızca o listeye ve aktif personel numarasına açık. Yoklama butonu (`StaffAttendanceButton`) yoklamayı `AttendanceRecorder` ile yazar; yoklama yazan yeni bir yol da onu kullanmalı.
- **Ders değişince eski job iptali:** bir `Lesson` `RESCHEDULED`/`CANCELLED` olduğunda, o derse bağlı bekleyen (`PENDING`) `NotificationJob` iptal edilir ve gerekiyorsa yeni saate göre yenisi kurulur. Bu invariant'ı bozan her değişiklik testle korunmalı.
- **Ders hatırlatmasının zamanı tek yerde hesaplanır** (`docs/10-decisions.md` BA): `LessonReminderPlan` (ders günü sabit saat, hafta içi/hafta sonu ayrı + dersten 1-4 saat önce). Ders kuran, taşıyan ya da geri koyan her yol `INotificationScheduler.ScheduleLessonRemindersAsync` çağırır, `StartAt.AddMinutes(-...)` yazma. İki job tipi vardır (`LessonReminderSameDay`, `LessonReminder`); hatırlatma sorgusu `LessonReminderPlan.Types`'ı kullanır. Veli uygulamadan ya da WhatsApp'tan yanıt verdiyse hiçbiri gitmez (BA9).
- **Pasife alma dersleri kaldırır** (`docs/10-decisions.md` AI): öğrenci `Active → Inactive` olunca kurs kayıtları biter, gelecek Normal/Telafi dersleri `FutureLessonRemoval` ile takvimden kalkar, para ve geçmiş değişmez, kredi doğmaz. Pasif öğrenciye ders üretilmez (`GenerateForSeriesAsync`).
- **Telafi kredisi:** dersten ≥24 saat önce iptal edilirse `MakeupCredit` oluşur (kaynak ders + son kullanma tarihi ile). Habersiz gelmeme (no-show) kredi doğurmaz, ücret tahakkuk eder. Bu **varsayılan** türetmedir: `CancelLesson.Request.GrantMakeupCredit` (`bool?`) dolduysa karar odur — takvimdeki "Telafisiz iptal" okul kaynaklı iptalde de kredi doğurmaz (`docs/10-decisions.md` A2 altındaki satır). Açık seçim `audit_log`'a politikanın ne diyeceğiyle birlikte yazılır. **Mazeretli yoklama** da kredi doğurur (dönem kartındaki birebir ders dahil - AD13 AD7'yi kaldırdı): ders gününden itibaren 21 gün geçerli, telafi dersi bu pencereye planlanır; yoklama Mazeretli'den çıkarsa kullanılmamış hak `Revoked` olur (`ExcusedMakeupCredit`).
- **Yıl özeti yalnızca kutlar** (`docs/10-decisions.md` BL): karelere gelinmeyen ders, düşük derece, borç, soyadı ya da öğrenci sıralaması ekleme. Hesabın tek yeri `RecapCalculator`, cümlelerin `recap-slides.ts`. Yarım yıllık kayıtta ders ve süre tüm yıla oranlanır ve karede "tahmini" yazar (BL7); başka sayıyı tahmin etme. Veli yalnızca okulun açtığı dönemi ve kendi çocuğunu görür (`GuardianRecap`); yönetici ucunu veliye açma.
- **İptal geri alınabilir** (`docs/10-decisions.md` AZ): `RestoreLesson` dersi kendi gününe (istenirse aynı gün başka saate) geri koyar ve iptalden doğan kullanılmamış telafi hakkını `Revoked` yapar - ders de telafi de olmasın diye. Harcanmış hak varken ve iptal edilmiş telafi dersinde reddeder. Arayüzün tüm girişleri (takvimdeki "n iptal", telafi penceresi, ders ayrıntısı, asistan) aynı uca gider.
- **Öğretmen ödeme haftası cumartesi kapanır:** öğretmenlere ders başına ve haftalık ödeme yapılır; ödeme haftası **pazartesi dahil → cumartesi dahil**'dir ve ödeme o cumartesi yapılır (`TeacherPayWeek`, `docs/10-decisions.md` O1). Pazar günü hiçbir ödeme haftasına girmez; Öğretmenler listesindeki Pzt–Cmt ders/tamamlanan sayılarıyla aynı pencere. Yalnızca `LessonStatus.Completed` dersler ödenir. Tutarı sunucu hesaplar (`TeacherPayRate.ComputeWeeklyAmount` - hesabın tek yeri), istemci yalnızca gördüğünü teyit eder; hesabın tamamı `teacher_weekly_payouts` satırına donar ve ödeme aynı transaction'da `expenses`'a Maaş kategorisiyle yazılır. Çift ödemeyi `UNIQUE (teacher_id, week_start)` engeller. Ödeme yalnızca Gelir ve gider ekranındaki **Gider ekle → Haftalık** sekmesinden yapılır (`components/teacher-payout-form.tsx`); Öğretmenler listesindeki "Ödeme yap" o formu öğretmen ve hafta seçili açar, listede yalnızca Ödendi/Ödenmedi durumu görünür. İkinci bir ödeme formu açma.
- **Grup dersi öğretmeni aylık gelir payı alır** (`docs/10-decisions.md` AC): dönemin Grup türü kayıtlarının iptal edilmemiş (tahakkuk) aidatlarının **%40'ı**, ayda bir, Gelir ve gider → Gider ekle → **Aylık grup** sekmesinden. Hesabın tek yeri `GroupLessonPay`; grup dersi satırları haftalık ders başı ödemeden ve kârlılığın ders başı maliyetinden `WithoutGroupLessons` ile çıkarılır - yeni bir öğretmen ödemesi/maliyet sorgusu yazarken bunu unutma, yoksa grup dersi iki kez ödenir. Ödeme `teacher_monthly_group_payouts`'a donar ve `expenses`'a Maaş yazılır (sabit gidere tekrar sayılmaz).
- **Kârlılık tahakkuk bazlıdır** (`docs/10-decisions.md` V): ay kârı = dönemin iptal edilmemiş aidatları − tamamlanan (bu ay: planlı) ders satırı × öğretmen ders ücreti − sabit gider. Haftalık öğretmen ödemesinin `expenses`'a yazdığı Maaş satırları sabit gidere tekrar sayılmaz. Hesabın tek yeri `ProfitabilitySnapshotBuilder` + `GrowthIdeaEvaluator`; ön yüz hesap yapmaz. Aylık AI yorumu ayda bir üretilir, ayda en fazla 3 yenileme; modele kişi adı gitmez.
- **Sessiz saat:** aidat hatırlatması ve yoklama sorusu gibi zamanlanmış (cron kaynaklı) bildirimler yalnızca `Notifications__QuietHoursStart/End` penceresinde gönderilir; pencere dışı job bir sonraki pencere başına ötelenir. Ders hatırlatması (dersten 1 saat önce) bu kurala tabi değil.
- **WhatsApp 24 saatlik pencere:** `Guardian.conversationWindowExpiresAt` her gelen mesajda yenilenir. Pencere kapalıyken serbest metin yerine onaylı template kullanılır.
- **Giriş ekranındaki rol seçimi bağlayıcıdır:** `POST /api/auth/login` gövdesindeki `expectedRole` hesabın gerçek rolüyle uyuşmazsa şifre doğru olsa bile `403` döner ve oturum HİÇ açılmaz. Denetim şifre doğrulamasının **ardından** çalışmalı; önüne alırsan yanlış şifreyle gelen biri hesabın rolünü (dolayısıyla varlığını) öğrenir. Alan boşsa denetim atlanır (rol seçimi olmayan istemciler).
- **Velinin hazır şifresi yok** (`docs/10-decisions.md` AX): ad soyaddan türeyen şifre kapatıldı. Veli yalnızca okulun verdiği rastgele şifreyle, kendi belirlediği şifreyle ya da WhatsApp koduyla girer; kontrolün tek yeri `Guardian.HasUsablePassword` + `GuardianAuth.PasswordMatches`. Giriş hatası her durumda aynı metindir, "bu velinin şifresi yok" deme.
- **Opt-out:** gelen mesaj `dur`/`iptal`/`stop` içeriyorsa rıza kapatılır, bekleyen job'lar iptal edilir, tek teyit mesajı gönderilir.

## Program.cs'te konfigürasyon okuma kuralı

`WebApplicationFactory` (test altyapısı) konfigürasyon override'ını yalnızca `builder.Build()` çağrısı **sırasında/sonrasında** uygular. `Program.cs`'te `builder.Configuration`'ı `Build()`'den önce senkron okuyup bir karara/istisnaya bağlarsan (`var x = builder.Configuration["..."] ?? throw ...`), testler bu değeri asla göremez ve kırılır.

Kural: bağlantı dizesi, cookie ayarları, CORS origin gibi değerleri **DI çözümlenirken** (`AddDbContext<T>((sp, options) => ...)`, `.AddCookie(options => ...)` gibi deferred delegate'ler içinde) oku, üstte `var` ile eager okuma. İstisna: bir arayüzün hangi somut sınıfa bağlanacağı (`IWhatsAppClient` → `Fake`/`Cloud`) gibi **yapısal DI kayıtları** `Build()`'den önce karar verilmek zorunda — bunlar gerçek ortam değişkenlerini görür, yalnızca `WebApplicationFactory`'nin test-time overlay'ini göremez; bu bilinen ve kabul edilmiş bir sınır, `Program.cs`'teki yorum satırına bak.

## Çok tablolu sorgularda OrderBy sırası

Birden fazla `Join` sonrası özel bir `record`'a projekte eden (`new LessonResponse(...)`) bir sorguda `.OrderBy(...)`'ı bu projeksiyondan **sonra** koyma — EF Core, bir record constructor'ının alanına göre sıralamayı SQL'e çeviremez ve çalışma zamanında "could not be translated" istisnası fırlatır (`Program.cs` build zamanı yakalamaz, yalnızca o satır ilk çalıştığında patlar — testlerde bu endpoint'i gerçekten HTTP üzerinden çağırmazsan fark edilmez, bkz. `Modules/Scheduling/Features/Calendar.cs` ve `PeopleAndSchedulingFlowTests.cs`).

Doğru sıra: `Join(...).Join(...).OrderBy(x => x.Entity.Alan).Select(x => new Response(...))` — sıralama her zaman son projeksiyondan **önce**, ham/anonim ara tip üzerinde yapılır. Yeni bir sorgu handler'ı yazarken bir `record`'a projekte edip hemen ardından `OrderBy` eklemeden önce bunu hatırla; mümkünse handler'ı gerçek bir `WebApplicationFactory` testiyle en az bir kez HTTP üzerinden çağırarak doğrula (yalnızca DB'ye yazılan satırı saymak yetmez).

## Elle JSON string'i asla string interpolation ile kurma

`audit_log.before_json/after_json` gibi `jsonb` kolonlarına yazılacak metni **asla** `$"{{\"amount\":{tutar}}}"` gibi string interpolation ile kurma — bir `decimal`'i interpolate etmek makinenin/konteynerin işletim sistemi kültürüne bağımlıdır (örn. tr-TR'de `1200,00`), bu da geçersiz JSON üretip `DbUpdateException` ile 500'e yol açar (gerçek bir prod bug'ı olarak bulundu, bkz. `BulkUpdate.cs`/`Payments.cs`/`MarkAttendance.cs` git geçmişi). Ayrıca elle kaçış (escaping) yapılmadığı için bir metin alanı tırnak/backslash içerirse de bozulur.

Kural: her zaman `System.Text.Json.JsonSerializer.Serialize(new { ... })` kullan — hem kültürden bağımsızdır (JSON sayıları her zaman `.` ile yazar) hem kaçışı otomatik yapar. Program.cs ayrıca uygulamanın varsayılan thread kültürünü `CultureInfo.InvariantCulture`'a sabitler (savunma katmanı) — ama bu, `JsonSerializer` kullanma kuralının yerini tutmaz, yalnızca ek güvenlik.

## Kullanıcıya gösterilecek metinde `new CultureInfo("tr-TR")` kullanıyorsan Dockerfile'ı kontrol et

WhatsApp mesajı/tarih-para gösterimi gibi **veliye görünecek** metinlerde (yukarıdaki JSON kuralının tersine) `CultureInfo.GetCultureInfo("tr-TR")` ile açık biçimlendirme doğru ve gereklidir — ama Microsoft'un resmi `mcr.microsoft.com/dotnet/aspnet:*-alpine` imajı `DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=true`'yu **varsayılan** taşır. Bu env değişkeni açıkken Dockerfile'da `icu-data-full` kurulu olsa bile .NET ICU'yu hiç yüklemez ve herhangi bir adlandırılmış kültür çağrısı (`new CultureInfo("tr-TR")` / `CultureInfo.GetCultureInfo("tr-TR")`) `CultureNotFoundException` fırlatır — yalnızca invariant kültür desteklenir.

Gerçek bir prod bug'ı olarak Faz 5'te bulundu: `NotificationDispatcher`, WhatsApp mesaj metnini tr-TR formatında biçimlendirmeye çalışırken bu istisnayı fırlatıp job'ları sessizce `FAILED`'a düşürüyordu — yerel test koşusu (macOS/Linux, Alpine değil) bunu hiç yakalamadı, yalnızca `docker compose up` ile canlı denemede ortaya çıktı. Kural: Dockerfile'da `icu-data-full` kurulumundan hemen sonra `ENV DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=false` satırının durduğunu doğrula — biri diğeri olmadan işe yaramaz. Yeni bir named-culture çağrısı eklerken mutlaka `docker compose up` ile canlı doğrula, birim testi bu sınıf bug'ı yakalamaz (bkz. `docs/11-progress-log.md` Faz 5 notu).

## Fontlar repoda tutulur — `next/font/google` kullanma

`frontend/src/app/fonts/` altındaki woff2 dosyaları `next/font/local` ile yüklenir. `next/font/google`'a
geri dönme: o API fontları **derleme anında** fonts.googleapis.com'dan çeker ve çekim başarısız olunca
`npm run build` `module not found: [next]/internal/font/google/<aile>_*.module.css` ile düşer. Gerçek bir
CI hatası olarak bulundu — aynı commit runner üzerinde sorunsuz derlenirken Docker imajı derlenirken
düştü ve `docker compose up` hiç ayağa kalkmadı, e2e smoke da onun arkasında kaldı. Üretim imajının
üçüncü parti bir servise bağlı olmaması gerekir.

Yeni bir ağırlık/stil gerekirse dosyayı indirip `fonts/`'a ekle. Hepsi **değişken (variable)** font:
aile başına tek dosya tüm ağırlıkları taşır, bu yüzden `weight` tek değer değil aralık verilir
(`"300 900"`). Alt küme **`latin` + `latin-ext`** olmak zorunda: Türkçenin ğ Ğ ş Ş İ harfleri Google'ın `latin` kümesinde yok. Yalnızca `latin` tutulduğu dönemde bu harfler sessizce yedek fonttan çiziliyordu. Yeni font eklerken `google/fonts` deposundaki değişken TTF'yi `pyftsubset` ile iki kümenin aralığına indir ve dosyada bu harflerin bulunduğunu doğrula.

## WhatsApp entegrasyonu

`IWhatsAppClient` arayüzünün iki implementasyonu vardır:
- `FakeWhatsAppClient` — mesajı veritabanına yazar + loglar, Meta hesabı gerektirmez. **Dev/test varsayılanı.**
- `CloudApiWhatsAppClient` — gerçek Meta Cloud API.

Provider seçimi `WhatsApp__Provider` ortam değişkeninden gelir; kod içinde hardcode edilmez. Yeni bildirim tipi eklerken her iki implementasyonu da güncelle — bkz. `abdera-notification` skill'i.

Webhook imzası (`X-Hub-Signature-256`) her istekte doğrulanır, doğrulanamayan istek reddedilir. Buton payload'larında tahmin edilebilir dahili id kullanılmaz — imzalı/opak referans (`WhatsApp__PayloadSigningKey`) kullanılır.

## Banka entegrasyonu (Faz 6, `docs/10-decisions.md` E1)

Master prompt'un başlangıçta hariç tuttuğu ("do not add ... bank reconciliation, bank integration") bir kapsam — kullanıcının açık onayıyla eklendi, kapsamı yalnızca **gelen havalenin otomatik `Receivable`'a işlenmesi** (sanal IBAN). Online ödeme/checkout, e-fatura, muhasebe entegrasyonu hâlâ kapsam dışı.

`IBankPaymentProvider` arayüzünün WhatsApp'takiyle aynı ikili yapısı vardır:
- `FakeBankPaymentProvider` — sahte bir IBAN üretir, gerçek bir sağlayıcı hesabı gerektirmez. **Dev/test varsayılanı.**
- Gerçek sağlayıcı (PayTR/Papara İşletme/banka Sanal IBAN ürünü) **henüz seçilmedi** — seçilince yeni implementasyon eklenir, `Banking` modülünün geri kalanı değişmez.

**Kritik iş kuralı — belirsizlikte asla otomatik davranma.** Gelen bir banka işlemi bir veliye (sanal IBAN üzerinden) kesin bağlanır, ama hangi `Receivable`'a sayılacağı yalnızca **tek bir net aday** varsa (tutar birebir eşleşiyor, ya da açıklamadaki dönem tekil bir adayı işaret ediyor) otomatik işlenir. Birden fazla aday veya hiç aday yoksa işlem `NeedsReview`'da kalır, admin elle çözer. Bu kuralı gevşetmek (örn. "en yakın tutara say") parada yanlış öğrenciye/aidata ödeme yazma riski taşır — ayrıntı ve algoritma: `docs/12-bank-integration.md`.

Otomatik eşleşen ödemelerde `Payment.CreatedBy` `null`'dır (bir admin yok) — `AuditLog.ActorUserId`'nin sistem-kaynaklı olayları `null` işaretlemesiyle aynı kural.

## Test stratejisi

- Zamanlama, RSVP, ücret hesaplama, ders-değişikliği onay kuralları → **saf birim testi**, gerçek veritabanı gerekmez.
- Testcontainers **yalnızca** gerçek Postgres davranışı gerektiren durumlarda: migration'lar, `FOR UPDATE SKIP LOCKED` yarışı, unique kısıt ihlalleri, webhook idempotency.
- Her yeni use-case en az bir mutlu yol + bir invariant-ihlali testiyle gelir.

## Dil

Kod, tip adı, değişken adı, commit mesajı gövdesi: **İngilizce**. Kullanıcı arayüzü metni ve WhatsApp mesaj şablonları: **Türkçe**. Domain terimleri için `docs/01-glossary.md`'deki eşleşmeyi kullan (örn. aidat → `Receivable`, telafi → `MakeupCredit`, veli → `Guardian`).

## Kişi silme — yeni tablo eklerken

`PersonEraser.cs`, bir öğrenciye/öğretmene bağlı satırları 15 tabloda tek tek temizler; bu tabloların çoğunda veritabanı FK'sı yoktur (modüller arası bağlar açık id sorgularıyla kurulur), dolayısıyla eksiksizliği ne EF ne de DB garanti eder. **Kişiye, kurs kaydına, derse veya aidata referans veren yeni bir tablo eklediğinde `PersonEraser`'a da ekle.** Unutursan `PersonDeletionFlowTests.Deleting_a_student_leaves_no_orphan_row_anywhere` kırılır — o test bu kuralın bekçisidir, listeyi genişletirken testi de genişlet.

`PersonEraser`'daki SQL betikleri ifade ifade çalıştırılır ve ayırmadan önce satır yorumları temizlenir: bir yorumun içindeki noktalı virgül daha önce ifade ayırıcı sanılıp betiği bozmuştu.

## Yapılmayacaklar

Mikroservis, Kafka/RabbitMQ/Redis/Kubernetes, Hangfire/Quartz gibi ek zamanlayıcı kütüphanesi, Repository pattern katmanı, sıfır implementasyonlu spekülatif arayüz (örn. AI özet arayüzü Phase 6'dan önce açılmaz), veli/öğrenci mobil uygulaması, online ödeme/e-fatura entegrasyonu — bunların hiçbiri MVP kapsamında değil ve eklenmesi `docs/10-decisions.md` üzerinden açıkça onaylanmadan yapılmaz.

**Not (AT — kısmi istisna):** "veli/öğrenci mobil uygulaması" yasaktı; kullanıcı 2026-12-11'de veli + öğretmen + yönetici girişli iOS/Android uygulamasını açıkça onayladı — bkz. `docs/10-decisions.md` AT. Kod `mobile/` (Expo). Backend'e mobil için ayrı uç/oturum modeli (JWT vb.) açılmaz; mobil web'in uçlarını ve cookie oturumunu kullanır. Mobile yeni bir ekran eklerken web'deki iş kuralı yorumlarını (tek tahsilat yolu, Geldi yorumu, hesabın tek yeri) aynen uygula. Push bildirimi ve AT6'da web'de kalan işler ayrı onay gerektirir.

**Not (E1 — kısmi istisna):** "Banka entegrasyonu" genel olarak yasak listesindeydi, ama kullanıcı Faz 6'da yalnızca **gelen havalenin otomatik `Receivable`'a işlenmesini** (sanal IBAN) açıkça onayladı — bkz. `docs/10-decisions.md` E1, `docs/12-bank-integration.md`. Online ödeme/checkout (veli sitede kart girip ödeme yapması), e-fatura, muhasebe entegrasyonu **hâlâ yasak** — bunlar E1'in onayladığı kapsamın dışında, ayrı bir onay gerektirir.
