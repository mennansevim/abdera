# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Okul sahibi (Yönetici):** Abdera Sanat Akademi'nin sahibi. Aynı zamanda ders veren bir öğretmen, ama yönetici ve öğretmen girişleri iki ayrı hesap olarak kalıyor. Paneli gün içinde telefondan, masadayken bilgisayardan açıyor. Yaptığı işler: haftalık programı kurmak ve ders taşımak, aidat açmak ve tahsilat girmek, öğretmen ödemelerini yapmak, gelir/gider ve kârlılığı izlemek, velilerle WhatsApp üzerinden iletişim.
- **Öğretmenler (6–8 kişi):** Ders arasında, telefondan, kısa sürede iş görüyorlar: yoklama almak, gelişim notu yazmak (çalışılan eser, zorluk, pratik ödevi, sonraki hedef), kendi programına ve müsaitliğine bakmak. Yalnızca kendi öğrencilerini ve derslerini görüyorlar.
- **Veliler (ikincil):** Ayrı bir veli portalı (`/parent`) ve WhatsApp bildirimleri üzerinden çocuğunun programını, katılımını, öğretmen yorumlarını ve aidat durumunu takip ediyor. Paneli kullanmıyorlar.

Ölçek: yaklaşık 150 öğrenci, 6–8 öğretmen, tek okul.

## Product Purpose

Küçük bir sanat/müzik okulunun öğrenci, öğretmen, ders, aidat, gelişim ve veli iletişimini dağınık defter, Excel ve WhatsApp yazışmaları yerine tek bir yerde toplamak. Başarının ölçüsü: okul sahibinin günlük işleri (program, yoklama takibi, tahsilat, öğretmen ödemesi) birkaç dokunuşta ve hatasız bitiyor; öğretmenler ders arasında bir dakikada yoklama ve not girebiliyor; para ile ilgili hiçbir kayıt kaybolmuyor ya da yanlış öğrenciye yazılmıyor.

## Positioning

Tek bir okulun kendi gerçek işleyişine göre yazılmış bir araç, genel bir okul yazılımı değil. Kurallar okulun kendi pratiğinden geliyor:

- Birebir derste aidat 4 derslik delikli kartla tahakkuk ediyor.
- Öğretmenlere ders başına ve haftalık ödeme yapılıyor; hafta cumartesi kapanıyor.
- Grup dersi öğretmeni aylık gelir payı alıyor.
- Telafi hakkı 24 saat kuralına ve mazeretli yoklamaya bağlı.
- Veli iletişimi WhatsApp'tan, onaylı şablonlarla ve sessiz saatlere uyarak gidiyor.

## Operating Context

- **Branşlar:** Birebir müzik dersleri (piyano, gitar, keman, bateri) ve grup olarak verilen resim atölyesi (6 kişi, 90 dakika). Müzik kursları her zaman Birebir.
- **Ekranlar:** Bugün, Öğrenciler, Gelişim, Yoklama, Kütüphane, Öğretmenler, Performans, Takvim, Grup dersleri, Yıl Sonu Gösterisi, Müsaitlik, Aidatlar (Aidatlar + Fiyat politikası), Gelir ve gider, Mesaj Merkezi, Banka, Yedekleme, Ayarlar, Hata bildir, Asistan.
- **Zaman:** Okul saati `Europe/Istanbul`. Dersler ağırlıkla hafta içi akşamları ve cumartesi.
- **Dış kanallar:** Veliye WhatsApp (Meta Cloud API; geliştirmede sahte istemci). Gelen havale sanal IBAN üzerinden otomatik eşleşebiliyor; belirsiz durumda işlem yöneticinin incelemesine düşüyor.
- **Yayın:** Hetzner sunucusunda docker compose, tek alan adı (Caddy).

## Capabilities and Constraints

