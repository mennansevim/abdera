# Varlık İlişki Modeli

Mermaid ERD ve önemli kısıtlar. Tam kolon listesi için her modülün altındaki tablo tanımına bak; burada sadece ilişkiler ve iş açısından kritik alanlar var.

## Diyagram

```mermaid
erDiagram
    USER ||--o| TEACHER : "opsiyonel bağlar"
    GUARDIAN ||--o{ STUDENT_GUARDIAN : has
    STUDENT ||--o{ STUDENT_GUARDIAN : has
    STUDENT ||--o{ ENROLLMENT : has
    TEACHER ||--o{ ENROLLMENT : teaches
    INSTRUMENT ||--o{ ENROLLMENT : "is for"
    TEACHER ||--o{ TEACHER_INSTRUMENT : plays
    INSTRUMENT ||--o{ TEACHER_INSTRUMENT : "taught by"

    ENROLLMENT ||--o{ LESSON_SERIES : produces
    LESSON_SERIES ||--o{ LESSON : generates
    LESSON ||--o| LESSON : "originalLesson (self)"
    LESSON ||--o{ LESSON_CHANGE_REQUEST : "may have"
    TEACHER ||--o{ TEACHER_AVAILABILITY : defines
    TEACHER ||--o{ TEACHER_TIME_OFF : takes

    LESSON ||--o{ LESSON_RSVP : "has responses"
    GUARDIAN ||--o{ LESSON_RSVP : responds
    LESSON ||--o| LESSON_ATTENDANCE : "has record"
    TEACHER ||--o{ LESSON_ATTENDANCE : marks

    INSTRUMENT ||--o{ PRICE_LIST_ITEM : "priced by"
    PRICE_LIST ||--o{ PRICE_LIST_ITEM : contains

    ENROLLMENT ||--o{ FEE_PLAN : has
    PRICE_LIST_ITEM ||--o{ FEE_PLAN : "references"
    FEE_PLAN ||--o{ RECEIVABLE : generates
    RECEIVABLE ||--o{ PAYMENT : "paid by"
    PAYMENT ||--o{ PAYMENT_CORRECTION : "corrected by append-only entries"
    STUDENT ||--o{ MAKEUP_CREDIT : earns
    LESSON ||--o| MAKEUP_CREDIT : "earned from"
    LESSON ||--o| MAKEUP_CREDIT : "used for"

    LESSON ||--o{ LESSON_NOTE : has
    STUDENT ||--o{ PRACTICE_JOURNAL_ENTRY : records
    STUDENT ||--o{ SKILL_ASSESSMENT : "assessed on"
    SKILL_DEFINITION ||--o{ SKILL_ASSESSMENT : "measured by"
    LESSON ||--o{ PRACTICE_ASSIGNMENT : creates

    GUARDIAN ||--o{ NOTIFICATION_JOB : "is recipient"
    NOTIFICATION_JOB ||--o| WHATSAPP_MESSAGE : sends
    MESSAGE_TEMPLATE ||--o{ WHATSAPP_MESSAGE : uses
    INSTRUMENT ||--o| INSTRUMENT_MAINTENANCE_SETTING : configures

    GUARDIAN ||--o| VIRTUAL_IBAN : "assigned (E1)"
    VIRTUAL_IBAN ||--o{ BANK_INCOMING_TRANSACTION : receives
    BANK_INCOMING_TRANSACTION ||--o| RECEIVABLE : "matched to"
```

## Auth

```
users
  id                uuid pk
  email             text unique          -- öğretmen için opsiyonel (telefon/kullanıcı adıyla da girilebilir)
  password_hash     text
  role              text                 -- ADMIN | TEACHER
  display_name      varchar(100) null    -- kullanıcının Ayarlar'dan seçtiği görünen ad; boşsa öğretmen kaydındaki ad / e-posta
  phone_number      varchar(20) null     -- AN: yöneticinin personel WhatsApp numarası (öğretmeninki teachers.phone_number)
  must_change_password boolean default false   -- B4: yönetici geçici şifre atadıysa true
  is_active         boolean default true
  created_at        timestamptz
  updated_at        timestamptz

audit_log
  id                uuid pk
  actor_user_id     uuid fk -> users(id) null   -- sistem tetiklediyse null
  action            text                 -- örn. "receivable.payment_recorded"
  entity_type       text
  entity_id         uuid
  before_json       jsonb null
  after_json        jsonb null
  created_at        timestamptz
```

