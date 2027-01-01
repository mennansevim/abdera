using System.Globalization;
using System.Text.RegularExpressions;
using Abdera.Api.Shared;

namespace Abdera.Api.Modules.Recap.Domain;

// Özetin dönemi: "2026" takvim yılı, "2026-2027" eğitim dönemi (1 Eylül - 31 Ağustos).
public sealed partial record RecapPeriod(string Key, DateOnly From, DateOnly To)
{
    public static RecapPeriod Parse(string? value)
    {
        var match = Format().Match(value?.Trim() ?? "");
        if (match.Success)
        {
            var year = int.Parse(match.Groups["year"].ValueSpan, CultureInfo.InvariantCulture);
            if (!match.Groups["next"].Success)
                return new(match.Value, new DateOnly(year, 1, 1), new DateOnly(year, 12, 31));
            if (int.Parse(match.Groups["next"].ValueSpan, CultureInfo.InvariantCulture) == year + 1)
                return new(match.Value, new DateOnly(year, 9, 1), new DateOnly(year + 1, 8, 31));
        }
        throw new ValidationFailedException(new Dictionary<string, string[]>
        {
            ["period"] = ["Dönem 2026 ya da 2026-2027 biçiminde olmalı."],
        });
    }

    [GeneratedRegex(@"^(?<year>20[0-9]{2})(-(?<next>20[0-9]{2}))?\z")]
    private static partial Regex Format();
}
