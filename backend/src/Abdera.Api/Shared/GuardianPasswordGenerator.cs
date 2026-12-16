namespace Abdera.Api.Shared;

// Velinin ad soyadından türeyen tahmin edilebilir desen:
//   {soyad, küçük harf}{adın ilk harfi, küçük} - "Ayşe Nur Çelik" -> "celika".
// Bir dönem ilk şifreydi (docs/10-decisions.md Q1), artık hiçbir veliye şifre olarak verilmez ve
// girişte kabul edilmez (AX). Tek kullanımı veli kendi şifresini belirlerken bu deseni reddetmek
// (GuardianAuth.ChangePasswordAsync).
public static class GuardianPasswordGenerator
{
    public static string Generate(string firstName, string lastName)
    {
        var first = OnlyLetters(ToAscii(firstName)).ToLowerInvariant();
        var last = OnlyLetters(ToAscii(lastName)).ToLowerInvariant();
        var initial = first.Length > 0 ? first[..1] : "";
        return $"{last}{initial}";
    }

    private static string ToAscii(string? input)
    {
        if (string.IsNullOrEmpty(input)) return "";
        var sb = new System.Text.StringBuilder(input.Length);
        foreach (var ch in input)
        {
            sb.Append(ch switch
            {
                'ç' => "c", 'Ç' => "C",
                'ğ' => "g", 'Ğ' => "G",
                'ı' => "i", 'İ' => "I",
                'ö' => "o", 'Ö' => "O",
                'ş' => "s", 'Ş' => "S",
                'ü' => "u", 'Ü' => "U",
                _ => ch.ToString(),
            });
        }
        return sb.ToString();
    }

    private static string OnlyLetters(string input) =>
        new(input.Where(c => c is >= 'a' and <= 'z' or >= 'A' and <= 'Z').ToArray());
}
