"use client";

import { Badge, FormMessage, Panel } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useGuardianRecapPeriod, useSetGuardianRecapPeriod } from "@/lib/recap";
import { periodLabel } from "@/lib/recap-slides";

// Seçili dönemi veli portalında açar ya da kaldırır (docs/10-decisions.md BL4). Aynı anda tek dönem açıktır.
export function GuardianAccess({ period }: { period: string }) {
  const { data } = useGuardianRecapPeriod();
  const save = useSetGuardianRecapPeriod();
  if (!data) return null;
  const open = data.period === period;

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <p className="flex flex-wrap items-center gap-2 text-sm font-bold">Veliler{open && <Badge tone="success">{periodLabel(period)} açık</Badge>}</p>
          <p className="text-meta mt-0.5">
            {open
              ? "Her veli portalda kendi çocuğunun özetini görür ve isterse kendisi paylaşır."
              : data.period
                ? `Velilere şu an ${periodLabel(data.period)} açık. Bu dönemi açınca onun yerine geçer.`
                : "Açınca her veli portalda yalnızca kendi çocuğunun özetini görür. Bildirim gitmez."}
          </p>
        </div>
        <button type="button" disabled={save.isPending} onClick={() => save.mutate(open ? null : period)} className={`btn ${open ? "btn-quiet" : "btn-primary"} shrink-0`}>
          {save.isPending ? "Kaydediliyor" : open ? "Velilerden kaldır" : "Velilere aç"}
        </button>
      </div>
      {save.isError && <div className="mt-3"><FormMessage tone="error">{errorMessage(save.error, "Kaydedilemedi. Bağlantını kontrol edip tekrar dene.")}</FormMessage></div>}
    </Panel>
  );
}