## People

```
students
  id                uuid pk
  first_name        text
  last_name         text
  birth_date        date
  status            text        -- ACTIVE | INACTIVE
  sibling_discount  boolean     -- kardeş indirimi: AÇIK İŞARET, çıkarım değil (10-decisions H13).
                                -- Yalnızca Admin değiştirir; ortak veliden türetilmez.
  created_at        timestamptz
  updated_at        timestamptz

guardians
  id                       uuid pk
  first_name               text
  last_name                text
  phone_number             text unique   -- E.164 normalize edilmiş
  whatsapp_enabled         boolean default true
  notification_consent     boolean default false  -- BJ: uygulama yeni veliyi true ile açar
  welcome_message_pending  boolean default false  -- R2: tek seferlik karşılama mesajı borcu (yeni velide true)
  consent_updated_at       timestamptz
  conversation_window_expires_at  timestamptz null   -- A7: son gelen mesaj + 24s
  created_at               timestamptz
  updated_at               timestamptz

student_guardians
  student_id     uuid fk -> students(id)
  guardian_id    uuid fk -> guardians(id)
  relationship   text null              -- anne, baba, vasi...
  is_primary     boolean default false
  PRIMARY KEY (student_id, guardian_id)

teachers
  id           uuid pk
  user_id      uuid fk -> users(id) unique null
  first_name   text
  last_name    text
  status       text        -- ACTIVE | INACTIVE
  created_at   timestamptz
  updated_at   timestamptz

instruments
  id       uuid pk
  name     text unique     -- Piyano, Gitar, Keman, Bateri
  code     text unique     -- PIANO, GUITAR, VIOLIN, DRUMS

teacher_instruments
  teacher_id     uuid fk -> teachers(id)
  instrument_id  uuid fk -> instruments(id)
  PRIMARY KEY (teacher_id, instrument_id)

enrollments
  id             uuid pk
  student_id     uuid fk -> students(id)
  teacher_id     uuid fk -> teachers(id)
  instrument_id  uuid fk -> instruments(id)
  instrument_variant varchar(40) null  -- alt dal etiketi (Gitar -> Elektro/Bas); kural/aidat bakmaz
  status         text        -- ACTIVE | PAUSED | ENDED
  started_at     date
  ended_at       date null
  created_at     timestamptz
  updated_at     timestamptz

  UNIQUE (student_id, teacher_id, instrument_id) WHERE status = 'Active'
```

## Scheduling

