[English](README.md) · **Türkçe** (bu sayfa)

# MyGort Studio

**MyGort Studio ile yazılan kodu elle incelemeniz gerekmez; proje kalite kontrollerinden temiz geçer.**

Yapay zekâ modelleri kod yazabiliyor ama adım atlıyor, unutuyor, sınamadan "bitti" diyor. MyGort modeli kesin bir çerçeveye alır ve bu iki iddiayı şöyle karşılar:

- **Önce anlar, sonra yazar.** İsteği netleştirir, şartname yazar, onayınızı alır. İstemediğiniz şeyi ne sorar ne ekler.
- **Sıra bozulmaz.** İş 17 fazdan sırayla geçer. Bir faz bir şeyi ölçemezse (projede aracı yok, bir ayar kapatıyor ya da projeye uymuyor) bu sohbette söylenir ve doğrulama özeti onu doğrulanmadı, projeye uymuyorsa uygulanamaz diye gösterir. Kopya kod ve performans her zaman MyGort'in stack bağımsız kendi denetimleriyle de ölçülür; projenin kendi aracı yoksa da bu fazlar ölçer.
- **Söze değil ölçüme bakar.** Modelin "yaptım" dediği her şeyi MyGort kendisi ölçer: testler, güvenlik taraması, çalışan uygulama.
- **Yazan denetlemez.** Kodu bir model yazar, başka bir model hata arar; testlerin kendisi de sınanır.
- **Bırakmaz.** Bir ölçüm tutmazsa sebebini bulur, düzeltir, yeniden ölçer. Güvenlik bulgusu geçiştirilemez. Sınırı: bir faz süre bütçesini doldurursa yeni deneme başlamaz; iş durur ve bunu açıkça söyler. Yerel modelde (Ollama, Splash) koşan fazın bütçesi beş katıdır.
- **Var olanı bozmaz.** Çalışan projeye yeni istek geldiğinde eski davranışlar korunur.

Ölçülen süreler (eski bir derlemeyle yapılan deneme koşularından; söz değil ölçüm): var olan projede istek başına yaklaşık 20–30 dakika, yeni projede yaklaşık 55 dakika.

Üç parçadan oluşur: Tauri masaüstü kabuğu ([src-tauri/](src-tauri/)), React arayüzü ([src/](src/)) ve fazları yöneten Node orkestratörü ([orchestrator/](orchestrator/)). Modellere Claude Code aboneliğiyle (`claude` komutu) ya da Anthropic API ile ulaşır.

## Fazlar

