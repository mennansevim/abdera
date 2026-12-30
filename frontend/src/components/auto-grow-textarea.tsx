"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";

// Yazdıkça büyüyen metin alanı: uzun metin alt satıra kayar, kutu içeriğin tamamını gösterir.
// `rows` en küçük yüksekliktir. CSS `field-sizing: content` eski iOS Safari'de olmadığı için
// yükseklik elle ölçülür.
export function AutoGrowTextarea({ className = "", value, ...props }: Omit<ComponentProps<"textarea">, "ref">) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (ref.current) fitHeight(ref.current);
  }, [value]);

  // Genişlik değişince (telefonu çevirmek, gizli panelin açılması) satır sayısı da değişir.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let width = element.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (element.offsetWidth === width) return;
      width = element.offsetWidth;
      fitHeight(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Tek satırlık alanda yazı, yanındaki input'lar gibi dikeyde ortalanır.
  const align = props.rows === 1 ? "content-center" : "";
  return <textarea ref={ref} value={value} className={`block resize-none overflow-hidden ${align} ${className}`} {...props} />;
}

function fitHeight(element: HTMLTextAreaElement) {
  element.style.height = "auto";
  // scrollHeight kenarlığı saymaz; eklenmezse son satır kırpılır.
  const border = element.offsetHeight - element.clientHeight;
  element.style.height = `${element.scrollHeight + border}px`;
}
