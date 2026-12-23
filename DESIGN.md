---
name: Abdera
description: Abdera Sanat Akademi'nin yönetici ve öğretmen paneli. Sıcak, sakin, telefonda ve masada aynı güvenle çalışan bir okul aracı.
colors:
  brand: "#d9662a"
  brand-strong: "#a84e1f"
  brand-pressed: "#8a3f18"
  brand-soft: "#fce4d0"
  paper: "#fdf3e7"
  ink: "#3a2a1f"
  surface: "#ffffff"
  surface-muted: "#fbeadb"
  line: "#f0ddc4"
  muted: "#74604f"
  success: "#3f9142"
  success-soft: "#e3f3df"
  success-strong: "#2f6f30"
  danger: "#c94f3f"
  danger-soft: "#fce2dc"
  danger-strong: "#a13c2f"
  warning: "#c98a1f"
  warning-soft: "#fbeed0"
  warning-strong: "#96660f"
  sidebar-from: "#e2793c"
  sidebar-mid: "#c15a4a"
  sidebar-to: "#7d3a56"
  today-tint: "#fdeee0"
typography:
  display:
    fontFamily: "Lora, Georgia, serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Figtree, Arial, Helvetica, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: "Figtree, Arial, Helvetica, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.45
  meta:
    fontFamily: "Figtree, Arial, Helvetica, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.4
  label:
    fontFamily: "Figtree, Arial, Helvetica, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 700
    letterSpacing: "0.06em"
rounded:
  badge: "0.375rem"
  segment: "0.6rem"
  control: "0.8rem"
  mark: "0.9rem"
  card: "1.1rem"
  pill: "9999px"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.25rem"
components:
  button-primary:
    backgroundColor: "{colors.brand-strong}"
    textColor: "{colors.surface}"
    typography: "{typography.meta}"
    rounded: "{rounded.control}"
    padding: "0 0.9rem"
    height: "2.5rem"
  button-primary-hover:
    backgroundColor: "{colors.brand-pressed}"
  button-quiet:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    typography: "{typography.meta}"
    rounded: "{rounded.control}"
    padding: "0 0.9rem"
    height: "2.5rem"
  button-quiet-hover:
    textColor: "{colors.brand}"
  icon-button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    size: "2.5rem"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0.45rem 0.75rem"
    height: "2.5rem"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    padding: "1rem"
  segmented:
    backgroundColor: "{colors.surface-muted}"
    textColor: "{colors.muted}"
    rounded: "{rounded.segment}"
  segmented-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.brand-strong}"
  badge-success:
    backgroundColor: "{colors.success-soft}"
    textColor: "{colors.success-strong}"
    rounded: "{rounded.pill}"
    padding: "0.125rem 0.5rem"
  nav-item-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.brand-strong}"
    rounded: "{rounded.control}"
---

# Design System: Abdera

## Overview

**Creative North Star: "Sıcak Atölye"**

Panel, küçük bir sanat okulunun çalışma masası gibi duruyor. Zemin krem kâğıt rengi, kartlar beyaz; okulun kimliği terrakotadan eriğe akan kenar çubuğunda yaşıyor. Çalışma alanı sakin ve yoğun. Renk dikkat çekmek için harcanmıyor: turuncu bir eylemi, bir seçimi ya da bugünü işaret ediyorsa orada. Okul sahibi aidatı, programı ve yoklamayı bir bakışta okuyabilmeli. Öğretmen ders arasında, telefonda, tek elle işini bitirebilmeli.

Biçim dili yumuşak ve dokunsal. Köşeler yuvarlak, gölgeler sıcak kahverengiden ve çok hafif. Basılan her şey biraz içeri çöküyor. Başlıklarda Lora serifi okulun el emeği tarafını taşıyor. Geri kalan her şey (etiket, veri, buton) tek bir sans olan Figtree ile yazılıyor. Panel bir sanat eseri değil, bir araç. Kimlik ayrıntılarda duruyor: renkli ders blokları, delikli aidat kartı, ritim tutan yükleyici.