| # | Faz | Ne yapar |
|---|---|---|
| 0 | Hata Ayıklama | Bildirdiğin hatanın kök nedenini bulur ve çözüm önerir. |
| 1 | Niyet Toplama | Ne istediğini netleştirir; yalnız istediğin şeyi yapmak için gereken belirsizliği sorar, istemediğin özelliği sormaz ve eklemez. |
| 2 | Hassasiyet Denetimi | Niyeti sekiz boyutta zenginleştirir, proje türünü belirler. Sonuçta birden çok ayrı iş varsa, paralel çalışma ayarı açıkken onları iş parçalarına böler. |
| 3 | Mühendislik Brifingi | Brif yazar, çalışacak fazları ve süre tahminini önerir. İsteğin var olan neleri bozacağını önceden gösterir; istemediğin bir şey bozulacak ya da değişecekse kod yazılmadan sana sorar (isteğin kendisinin istediği değişiklik ya da kaldırma yeniden sorulmaz). |
| 4 | Spec Yazımı | Kabul ölçütleriyle mühendislik spec'ini yazar. İstek bir özelliği kaldırıyor ya da değiştiriyorsa onu anlatan yardım ve kılavuz metinleri, eski testler ve doğrulama dosyaları aynı işin kapsamındadır; bunlar için soru sorulmaz, "bilinen çelişkiyle bırakılır" denmez. Kaldırılan özellik ya da sonraki bir istekte değeri değişen ölçüt (ör. 10 gün → 7 gün) sonraki isteklerin var olan davranış listesinde yer almaz. |
| 5 | UI Yapımı | Arayüzü yazar, uygulamayı başlatır ve tarayıcıda açar. |
| 6 | UI İnceleme | Arayüzü senin incelemene sunar ve kararını bekler; arayüz onayından sonra değişirse inceleme bir kez daha istenir. |
| 7 | Veritabanı Tasarımı | Veritabanı şemasını tasarlar. |
| 8 | BDD + TDD Uygulama | Önce testleri, sonra kodu yazar; yapı planı varsa kabul ölçütü başına ayrı oturumlarda, her dilimin testini ve eski testlerin korunduğunu MyGort ölçer. Planın silinecek dediği dosyaları kod yazılmadan önce MyGort kendisi yedekli siler (ajanlar dosya silemez). Onaylı şartname bir değeri açıkça değiştiriyorsa (ör. 14 gün yerine 21 gün) yalnız o değerle değişen eski test satırları soru sorulmadan geçer; soru gerekirse etkilenen bütün eski testler için tek soru sorulur ve aynı işte aynı dosyanın aynı değişikliği ikinci kez sorulmaz. MyGort'in yazdığı her yeni test dosyası (düşman testi dahil) Faz 8'de güvenlik taramasından ve Faz 10'un kod kalitesi kuralından geçer, Faz 10 ve 13'ten önce orada onarılır. Onaylı şartnamenin kaldırdığı ya da değiştirdiği ölçütün önceki doğrulama testleri yazara adıyla verilir; Faz 16'da düşmeden bu istekte güncellenir (yine de kaçan olursa Faz 16'da düşer ve MyGort onu orada onarır; eski test değişikliği soru gerektirmez, onarımın sorulmadan seçilmesi aşağıdaki kapı düşmesi kuralına göredir). Kaldırılan özelliğin yardımcısı ve kalan testlerdeki salt çağrıları gidince eski test sorusu sorulmaz. |
| 9 | Risk İncelemesi | Riskleri inceler, düzeltilmesi gerekenleri hemen düzeltir. Onaylı şartname bir özelliği kaldırıyor ya da değiştiriyorsa MyGort'in o özelliğe ait kendi doğrulama testlerini silmek ya da güncellemek şartname onaylı sayılır; ilgisiz eski testi silmek ya da zayıflatmak yine reddedilir. Faz 8'in bıraktığı eski test güncellemelerinin kararı burada kayda geçer; gerileme incelemesi onlar için okunabilir hüküm vermezse Faz 9 geçmez, böylece akış sonu emniyeti şartnamenin istediği güncellemeyi geri yüklemez. Faz 9'dan sonra MyGort yaşayan belgeleri (uygulama içi yardım, kullanım kılavuzu, özellik listesi) projedeki güncel kopyalardan tazeler ve onaylı şartnamelerin değiştirdiği değerleri (ör. 10 gün → 7 gün) listeler, eski metin yeniden yazılır; Faz 10–17 o adımın yazdıklarını da sınar, PASS biten iş belgeleri de yeşil bırakır. |
| 10 | Lint | Projenin lint aracını ve MyGort'in kod kalitesi denetimlerini koşturur. |
| 11 | Sadeleştirme | Ürün kodundaki kopya kodu MyGort'in stack bağımsız kendi denetimiyle ölçer (TypeScript projesinde dilin aracıyla kullanılmayan dışa aktarımları da). Ölçülen değer sohbete ve denetim kaydına yazılır. |
| 12 | Performans | Projeyi derler; ardından paket boyutunu, yabancı anahtarlarda eksik veritabanı indekslerini ve sayfa performans skorunu MyGort'in stack bağımsız kendi denetimleriyle ölçer (projenin kendi ölçüm komutu varsa onu da koşar). Sayfa skoru, bu fazda yapılan ve MyGort'in kendisinin açtığı üretim derlemesinde ölçülür (veri istekleri çalışan uygulamaya gider): skor 90'ın (Lighthouse'un "iyi" bandı) altındaysa faz düşer (bütçe dosyası yalnız rapor kipine alınmadıysa) ve MyGort ürünü hızlandırarak onarır (onarımın seçimi aşağıdaki kapı düşmesi kuralına göredir); ölçüm gevşetilmez. Sayfa olarak açılacak böyle bir derleme yoksa geliştirme sunucusu eskisi gibi ölçülür (temele göre gerileme ve eski düşük alt sınır 25); bu düşürmezse sayfa skoru geçti değil ölçülemedi diye bildirilir. Eksik indeks de hemen düşürür (bütçe dosyası paket boyutuna tavan koyduysa onu aşan paket de); skor ve paket boyutunda kayıtlı temele göre belirgin gerileme de düşürür. Ölçülen değerler sohbete ve denetim kaydına yazılır. |
| 13 | Güvenlik | Güvenlik taramalarını koşturur; güvenlik bulgusu kabul edilerek geçilmez, çözülür. |
| 14 | Birim Testler | Birim testlerini koşturur. |
| 15 | Entegrasyon Testleri | Entegrasyon testlerini koşturur. |
| 16 | E2E Testler | Tarayıcıda uçtan uca testleri koşturur. Düşünce kayıt düşen testlerin adlarını taşır, hata analizine geçen testler değil düşen testlerin adları ve hata iletileri gider; genel bir kalite denetimi (ör. erişilebilirlik) gerçek bir kusurda düşerse test gevşetilmez, ürün düzeltilir. |
| 17 | Sızma Testi | Çalışan uygulamada hızlı sızma taraması yapar (proje 6 aylık olunca devreye girer). Tarama MyGort dışından kesilirse önce aynı ayarla, sonra düşük yükle yeniden denenir; hiçbir zaman geçti sayılmaz. |

