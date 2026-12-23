# WhatsApp Mesajlaşma

Meta WhatsApp Business Cloud API. Sağlayıcı mantığı `Messaging` modülüne izole edilir; `Scheduling`/`Billing` doğrudan Meta API çağırmaz — `INotificationScheduler` benzeri bir port üzerinden `NotificationJob` oluşturur.

## Ders hatırlatması — uçtan uca akış

```mermaid
sequenceDiagram
    participant Sch as Scheduling
    participant Job as NotificationJob (Postgres)
    participant Worker as Scheduler (BackgroundService)
    participant WA as IWhatsAppClient
    participant Meta as Meta Cloud API
    participant G as Veli (WhatsApp)

    Sch->>Job: Lesson oluşturuldu -> job(type=LESSON_REMINDER, scheduled_at=start_at-1h)
    Note over Worker: ~her 1 dakikada bir çalışır
    Worker->>Job: SELECT ... WHERE status=PENDING AND scheduled_at<=now() FOR UPDATE SKIP LOCKED
    Worker->>Job: status=PROCESSING
    Worker->>WA: send(guardian, template=lesson_reminder_rsvp, params)
    WA->>Meta: POST /messages (Fake modda: DB'ye yaz + logla)
    Meta-->>WA: message_id
    WA-->>Worker: ok
    Worker->>Job: status=SENT, sent_at=now()
    Meta-->>G: 🎹 Ders Hatırlatması ... ✅ Geliyorum / 🕒 Geç kalacağım / ❌ Gelemiyorum
```

Hatırlatma zamanı Otomasyon ekranından seçilir (`docs/10-decisions.md` BA): ders günü sabit saat
(`LessonReminderSameDay`) ve/veya dersten N dakika önce (`LessonReminder`). İkisi de aynı şablonla
gider; ikincisi yalnızca veli ilkine yanıt vermediyse gönderilir. Zamanı `LessonReminderPlan` hesaplar.

## Gelen RSVP — webhook akışı

```mermaid
sequenceDiagram
    participant G as Veli
    participant Meta as Meta Cloud API
    participant WH as POST /api/webhooks/whatsapp
    participant Evt as WhatsAppWebhookEvent
    participant UC as RespondToLessonRsvpUseCase

    G->>Meta: "✅ Geliyorum" butonuna basar
    Meta->>WH: webhook POST (X-Hub-Signature-256 ile imzalı)
    WH->>WH: imzayı doğrula (reddet -> 401, loglama)
    WH->>Evt: provider_event_id ile idempotency kontrolü
    alt zaten işlenmiş
        WH-->>Meta: 200 OK (tekrar işleme)
    else yeni olay
        WH->>Evt: raw payload'ı kaydet (status=RECEIVED)
        WH->>WH: buton payload'ını çöz (imzalı/opak referans)
        WH->>UC: guardian + lesson çözümle, RSVP güncelle
        UC-->>WH: ok
        WH->>Evt: status=PROCESSED
        WH-->>Meta: 200 OK (hızlı yanıt, işleme senkron ama kısa)
    end
```

Kural: webhook her koşulda hızlı `2xx` döner; uzun süren işlem varsa (yok bu ölçekte) arka plana atılır ama şu an senkron işleme yeterli çünkü tüm adımlar milisaniyeler sürer.

## Template

```
Ad: lesson_reminder_rsvp
Dil: tr

🎹 Ders Hatırlatması

Merhaba {{guardian_name}},

{{student_name}} öğrencimizin {{instrument}} dersi bugün {{lesson_time}} saatinde.

Öğretmen: {{teacher_name}}

Katılım durumunuzu bildirir misiniz?

[Geliyor] [Biraz gecikeceğiz] [Gelemiyor]
```

Düğmeler gövdede değil, Meta şablonunun quick-reply düğmeleridir (index 0/1/2, yazılar Meta'da
onaylı haliyle). Gövdedeki eski "Hızlı yanıtlar: …" satırı Meta'da yoktu; `SyncTemplateBodiesWithMeta`
uygulamadaki gövdeyi Meta'yla eşitledi.