**Key Characteristics:**
- Krem kâğıt zemin, beyaz kartlar, sıcak kahverengi mürekkep. Saf gri yok.
- Renk kimliği kenar çubuğunda; içerik alanında turuncu yalnızca eylem, seçim ve bugün için.
- Beş kademeli sabit tipografi ölçeği, rem tabanlı. Kullanıcının yazı boyutu tercihiyle büyür.
- Enstrüman başına sabit pastel ders rengi. Aynı enstrüman her ekranda aynı renkte.
- Yoğun masaüstü (2.5rem kontrol), dokunmatikte 44px hedef.

## Colors

Sıcak bir aile: krem, terrakota, erik ve kahverengi mürekkep. Durum renkleri de bu sıcaklığa göre seçilmiş.

### Primary
- **Terrakota** (brand): Odak halkası, bağlantı vurgusu, quiet butonun hover kenarı, yükleyici notaları, bugünün ince vurgusu. Beyaz yazının zemini olmaz (kontrast 3.6:1).
- **Pişmiş Toprak** (brand-strong): Birincil butonun zemini, aktif menü öğesinin ve seçili segmentin yazısı, select oku. Beyaz yazıyla 5.6:1.
- **Koyu Kil** (brand-pressed): Birincil butonun hover hali.
- **Şeftali Sütü** (brand-soft): Seçili satır, boş durum ikon kutusu, aktif istatistik zemini.

### Secondary
- **Kenar Çubuğu Gradyanı** (sidebar-from → sidebar-mid → sidebar-to, 160°): Yalnızca masaüstü kenar çubuğu. Okulun kimliğinin asıl taşındığı yüzey; üzerindeki metin beyaz ve beyazın saydam tonları.

### Neutral
- **Krem Kâğıt** (paper): Sayfa zemini.
- **Kahve Mürekkebi** (ink): Ana metin.
- **Beyaz Kart** (surface): Kartlar, alanlar, quiet butonlar.
- **Un Kreması** (surface-muted): Segment rayı, ikincil zemin, hover satırı.
- **Kâğıt Kenarı** (line): Bütün kenarlıklar ve ayırıcılar.
- **Toprak Gri** (muted): İkincil metin, etiketler, pasif ikonlar.
- **Bugün Tonu** (today-tint): Takvimde ve haftalık özette bugünün sütunu.

### Durum renkleri
Her durumun üç tonu var: `-soft` zemin, ana ton, `-strong` yazı. Rozetler soft zemin üstüne strong yazı ile çizilir.
- **Yaprak Yeşili** (success): Geldi, Tamam, Aktif.
- **Kiremit Kırmızısı** (danger): Gelmedi, Ödenmedi, silme.
- **Bal Sarısı** (warning): Mazeretli, Yaklaşıyor.

### Enstrüman tonları
`frontend/src/lib/lesson-colors.ts` tek merkezdir: piyano mavi, gitar amber, keman gül, bateri yeşil, resim lavanta, çello zeytin. Her ton açık zemin + koyu kenar + koyu yazı üçlüsüdür. Turuncu bu palete bilerek alınmaz, marka ve bugün vurgusuyla karışmasın diye.

### Named Rules
**The Eylem Turuncusu Rule.** İçerik alanında turuncu yalnızca bir eylemi, bir seçimi ya da bugünü işaret eder. Süs için, başlık için, pasif durum için kullanılmaz.

**The Sıfır Sakindir Rule.** Değeri sıfır olan bir sayaç durum rengi taşımaz. "₺0 alınacak" kırmızı değil, toprak gri yazılır. Renk yalnızca gerçekten dikkat isteyen bir şey olduğunda yanar.

**The Gri Yok Rule.** Nötrler her zaman sıcaktır (kahve, krem, kum). Soğuk gri ya da saf siyah kullanılmaz.