- Ders takvimi ve tekrarlayan seriler, sürükle-bırak ile taşıma, telafi planlama, öğretmen izni ve okul tatili.
- Yoklama (Geldi / Gelmedi / Mazeretli), veli RSVP'si, gelişim notları, eser kütüphanesi.
- Aidat ve tahsilat:
  - Arayüzün tek tahsilat yolu var.
  - Durum dili dört kelime: Ödenmedi · Yaklaşıyor · Tamam · Başlamadı.
  - Ekranda iki sekme var: Aidatlar ve Fiyat politikası.
- Öğretmen haftalık ve aylık grup ödemesi, gelir/gider, kârlılık.
- WhatsApp bildirimleri, ekran içi personel bildirimleri, yedekleme, kişi silme (audit'li).
- **Bağlayıcı:**
  - Öğretmen rolüne finansal tutar hiçbir ekranda açılmaz.
  - Para, takvim ve rıza değiştiren her işlem `audit_log`'a yazılır.
  - Arayüz yeni bir ödeme formu ya da ikinci bir tahsilat girişi açmaz.
- **Teknik:** Next.js App Router, Tailwind v4, TanStack Query. Yeni bağımlılık onaysız eklenmez. İkonlar `frontend/src/components/icons.tsx` içindeki el yazımı SVG setinden gelir. Fontlar repoda tutulur (`next/font/local`, latin + latin-ext).
- **Açık kararlar:**
  - Ürün ileride "Miredo" adını alacak.
  - Çok okullu (multi-tenant) yapı yalnızca ayrı bir dalda geliştiriliyor.
  - Bu kayıt bugünkü tek okul gerçeğini anlatır; ad değişikliği ve çok kiracılılık ayrıca onaylanmadan PRODUCT.md'ye girmez.

## Brand Commitments

- Ad: **Abdera Sanat Akademi** (Seferihisar). Logo `frontend/public` ve `site/logo.*` altında.
- Arayüz metni ve WhatsApp şablonları **yalnızca Türkçe**. Terimler `docs/01-glossary.md` ile eşleşir (aidat, telafi, veli, yoklama…).
- Dil sade ve gündelik: okul sahibinin ve öğretmenlerin kendi kelimeleri, muhasebe ya da yazılım jargonu değil. Borç açmak ile para almak arayüz metninde aynı cümlede birleştirilmez.

## Evidence on Hand

- Geliştirme ortamında gerçekçi altı aylık örnek veri var (`/api/dev/mock-data/seed`, `DevelopmentMockData.cs`). Bu veri gerçek öğrenci değildir, ekran görüntüsünde gerçek gibi sunulmaz.
- Elde referans müşteri, kullanıcı yorumu, basın ya da ölçülmüş metrik **yok**. Uydurulmaz.
- Karar geçmişi: `docs/10-decisions.md`. Ekran amaçları: `README.md`.

## Product Principles

1. **Ders arası bir dakika:** Öğretmenin yaptığı her iş telefonda, tek elle, birkaç dokunuşta bitmeli.
2. **Parada belirsizlik yok:** Tutarı sunucu hesaplar, istemci yalnızca gördüğünü teyit eder; emin olunamayan durumda sistem tahmin etmez, yöneticiye sorar.
3. **Bir iş, bir yol:** Aynı işin ikinci bir girişi açılmaz (tahsilat, öğretmen ödemesi). Tutarlılık yeni özellikten önce gelir.
4. **Okulun dili:** Ekranlar okulun kendi kelimelerini ve ritmini (kart, dönem, telafi, cumartesi kapanan hafta) kullanır.

## Accessibility & Inclusion

- Ayarlar > Yazı boyutu (küçük / standart / büyük) korunur. Ölçek rem tabanlı kalmalı, tipografi bu tercihe göre büyüyüp küçülebilmeli.
- Dokunmatik cihazda en az 44px dokunma hedefi. Telefonda alanlar en az 16px yazı ile kalır (iOS yakınlaştırma).
- `prefers-reduced-motion`, `prefers-contrast` ve klavye odak halkası desteklenir. Metin kontrastı WCAG AA hedefler.