```
lesson_series
  id                  uuid pk
  enrollment_id       uuid fk -> enrollments(id)
  day_of_week         smallint       -- 0=Pazartesi..6=Pazar
  start_time          time
  duration_minutes    smallint
  effective_from      date
  effective_until     date null
  status              text           -- ACTIVE | ENDED
  created_at          timestamptz
  updated_at          timestamptz

lessons
  id                  uuid pk
  lesson_series_id    uuid fk -> lesson_series(id) null   -- MAKEUP dersler seriye bağlı olmayabilir
  student_id          uuid fk -> students(id)
  teacher_id          uuid fk -> teachers(id)
  instrument_id       uuid fk -> instruments(id)
  start_at            timestamptz
  end_at              timestamptz
  status              text           -- NORMAL|RESCHEDULED|CANCELLED|COMPLETED|MAKEUP
  original_lesson_id  uuid fk -> lessons(id) null
  created_at          timestamptz
  updated_at          timestamptz

  UNIQUE (lesson_series_id, start_at)          -- mükerrer üretim engeli
  CHECK (end_at > start_at)

lesson_change_requests
  id                  uuid pk
  lesson_id           uuid fk -> lessons(id)
  requested_by        uuid fk -> users(id)
  reason              text null
  proposed_start_at   timestamptz
  proposed_end_at     timestamptz
  status              text     -- PENDING|APPROVED|REJECTED
  created_at          timestamptz
  resolved_at         timestamptz null

guardian_lesson_requests                       -- velinin iptal / telafi saati talebi (BI)
  id                  uuid pk
  guardian_id, student_id  uuid fk
  kind                text     -- Cancel|Makeup
  lesson_id           uuid null fk -> lessons(id)          -- yalnızca Cancel
  makeup_credit_id    uuid null fk -> makeup_credits(id)   -- yalnızca Makeup
  teacher_id, instrument_id, proposed_start_at, proposed_end_at  -- yalnızca Makeup
  note, decision_note text null
  status              text     -- Pending|Approved|Rejected|Withdrawn|Closed
  UNIQUE (lesson_id) WHERE status = 'Pending'
  UNIQUE (makeup_credit_id) WHERE status = 'Pending'
  CHECK  tür ile dolu kolonlar uyumlu

teacher_availability
  id             uuid pk
  teacher_id     uuid fk -> teachers(id)
  day_of_week    smallint
  start_time     time
  end_time       time
  CHECK (end_time > start_time)

teacher_time_off                       -- A3
  id             uuid pk
  teacher_id     uuid fk -> teachers(id)
  starts_on      date
  ends_on        date
  reason         text null
  created_at     timestamptz

  CHECK (ends_on >= starts_on)

school_calendar_days                   -- A3, resital vb. de burada (C5)
  id             uuid pk
  date           date unique
  type           text        -- HOLIDAY | EVENT
  label          text        -- "Cumhuriyet Bayramı", "Yıl Sonu Resitali"
```

## Attendance

```
lesson_rsvps
  id             uuid pk
  lesson_id      uuid fk -> lessons(id)
  guardian_id    uuid fk -> guardians(id)
  response       text        -- UNKNOWN | ATTENDING | NOT_ATTENDING
  responded_at   timestamptz null
  source         text        -- WHATSAPP | ADMIN
  created_at     timestamptz

  UNIQUE (lesson_id, guardian_id)

lesson_attendances
  id                    uuid pk
  lesson_id             uuid fk -> lessons(id) unique
  status                text        -- PRESENT | ABSENT | EXCUSED
  marked_by_teacher_id  uuid fk -> teachers(id)
  marked_at             timestamptz
  note                  text null
```

## Billing — ücret tarifesi ve politika (H1, 2026-09-16)

Eski `price_lists` + `price_list_items` + `fee_plans` üçlüsünün yerini aldı. Fiyatın tek
ekseni ders türü: enstrüman ve ders süresi tutarı etkilemiyor (`docs/10-decisions.md` H1).

```
tuition_rates
  id                 uuid pk
  course_kind        text          -- Individual | Group
  lessons_per_month  smallint      -- bilgi amaçlı (veliye "4 ders" diye yazılır)
  monthly_amount     numeric(12,2)
  currency           text default 'TRY'
  effective_from     date
  effective_until    date null     -- yeni tarife açılınca bir gün öncesinden kapanır
  created_at         timestamptz
  created_by         uuid null fk -> users(id)

  CHECK (monthly_amount >= 0)
  CHECK (effective_until IS NULL OR effective_until >= effective_from)
  UNIQUE (course_kind) WHERE effective_until IS NULL   -- tür başına tek açık tarife

recap_settings                      -- tek satır (sabit id ...c1): guardian_period, velilere açık yıl özeti dönemi (BL4)
billing_settings                    -- tek satır (singleton, sabit id ...b1)
  id                             uuid pk
  multi_course_discount_percent  numeric(5,2) default 5
  sibling_discount_percent       numeric(5,2) default 5
  due_day_of_month               smallint default 1
  updated_by                     uuid null fk -> users(id)
  updated_at                     timestamptz

  CHECK (due_day_of_month BETWEEN 1 AND 28)

prepay_discount_tiers             -- "N ay ve üzeri peşin ödeyene %X"
  id          uuid pk
  min_months  smallint
  percent     numeric(5,2)

  UNIQUE (min_months)
  CHECK (min_months BETWEEN 2 AND 24)
  CHECK (percent >= 0 AND percent <= 100)
```

Kurs kaydının aidatı etkileyen alanları `enrollments` üzerindedir:

```
enrollments (ek kolonlar — H1/H5)
  course_kind              text default 'Individual'   -- Individual | Group
  manual_discount_percent  numeric(5,2) null           -- doluysa otomatik kuralların YERİNE geçer
  manual_discount_reason   text null

  CHECK (manual_discount_percent IS NULL OR manual_discount_percent BETWEEN 0 AND 100)

enrollments (ek kolonlar — ayrılma nedeni, issue #14)
  end_reason  varchar(30) null    -- Moved | Financial | LostInterest | ScheduleConflict | SwitchedInstrument | Other
  end_note    varchar(500) null

  CHECK ((end_reason IS NULL AND end_note IS NULL) OR status = 'Ended')
```

## Billing — aidat ve tahsilat

```
receivables
  id               uuid pk
  enrollment_id    uuid fk -> enrollments(id)
  tuition_rate_id  uuid              -- hangi tarifeden türediği (izlenebilirlik)
  period           text              -- "2026-09" gibi dönem etiketi
  base_amount      numeric(12,2)     -- indirimden önceki tarife tutarı
  discount_percent numeric(5,2)      -- bileşik yüzde (öğrenci + peşin)
  discount_reason  text null         -- "2 kurs indirimi (%5) + Peşin ödeme indirimi (%10)"
  amount           numeric(12,2)     -- tahsil edilecek net tutar (ASIL OLAN bu)
  currency         text default 'TRY'
  due_date         date
  status           text              -- UNPAID | PARTIAL | PAID | OVERDUE | CANCELLED
  prepay_plan_id   uuid null         -- aynı kampanyada üretilen ayları birbirine bağlar
  created_at       timestamptz
  updated_at       timestamptz

  UNIQUE (enrollment_id, period)
  CHECK (amount >= 0)
  CHECK (base_amount >= 0)
  CHECK (discount_percent >= 0 AND discount_percent <= 100)

payments
  id             uuid pk
  receivable_id  uuid fk -> receivables(id)
  amount         numeric(12,2)
  payment_date   date
  method         text        -- CASH | TRANSFER | CARD | OTHER
  reference      text null
  note           text null
  created_by     uuid fk -> users(id) null   -- E1: otomatik eşleşen banka ödemesinde null (sistem)
  created_at     timestamptz

  CHECK (amount > 0)

payment_corrections
  id                uuid pk
  payment_id        uuid fk -> payments(id)
  previous_amount   numeric(12,2)
  corrected_amount  numeric(12,2)
  reason            text
  created_by        uuid fk -> users(id)
  created_at        timestamptz

  -- Satırlar güncellenmez/silinmez; en yeni düzeltme ödemenin etkin tutarıdır.
  CHECK (corrected_amount > 0)

payment_date_corrections
  id                uuid pk
  payment_id        uuid fk -> payments(id)
  previous_date     date
  corrected_date    date
  reason            varchar(500)
  created_by        uuid fk -> users(id)
  created_at        timestamptz

  -- Satırlar güncellenmez/silinmez; en yeni düzeltme ödemenin etkin tarihidir. Gelir
  -- (Gelir ve gider ekranı) parayı etkin tarihin ayına yazar. Peşin plan parçaları birlikte taşınır.
  CHECK (corrected_date <> previous_date)

makeup_credits                          -- A2
  id                    uuid pk
  student_id            uuid fk -> students(id)
  source_lesson_id      uuid fk -> lessons(id)     -- ≥24s önce iptal edilen ders
  earned_reason         text          -- GUARDIAN_CANCELLED_24H | SCHOOL_CANCELLED
  earned_at             timestamptz
  expires_at            timestamptz               -- earned_at + Policy__MakeupCreditValidDays
  used_lesson_id        uuid fk -> lessons(id) null
  used_at               timestamptz null
  status                text          -- AVAILABLE | USED | EXPIRED
```

## Progress