## Typography

**Display Font:** Lora (with Georgia, serif)
**Body Font:** Figtree (with Arial, Helvetica, sans-serif)
**Mono Font:** Geist Mono, yalnızca kod ve teknik değerler için

**Character:** Lora sayfa başlıklarında okulun sıcak, el yazısına yakın tarafını taşır. Figtree geniş, dostça ve küçük boyutta bile okunaklı bir sans; arayüzün geri kalanı onunla yazılır. Fontlar repoda değişken woff2 olarak durur, latin + latin-ext alt kümesiyle (ğ, ş, İ için şart).

### Hierarchy
- **Display** (Lora 700, 1.5rem, 1.2): Sayfa başlığı ("Öğrenciler", "Merhaba, Admin"). Sayfada bir tane.
- **Title** (Figtree 700, 1rem, 1.3): Kart ve bölüm başlığı.
- **Body** (Figtree 500, 0.875rem, 1.45): Liste satırları, form içeriği, açıklamalar.
- **Meta** (Figtree 500, 0.8125rem, 1.4, toprak gri): İkincil satır, tarih, sayaç açıklaması, form etiketi (700).
- **Label** (Figtree 700, 0.75rem, 0.06em, BÜYÜK HARF): Tablo başlıkları, filtre etiketleri, menü bölüm adları.

### Named Rules
**The Beş Kademe Rule.** Yeni metin bu beş kademeden birini kullanır. Serbest rem boyutu (.62rem, .68rem gibi) yazılmaz.

**The Rem Kalır Rule.** Bütün tipografi rem tabanlıdır. Ayarlar > Yazı boyutu kökü %90 / %100 / %112.5 yapar; px ile sabitlenen metin bu tercihi bozar.

## Layout

- **Kabuk:** ≥1024px'te solda sabit, daraltılabilir gradyan kenar çubuğu ve sağda içerik. Altında üst başlık çubuğu (logo, bildirim, menü) ve beş öğeli alt sekme çubuğu (Bugün, Takvim, Aidatlar, Öğrenciler, Daha Fazla).
- **İçerik:** Sayfa başlığı (display + meta açıklama, sağda eylemler), altında kartlar. Kartlar arası 0.75rem, kart iç dolgusu 1rem.
- **Bugün ekranı:** ≥1280px'te sağda 20rem "dikkat rayı"; daraltılınca 3.5rem'lik ikon rayına iner.
- **Tablolar:** Masaüstünde ızgara satırlar; telefonda her satır iki-üç satırlık bir listeye dönüşür.
- **Yoğunluk:** Masaüstünde kontroller 2.5rem. Dokunmatikte (`pointer: coarse`) 2.75rem. Telefonda alanlar en az 16px yazıyla çizilir (iOS yakınlaştırma).
- **Kırılımlar:** sm 640 · md 768 · lg 1024 (kenar çubuğu) · xl 1280 (dikkat rayı) · 90rem (asistan paneli sayfayı iter).

## Elevation & Depth

Hafif katmanlı bir sistem. Derinlik önce zemin tonlarıyla kurulur (krem kâğıt → beyaz kart → un kreması ray), gölge yalnızca bunu destekler. Gölgeler her zaman sıcak kahverengi tonludur, her zaman ofsetlidir ve yumuşaktır.

### Shadow Vocabulary
- **Kart** (`0 2px 4px rgba(120,70,30,.05), 0 14px 34px rgba(120,70,30,.08)`): Bütün kartlar ve açılır pencereler.
- **Aktif menü hapı** (`0 4px 14px rgba(0,0,0,.12)`): Kenar çubuğunda seçili öğe.
- **Pencere** (`0 24px 70px rgba(52,35,24,.28)`): Sürükle-bırak karar penceresi gibi öne çıkan diyaloglar; arkasında `rgba(42,28,20,.35)` örtü ve 2px bulanıklık.
- **Segment** (`shadow-sm`): Seçili segment düğmesi.

