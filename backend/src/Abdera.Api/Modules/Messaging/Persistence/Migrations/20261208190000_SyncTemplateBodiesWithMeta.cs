using Abdera.Api.Shared;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.Messaging.Persistence.Migrations;

// Şablon önizleme ekranı (docs/10-decisions.md AO) gövdeyi message_templates'ten okur; o gövde
// "Meta'ya onaylatılan metnin ta kendisi" olmalı. 2026-12-08'de Meta'dan çekilen onaylı metinle
// karşılaştırıldığında iki satır ayrışıyordu:
//   lesson_reminder_rsvp - Meta'da "bugün {{4}} saatinde." tek satır; "Hızlı yanıtlar: ..." satırı
//                          Meta'da yok (seçenekler gövdede değil düğmelerde).
//   payment_reminder     - son cümlede "lütfen" var; "Son ödeme tarihi" satırı 2026-12-09'da
//                          Meta'dan çıkarıldı (değişken sayısı 6 → 5).
// welcome_student hiç yoktu: karşılama mesajı job kuyruğundan değil doğrudan gönderiliyor.
// Kalan yer tutucuların SIRASI değişmiyor - OrderParameters Meta'nın {{n}}'ini bu sıradan eşler.
[DbContext(typeof(AbderaDbContext))]
[Migration("20261208190000_SyncTemplateBodiesWithMeta")]
public class SyncTemplateBodiesWithMeta : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            UPDATE message_templates
            SET body = E'🎹 Ders Hatırlatması\n\nMerhaba {{guardian_name}},\n\n{{student_name}} öğrencimizin {{instrument}} dersi bugün {{lesson_time}} saatinde.\n\nÖğretmen: {{teacher_name}}\n\nKatılım durumunuzu bildirir misiniz?'
            WHERE name = 'lesson_reminder_rsvp';

            UPDATE message_templates
            SET body = E'💳 Aidat Hatırlatması\n\nMerhaba {{guardian_name}},\n\n{{student_name}} öğrencimizin {{period}} dönemi aidatı henüz ödenmedi.\n\nTutar: {{amount}} {{currency}}\n\nÖdemenizi yaptıysanız lütfen bu mesajı dikkate almayınız.'
            WHERE name = 'payment_reminder';

            INSERT INTO message_templates (id, name, language, body, is_active) VALUES
            (gen_random_uuid(), 'welcome_student', 'tr', E'Merhaba {{guardian_name}},\n\nAbdera Sanat Akademi''ye hoş geldiniz. Kaydınız tamamlandı.\n\nDers programını, katılım durumunu ve ödemeleri veli panelinden takip edebilirsiniz:\npanel.abderasanat.com/parent\n\nPanele giriş şifrenizi okul yönetiminden öğrenebilirsiniz.', true)
            ON CONFLICT (name) DO NOTHING;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DELETE FROM message_templates WHERE name = 'welcome_student';

            UPDATE message_templates
            SET body = E'💳 Aidat Hatırlatması\n\nMerhaba {{guardian_name}},\n\n{{student_name}} öğrencimizin {{period}} dönemi aidatı henüz ödenmedi.\n\nTutar: {{amount}} {{currency}}\nSon ödeme tarihi: {{due_date}}\n\nÖdemenizi yaptıysanız bu mesajı dikkate almayınız.'
            WHERE name = 'payment_reminder';

            UPDATE message_templates
            SET body = E'🎹 Ders Hatırlatması\n\nMerhaba {{guardian_name}},\n\n{{student_name}} öğrencimizin {{instrument}} dersi bugün\n{{lesson_time}} saatinde.\n\nÖğretmen: {{teacher_name}}\n\nKatılım durumunuzu bildirir misiniz?\n\nHızlı yanıtlar: ✅ Geliyorum   🕒 Geç kalacağım   ❌ Gelemiyorum'
            WHERE name = 'lesson_reminder_rsvp';
            """);
    }
}
