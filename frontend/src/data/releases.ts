// Kullanıcıya gösterilen sürüm notları - her canlıya alış bir sürümdür (docs/10-decisions.md U1).
// abdera-deploy skill'i deploy'dan ÖNCE en üste yeni bir kayıt ekler; en üstteki kayıt canlıdaki
// sürümdür. Sıra dizideki konumdur (en yeni önce), sürüm metni karşılaştırılmaz.
//
// Sürüm: canlıya alış günü `YYYY.MM.DD`; aynı gün ikinci alış `YYYY.MM.DD.2`.
// Maddeler kullanıcının diliyle yazılır (commit mesajı değil): ekranda ne değişti, kime ne
// kazandırır. `audience: "admin"` maddesini öğretmen görmez. Kullanıcıya görünen değişiklik
// yoksa `items` boş kalır - sürüm yine kaydedilir ama "Yenilikler" penceresi açılmaz.

export type ReleaseAudience = "all" | "admin";

export interface ReleaseItem {
  audience: ReleaseAudience;
  text: string;
}

export interface Release {
  version: string;
  date: string;
  items: ReleaseItem[];
}

export const RELEASES: Release[] = [
  {
    version: "2027.01.01",
    date: "2027-01-01",
    items: [
      { audience: "admin", text: "Yeni Yıl özeti ekranı okulun ya da bir öğrencinin yılını Instagram'da paylaşılacak karelere çeviriyor: ders, saat, üst üste gelinen ders, çalışılan parçalar. Dört şablon ve beş renkten seçip indirebilirsin." },
      { audience: "admin", text: "Yıl özetinde \"Velilere aç\"a basınca her veli portalda yalnızca kendi çocuğunun özetini izler ve isterse kendisi paylaşır. Açmadan hiçbir veli görmez." },
      { audience: "admin", text: "Kayıtlar yılın ortasında başladığı için 2026 özetindeki ders ve saat sayıları tüm yıla göre tahmin ediliyor; karelerde küçük yazıyla belirtiliyor." },
    ],
  },
  {
    version: "2026.12.30",
    date: "2026-12-30",
    items: [
      { audience: "all", text: "Ders notu ve yorum yazarken kutu artık yazdıkça uzuyor; uzun metin alt satıra geçiyor ve yazdığının tamamını görüyorsun." },
    ],
  },
  {
    version: "2026.12.24.2",
    date: "2026-12-24",
    items: [
      { audience: "admin", text: "Yeni veliye giden karşılama mesajı artık Mesaj Merkezi'nde görünüyor: gönderildi mi, teslim edildi mi, okundu mu. Gitmediyse \"Yeniden dene\" ile gönderebilirsin. Önceden gönderilmiş olanlar da listeye eklendi." },
      { audience: "admin", text: "Derse geleceğini ya da gelemeyeceğini uygulamadan bildiren veliye o ders için ayrıca WhatsApp hatırlatması gitmiyor." },
      { audience: "admin", text: "Veli girişleri ekranında, uygulamaya girdiği hâlde \"Hiç girmedi\" görünen veliler düzeltildi." },
    ],
  },
  {
    version: "2026.12.24",
    date: "2026-12-24",
    items: [
      { audience: "admin", text: "Yeni eklenen velide WhatsApp bildirimleri artık açık başlıyor; ders ve aidat mesajları için kutuyu ayrıca işaretlemen gerekmiyor. İstemeyen veli için künyesinden kapatabilirsin." },
      { audience: "admin", text: "Bildirimi kapalı kalmış mevcut velilerinki de açıldı. \"Dur\" yazan ya da senin künyeden kapattığın veliye dokunulmadı." },
      { audience: "admin", text: "Dersleri takvimde olan bir öğrenciye veli eklediğinde ders hatırlatmaları kendiliğinden kuruluyor." },
    ],
  },
  {
    version: "2026.12.23.11",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Veliler artık portaldan ders iptali ve telafi saati isteyebiliyor. Sen onaylayana kadar takvim değişmiyor; talepler Bugün ekranında, zilde ve Talepler'de görünüyor." },
      { audience: "admin", text: "Her talepte, onaylarsan telafi hakkı doğup doğmayacağı yazıyor. 24 saat kuralı velinin talebi gönderdiği ana göre işliyor; reddederken veliye not yazabilirsin." },
    ],
  },
  {
    version: "2026.12.23.10",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Velinin telefon numarasını değiştirince bekleyen ders hatırlatmaları artık yeni numaraya gidiyor. Eski numarada kalmış olanlar da düzeltildi." },
      { audience: "admin", text: "Bir mesaj gönderilemezse diğer velilerin mesajları artık bundan etkilenmiyor; gönderilemeyen mesaj Mesaj Merkezi'nde nedeniyle görünüyor." },
    ],
  },
  {
    version: "2026.12.23.9",
    date: "2026-12-23",
    items: [
      { audience: "all", text: "Ayarlar sayfası yenilendi: her satır şu anki durumu gösteriyor, form yalnızca \"Değiştir\" deyince açılıyor." },
      { audience: "all", text: "WhatsApp ve e-posta bildirimlerini artık doğrudan Ayarlar'dan açıp kapatabilirsin." },
      { audience: "admin", text: "Ayarlar'da son yedeğin zamanı ve sıradaki enstrüman bakımı görünüyor; bakım listesi kendi sayfasında." },
    ],
  },
  {
    version: "2026.12.23.8",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Bugün ekranında hafta özetinin altında bugünün kalan dersleri var: saat, öğrenci, öğretmen ve velinin yanıtı. Derse dokununca takvimde açılıyor." },
      { audience: "all", text: "Gelişim ekranı yenilendi: güncel ödev ve hedef grafiğin yanında, öğrencinin eserleri ve dönem karnesi ders kayıtlarının yanında." },
      { audience: "all", text: "Yeni gelişim notu artık en son yapılan dersi seçili açıyor; \"yorum bekliyor\" hatırlatması seni doğrudan o derslere götürüyor." },
    ],
  },
  {
    version: "2026.12.23.7",
    date: "2026-12-23",
    items: [
      { audience: "all", text: "Menü sadeleşti: Bildirimlerim ve Hata bildir artık Ayarlar sayfasının başında. Ayarlar, menünün en altında." },
      { audience: "admin", text: "Yedekleme ve Excel ile aktar da aynı listeden, Ayarlar'dan açılıyor." },
    ],
  },
  {
    version: "2026.12.23.6",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Veliler artık Aidat ekranında birebir dersin delikli kartını senin gördüğün hâliyle görüyor: kaç ders işlendi, kaçıncı kart, ödeme durumu." },
    ],
  },
  {
    version: "2026.12.23.5",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Gelir ve gider'deki bekleyen aidat tutarı artık Aidatlar ekranındaki açık borçla aynı." },
      { audience: "admin", text: "Talepler listesinde her talebin hangi öğrenci, öğretmen ve ders saati için olduğu görünüyor." },
      { audience: "admin", text: "Menüde her gün kullandığın ekranlar ile Finans ve İletişim üste alındı; her maddenin ikonu artık farklı." },
      { audience: "admin", text: "Gelir ve gider, Mesaj Merkezi ve Aidatlar sekmeleri başlığın altında, altı çizgili duruyor; filtrelerle karışmıyor." },
      { audience: "all", text: "Öğrenci listesi sadeleşti: yalnızca pasif öğrenciler işaretleniyor, kursu olmayanlarda \"Kurs yok\" yazıyor." },
    ],
  },
  {
    version: "2026.12.23.4",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Ders günü hatırlatmasının saatini hafta içi ve hafta sonu için ayrı seçebilirsin: hafta içi 09:00-12:00, hafta sonu 08:00 veya 09:00 (Mesaj Merkezi > Otomasyon)." },
      { audience: "admin", text: "\"Dersten önce\" hatırlatması artık 1, 2, 3 veya 4 saat önce gidebilir." },
    ],
  },
  {
    version: "2026.12.23.3",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Mesaj Merkezi > Otomasyon sadeleşti: yalnızca hatırlatmanın ne zaman gideceğini seçiyorsun. Hatırlatma gitmesin istersen iki kutuyu da boş bırakıp kaydet." },
    ],
  },
  {
    version: "2026.12.23.2",
    date: "2026-12-23",
    items: [
      { audience: "admin", text: "Ders hatırlatması artık gün içinde seçtiğin saatte de gidebilir: Mesaj Merkezi > Otomasyon'da \"Ders günü\"nü işaretle, saati seç (örneğin 12:00). \"Dersten önce\" de açıksa ikinci mesaj yalnızca veli yanıt vermediyse gider." },
      { audience: "admin", text: "Telafi dersi planladığında veliye o ders için de hatırlatma gider." },
    ],
  },
  {
    version: "2026.12.23",
    date: "2026-12-23",
    items: [
      { audience: "all", text: "Velinin yakınlık derecesini (anne, baba, abi…) artık sonradan değiştirebilirsin: öğrenciyi aç, velinin yanındaki üç noktadan \"Veliyi düzenle\"yi seç. Kardeşi varsa onun kaydındaki yakınlık değişmez." },
    ],
  },
  {
    version: "2026.12.22",
    date: "2026-12-22",
    items: [
      { audience: "all", text: "İptal edilen dersi artık geri koyabilirsin: takvimin başlığındaki \"iptal\" sayısına dokun, dersin yanındaki \"Geri koy\"u seç. Ders kendi gününe döner, istersen aynı gün başka bir saate alırsın; iptalden doğan telafi hakkı da geri alınır." },
      { audience: "all", text: "Asistana iptal edilen dersi geri koymasını da söyleyebilirsin; dersi önce sana gösterir, onaylamadan bir şey değiştirmez." },
    ],
  },
  {
    version: "2026.12.17",
    date: "2026-12-17",
    items: [],
  },
  {
    version: "2026.12.16.4",
    date: "2026-12-16",
    items: [],
  },
  {
    version: "2026.12.16.3",
    date: "2026-12-16",
    items: [
      { audience: "all", text: "Kütüphane bölümü kaldırıldı: menüde artık Kütüphane sekmesi, Gelişim ekranında da eser önerileri listesi yok." },
    ],
  },
  {
    version: "2026.12.16.2",
    date: "2026-12-16",
    items: [
      { audience: "admin", text: "Velinin adından ve soyadından oluşan kolay tahmin edilen şifre artık geçmiyor. Veli, okulun verdiği şifreyle, kendi belirlediği şifreyle ya da WhatsApp'tan aldığı kodla giriyor." },
      { audience: "admin", text: "Veli girişleri ekranında şifresi olmayan velileri \"Şifresi yok\" ile süzebilir, satırdaki \"Şifre ver\" ile 6 haneli şifre verip WhatsApp'tan iletebilirsiniz. Dar pencerede sağdaki düğmeler de artık kesilmiyor." },
    ],
  },
  {
    version: "2026.12.16",
    date: "2026-12-16",
    items: [
      { audience: "all", text: "Telafi planlarken artık yalnızca hakkın doğduğu kurs çıkıyor: piyano dersinden doğan hak piyano dersine kullanılıyor. Öğrenci o kursu bıraktıysa devam ettiği başka kurs seçilebiliyor." },
      { audience: "all", text: "\"İptal et\"e art arda dokunmak artık öğrenciye birden fazla telafi hakkı açmıyor. Başka saate taşınmış bir dersin eski kaydında da iptal ya da yoklama yapılamıyor." },
      { audience: "admin", text: "Bir ödemeyi geri aldığınızda öğrencinin kartı hemen düzeliyor: henüz başlamamış dönem borç gibi kalmıyor, aynı derslere iki borç yazılmıyor. Yoklama düzeltilince geri alınan dönem de yeniden tahsil edilebiliyor." },
      { audience: "admin", text: "%100 indirimli öğrenci artık \"Gecikti\" görünmüyor. İndirimi kaldırdığınızda yalnızca son dönem ücretli oluyor, geçmiş ücretsiz dönemler borca dönmüyor." },
      { audience: "admin", text: "Gelecek ay başlayacak grup öğrencisine bu ayın aidatı açılmıyor. Üzerinde ödeme olan aidat, ödeme geri alınmadan iptal edilemiyor." },
      { audience: "admin", text: "Veli ekranında kısmi ödemeden kalan tutar kuruşuna kadar, telafi hakkının son günü de doğru görünüyor. WhatsApp'tan aidatını soran veliye giden borç, sizin Aidatlar ekranınızdakiyle aynı." },
    ],
  },
  {
    version: "2026.12.15",
    date: "2026-12-15",
    items: [
      { audience: "admin", text: "Veli ekranındaki aidat artık sizin Aidatlar ekranınızdaki kartla aynı: kartta borç yoksa veli de borç görmüyor. Daha önce karta sayılmayan eski bir ayın aidatı veliye \"Gecikti\" diye görünebiliyordu." },
      { audience: "admin", text: "Veliye giden aidat hatırlatması artık yalnızca tek bir dönemi değil, ödenmemiş tüm dönemleri ve toplam borcu yazıyor; aynı öğrenci için iki hatırlatma üst üste gitmiyor." },
    ],
  },
  {
    version: "2026.12.14.3",
    date: "2026-12-14",
    items: [
      { audience: "all", text: "Yanlış gün, saat ya da öğrenciye açılan telafi dersini artık geri alabilirsin: takvimde telafi dersine dokun, \"Telafiyi geri al\" de. Ders takvimden kalkar, kullandığı telafi hakkı öğrenciye geri döner ve doğru saate yeniden planlanabilir." },
    ],
  },
  {
    version: "2026.12.14.2",
    date: "2026-12-14",
    items: [
      { audience: "admin", text: "Veli girişleri ekranında artık hangi velinin portalı ve uygulamayı kullandığını görüyorsunuz: ilk kez giren veli \"Aktif\" olur, yanında en son ne zaman görüldüğü yazar. 30 gündür girmeyen ve hiç girmemiş veliler ayrı sayılır." },
      { audience: "admin", text: "Üstteki özet kutularına dokunarak listeyi Aktif, Hiç girmedi ya da 30+ gündür girmedi velilere süzebilirsiniz. Hiç girmemiş velinin satırındaki \"Bilgileri gönder\" giriş bilgilerini WhatsApp'tan iletmeye hazır açar." },
    ],
  },
  {
    version: "2026.12.14",
    date: "2026-12-14",
    items: [
      { audience: "admin", text: "Şifresini birkaç kez yanlış yazan veli artık WhatsApp koduyla yine girebiliyor; önceden \"çok fazla deneme\" uyarısı kodla girişi de engelliyordu." },
    ],
  },
  {
    version: "2026.12.12.2",
    date: "2026-12-12",
    items: [
      { audience: "admin", text: "Şifresini unutan veli WhatsApp koduyla girdikten sonra eski şifresini bilmeden kendi şifresini belirliyor; bir sonraki girişte o şifreyle giriyor. Sizden şifre istemesine gerek kalmıyor." },
    ],
  },
  {
    version: "2026.12.12",
    date: "2026-12-12",
    items: [
      { audience: "admin", text: "Şifresini bilmeyen veli artık giriş ekranında \"WhatsApp ile kod al\" diyerek telefonuna gelen 6 haneli kodla girebiliyor; sizden yeni şifre istemesine gerek kalmıyor. Kod, WhatsApp bildirimlerini kapatmış veliye de gidiyor." },
    ],
  },
  {
    version: "2026.12.10.2",
    date: "2026-12-10",
    items: [
      { audience: "all", text: "Gelişim günlüğünün en üstünde artık öğrencinin gelişim çizgisi var: iyi geçen dersler çizgiyi yükseltir, eksik geçenler indirir, takdir eşiği yatay bir çizgiyle görünür. Yanında puan, takdire kaç ders kaldığı ve son derslerin özeti duruyor." },
      { audience: "all", text: "Ders notu yazarken \"Bu ders nasıldı?\" sorusuna Zayıf'tan Çok iyi'ye bir derece seçebilirsin; çizgi bu dereceyle hareket eder." },
      { audience: "all", text: "Yapay zekâ yorumları artık 4 haftalık dönemler halinde, her dönem kendi kartında; eski dönemlerin yorumları kaybolmuyor, yan yana kaydırarak bakabilirsin." },
    ],
  },
  {
    version: "2026.12.10",
    date: "2026-12-10",
    items: [
      { audience: "admin", text: "Kardeş indirimi artık %4 ve indirimli aidat en yakın 50 TL'ye yuvarlanıyor: 6.000 TL'lik aidat 5.750 TL. Ödenmemiş kardeş aidatları yeni tutara geçti, ödenmiş olanlar değişmedi." },
      { audience: "all", text: "Öğretmen WhatsApp'taki yoklama sorusunda Geldi'ye bastıktan sonraki 1 saat içinde öğrenci hakkında yazdığı mesaj, o dersin notu olarak kaydediliyor." },
      { audience: "all", text: "Bir derse Geldi girerken öğrenci hakkında kısa bir yorum yazmak artık zorunlu; yorum yazılmadan Geldi kaydedilmiyor." },
    ],
  },
  {
    version: "2026.12.09.2",
    date: "2026-12-09",
    items: [
      { audience: "admin", text: "Gönderim kayıtları artık sade bir tablo: başlığa dokununca zamana, türe, alıcıya ya da duruma göre sıralanır, üstteki etiketlerle tek bir mesaj türünü süzersin." },
      { audience: "admin", text: "Öğretmene ve yöneticiye giden mesajlarda telefon numarası yerine kişinin adı, boş çizgi yerine dersin öğrencisi ve enstrümanı görünüyor." },
      { audience: "admin", text: "Şablonlar artık bir pencerede açılıyor ve kaydırarak birinden ötekine geçiyorsun; bir mesajın türüne dokununca o şablon açılır." },
    ],
  },
  {
    version: "2026.12.09",
    date: "2026-12-09",
    items: [
      { audience: "admin", text: "Mesaj Merkezi'nin Gönderim kayıtları artık son gönderilen mesajlarla açılıyor, günlere ayrılmış ve en yenisi üstte; sıradaki, sorunlu ve iptal edilen mesajlar ayrı sekmelerde." },
      { audience: "admin", text: "Sırada sekmesi bekleyen mesajların neden çok olduğunu anlatıyor: her dersin hatırlatması ders takvime eklenince sıraya girer ve dersten önce gider. Gönderilemeyen ya da vakti geçip çıkmayan mesajlar Sorunlu sekmesinde toplanıyor." },
      { audience: "admin", text: "Mesaj Merkezi'ne Şablonlar sekmesi geldi: velinin ve öğretmenin telefonunda hangi mesajı nasıl göreceğini dolu haliyle görür, istersen seçtiğin numaraya deneme mesajı atarsın." },
    ],
  },
  {
    version: "2026.12.08.3",
    date: "2026-12-08",
    items: [
      { audience: "admin", text: "Ders yoklaması sorusu WhatsApp'tan yalnızca dersin öğretmenine gidiyor; yöneticiye her ders için ayrı yoklama mesajı gelmiyor." },
      { audience: "all", text: "Yoklama mesajına düğme yerine \"Geldi\" yazarsan Abdera sana düğmeye basman gerektiğini söylüyor; yazılı yanıt yoklamaya işlenmez." },
    ],
  },
  {
    version: "2026.12.08.2",
    date: "2026-12-08",
    items: [
      { audience: "admin", text: "Mesaj Merkezi'nde gelecek yıla kurulmuş hatırlatmaların tarihinde yıl da yazıyor; ileri tarihli bir ders hatırlatması artık geçmiş bir gün gibi görünmüyor." },
    ],
  },
  {
    version: "2026.12.08",
    date: "2026-12-08",
    items: [
      { audience: "admin", text: "Aidat kartındaki WhatsApp düğmesi artık önce veliye gidecek mesajın önizlemesini açıyor; mesajı ve alıcıyı görüp \"WhatsApp ile gönder\" deyince gidiyor." },
      { audience: "admin", text: "Mesaj Merkezi'nde aidat hatırlatmalarının hangi öğrenci için olduğu ve mesajın veliye teslim edilip edilmediği (iletildi, teslim edildi, okundu, teslim edilemedi) görünüyor." },
    ],
  },
  {
    version: "2026.12.07",
    date: "2026-12-07",
    items: [
      { audience: "admin", text: "Aidatlar'da ödenmemiş aidatı olan her kartta WhatsApp düğmesi var: tek dokunuşla veliye aidat hatırlatması gönderilir, sessiz saatteyse sabah gider." },
    ],
  },
  {
    version: "2026.12.04",
    date: "2026-12-04",
    items: [
      { audience: "all", text: "Menünün Sistem bölümünde yeni Bildirimlerim sayfası: ders saati değişince, yoklama girilmeyince ve veli yanıt verince WhatsApp'tan haber alıp almayacağını kendin seçersin." },
      { audience: "all", text: "Biten dersin yoklaması girilmemişse öğretmene WhatsApp'tan soru gelir; mesajdaki Geldi ya da Gelmedi düğmesine basınca yoklama Abdera'ya işlenir." },
      { audience: "admin", text: "Yöneticiler WhatsApp numaralarını Bildirimlerim sayfasından girer; ders değişiklikleri varsayılan olarak onlara da gider." },
    ],
  },
  {
    version: "2026.11.29.4",
    date: "2026-11-29",
    items: [],
  },
  {
    version: "2026.11.29.3",
    date: "2026-11-29",
    items: [
      { audience: "all", text: "Öğrenciler listesindeki \"Son 4 hafta\" rozetlerinde yoklaması girilmemiş haftalar artık soru işareti yerine boş kutu olarak görünüyor; liste daha sakin okunuyor." },
      { audience: "admin", text: "Aidatlar'daki özet kutularında sıfır olan sayılar artık kırmızı değil gri; telefonda branş ve öğretmen filtreleri tek satırda duruyor." },
      { audience: "admin", text: "Mesaj Merkezi artık WhatsApp simgesiyle gösteriliyor; personel bildirimlerinin zilinden ayırt edilebiliyor." },
    ],
  },
  {
    version: "2026.11.29.2",
    date: "2026-11-29",
    items: [],
  },
  {
    version: "2026.11.29",
    date: "2026-11-29",
    items: [
      { audience: "admin", text: "Okulun tanıtım sitesi abderasanat.com yenilendi: kurslar, eğitmenler, ücretler, galeri ve iletişim sayfaları eklendi; deneme dersi talepleri WhatsApp'tan gelir." },
    ],
  },
  {
    version: "2026.11.28",
    date: "2026-11-28",
    items: [
      { audience: "all", text: "Haftada 2 ders isteyen öğrenciye aynı kurs için ikinci bir ders günü ekleyebilirsin: öğrenci künyesinde kursun altındaki \"+ İkinci gün\" ile. İki günün de saati ayrı ayrı değiştirilebilir; bir kursta en fazla 2 gün olur." },
      { audience: "admin", text: "Haftada 2 ders alan öğrencinin iki günü aynı 4 derslik kartı doldurur; kart yaklaşık iki haftada dolduğu için ayda yaklaşık iki dönem aidatı açılır." },
    ],
  },
  {
    version: "2026.11.24.2",
    date: "2026-11-24",
    items: [
      { audience: "all", text: "Yeni bir haftalık ders tanımladığın anda takvimde bir yıl ileriye kadar görünür; takvim her gün kendiliğinden bir gün daha ileri yazılır, ders sen bitirene kadar hiç kesilmez." },
    ],
  },
  {
    version: "2026.11.24",
    date: "2026-11-24",
    items: [
      { audience: "all", text: "Haftalık ders programı artık takvimde okul yılı sonuna (Haziran) kadar görünüyor ve her gün kendiliğinden ileri taşınıyor. Birkaç hafta sonra boşalan günler (özellikle Perşembe ve Cumartesi) yeniden dolu. Taşıdığın veya iptal ettiğin derslere dokunulmadı." },
    ],
  },
  {
    version: "2026.11.22",
    date: "2026-11-22",
    items: [],
  },
  {
    version: "2026.11.18",
    date: "2026-11-18",
    items: [
      { audience: "all", text: "Takvimde grup dersine dokununca açılan pencereden o günkü dersi tek seferde iptal edebilirsin: \"Grup dersini iptal et + telafi\" ya da \"Telafisiz iptal\". Gruptaki herkesin o saatteki dersi iptal olur, sonraki haftalar değişmez." },
    ],
  },
  {
    version: "2026.11.13.3",
    date: "2026-11-13",
    items: [],
  },
  {
    version: "2026.11.13.2",
    date: "2026-11-13",
    items: [],
  },
  {
    version: "2026.11.13",
    date: "2026-11-13",
    items: [],
  },
  {
    version: "2026.11.08",
    date: "2026-11-08",
    items: [
      { audience: "admin", text: "Gelir ve gider ekranının Özet sekmesi artık aylarla açılıyor: her ay bir kartta gelir, gider ve net sonuç. Bir aya dokununca o ayın gelirini ders türüne, giderini kategoriye göre görürsün." },
    ],
  },
  {
    version: "2026.11.06",
    date: "2026-11-06",
    items: [
      { audience: "admin", text: "Gelir ve gider ekranı birebir derslerin 4 derslik dönem ödemelerini de sayıyor: her ödeme alındığı ayın gelirine yazılır. Önceden bu ödemeler hiçbir ayda görünmüyordu." },
      { audience: "admin", text: "Gelir ve gider ekranında yeni \"Hareketler\" sekmesi: alınan her ödeme, tutar ve tarih düzeltmesi girildiği saatle, kimin girdiğiyle ve hangi ayın gelirine yazıldığıyla listelenir." },
    ],
  },
  {
    version: "2026.11.05.2",
    date: "2026-11-05",
    items: [
      { audience: "all", text: "Takvimde dersi açtığında velinin \"geliyor\" yanıtı da öğrencinin adının yanında yeşil \"Geliyor\" etiketiyle görünür; üç yanıtın üçünü de tek bakışta görürsün." },
    ],
  },
  {
    version: "2026.11.05",
    date: "2026-11-05",
    items: [
      { audience: "all", text: "Veli WhatsApp'tan \"gelemiyorum\" ya da \"gecikeceğim\" dediyse takvimde dersi açtığında öğrencinin adının yanında \"Gelemiyor\" ya da \"Gecikecek\" yazar; aynı saatteki dersler listesinde de görünür." },
      { audience: "admin", text: "Öğretmen künyesine WhatsApp numarası ekleyebilirsin. Numarası girilen öğretmene, veli \"gelemiyor\" ya da \"gecikecek\" dediğinde WhatsApp mesajı da gider." },
    ],
  },
  {
    version: "2026.11.02",
    date: "2026-11-02",
    items: [
      { audience: "admin", text: "Asistan bilgisayarda artık sayfanın yanında açılır: ekranı kapatmadan takvime ya da öğrenci listesine bakarak sohbet edebilirsin. Geniş ekranda sayfa panele yer açar, gittiğin ekran panelin altında kalmaz." },
      { audience: "admin", text: "Asistanın açılış ekranı sadeleşti: bulunduğun ekrana uygun üç iş önerir, diğerleri \"Tüm yapabileceklerim\" altındadır." },
    ],
  },
  {
    version: "2026.11.01",
    date: "2026-11-01",
    items: [
      { audience: "all", text: "Gelişim ekranındaki yapay zekâ yorumu açıldı. Öğretmen notlarından öğrencinin dönem boyunca nasıl ilerlediğini, güçlü yanını, üzerinde durulacak konuyu ve önümüzdeki dönem için bir odak önerisini kısaca anlatır." },
      { audience: "admin", text: "Bildirimler listesi mesaj türüne ve veliye göre gruplanır; aynı veliye giden mesajları bir arada görürsün." },
    ],
  },
  {
    version: "2026.10.31.2",
    date: "2026-10-31",
    items: [
      { audience: "admin", text: "Ayarlar → Excel ile aktar ekranından tüm veriyi tek Excel dosyasına indirebilirsin: öğrenciler, veliler, öğretmenler, aidatlar, tahsilatlar, dersler ve giderler. Dosya arka planda hazırlanır, bitince kendiliğinden iner; son üç dosya listede kalır." },
      { audience: "admin", text: "İndirdiğin dosyanın Öğrenciler ve Ödemeler sayfaları içe aktarma şablonlarıyla aynıdır; dosyayı olduğu gibi içe aktarmaya verebilirsin. Pasif öğrenciler ve bitmiş kurslar da öyle aktarılır, bitmiş kursa yeni aidat açılmaz." },
    ],
  },
  {
    version: "2026.10.31",
    date: "2026-10-31",
    items: [
      { audience: "admin", text: "Aidatlar'da öğrencinin kartını açıp yanlış girilmiş yoklamayı düzeltebilirsin: Gelmedi ya da Mazeretli yazısına veya dolu deliğe dokun, doğrusunu seç. Kart ve aidat kendiliğinden yeniden sayılır, alınmış ödemeler korunur." },
    ],
  },
  {
    version: "2026.10.30.2",
    date: "2026-10-30",
    items: [
      { audience: "all", text: "Bir öğrenciyi pasife alırken artık onay penceresi çıkar ve kaç dersin kalkacağını gösterir. Onaylayınca öğrencinin kursları biter, gelecekteki dersleri takvimden ve öğretmenin programından kalkar, o saatler boşalır." },
      { audience: "admin", text: "Daha önce pasife alınmış öğrencilerin takvimde kalan ders programları da temizlendi; tuttukları saatlere başka öğrenci koyabilirsin." },
      { audience: "all", text: "Geçmiş dersler, yoklamalar, aidat ve ödemeler olduğu gibi kalır. Öğrenciyi yeniden aktif edersen dersler kendiliğinden geri gelmez; kurs ve ders programı yeniden girilir." },
    ],
  },
  {
    version: "2026.10.30",
    date: "2026-10-30",
    items: [
      { audience: "admin", text: "Aidat hatırlatması gönderilemediğinde artık nedenini açıkça görürsün: velinin WhatsApp izni kapalı, öğrenciye bağlı veli yok ya da hatırlatma zaten sırada." },
      { audience: "admin", text: "Daha önce hatırlatma gönderilmiş ya da gönderimi başarısız olmuş bir aidat için Hatırlat düğmesiyle yeniden mesaj gönderebilirsin." },
    ],
  },
  {
    version: "2026.10.29.3",
    date: "2026-10-29",
    items: [
      { audience: "all", text: "Yeni Ses Defteri: \"Bugün\" ekranındaki ders kartında Kayıt düğmesiyle öğrencinin çalışından 60 saniyeye kadar kısa bir kayıt alabilirsin. Kayıtlar Gelişim ekranında dinlenir; yıldızladığın kayıt kalıcı olarak saklanır." },
      { audience: "all", text: "Bir kaydı \"Veliye göster\" ile işaretlersen veli portalındaki Gelişim sekmesinde dinlenebilir; işaretlemediğin kayıtları yalnızca okul ekibi görür." },
      { audience: "admin", text: "Kayıt alınabilmesi için velinin izni gerekir: veli portaldan, sen Gelişim ekranındaki Ses Defteri bölümünden açabilirsin. İzin kapatılırsa o öğrencinin kayıtları silinir. Yedekler sayfasında seslerin kapladığı alanı görebilirsin." },
    ],
  },
  {
    version: "2026.10.29.2",
    date: "2026-10-29",
    items: [],
  },
  {
    version: "2026.10.29",
    date: "2026-10-29",
    items: [],
  },
  {
    version: "2026.10.28.2",
    date: "2026-10-28",
    items: [
      { audience: "admin", text: "Ayarlar'da yeni \"Excel'den içe aktar\" ekranı: öğrencileri, velilerini ve kurs kayıtlarını, ayrıca geçmiş ödemeleri bir Excel dosyasından toplu olarak alabilirsin. Boş şablonu indirip doldur; yüklediğinde önce bir önizleme görürsün, onaylamadan hiçbir şey kaydedilmez." },
      { audience: "admin", text: "Sistemde zaten olan öğrenci ya da ödenmiş ay atlanır, üzerine yazılmaz; hatalı satırlar nedeniyle listelenir. Kayıtlı bir veli telefonu yazılırsa öğrenci o veliye kardeş olarak bağlanır." },
    ],
  },
  {
    version: "2026.10.28",
    date: "2026-10-28",
    items: [
      { audience: "admin", text: "Veli portalı telefona göre yenilendi: daha büyük yazılar ve düğmeler, ekranın altında sabit menü. Veli açar açmaz sıradaki dersi görür ve tek dokunuşla \"Geliyorum / Geç kalacağım / Gelemiyorum\" der." },
      { audience: "admin", text: "Veli Aidat ekranında ödenecek tutarı ve son ödeme gününü en üstte görür, IBAN'ı tek dokunuşla kopyalar. Takvim artık önümüzdeki iki ayın derslerini tek listede gösterir; birden fazla çocuğu olan veli çocuklar arasında üstteki isimlerden geçer." },
      { audience: "admin", text: "Veli portalında birebir dersin dönem aidatı artık \"3. dönem · 4 ders\" diye doğru yazıyor; saati taşınan dersin eski saati \"Taşındı\" olarak görünüyor, sıradaki ders sanılmıyor." },
    ],
  },
  {
    version: "2026.10.27.2",
    date: "2026-10-27",
    items: [
      { audience: "admin", text: "Asistanı ilk açtığında kısa bir tanıtım seni karşılar: nasıl soru sorulur, öğrenci nasıl seçilir, değişiklik nasıl onaylanır; her adımı küçük bir canlandırmayla gösterir. Sondaki örneklere dokunup hemen deneyebilirsin, başlıktaki \"?\" ile tanıtımı yeniden açarsın." },
    ],
  },
  {
    version: "2026.10.27",
    date: "2026-10-27",
    items: [
      { audience: "admin", text: "Abdera Asistanı beta olarak açıldı: sol menüdeki Asistan düğmesinden ya da ⌘K ile aç ve günlük dilde yaz. \"Deniz nasıl gidiyor?\", \"Aidat günü gelenleri listele\", \"Arslan'ın dersleri ne zaman?\" gibi sorulara cevap verir, gerekirse ilgili kartı açar." },
      { audience: "admin", text: "Asistan ders saatini değiştirir ve telafi dersi açar: önce öğretmenin boş olup olmadığına bakar, uygun saat önerir, senin onayınla takvimdeki işlemin aynısını yapar. Ödeme almaz; \"Ödeme al\" Aidatlar'daki pencereyi açar." },
      { audience: "admin", text: "Öğrenci satırındaki ⋯ menüsünde yeni kısayollar: Gelişimi özetle, Ders saatini değiştir, Telafi planla, Aidat durumu." },
      { audience: "admin", text: "Asistanda öğrencinin adını yazmaya başla ya da @ yaz: öğrenci listesi açılır, Tab ile seçersin. Seçtiğin öğrenci, aynı soyadlı başka biriyle karışmaz." },
      { audience: "admin", text: "Ders ve telafi kartları neyi denetlediğini gösterir (öğretmen müsait, çakışma yok, tatil değil). Telafi için gün ve saat söylersen kart önce o saate bakar; her hafta taşımada o hafta ders düşecekse uyarır." },
    ],
  },
  {
    version: "2026.10.23.9",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Aidatlar tek ekran oldu: her öğrenci 4 delikli bir kart, sonunda ödeme yuvası. Ödemesi gerekenler en üstte, \"Ödeme al\" yalnızca onlarda." },
      { audience: "admin", text: "Karta dokununca öğrencinin tüm kartları ders ve ödeme tarihleriyle açılır. Tarihe dokunup düzeltebilir, boş deliğe geçmiş ders ekleyebilirsin." },
      { audience: "admin", text: "İndirimli ya da peşin ödeme için kartın içindeki \"Ayrıntılı ödeme\"yi kullan. Grup dersleri sayfanın altında aylık listede." },
    ],
  },
  {
    version: "2026.10.23.8",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "\"Ödeme al\" Liste'de ve Kartlar'da aynı: tarih ve tutar soran sade pencere." },
      { audience: "admin", text: "Kartlar'da isimlerin altında bu dönemin 4 dersi kutucuk olarak görünür. Çizelge görünümü şimdilik kapalı." },
    ],
  },
  {
    version: "2026.10.23.7",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Aidatlar artık Kartlar görünümüyle açılıyor; öğrenci listesi ve kart sayfanın tamamını kullanıyor, süzgeçler tek satırda." },
      { audience: "admin", text: "\"Tahsil et\" kartın üstünde hep görünür; borcu olmayan öğrencide sıradaki dönemi peşin alır." },
    ],
  },
  {
    version: "2026.10.23.6",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Kartta \"Tahsil et\" artık sade bir pencere açıyor: tarih ve tutar. Tutar kendiliğinden dolar, istersen değiştirirsin; daha az alırsan kalanı borç olarak kalır." },
      { audience: "admin", text: "Her 4 ders bir ödeme: alınmış ödeme kartın ilk dönemini karşılar. Ekimi ödenmiş, eylülü açık öğrencide 1. dönem \"Ödendi\" görünür; dönem başlamadan \"Gecikti\" yazmaz." },
      { audience: "admin", text: "Kartta tarihler artık kesilmeden tam görünür." },
    ],
  },
  {
    version: "2026.10.23.5",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Aidatlar → Kartlar: solda öğrenci listesi, sağda seçtiğin öğrencinin kartı. Listeden öğrenci değiştirdikçe kart yerinde değişir." },
      { audience: "admin", text: "Kartta tüm tarihler aynı biçimde yazılıyor; boş satıra tıklayınca tarih seçebilirsin. Dönem başlıkları hizalı." },
    ],
  },
  {
    version: "2026.10.23.4",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Yoklama kartları Aidatlar ekranına taşındı: Aidatlar'da artık Liste, Çizelge ve Kartlar görünümü var. Ödemeyi, ödeme tarihini ve 4'lü dönemleri tek yerden takip edersin; arama kutusu kartları da süzer." },
      { audience: "admin", text: "Yoklama ekranında yalnızca ders dökümü kaldı." },
    ],
  },
  {
    version: "2026.10.23.3",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Yoklama kartında her 4 ders bir ödeme: kart başladıktan sonra alınan aylık aidatlar sırayla 1., 2. dönemi karşılar. Eylülü ödenmiş öğrencide 1. dönem artık \"Ödendi\" görünür, aynı derslere ikinci borç yazılmaz." },
      { audience: "admin", text: "Karttaki \"Tahsil et\" dönemin gerçek aidatını açar (ör. Ekim 2026 aidatı); aynı dönem için yeni bir borç açılmaz." },
      { audience: "admin", text: "Kartta her dönemin yanında derslerin tarih aralığı (17.09 – 15.10) ve onu karşılayan aidat yazar." },
    ],
  },
  {
    version: "2026.10.23.2",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Yoklama kartı artık tam ekran açılıyor: öğrencinin tüm dönemleri kâğıttaki gibi 4'erli bloklar halinde, yan yana sütunlarda görünür." },
      { audience: "admin", text: "Her bloğun sağında ödeme tarihi var: Aidatlar ekranından tahsilat alındığı an o dönemin yanına tarih kendiliğinden düşer. Ödenmemiş dönemde boş kalır." },
      { audience: "admin", text: "Karta artık yalnızca \"Geldi\" işaretlenen dersler yazılıyor. Mazeretli ders satır doldurmaz, telafi hakkı doğurur; telafi dersi yapılıp Geldi denince karta o yazılır." },
    ],
  },
  {
    version: "2026.10.23",
    date: "2026-10-23",
    items: [
      { audience: "admin", text: "Yoklama kartında ilk giriş günü artık ayrıca seçilmiyor: karta yazdığın ilk tarih kartın başlangıcı olur. Geçmiş dersleri geçen ayın 1'ine kadar geriye dönük yazabilirsin." },
      { audience: "admin", text: "Sistemde yoklaması olan bir dersin tarihini ilk satıra yazarsan kart o dersten başlar; o gün için ayrı satır açılmaz. 4 ders dolunca tek aidat açılır, o ayın aylık aidatı varsa ikinci kez borç yazılmaz." },
    ],
  },
  {
    version: "2026.10.22.4",
    date: "2026-10-22",
    items: [
      { audience: "admin", text: "Yoklama kartı artık kâğıttaki yoklama listesi gibi: her öğrencide 4'er satırlık 2 tablo açık. Geçmiş dersleri boş satırlara tarih olarak yazabilirsin; sonraki dersler yoklamadan kendiliğinden gelir." },
      { audience: "admin", text: "Elle yazılan dersler de 4'lük sayaca girer ve dönem dolunca aidat açar. Yanlış yazılan satırın tarihini değiştirebilir ya da × ile kaldırabilirsin." },
    ],
  },
  {
    version: "2026.10.22.3",
    date: "2026-10-22",
    items: [
      { audience: "admin", text: "Yoklama kartlarında öğrencinin ilk giriş gününü artık doğrudan listeden girebilirsin: tarihi seçip alandan çıkınca kaydedilir. Kartı açmak için satıra dokun; kart pencere olarak açılır." },
    ],
  },
  {
    version: "2026.10.22.2",
    date: "2026-10-22",
    items: [
      { audience: "admin", text: "Her öğrencinin 4'lük sayacı artık kendi ilk giriş gününden başlar; ay ortası da olabilir. Yoklama kartındaki \"İlk giriş\" alanından girip değiştirebilirsin. O ayın aylık aidatı varsa 1. dönem sayılır, ikinci kez borç yazılmaz." },
      { audience: "admin", text: "İlk giriş gününden önce işlenen dersler kartın altında bilgi olarak görünür; sayaca girmez ve aidat açmaz." },
    ],
  },
  {
    version: "2026.10.22",
    date: "2026-10-22",
    items: [
      { audience: "admin", text: "Yoklama ekranında yeni \"Yoklama kartları\" görünümü: her birebir öğrencinin kartı defterdeki yoklama listesi gibi 4'er derslik dönemlerle görünür. Geldi ve Mazeretli bir satır doldurur, Gelmedi doldurmaz." },
      { audience: "admin", text: "4 dersini tamamlayan öğrenciler üstte \"ödeme bekleniyor\" uyarısıyla listelenir; karttaki \"Tahsil et\" ile ödemeyi oradan alabilirsin." },
      { audience: "admin", text: "1 Kasım'dan itibaren birebir derslerde aidat her ay değil, yeni dönemin ilk dersinde açılır ve 7 gün içinde ödenmesi beklenir. Ekim ve önceki aylık aidatlar olduğu gibi kalır; başlangıç tarihi Fiyat politikası ekranından değiştirilebilir." },
      { audience: "admin", text: "Aidatlar çizelgesinde birebir öğrenciler için dönem sütunları var; ödeme penceresinde ay yerine dönem seçilir ve sıradaki dönemler peşin alınabilir." },
    ],
  },
  {
    version: "2026.10.21",
    date: "2026-10-21",
    items: [
      { audience: "admin", text: "Telefonda alt menü artık Bugün, Takvim, Aidatlar ve Öğrenciler'den oluşuyor. Mesaj Merkezi \"Daha Fazla\" menüsüne taşındı; incelenecek bir havale ya da gönderilemeyen bir mesaj olduğunda \"Daha Fazla\" üzerinde kırmızı nokta görünür." },
    ],
  },
  {
    version: "2026.10.18.3",
    date: "2026-10-18",
    items: [
      { audience: "all", text: "Öğrenci ve öğretmen analizindeki aylık görünüm sadeleşti: kayıttan önceki boş aylar ve henüz verisi olmayan satırlar artık gösterilmiyor. Telefonda görünüm en güncel aydan açılır." },
    ],
  },
  {
    version: "2026.10.18.2",
    date: "2026-10-18",
    items: [
      { audience: "all", text: "Yeni öğrenci analizi ekranı: öğrencinin devamı, çalıştığı eserlerin zorluğu, ödevleri ve repertuvarı ay ay tek bir şeritte. Öğrenciler listesinde her satırdaki analiz butonundan açılır." },
      { audience: "admin", text: "Öğrenci analizinde aidat durumu ve açık bakiye de aynı şeritte görünür." },
      { audience: "admin", text: "Öğretmenler listesindeki analiz butonuyla her öğretmenin ders yükünü, öğrencilerinin devamını, ders notu düzenini ve aylık ödemelerini görebilirsin." },
      { audience: "all", text: "Öğretmenler menüdeki \"Analizim\" ile kendi aylık özetlerini ve öğrencilerinin devam durumunu görebilir." },
    ],
  },
  {
    version: "2026.10.18",
    date: "2026-10-18",
    items: [
      { audience: "admin", text: "Hata bildir → Gelen bildirimler'de detay beklenen bir bildirimi artık \"İptal et\" ile kapatabilirsin. Gerekirse Reddedildi sekmesinden yeniden açılır." },
    ],
  },
  {
    version: "2026.10.16.2",
    date: "2026-10-16",
    items: [
      { audience: "admin", text: "Kârlılık sekmesindeki \"ders ücreti girilmemiş\" uyarısı artık hangi öğretmenlerin ücretinin eksik olduğunu adlarıyla gösterir." },
    ],
  },
  {
    version: "2026.10.16",
    date: "2026-10-16",
    items: [
      { audience: "admin", text: "Gelir ve gider ekranında bir ayın geliri artık yalnızca o ayın aidatlarından tahsil edilen parayı gösterir. Geçmiş ayların geç ödenen aidatı bu aya karışmaz, kendi ayında görünür." },
    ],
  },
  {
    version: "2026.10.15.4",
    date: "2026-10-15",
    items: [],
  },
  {
    version: "2026.10.15.3",
    date: "2026-10-15",
    items: [
      { audience: "all", text: "Ayarlar'da artık kendine bir görünen ad seçebilirsin; menüdeki kullanıcı kartında ve karşılama ekranında bu ad görünür. Öğretmenler ad seçmezse kendi adlarıyla görünür." },
    ],
  },
  {
    version: "2026.10.15.2",
    date: "2026-10-15",
    items: [
      { audience: "admin", text: "Gider eklerken yeni kategoriler var: Reklam, Bakım / akort, Vergi / SGK, Malzeme / kırtasiye ve Enstrüman / ekipman. Giderler ekranında kategori filtresi artık açılır listede; dağılımda yalnızca o dönemde tutarı olan kategoriler görünür." },
      { audience: "admin", text: "Aylık aidat üretimi, WhatsApp gönderimi ve hatırlatmalar gibi otomatik işler artık izleniyor: biri üst üste çalışmazsa ana ekranda uyarı çıkar ve e-posta gelir. Yedekleme ekranında her işin son çalışma zamanı görünür." },
    ],
  },
  {
    version: "2026.10.15",
    date: "2026-10-15",
    items: [
      { audience: "admin", text: "Grup'a daha önce alınmış Resim öğrencilerinin henüz ödenmemiş aidatları da 4.500 TL'ye düzeltildi; ödeme penceresi artık 6.000 TL göstermez. Ödenmiş aylar değişmez." },
      { audience: "all", text: "Günün sözüne kaynağı belli yeni sözler eklendi." },
    ],
  },
  {
    version: "2026.10.14.5",
    date: "2026-10-14",
    items: [
      { audience: "admin", text: "Bir kursun ders türünü (Birebir/Grup) ya da özel indirimini değiştirince, henüz ödenmemiş açık aidatlar da yeni tutara geçer. Örneğin Grup'a alınan Resim öğrencisinin bu ayki aidatı 4.500 TL olur; ödenmiş aylar değişmez." },
      { audience: "all", text: "Ana ekranda tarihin altında her gün değişen bir \"günün sözü\" görünür." },
    ],
  },
  {
    version: "2026.10.14.4",
    date: "2026-10-14",
    items: [
      { audience: "all", text: "Ders penceresinde yeni \"Yer değiştir\" düğmesi: aynı öğretmenin bu haftaki iki dersini tek adımda yer değiştirebilirsiniz (örneğin Perşembe 15:00 ile Cuma 15:00). Her öğrenci kendi ders süresini korur." },
      { audience: "all", text: "Yer değiştirirken \"Yalnız bu hafta\" yalnızca o iki dersi taşır; \"Bundan sonra hep\" iki öğrencinin haftalık programını o haftadan itibaren değiştirir. Velilere yeni saat bildirilir." },
    ],
  },
  {
    version: "2026.10.14.3",
    date: "2026-10-14",
    items: [
      { audience: "admin", text: "Yeni \"Grup dersleri\" ekranı: Resim gibi grup dersleri için öğretmen, haftalık gün ve saat seçip grup açabilir, altına en fazla 6 öğrenci ekleyebilirsiniz. Eklenen öğrencinin Grup aidatı kendiliğinden açılır." },
      { audience: "all", text: "Takvimde grup dersi tek bir \"GRUP\" kartı olarak görünür; karta tıklayınca öğrenci listesi açılır ve her öğrencinin yoklaması ayrı girilir. Grubun saatine başka bir ders konamaz." },
      { audience: "admin", text: "Grup dersi öğretmenine o ayın grup aidatlarının %40'ı ödenir: Gelir ve gider ekranında Gider ekle → \"Aylık grup\" sekmesinden. Grup dersleri haftalık ders ödemesinde artık sayılmaz." },
    ],
  },
  {
    version: "2026.10.14.2",
    date: "2026-10-14",
    items: [
      { audience: "all", text: "Bir bildiriminizi tam anlayamazsak Hata bildir sayfasında size bir soru görünür; cevabınızı oradan yazdığınızda bildiriminiz yeniden incelenir." },
      { audience: "admin", text: "Gelen bildirimlerde yeni \"Beklemede\" sekmesi: anlaşılamayan bir bildirim için \"Detay iste\" ile bildirimi yapana soru sorabilirsiniz." },
    ],
  },
  {
    version: "2026.10.14",
    date: "2026-10-14",
    items: [
      { audience: "admin", text: "Yeni \"Veli girişleri\" ekranı: veliye 6 haneli şifre verebilir, verdiğiniz şifreyi veli kendi şifresini belirleyene kadar tekrar görebilirsiniz. Veli giriş ekranında şifresini bilmeyen veliye okul yönetiminden yeni şifre istemesi söylenir." },
      { audience: "admin", text: "Müsaitlik ekranındaki \"Veliye seçenekleri kopyala\" artık her günün yalnızca ilk boş saatini değil, tüm boş aralıklarını yazar (örneğin \"Cuma 15:00–19:00 arası\")." },
    ],
  },
  {
    version: "2026.10.13.4",
    date: "2026-10-13",
    items: [
      { audience: "all", text: "Planlanmış bir telafi dersinin günü, saati ve süresi ders penceresindeki \"Düzenle\" ile değiştirilebilir; ders telafi dersi olarak kalır ve yeni gün telafi hakkının geçerli olduğu tarihler içinde olmalıdır." },
    ],
  },
  {
    version: "2026.10.13.3",
    date: "2026-10-13",
    items: [
      { audience: "all", text: "Bildirdiğiniz bir hata ya da öneri çözülünce Hata bildir sayfasında görünür; \"Onaylandı\" ya da \"Hâlâ hatalı\" diyerek sonucu bize bildirebilirsiniz." },
      { audience: "admin", text: "Gelen bildirimlerde Görevde ve Çözüldü sekmeleri var; bir bildirimi \"Çözüldü\" olarak işaretleyebilir, kullanıcının teyidini takip edebilirsiniz." },
    ],
  },
  {
    version: "2026.10.13.2",
    date: "2026-10-13",
    items: [
      { audience: "all", text: "Telafi planlarken istediğiniz saat önerilerde yoksa \"Başka bir gün/saat\" alanından gün ve saati kendiniz seçebilirsiniz; saat öğretmenin müsaitliği ve çakışmalarla anında kontrol edilir." },
      { audience: "all", text: "Ana ekranın başlığı sadeleşti: tarihin yanındaki açıklama yazısı kaldırıldı." },
    ],
  },
  {
    version: "2026.10.13",
    date: "2026-10-13",
    items: [],
  },
  {
    version: "2026.10.11.4",
    date: "2026-10-11",
    items: [
      { audience: "all", text: "Bir derse ait bildirime (ders taşındı, iptal, telafi, veli cevabı, \"öğrenci geldi mi?\") dokununca takvimde o dersin penceresi doğrudan açılır; kapatınca takvim o dersin haftasında kalır." },
    ],
  },
  {
    version: "2026.10.11.3",
    date: "2026-10-11",
    items: [
      { audience: "all", text: "Gelişim ekranında yeni \"Dönem karnesi\" paneli: her öğrencinin dönem karnesini açıp yorumunu yazar, \"Yayınla\" dersin. Devam, çalışılan eserler, beceri puanları ve evde çalışma kendiliğinden gelir." },
      { audience: "all", text: "Yayınlanan karne velinin portalında Gelişim sekmesinde görünür; taslak veliye görünmez. Yayından sonra değiştirmek istersen önce yayından kaldırman yeterli." },
      { audience: "admin", text: "Dönem karnesi panelinde okulun tamamında kaç karnenin yayınlandığını, kaçının taslakta beklediğini görürsün; gerekirse karneyi sen de yazıp yayınlayabilirsin." },
    ],
  },
  {
    version: "2026.10.11.2",
    date: "2026-10-11",
    items: [
      { audience: "all", text: "Öğretmenin Bugün ekranında haftalık özet var: bu hafta kaç dersin tamamlandığı, kaçının yoklamasının eksik olduğu ve haftanın ödenip ödenmediği görünür." },
      { audience: "all", text: "Haftalık özeti açınca haftanın dersleri yoklama durumlarıyla listelenir; eksik yoklamayı girmek ya da \"Geldi\"yi \"Gelmedi\" veya \"Mazeretli\" yapmak tek dokunuş." },
      { audience: "all", text: "Yoklamada \"Geldi + önceki dersten devam\" düğmesi geçen dersin çalışmasını, ödevini ve hedefini hazır getirir; Kaydet telefonda hep ekranın altında durur." },
      { audience: "all", text: "Yarım bıraktığın ders notu sayfa yenilense de kaybolmaz; ders kartından veliyi tek dokunuşla arayabilir ya da WhatsApp'tan yazabilirsin." },
      { audience: "all", text: "Bildirimlerdeki \"öğrenci geldi mi?\" sorusuna \"Mazeretli\" cevabı eklendi; giriş ekranı en son kullandığın rolle açılır." },
      { audience: "all", text: "Abdera'yı telefonunun ana ekranına ekleyebilirsin: tarayıcı menüsünden \"Ana Ekrana Ekle\" dediğinde uygulama gibi tam ekran açılır." },
    ],
  },
  {
    version: "2026.10.11",
    date: "2026-10-11",
    items: [
      { audience: "all", text: "Yanlış girilen yoklamayı artık düzeltebilirsin: Bugün ekranındaki derste \"Düzelt\"e ya da takvimde derse dokun. \"Mazeretli\"ye çevrilen derse telafi hakkı açılır." },
      { audience: "all", text: "Henüz başlamamış bir derse yoklama girilemez; öğrenci erken gelirse yoklama dersten 15 dakika önce açılır." },
      { audience: "all", text: "Takvimde dersi iptal ederken \"Veli iptal etti\" seçeneği var: veli 24 saatten önce haber verdiyse telafi hakkı kendiliğinden açılır, daha geç haber verdiyse açılmaz." },
      { audience: "all", text: "Öğrenci künyesinde ilgi gösterilmesi gereken öğrencinin nedenleri görünür: art arda \"gelemiyorum\" cevabı, bırakılan pratik günlüğü, düşen yetenek puanı." },
      { audience: "admin", text: "Ana ekrandaki \"İlgi gerektirebilecek öğrenciler\" listesi devamsızlığın yanında bu nedenleri ve 3 ay ya da daha uzun süredir gecikmiş aidatı da gösterir." },
      { audience: "admin", text: "Bir kursu sonlandırırken ayrılma nedeni soruluyor (taşındı, maddi nedenler, ilgisini kaybetti…); \"neden gidiyorlar\" sorusunun cevabı zamanla birikir." },
      { audience: "admin", text: "Banka ekranında eşleşmeyen bir havaleyi aidata sayarken artık kimlik yazmıyorsun: velinin açık aidatları listelenir, birini seçmen yeterli." },
      { audience: "admin", text: "Yeni öğrenci kaydında haftalık ders programı formdaki başlangıç tarihinden başlar." },
    ],
  },
  {
    version: "2026.10.10.2",
    date: "2026-10-10",
    items: [
      { audience: "all", text: "Sekmelerin ve butonların üzerine gelince imleç artık el işaretine dönüşüyor; neye tıklanabildiği daha net görünüyor." },
    ],
  },
  {
    version: "2026.10.10",
    date: "2026-10-10",
    items: [
      { audience: "all", text: "Menüde yeni \"Hata bildir\" sayfası: bir şey çalışmıyorsa ya da bir önerin varsa hangi sayfada olduğunu seçip kısaca anlat, gönder. Gerisini biz takip ediyoruz." },
      { audience: "admin", text: "Hata bildir sayfasındaki \"Gelen bildirimler\" sekmesinde gelen bildirimleri, göreve dönüşenleri ve reddedilenleri görürsün." },
    ],
  },
  {
    version: "2026.10.09.3",
    date: "2026-10-09",
    items: [
      { audience: "admin", text: "Gelir ve gider ekranında yeni Kârlılık sekmesi: bu ay cebinde ne kaldığını ve son 6 ayın gidişini tek grafikte görürsün; öğretmen ücretleri ve sabit giderler düşülmüş hâliyle." },
      { audience: "admin", text: "\"Bu ay ne yapmalı?\" bölümü okulun kendi verisine göre öneriler sunar, ayda bir de kısa bir yorum yazar. \"Düzeltilmesi gerekenler\" ise ücreti girilmemiş öğretmen, alınmamış yoklama gibi hesabı bozan eksikleri listeler." },
      { audience: "admin", text: "\"Fikirlerim\"e yeni öğretmen, grup dersi, yeni branş ya da indirim kampanyası gibi fikirlerini yaz; yazdıkça aylık kâra ne katacağı hesaplanır. Deneysel \"Hedef belirle\" penceresi bunun yerine kaldırıldı." },
    ],
  },
  {
    version: "2026.10.09.2",
    date: "2026-10-09",
    items: [
      { audience: "admin", text: "Yanlış tarihle girilmiş ödemelerin tarihi düzeltilebilir: Gelir ve gider > Gelirler'de \"Tarih düzelt\" ile ödemeleri seç, gerçek ödeme gününü gir. Geçen ay alınıp sonradan girilen paralar doğru ayın gelirine geçer; ödeme kaydı silinmez." },
      { audience: "admin", text: "Tahsilat defteri günlere göre açılıp kapanır; her günün başlığında toplam, ödeme sayısı ve gecikmiş/peşin ödemeler görünür. Kendi ayı, Gecikmiş ve Peşin süzgeçleriyle aradığın ödemeyi daha kolay bulursun." },
      { audience: "all", text: "Telefonda takvim, yoklama, öğrenci künyesi ve özet kartları ekrana sığar; yazılar ve tarih kutuları artık kesilmez ya da taşmaz." },
      { audience: "admin", text: "Mesaj Merkezi telefonda tablo yerine okunaklı bir liste olarak açılır. Talepler menüden kalktı; bekleyen talepler Bugün ekranındaki karttan ve zilden açılır." },
    ],
  },
  {
    version: "2026.10.09",
    date: "2026-10-09",
    items: [
      { audience: "admin", text: "Gelir ve gider ekranında Gelir kartının altında gelirin ne kadarının o ayın aidatı, ne kadarının peşin veya gecikmiş ödeme olduğu görünür; Aidatlar ekranındaki \"ödedi\" sayısıyla farkın nedeni artık açık." },
      { audience: "admin", text: "Gelir rakamlarına dokununca ayrıntılı döküm açılır: dönem, enstrüman ve ödeme yöntemine göre kırılım ve ödeme listesi. Döküm Excel'de açılan dosya olarak indirilebilir." },
      { audience: "admin", text: "Deneysel \"Hedef belirle\": aylık gelir hedefini gir, okulun kendi verisine göre tahsilat, indirim, enstrüman bazında yeni öğrenci ve fiyat adımlarıyla bir yol haritası önerilir." },
    ],
  },
  {
    version: "2026.10.08.6",
    date: "2026-10-08",
    items: [
      { audience: "all", text: "Bugün ekranındaki ders kartında notu girilmiş ders \"Not girildi\", yoklaması alınmış ders \"Yoklama alındı\" olarak işaretlenir; hangi derse not yazdığın tek bakışta görünür." },
      { audience: "all", text: "Notu girilmiş derse dokununca önce kaydedilen not açılır; aynı not yanlışlıkla ikinci kez kaydedilmez, istersen \"Ek not yaz\" ile yeni not ekleyebilirsin." },
    ],
  },
  {
    version: "2026.10.08.5",
    date: "2026-10-08",
    items: [
      { audience: "all", text: "Bugün ekranındayken köşede bildirim kartı açılmaz; yeni bildirimler zilde sayılır ve başka bir ekrana geçince kart olarak görünür." },
      { audience: "all", text: "Bir dersin notunu yazınca zildeki \"yorumu bekliyor\" hatırlatması hemen güncellenir; notu girilmiş dersler artık listede sayılmaz." },
    ],
  },
  {
    version: "2026.10.08.4",
    date: "2026-10-08",
    items: [
      { audience: "all", text: "\"Yorum bekleyen dersler\" listesi ana ekrandan kalktı; ana ekran doğrudan günün dersleriyle açılır. Liste artık öğretmenin Gelişim ekranının başında, zildeki hatırlatma da oraya götürür." },
      { audience: "all", text: "Öğretmenler yanlış yazdıkları bir ders notunu Gelişim ekranında \"Notu sil\" ile kalıcı olarak silebilir." },
      { audience: "admin", text: "Giderler ekranı \"Gelir ve gider\" oldu: Özet sekmesi aylara göre gelir, gider ve nakit akışını gösterir; Gelirler sekmesinde tahsil edilen aidatlar ödeme yöntemine göre listelenir." },
    ],
  },
  {
    version: "2026.10.08.3",
    date: "2026-10-08",
    items: [
      { audience: "all", text: "Ders notu formu sadeleşti: \"Çalınan eser\" alanı kalktı. \"Ders devam ediyor\" artık önceki dersin \"Ne çalışıldı?\" bilgisini, ödevini ve hedefini taşır." },
      { audience: "all", text: "Bir bildirim köşede kart olarak yalnızca bir kez açılır; tekrar hatırlatıldığında yalnızca zildeki sayıda görünür." },
    ],
  },
  {
    version: "2026.10.08.2",
    date: "2026-10-08",
    items: [
      { audience: "admin", text: "Müsaitlik ekranında bir saate dokununca her öğretmenin haftanın tüm boş aralıkları gün gün listelenir (ör. Per 15:00–21:00); bir aralığa dokunmak kayıt formunu o saatle açar. Doluluk yüzdesinin yerine velinin tercihine uyan boş süre yazar." },
    ],
  },
  {
    version: "2026.10.08",
    date: "2026-10-08",
    items: [
      { audience: "all", text: "Ders notu yazarken \"Ders devam ediyor\" düğmesi, öğrencinin bir önceki dersindeki eseri, ödevi ve hedefi forma tek dokunuşla taşır; aynı esere devam ettiğinde yeniden yazman gerekmez." },
      { audience: "all", text: "Not formunda hızlı not düğmeleri var: \"Verimli bir ders oldu\", \"Ödevini yapmış\" gibi cümleleri ve gam, etüt, ritim gibi çalışılan konuları dokunarak ekleyip çıkarabilirsin." },
      { audience: "all", text: "Notu girilmemiş dersler için zildeki hatırlatma artık her gün değil, üç günde bir gelir. Ana ekrandaki \"Yorum bekleyen dersler\" kartı her zamanki gibi görünür." },
      { audience: "admin", text: "Yeni Müsaitlik ekranı: yeni bir veli geldiğinde enstrümana, ders süresine ve velinin tercihine göre hangi öğretmenin hangi saatte her hafta boş olduğunu tek bakışta görürsün. Bir saate dokununca boş öğretmenler listelenir; \"Kayıt aç\" yeni öğrenci formunu öğretmen, gün ve saat dolu olarak açar." },
    ],
  },
  {
    version: "2026.10.06",
    date: "2026-10-06",
    items: [
      { audience: "all", text: "Oturumun süresi dolduğunda uygulama artık seni hemen giriş ekranına alır ve nedenini yazar. Böylece \"Geldi\" gibi düğmeler sessizce çalışmaz hale gelmez; tekrar giriş yapıp kaldığın yerden devam edersin." },
    ],
  },
  {
    version: "2026.10.02.2",
    date: "2026-10-02",
    items: [
      { audience: "admin", text: "Aidatlar listesinde tahsilat düğmesinin adı \"Ödeme al\" oldu. Yeşil artık yalnızca ödemesi alınmış öğrencilerin \"✓ Ödendi\" rozetinde görünür." },
    ],
  },
  {
    version: "2026.10.02",
    date: "2026-10-02",
    items: [
      { audience: "admin", text: "Aidatlar ekranı sadeleşti: üstteki Liste | Çizelge düğmesiyle ayın bekleyenlerini ya da tüm yılı öğrenci × ay olarak görürsün. Öğrenci, öğretmen veya veli adıyla arayabilirsin." },
      { audience: "admin", text: "Listede öğrencinin yanındaki \"Ödendi\" ayın aidatını tek dokunuşla kapatır; yanlışlıkla bastıysan birkaç saniye içinde \"Geri al\"." },
      { audience: "admin", text: "İsme ya da çizelgedeki bir aya dokununca tek bir ödeme penceresi açılır: birkaç ay seçip toplu ödeme alabilir, kardeş, çoklu kurs, peşin ve özel indirimi o an açıp kapatabilirsin. Kısmi ödeme ve geçmiş ödemeler de buradadır." },
      { audience: "all", text: "Yoklamada \"Mazeretli\" işaretlenen ders öğrenciye telafi hakkı verir; telafi dersi ders gününden sonraki 21 gün içinde takvimden planlanabilir." },
      { audience: "all", text: "Öğrenciler listesinde her öğrencinin son 4 haftalık yoklaması rozetlerle görünür." },
    ],
  },
  {
    version: "2026.10.01",
    date: "2026-10-01",
    items: [
      { audience: "all", text: "Giriş ekranında Yöneticiyim ya da Öğretmenim'i seçince o rolle bu cihazda en son kullanılan e-posta hazır gelir; telefonun kayıtlı şifresi de önerilir." },
      { audience: "all", text: "Haftalık ders programı yeni bir gün ya da saate taşınınca veliye WhatsApp'tan haber verilir; dersin öğretmeni ve yöneticiler ekran içi bildirim alır." },
      { audience: "all", text: "Ders taşıma penceresinde kaydederken yükleniyor göstergesi çıkar; taşıma olmazsa nedeni pencerenin içinde açıkça yazar." },
      { audience: "admin", text: "Gelişim günlüğünde önce öğretmeni seçip yalnızca onun öğrencileri arasında gezinebilirsin." },
      { audience: "admin", text: "Ana ekrandaki günün özetinden vadesi geçen aidat kartı kaldırıldı; geciken aidatlar Aidatlar ekranında görünmeye devam ediyor." },
    ],
  },
  {
    version: "2026.09.30",
    date: "2026-09-30",
    items: [
      { audience: "all", text: "Her güncellemeden sonra bu pencere açılır ve nelerin değiştiğini özetler. Geçmiş sürüm notlarına menünün altındaki sürüm numarasından ulaşabilirsin." },
      { audience: "all", text: "Veli bir derse \"gelemiyor\" ya da \"gecikecek\" derse dersin öğretmenine bildirim gelir; takvimde o ders kırmızı/sarı ünlemle işaretlenir." },
      { audience: "all", text: "Seriye bağlı bir dersi iptal ederken yalnızca o dersi mi yoksa tüm seriyi mi iptal edeceğini seçebilirsin. İptal edilen dersler takvimde artık görünmez." },
      { audience: "all", text: "Öğretmenler de takvimdeki \"Telafi planla\" düğmesiyle telafi dersi planlayabilir." },
      { audience: "all", text: "Öğretmen çalışma saatleri 09:00–21:00 aralığında seçilebilir." },
      { audience: "admin", text: "Ana ekranda haftanın özeti: günlere göre toplam ders, enstrümana ve öğretmene göre ders sayısı, olumsuz veli yanıtları. Sağ panel kapalı başlar, bekleyen iş varsa rozetle gösterir." },
      { audience: "admin", text: "Kurs kaydında enstrüman alt dalı seçilebilir (ör. Gitar: Elektro / Bas). Öğrenci künyesinden yeniden kurs eklenebiliyor." },
      { audience: "admin", text: "Yeni veliye karşılama mesajı gider; veli portalı şifresi WhatsApp'tan gönderilmez." },
      { audience: "admin", text: "Mesaj Merkezi'ndeki gönderimler planlanan tarihe göre yeniden eskiye sıralanır; iptal edilenler en sonda." },
    ],
  },
];