Fazlar sırayla yürür: bir faz ancak öncekiler kapandıysa başlar. Sırası gelmemiş ileri bir faz istenirse (kenar çubuğu, model kararı, düzeltme) akış kapanmamış ilk fazdan sürer ve nedeni sohbete yazılır; istek saklanır ve faz sırası gelince koşar. Kapanmış bir faza geri dönmek serbesttir. Faz 1 her zaman tek yoldan başlar; akış sonu (hüküm, özet) yalnız Faz 17 kapanınca koşar.

Bir kapı düşerse MyGort kendi projesindeki onarımı sana sormadan seçer (Oto-cevap kapalı olsa da): bütün meşru yaklaşımları olasılık sırasıyla dener, her denemeden sonra kapıyı yeniden ölçer, tutmayanı o sorun için bir daha denemez. Onarım istediğin şeyi geri almaz: onayladığın şartname eski testten üstündür; eski davranışı doğrulayan test güncellenir. Onaylı şartnamenin açıkça kapsadığı şu eski test değişiklikleri soru sorulmadan geçer: yalnız şartnamenin değiştirdiği değerle değişen eski test satırları (ör. 14 gün yerine 21 gün), şartnamenin kaldırdığı ya da değiştirdiği ölçütün MyGort doğrulama testleri, planın sildiği modülün testleri ve MyGort'in daha önce yazdığı doğrulama testinde beklentiler aynı kalan yalnız güvenlik düzeltmesi. Bunların dışındaki eski test değişikliği sorulur (ör. şartnamenin kaldırdığı özellik için senin yazdığın test); bütün böyle testler için tek soru sorulur ve aynı işte aynı değişiklik ikinci kez sorulmaz. Uygulama kodu eski hâline döndürülmez. Eski test yine de onaysız değiştiyse MyGort onu hükümden önce eski hâline getirir ve testleri yeniden koşar; testler kırılırsa bu gerilemedir ve uygulama onarılır. Seçim ve sonucu sohbete değil denetim kaydına yazılır. Ölçünün kendisini gevşeten onarım reddedilir ve geri alınır: testi atlamak, susturma işareti eklemek, lint, test ya da tarayıcı ayarını gevşetmek. Bu her stack'te geçerlidir: bilinen ayar dosyalarının yanında stack profilinin kapı komutlarının çağırdığı her aracın ayarı ve her `.<ad>ignore` dosyası ölçülür. Ayrıntı: Kapılar ve hüküm.