```
skill_definitions
  id              uuid pk
  code            text unique     -- RHYTHM, TEMPO_CONTROL, INTONATION, BOW_CONTROL...
  label           text            -- Türkçe gösterim adı
  instrument_id   uuid fk -> instruments(id) null   -- null ise ortak yetenek

lesson_notes
  id             uuid pk
  lesson_id      uuid fk -> lessons(id)
  teacher_id     uuid fk -> teachers(id)
  practiced      text null
  note           text null
  homework       text null
  next_goal      text null
  piece_title    text null
  composer       text null
  difficulty     smallint null       -- 1..5
  repertoire_status text null
  target_date    date null
  resource_url   text null
  resource_visible_to_guardian boolean default false
  parent_comment text null
  parent_comment_approved_at timestamptz null
  parent_comment_approved_by uuid fk -> teachers(id) null
  rating         smallint null       -- 1..5 ders derecesi (Zayıf..Çok iyi), gelişim çizgisi (AS)
  created_at     timestamptz
  updated_at     timestamptz
  CHECK (rating IS NULL OR rating BETWEEN 1 AND 5)

progress_summaries                      -- 4 haftalık AI yorumu, dönem başına bir satır (L, AS)
  id                    uuid pk
  student_id            uuid fk -> students(id)
  teacher_id            uuid fk -> teachers(id) null   -- null = yönetici görünümü (tüm notlar)
  period_start          date            -- 28 günlük dönemin ilk günü (pazartesi, çapa 2025-12-29)
  summary               varchar(2000)
  source_note_count     int
  source_latest_note_at timestamptz
  model                 text
  created_at            timestamptz
  updated_at            timestamptz
  UNIQUE (student_id, teacher_id, period_start) NULLS NOT DISTINCT

skill_assessments
  id                    uuid pk
  student_id            uuid fk -> students(id)
  skill_definition_id   uuid fk -> skill_definitions(id)
  teacher_id            uuid fk -> teachers(id)
  lesson_id             uuid fk -> lessons(id) null
  score                 smallint     -- 1..5
  note                  text null
  assessed_at           timestamptz

  CHECK (score BETWEEN 1 AND 5)

practice_assignments
  id             uuid pk
  lesson_id      uuid fk -> lessons(id)
  description    text
  due_date       date null
  completed      boolean default false
  created_at     timestamptz
  updated_at     timestamptz

practice_journal_entries
  id                uuid pk
  student_id        uuid fk -> students(id)
  practice_date     date
  duration_minutes  smallint       -- 1..600
  goal              text null
  note              text null
  parent_approved   boolean default false
  created_by_guardian_id uuid fk -> guardians(id) null
  created_by_user_id uuid fk -> users(id) null
  created_at        timestamptz

  CHECK (duration_minutes BETWEEN 1 AND 600)

term_reports                      -- dönem karnesi (docs/10-decisions.md Z)
  id                   uuid pk
  student_id           uuid fk -> students(id)
  enrollment_id        uuid fk -> enrollments(id)
  teacher_id           uuid fk -> teachers(id)
  term                 varchar(12)          -- "2025-1": öğretim yılı + dönem no
  comment              varchar(2000) null   -- öğretmen yorumu (AI yok)
  status               text                 -- Draft | Published
  snapshot_json        jsonb null           -- yayın anında donan dönem verisi
  published_at         timestamptz null
  published_by_user_id uuid null
  created_at, updated_at, xmin

  UNIQUE (enrollment_id, term)
  CHECK (status <> 'Published' OR (comment, snapshot_json, published_at dolu))
```

## Instrument maintenance

```
instrument_maintenance_settings
  id                       uuid pk
  instrument_id            uuid fk -> instruments(id) unique
  maintenance_type         text
  period_days               integer        -- 1..3650
  is_enabled                boolean
  notification_preference  text           -- NONE | WHATSAPP
  next_reminder_at          timestamptz
  created_at                timestamptz
  updated_at                timestamptz
```

## Messaging