**Değişken sırası:** Meta şablonları konumsaldır (`{{1}}`, `{{2}}`...) ve değişken sayısı
onaylı şablonla birebir tutmalıdır. Gönderimde değerler, uygulamadaki şablon gövdesindeki
`{{ad}}` yer tutucularının **ilk geçiş sırasıyla** dizilir; gövdede olmayan değer gönderilmez
(`MessageTemplate.OrderParameters`). Meta'ya şablon yazarken panelde görünen gövdedeki
değişkenleri soldan sağa `{{1}}`, `{{2}}`... diye numarala. Yukarıdaki gövde için sıra:
`{{1}}` veli adı, `{{2}}` öğrenci, `{{3}}` enstrüman, `{{4}}` ders saati, `{{5}}` öğretmen.
Gövdede geçip bildirimin üretmediği bir ad varsa job gönderilmeden `FAILED` olur ve hata
metni hangi adın eksik olduğunu söyler.

Meta kısıtı: quick-reply buton metni ≤20 karakter, en fazla 3 buton — üçü de sınırın altında
("Geç kalacağım" 14 karakter). Üçüncü buton admin panelden (Mesaj Merkezi > Şablonlar ve
otomasyon) kapatılabilir (`NotificationAutomationSettings.AllowAttendingLateResponse`) - kapalıyken
yalnızca ilk iki buton (index 0/1) gönderilir, üçüncüsü şablonun kendisinde tanımlı kalsa bile
payload override edilmediği için tıklanırsa imza doğrulaması zaten geçersiz olur.

### Ders programı değişikliği — `lesson_rescheduled` şablonuyla

Haftalık program (`lesson_series`) yeni gün/saate taşındığında (`POST /api/lesson-series/{id}/reschedule`,
takvimde "Bu ders ve tüm programı güncelle") birincil veliye bir kez gider. Job tipi
`LessonScheduleChanged`, referans **yeni** seri (`reference_type = "lesson_series"`) - her taşıma
yeni seri açtığı için idempotency anahtarı odur. Program tekrar taşınır veya sonlandırılırsa
henüz gönderilmemiş mesaj iptal edilir. Olay tetiklemelidir, sessiz saate tabi değildir.

Ayrı bir şablon onaylatılmadı: Meta'da onaylı `lesson_rescheduled` kullanılır ve haftalık bilgi
`{{new_lesson_time}}` değişkenine yazılır - veli "Yeni saat: Her Cuma 18:15 (ilk ders 2 Ekim)"
görür. Meta değişkenleri satır sonu içeremediği için bu metin tek satırdır. Tek bir dersin
taşınmasında aynı değişken yalnızca tarih/saati taşır ("02 Ekim 18:15").

### Veli yanıtı öğretmene — `teacher_rsvp_alert` (AK)

Veli "gelemiyor" ya da "gecikecek" dediğinde (veya olumsuz yanıtını "geliyor"a çevirdiğinde) dersin
öğretmenine, künyesinde numarası varsa gider. Alıcı veli değil öğretmendir; onay kapısında yalnızca
bu şablon için istisna vardır (`docs/10-decisions.md` AK5). Kategori: Utility.

```
Ad: teacher_rsvp_alert
Dil: tr

🔔 Veli Yanıtı

Merhaba {{teacher_name}},

{{student_name}} öğrencinizin {{lesson_time}} dersi için veli yanıtı: {{rsvp_answer}}.

Ayrıntılar okul takviminde.
```

Meta'ya yazarken sıra: `{{1}}` öğretmen adı, `{{2}}` öğrenci, `{{3}}` ders günü/saati
("5 Kasım Perşembe 18:00"), `{{4}}` yanıt ("gelemiyor", "biraz gecikecek", "geliyor (önceki
yanıtını değiştirdi)"). Butonsuz.

### Personele ders değişikliği — `staff_lesson_change` (AN)

Ders saati değişince, ders iptal edilince ya da telafi planlanınca dersin öğretmenine ve yöneticilere
(işlemi yapan hariç), Bildirimlerim'de WhatsApp açıksa ve numaraları kayıtlıysa gider. Kategori: Utility.