Onay sorusunda "Revize" seçilince belgenin tamamı açılır: istediğin yerleri alıntılayıp altına fikrini yazarsın, alıntılar birikir ve "Gönder" hepsini tek seferde MyGort'e yollar. Revizeden sonra belge hiç değişmediyse bu sohbete yazılır.

İlk onay sorusu Faz 4 şartnamesidir: Faz 1, 2 ve 3 sonunda onay sorulmaz, üretilen özetler sohbete bilgi olarak yazılır ve akış sürer; koşacak fazlar da sorulmadan bir satırla söylenir. Düzeltmek istediğin bir şey varsa Faz 4 onayında "Revize" ile söylersin. Netleştirme sorusu onay sorusu değildir ve daha önce gelebilir: Faz 1 istek belirsizse sorar, Faz 3 istek istemediğin bir şeyi bozacak ya da değiştirecekse kod yazılmadan sorar.

## Kurulum ve ilk çalıştırma

Gerekenler: macOS ya da Linux, Node 22 veya üstü, Rust (`cargo`) ve Tauri'nin sistem kütüphaneleri.

```bash
bash setup.sh
```

[setup.sh](setup.sh) eksik olanı kurmayı dener: Node paketleri, Rust, Tauri bağımlılıkları, güvenlik araçları (`nuclei`, `katana`, `gitleaks`, `osv-scanner`, `semgrep`) ve Playwright tarayıcısı. Abonelikle çalışmak istersen Claude Code aracını ayrıca kurup oturum aç:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

```bash
claude auth login
```

Uygulamayı başlat:

```bash
npm run tauri dev
```

İlk açılışta Ayarlar penceresi açılır ve "Modeller" sekmesinde ana modeli seçmeni ister. API anahtarı girmek isteğe bağlıdır; boş bırakırsan MyGort yalnız abonelikle çalışır. Sonra bir proje klasörü seçip sohbet kutusuna ne istediğini yazarsın. Arayüz metinleri ve MyGort'in yanıtları bugün Türkçedir. Paket `npm run tauri build` ile üretilir; paketlemeden önce [scripts/fetch-ollama.sh](scripts/fetch-ollama.sh) Ollama'yı indirir, böylece Ollama paketin içinde gelir.

## Yerel modeller (Ollama)