```
notification_jobs
  id                     uuid pk
  type                   text     -- LESSON_REMINDER|LESSON_REMINDER_SAME_DAY|LESSON_RESCHEDULED|MAKEUP_APPROVED|
                                   -- PAYMENT_REMINDER (tam liste: NotificationJobType)
  recipient_phone_number text
  reference_type         text     -- "lesson" | "receivable" | "student" | "guardian" (karşılama, BK)...
  reference_id           uuid
  scheduled_at           timestamptz
  status                 text     -- PENDING|PROCESSING|SENT|FAILED|CANCELLED
  attempt_count          smallint default 0
  last_error             text null
  sent_at                timestamptz null
  created_at             timestamptz
  updated_at             timestamptz

  UNIQUE (type, reference_type, reference_id)   -- A5: idempotency anahtarı

-- Ekran içi personel bildirimi: dışarı hiçbir şey gönderilmez, alıcı uygulamada görür.
-- notification_jobs veliye GİDEN mesajın durum makinesini taşır; bu tablo yalnızca
-- "okundu/okunmadı" bilir. İlk kullanım: takvimde ders taşınınca dersin öğretmenine düşer.
staff_notifications
  id             uuid pk
  user_id        uuid fk -> users(id)   -- alıcı; öğretmenin giriş hesabı yoksa satır hiç açılmaz
  type           text     -- LessonMoved
  title          text
  body           text     -- "Lara Arslan · 8 Eylül Pazartesi 17:30 → 11 Eylül Perşembe 18:00"
  reference_type text     -- "lesson"
  reference_id   uuid     -- taşımadan sonra oluşan YENİ ders satırı
  read_at        timestamptz null
  created_at     timestamptz
  updated_at     timestamptz

  UNIQUE (user_id, type, reference_type, reference_id)   -- aynı olay iki kez düşmesin

-- AN: personelin hangi başlığı hangi dış kanaldan alacağı ("Bildirimlerim"). Satır yoksa
-- varsayılan (StaffAlertTopics). Zil her zaman açık; bu tablo yalnızca WhatsApp/e-posta.
-- Personel WhatsApp job'ı notification_jobs'ta reference_type = 'staff_notification',
-- reference_id = staff_notifications.id ile durur.
staff_notification_preferences
  id               uuid pk
  user_id          uuid fk -> users(id) ON DELETE CASCADE
  topic            text     -- LessonChanges | AttendanceMissing | GuardianRsvp
  whatsapp_enabled boolean
  email_enabled    boolean  -- yalnızca LessonChanges'te anlamlı
  created_at       timestamptz
  updated_at       timestamptz

  UNIQUE (user_id, topic)

whatsapp_messages
  id                  uuid pk
  notification_job_id uuid fk -> notification_jobs(id) null
  guardian_id         uuid fk -> guardians(id)
  direction           text        -- OUTBOUND | INBOUND
  template_id         uuid fk -> message_templates(id) null
  body_snapshot       text        -- gönderilen/alınan gerçek metin
  provider_message_id text null
  sent_at             timestamptz null
  created_at          timestamptz

whatsapp_webhook_events
  id                  uuid pk
  provider_event_id   text unique
  event_type          text
  payload_json        jsonb
  received_at         timestamptz
  processed_at        timestamptz null
  status               text        -- RECEIVED|PROCESSED|FAILED
  processing_error     text null

message_templates
  id             uuid pk
  name           text unique     -- "lesson_reminder_rsvp"
  language       text default 'tr'
  body           text            -- Meta'ya onaylatılan gövde, placeholder'larla
  is_active      boolean default true
```

## Banking (yeni — E1, docs/12-bank-integration.md)

```
virtual_ibans
  id                 uuid pk
  guardian_id        uuid fk -> guardians(id)
  iban               text unique
  provider           text            -- "Fake" (dev) veya gerçek sağlayıcı adı
  provider_reference text null
  status             text            -- ACTIVE | INACTIVE
  created_at         timestamptz
  updated_at         timestamptz

  -- Bir veliye aynı anda birden fazla ACTIVE sanal IBAN atanamaz - uygulama katmanında
  -- kontrol edilir (tuition_rates çakışma kontrolü örneğiyle aynı desen).

bank_incoming_transactions
  id                       uuid pk
  virtual_iban_id          uuid fk -> virtual_ibans(id)
  provider                 text
  provider_transaction_id  text
  amount                   numeric(12,2)
  currency                 text default 'TRY'
  sender_name              text null
  description              text null
  received_at              timestamptz
  status                   text        -- RECEIVED | MATCHED | NEEDS_REVIEW | IGNORED
  matched_receivable_id    uuid fk -> receivables(id) null
  created_at               timestamptz
  updated_at               timestamptz

  UNIQUE (provider, provider_transaction_id)   -- idempotency anahtarı
  CHECK (amount > 0)
```