### Named Rules
**The Sıcak Gölge Rule.** Gölge kahverengi tonludur ve ofset taşır. Sıfır ofsetli renkli hale (glow) ya da sert blok gölge kullanılmaz.

**The Yüksek Kontrast Rule.** `prefers-contrast: more` açıksa kart gölgeleri kalkar, kenarlıklar koyulaşır.

## Shapes

Yumuşak, yuvarlak bir biçim dili, köşeler 12–18px bandında.
- Kontroller (alan, buton, ikon buton): 0.8rem.
- Kartlar: 1.1rem.
- Segment içi düğmeler: 0.6rem.
- Durum rozetleri ve filtre hapları: tam hap.
- Yoklama hafta rozetleri: 0.375rem kare.
- Kenarlıklar ince ve sıcaktır: kartta 1px, alanda 1.5px kâğıt kenarı.
- Bir kutunun tek kenarına renkli şerit çekilmez; durum zemin tonuyla, tam kenarlıkla ya da baştaki ikonla verilir.

## Components

### Buttons
Yumuşak ve dokunsal. Basınca %97.5'e çöker (120ms ease-out); renk geçişleri 160ms.
- **Shape:** 0.8rem köşe, 2.5rem yükseklik (dokunmatikte 2.75rem), yatay 0.9rem dolgu, 13px kalın yazı.
- **Primary:** Pişmiş toprak zemin, beyaz yazı. Hover'da koyu kil.
- **Quiet:** Beyaz zemin, kâğıt kenarı, toprak gri yazı. Hover'da kenar ve yazı terrakota.
- **Icon button:** 2.5rem kare, aynı iki ton. Ekranın sağ üstündeki "+" eylemi birincil tonda.
- **Focus:** 3px, %30 terrakota dış halka, 2px boşluk.
- **Disabled:** %50 opaklık, basma efekti yok.

### Chips / Badges
- **Durum rozeti:** Tam hap, soft zemin + strong yazı, 0.72rem kalın (Aktif, Tamam, Girilmedi…).
- **Enstrüman rozeti:** Enstrüman tonunun zemini, kenarı ve yazısı.
- **Filtre hapı:** Seçili filtre koyu mürekkep zemin + beyaz yazı + ✕; öneri hapı un kreması zemin.

### Cards / Containers
- **Corner Style:** 1.1rem.
- **Background:** Beyaz (%97 beyaz karışımı).
- **Shadow Strategy:** Kart gölgesi (yukarıda).
- **Border:** 1px kâğıt kenarı.
- **Internal Padding:** 1rem. Başlıklı panelde başlık çubuğu 2.75rem, alt çizgiyle ayrılır.
- İç içe kart açılmaz. Kartın içindeki gruplar ayırıcı çizgiyle ya da un kreması zeminle ayrılır.

### Inputs / Fields
- **Style:** 1.5px kâğıt kenarı, %90 beyaz zemin, 0.8rem köşe, 2.5rem yükseklik.
- **Hover:** Kenar kum tonuna (`#e0c39d`) koyulaşır.
- **Focus:** Kenar terrakota, 3px %14 terrakota halka, zemin tam beyaz.
- **Select:** Yerel görünüm kapalı, ok işareti pişmiş toprak renkli SVG; Safari ve Chrome'da aynı.
- **Label:** Alanın üstünde, meta boyutunda, 700, toprak gri.

### Segmented control
Birkaç seçenekten biri (Aktif / Pasif / Tümü, 7 gün / 30 gün). Un kreması ray, 1px kâğıt kenarı, 0.125rem iç boşluk. Seçili düğme beyaz zemin, pişmiş toprak yazı ve hafif gölge alır.