```
Ad: staff_lesson_change
Dil: tr

🔔 Ders programı bildirimi

Merhaba {{staff_name}},

Ders programında bir değişiklik oldu.

{{change_title}}
{{change_details}}

Ayrıntıları Abdera'da ders programında görebilirsiniz.
```

Meta'ya yazarken sıra: `{{1}}` ad, `{{2}}` başlık ("Ders saati değişti", "Ders iptal edildi",
"Telafi dersi planlandı"), `{{3}}` ayrıntı ("Ali Veli · 3 Aralık Çarşamba 15:00 → 4 Aralık Perşembe
16:00"). Butonsuz.

### Personele yoklama sorusu — `staff_attendance_check` (AN)

Biten dersin yoklaması girilmemişse yalnızca dersin öğretmenine (yöneticiye gitmez - AN9) ders bitiminden 20 dk
sonra gider. Kategori: Utility. **İki quick-reply butonu, sıra önemli:** index 0 `Geldi`, index 1
`Gelmedi` - payload gönderim anında imzalı olarak override edilir (`attendance_present:…`,
`attendance_absent:…`).

```
Ad: staff_attendance_check
Dil: tr

📋 Yoklama

Merhaba {{staff_name}},

{{student_name}} öğrencinizin {{lesson_time}} tarihli {{instrument}} dersi sona erdi. Öğrenci derse geldi mi?

Aşağıdan seçtiğinizde yoklama Abdera'ya işlenir.

[Geldi] [Gelmedi]
```

Meta'ya yazarken sıra: `{{1}}` ad, `{{2}}` öğrenci, `{{3}}` ders günü/saati ("3 Aralık Çarşamba
15:00"), `{{4}}` enstrüman.

### Aidat hatırlatması — `payment_reminder`

Aidatlar ekranında kartın üstündeki WhatsApp düğmesinden (ya da kart geçmişindeki "WhatsApp
hatırlat"tan) yönetici elle gönderir: `POST /api/receivables/{id}/send-reminder`. Konu, kartın en
eski açık (tahakkuk etmiş, ödenmemiş) aidatıdır. Birincil veliye gider, veli rızasına ve sessiz
saate (A6) tabidir - sessiz saatte basılırsa pencere açılınca gider. Kategori: Utility.

```
Ad: payment_reminder
Dil: tr

💳 Aidat Hatırlatması

Merhaba {{guardian_name}},

{{student_name}} öğrencimizin {{period}} dönemi aidatı henüz ödenmedi.

Tutar: {{amount}} {{currency}}

Ödemenizi yaptıysanız lütfen bu mesajı dikkate almayınız.
```

Meta'da ayrıca sabit metin başlığı var: **Aidat Hatırlatması** (değişkensiz).

Meta'ya yazarken sıra: `{{1}}` veli adı, `{{2}}` öğrenci ad soyad, `{{3}}` dönem (birebirde
"3.", grup dersinde "2026-10"), `{{4}}` tutar ("2.000,00"), `{{5}}` para birimi ("TRY"). Butonsuz. Son ödeme tarihi 2026-12-09'da Meta'daki
şablondan çıkarıldı.

### Veli giriş kodu — `guardian_login_otp` (AU)

Veli giriş ekranında "WhatsApp ile kod al" dediğinde `POST /api/guardian/otp/request` 6 haneli kodu
üretir ve `SendAuthenticationCodeAsync` ile gönderir. Kategori: **Authentication** (gövdeyi Meta
belirler, serbest metin yazılamaz). Bildirim rızasına bakmaz, yalnızca kayıtlı veli numarasına gider
(`ConsentGatedWhatsAppClient`).

```
Ad: guardian_login_otp
Dil: tr
Kategori: Authentication
Gövde (Meta sabit): Doğrulama kodunuz: *{{1}}*. Güvenliğiniz için bu kodu paylaşmayın.
Alt bilgi: Süresi 5 dakika sonra doluyor.   (code_expiration_minutes = 5, GuardianLoginCode ile aynı)
Düğme: Kodu kopyala (OTP / COPY_CODE)
```

Şablonlar WhatsApp hesabı (WABA) başınadır: düzenleme ve yeni şablon **gönderen numaranın hesabında**
(232'li sabit hat, WABA `1428562822453678`) yapılır. 2026-12-09'da `payment_reminder` başka bir
hesapta düzenlenmiş, gönderen hesap 6 değişkenli kalmış ve hatırlatmalar Meta 132000 ile düşmüştü.

## Şablon önizleme ve deneme — Mesaj Merkezi > Şablonlar (AO)

Yönetici her şablonun kime, ne zaman gittiğini ve alıcının telefonunda nasıl göründüğünü (başlık,
gövde, düğmeler) görür; örnek değerleri değiştirip seçtiği numaraya deneme gönderir
(`GET /api/whatsapp/templates`, `POST /api/whatsapp/test-message` - şablon + değerler). Gövde
`message_templates`'ten gelir ve Meta'daki onaylı metnin aynısı olmalıdır; başlık, düğme yazıları ve
örnek değerler `WhatsAppTemplateCatalog`'dadır. **Yeni şablon eklerken kataloğa da ekle** - aksi halde
`WhatsAppTemplateCatalogTests` düşer.

Denemenin düğmeleri sabit `abdera_template_test` payload'ı taşır (gerçek ders imzası değil). Webhook
bunu her şeyden önce yakalar: hiçbir kayda dokunmaz, olayı işlenmiş sayar, numara personele aitse
"düğme ulaştı" yanıtı verir. Böylece deneme, gelen webhook zincirinin (Meta'da WABA'nın uygulamaya
abone olması dahil) de canlı kontrolüdür.

## Buton payload güvenliği

Payload'da tahmin edilebilir dahili id kullanılmaz (`lesson_id=42` gibi). Bunun yerine imzalı/opak referans:

```
rsvp_attending:e0b5c3a9f2...        (Evet)
rsvp_attending_late:e0b5c3a9f2...   (Geç kalacağım - Faz 3)
rsvp_not_attending:e0b5c3a9f2...    (Hayır)
```

(hepsi HMAC ile `WhatsApp__PayloadSigningKey` kullanılarak imzalanmış)

Bu payload'lar Meta'nın onaylı şablonundaki **sabit** buton metninin (görünen "Geliyorum" vb.)
altına, gönderim anında `components: [{type: "button", sub_type: "quick_reply", index, parameters:
[{type: "payload", payload: "..."}]}]` ile per-ders override edilir (`CloudApiWhatsAppClient.
SendTemplateAsync`, `NotificationMessageBuilder.BuildLessonMessageAsync`) - böylece her ders için
farklı, tahmin edilemez bir payload gider ama buton metni şablon onayında sabitlenen hâliyle kalır.

Sunucu, gelen payload'ı doğrulamadan hiçbir lesson/guardian eşlemesi yapmaz — imza tutmuyorsa istek `422` ile reddedilir ve olay `FAILED` olarak loglanır.

**Boş anahtar fail-closed'dır (denetim SEC-1/SEC-2, bkz. `docs/13-audit-fix-prompt.md`):** `WhatsApp__AppSecret` ve `WhatsApp__PayloadSigningKey` boş/tanımsızsa `WebhookSignatureVerifier.IsValid` ve `RsvpButtonPayload.TryVerify` doğrudan `false` döner — boş anahtarla HMAC hesaplayıp deterministik/tahmin edilebilir bir sonuçla karşılaştırmaz. Ayrıca `Program.cs`'teki `ProductionSecretsGuard`, `Production` ortamında bu iki değişken tanımsızsa uygulamanın başlamasını tamamen engeller. `WhatsApp__Provider=Cloud` seçildiyse `WhatsApp__PhoneNumberId`, `WhatsApp__AccessToken` ve `WhatsApp__WebhookVerifyToken` da başlangıçta zorunlu doğrulanır; eksik Cloud ayarıyla uygulama yanıltıcı biçimde sağlıklı görünmez. Development'ta bu guard zorunlu değildir; `Fake` sağlayıcı Meta kimlik bilgilerini kullanmaz.

## Konuşma penceresi (24 saat) — A7

`Guardian.conversation_window_expires_at` her **gelen** mesajda `now() + 24h` olarak güncellenir. Deterministik intent'lere (`ders`, `aidat`, `telafi`, `okula yaz`) serbest metinle cevap verilirken:

- Pencere açıksa: serbest metin cevabı gönderilir.
- Pencere kapalıysa: onaylı bir template kullanılır ya da (template yoksa) gönderim atlanır ve olay yönetici panelinde görünür hâle gelir. Serbest metin asla pencere dışında gönderilmez.

## Sessiz saat — A6

`Notifications__QuietHoursStart/End` (varsayılan 21:00–09:00, `Europe/Istanbul`) yalnızca **zamanlanmış** (cron kaynaklı) job tiplerine uygulanır: `PAYMENT_REMINDER`, `BIRTHDAY`, `PACKAGE_ENDING`. `LESSON_REMINDER` dersten 1 saat önce gittiği için ders saatleri zaten okul saatleri içinde olduğundan bu kurala tabi değildir.

Pencere dışında `scheduled_at`'i gelen bir job, worker tarafından gönderilmeden önce kontrol edilir; pencere kapalıysa `scheduled_at` bir sonraki pencere başlangıcına ötelenir (job `PENDING` kalır, `sent_at` boş kalır).

## Opt-out — A8

Gelen mesaj metninde `dur` / `iptal` / `stop` (case-insensitive) geçiyorsa:
1. `Guardian.notification_consent = false`, `consent_updated_at = now()` (audit_log'a yazılır — rıza değişimi hassas işlemdir).
2. O veliye ait bekleyen (`PENDING`) tüm `notification_jobs` → `CANCELLED`.
3. Tek bir teyit mesajı gönderilir: *"Bildirimleriniz durduruldu. Tekrar açmak isterseniz bize yazabilirsiniz."*
4. Sonraki hiçbir job bu veli için oluşturulmaz — job oluşturma use-case'i her zaman `notification_consent` kontrolüyle başlar.

## No-response politikası

Ders başına tek hatırlatma (dersten 1 saat önce). İkinci hatırlatma (örn. 15 dk önce) MVP'de **yok** — ileride açılabilecek bir ayar olarak bırakılır, şimdiden kod yazılmaz (master prompt + over-engineering kaçınma). Cevapsız kalan RSVP dashboard'da "Cevap yok" (`noResponse`) olarak sayılır.

## Idempotency özeti

| Katman | Anahtar |
|---|---|
| `notification_jobs` oluşturma | `UNIQUE (type, reference_type, reference_id)` — aynı ders için ikinci hatırlatma job'ı DB seviyesinde engellenir |
| Webhook olay işleme | `UNIQUE (provider_event_id)` — Meta aynı olayı tekrar gönderse de tek kayıt |
| Job işleme (worker eşzamanlılığı) | `FOR UPDATE SKIP LOCKED` — iki worker aynı job'ı asla iki kez işlemez |

## Geliştirme ortamı — Meta hesabı olmadan (D2)

`WhatsApp__Provider=Fake` (dev varsayılanı):
- `FakeWhatsAppClient` gönderilecek mesajı `whatsapp_messages` tablosuna yazar ve Serilog'a basar, gerçek bir API çağrısı yapmaz.
- Dev-only bir uç nokta (`POST /api/dev/whatsapp/simulate-webhook`, yalnızca `ASPNETCORE_ENVIRONMENT=Development`'ta açık) gerçek bir Meta webhook payload'ının aynısını üretip `POST /api/webhooks/whatsapp`'a yönlendirir — RSVP akışı uçtan uca, Meta hesabı olmadan test edilebilir.

Bu sayede Phase 5'in kod kısmı, Meta işletme doğrulaması ve template onayı (günler–haftalar sürebilir) beklenmeden ilerleyebilir. WABA başvurusu ve template onayı ayrı, paralel bir iş kalemi olarak bugün başlatılmalı.