## Billing — öğretmen haftalık ders ödemesi (O1, 2026-09-28)

Öğretmenlere ders başına ödeme yapılır ve ödeme haftalıktır: ödeme haftası **pazar başlar,
cumartesi kapanır**, ödeme o cumartesi yapılır (kullanıcı kuralı: "her cumartesi tamamlanan
derslerin ödemesini yapıyorum"). Uygulamanın geri kalanındaki pazartesi-başlangıçlı hafta
(`StudentWeeklyLessonPolicy`, takvim) gösterim/kota içindir; buradaki hafta paranın sınırıdır
ve bilerek ayrı tutulmuştur.

```
teacher_pay_rates
  id                 uuid pk
  teacher_id         uuid            -- öğretmen başına TEK satır (sürümleme yok)
  amount_per_lesson  numeric(12,2)
  currency           text default 'TRY'
  updated_by         uuid null
  created_at         timestamptz
  updated_at         timestamptz

  UNIQUE (teacher_id)
  CHECK (amount_per_lesson > 0)

teacher_weekly_payouts
  id               uuid pk
  teacher_id       uuid
  week_start       date            -- her zaman pazar (uygulama katmanı normalize eder)
  week_end         date            -- cumartesi
  lesson_count     int             -- o hafta COMPLETED olan ders sayısı (snapshot)
  rate_per_lesson  numeric(12,2)   -- ödeme anındaki ücret (snapshot)
  computed_amount  numeric(12,2)   -- lesson_count × rate_per_lesson
  amount           numeric(12,2)   -- gerçekte ödenen (yönetici yuvarlamışsa farklı olabilir)
  currency         text default 'TRY'
  paid_on          date            -- varsayılan week_end; gider bu tarihe yazılır
  note             text null
  expense_id       uuid            -- expenses(id) - Maaş kategorisiyle açılan gider satırı
  created_by       uuid null
  created_at       timestamptz

  UNIQUE (teacher_id, week_start)  -- çift ödemenin tek gerçek engeli
  CHECK (amount > 0)
  CHECK (lesson_count > 0)
  CHECK (week_end > week_start)
```

Ücret sürümlenmez çünkü geçmişi koruyan şey ödeme satırının kendi snapshot'ıdır
(`lesson_count` + `rate_per_lesson` + `computed_amount` + `amount`) - aidattaki fiyat
snapshot'ı kuralının (A1) öğretmen tarafındaki karşılığı. Zam yalnızca sonraki ödemeleri
etkiler. Ödeme kaydı ayrıca `expenses`'a Maaş kategorisiyle düşer, böylece Giderler
ekranındaki her toplam onu kendiliğinden sayar; ayrı bir öğretmen gideri defteri yoktur.
Her iki tablo da `PersonEraser`'ın öğretmen silme kapsamındadır.

## Kritik kısıtlar — özet

```
UNIQUE (lesson_series_id, start_at)
UNIQUE (type, reference_type, reference_id) ON notification_jobs
UNIQUE (provider_event_id) ON whatsapp_webhook_events
UNIQUE (enrollment_id, period) ON receivables
UNIQUE (lesson_id, guardian_id) ON lesson_rsvps
UNIQUE (lesson_id) ON lesson_attendances
UNIQUE (iban) ON virtual_ibans
UNIQUE (provider, provider_transaction_id) ON bank_incoming_transactions
UNIQUE (student_id, teacher_id, instrument_id) WHERE status='Active' ON enrollments
UNIQUE (teacher_id) ON teacher_pay_rates
UNIQUE (teacher_id, week_start) ON teacher_weekly_payouts
CHECK (end_at > start_at) ON lessons
CHECK (amount >= 0) ON receivables, tuition_rates
CHECK (amount > 0) ON payments, payment_corrections, bank_incoming_transactions, teacher_weekly_payouts
CHECK (score BETWEEN 1 AND 5) ON skill_assessments
CHECK (duration_minutes BETWEEN 1 AND 600) ON practice_journal_entries
```