MyGort fazları Claude'un yanında kendi bilgisayarındaki modellerle de koşabilir. Ayarlar'da her grubun kendi sekmesi var: "Modeller" (roller, katmanlar, plan modeli), "Claude" (yalnız Claude modellerini etkileyen ayarlar: rol başına sağlayıcı, efor, ultracode, istem önbelleği ömrü), "Yerel modeller" (Ollama sunucusunun adresi, bağlam uzunluğu, faz geçişinde boşaltma ve Mac'te Splash), "Faz modelleri" ve "LLM önerisi". Her faz, rol, katman ve plan modeli için Ollama, Splash (Mac) ya da Claude modeli seçilebilir; Ollama listesi canlı olarak Ollama sunucusundan gelir. Tercüman modeli seçilmezse çeviriyi ana model yapar. Ayarlar penceresi ekranın çoğunu kaplar: sekmeler solda bir menüdür, her sekme ayarlarını başlıklı kartlarda, açma kapama anahtarları ve rozetlerle gösterir. Yalnız gerçek sorunlar renkli (sarı ya da kırmızı) yazılır; sorun olmayan bilgi, örneğin ilk kullanımda inecek bir Splash modeli ya da taramada aday olmayan modellerin listesi, düz metin olarak ya da katlanmış "Ayrıntılar" altında görünür.

- **Aynı anda tek model.** 16 GB'lık makine iki modeli birden tutamadığı için yerel modeller tek yuvayı paylaşır. Bir model yüklenmeden önce Ollama'da yüklü öteki model boşaltılır. Yuva faz geçişinde ("faz geçişinde boşalt" açıksa), iptalde ve kapanışta da boşaltılır.
- **Ollama MyGort'la başlar.** Ollama çalışmıyorsa MyGort açılışta onu Ayarlar'daki bağlam uzunluğuyla (`OLLAMA_CONTEXT_LENGTH`, varsayılan 16384), en çok bir yüklü modelle, kendiliğinden boşaltma olmadan ve 8 bit bağlam belleğiyle (`OLLAMA_KV_CACHE_TYPE=q8_0`, belleği yarıya indirir) başlatır. Zaten çalışan Ollama sunucusuna dokunulmaz.
- **Kısa bağlam sessizce kesilmez, hata verir.** MyGort bir Ollama modelini yükledikten sonra hangi bağlamla yüklendiğine bakar. Ayardan düşükse model boşaltılır ve nasıl düzeltileceğini söyleyen görünür bir hata çıkar.
- **Paketle gelir.** macOS ve Linux paketleri Ollama'yı içerir (Linux'ta ekran kartı kütüphaneleriyle tam paket). Paketteki kopya bulunamazsa `PATH`'teki `ollama` kullanılır.
- **Mac'te Splash.** Apple silicon Mac'te (M3 ve üstü, macOS 26.4 ve üstü) [Splash](https://github.com/incoai/splash) Ollama'nın yanında ikinci yerel çalıştırıcıdır. Büyük uzman karışımı modelleri SSD'den akıtır ve bir taslak modelle hızlandırır; böylece bellekten büyük modeller de çalışır (örneğin 16 GB Mac'te Qwen4-35B-A3B). "Yerel modeller" durumunu gösterir ve bir butonla Homebrew üzerinden kurar (`brew install incoai/tap/splash`); "LLM önerisi"ne basınca da bu Mac çalıştırabiliyor ve kurulu değilse önce kurulur (kurulamazsa neden uyarıda görünür, tarama sürer; ilk açılıştaki kendiliğinden tarama hiçbir şey kurmaz). Modelleri her model seçicide "Splash (Lokal · Mac)" grubunda görünür: liste kurulu Splash'ın bu Mac'in belleğine uyan kendi önerileridir, ayrıca Qwen4-35B-A3B UD-IQ4_XS. MyGort bir Splash modeli gerekince `splash serve` başlatır, yuva boşaltılınca durdurur; ayarlar: bellek bütçesi başlatma anında gerçekten boş olan bellekten (`--max-memory` = boş bellek eksi 1 GB, Splash'ın kendi bütçesinden azsa; böylece sığanı RAM'e koyar, uzmanların ve PLE tablosunun kalanını SSD'den okur), düşünme kapalı, durum belleği BF16, SSD önbelleği kapalı, Qwen4'te bağlam belleği NVFP4 ve PLE tablosu 64 MB; uzman belleği otomatik kalır, bağlam yerel bağlam ayarından gelir ("auto" ise Splash seçer). Splash ile Ollama tek yuvayı paylaşır. LLM önerisi bir Splash modelini kaydetmeden önce indirir ve gerçekten açar; açılamayan model (örneğin boş bellek yetmez: 16 GB Mac'te Qwen4-35B-A3B 12.1 GB boş bellek ister) hiçbir adıma atanmaz, panel nedenini sade bir dille yazar. Elle seçilen Splash modeli ilk kullanımda iner, o faz indirme bitene kadar bekler; sohbetin altındaki durum bandı indirmenin ilerlemesini gösterir (örneğin 23.08 / 32.94 GB, %70). LLM önerisi Splash modellerini aynı puan kuralıyla, hız tahmini olmadan listeler. Kaydı `~/.mygort/splash-serve.log`.

### LLM önerisi

Ayarlar → LLM önerisi sekmesindeki **LLM önerisi** düğmesi bu bilgisayar için her faza yerel model önerir; API anahtarı gerekmez. İki adımda çalışır: hiçbir şey indirmeyen bir tarama, sonra senin seçimin; yalnız seçtiğin modeller iner. Ayarlarda yerel model yoksa tarama ilk açılışta bir kez kendiliğinden de çalışır.

**Kural:** bir fazın işini üreten model, o işi denetleyen fazın modeli olamaz. Faz 2, Faz 1'i; Faz 9, Faz 4, 5, 7 ve 8'i; Faz 13 ve 17, Faz 8, 11 ve 12'yi; Faz 14, 15 ve 16, Faz 8'i denetler. Aynı aileden iki yerel model aynı sayılır (ortak kör noktalar); kapalı modellerde farklı model yeter (ör. Opus yazar, Sonnet denetler). Hiçbir faz hem üretip hem denetlemediği için kural iki farklı modelle her zaman sağlanır. Başlangıç seçimi kuralı hiç çiğnemez. Panelde çakışan seçenek gri görünür ve nedeni yazar; panel kaydedilecek son hâli denetler, bu yüzden seçmediğin fazda kalan eski ayar da sayılır (özette "eski ayar kalır" diye yazar). Kaydetmeden önce hem öneri hem Ayarlar → Faz modelleri'ndeki elle değişiklik denetlenir; kuralı çiğneyen seçim kaydedilmez.

Tarama (hiçbir şey inmez):

0. **Önce makineyi en yükseğe çeker.** macOS'ta ekran kartı bellek sınırını, macOS'a en az 3 GB (ya da RAM'in %10'u) kalacak şekilde yükseltir. Bunun için sistemin penceresinde şifre sorar ve sınır yeniden başlatmada da kalsın diye bir LaunchDaemon kurar (`/Library/LaunchDaemons/com.mygort.gpu-wired-limit.plist`). Pencereyi kapatırsan var olan sınırla sürer ve bunu yazar. Aramayı 16384 tokenle yapar; her aday en az buna sığar. Ollama MyGort dışında açılmışsa bağlam değişmez, 16 bit sayılır ve bu görünür yazılır.
1. **Makineyi okur.** Modellere ayrılabilecek bellek (macOS: ekran kartı sınırı ayarlıysa o, yoksa RAM'in %70'i; Linux: en büyük NVIDIA kart, yoksa RAM'in %60'ı; Ollama SSH ile okunan başka bir Linux bilgisayardaysa tarama anındaki boş belleği, okunamazsa RAM'in %80'i, çünkü o makine yapay zekâ sunucusudur; orada tek model bunun %88'ine kadar kullanabilir). Her model, bağlamıyla birlikte bunun %60–75'ini kullanmalı. Bağlam belleği her model için GGUF dosyasının başlığından (Hugging Face) ya da Ollama'dan hesaplanır; kayan pencereli ve karma katmanlar kendi düzenleriyle sayılır. Yapısı okunamayan ya da desteklediği en uzun bağlam ayardan kısa olan model aday olmaz ve adı panelde yazılır. Bellek hızını da ölçer (yaklaşık bir saniye; her çekirdekte bir iş parçacığı bellek kopyalar); hız tahmini buna dayanır.
2. **Açık model sıralamasını** bağımsız sitelerden canlı çeker: Artificial Analysis (her boyun açık model sayfası: büyük, orta, küçük ve çok küçük; FrontierCode, Terminal-Bench, uydurma oranı, Briefcase, GDP.pdf; her model için verdiği Hugging Face deposu da aranır), BenchLM SWE-bench Pro, ReviewBench ve BaxBench. Kodda model adı yazılı değildir. Okunamayan kaynak panelde adıyla yazılır, ötekiler kullanılır.
3. **Hugging Face'te canlı arar.** Sığan GGUF modelleri bulur: önce sıralamalarda adı geçen modeller, sonra popüler, yükselen ve coder / distill / agentic / instruct aramaları. Yalnız sohbet modelleri (sohbet şablonu olmayan model temel modeldir, alınmaz), son bir yılda güncellenmiş, en az 500 indirme, sansürü kaldırılmış sürümler hariç. Sığan en iyi kuantizasyon seçilir (önce Q6_K; Q3 yalnız daha büyüğü sığmazsa). Ollama'nın çekeceği her dosya Hugging Face'te yoksa aday gösterilmez, nedeniyle aday olmayanlara yazılır. Adına ya da Hugging Face'in verdiği parametre sayısına göre bu makineye sığmayacak depolar incelenmez.
4. **Fazları sıra sıra gösterir, hiçbirini senin yerine seçmez.** Fazlardan sonra roller gelir: güçlü katman, dengeli katman, Main, orkestratör, plan modeli ve tercüman; her biri işine uyan sıralamayla puanlanır (katmanlar ve Main için kod, orkestratör, plan modeli ve tercüman için tasarım; yedek kod puanı). En üstteki "Her adım için en iyisini seç" her adımda kuralı çiğnemeyen en yüksek puanlı modeli seçip özete geçer (yerel seçenek yoksa en yeni kapalı modeli; hiçbir faz boş kalmaz); her kartın başında da "En iyisini seç" vardır. Yoksa: bir model seçince sonraki faza geçer; geri dönebilir ya da fazı atlayıp eski ayarını koruyabilirsin. Son adım seçimini listeler. Her kartta fazın adı, ne yaptığı, rolü (kod yazan, test yazan, kod denetçisi, tasarlayan, tasarım denetçisi, güvenlik denetçisi) ve önce her ailenin en iyisi olmak üzere en çok beş önerilen model. Her modelin yanında:
   - bu bilgisayarda belleğiyle birlikte sığdığı en büyük bağlam; bir yanıtta yazabileceği en çok token da budur (girdi kendi payını alır), bunu yazmasının ne kadar süreceği de yazar;
   - o roldeki puanı ve puanın geldiği sıralamalar. Bir fazın listesinde yalnız bu bilgisayara sığan ve o fazın işini ölçen bir sıralamada puanı olan modeller bulunur (genel zekâ sayılmaz; fazın sıralamasında olmayan model kod puanıyla girebilir ve kartta "kod puanından" yazar, çünkü güçlü modeller belge ve güvenlik sıralamalarında çoğu kez yok); uydurma oranı da tek başına sayılmaz, çünkü az yanıt veren küçük model bu ölçüde iyi çıkar; hiç puanı olmayan model önerilmez, çünkü kimse onu ölçmemiştir. Küçük bilgisayarda uygun yerel model az olabilir ya da hiç olmayabilir; kapalı modeller kalır;
   - tahmini saniyede token: bellek hızı (Ollama'nın bulunduğu bilgisayarda; uzak Linux'ta SSH ile ölçülür) ÷ token başına okunan bayt (dosya; uzman karışımında yalnız çalışan pay; pay adda yazmıyorsa Artificial Analysis'in verdiği parametre sayısından alınır), %70'i gösterilir. İlk indirmeden sonra %70'in yerine bu bilgisayarda ölçülen oran geçer;
   - o fazda ortalama bir işin tahmini süresi: fazın ortalama bir işte yazdığı token ÷ tahmini hız. Yalnız yazma süresidir; girdiyi okuma süresi dahil değil. Token sayısı senin başarılı koşularından gelir (`~/.mygort/phase-durations.jsonl`); bir fazın kaydı olana kadar MyGort'un kendi projelerinde ölçülen başlangıç değeri kullanılır, ikisi de yoksa "henüz veri yok" yazar;
   - kurulu mu yoksa indirilecek mi olduğu ve boyutu.

   **Bu faz için kapalı kaynak kullan** güncel Claude modellerini listeler (anahtar varsa API'nin canlı listesi; yoksa MyGort'un günlük web aramasının Anthropic belgelerinde bulduğu modeller, ardından yerleşik liste). Seçmediğin faz eski ayarını korur.

Uygulama (seçtiğin modellerle):

5. **Kuralı denetler**, henüz hiçbir şey inmeden.
6. **Bağlamı ayarlar:** seçilen yerel modellerin hepsine sığan en uzun seçenek (dosya, 8 bitle bağlam belleği ve çalışma payı model payına sığmalı, bağlam modelin desteklediğini aşmamalı). Ollama'da bağlam tek ayar olduğu için en dar model belirler. Ollama indirmelerden önce yeni bağlamla yeniden başlatılır ve bu bağlamla geri geldiği denetlenir.
7. **Yalnız seçtiklerini indirir.** Önce modellerin ineceği bilgisayarın boş disk alanına bakar (Ollama başka bilgisayardaysa SSH ile).
8. **Denetler ve ölçer.** Her modelin araç desteği yalnız Ollama'nın etiketine bakılarak değil, gerçek bir araç çağrısıyla denetlenir (Hugging Face'teki model kartı modelin araç çağırabildiğini söyler, Ollama'nın o çağrıyı okuyabildiğini söylemez). Denemeyi geçen model bu bilgisayar için kaydedilir; Ollama'nın sürümü ya da modelin dosyası değişene kadar yeniden denenmez. Araç çağıramayan ya da yüklenemeyen model hiçbir faza atanmaz; o fazlar eski ayarını korur, panel nedenini sade bir dille yazar ve "Bu adımlar için başka model seç" butonunu gösterir; buton aynı taramayı, çalışmayan model çıkarılmış hâlde ve ilk atanamayan fazdan açar. Araç çağrısı denemesinde başarısız olan model bu bilgisayar için kaydedilir ve hiçbir kopyası bir daha önerilmez (aynı modelin başka yükleyiciden ya da başka nicemlemeyle gelen kopyası da gizlenir); Ollama'nın sürümü ya da modelin dosyası değişince kayıt geçersiz olur ve model yeniden denenir. Gerçek hız ve bellek kullanımı ölçülür; ölçülen hız bu bilgisayarın hız oranını günceller. %100'ü geçen oran olanaksızdır (hiçbir model bellek hızının izin verdiğinden hızlı okunamaz); böyle bir ölçüm orana katılmaz ve "Ayrıntılar" altında yazılır, modelin çalışan payının bilinmediğini gösterir. %100'ü geçen kayıtlı oran kullanılmaz. İndirilen sürüm (Ollama dosya özeti) kaydedilir; sonraki bir koşu aynı adda başka bir sürüm bulursa modelin farklı davranabileceğini uyarı olarak yazar.
9. **Kaydeder.** Her faz ve rol senin onun için seçtiğin modeli alır; atladığın faz ya da rol eski ayarını korur (katmanlar tek tek birleşir). Tercüman yalnız çevirdiği için araç çağıramayan model de tercüman olabilir. Kural, ayarların son hâline (eski ayar ve senin seçimin) bir kez daha uygulanır; çiğneniyorsa hiçbir şey kaydedilmez. İlerleme ve sonuç panelde ve sohbette görünür.

## Lisans ve katkı

Depoda lisans dosyası yoktur; `package.json` ve `src-tauri/Cargo.toml` da lisans alanı taşımaz.

Katkıda bulunmadan önce: her değişiklikten sonra `npm run check` koşar (derleme, testler, arayüz tip kontrolü, sızıntı ve eski iddia taraması); aynı denetim her push'ta CI'da da koşar.
