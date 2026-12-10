namespace Abdera.Tests.Integration;

// Seed helpers used to derive a phone from `suffix.GetHashCode()`. String hashes are randomized per
// process in .NET, so two suffixes occasionally landed on the same number within one class's
// database. The dispatcher looks the guardian up by phone with SingleOrDefault, and opt-out cancels
// by phone, so a collision failed unrelated tests at random (CI run 48389026313). A process-wide
// counter never repeats. The 8xxxxxx block is unused by the hand-written numbers in this project.
internal static class TestPhones
{
    private static int _next = 8_000_000;

    // The seven subscriber digits, e.g. "8000001".
    public static string NextDigits() => Interlocked.Increment(ref _next).ToString("D7");

    // Local format, e.g. "05558000001"; `prefix` is the operator part ("0555", "0544").
    public static string Next(string prefix = "0555") => prefix + NextDigits();
}
