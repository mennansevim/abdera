using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Modules.People.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class CloseNameDerivedGuardianLogins : Migration
    {
        // docs/10-decisions.md AX: ad soyaddan türeyen şifre girişte artık geçmiyor; o şifreyle daha
        // önce açılmış 30 günlük oturumlar da düşsün. Koşul Guardian.HasUsablePassword'ün tersidir.
        // Yalnızca güvenlik damgası değişir; şifre kolonlarına ve künyeye dokunulmaz.
        public const string CloseSessionsSql = """
            UPDATE guardians SET security_stamp = gen_random_uuid()
            WHERE password_hash IS NULL
               OR (password_set_by_guardian = false AND issued_password_protected IS NULL);
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(CloseSessionsSql);

        // Kapatılan oturum geri açılamaz; şema değişmediği için geri alınacak bir şey yok.
        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
        }
    }
}
