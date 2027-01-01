# Migration Sırası

EF Core migrations (`dotnet ef migrations add ...`), master prompt'un istediği Flyway'in yerine (`CLAUDE.md` — stack kararı). Her migration bağımlılık grafiğini takip eder (`docs/02-modules.md`); tek DbContext olduğu için (CLAUDE.md) bir migration birden fazla modülün tablosunu içerebilir — bu durumda master prompt'un phase gruplamasına uyulur (örn. "Phase 2 — People and scheduling" tek migration'dır).

**Dosya konumu:** yalnızca tek modülü ilgilendiren migration o modülün `Persistence/Migrations/` altında kalır (örn. `InitialAuth`). Birden fazla modülü ilgilendiren migration'lar `src/Abdera.Api/Persistence/Migrations/` altındaki paylaşılan klasöre gider — belirli bir modülün klasörüne gömülü kalması yanıltıcı olurdu.

**Not:** aşağıdaki `001_auth`, `002_people`... etiketleri mantıksal/kavramsal sıralamayı gösterir. EF Core migration dosyalarını kendi `<timestamp>_<Ad>` biçimiyle üretir — dosya adına elle numara eklenmez. Uygulama sırası, dosya adındaki numaraya değil, migration'ların **oluşturulma sırasına** (timestamp) göre belirlenir; bu yüzden migration'lar burada listelenen modül sırasıyla oluşturulmalı.

```
001_auth (InitialAuth)                    users, audit_log
002_people_and_scheduling                 instruments, teachers, teacher_instruments,
(PeopleAndScheduling)                     students, guardians, student_guardians,
                                           enrollments, lesson_series, lessons,
                                           teacher_availability, teacher_time_off,
                                           school_calendar_days
003_seed_instruments (SeedInstruments)    instruments seed verisi (aşağıda)
004_attendance_changes_and_progress       lesson_attendances, lesson_change_requests,
(AttendanceChangesAndProgress)            lesson_notes, lesson_rsvps, makeup_credits     -- Phase 3
005_pricing_and_billing                   fee_plans, payments, price_list_items,
(PricingAndBilling)                       price_lists, receivables                       -- Phase 4
006_messaging (Messaging)                 notification_jobs, whatsapp_messages,
                                           whatsapp_webhook_events, message_templates     -- Phase 5, uygulandı
007_seed_message_templates                message_templates seed verisi (aşağıda)        -- Phase 5, uygulandı
(SeedMessageTemplates)
008_banking (Banking)                     virtual_ibans, bank_incoming_transactions +
                                           payments.created_by nullable'a çevrildi     -- Phase 6 (E1), uygulandı
009_progress (CompleteProgressModule)     skill_definitions, skill_assessments,
                                           practice_assignments + ortak/enstrümana özel
                                           yetenek seed verisi                           -- uygulandı
                                           (lesson_notes zaten 004'te - Phase 3'te gerekliydi)
011_add_optimistic_concurrency            receivables ve bank_incoming_transactions için
(AddOptimisticConcurrency)                xmin tabanlı concurrency token (ARC-1, Faz 6 sonrası
                                           denetim) - yeni kolon eklemez, yalnızca model
                                           snapshot'ı günceller (bkz. aşağıdaki not)
012_guardian_login_codes                  guardian_login_codes - docs/10-decisions.md Karar F
(GuardianLoginCodes)                      reversal: veli telefon+WhatsApp OTP ile giriş yapar
                                           (Modules/People/Features/GuardianAuth.cs). users
                                           tablosuna dokunmaz, Guardian oturumu ayrı bir
                                           ClaimsPrincipal (Role=Guardian) üzerinden kurulur.
013_expenses (Expenses)                   expenses - Maliyet Takibi'nin gider defteri
(Modules/Billing/Persistence/Migrations)  (maaş/elektrik-su/kira/diğer), CK_expenses_amount
                                           (amount > 0) kısıtıyla - `redesign/sicak-atolye`
                                           dalı Faz 2. İlk hâli elle yazılmış, .Designer.cs'i
                                           eksik olduğu için EF Core tarafından hiç keşfedilmiyordu
                                           (bkz. docs/11-progress-log.md "Devam noktası") -
                                           `dotnet ef migrations add` ile yeniden üretildi.
014_notification_automation_settings      notification_automation_settings - Faz 3, ders
(NotificationAutomationSettings)          hatırlatma süresi/aktiflik/3. RSVP seçeneği için
(Modules/Messaging/Persistence/Migrations) admin panelden değiştirilebilir tek satırlık ayar.
015_ops (Ops)                             backup_runs (her yedekleme denemesi, silinmez) +
(Modules/Ops/Persistence/Migrations)      system_health_status (tek satırlık sağlık özeti) -
                                           Faz 4 (docs/10-decisions.md G).
```