### Page tabs
Ekranın içeriğini değiştiren sekmeler (Özet / Gelirler / Giderler). Başlığın altında tam genişlikte, 1px kâğıt alt çizgi üzerinde düz metin; seçili olan pişmiş toprak yazı ve 2px terrakota alt çizgi. Telefonda ikonsuz. Kutulu Segmented yalnızca filtre ve kart içi seçim içindir; sayfa sekmesi olarak kullanılmaz.

### Liste satırı
Satır yalnızca istisnayı işaretler: "Pasif" rozeti ve "Kurs yok" görünür, "Aktif" yazılmaz.

### Navigation
- **Sıra:** Günlük (Bugün, Takvim, Öğrenciler, Aidatlar) · Finans · İletişim · Eğitim · Planlama · Sistem. İki madde aynı ikonu paylaşmaz.
- **Masaüstü kenar çubuğu:** 160° terrakota → erik gradyanı. Bölüm başlıkları %55 beyaz, 0.75rem kalın büyük harf, 0.12em aralık. Öğeler beyaz %85 yazı; hover beyaz %10 zemin. Aktif öğe beyaz hap, pişmiş toprak yazı ve gölge. Altta kullanıcı, bildirim zili ve çıkış.
- **Telefon:** Üstte logo + bildirim + menü; altta beş öğeli sekme çubuğu, aktif öğe terrakota.

### Delikli aidat kartı (imza bileşen)
Birebir öğrencinin 4 derslik dönemi. Dört numaralı delik ve sağda ₺ para yuvası. İşlenen ders yaprak yeşili dolu daire + beyaz onay; bekleyen delik kesikli kâğıt kenarı. Altında dört kelimelik durum rozeti (Ödenmedi · Yaklaşıyor · Tamam · Başlamadı).

### Ders bloğu (imza bileşen)
Takvim ve haftalık özetteki ders. Enstrüman tonunun zemini ve kenarı, öğrenci adı + saat, sağ altta soluk enstrüman silueti.

### Yükleyici
Tam sayfa yükleyici: ortada logo 1.2 saniyelik vuruşla ritim tutar; çevresinde dönen enstrüman rozetleri aynı vuruşa sırayla eşlik eder. Hareket azaltma açıkken dalga ve notalar gizlenir.

## Do's and Don'ts

### Do:
- **Do** renk, gölge ve boyut için `globals.css` token'larını kullan (`var(--brand-strong)`, `.app-card`, `.btn`, `.field`, `.text-meta`); sayfa içinde çıplak hex yazma.
- **Do** butonlar için `.btn-primary` / `.btn-quiet` / `.icon-btn` sınıflarını kullan; aynı butonun ikinci bir varyantını Tailwind zinciriyle kurma.
- **Do** ikonları `components/icons.tsx` setinden al; yeni ikon aynı stroke ağırlığıyla (1.6–1.75, 24 viewBox, `currentColor`) eklenir.
- **Do** dokunmatikte 44px dokunma hedefini koru; ikon butonların `aria-label`'ı ve `title`'ı olsun.
- **Do** hareketi 120–240ms'de tut ve yalnızca durum için kullan: basma, açılma, bildirim girişi. `prefers-reduced-motion` desteği şart.

### Don't:
- **Don't** içerik alanında turuncuyu süs, başlık ya da pasif durum için kullanma.
- **Don't** sıfır değerli bir sayaca durum rengi verme.
- **Don't** bir kutunun tek kenarına renkli şerit çekme; tam kenarlık, zemin tonu ya da baştaki ikon kullan.
- **Don't** sıfır ofsetli renkli hale ya da sert blok gölge kullanma.
- **Don't** Unicode karakteri ya da emojiyi ikon yerine kullanma (✓, ✕, ?); setteki SVG ikonları kullan.
- **Don't** zıplayan (bounce) animasyon kullanma; yazıyor göstergesi gibi döngüler opaklıkla nefes alır.
- **Don't** `next/font/google`'a dönme; fontlar repoda durur.
