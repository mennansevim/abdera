using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abdera.Api.Persistence.Migrations
{
    // Bilerek boş: Kütüphane modülü koddan kalktı, migration yalnızca model snapshot'ını eşitler.
    // library_score_files, library_pieces ve library_suggestions verileriyle bir sürüm daha durur;
    // sonraki sürümde elle yazılan bir migration düşürür (docs/08-migrations.md, 10-decisions.md AY).
    public partial class RemoveLibraryModel : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
        }
    }
}
