using Abdera.Api.Modules.Recap.Features;

namespace Abdera.Api.Modules.Recap;

// Yıl özeti (docs/10-decisions.md BL): okulun ve öğrencinin yılını paylaşılabilir karelere çeviren
// ekranın verisi. Var olan kayıtlardan okur; görseli web (/recap-image) çizer.
public static class RecapModule
{
    public static void MapRecapModule(this WebApplication app)
    {
        app.MapRecap();
        app.MapGuardianRecap();
    }
}
