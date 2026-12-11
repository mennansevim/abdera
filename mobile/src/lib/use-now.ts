// Ekranda "şimdi"ye göre karar veren yerler (geçmiş ders mi, yanıt hâlâ verilebilir mi) için saat.
// Render sırasında Date.now() çağırmak React Compiler'da donmuş bir değer bırakabilir; bunun yerine
// dakikada bir ilerleyen bir durum kullanılır.
import { useEffect, useState } from 'react';

export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