Not: Messaging ve Banking, Progress'ten önce geldi çünkü kullanıcı bu ikisini Progress'ten önce istedi (Phase 5 ve Phase 6) - bu dosyanın önceki bölümü plan aşamasında yazılmıştı, gerçek uygulama sırası planlanan numaralandırmayı bozdu (numaralar zaten yalnızca kavramsal, bkz. yukarıdaki "Not"). Banking master prompt'ta hiç yoktu (`docs/10-decisions.md` E1) - Progress artık Phase 7'ye kaydı.

`lesson_series`/`lessons` başlangıçta People ile aynı migration'da geldi çünkü Phase 2 ("People and scheduling") master prompt'ta tek faz — ayrı migration'lara bölmek yapay bir ayrım olurdu. Aynı şekilde `lesson_change_requests` (Scheduling), `lesson_rsvps`/`lesson_attendances` (Attendance), `lesson_notes` (Progress'in bir dilimi) ve `makeup_credits` (Billing'in bir dilimi) Phase 3'ün tek migration'ında birlikte geldi; Pricing ve Billing'in kalanı (`price_lists`, `price_list_items`, `fee_plans`, `receivables`, `payments`) Phase 4'te tek migration'da birlikte geldi — `docs/02-modules.md`'deki "Kısmi açılan modüller" notuna bak.

## Seed verisi

**003_seed_instruments** (uygulandı):
```
instruments: PIANO (Piyano), GUITAR (Gitar), VIOLIN (Keman), DRUMS (Bateri)
```
`INSERT ... ON CONFLICT (code) DO NOTHING` ile yazılır — tekrar çalıştırılabilir (abdera-migration skill kuralı).

**007_seed_message_templates** (uygulandı, Phase 5):
```
message_templates:
  lesson_reminder_rsvp  -- docs/06-whatsapp.md'deki tam metin, Meta onayı bekliyor (D2)
  lesson_rescheduled    -- kendi taslağımız, Meta onayı bekliyor
  makeup_approved       -- kendi taslağımız, Meta onayı bekliyor
  payment_reminder      -- kendi taslağımız, Meta onayı bekliyor
```
`INSERT ... ON CONFLICT (name) DO NOTHING` ile yazılır. Meta onayı gelene kadar `WhatsApp__Provider=Fake` ile geliştirme paralel ilerler (D2) - şablon adı/parametre isimleri değişirse bu migration'a yeni bir migration ile `UPDATE` eklenir, var olan satır elle düzenlenmez.

**CompleteProgressModule içindeki seed** (uygulandı):
```
skill_definitions (ortak, instrument_id=null):
  RHYTHM, TEMPO_CONTROL, SIGHT_READING, MUSICAL_EXPRESSION,
  TECHNIQUE, PRACTICE_DISCIPLINE

skill_definitions (enstrümana özel):
  PIANO  -> HAND_COORDINATION, PEDAL_USE
  GUITAR -> CHORD_TRANSITION, PICKING, FINGER_POSITION
  VIOLIN -> INTONATION, BOW_CONTROL, LEFT_HAND_POSITION
  DRUMS  -> TIMING, LIMB_INDEPENDENCE, GROOVE_CONSISTENCY
```

## Optimistic concurrency (xmin)

**011_add_optimistic_concurrency** (uygulandı, denetim ARC-1): `receivables` ve `bank_incoming_transactions` için Postgres'in sistem kolonu `xmin`'i concurrency token olarak kullanıyoruz - `CLAUDE.md`'nin "eşzamanlı düzenleme riski olan tablolarda optimistic concurrency" kuralı.

Npgsql.EntityFrameworkCore.PostgreSQL 7.0'dan itibaren eski `UseXminAsConcurrencyToken()` API'si kaldırıldı; standart EF mekanizması kullanılıyor - domain entity'sine dokunmadan bir shadow property:
```csharp
builder.Property<uint>("Version").IsRowVersion();
```
Sağlayıcı bunu otomatik olarak `xmin` sistem koluna eşler (bkz. [Npgsql concurrency docs](https://www.npgsql.org/efcore/modeling/concurrency.html)). Üretilen migration'ın SQL'i **boştur** (`dotnet ef migrations script` yalnızca `__EFMigrationsHistory`'ye satır ekler) - gerçek bir `ALTER TABLE ADD COLUMN` çalışmaz, çünkü `xmin` zaten var olan bir sistem kolonudur; migration yalnızca EF'in model snapshot'ını güncellemek için gerekli. `DbUpdateConcurrencyException` `GlobalExceptionHandler`'da 409'a çevrilir.

## Kurallar

- Her migration `Up`/`Down` çifti içerir; `Down` gerçekten geri alınabilir olmalı (üretimde hiç çalıştırılmasa da, yerelde test edilir).
- Yıkıcı işlem (kolon/tablo silme) ayrı bir migration'da, en az bir sürüm sonra yapılır — "expand/contract" yaklaşımı.
- Her migration, gerçek bir Postgres'e karşı hem ileri (`database update`) hem idempotency (iki kez çalıştırma) açısından doğrulanır — bkz. `docs/09-testing.md` madde 1 ve `MigrationTests.cs`.
- Uygulama başlangıçta bekleyen migration'ları otomatik uygular (`Database__AutoMigrate=true`, `Shared/DatabaseMigrator.cs`) — `docker compose up` tek başına çalışan bir kurulum verir.

## staff_notifications (ekran içi personel bildirimi)

**AddStaffNotifications** (Messaging modülü, `Modules/Messaging/Persistence/Migrations`): takvimde
ders taşındığında ilgili öğretmenin ekranında görünecek bildirim satırı. `notification_jobs`
WhatsApp'a özgü alanlar (telefon, deneme sayısı, sessiz saat) taşıdığı için ayrı tablo.

```
staff_notifications(id, user_id, type, title, body, reference_type, reference_id,
                    read_at, created_at, updated_at)
UNIQUE (user_id, type, reference_type, reference_id)   -- aynı olay iki kez düşmesin (A5'in ekran içi karşılığı)
INDEX  (user_id, created_at)                           -- zil listesi: kendi bildirimleri, en yeniden eskiye
```

## students.sibling_discount (kardeş indirimi artık açık işaret)

**ExplicitSiblingDiscount** (People modülü, `Modules/People/Persistence/Migrations`): kardeş
indirimi ortak veliden çıkarılmayı bırakıp öğrenci künyesindeki bir kutuya taşındı
(`docs/10-decisions.md` H13).

```
students.sibling_discount  boolean NOT NULL DEFAULT false
```

Migration'ın asıl işi kolonu eklemek değil, **geriye dönük doldurmak**: kutu, eski çıkarımın
(aynı veliye bağlı, aktif kursu olan 2+ öğrenci) o an kimi kardeş saydığıyla işaretlenir.
Doldurmasaydık bugün indirim alan öğrenciler bir sonraki aidat üretiminde sessizce %5 zam
görürdü. `Down()` yalnızca kolonu düşürür; çıkarım koduna geri dönmez, o yüzden geri alma
sonrası eski davranışı isteyen bir revert `TuitionPricer.LoadAsync`'i de geri almalıdır.

## library_score_files (nota kitabı eser PDF'leri)

> Modül ve tablo kaldırıldı (`docs/10-decisions.md` AY, aşağıda **DropLibraryTables**); bölüm geçmiş kaydıdır.

**AddLibraryScoreFiles** (`Persistence/Migrations`): okulun
yayıncı izniyle okul içinde kullandığı basılı nota kitaplarından eser başına PDF. Dosyalar
repo herkese açık olduğu için repoya girmez; bu tabloda durur ve yalnızca giriş yapmış
öğretmen/yönetici oturumuna sunulurdu. Kitap başına
değil eser başına satır tutulur: Vercel'de istek/yanıt gövdesi 4,5 MB ile sınırlı, kitaplar 9-11 MB.

```
library_score_files(entry_id PK, content bytea, size_bytes, page_count, version,
                    uploaded_by, created_at, updated_at)
CHECK (size_bytes > 0)
CHECK (page_count > 0)
```

`entry_id` frontend'deki (kaldırılan) `school-books.json` eser kimliğidir (`book-<kitap>-<no>`); katalog
kodda, dosya veritabanında. Kişiye/derse/aidata referans vermediği için `PersonEraser` kapsamı
dışında. Dosyalar kitap PDF'inden bölünüp yüklenmişti.

## progress_summaries ("Genel gelişim" AI yorumu önbelleği)

**AddProgressSummaries** (Progress modülü, `Modules/Progress/Persistence/Migrations`): gelişim
ekranındaki AI yorumunun önbelleği (`docs/10-decisions.md` L). Yorum yalnızca kaynak notlar
değiştiğinde yeniden üretilir; parmak izi `source_note_count` + `source_latest_note_at`.

```
progress_summaries(id uuid PK, student_id FK, teacher_id FK NULL, summary varchar(2000),
                   source_note_count, source_latest_note_at timestamptz, model,
                   created_at, updated_at)
UNIQUE (student_id, teacher_id) NULLS NOT DISTINCT   -- teacher_id NULL = yönetici görünümü
CHECK (source_note_count > 0)
```

Önbellek olduğu için `PersonEraser` öğrenci ve öğretmen silmede satırları siler; devirde yeni
öğretmenin yorumu not sayısı değiştiği için kendiliğinden yeniden üretilir. `Down()` yalnızca
tabloyu düşürür.

## growth_ideas, profit_commentaries (Kârlılık sekmesi)

**AddProfitabilityModule** (Profitability modülü, `Modules/Profitability/Persistence/Migrations`):
yöneticinin fikirleri ve aylık AI yorumu (`docs/10-decisions.md` V). Yalnızca yeni tablo; başka
şemaya dokunmaz.

```
growth_ideas(id uuid PK, kind, title, note, status, instrument_id FK NULL, branch_name,
             course_kind, students, teacher_rate_per_lesson numeric(12,2), discount_percent,
             discount_months, already_coming_percent, price_change_percent, lost_students,
             monthly_amount numeric(12,2), one_time_cost numeric(12,2), currency,
             created_by, created_at, updated_at, xmin)
CHECK (students IS NULL OR students BETWEEN 1 AND 200)
CHECK (one_time_cost IS NULL OR one_time_cost >= 0)

profit_commentaries(id uuid PK, period varchar(7), text varchar(2000), model,
                    refresh_count, created_at, updated_at, xmin)
UNIQUE (period)                              -- ay başına tek yorum
CHECK (refresh_count BETWEEN 0 AND 3)        -- token sınırı
```

Kişiye/kayda/derse/aidata referans vermedikleri için `PersonEraser` kapsamı dışında. `Down()`
iki tabloyu düşürür (yerelde ileri-geri-ileri denendi).

## library_pieces, library_suggestions (okulun eklediği eserler, öğrenciye öneri)

> Modül ve tablo kaldırıldı (`docs/10-decisions.md` AY, aşağıda **DropLibraryTables**); bölüm geçmiş kaydıdır.

**AddLibraryPiecesAndSuggestions** (`Persistence/Migrations`): öğretmen/yöneticinin kütüphaneye kendisinin
eklediği eserler (katalogda olmayan repertuvar, örn. bateri) ve kütüphaneden öğrenciye öneri.
Aynı migration `library_score_files.page_count`'u null yapar: tarayıcıdan yüklenen PDF'in sayfa
sayısı bilinmez (PDF kütüphanesi eklemedik).

```
library_pieces(id, title, composer, instrument, category, level, notes, created_by_user_id,
               created_at, updated_at)
CHECK (level IS NULL OR level BETWEEN 1 AND 5)

library_suggestions(id, student_id, entry_id, title, composer, note, teacher_id,
                    suggested_by_name, created_at, updated_at)
UNIQUE (student_id, entry_id)     -- aynı eser bir öğrenciye iki kez önerilmez
```

Eser adı/bestecisi öneriye donar (katalog frontend'de; sonradan değişse de liste okunur kalır).
`PersonEraser`: öğrenci silinince önerileri silinir; öğretmen devredilince önerileri yeni
öğretmene geçer, devredilmeden silinince `teacher_id` ve eklediği eserlerin
`created_by_user_id`'si boşalır (öneri öğrencinin, eser okulun kütüphanesidir). `Down()`
eklenen eserlerin PDF'lerini siler ve boş sayfa sayılarını 1 yaparak NOT NULL'a döner.

## recurring_expenses, recurring_expense_amounts (sabit aylık gider, M9)

**AddRecurringExpenses** (Billing modülü): kira, elektrik/su ortalaması, sabit maaş gibi her ay
kendiliğinden sayılan gider kalemleri ve kalemin aylık tutar sürümleri (`tuition_rates` kalıbı).

```
recurring_expenses(id, category, name, note, created_by, created_at, updated_at, xmin)
recurring_expense_amounts(id, recurring_expense_id FK, monthly_amount numeric(12,2), currency,
                          effective_from, effective_until, superseded_at, created_by,
                          created_at, updated_at)
CHECK (monthly_amount > 0)
CHECK (effective_until IS NULL OR effective_until >= effective_from)
UNIQUE (recurring_expense_id) WHERE effective_until IS NULL AND superseded_at IS NULL
```

`effective_from` her zaman ayın ilk günü, `effective_until` ayın son günüdür. Satır silinmez;
aynı ayda düzeltme eski satırı `superseded_at` ile işaretler. Kişiye referans vermediği için
`PersonEraser` kapsamında değildir. `Down()` iki tabloyu düşürür.

## teacher_pay_rates, teacher_weekly_payouts (öğretmen haftalık ders ödemesi, O1)

**AddTeacherWeeklyPayouts** (Billing modülü): öğretmenin ders başı ücreti ve bir ödeme
haftasının (pazartesi → cumartesi dahil) ödemesi. Ödeme aynı anda `expenses`'a Maaş kategorisiyle
yazılır - payout satırı `expense_id` ile ona bağlanır, ayrı bir gider defteri açılmaz.

```
teacher_pay_rates(id, teacher_id, amount_per_lesson numeric(12,2), currency,
                  updated_by, created_at, updated_at)
UNIQUE (teacher_id)
CHECK (amount_per_lesson > 0)

teacher_weekly_payouts(id, teacher_id, week_start, week_end, lesson_count,
                       rate_per_lesson numeric(12,2), computed_amount numeric(12,2),
                       amount numeric(12,2), currency, paid_on, note, expense_id,
                       created_by, created_at)
UNIQUE (teacher_id, week_start)   -- çift ödeme engeli
CHECK (amount > 0)
CHECK (lesson_count > 0)
CHECK (week_end > week_start)
```

`week_start` her zaman pazartesidir (uygulama katmanı normalize eder), `week_end` cumartesi.

**ShiftTeacherPayWeeksToMonday** (Billing, veri migration'ı - şema değişmez): ödeme haftası pazar
başlangıcından pazartesiye geçince (O1) pazar başlangıçlı eski satırların `week_start`'ı bir gün
ileri kaydırılır; `week_end`, ders sayısı ve tutar snapshot olarak kalır. `Down()` geri kaydırır.
Hesabın tamamı satıra donar, bu yüzden ücret tablosu sürümlenmez. İki tablo da öğretmene
referans verdiği için `PersonEraser`'ın öğretmen silme betiğindedir. `Down()` iki tabloyu
düşürür; oluşmuş `expenses` satırlarına dokunmaz (finansal kayıt silinmez).

**GuardianNotificationConsentDefaultOff** (People, veri + varsayılan değişikliği): WhatsApp bildirimi
veli künyesindeki "WhatsApp bildirimi alsın" kutusuyla açılan açık bir seçim oldu (varsayılan kapalı).
`guardians.notification_consent` varsayılanı `false`; mevcut tüm veliler kapalıya çekilir (her biri için
`audit_log` satırı, actor null) ve bekleyen/işlenen `notification_jobs` `Cancelled` olur. `Down()`
yalnızca kolon varsayılanını geri alır - kapatılan onaylar ve iptal edilen job'lar geri açılmaz.

**NormalizeStudentNames** (People, veri migration'ı - şema değişmez): öğrenci adları kelime başları
büyük biçime getirilir ("miray SEVİM" -> "Miray Sevim", `Shared/PersonNameFormatter` ile aynı kural).
Türkçe i/ı ayrımı locale'e bağlı `upper()` yerine `translate()` ile yapılır; SQL `postgres:16-alpine`
üzerinde birim testteki örneklerle doğrulandı. `Down()` boş: özgün yazım saklanmaz.

**WidenTeacherAvailabilityTo2100** (Scheduling, veri migration'ı - şema değişmez): okulun çalışma
penceresi 09:00-21:00 oldu. "Uygun günler" arayüzünün yazdığı eski varsayılan satırlar
(`09:00-19:00`) `21:00`'a genişletilir; aksi halde 19:00'dan sonra biten ders serisi
`EnsureWithinAvailabilityAsync`'te reddediliyordu. Başka pencereler (elle/seed) değişmez.
`Down()` aynı satırları `19:00`'a geri çeker. Arayüz tarafında pencerenin tek kaynağı
`frontend/src/lib/scheduling.ts` (`SCHOOL_DAY_START`/`SCHOOL_DAY_END`).

**AddEnrollmentInstrumentVariant** (People): `enrollments.instrument_variant varchar(40) NULL` - enstrümanın
alt dalı (Gitar -> "Elektro", "Bas"). Yalnızca bilgi etiketi: enstrüman tek kalır; öğretmen eşleşmesi,
"enstrüman başına tek program" kuralı ve aidat bu kolona bakmaz. `Down()` kolonu düşürür.

**AddGuardianWelcomeMessagePending** (People): `guardians.welcome_message_pending boolean NOT NULL DEFAULT false`
(R2). Yeni veli uygulama tarafında `true` ile doğar; mevcut satırlar `false` kalır, yani migration öncesi
hiçbir veliye onaysız mesaj gitmez. `Down()` kolonu düşürür.

**AddPaymentDateCorrections** (Billing): `payment_date_corrections` tablosu - ödeme tarihinin
düzeltilmesi, `payment_corrections` ile aynı yalnızca-ekleme ilkesiyle (`payments` satırı değişmez).
Tahsilat penceresi tarihi "bugün" ile doldurduğu için geçen ay alınıp sonradan işlenen para yanlış aya
gelir yazılıyordu. FK `payments(id)` Restrict, `(payment_id, created_at)` index, `CHECK (corrected_date <> previous_date)`.
`PersonEraser` tabloyu ödemelerle birlikte temizler. `Down()` tabloyu düşürür.

**AddEnrollmentEndReason** (People): `enrollments.end_reason varchar(30) NULL` (enum metni:
`Moved`/`Financial`/`LostInterest`/`ScheduleConflict`/`SwitchedInstrument`/`Other`) ve
`enrollments.end_note varchar(500) NULL` - kurs kaydı bitirilirken ayrılma nedeni (issue #14).
`CHECK ((end_reason IS NULL AND end_note IS NULL) OR status = 'Ended')`: neden yalnızca sonlanmış
kayıtta dolu olabilir. Mevcut satırlar null kalır. Yeni tablo yok, `PersonEraser` değişmez.
`Down()` kısıtı ve iki kolonu düşürür (yerel veritabanında geri alıp yeniden uygulanarak doğrulandı).

**AddTermReports** (Progress): `term_reports` tablosu - dönem karnesi (issue #15, `docs/10-decisions.md` Z).
`UNIQUE (enrollment_id, term)`, `(teacher_id, term)` ve `student_id` index'leri; FK `students`/`enrollments`/`teachers`
Restrict; `snapshot_json jsonb` yayın anında dondurulan veri; `xmin` optimistic concurrency (öğretmen + yönetici aynı
anda düzenleyebilir); `CHECK (status <> 'Published' OR (comment, snapshot_json, published_at dolu))`. `PersonEraser`
tabloyu öğrenci/öğretmen silmesinde temizler, devirde `teacher_id`'yi yeni öğretmene taşır. `Down()` tabloyu düşürür.

**AddBugReportConfirmation** (Ops): `bug_reports.resolved_at timestamptz NULL`, `feedback_note varchar(1000) NULL`,
`feedback_at timestamptz NULL` ve `(created_by_user_id, status)` index'i - çözüldü + teyit akışı (`docs/10-decisions.md` W6).
Yalnızca ekleme: mevcut satırlar null kalır; yeni durumlar (`Resolved`/`Verified`/`Reopened`) mevcut `status varchar(20)`
kolonuna sığar. `PersonEraser` değişmez (gönderen silinince yine yalnızca `created_by_user_id` null'lanır). `Down()` index'i
ve üç kolonu düşürür. Not: `Down()`'dan önce yeni durumdaki satırlar eski koda dönülürse okunamaz - geri dönüşte bu
satırları `Triaged`'a çekmek gerekir.

**AddGuardianIssuedPassword** (People): `guardians.issued_password_protected text NULL` ve
`guardians.password_set_by_guardian boolean NOT NULL DEFAULT false` - okulun verdiği rastgele 6 haneli veli
şifresi ve "Veli girişleri" ekranı (`docs/10-decisions.md` AA). Şifrenin düz metni hiçbir kolonda durmaz:
`issued_password_protected` ASP.NET Data Protection ile şifrelenmiş kopyadır (anahtarlar `Auth:KeysDirectory`
ya da `DataProtectionKeys`), veli kendi şifresini belirleyince null'lanır. Backfill: audit'te
`guardian.password_changed` olan velilerde `password_set_by_guardian = true`. Yeni tablo yok, `PersonEraser`
değişmez. `Down()` iki kolonu düşürür.

**AddLessonGroups** (Scheduling): yeni `lesson_groups` tablosu (uuid id, `created_at/updated_at`, `xmin`
optimistic concurrency, `CHECK capacity BETWEEN 2 AND 12`, `CHECK duration_minutes BETWEEN 15 AND 180`,
`teachers`/`instruments`'a Restrict FK, `(teacher_id, status)` index) ve `lesson_series.lesson_group_id uuid NULL`
(Restrict FK + index). Yalnızca ekleme: mevcut seriler null kalır. `PersonEraser`: öğretmen devrinde grup yeni
öğretmene geçer, devirsiz silmede üye serilerinden sonra silinir (`docs/10-decisions.md` AB). `Down()` FK'yı, tabloyu
ve kolonu düşürür.

**AddTeacherMonthlyGroupPayouts** (Billing): yeni `teacher_monthly_group_payouts` tablosu - grup dersi öğretmenine
aylık gelir payı ödemesi (`docs/10-decisions.md` AC). Para kolonları `numeric(12,2)` + `currency`,
`share_percent numeric(5,2)`, `UNIQUE (teacher_id, period)` çift ödeme engeli, `CHECK amount > 0`,
`CHECK revenue_base > 0`, `CHECK share_percent > 0 AND share_percent <= 100`. Satır silinmez (gider defterine bağlı);
yalnızca kalıcı öğretmen silmede `PersonEraser` siler, `expenses` satırı kalır. `Down()` tabloyu düşürür.

**AddJobHeartbeats** (Ops): yeni `job_heartbeats` tablosu - arka plan işi başına tek satır (`job_name` PK,
`last_succeeded_at`, `last_failed_at`, `last_error varchar(500)`, `created_at/updated_at`). İşler tur sonunda
`INSERT ... ON CONFLICT (job_name) DO UPDATE` ile yazar (`JobHeartbeatRecorder`); `SystemHealthMonitor` üç turunu
kaçıran işi `Degraded` sayar (#31). Kişiye/derse/aidata referans yok, `PersonEraser` değişmez. `Down()` tabloyu düşürür.

**AddUserDisplayName** (Auth): `users.display_name varchar(100) NULL` - giriş yapan kullanıcının kendine seçtiği
görünen ad (`PUT /api/auth/me/display-name`, değişiklik `audit_log`'a `user.display_name_changed` olarak yazılır).
Yalnızca ekleme: mevcut satırlar null kalır, ön yüz öğretmende Teacher kaydındaki adı, yöneticide e-postadan türetilen
adı gösterir. Yeni tablo yok, `PersonEraser` değişmez. `Down()` kolonu düşürür.

## audio_clips, students.audio_recording_consent (Ses Defteri, issue #52)

**AddAudioClips** (Progress modülü): öğretmenin ders sonunda aldığı kısa çalış kaydının meta
verisi. Ses baytları tabloda DEĞİL, diskte (`AudioClipStore`, `abdera_audio` volume'ü) durur;
günlük `pg_dump`'a girmez, yedeği gece bakımı yalnızca yeni dosyaları şifreleyip yükleyerek alır.

```
audio_clips(id, student_id FK students RESTRICT, teacher_id, lesson_id, piece_title,
            file_name, content_type, size_bytes, duration_seconds, starred,
            shared_with_guardian_at, shared_by_user_id, backed_up_at,
            created_by_user_id, created_at, updated_at)
UNIQUE (file_name)
CHECK (size_bytes > 0 AND size_bytes <= 409600)
CHECK (duration_seconds BETWEEN 1 AND 60)
INDEX (student_id, created_at), INDEX (lesson_id)
INDEX (created_at) WHERE backed_up_at IS NULL   -- artımlı yedek taraması

students + audio_recording_consent boolean default false, audio_consent_updated_at timestamptz
```

Kayıt finansal/audit verisi değildir: rıza geri alınınca, öğretmen silince ve budamada satır
silinir (`PersonEraser` öğrenci silmede satırı, çağıran commit'ten sonra dosyayı kaldırır).

## teachers.phone_number + teacher_rsvp_alert şablonu (AK)

**AddTeacherPhoneAndRsvpAlertTemplate** (paylaşılan `Persistence/Migrations` - People + Messaging):
`teachers + phone_number varchar(20) NULL` ve `message_templates`'e `teacher_rsvp_alert` satırı
(`ON CONFLICT (name) DO NOTHING`). `Down()` şablon satırını siler, kolonu düşürür. Kişi silmede kolon
satırla birlikte gider; öğretmene giden job'lar ders referansıyla zaten temizlenir (`PersonEraser`).

## data_exports (Tüm verinin Excel dökümü, AJ)

**AddDataExports** (Ops): arka planda üretilen `.xlsx` dökümünün durumu ve dosyası
(`id, status, requested_by, file_name, content bytea, size_bytes, error_message, completed_at,
created_at, updated_at`, `INDEX (created_at)`). Yalnızca son 3 bitmiş döküm tutulur, eskisi
`DataExportWorker` tarafından silinir; finansal/audit kaydı değildir. Kişi silmede (`PersonEraser`)
bütün dökümler silinir - içlerinde silinen kişinin verisi var. `Down()` tabloyu düşürür.

## users.phone_number + staff_notification_preferences + personel şablonları (AN)

**AddStaffWhatsAppNotifications** (paylaşılan `Persistence/Migrations` - Auth + Messaging):
`users + phone_number varchar(20) NULL` (yöneticinin WhatsApp numarası), yeni
`staff_notification_preferences (id, user_id FK users ON DELETE CASCADE, topic, whatsapp_enabled,
email_enabled, created_at, updated_at, UNIQUE (user_id, topic))` ve `message_templates`'e
`staff_lesson_change` + `staff_attendance_check` (`ON CONFLICT (name) DO NOTHING`). `Down()` şablon
satırlarını siler, tabloyu ve kolonu düşürür. Kişi silmede tercih kullanıcıyla cascade gider;
`reference_type = 'staff_notification'` job'ları silinen ekran içi satırlarla birlikte `PersonEraser`
tarafından silinir.

## Kardeş indirimi %4 (AR)

**SiblingDiscountFourPercent** (`Modules/Billing/Persistence/Migrations`) - yalnızca veri, şema
değişmez: `billing_settings.sibling_discount_percent` hâlâ seed edilmiş `5` ise `4`'e çekilir,
`updated_by = NULL`, `updated_at = now()`. Önce aynı `WHERE` ile `audit_log`'a
`billing_policy.updated` satırı yazılır (actor null, `BillingPolicy` uç noktasının anahtarları,
önceki/yeni değer satırın gerçek kolonlarından `jsonb_build_object` ile). Yönetici başka bir oran
girdiyse dokunulmaz. Yazılmış aidatlar değişmez (A1). `Down()` aynı yolla `4 → 5` döner.

## Ders derecesi ve 4 haftalık AI yorumları (AS)

**ProgressRatingsAndPeriods** (`Modules/Progress/Persistence/Migrations`):

```
lesson_notes.rating smallint NULL
CHECK ck_lesson_notes_rating (rating IS NULL OR rating BETWEEN 1 AND 5)
progress_summaries.period_start date NOT NULL
UNIQUE (student_id, teacher_id, period_start) NULLS NOT DISTINCT   -- eski (student_id, teacher_id) yerine
```

Mevcut yorum satırları silinmez: `period_start`, `source_latest_note_at`'ın Europe/Istanbul gününün
düştüğü 28 günlük döneme (çapa `2025-12-29`) yazılır - `ProgressPeriod.StartFor` ile aynı hesap.
Eski kurala göre (öğrenci, kapsam) başına tek satır vardı, yeni benzersizlik bu yüzden çakışmaz.
Derecesi olmayan eski notlar gelişim çizgisinde hızlı not cümlelerinden çıkarımla yer alır
(`GrowthTrack.InferRating`); şema bunun için değişmez. `Down()` önce (öğrenci, kapsam) başına
en yeni dönem dışındaki yorumları siler (önbellek, yeniden üretilebilir), sonra eski benzersizliği
kurar ve iki kolonu düşürür. İleri → geri → ileri geçici bir Postgres 16'da denendi (2026-12-10).

## Veli kullanım izi (AV)

**AddGuardianLoginActivity** (`Modules/People/Persistence/Migrations`):

```
guardians.first_login_at timestamptz NULL
guardians.last_login_at  timestamptz NULL
guardians.last_seen_at   timestamptz NULL
```

Geriye dönük doldurma: kullanılmış WhatsApp kodları (`guardian_login_codes.consumed_at`) ve
`audit_log`'daki `guardian.password_changed` / `guardian.password_set_with_code` satırlarından
veli başına en eski → `first_login_at`, en yeni → `last_login_at` ve `last_seen_at`. Kanıtı olmayan
veli boş kalır. `Down()` üç kolonu düşürür; satır silinmez.

## Ad soyaddan türeyen veli girişinin kapatılması (AX)

**CloseNameDerivedGuardianLogins** (`Modules/People/Persistence/Migrations`): şema değişmez. Geçerli
şifresi olmayan velilerin (`password_hash` boş ya da AA öncesi desenden kalma hash) `security_stamp`'i
yenilenir, böylece tahmin edilebilir şifreyle açılmış oturumlar düşer. Şifre kolonlarına dokunulmaz.
`Down()` boştur: kapatılan oturum geri açılamaz.

## Kütüphane modülünün kaldırılması (AY)

**RemoveLibraryModel** (`Persistence/Migrations`): `Up()` ve `Down()` bilerek boştur, yalnızca EF model
snapshot'ını günceller. `library_score_files`, `library_pieces` ve `library_suggestions` verileriyle
birlikte bir sürüm daha durdu (expand/contract; 2026.12.16.3).

**DropLibraryTables** (`Persistence/Migrations`): üç tabloyu düşürür. Tablolar modelde olmadığı için elle
yazıldı. Canlıda üçü de boştu (2026-12-16'da deploy öncesi dökümden doğrulandı). `Down()` tabloları son
şemalarıyla boş kurar. Aynı değişiklikte `PersonEraser`'daki `library_*` ifadeleri kaldırıldı; bu yüzden
önceki sürüme kod geri dönüşünde kişi silme ancak `Down()` da uygulanırsa çalışır.

## Ders günü hatırlatması (BA)

**AddSameDayLessonReminder** (`Modules/Messaging/Persistence/Migrations`):

```
notification_automation_settings.before_lesson_reminder_enabled boolean NOT NULL DEFAULT true
notification_automation_settings.same_day_reminder_enabled      boolean NOT NULL DEFAULT false
notification_automation_settings.same_day_reminder_time         time    NOT NULL DEFAULT '12:00'
```

Varsayılanlar önceki davranışı korur. `notification_jobs.type` yeni bir değer alır
(`LessonReminderSameDay`); şema ve UNIQUE anahtar değişmez. Dikkat: ders günü hatırlatması bir kez
açıldıysa önceki sürüme dönüşte eski kod bu tipteki satırları okuyamaz (bildirim listesi ve gönderici
hata verir). Geri dönmeden önce ekrandan kapatmak yetmez, satırların `type` değeri de ele alınmalıdır.

**SplitWeekendLessonReminder** (BA8):

```
notification_automation_settings.weekend_reminder_time time NOT NULL DEFAULT '09:00'
```

Artık seçilemeyen eski değerler çekilir: dakika 60'a, hafta içi saati 12:00'ye (`Down()` bunları geri
getirmez). Bekleyen hatırlatmaları migration değil, açılışta bir kez çalışan `LessonReminderResync` taşır.

## Veli talepleri (BI)

**AddGuardianLessonRequests** (`Modules/Scheduling/Persistence/Migrations`): `guardian_lesson_requests`
tablosu, iki kısmi UNIQUE ve biçim CHECK'i. Mevcut tablolara dokunmaz. `Down()` tabloyu ve içindeki
talepleri siler. Dikkat: `staff_notifications.type` yeni bir değer alır (`GuardianLessonRequest`); önceki
sürüme dönüşte eski kod bu satırları okuyamaz, geri dönmeden önce silinmeleri gerekir.

## Karşılama mesajı kaydı (BK)

Migration yok. `notification_jobs.type` yeni bir değer alır (`GuardianWelcome`); eski gönderimleri açılışta bir
kez çalışan `GuardianWelcomeBackfill` yazar. Dikkat: önceki sürüme dönüşte eski kod bu satırları okuyamaz
(bildirim listesi hata verir), geri dönmeden önce silinmeleri gerekir.

## Yıl özetinin veliye açılması (BL4)

**AddRecapSettings** (`Modules/Recap/Persistence/Migrations`): tek satırlık `recap_settings` tablosu (`guardian_period`
varchar 9, boş geçilebilir). Satır yokken hiçbir veli özet görmez. Mevcut tablolara dokunmaz. `Down()` tabloyu siler,
yalnızca bu seçim kaybolur.
