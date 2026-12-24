## 2026-12-24

- **fix(yerel model): modelin kendi hatası projenin hatası sanılmaz.**
  - Neden: openTODO'da istem modelin bağlamına sığmadı; MyGort bunu proje hatası sayıp Faz 0'da araştırma başlattı.
  - Şimdi sığmayan istem, çöken model sunucusu ve ekran kartı zaman aşımı ortam hatası sayılır: neden görünür yazılır, iş durur, projede hata aranmaz.
  - Kural 14: öteki hataların yolu aynı. Kural 15: yeni modül yok, var olan ortam hatası kuralı genişledi (`isEnvironmentError`). Doğrulama: `api-account-error.test.ts`.
- **perf(yerel model): Swift'te taslaklı yazma kaldırıldı; uzun istemde yazmayı yavaşlatıyordu.**
  - linux-ev ölçümü (openTODO'nun Faz 5'inden iki gerçek istem, 39 ve 45 bin token, sıcaklık 0, 450 token, birer koşu): dosya yazarken taslaklı 3,58, taslaksız 5,43 token/sn; dosya değiştirirken 3,43 ve 5,32. Yalnız uzun eşleşmede (32 parça) taslak: 4,88 ve 4,43.
  - Taslağın çoğu tutmadı (504'ün 61'i, 581'in 149'u). Önceki ölçüm (11,4 → 19) kısa istemdeydi; uzun istemde geçerli değil.
  - Aynı istemin cevabı ayarlar arasında harfi harfine aynı çıkmadı. Taslaksız yazma modelin kendi hâlidir, kalite kaybı yok.
  - Kural 14: öteki modeller zaten taslaksızdı. Kural 15: kod silindi (`usesDraft`), yeni modül yok. Doğrulama: `local-runtime-handoff.test.ts`.
- **fix(yerel model): aynı anda gelen iki iş birbirinin modelini kapatmaz.**
  - Neden: model, iş sıraya girmeden açılıyordu. openTODO'da şartname denetimi ile yapı planı aynı anda başladı; 43 saniyede model iki kez boşuna değişti.
  - Şimdi model, işin sırası gelince açılır (`withModel`). Dosya okuyan işler modeli iş bitene kadar elde tutar; sıra bekleme süre sınırından yenmez.
  - Kural 14: önceden okuma başka model istenince yine hemen yol verir. Kural 15: yeni modül yok. Doğrulama: `ollama-slot.test.ts`, `read-ahead.test.ts`.
- **fix(yerel model): dosyaları okuması gereken işler artık dosyaları gerçekten okur.**
  - Neden: `runClaudeCli` yerel modeli araçsız tek cevaba çeviriyordu. Yapı planı, Faz 0'ın kök neden araştırması, hata analizi, müfettiş, şartname tazeleme ve belge işi "dosyaları oku" yönergesiyle dosya görmeden cevap veriyordu. openTODO'da yapı planı 4 dakika çalıştı, plan çıkmadı.
  - Şimdi bu işler var olan salt okunur döngüden geçer (`runLocalToolLoop`): Read, Grep, Glob, CodeMap. Bash verilmez ve modele bu söylenir; hatayı komut koşarak yeniden üretme yerel modelde bugün de yoktu.
  - Sınır: 12 tur ve 15 dakika, yapı planında 6 tur ve 8 dakika. Sürenin yarısında ya da son turdan önce modele "elindekiyle bitir" denir. Token sınırında kesilen cevap hata sayılır.
  - Döngü, iş için verilmeyen aracı artık çalıştırmaz; eskiden modelin adını uydurduğu araç da çalışırdı.
  - Kural 14: ilk adım, çeviri, ders damıtma ve güvenlik incelemesi eskisi gibi tek cevap. Bulut yolu aynı. Kural 15: yeni modül yok.
  - Doğrulama: `sdk-read-loop.test.ts`. Gerçek işte daha koşulmadı.
- **fix(görsel tasarım): yerel modelde stil dosyalarını gerçekten düzenler.** Eskiden araçsız koşuyor, hiçbir şey değiştirmiyordu.
  - Yalnız stil dosyası yazabilir (öteki dosyaları araç baştan reddeder). Geri alma ve CSP denetimleri aynı.
  - Ekran görüntüsünü göremez; sohbete "görüntüye bakılmadı" yazılır, tasarımı stil ve bileşen dosyalarından okur.
  - Doğrulama: `visual-design-agent.test.ts`. Gerçek işte daha koşulmadı.
- **fix(git): yeni proje, ev klasöründeki depoya bağlanmaz; kendi deposu açılır.**
  - Neden: ev klasöründe bir depo varsa altındaki her klasör git'li sayılıyordu. İki deneme projesi de oraya bağlandı.
  - Ev klasörünün kendisinde depo açılmaz. Gerçek bir üst depo (monorepo) eskisi gibi projenin deposudur. Yarıda kalan kurulum kendi `.git`ini siler; önceden var olan ama okunamayan `.git`e dokunulmaz.
  - Kural 15: yeni modül yok (`ensureLocalGitRepo`). Doğrulama: `ensure-local-git.test.ts`.
- **fix(yerel model): kod okuyan fazlar önce proje haritasına sorar.**
  - Neden: harita aracı sunuluyordu ama hiçbir talimat onu anmıyordu. openTODO'nun Faz 5'inde 21 dosya okundu, haritaya hiç sorulmadı.
  - Şimdi harita aracı sunulan her yerel çağrıda kural ilk mesaja eklenir (`placeJobParts`). Harita cevap vermezse dosya doğrudan okunur. Sabit talimat değişmediği için önceden okunan talimatlar geçerli kalır.
- **fix(açılış): model listesini internetten arama işi yerel modelle başlatılmaz.**
  - Neden: yerel modelin interneti yok. İş her açılışta boşuna gidiyor, koşan fazla aynı anda modeli meşgul ediyordu (openTODO'da 14,7 dakika). Nedeni kayda yazılır; bulut modelde aynıdır.
  - Kural 15: yeni modül yok. Doğrulama: `job-parts.test.ts`, `model-discovery.test.ts`. Gerçek işte daha koşulmadı.
- **fix(ekran): faz koşarken ekran yenilenince doğru faz görünür, bekleyen soru silinmez.**
  - Neden: `open_project` önce açık soruyu, faz bütçesini ve bekleyen onayları sıfırlıyor, "Bir faz çalışıyor" reddini sonra veriyordu. Ekran Faz 1'de kalıyor, arkadaki soru kayboluyordu.
  - Şimdi koşan iş her sıfırlamadan önce denetlenir. Aynı proje ise hata yok: şimdiki faz, iş, kuyruk ve açık soru (onay belgesiyle) ekrana yeniden gönderilir. Başka proje ise ret aynıdır, hiçbir şey silinmez.
  - "haritasız devam" yazısı kalktı. O ileti proje haritasını değil, başka projelerin hazır senaryolarını anlatıyordu; artık bunu söylüyor.
  - Kural 14: faz koşmuyorken açılış aynı. Kural 15: yeni modül yok.
  - Doğrulama: `open-project-while-running.test.ts`. Gerçek işte daha koşulmadı.
- **fix(Faz 9): commit'lenmemiş dosyanın değişikliği yerel denetçiye "silinmiş" diye gitmez.**
  - Neden: `git diff <taban>` yalnız git'in indeksindeki dosyaları klasörden okur. MyGort'ün yazdığı ve commit'lenmeyen dosya indekste yoktur, klasörde dursa bile farkta silinmiş çıkar.
  - Şimdi fark, istek tabanı ile şimdiki ağaç arasında alınır (`getDiffSinceRef`, `snapshotWorkTree`). Gerçekten silinen dosya yine silinmiş görünür.
  - Kural 14: Faz 8'in çağrısı aynı; yeni dosyalar farka yine girmez, kodları zaten ayrıca verilir. Ağaç alınamazsa eski yol çalışır ve kayda yazılır. Kural 15: yeni modül yok.
  - Doğrulama: `git.test.ts` (hiç commit'i olmayan depo). Gerçek işte daha koşulmadı.
- **perf(yerel model): Swift 65.536 bağlamla açılır.** Kod yazarken okuduğu dosyaları daha geç unutur.
  - Neden: Faz 5'in sabit talimatı 17 bin token, eski bütçe 24.576. Dosyalara 7 bin token kalıyordu; openTODO'da geçmiş 10 dakikada üç kez kırpıldı.
  - Ölçüm (linux-ev, Swift, kartla): sunucunun kendi belleği 1,38 GB'tan 1,55 GB'a çıktı, takas artmadı. Diskteki talimat kaydı geçerli kaldı (17.171 token diskten, 64 token okundu). Okuma saniyede 33, yazma 10 token.
  - Daha ölçülmedi: 32.768 token'dan uzun bir istem. openTODO'nun kalan kısmında görülecek.
  - Kural 14: öteki modellerin sınırı 32.768'de kaldı, ayardaki sayı küçükse o geçerlidir. Kırpma bütçesi aynı sayıdan hesaplanır. Kural 15: yeni modül yok.
  - Doğrulama: `local-runtime-handoff.test.ts`. Ayar: `n_ctx` 65536 olmalı.
- **fix(yerel model): bir adımda çok dosya okunup bağlam aşılınca faz düşmez.** Kırpma, son adımın çıktılarına da uygulanır.
  - Canlı (openTODO, Faz 5, Swift): model bir adımda 12 dosya okudu, istem 34.679 token oldu, sınır 32.768. `fitLocalContext` son 4 mesaja hiç dokunmadığı için sunucu isteği reddetti.
  - Şimdi önce bir önceki adım kısalır; yetmezse son adımın sığan çıktıları sırayla kalır, kalanın yerine "bunu tek başına yeniden iste" notu konur. İlk çıktı tek başına sığmıyorsa başı kalır ve kesildiği yazılır.
  - Kural 14: sığan geçmişte ve bulut modelde istem aynı; kısalan yer sonraki turlarda değişmez. Kural 15: yeni modül yok, var olan kırpma genişledi (`trimLastStep`).
  - Doğrulama: `local-runtime-handoff.test.ts`. Gerçek işte daha koşulmadı.
- **fix(ilk adım): kabul edilmeyen cevap olduğu gibi kayda yazılır.** Bir ölçümde Swift'in ilk cevabı reddedildi, nedeni kayıtta yoktu; her ret bir tur daha demek.
  - `trace.log`: ham cevap (en çok 20 bin karakter), neden ve model. Eskiden yalnız son 300 karakter vardı, doğrulama reddinde o da yoktu.
  - Kabul edilen kararda cevaba karışan Çince, Japonca ve Korece sözcükler de yazılır (`foreign_words`); yalnız sayılır, karar değişmez.
  - Kural 14: ikinci deneme ve hata yolu aynı. Kural 15: yeni modül yok. Doğrulama: `cli-orchestrator.test.ts`.
- **feat(önceden okuma): yerel modelin üç uzun talimatı iş yokken bir kez okutulur.** İlk adım, Faz 5 ve Faz 8; ötekiler 8 bin token'ın altında.
  - Proje açılınca iş yoksa başlar. Tek token üretilir, okunan metin llama-server'ın disk önbelleğinde kalır (`readAhead`, kayıt: `~/.mygort/local-read-ahead.json`).
  - Anahtar metnin kendisinden çıkar: talimat, araçlar ya da model değişirse yeniden okunur, değişmezse MyGort'ün sürümü değişse de okunmaz.
  - İş her zaman önce gelir: istek yazılınca, faz başlayınca ya da başka model istenince durur. Yalnız ilk adımın talimatı okunuyorsa bitirilir, çünkü gelen istek zaten onu bekler.
  - Sessiz kalmaz: iş sırasında uzun talimat baştan okunuyorsa ya da diskteki kayıt tutmadıysa sohbete yazılır.
  - Önceden okunan metin ile gerçek istek aynı işlevlerden kurulur (`requestHead`, `withAgentRules`, `phase5Instruction`, `phase8Instruction`, `fixedAgentPrompt`).
  - Faz 8'in geliştirme komutu talimatın içinden "Dev command" bölümüne taşındı; talimat artık teknolojiye göre değişmez. Bu, Claude'a giden metinde de geçerlidir; bilgi aynı, yeri değişti.
  - Kural 14: bulut modelde ve kısa talimatlarda akış aynı. Kural 15: kullanıcının onayladığı hız işi; yeni modül yok, `local-models.ts` ve `index.ts` genişledi. Kayıt dosyası yeni; bozulursa ya da silinirse talimat yalnız bir kez daha okunur.
  - Doğrulama: `read-ahead.test.ts`, `job-parts.test.ts` ve linux-ev ölçümü (Swift): Faz 5'in 17.181 token'ı ilk okumada 6,7 dakika, Faz 8'in 15.678 token'ı 5,5 dakika. Sunucu kapatılıp açıldıktan sonra farklı istekle ve sahte proje yoluyla 70 ve 68 token okundu, 5 ve 4 saniye sürdü. Gerçek işte daha koşulmadı.
- **fix(önbellek): yerel modelde sabit talimat baştan okunmaz; işe göre değişen kısımlar ilk mesajın başına geçer.**
  - Bulgu (linux-ev, Swift, 24 bin token): talimat harfi harfine aynıyken diskten yüklenip 58 token okundu. Karar okunamayınca ikinci deneme talimatın sonuna uyarı ekledi ve hepsi baştan okunmaya başladı.
  - Neden: llama-server bu modellerde okunmuş metni yalnız kullanıcı mesajının başladığı yerden sürdürebiliyor. Talimatta tek harf değişse baştan okuyor.
  - İlk adımda proje durumu ve ikinci deneme uyarısı, Faz 5 ile Faz 8'de proje klasörü ve spec yolu işaretlendi. Hiçbir metin silinmedi, yeri değişti.
  - Kural 14: Claude'a giden metin aynı, yalnız işaretler silinir. Kural 15: yeni modül yok (`splitJobParts`, `placeJobParts`).
  - Doğrulama: `job-parts.test.ts` ve linux-ev ölçümü (ilk adım, Swift): talimat ilk kez okunurken 12,3 dakika (kartsız ölçüldü); sunucu yeniden açıldıktan sonra iki farklı istekle 1,1 ve 1,2 dakika, her birinde 390 kadar token okundu. Faz 5 ve Faz 8 gerçek işte daha koşulmadı.
- **fix(Gemma): okuma işi ekran kartına verilmez; uzun istemde sunucu artık çökmüyor.** Kart zaman aşımına uğruyor, bozuk sonuç sunucuyu düşürüyordu.
  - linux-ev, aynı 20.600 token'lık metin, birer koşu: eski ayar 18.552 token'dan sonra çöktü (2 zaman aşımı); kart ve `-ub 512` ile 15,1 dakika; kartsız 11,6 dakika. Son ikisinde zaman aşımı yok.
  - Bedel: kısa istem daha yavaş okunur. İlk 4 bin token 64 yerine 108 saniye, ilk 8 bin token 176 yerine 232 saniye.
  - Öteki modellerin ayarı değişmedi. Swift'te de ölçüldü: 23.800 token kartla 10,6, kartsız 11,1 dakika; kartla zaman aşımı yok, bu yüzden kart kalıyor.
  - Doğrulama: `local-runtime-handoff.test.ts` ve yukarıdaki ölçüm. MyGort'ün kendi işinde daha koşulmadı.
- **fix(yerel model): ekran kartı cevap sırasında zaman aşımına uğrarsa o cevap sağlam sayılmaz, çağrı bir kez yinelenir.** Bozuk hesap sessizce yanlış karara dönüşebilirdi.
  - Bulgu (linux-ev): Gemma'nın üç çökmesinde de çekirdek aynı anda "Fence expiration time out i915" yazmış; üçüncüsü aynı metinle bilerek yeniden üretildi.
  - Her llama.cpp cevabından sonra model bilgisayarının çekirdek kaydına bakılır (Intel, AMD ve NVIDIA kalıpları). Yeni satır varsa cevap atılır ve neden sohbete yazılır.
  - Sunucu hemen kapatılır, son sağlam bakıştan sonra yazılan istem önbelleği silinir: bozuk ara hesap yinelemeye taşınmaz. İkinci kez olursa görünür hata çıkar.
  - Çekirdek kaydı okunamıyorsa bu bir kez sohbete yazılır.
  - Kural 14: zaman aşımı yoksa çağrılar aynı; her cevaba bir kısa SSH sorgusu eklendi. Kural 15: yeni modül yok, var olan çökme yolu genişledi (`explainBrokenStream`, `local-runtime-manager`).
  - Doğrulama: `gpu-timeout-answer.test.ts` (sahte sunucuyla). Gerçek işte daha koşulmadı.
- **fix(karar merceği): yerel ekipte mercek Faz 2'nin başında, o fazın modeliyle koşar.** Kararı gözden geçiren model açık değilse iki fazladan model açılışı gerekiyordu.
  - Yeni iş kararında mercek MiniCPM5'i bekler: o model Faz 2 için nasılsa açılır, Swift'le aynı aileden değil. 60 saniyelik sınır model açıldıktan sonra başlar.
  - Hata kararında (Faz 0) ve belirli bir faza giden kararda mercek, o fazın modeli bağımsızsa onunla koşar.
  - Bulut modeli, zaten açık olan model, Faz 2'ye gitmeyen karar ya da süren başka akış: eskisi gibi hemen koşar.
  - Kayıp yok: erteleme de, koşamadıysa nedeni de (iptal, proje değişti, iş Faz 2'ye varmadan durdu, yeni karar, model açılamadı) denetim kaydına yazılır. MyGort kapanırsa bekleyen mercek yeniden koşmaz; kayıtta "ertelendi" kalır.
  - Kural 14: bulgular yine sohbete yazılır. Yeni işte artık Faz 2'nin başında yazılır ve Faz 2 onu en çok 60 saniye bekler. Kural 15: yeni modül yok, yalnız sıra değişti.
  - Doğrulama: `decision-lens-background.test.ts`, `reviewer-independence.test.ts`. Gerçek işte daha koşulmadı.
- **feat(ilk adım): isteği ilk karşılayan model Ayarlar'daki "Orkestratör ajanı" alanından gelir.** Kullanıcı kararı: "Swift olsun". 2026-06-12'deki "her zaman güçlü sınıf" kararının bu adımdaki yerini alır.
  - Neden: alanda Swift yazıyordu, kod o alana bakmayıp güçlü sınıfı (Gemma) kullanıyordu.
  - linux-ev ölçümü, aynı istek: Swift ilk seferde 11,8 dakika, birebir aynı istekle hemen ardından 0,9 dakika; Gemma'nın sunucusu bitiremeden çöktü.
  - Alan boşsa başka modele geçilmez, görünür hata çıkar (`requireReceiverModelId`). Eskiden boş alan güçlü sınıfla çalışırdı.
  - Hata analizi, hakem, çevirmen ve faz ayarı boşken kullanılan yedek aynı kaldı (`orchestratorModelId`).
  - Karar merceği yine kararı verenden başka aileden: karar Swift'e geçince mercek Gemma'ya geçti (`lensModel` güçlü sınıfa da bakar). Fazladan model açılışı aynı gün giderildi (bir üstteki girdi).
  - Kural 14: güvenlik süzgeci reddinde dengeli sınıfa geçiş aynı. Kural 15: yeni modül yok.
  - Doğrulama: `local-models-enabled.test.ts`, `reviewer-independence.test.ts`, `cli-safeguard-refusal.test.ts`. Gerçek işte daha koşulmadı.
- **fix(yerel model): model sunucusu çökerse gerçek neden sohbette yazar ve iş hemen durur.**
  - Canlı bulgu (openTODO, 2026-12-23): Gemma'nın sunucusu aynı uzun istemde iki kez çöktü. Sohbette yalnız "terminated, tekrar yaz" göründü, ilk çökmenin günlüğü ikinci açılışta silindi.
  - Yarıda kopan cevapta neden sunucudan okunur: çökme satırı ya da sürecin yokluğu. Sunucu ayaktaysa asıl hata aynen kalır. Kullanıcının durdurması çökme sayılmaz.
  - Günlük üzerine yazılmaz: bir önceki `.onceki`, son çökmeninki `.cokme` adıyla kalır.
  - Orkestratör çöken modeli aynı istemle ikinci kez denemez, aynı modeli çağıran SDK yoluna da düşmez.
  - Kural 14: öteki hatalarda ikinci deneme ve SDK yolu aynı. Kural 15: yeni modül yok.
  - Bilinen sınır: çökmenin llama.cpp'deki nedeni bu değişiklikle giderilmedi.
  - Doğrulama: `local-model-crash.test.ts`. Gerçek bir çökmede daha denenmedi.
- **fix(belgeler): boş proje açılınca belge üretimi başlamaz.** İlk istekle çakışıyor, modeli dört kez değiştirtiyordu. Ölçüt `bootstrapLivingDocs` ile aynı (`isExistingProject`). Kural 14: kodu olan projede açılıştaki tazeleme ve Faz 9 sonrası üretim aynı.
- **fix(tarayıcı modu): `.claude-artifacts` klasörü değişince MyGort sayfası yeniden yüklenmez.** Yeniden yükleme köprüye motoru durdurtuyordu.

## 2026-12-23

- **fix(yerel model): modeller sınavda ölçüldükleri ayarla başlatılır.**
  - İkisi de sınavda düşünme kapalı ölçülüp ekibe girdi; MyGort ise bayrak vermediği için düşünme açık açılıyordu. Hazır projenin güvenlik incelemesinde MiniCPM5 bir parçayı 4 ile 17 dakikada okudu.
  - Örnekleme de farklıydı: Cyber v4 0,6 yerine 1,0, Cascade 3 1,0 yerine 0,8 sıcaklıkla çalışıyordu; MiniCPM5 ile Cascade 3'te `top_k` ve `min_p`, Cyber v4'te `min_p` sınavdakiyle aynı değildi. Artık ölçülen değerler verilir.
  - Swift, Gemma ve Mistral karşılaştırıldı: düşünme düzeyi ve örnekleme zaten aynı. Bağlam sınavda 16384, MyGort'te 32768; Mistral'da bellek yüzünden 8192.
  - Kural 14: Gemma ve Muse ayarları aynı; öteki modeller bayraksız başlar. Kural 15: var olan `thinkingFlag` genişledi ve adı `measuredFlags` oldu, yeni mekanizma yok.
  - Bilinen bedel: sınavda MiniCPM5, düşünme kapalıyken yanlış yaptığı üç güvenlik sorusunun ikisini düşünme açıkken doğru yapmıştı.
  - Doğrulama: `local-runtime-handoff.test.ts`. Önceki sürümün (34df371) Mac derlemesi GitHub'da denenmedi: makine bulunamadığı için iptal oldu.
- **feat(harita): MyGort her zaman proje haritasıyla çalışır; yerel modeller de haritaya sorar.** Kullanıcı kararı: "haritasız kullanma. hep haritalı".
  - Harita (codebase-memory 0.9.0) yalnız Claude komut satırı yoluna bağlıydı ve varsayılan kapalıydı. `features.codebase_memory_mcp` ayarı kaldırıldı; kapatan ayar yok.
  - Yeni araç `CodeMap`: arama aracı (Grep) olan her yerel çağrıya sunulur. Yer, kullananlar ve kullandıkları döner; kod dönmez. Yalnız ad benzerliğinden kurulan bağlar atılır (denemede sunucuyu ön yüzün kayıt dosyasına bağlamıştı).
  - Her fazdan ve her sorudan önce tazelenir (0,1 saniye). Kayıt olayı: `project-map`.
  - Faz 9: değişen dosyalara doğrudan bağlı olanlar haritadan da listeye girer; modele sorulmaz.
  - Açılmazsa bir kez yeniden kurulur, yine olmazsa faz başlamaz ve iş görünür durur. Eskiden sessizce aramaya düşüyordu.
  - Kurulum: paketin kendi betiği kullanılmıyor, çünkü sağlama listesine ulaşamayınca uyarmadan kuruyordu. Arşiv doğrudan indirilir ve koddaki sabit sağlamayla karşılaştırılır.
  - Kural 14: Claude yolu aynı haritayı kullanmayı sürdürür. Kural 15: kullanıcı bu mekanizmayı istedi; yeni modül yok, var olan `codebase-memory-setup.ts` genişledi.
  - Doğrulama: `codebase-memory-setup.test.ts`; gerçek program bir proje kopyasında denendi. Gerçek işte daha koşulmadı.
- **fix(hazır proje): seçim sırası, seçilme nedeni ve güvenlik incelemesi.**
  - Sıra (kullanıcı onayladı): aynı teknoloji, aynı tür, işlevce en benzer; eşitlikte küçük ve temiz olan. Neden seçildiği ve farkı sohbete ve kayda yazılır.
  - Hazır projeler klasörü boşsa, okunamıyorsa ya da kopya yarıda kalırsa sıfırdan başlanmaz; yarım kopya silinir ve iş görünür durur.
  - Bilgi dosyasına güvenlik incelemesinin tarihi ve içerik özeti girer; dosyalar değişince inceleme geçersiz olur ve MyGort uyarır.

- **fix(hazır proje): yeni proje aynı teknolojideki bitmiş projeden başlar; bu yol bugüne kadar hiç uygulanamıyordu.**
  - Neden: `applyPrototype` üç yerde sessizce vazgeçiyordu. Teknolojiyi `.mygort/spec.md` dosyasından okuyordu, ama yeni projede şartname başka yerde; o dosya varsa da proje "var olan" sayılıyordu; boş projede stack `unknown` olduğu için hiç bakmıyordu.
  - Seçim: parmak izinin birebir aynı olması gerekmez (`selectPrototype`). En yakını seçilir: önce proje tipi ve çerçeve, sonra çalışan ve ölçü bütünlüğü temiz olan. Çerçeve ayrıysa farklı parçalar istenene çevrilir. Yalnız dil aynı olmalı: başka dilin dosyaları projenin teknolojisini yanlış tanıtır. O dilde proje yoksa sohbette ve kayıtta (`prototype-cache-none`) görünür, proje sıfırdan yazılır.
  - Yer: Faz 5 başından Faz 4 onayının sonrasına, yapı planından önceye alındı (`runStructureCheckpoint`). Plan kopyalanan dosyaları görür; istenmeyeni `delete` ile MyGort'e sildirir. Arayüzü olmayan projeler de yararlanır.
  - Okuma: istek tabanı kopyadan sonra yenilenir; Faz 9 ve 13 kopyayı değil değişeni okur. Temiz ölçülmemiş projede taban yenilenmez, bütün dosyalar yeni kod gibi incelenir.
  - Kopyalanmayanlar (`isStarterFile`): sır ve veritabanı dosyaları, eski testler, `devs/`, `features/`, belgeler. Hata klasörünün kodu kopyalanır, kayıtları kopyalanmaz.
  - Kayıt yeri `prototypes/` (herkese açık depo) yerine `~/.mygort/prototypes`; depodakiler okunmaya devam eder.
  - Kural 14: var olan projeye yine uygulanmaz, dosya ezilmez, yarım koşu kaydedilmez. Bitmiş ama yeşil olmayan koşu yine yalnız iskelet olarak kaydedilir.
  - Kural 15: yeni modül yok.
  - Doğrulama: `prototype-cache.test.ts`. Gerçek işte daha koşulmadı.

- **perf(Faz 5, Faz 8): işe göre değişen şartname yolu talimatın sonuna indi; sonraki işte talimat diskteki okumadan gelir.**
  - Neden: yol talimatın başındaydı. Sunucu yalnız baştan aynı olan kısmı yeniden kullanabildiği için her iş 15 bin token'ı baştan okuyordu.
  - linux-ev ölçümü (Swift, Faz 5 talimatı, art arda iki iş): ikinci işin ilk okuması 290 → 57 saniye. İlk işte kazanç yok. Faz 8'de ortak baş 45.881 karakterin 308'inden 45.063'üne çıktı, süresi ölçülmedi.
  - Faz 5 gereken dosyaları tek cevapta ister, elindeki değişmemiş dosyayı yeniden okumaz (todo denemesinde 52 okumanın 28'i tekrardı). Etkisi gerçek işte daha ölçülmedi.
  - Denendi, geri alındı: Faz 9'da kodu merceğin önüne almak altı merceği 492 saniyeden 211 saniyeye indirdi, ama 13 soruda iki hatayı yanlış anlattı. Denetim kalitesi düştüğü için eski sıra kaldı.
  - Kural 14: talimatın kuralları aynı, yalnız yolun yeri değişti.
  - Kural 15: yeni modül yok.

- **perf(yerel model): Swift var olan dosyayı değiştirirken metinde geçen parçaları taslak olarak kullanır.**
  - `usesDraft`: yalnız Swift'te `--spec-type ngram-map-k`. Başka modelde ölçülmedi, bazı mimariler desteklemeyebilir.
  - linux-ev ölçümü (aynı istem, sıcaklık 0, ikişer koşu, 450 token): dosya değiştirirken yazma 11,4 → 19 token/sn, toplam 55 → 39 saniye; yeni dosya yazarken fark yok. Cevaplar birebir aynı. `ngram-mod` ve `ngram-simple` aynı düzeyde ya da biraz yavaş.
  - Kural 14: ayarı tanımayan eski llama-server taslaksız açılır, bu kayda yazılır. Öteki modellerin açılışı aynı.
  - Kural 15: yeni modül yok.
  - Doğrulama: `local-runtime-handoff.test.ts`.

- **perf(yerel model): uzun konuşmada geçmiş toplu kısaltılır; model her adımda konuşmayı baştan okumaz.**
  - Neden: bağlam dolunca her adımda bir eski mesaj daha kısaltılıyordu. İstemin başı her adımda değiştiği için sunucunun sakladığı metin işe yaramıyor, kalanı baştan okunuyordu.
  - `fitLocalContext`: bütçe aşılınca geçmişe kalan yerin yarısına kadar kısaltır; sonraki adımlarda kısaltma yeri değişmez. Yer saklanmaz, geçmişten her adımda aynı biçimde hesaplanır.
  - Kısaltılan adımda dosya yolu gibi kısa alanlar kalır; model hangi dosyayı okuduğunu ve yazdığını bilir. Uzun içerik "gerekirse yeniden oku" notuna döner.
  - Token tahmini (`approxTokens`) karakter / 3 yerine karakter türüne göre: 61 gerçek dosya parçasında gerçeğin 0,91 ile 1,12 katı; eskisi 0,74 ile 1,46 arasındaydı.
  - linux-ev ölçümü (Swift, aynı konuşma, küçültülmüş bütçe, ilk istekten sonraki yedi adım): 550 → 224 saniye.
  - Kural 14: ilk mesaj ve son dört mesaj yine olduğu gibi kalır, sığan geçmişe dokunulmaz, kısaltınca da sığmayan istemde sunucunun hatası görünür. Bulut modelde geçmiş aynen gider.
  - Kural 15: yeni modül yok; var olan işlev yeniden yazıldı.
  - Doğrulama: `local-runtime-handoff.test.ts`. Gerçek bir işte koşulmadı.

- **refactor(fazlar): yedek modeller kaldırıldı; açılamayan model işi görünür biçimde durdurur.**
  - Neden (Ümit): yedek model fikrinden vazgeçildi. Her yedek ayrı bir "kim yazdı, kim denetledi" birleşimi doğuruyordu; kuralları bunların hepsinde tutmak kodu ve ayarı büyütüyordu.
  - Fazın modeli açılamazsa ya da Faz 9 ve 13'ün denetçisi okuyamazsa iş "model açılamadı" iletisiyle durur (`stopIfModelUnavailable`, kayıtta `phase-model-unavailable`): hata analizi, onarım, kendiliğinden yeniden koşma ve başka modele geçiş yok.
  - `phase_backups`, `BACKUP_MODEL_EVENT`, `backupStep` ve ekrandaki yedek seçicisi silindi. `backupViolations` yerine `reviewerViolations`: Faz 9'a kodu yazmamış iki ayrı aile kalmıyorsa ayar kaydedilmez.
  - Kural 14, eski davranış → şimdi: ilk denemesi geçmeyen fazı yedek devralırdı → her zamanki hata analizi ve onarım yolu. Model açılmazsa yedek geçerdi → iş durur. Okuyamayan kod denetçisinin yerine yedek okurdu → Faz 9 durur. Testler okunamazsa inceleme kısmi geçebiliyordu → durur. Faz 13'te yerel göz okuyamazsa yedek yoksa sonsuza dek beklenirdi → altı denemeden sonra durur; bulut modelde bekleme sürer. Eski ayar dosyasındaki `phase_backups` okunmaz ve ilk kayıtta düşer. Eski maliyet kayıtlarındaki `backup` alanı artık gösterilmez.
  - Kural 15: yeni modül yok; silinen satır eklenenden çok.
  - Doğrulama: `reviewer-independence.test.ts` (eski `phase-backup.test.ts`), `phase-9-local-code.test.ts`, `security-review.test.ts`, `persist-selected-models.test.ts`. Gerçek modelle koşulmadı.

- **fix(yerel model): belleğe sığan modeller 32768 bağlamla açılır; istem bütçesi modelin gerçek bağlamından hesaplanır.**
  - Neden: llama-server her modeli 16384 ile açıyordu, geçmişi kırpan kod ise ayardaki 32768'e bakıyordu. Faz 5'in ilk isteği 17-18 bin token (todo denemesi, 2026-12-21), yani daha başta sığmıyordu; yedek model de aynı sınırla açılıyordu.
  - 32 GiB'a kadar olan modelde sınır 32768 (`LLAMA_MAX_CTX`), daha büyüğünde (Mistral) 16384 (`LLAMA_CPU_MAX_CTX`).
  - Bütçe modele göre (`localInputBudgetTokens(model)`), başlatma planıyla aynı hesaptan (`llamaContextTokens`); ayrıca tutulan sayı yok.
  - Aynı model önceden kısa bağlamla açık kalmışsa sunucu bir kez yeniden açılır.
  - Kural 14: ayardaki bağlam daha küçükse o geçerli. Mistral'ın açılışı aynı, ama geçmişi artık sunucuya sığacak kadar kırpılır. Gemma ve Muse incelemede bir seferde daha çok kod okur.
  - Doğrulama: `local-runtime-handoff.test.ts`.

- **feat(kayıt): her fazda hangi görevi hangi modelin yaptığı kayda ve ekrana yazılır.**
  - Neden (Ümit): "her aşamada kullanılan LLM model adını kaydetsinler". Eskiden faz başına yalnız model adı ve jeton vardı; görev yoktu, modelsiz faz boş kalıyordu, yerel denetçi ve merceklerin tek atışlık çağrıları hiç yazılmıyordu.
  - `.mygort/cost.jsonl` satırına `calls` eklendi: görev (yapan, onarım, denetçi, hakem, mercek, kırıcı test, hata analizi, orkestratör, çeviri, yardımcı), model, çağrı sayısı, süre, başarısız çağrı ve nedeni. Model adı ayardan değil, cevabı veren sunucunun bildirdiği addan gelir; ad gelmezse istenen model yazılır. Boş liste "model yok" demektir.
  - Yedek devraldıysa `backup` (kim kimin yerine, neden), yerel modelin açılması beklendiyse `load_ms` yazılır.
  - Ekran: token çizelgesinde her fazın altında görev ve model satırları.
  - Kural 14: eski kayıtlar aynen okunur. Yarım kalan faz artık durdurulunca ve uygulama kapanınca da yazılır. Modelsiz Faz 6 süresiz yazılır, süre tahminine girmez. Yerel tek atış çağrıları artık jeton toplamına da girer.
  - Kural 15: yeni modül ya da kayıt dosyası yok; `agent-cost-context.ts` ve maliyet kaydı genişledi.
  - Doğrulama: `model-call-ledger.test.ts`. Gerçek modelle koşulmadı.

- **fix(Faz 13): onaran model kendi onarımını tek başına kapattıramaz.**
  - Neden: bulguya baştan "yok" diyen göz ile onarımı yazan aileden göz birlikte "kapandı" deyince bulgu kapanıyordu; gerçekte karar yalnız onaranındı.
  - Kapanış için en az bir tanık gerekir: onaranın ailesinden olmayan ve bulguya baştan inanmamış sayılmayan göz (sonradan "var" derse tanık sayılır). Tanık yoksa hakem karar verir; hakem yoksa ya da onaranın ailesindense beklenmeden var olan soru yolundan kullanıcıya sorulur.
  - Soruya yalnız bu durumda "Açık kapandı, devam et" seçeneği eklenir: iki göz de "yok" diyor, onarılacak bir şey kalmadı. Açık duruyor diyen bir göz varsa bu seçenek yoktur (kural 14: güvenlik bulgusu kabul edilerek geçilmez).
  - Kural 15: yeni denetçi, kapı ya da ayar yok.
  - Doğrulama: `security-review.test.ts`. Gerçek modelle koşulmadı.

- **fix(Faz 13): açığı arayan model kendi onarımını okumaz, iki göz anlaşamazsa iş sonsuza dek dönmez; karar merceği kararı verenden ayrı.**
  - Neden: kural "kimse kendi işini tek başına denetlemez". Faz 13'ün onarımını Faz 13'ün modeli yazıyor, sonra "kapandı" diyordu. Karar merceği de yerel ekipte kararı veren güçlü sınıfın modeliyle koşuyordu.
  - Onarımı artık Faz 8'in modeli yazar (`codeWriterPhase`), Faz 8 yedeğe geçtiyse yedeği. Yeni ayar yok.
  - Hata düzeltmesi: iki göz de kodun bir yerini yazan ailelerdense (Mistral Faz 7, Swift Faz 8) hiçbir bulgu kapanamıyordu, iş sonsuza dek dönerdi. Artık iki ayrı aile birlikte "yok" derse kapanır; tek aile yine kapatamaz.
  - Sınır: Faz 13'ün süre bütçesi yok ve döngü kırıcı onu kapsamaz. Kapıyı düşüren tek şey iki gözün anlaşmazlığıysa üç onarımdan sonra (`STANDOFF_REPAIRS`) yeni onarım başlamaz; iki modelin gerekçesi gösterilip kullanıcıya sorulur ("Tekrar analiz et" ya da "Dur"). Bulguyu yok sayan seçenek yoktur, oto-cevap bu soruyu yanıtlamaz.
  - Faz 13'te "Tekrar analiz et" artık güvenlik kapısı olarak sorar; önceden "çözmeden devam et" seçeneği çıkabiliyordu.
  - Karar merceği: rolün modeli yerelse Faz 1'in modeli, o da aynı ailedense dengeli sınıf okur. Şartname merceği değişmedi.
  - Kural 14: iki gözün de gerçek dediği bulguda onarım eskisi gibi sınırsız sürer; araç taraması da bulgu verdiyse sınır işlemez. Bulut mercek modelinde karar merceği aynı. İkinci göz ayrıca seçilmemişse sınır ve kapanma kuralı değişmez, onarım yine Faz 8'in modeline geçer.
  - Kural 15: yeni modül, denetçi ya da ayar yok; var olan inceleme ve soru yolu genişledi.
  - Doğrulama: `security-review.test.ts`, `phase-backup.test.ts`. Gerçek modelle koşulmadı.

- **feat(yerel model): llama-server okuduğu metni diskte saklar; model değişip geri gelince aynı baş yeniden okunmaz.**
  - Neden: fazlar arasında model değişiyor, her dönüşte aynı uzun metin baştan okunuyordu.
  - linux-ev ölçümü (6-8 bin tokenlik istem, ilk okuma → model kapanıp açıldıktan sonra aynı istem, toplam süre, açılış hariç): Swift 101 → 4 saniye, Gemma 170 → 5, Mistral 463 → 16. Yalnız başı aynıysa: Swift 42, Gemma 64, Mistral 169 saniye.
  - `--cache-disk` (en çok 20 GB ve boş yerin en çok yarısı, dolunca en eskisi silinir) yalnız destekleyen sürümde verilir; desteklenmiyorsa ya da klasör yazılamıyorsa eskisi gibi açılır ve nedeni çıktıda yazar.
  - Kural 14: kapatma artık 5 yerine en çok 60 saniye bekler (diske yazsın diye), sonra eskisi gibi zorla kapatır; ölçümde kapanış en çok 2 saniye sürdü. Öteki başlatma ayarları aynı. Kural 15: yeni modül yok.
  - Doğrulama: `local-runtime-handoff.test.ts`; ölçüm elle açılan llama-server ile yapıldı, MyGort içinden henüz koşulmadı.

- **feat(faz dağılımı): her faza yedek model, Faz 9'a ikinci kod denetçisi, Faz 13'e hakem; kimse kendi ailesinin işini tek başına denetlemez.**
  - Neden: kullanıcı "Fazlar bu haliyle bütün kurallarımıza uyuyor mu?" diye sordu ve her iş için bir asıl, bir yedek model istedi. Yedek devreye girince denetçi kodu yazanla aynı aileden kalabiliyordu.
  - Yedek (`selected_models.phase_backups`): asıl model açılmazsa ya da ilk denemesi denetimden geçmezse fazı o istekte yedek yapar; geçiş sohbette ve `phase-backup-model` kaydında görünür. Yedek de geçemezse iş durur, buluta kendiliğinden geçilmez. Faz 13'te bulgu çıkması başarısızlık sayılmaz, yedek yalnız göz okuyamayınca gelir. Oto-cevap kapalıyken Faz 10 ve sonrasında karar kullanıcıdadır.
  - Faz 9 (`review_second_model`): kodu yazmamış iki aile okur, bulguyu onu bulmayan sınar, okuyamayanın yerine Faz 9'un yedeği geçer. Test bulgusu ancak bulmayan iki model yanlış derse düşer. Akış sonundaki incelemede Faz 9'dan sonra değişen testler de okunur.
  - Faz 13 (`security_arbiter_model`): ikinci göz ayrıca seçilmişse tek model bulgu düşüremez; hakem karar verir, hakem yoksa bulgu gerçek sayılır. Düzeltilen açık ancak iki göz de yok derse kapanır. Kodu yazanın ailesinden göz kodu tek başına okuyamaz.
  - Kod yazan her ajanın modeli kayda geçer (`code-writer-model`); denetçi, kırıcı testlerin yazarı ve test okuru bu kayıttaki herkesten ayrı seçilir. Aynı işlevler ayar kaydında bütün yedek birleşimlerini dener, denetçisiz iş bırakan ayarı reddeder.
  - Faz 14, 15 ve 16 artık denetleyen değil düzelten fazdır (kapıyı test aracı ölçer); kodu yazan model orada düzeltebilir. Şartname merceği küçük şartnamelerde de koşar, şartnameyi yazanla aynı aileden olamaz; yerel mercek modeline beş kat süre verilir.
  - Kural 14: yeni alanlar boşsa yedek, ikinci denetçi ve hakem yolları hiç çalışmaz. Alanlar boşken de değişen dört şey: şartname merceği her şartnamede koşar (önceden küçükler atlanıyordu); Faz 8'i iki model yazdıysa denetçi ikisinden de ayrı seçilir; test denetçisi seçiliyse sonradan değişen testler de okunur; ayrı seçilmiş ikinci gözün "yanlış" demesi tek başına bulguyu düşürmez. Faz 14-16 modeli Faz 8'le aynı aileden diye reddedilmez; onların düzeltmesini Faz 9'un denetçileri okur.
  - Kural 15: kullanıcı bu dağılımı, yedekleri ve denetçileri açıkça istedi. Yeni modül, depo ya da kapı türü yok; var olan Faz 9 motoru, Faz 13 incelemesi ve `failPhase` yolu genişledi. `specIsConsequential` silindi.
  - Doğrulama: `phase-backup.test.ts` kuralı bütün yedek birleşimlerinde gerçek seçim işlevleriyle dener; `phase-9-local-code.test.ts`, `security-review.test.ts`. Gerçek modelle koşulmadı.

- **feat(Faz 5, 8, 9): elle güncellenmesi hatırlanacak değer bırakılmaz.**
  - Neden: kullanıcı "Tarihi elle yazmak unutulur" cümlesi için "bu hassasiyeti de yakalamalı bizim ekip" dedi. Elle yazılmış güncellenme tarihi, sayı ya da listenin ikinci kopyası zamanla eskir.
  - Kod yazan ajanların ortak talimatına `HAND_KEPT_VALUE_RULE` eklendi: değer kaynağından türetilir ya da kaynağı değiştiren adımda üretilir; türetilemiyorsa ajan son mesajında adıyla söyler. Faz 9'un bakım kolaylığı merceği aynı cümleyle arar, yalnız bu istekte eklenmişse yazar.
  - Kural 14: öteki mercekler ve yazma aracı olmayan ajanların talimatı aynı. Kural 15: yeni denetçi, kapı ya da modül yok; var olan talimat ve mercek genişledi.
  - Doğrulama: `shell-written-files.test.ts`, `phase-9-duplicate-request.test.ts` (metin sınanır). Gerçek modelle koşulmadı.

- **feat(yerel model): Muse Glimmer en düşük düşünme düzeyiyle başlatılır.**
  - Neden: kullanıcı Muse Glimmer'ı ekibe aldı (Faz 9'da testleri inceleyecek). Düşünmesi tamamen kapanmıyor; `xhigh` düzeyinde tek soru 40 dakika sürdü, en düşük düzeyde altı zor görevin altısı 20 dakikada doğru çıktı.
  - llama-server `--reasoning-effort low` ile açılır. `startsWithoutThinking` yerine bayrağı veren `thinkingFlag` geldi.
  - Kural 14: Gemma 4 aynen `--reasoning off` ile, öteki modeller bayraksız başlar. Kural 15: yeni modül yok, var olan işlev genişletildi.
  - Doğrulama: `local-runtime-handoff.test.ts`. Muse MyGort içinden henüz koşulmadı.

- **feat(Faz 8): kodu kırmaya çalışan testleri yerel model de yazıp koşabilir.**
  - Neden: güçlü katman yerel modelse düşman testi çağrısı araçsız gidiyordu; model dosya açamıyor, test yazamıyor, koşamıyordu.
  - Şimdi yerel denetçi, Faz 8'in kod yazarıyla aynı araçlı döngüde koşar. Modeli Faz 8'in seçili modeli değil güçlü katmandır; kodu yazan model kendi kodunu kırmaya çalışmaz. İstekte değişen üretim dosyalarını dosya araçlarıyla değiştiremez. Süresi 75 dakika, en çok 50 turdur; aşılırsa ya da kullanıcı durdurursa "koşmadı" diye görünür yazar.
  - Kural 14: bulut modelin çağrısı, istemi ve süresi aynı; API kipinde bulut modeli yine koşmaz, yerel model koşar. Tam takım koşusu ve karalama temizliği ikisinde de aynıdır. Kural 15: yeni modül ve yeni denetçi yok, var olan araçlı döngü kullanıldı.
  - Doğrulama: `adversarial-local.test.ts` (sahte model cevapları, gerçek dosya araçları). Gerçek yerel modelle koşulmadı.

- **fix(test): eski kalmış dört test güncel davranışa uyduruldu; iki boyut aşımı giderildi.**
  - Testler 4 bitin altındaki modellerin önerilmemesini (2026-12-21 kararı) ve yerel modelin uzun faz bütçesini bilmiyordu; davranış değişmedi.
  - `executeAgentDecision` içindeki hafıza önerisi `proposeMemory` işlevine, `md2html.mjs` içindeki blok ayırıcı `md2html-blocks.mjs` dosyasına taşındı. Kural 14: HTML çıktısı bire bir aynı. Kural 15: yeni dosya var olan betiğin bir parçasıdır, boyut sınırı için ayrıldı.

## 2026-12-22

- **feat(Faz 9): kodu bir model, bu istekte yazılan testleri başka bir model inceleyebilir.**
  - Kullanıcı kararı: "Evet, böl". Altı mercek üretim koduna bakıyordu; yeni yazılan testlerin gerçekten bir şey sınayıp sınamadığına bakan mercek yoktu.
  - Yeni ayar alanı `selected_models.test_review_model` (Ayarlar → Modeller, "Testleri inceleyen model"). Seçiliyse Faz 9'a yedinci mercek eklenir: yalnız bu istekte eklenen ya da değişen test dosyalarını okur; bulgusunu Faz 9'un kod denetçisi sınar.
  - Seçilen model testleri yazan modelle aynıysa ya da aynı aileden bir yerel modelse testleri kod denetçisi inceler ve sohbette yazar. Mercek koşamazsa inceleme "KISMİ" görünür. İncelenecek test yoksa ya da test listesi hesaplanamadıysa sohbette yazar.
  - Kural 14: alan boşsa Faz 9 aynen altı mercekle koşar. Akış sonundaki odaklı inceleme ve API kipi değişmedi; ikisinde de test merceği yok. Kural 15: kullanıcı bu denetçiyi açıkça istedi. `phase-9-test-review.ts` yeni: motor ve `Phase9Controller.run` boyut sınırında, burada yalnız merceğin metni ve model seçimi var; koşu, bulgu biçimi ve çürütücü var olan motordur.
  - Doğrulama: `phase-9-local-code.test.ts`, `persist-selected-models.test.ts`. Gerçek modelle koşulmadı.

- **fix(yerel model): "üreten denetleyemez" kuralı ince ayarlı modelin ailesini doğru tanır.**
  - Neden: aile, model adının ilk kelimesinden bulunuyordu. "swift-qwen4" ile "qwen4-cyber" ayrı aile sayılıyordu; Swift'in yazdığı koda Faz 13'te yine Qwen4 bakabiliyordu. Kullanıcı kararı: kural düzelsin.
  - Şimdi adda geçen ilk bilinen aile alınır (NemoChonk, Mistral sayılır); bilinen aile yoksa eskisi gibi ilk kelime. Arka uç ile arayüzün aynı sonucu verdiği testte sabittir.
  - Kural 14: adı ailesiyle başlayan modellerde sonuç aynı. Kayıtlı ayarda aynı aileden bir çift varsa sonraki faz modeli kaydı nedeniyle birlikte reddedilir. Bilinen aileler listesi elle tutulur: listede olmayan yeni bir aile, adı ailesiyle başlamıyorsa tanınmaz. Kural 15: yeni modül ve yeni kapı yok, var olan kural sıkılaştı.
  - Doğrulama: `llm-advisor.test.ts`.

- **feat(yerel model): plan ve güvenlikte ikinci göz büyük bir yerel modele verilebilir.**
  - Neden: kullanıcı planı ve Faz 13'ün ikinci gözünü Concise Mistral 95B'ye vermek istedi. Plan çağrısının süresi 2-3 dakikaydı; saniyede 5 token yazan model yetişmezdi. İkinci gözün ayrı ayarı yoktu.
  - Yeni ayar alanı `selected_models.security_second_model` (Ayarlar → Modeller, "Güvenlikte ikinci göz"). Plan modeli yerelse süre 20 dakikadır.
  - 32 GiB üstü llama.cpp modelinin bağlam sınırı 8192'den 16384'e çıktı, ağırlıkları diskten eşlenir (`-lm mmap --no-repack`): model linux-ev'de bu ayarla ölçülmüştü; 8192'de çıktı payı düşünce isteme yer kalmıyordu.
  - Kural 14: alan boşsa ikinci göz eskisi gibi Faz 9'un denetçisidir; birinci gözle aynı model seçilirse var olan kural başka model bulur. Bulut plan modelinin süresi aynı. Kural 15: yeni modül ve yeni denetçi yok, var olan ikinci gözün modeli seçilebilir oldu.
  - Doğrulama: `plan-mode`, `security-review`, `persist-selected-models` ve `local-runtime-handoff` testleri. Plan ve Faz 13 gerçek Mistral ile koşulmadı.

- **fix(Faz 9): yerel model risk incelemesinde artık kodun kendisini görür.**
  - Neden: yerel modelin dosya açma aracı yok; Faz 9'un bulucuları ve çürütücüsü ona yalnız değişen dosyaların adlarını veriyordu, inceleme kodu görmeden "temiz" diyebiliyordu. Çağrı sınırı da (150 ve 120 saniye) yerel modele kısaydı.
  - Şimdi değişen üretim dosyaları satır numarasıyla isteme konur; gerileme merceği ayrıca bu dosyaların ve eski testlerin farkını görür. Sığmayan demet bölünür, model başka kaynak dosyayı `need_files` ile ister, çağrı sınırı 20 dakikadır. Bağlam metinleri yerel modelde kısaltılır; kesilen yer metinde yazar.
  - Kod verilemediyse ya da inceleme durdurulduysa Faz 9 geçmez. Bir mercek kodun bir kısmını okuyamadıysa başarısız sayılır (var olan "KISMİ" uyarısı), okuduğu kısmın bulguları kalır. Eski test hükmü yalnız o testin farkını gören demetten alınır.
  - Faz 13 aynı yardımcıları kullanır; kod payı artık llama-server'ın gerçek bağlamına (en çok 16384) göre hesaplanır, uzun kapsam metninin sonu da korunur.
  - Kural 14: bulut modeller aynı istemle ve araçlarla koşar (testte sabit). Kural 15: yeni denetçi yok. `review-code.ts` Faz 13'ün yardımcılarının ortak yeridir; `phase-9-local-code.ts` yeni, çünkü Faz 9 motoru tek çağrı varsayıyor, demetleme ve birleştirme orada yoktu.
  - Doğrulama: `phase-9-local-code.test.ts`; ayrıca linux-ev'deki Gemma 4 ile küçük bir örnekte doğruluk merceği konulan hatayı 56 saniyede buldu. Bütün Faz 9 gerçek modelle koşulmadı.

- **fix(test): test koşusu artık gerçek bilgisayarı taramaz ve şifre penceresi açmaz.**
  - Akış testi (`pipeline-e2e`) ilk açılış taramasını gerçekten başlatıyordu; tarama macOS şifre penceresini açtı ve silinmiş GPU bellek sınırını geri yazdı (2026-12-22 15:04).
  - `startAutoLlmAdvisor` testte başlamaz; `raiseGpuLimit`in gerçek koşucusu testte `osascript` çalıştırmaz. Kural 14: uygulamanın kendi davranışı aynı. Kural 15: yeni modül yok.

- **feat(yerel model): "Bu bilgisayarda çalıştır" anahtarı; kapalıyken MyGort bu bilgisayarda yerel model çalıştırmaz ve kurmaz.**
  - Kullanıcı kararı: "Mac'te hiçbir şey olmasın. Açık kaynak model ya da runtime'la ilgili." Modeller Linux makinesinde çalışır.
  - Yeni ayar alanı `local_models.this_computer` (yoksa açık). Kapalıyken: Rust kabuğu paketteki Ollama'yı başlatmaz; adresi bu bilgisayar olan `ollama:` ve `llama:` modelleri ile bütün `splash:` modelleri başlamadan görünür hatayla durur; Ollama indirmesi, Splash kurulumu ve GPU bellek sınırı yapılmaz; LLM önerisi Ollama adresi bu bilgisayarsa başlamadan durur.
  - Kural 14: ayar açıkken (varsayılan) davranış aynı. Kapalıyken uzak Ollama ve llama.cpp aynen çalışır. "Yerel modeller Pasif" ayarı değişmedi. Kural 15: yeni modül yok, var olan yerel model ayarına bir alan eklendi.
  - Doğrulama: `this-computer-off.test.ts` ve Rust birim testi. Kurulu uygulama yeniden derlenmedi.

- **feat(Faz 13): güvenlik incelemesi Faz 9'dan Faz 13'e taşındı; açıklar kapanmadan sonraki faza geçilmez.**
  - Kullanıcı kararı: "Güvenlik incelemesi faz 9'da yapılmayacak. Yanlış olmuş orası. Güvenlik incelemesi güvenlik fazında yapılacak." ve "durmaması lazım. güvenlik açıklarının kapatıldığına emin olur ve ondan sonra fazlar devam eder."
  - Faz 9'dan `security` ve `stride` mercekleri çıktı (altı mercek kaldı); API kipinin şablonundan (`phase-09-risk.md`) aynı iki eksen çıktı.
  - Faz 13: araç taramaları aynen, ardından yeni `security-review.ts` (akış bağı `security-review-gate.ts`). Birinci göz Faz 13'ün modeli (güvenlik, sonra STRIDE), ikinci göz Faz 9'un denetçi modeli (aynıysa başka model); her bulguyu onu bulmayan model çürütür. Doğrulanan bulgu `[security-review]` bloğuyla kapıyı düşürür ve var olan düzeltme yoluna girer.
  - Kod isteme konur: yerel modelin tek atış çağrısında dosya okuma aracı yok. Model başka bir kaynak dosyayı `need_files` ile isteyebilir; sığmayan istem bölünür.
  - Durmaz: yanıt gelmezse 15 saniyeden 5 dakikaya artan beklemeyle yeniden dener, üç başarısızlıkta öteki modele geçer. Hesap ya da kota hatası var olan bekle ve devam et yoluna gider. Faz 13'ün 15 dakikalık süre bütçesi kaldırıldı; yalnız süre tahmininin tabanı olarak kaldı. Üst süre sınırı artık yok.
  - Yeniden koşuda yalnız içeriği değişen dosya yeniden okunur, açık bulgular güncel koda karşı yeniden sınanır. Bellek süreç içidir; MyGort yeniden açılırsa inceleme baştan yapılır.
  - Kural 14: kapsam dışı koruma sorusu (prompt 224) Faz 13'te aynı kanaldan sorulur. Akış sonundaki odaklı Faz 9 incelemesinin güvenlik kısmının yerine, Faz 13'ten sonra değişen dosya Faz 13'e geri döner. Hükmü okunamayan bulgu Faz 9'da düşerdi, Faz 13'te gerçek sayılır. Yabancı projede "Oto-cevap" kapalıyken düzeltme kararı yine kullanıcıya sorulur. Eksik tarama aracı uyarısı aynen: model incelemesi aracın yerine geçmez.
  - Kural 15: kullanıcı bu taşımayı açıkça istedi. Yeni modül Faz 9'un iki güvenlik merceğinin yerine geçer; bulgu biçimi, kurallar, çürütücü ve tekilleştirme Faz 9 motorundan gelir. Motorun kendisi taşıyamadı: tek modelle ve dosya okuma aracıyla koşuyor, hüküm okunamayınca bulguyu düşürüyor.
  - Doğrulama: `security-review.test.ts` (sahte modelle) ve akış testleri. Gerçek modelle henüz koşulmadı.

- **fix(yerel model): Gemma 4 llama.cpp'de düşünme kapalı başlar; zor testte 16 dakikada 0 yerine 10 dakikada 6 görevi doğru bitirdi.**
  - Neden: Gemma 4'ün şablonunda düşünme varsayılan olarak kapalıdır, llama-server ise `--jinja` ile kendiliğinden açar. Açıkken model doğru cevabı erken buluyor, sonra aynı cevabı onlarca kez yeniden kontrol ediyordu.
  - `llamaStartScript`: adı `gemma4` içeren modele `--reasoning off` eklenir (yeni saf `startsWithoutThinking`). İstekteki `thinking` alanı bunu ezmez, yalnız bütçe koyar (llama.cpp ca717f3 kaynağından okundu).
  - Ölçüm (linux-ev, 20/30 watt, 6 görev, birer deneme): kapalı 6/6, 628 sn; açık 0/6, 956 sn sınırında ilk görevdeyken durduruldu. Ölçüm aynı ayarı yapan `--chat-template-kwargs '{"enable_thinking": false}'` ile yapıldı.
  - Kural 14: öteki modeller aynı komutla başlar; Gemma 4 Ollama'da eskisi gibi çalışır. Kural 15: yeni mekanizma yok, var olan başlatma komutuna modele bağlı bir bayrak eklendi.
  - Test ve `npm run check` koşulmadı; `tsc --noEmit` temiz, üretilen komut beş model adıyla elle denendi. MyGort'un kendisi Gemma 4'ü bu bayrakla henüz canlı açmadı.

- **perf(yerel model): katman başına büyük tablo diskte kalır; Qwen4 40 yerine 18 saniyede açılır.**
  - Neden: tümleşik ekran kartında llama-server varsayılan olarak bütün dosyayı belleğe kopyalıyordu; Qwen4 açıkken 1 GB'tan az yer kalıyor ve yaklaşık 3 GB takasa taşıyordu.
  - Vulkan planının komutuna `-lm mmap -lzm on` eklendi. Ölçüm (linux-ev, Qwen4, 35 watt sınırı): açılış 40 → 18 sn, yazma 14,9 → 14,7 token/sn, 4,5 bin tokenlik istem okuma 101 → 99 token/sn; üç cevap harfi harfine aynı.
  - Kural 14: yalnız işlemci planı (Qwen3-Coder-Next) aynı komutla başlar. Kural 15: yeni mekanizma yok, var olan başlatma komutuna iki bayrak eklendi.
  - Test ve `npm run check` koşulmadı; `tsc --noEmit` temiz. Ayar yalnız Qwen4 ile denendi; Fable, Gemma 4 ve Xing4.0 bu bayraklarla açılmadı.

- **perf(yerel model): llama-server ağırlıkları işlemcide tutar, uzun istemi ekran kartında okur; Fable'ın yazma hızı 8,8'den 15,9 token/sn'ye çıktı.**
  - Ölçüm (linux-ev, MyGort'un ürettiği başlatma komutuyla): eski plan Fable'da 18 katmanı Vulkan'a koyuyordu, yazma 8,8 token/sn. Yeni plan 6931 tokenlik istemde 79,6 okuma ve 15,9 yazma verdi.
  - `llamaLaunchPlan`: her modelde `-ngl 0 -t 6 -ub 2048` ve `GGML_OP_OFFLOAD_MIN_BATCH=256`. "Yalnız işlemci" sınırı 26 GiB'tan 32 GiB'a çıktı: Qwen4 (29,8 GiB) artık Vulkan ile okur ve bağlamı 8192 yerine 16384 olur. Qwen3-Coder-Next (35,8 GiB) yalnız işlemcide kalır.
  - Çekince: bellek dar. Fable açıkken yaklaşık 1,9 GB boş kaldı ve 6 GB takas kullanıldı. Değerler tümleşik ekran kartı içindir; güçlü ayrı ekran kartında yavaş kalır.
  - Kural 14: otomatik katman (19 GiB altı) ve `-ngl 18` (19-26 GiB) planları bilerek kaldırıldı, yerlerini tek plan aldı. Tek yuva, `--ple` ve `-dev none` davranışı aynı.
  - Kural 15: yeni mekanizma yok; var olan başlatma planı sadeleşti.
  - Test ve `npm run check` koşulmadı; `tsc --noEmit` temiz, Fable Linux'ta canlı açılıp cevap verdi. Qwen4, Gemma 4 ve Xing4.0 yeni komutla ayrıca açılmadı; aynı bayraklarla 21 Aralık testinde çalışmışlardı.

- **feat(yerel model): llama.cpp (llama-server) üçüncü yerel çalıştırıcı; MyGort onu SSH ile kendisi başlatıp durdurur, Ollama ile tek yuvayı paylaşır.**
  - Kullanıcı kararı: "mygort sırası gelen modeli ve runtime ını çalıştırmalı. işi bitince de sıradaki model aynı runtime a sahip değilse modeli ramden temizlemeli ve runtime ı kapatmalı." Canlı neden: elle açılan llama-server belleği tutarken Ollama ikinci modeli yüklemeye çalıştı ve `oom-kill` yedi.
  - `llama.ts`: `llama:` öneki, `GET /v1/models` ile liste, istekler Anthropic uyumlu `/v1/messages` ucuna. `local-runtime-manager.ts`: her yerel çağrıdan önce sıralı `prepareLocalRuntime` (Ollama `keep_alive: 0` boşaltma, SSH ile llama-server durdur/başlat, `/health` bekleme), `~/models` GGUF taraması (sembolik bağlantı ve parçalı model dahil), boyuta göre başlatma planı.
  - CPU planına `-dev none` eklendi: `build/` derlemesi de Vulkan'ı yüklüyor; `-ngl 0` ile bile okuma tamponlarını Vulkan'da ayırıp 26 GiB üstü modelde (Qwen3-Coder-Next 38 GB) "failed to allocate Vulkan0 buffer" ile çöküyordu. Aynı bayrakla elle ölçüm: 44,6 okuma, 11,0 yazma token/sn.
  - Fable distill: GGUF'unda `per_layer_token_embd.weight` yok, MyGort'un başlattığı llama-server onu her seferinde bu hatayla kapatıyordu (`/tmp/mygort-llama-server.log`). Şimdi model klasöründeki `ple.gguf` (Linux'ta Qwen4'ün 2. parçasına bağlantı olarak kuruldu) varsa sunucu `--ple` ile başlar; `ple.gguf` model listesine girmez. Aynı bayrakla elle ölçüm: 77 okuma, 15 yazma token/sn.
  - Kural 14: Ollama ve Splash yolları değişmedi; tek yuva kuralı llama-server'ı da kapsar. Vulkan planları (26 GiB altı) aynı komutla başlar.
  - Kural 15: `llama.ts` ve `local-runtime-manager.ts` yeni modül; Ollama/Splash istemcisi llama-server'ın süreç yönetimini (SSH ile başlat/durdur, GGUF keşfi) taşımıyor, yerine geçtikleri modül yok.
  - Test ve `npm run check` bu girdi için koşulmadı; `tsc --noEmit` temiz. llama.cpp kodu başka bir oturumda yazıldı, o oturum kendi 23 testinin geçtiğini bildirdi (doğrulanmadı).

## 2026-12-21

- **feat(modeller): 4 bitin altındaki kuantlar yasak; ayardan temizlenir, önerilmez, listelenmez.**
  - Kullanıcı kararı: "2 bitlik modeller yasaklanmalı", "4 bitin altına inmeyelim". Ayarda Faz 13-17'ye Splash `Inkling-2-Mini UD-Q2_K_XL` atanmıştı.
  - Saf `quantBitsOf` / `isBelowMinQuantBits` (splash.ts) etiketten bit sayısını okur (`UD-Q2_K_XL` 2, `IQ4_XS` 4, `TQ1_0` 1; etiketsiz ad yasak sayılmaz). Var olan Magnitude temizliği (`withoutRefusedModelIds`, eski adı `withoutRemovedMagnitudeIds`) aynı geçişte 4 bit altını da atar; açılışta sohbet hangi alanların boşaltıldığını model adıyla yazar. LLM önerisi Q3 kuantlarını artık hiç seçmez (boyut ön elemesi IQ4_XS'e göre, parametre başına 0,53 bayt); Splash'ın önerdiği 4 bit altı modeller seçicide görünmez.
  - Kural 14: 4 bit ve üstü ile etiketsiz modeller eskisi gibi; boşalan alan eskiden olduğu gibi katmana ya da ana modele düşer. Daha önce yalnız Q3'e sığan büyük modeller artık önerilmez (bilerek). Ana model (`main`) atılmaz.
  - Kural 15: yeni mekanizma yok; var olan model temizliği ve öneri kuant listesi sıkılaştırıldı.
  - Test ve `npm run check` koşulmadı; `tsc --noEmit` temiz, ayrıştırıcı on örnekle elle denendi.

- **fix(yerel model): "süre sınırı yok" (0) yerel tek çağrıda 0 ms sayılmasın; hata analizi yerel modelde çalışsın.**
  - Canlı bulgu (todo, üç deneme): Faz 5'in `npm install` hatası her denemede hata analizine gitti; analiz yerel modelde başladığı anda "Request timed out" ile düştü ("Hata analizi yapılamadı (claude hatası)"). Neden: hata analizi, bağımsız mercek ve EDD `timeoutMs: 0` gönderir; CLI yolunda bu "sessizlik sınırı yok" demektir, yerel yol ise onu toplam süre sayıyordu.
  - Düzeltme: yeni saf `localSingleShotTimeoutMs` sırası: `wallClockMs` (>0), sonra pozitif `timeoutMs`, `0` ise CLI'ın 30 dk toplam tavanı (`WALL_CLOCK_MAX_MS`, artık dışa açık, tek kaynak), hiçbiri yoksa 5 dk.
  - Kural 14: pozitif `timeoutMs` ve hiç sınır vermeyen çağrılar eskisi gibi; yalnız `0` gönderen çağrılar artık gerçekten çalışır. Kural 15: yeni mekanizma yok, var olan süre eşlemesi düzeltildi.
  - Test ve `npm run check` koşulmadı; `tsc --noEmit` temiz, beş durum elle denendi.

- **Temizlik: eski maddeler başlık ve ilk cümleye kısaltıldı.**
  - Kullanıcı kararı: CHANGELOG 1,2 MB'a şişmişti ve okunmuyordu. 21 Aralık'tan önceki her madde kalın başlığını ve ilk cümlesini (en çok yaklaşık 240 karakter) korur; alt maddeler (ayrıntı, doğrulama, kural notları) atıldı. Dosya yaklaşık 215 KB'a indi.
  - Bugünkü (21 Aralık) maddeler olduğu gibi kaldı. Eski tam metin git geçmişinde: `git show 0092496:CHANGELOG.md`.
  - Kural 15: yeni mekanizma yok (tek seferlik kısaltma). Kural 14: kod ve davranış değişmedi; yalnız tarihçe metni.

- **Temizlik: bugün kodda olmayan özellikleri anlatan 8 eski madde silindi.**
  - CHANGELOG maddelerindeki kod adları bugünkü kodla karşılaştırıldı; adı kodda ve dosya adlarında hiç geçmeyen ve özelliği KURAN (kaldırma kaydı olmayan) maddeler silindi: Isı bekçisi, ekransız koşu betiğinin `--human-dir` bayrağı, boş projede yapı planı ve proje kuralları, Faz 8 yerel kod yazarı adım A, Faz 8 Magnitude seçeneği, PDF kullanım kılavuzu (F4), modül stoku, orkestratör düşünce penceresi (yaklaşık 20 KB). Maddeler git geçmişinde durur.
  - Silinmeyenler: özelliğin kaldırıldığını anlatan kayıtlar (neden kalktığını gösterir) ve kısmen hâlâ geçerli olanlar (`module-parallel` klasörü duruyor; "paralel sonrası kalite kapıları" maddesi bu yüzden kaldı).
  - Not: dosyanın asıl şişkinliği bayat madde değil, 28 Kasım bölümü (276 madde, yaklaşık 795 KB); onlara dokunulmadı.
  - Kural 15: yeni mekanizma yok (tek seferlik temizlik). Kural 14: kod ve davranış değişmedi; yalnız tarihçe metni.

- **Yeni: `md.html` dizin sayfası, bütün HTML kopyalarına bağlantı verir.**
  - Kökteki `md.html`: 30 belge klasöre göre kartlarda (varsayılan kapalı), her belge için başlık, yol, ilk cümle, kelime, bölüm, konu ve tablo sayısı; üstte en uzun belgeler ve klasöre göre belge sayısı grafiği, arama kutusu.
  - Dizin ayrı bir kaynaktan değil, `scripts/md2html.mjs` her koşulduğunda git'in izlediği md'lerden baştan üretilir (tek dosya modunda da); yani md eklenir, silinir ya da değişirse betiği koşmak dizini de günceller. CLAUDE.md 16. madde buna göre genişletildi.
  - Kural 15: yeni modül yok; var olan `scripts/md2html.mjs` genişledi. Kural 14: belge sayfalarının içeriği değişmedi (yalnız ortak betikteki grafik tıklaması üst kartları da açacak şekilde düzeltildi, bu yüzden bütün `.html` dosyaları yeniden üretildi).
  - Doğrulama: betik koşuldu, `md.html` tarayıcıda açıldı. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Yeni: her `.md` dosyasının yanında aynı adla bir `.html` kopyası var.**
  - Kullanıcı kararı: md dosyaları kaynak olarak kalır, silinmez; 30 dosyanın her biri için yanına HTML kopyası üretilir (README, README.tr, CHANGELOG, CLAUDE, model istem şablonları, `müfettiş.md` dahil).
  - Sayfalar düz değil: üstte özet sayılar ve grafikler (bölüm boyutu, bölüm başına konu sayısı, konu türü dağılımı), her ana başlık kendi kartında, kartlar ve kartın içindeki konu başlıkları (kalın başlıklı maddeler, alt başlıklar) açılır kapanır ve varsayılan KAPALI; arama kutusu, "hepsini aç/kapat", açık/koyu tema.
  - Üretim `node scripts/md2html.mjs` (tek dosya için `node scripts/md2html.mjs <dosya.md>`); bağımlılık yok, çıktı belirli (zaman damgası yok). md değişince betik yeniden koşulur ve HTML de commit'lenir: kural CLAUDE.md'de 16. madde.
  - Bırakılan: HTML kopyası md'den bayatlayabilir (kullanıcı bunu istedi; betiği koşmak tek komut). `src-tauri/tauri.conf.json` `assets/templates/**` klasörünü uygulamaya paketliyor: şablonların HTML kopyaları da pakete girer (yaklaşık 0,4 MB); o dosyaya dokunulmadı.
  - Kural 15: yeni modül `scripts/md2html.mjs`; var olan hiçbir modül md'yi HTML'e çevirmiyor, mekanizmayı kullanıcı bu konuşmada açıkça istedi. Kural 14: md dosyalarına ve onları okuyan koda dokunulmadı; yalnız yanlarına dosya eklendi (`assets` altında dizin listeleyen kod yok, `check.sh` yalnız `*.md` tarıyor).
  - Doğrulama: 30 dosya üretildi; README ve CHANGELOG tarayıcıda açılıp kartlar, grafikler ve konu başlıkları görüldü. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Düzeltme: yerel modelde kod yazma fazının geçmişi bağlamı aşınca faz düşüyordu.**
  - Canlı (todo, Faz 5 Splash'ta): kod yazma döngüsü her turda geçmişi büyütüyordu; istem 32797 token ile modelin 32767 sınırını aştı ("prompt is too long") ve faz düştü. Bulut modelin bağlamı büyük olduğu için bu sorun görünmüyordu.
  - Şimdi `runTurn` yerel modelde geçmiş bağlam penceresini (cevap payı 8192 token düşülerek) aşacaksa en eski turların araç çıktılarını ve araç girdilerini (örneğin yazılan dosyanın içeriği) kısa bir notla değiştirir. İlk görev mesajı ve son 4 mesaj aynen kalır; yapı bozulmaz; kırpma uyarı olarak kayda yazılır. Kırpınca da sığmıyorsa sunucunun görünür hatası sürer.
  - Kural 15: yeni mekanizma yok; var olan araç çıktısı sınırının (12 KB) yanında, aynı tek noktada (`runTurn`) yerel bağlama uyum. Kural 14: bulut modelde geçmiş eskisi gibi aynen gider; diske yazılan geçmiş değişmez.
  - Doğrulama: `tsc` temiz, orkestratör derlendi, kırpma işlevi elle denendi. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Düzeltme: yerel model ajan fazında 4096 token sınırına takılıp aracı çağıramadan kesiliyordu.**
  - Canlı (todo): Faz 2, Linux'taki Nanbeige 3B'de iki turda da 4096 token yazıp `max_tokens` ile kesildi; düşünürken sınırı doldurduğu için aracı hiç çağırmadı ve faz "model stopped without tool_use" ile düştü. 2026-12-20'de sınır 16384'e çıkarılmıştı ama yalnız tek çağrılık yerel yolda; ajan turları (`runTurn`) çağıranın verdiği sabit tavanla (Faz 2'de 4096) gidiyordu.
  - Şimdi `runTurn` yerel modelde tavanı en az yerel sınıra (16384, bağlam penceresini aşmadan) çıkarır. Tek noktada olduğu için bütün ajan fazlarını ve ajan turu kullanan öteki çağrıları kapsar.
  - Kural 15: yeni mekanizma yok; var olan yerel sınır ajan turuna da uygulandı. Kural 14: bulut modelin tavanı değişmedi; yerel modelde istenen tavan 16384'ten büyükse olduğu gibi kalır.
  - Doğrulama: `tsc` temiz, orkestratör derlendi. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Düzeltme: yerel model cevabı 5 dakika sessiz kalınca bağlantı "terminated" ile kopuyordu.**
  - Canlı (todo): Faz 2, Linux'taki Nanbeige 3B'de (≈5 token/sn) iki kez tam 7.5 dakikada "Error: terminated" ile düştü; Ollama isteği 200 ile kapatıp görevi iptal etti. Bu sürede akışta hiç parça gelmemişti: model uzun istemi işleyip cevabı tek seferde gönderiyor, Node'un yerleşik `fetch`'i (undici) 5 dakika veri gelmeyince akışı kesiyor.
  - Şimdi yerel model çağrıları (Ollama, Splash) `undici`'nin kendi `fetch`'iyle ve sessizlik sınırı kapalı bir bağlantı havuzuyla gider (`bodyTimeout: 0`, `headersTimeout: 0`). Üst sınır SDK'nın istek süresi ve faz bütçesi olarak kalır.
  - Yeni bağımlılık: `undici` (Node'un yerleşik `fetch`'inin kendisi; yerleşik olanın bağlantı ayarı dışarıya açık değil). Kural 15: yeni mekanizma yok; var olan yerel `fetch` sarmalayıcısında bağlantı ayarı değişti. Kural 14: bulut modelin yolu değişmedi.
  - Doğrulama: `tsc` temiz; `undici` ile Linux Ollama'ya istek denendi. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Düzeltme: koşan iş kuyruktan kaldırılınca akışı sürüyor ve niyeti kalıyordu.**
  - Canlı (todo, köprü koşusu): Linux'a ulaşılamadığı için eklenen anlamsız "Faz 2 hatası" işi koşarken kuyruktan kaldırıldı. Akış Faz 1'i bitirip Faz 2'ye geçti; durdurulunca o işin niyeti durumda kaldı. Sonraki "todo web sitesi yap" iletisine model bu niyeti todo sandı ve Faz 2'yi yabancı niyetle sürdürdü.
  - Şimdi koşan iş kaldırılırsa süren faz durdurulur, akış ilk faz sınırında durur ve iş kuyruğa geri konmadan iterasyon durumu (niyet, spec onayı) temizlenir; var olan "yarıda kalan iterasyonun durumu temizlendi" yolu kullanılır ve görünür yazılır.
  - Kural 15: yeni mekanizma yok; var olan durdurma ve durum temizleme yolları kaldırma işlemine bağlandı. Kural 14: bekleyen bir işin kaldırılması eskisi gibi; koşan işin kesintide korunan ilerlemesi yalnız iş kaldırıldığında silinir.
  - Doğrulama: `tsc` temiz. Testler ve `npm run check` koşulmadı (kullanıcı kararı); yeni yol canlı denenmedi.

- **Düzeltme: niyet yokken gelen faz kapsamı kararı işi başlatmadan susuyordu.**
  - Canlı (todo, başsız koşu): yarıda kalan iş temizlenmişti (niyet yok, akış yok). "todo web sitesi yap" iletisine model eski denetim kaydına bakıp Faz 1'in bittiğini sandı ve yalnız `set_optional_phases` döndü; o dal kapsamı yazıp döner, MyGort 8 dakika sessiz kaldı.
  - Şimdi niyet yokken ve akış sürmüyorken bu karar yeni iş başlatmaya çevrilir ve görünür yazılır; `chat` kararı için var olan emniyet ağının aynısı. Aynı koşuda Faz 1 bu yolla başladı ve bitti.
  - Kural 15: yeni mekanizma yok; var olan emniyet ağı bir karar türüne daha uygulandı. Kural 14: niyeti olan ya da akışı süren işte kapsam kararı eskisi gibi yalnız kapsamı yazar.
  - Doğrulama: `tsc` temiz; başsız koşuda Faz 1 tamamlandı. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Düzeltme: Splash bellek bütçesi modelin tabanının altına düşüp açılmıyordu.**
  - Canlı: boş bellek ~7 GB iken bütçe 5.9-6.1 GB verildi; Qwen4-35B-A3B en az 6.67 GB istiyor ("require 6668899600 bytes but the Metal memory budget is …"), Splash dört kez aynı hatayla çıktı ve Faz 1 durdu. Önceki değişiklik (boş bellek eksi 1 GB) tabanı bilmiyordu.
  - Şimdi Splash bu hatayı verirse taban satırdan okunur (`splashFloorBytes`) ve bir kez taban + 256 MB bütçeyle yeniden başlatılır; macOS etkin sayfaları sıkıştırıp yer açabilir. Taban süreç boyunca hatırlanır (`withFloor`), sonraki açılışlar ondan az bütçe vermez. İkinci deneme de yetmezse sade bellek hatası görünür.
  - Kural 15: yeni mekanizma yok; var olan Splash başlatmasına tek yeniden deneme eklendi. Kural 14: boş bellek yeterliyse ya da başka hatada davranış aynı.
  - Doğrulama: `tsc` temiz; taban okuyucu canlı kayıttaki satırla denendi. Testler ve `npm run check` koşulmadı (kullanıcı kararı); Splash yeni yolla çalıştırılmadı.

- **Yerel modelde koşan fazın süre bütçesi 5 katı (Ümit: "süre sınırlarını 5 le çarpalım. lokal modelde hızlı olmaz o kadar işler").**
  - Canlı: Splash 16 GB Mac'te 8-14 token/sn verdi; Faz 2 4 dk bütçeyi 8.1 dk'da aştı ve iş durdu. Bütçeler bulut modellerin ölçümünden geliyordu.
  - Faz girişinde fazın modeli çözülür (fazın kendi ayarı, yoksa güçlü sınıfın modeli; `phaseRunsLocal`). `ollama:` ya da `splash:` ise bütçe `LOCAL_MODEL_BUDGET_FACTOR` = 5 ile çarpılır (Faz 2: 4 → 20 dk).
  - Kural 15: yeni mekanizma yok; var olan faz bütçesine çarpan eklendi. Kural 14: bulut modelde bütçeler aynı; config yoksa bulut bütçesi.
  - Bilinen sınır: süre tahmini (`cost-forecast`) bulut bütçesinden hesaplanmaya devam eder.
  - Doğrulama: `tsc` temiz. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Düzeltme: hiç commit olmayan yeni projede Faz 1 çöküyordu.**
  - Canlı: todo projesinde depo yeni açılmıştı, Faz 1'in bağlam toplayıcısı son commit'leri okurken `git log` "your current branch 'main' does not have any commits yet" ile 128 döndü; iş "Bir işlem beklenmedik şekilde durdu" ile kesildi.
  - Şimdi `getRecentCommits` önce HEAD'e bakar: dal henüz doğmamışsa (depo var, commit yok) boş liste döner. Depo değilse ya da başka bir git hatasında eskisi gibi görünür hata verir (sessiz geçiş yok).
  - Kural 15: yeni mekanizma yok. Kural 14: commit'i olan depoda davranış aynı.
  - Doğrulama: `tsc` temiz; boş depoda `[]`, depo olmayan klasörde hata döndüğü denendi. Testler ve `npm run check` koşulmadı (kullanıcı kararı).

- **Splash bellek bütçesini gerçek boş bellekten alır (Ümit: "sığdığı kadar rame koysun. gerisini diske koysun ve sadece okuma yapsın ssd den").**
  - Splash uzmanları ve PLE tablosunu zaten SSD'den okuyordu (canlı kayıt: tablonun 10.7 GB'ı ve uzmanların %71'i SSD'de). Ama RAM planını kendi bütçesiyle (16 GB Mac'te 12 GB) yapıyor ve o kadar boş bellek varsayıyordu; canlıda öteki uygulamalar yüzünden geri alınabilir bellek 0.8 GB'tı, plan açığı göstermediği hâlde "not enough free memory to start" ile çıktı.
  - Şimdi MyGort başlatmadan önce `vm_stat` ile geri alınabilir belleği okur; bu Splash'ın bütçesinden (belleğin %75'i) azsa `--max-memory` boş belleğin 1 GB eksiği olur (`splashMaxMemoryMb`). Boş bellek yetiyorsa bayrak yok, Splash eskisi gibi kendi planlar.
  - Bilinmeyen: Splash'ın bu modeli ne kadar küçük bütçeyle açabildiği denenmedi (kayıttaki sabit kısım ~10 GB görünüyor). Açamazsa LLM önerisinin açma denemesi (önceki düzeltme) bunu kaydetmeden önce yakalar ve sade nedeni yazar.
  - `--language-only` (görüntü katmanı, 860 MB) eklenmedi: ajanlar ekran görüntüsü okuyabilir, Splash görüntüyü reddederdi.
  - Kural 15: yeni mekanizma yok; Splash başlatma argümanlarına bir bayrak eklendi. Kural 14: boş bellek yeterliyse argümanlar değişmez; `vm_stat` okunamazsa bayrak yok (önceki davranış, kayda uyarı yazılır).
  - Doğrulama: `tsc` temiz; bellek okuyucu bu Mac'in gerçek `vm_stat` çıktısıyla denendi (8.9 GB geri alınabilir → `--max-memory 8138M`). Testler ve `npm run check` koşulmadı (kullanıcı kararı); Splash bu bayrakla çalıştırılmadı.

- **Düzeltme: LLM önerisi açılamayan Splash modelini kaydediyordu (Ümit: "cevap veremeyen ajanı niye yükledi bu mygort. bunlar hep önceden hesaplanmalı").**
  - Canlı: 16 GB Mac'te Splash Qwen4-35B-A3B indi, ama açılırken 12.1 GB boş bellek istedi ve "not enough free memory to start" ile çıktı. Model rollerin ve fazların çoğuna atanmıştı; hata ancak Faz 1'de "Ajan şu an cevap veremedi … minimum required: 12721" diye göründü.
  - Şimdi uygulama adımı seçilen her Splash modelini kaydetmeden önce indirir ve tek yuvada gerçekten açar (`verifySplash`, Ollama'daki yükleme denetiminin aynısı). Açılamayan model hiçbir adıma atanmaz; nedeni sade yazar ve "Bu adımlar için başka model seç" butonu çıkar. İndirme ilerlemesi panelde görünür.
  - Splash'ın bellek hatası sade cümleyle yazılır (`splashMemoryText`): kaç GB boş bellek istediği ve bu Mac'te çalışmadığı.
  - Seçim ekranında Splash modeli indirme toplamına girer ("kaydederken iner ve denenir").
  - Kural 15: yeni mekanizma yok; var olan yükleme denetimi (Ollama modelinde `ensureLoaded`) Splash seçimine de uygulandı. Kural 14: Ollama yolu, elle seçilen Splash modelinin ilk kullanımda inmesi ve atanmayan adımın eski ayarını koruması değişmedi.
  - Doğrulama: `tsc` iki tarafta temiz. Testler ve `npm run check` koşulmadı (kullanıcı kararı); canlı denenmedi.

- **Düzeltme: Splash modeli ilk açılışta inerken durum bandı "planlıyor / düşünüyor" yazıyordu.**
  - Canlı: Faz 1'de Splash Qwen4 IQ4_XS (32.94 GB) iniyordu, band 5 dakika "henüz dosyaya/komuta dokunmadı" gösterdi; kullanıcı MyGort'un cevap vermediğini sandı. İndirme yalnız `~/.mygort/splash-serve.log` dosyasındaydı.
  - Şimdi Splash'ın indirme ve kurulum satırları (`splashStatusLine`) durum bandına yazılır, band hemen güncellenir ("Splash modeli indiriyor (ilk açılış): … 23.08 / 32.94 GB (%70)"). `ipc.ts` `noteActivity` aynı "son adım" alanını kullanır; ajan araç çağırınca o adım yine üzerine yazılır.
  - Kural 15: yeni mekanizma yok; var olan durum bandı nabzı (son adım) Splash çıktısına bağlandı. Kural 14: ajan adımları, bekleme süresi (3 saat) ve hata mesajları değişmedi.
  - Doğrulama: `tsc` temiz. Testler ve `npm run check` koşulmadı (kullanıcı kararı); canlı indirme bu sürümle denenmedi.

## 2026-12-20

- **LLM önerisi rolleri de seçer; araç denemesini geçen model yeniden denenmez (Ümit: "bu modellerin de doğru seçilmesi lazım. LLM önerisi bunları düşünsün"; "tool call denemesini niye sürekli yapıyoruz").** Fazlardan sonra altı rol adımı: güçlü katman, dengeli katman, Main, orkestratör, plan modeli, tercüman (`select.ts` `ROLE_STEPS`).

- **Düzeltme: LLM önerisi araç çağıramayan modelin başka kopyasını yine öneriyordu ve hız oranı %193 kaydedildi.** Canlı: unsloth Inkling-2-Mini gizlendi, ama lmstudio-community Inkling-2-Mini Q6_K önerildi; seçildi ve yine araç çağıramadı (Faz 13–17 atanamadı).

- **Düzeltme: paketli uygulamanın kendini güncellemesi "npm: command not found" ile duruyordu.** Neden: güncelleme betiği npm'i yalnız Homebrew klasörlerinde arıyordu; npm `~/.local/bin` ya da nvm/volta gibi bir yerdeyse bulunamıyordu.

- **Ayarlar penceresi yeniden tasarlandı; sorun olmayan bilgi artık sarı uyarı değil (Ümit: "bu sarı yazılar çıkınca sorun var sanıyor kullanıcı. onları sorun yoksa yazma"; "bu ekran çok düz yazı oldu. görünümü güzelleştir tüm ekranda ve diğer sekmelerde").** Pencere ekranın çoğunu kaplar; sekmeler solda menü, sağda başlık ve tek cümlelik açıklama.

- **Mac'te ikinci yerel çalıştırıcı: Splash (Ümit: "Splash'ı MyGort'a ekle ve videodaki en iyi ayarları yapsın").** `splash.ts`: kurulum (Homebrew, butonla), şart denetimi (M3 ve üstü, macOS 26.4 ve üstü; değilse görünür neden), `splash serve` başlatma ve durdurma, hazır olana kadar bekleme (ilk açılış modeli indirir; açılamazsa son kayıt satırlarıyla…

- **LLM önerisi faz faz öneri ekranı oldu; tarama hiçbir şey indirmez, yalnız seçilen modeller iner; "üreten model kendi işini denetleyemez" kuralı (Ümit: "MyGort her fazı ayrı ayrı göstersin … önerdiğim modeller … saniye başına token … tahmini süre … kullanıcı hangisini seçerse onu yükler"; "bu faz için kapalı kaynak kullan butonu olsun"; "yaratan faz o modelse denetleyen faz o model olamaz"; "hiçbir şeyi statik yapma"; "%70 göster").** Tarama: bellek hızı ölçülür (`resources.ts` `measureMemoryBandwidth`, yaklaşık bir saniye); açık model sıralaması bağımsız sitelerden çekilir (`ranking.ts`: Artificial Analysis, BenchLM SWE-bench Pro, ReviewBench, BaxBench; Mercor otomatik…

- **Ölçü ayarı gevşetme denetimi stack bağımsız oldu (Ümit: "kapat").** Eskiden yalnız adı bilinen ayar dosyaları ölçülüyordu (ESLint, tsconfig, Vitest, Jest, Playwright, ruff, flake8, mypy, pylint, bilinen yok sayma dosyaları).

- **LLM önerisi: yüklenemeyen model hiçbir role atanmaz (canlı: tercümana seçilen Ternary Bonsai 9B Ollama'da HTTP 500 verdi, yine de tercüman olarak yazıldı).** Hız ölçümü modeli yükler; yüklenemezse ya da ölçülemezse model tercüman dahil hiçbir role atanmaz, nedeni uyarıda yazar; o rolün eski ayarı kalır (tercüman boşsa ana model çevirir).

- **LLM önerisi paneli: aynı modelin indirme satırları tek satırda güncellenir, yazılar büyüdü (Ümit: "aynı şeyi sürekli yazmasın. puntoları büyüt").** Katman katman "pulling …" satırları artık adım listesine tek tek eklenmez; sohbete yalnız indirme bitince bir satır yazılır.

- **LLM önerisi: roller sabit kurallarla atanır; seçici model kaldırıldı (Ümit: "rol seçimi çok uzun sürdü", "model seçiminde daha kolay yol bulmalıyız", "Kurallara bağla").** Canlı: 16 GB Mac'te seçici Gemma 4 12B rolleri 5 dakikada bitiremedi; kurulu model yoksa önce seçicinin indirilmesi de gerekiyordu.

- **LLM önerisi: bağlam seçilen modellere göre hesaplanır (Ümit: "16384 çok az değil mi", "Evet, hesapla").** Eskiden bağlam aramadan önce sabit bir başvuru modele (8B, yoğun) göre seçiliyordu; kayan pencereli modellerde (Gemma 4) çok daha uzun bağlam sığabildiği halde 32768'de kalıyordu.

- **LLM önerisi: gerçek araç çağrısı denemesi; yerel çağrıda token sınırı 16384 ve kesilme görünür; bölünmüş ve yardımcı GGUF dosyaları aday olmaz (Ümit: video dersi "İkisini düzelt"; canlı hata "hata var").** Araç denemesi: etiketi araç destekleyen her seçilmiş model `get_weather` aracını Paris girdisiyle çağırmalı (`wire.ts` `checkToolProbe`).

- **LLM önerisi aramadan önce makineyi en yükseğe çeker (Ümit: "llm önerisini başlattığımda bilgisayardaki tüm ayarların maksimumunu set etsin. ondan sonra arasın"; seçtiği: bağlam uzunluğu, 8 bit bağlam belleği, macOS GPU bellek sınırı).** Kural 15: geliştiricinin bu konuşmada istediği mekanizmalar.

- **Magnitude kaldırıldı; yerel modeller yalnız Ollama (Ümit: "magnitude da kaldır", "İkisini de kaldır").** Magnitude bilgisayardan da kaldırıldı (uygulama ve `~/.magnitude` Çöp Kutusu'nda).

- **LLM önerisi: temel model aday olmaz; indirilen sürüm kaydedilir, değişirse uyarılır (videodaki base/instruct ve regresyon konuları).** Temel model: Hugging Face aramasına `expand[]=gguf` eklendi; GGUF bilgisinde `chat_template` yoksa depo süzgeçten geçmez (`isBaseModel`).

- **LLM önerisi: desteklediği en uzun bağlam ayardan kısa olan model aday olmaz (Ümit: "Ekle").** Bağlam uzunluğu zaten okunan model yapısından gelir (`<mimari>.context_length`); `candidates.ts` `contextTooShort`.

- **LLM önerisi: bağlam belleği her model için hesaplanır (Ümit: videodaki KV cache konusu; "Düzelt").** Eskiden her modelin dosyasına sabit 1,5 GB eklenirdi; büyük model ya da uzun bağlam bu payı aşıp belleği taşırabilirdi.

- **Ayarlar: her grup kendi sekmesinde (Ümit: "ayarlar sayfasındaki her grubu yukardaki sekmeye al").** Modeller sekmesi beşe bölündü: Modeller, Claude, Yerel modeller, Faz modelleri, LLM önerisi.

- **Ayarlar sadeleştirildi: Faz 8 kod yazarı, ısı bekçisi, Agent Teams, takım varsayılanları düğmesi ve iş tanımı kaldırıldı; Ollama adresi kendi kartında; Claude ayarları katlanır grupta; yerel model çağrısı akışla.** Silinen: `phase-8-local-writer.ts`, `phase-8-magnitude-writer.ts`, `project-rules.ts`, `heat-guard.ts`, testleri, `Phase8WriterSettings.tsx`, şablonlar `project-rules.md`, `structure-plan-job.md`, `design-negotiate.md`…

- **LLM önerisi: MyGort makinenin kaynaklarını okur, Hugging Face'te uyan modelleri arar, kurulu en iyi yerel modelle her faza ve role model seçer, modelleri hemen indirir, ölçer ve ayarları doldurur; API anahtarı yok (Ümit'in isteği).** Yazılan:

- **Ollama, Magnitude'un yanında ikinci yerel çalışma ortamı: ortak tek yuva, ajan Ollama'nın Anthropic uyumlu ucuna, MyGort açılışta Ollama'yı başlatır, Ollama paketle gelir (Ümit'in kararı; Magnitude yerinde kalır).** Kanıt (yerel ölçüm, Ollama v0.40.21): `/v1/messages` araç çağrısını döndürüyor (`stop_reason: tool_use`); `keep_alive: 0` modeli boşaltıyor (`done_reason: unload`).

- **README: silinen `docs/` klasörüne giden bağlantılar kaldırıldı (Ümit'in kararı: belgeler yalnız README'de); paketleme cümlesi güncellendi. CLAUDE.md sadeleştirildi (12. ve 11. kural kaldırıldı, 13. kural 5. kurala birleştirildi, `docs/` gönderileri temizlendi).**

## 2026-12-19

- **Magnitude yerel model entegrasyonu, tek-slot bellek yönetimi ve faz bazlı model seçimi.** `orchestrator/src/magnitude.ts`: seri async mutex ile tek-slot yaşam döngüsü (`magnitude models context <id> <n_ctx>`, `magnitude models load`, `magnitude models stop`), varsayılan `n_ctx = 16384`, model değişimi / faz geçişi / iptal /…

- **MyGort Studio'nun MyCL Studio'dan tam izolasyonu ve yeniden adlandırma.** `~/.mycl/config.json` dokunulmadan geri alındı; Magnitude yapılandırması `~/.mygort/config.json` altına taşındı.

- **Açılış logosu ve Finder `.app` açılışında `'node' bulunamadı` hatasının giderilmesi.** `public/mygort-studio.png` yeni MyGort logosuyla güncellendi.

- **Tercüman (Translator) modeli seçilebilir hale getirildi.** `selected_models.translator` kilidi kaldırıldı (`config.ts`, `index.ts`, `translator.ts`, `src/components/Settings.tsx`); Ayarlar'dan herhangi bir Magnitude yerel modeli veya Claude seçilebiliyor.

- **Tamamen dinamik Magnitude model listeleri ve MyGort açılışında otomatik `magnitude serve`.** `Phase8WriterSettings.tsx`, `MagnitudeSettings.tsx` ve `Settings.tsx`: sabit 5'li model listesi açılır menülerden kaldırıldı; tüm Magnitude listeleri yalnız canlı servisten gelen modelleri gösterir (kayıtlı olup listede olmayan tek model…

## 2026-11-28

- **Doğrulama testinin yazarı tarama kurallarını yazmadan önce bilir; bulgunun hepsi sonraki yazıma gider; aynı kural iki kez düşerse kayıtta ayrı olay (prompt 294).** Canlı kanıt (deneme 317, kitaplik-303, 82260a1, iş 2 "iade süresi 3→4"): `verify-security-scan written … mygort-swallowed-error-js`, `rewrite … unsafe-formatstring`, `attempt=1/3 … mygort-swallowed-error-js`, `attempt=2/3 … clean`…

- **Faz 12 sayfa skoru üretim derlemesinde, alt sınır 90; kaldırılan özellik sonraki isteğe girmez; eski değeri sabitleyen ölçüt etki sorusu çıkarmaz (prompt 293).** Canlı kanıt (deneme 316, kitaplik-303, 8043b71):

- **Faz 11 ve 12 "atlandı" görünmez; ölçülen değer kayda ve sohbete gider; README düzeltmeleri (prompt 292).** Canlı kanıt (kitaplik-303, 33 iş): her işte `phase-11-skipped ts_tool_js_project` ve `phase-12-skipped missing_command cmd="npm run perf"` yazıldı.

- **PASS biten iş belgeleri de yeşil bırakır; eski değer belgede kalmaz; kaldırılan özelliğin yardımcısı soru çıkarmaz; önceki doğrulama testleri Faz 8 ve 9'a açık (prompt 291).** Canlı kanıt (deneme 314, derleme 681cf88, kitaplik-303):

- **Faz 16 düşünce düşen test kayda ve hata analizine gider; genel kalite denetiminin gerçek kusuru üründe düzeltilir; değeri değişen ölçüt proje bilgisinden düşer (prompt 290).** Canlı kanıt (deneme 313, derleme df849d6, kitaplik-303, "Ödünçte N kitap var satırını kaldır"): Faz 16 79 testte düştü.

- **Kaldırma isteği bağlı metinleri ve testleri sorusuz birlikte günceller; kaldırılan özellik proje bilgisinden düşer; kök sayfanın yardımı atılmaz; yeni testler yazıldıkları adımda Faz 10 kalite kuralından da geçer (prompt 289).** Canlı kanıt (deneme 312, derleme e43d446, kitaplik-303):

- **Şartname onaylı eski test güncellemeleri artık Faz 17'den sonra geri yüklenmez; yarım kalan iş kendiliğinden toparlanır (prompt 288).** Canlı kanıt (deneme 311, derleme 8f90f94, kitaplik-303, "iade süresi 14 gün yerine 10 gün"): Faz 8 on üç eski test dosyasının güncellemesini Faz 9'a bıraktı (`phase-8-old-test-deferred`).

- **İsteğin açıkça istediği değişiklik ya da kaldırma için gereksiz soru ve boşa dönen onarım turu kalktı; MyGort'in yazdığı her yeni test dosyası Faz 8'de taranır (prompt 287).** Canlı kanıt (deneme 309 ve 310, kitaplik-303, sayım 8/8 PASS): aynı işte eski test sorusu iki ya da üç kez çıktı (her dilim ayrı soruyordu); soru metninde "satırını yorum olarak ekledim" parçası vardı; aynı dosya iki düzeltme geçişinde iki…

- **Dışarıdan kesilen güvenlik taraması yeniden denenir; istekte açıkça istenen değer değişikliği için eski test sorusu çıkmaz; bir kez onaylanan değişiklik sonraki düzeltme turlarında da onaylıdır; aynı karar için tek soru (prompt 286).** Canlı kanıt (deneme 308, b45cba4, kitaplik-303, "iade tarihi 14 gün yerine 21 gün"):

- **Gerçek uygulama doğrulama dosyası kendi isteğinde güvenlik taramasından geçer; MyGort'in önceki istekte yazdığı doğrulama dosyasındaki güvenlik düzeltmesi eski test korumasına takılmaz (prompt 285).** Canlı kanıt (deneme 305, e1668fa, kitaplik-303, "arama kutusu" isteği): Faz 13 semgrep, ilk kurulumun doğrulama dosyasında `new RegExp(esc(…))` buldu (detect-non-literal-regexp).

- **Ölçüte bağ denetimi yardımcı işlevdeki kurulum beklentisini reddetmez; gerçek uygulama doğrulaması adımı kayıtlı ve 5 model çağrısıyla sınırlı (prompt 284).** Canlı kanıt (deneme 303, 4be6d17, kitaplik-303 ilk kurulum): adım ~9 dk sürdü, üç model çağrısı yaptı ve denetim kaydına olay yazmadı.

- **Doğrulama dosyasının adı istek sözcüğü taşımaz; düşen test adları hata analizine gider; analiz yapıda "uygulama / test yanlış" der; kırık test kabul önerilmez; çalışan işin metni yeniden gelince ikinci iş eklenmez (prompt 283).** Canlı kanıt (deneme 302, 734d031, otopark-289): Faz 8 son koşusu altı kez düştü, her düzeltme geri alındı, sonunda kullanıcıya "tasarım gereği kabul et" seçeneği soruldu.

- **Doğrulama testi ölçütte olmayan gizli öğe yüzünden düşünce uygulama onarımına gitmez; plan silmesi onayı sürdürülen işte ve silinen E2E dosyasında da çalışır (prompt 282).** Canlı kanıt (deneme 301, 18f9fe7, otopark-289, Kılavuz kaldırma yeniden koşusu): iş doğruydu.

- **Planla silinen modülün eski testi soru ve "kısmî" son olmadan gider; Faz 5 eski teste dokunamaz; akış sonunda onaysız eski test geri yüklenir; kılavuz görüntüleri geri gelmez; boş klasör kalkar (prompt 281).** Canlı kanıt (deneme 300, otopark-289, "Kılavuz sayfasını kaldır"):

- **Faz 9 risk düzeltmesi de dosya silebilir; "3/3 oldu, ne yapalım?" sorusu kalktı; süre tablosu bu koşuyu sayar (prompt 280).** Canlı kanıt (deneme 299, otopark-289, 298'in devamı): Faz 9 öksüz `HelpButton.jsx`'i doğru buldu ama bulgu "sil" diye düzyazıyla yazıldı, `MYGORT_DELETE` satırı yoktu.

- **Dosya silmenin tek, denetimli yolu: planın bildirdiği dosyayı MyGort siler; silen onarım Faz 5 ince ayarına gitmez (prompt 279).** Canlı kanıt (deneme 298, otopark-289, "Yardım düğmesini kaldır"): yapı planı `HelpButton.jsx` için "sil" dedi ama şemada silme yoktu (`modify` yazıldı); yazar ajanlar yedi kez `rm`, bir kez `git rm` denedi, hepsi kabuk kuralıyla…

- **Gerçek uygulama doğrulamasında onarım beklentiyi değiştirince bağımsız yeniden yazım; ilk test onaylı ölçütleri görür; süre tablosunda doğrulama satırı (prompt 278).** Canlı kanıt (deneme 297, otopark-289, "Temayı değiştir düğmesini kaldır"): ilk doğrulama testi ölçütlerin anmadığı bir şeyi iddia etti (masaüstü görünümde CSS ile gizlenen "Menü" düğmesine tıklama); onarım görüntü boyutunu değiştirip bir…

- **Onarım kullanıcının isteğini geri almaz; onaylı şartname eski testten üstündür (prompt 275).** Canlı kanıt (deneme 295, otopark-289, 6. istek): plaka araması "içeren"den "başlayan"a çevrildi; eski E2E testi "içeren"i bekliyordu, Faz 16 düştü, analiz kodu eski davranışa döndürmeyi önerdi ve onarım isteği geri aldı.

- **MyGort kendi kodunun onarımını sormaz, sırayla dener ve kayda yazar; güvenlik bulgusu kabul edilerek geçilmez (prompt 271 ve ekleri).** Sahibin sözü (Ümit, 2026-12-16): "mygort in kendisi ile ilgili soru sormaması gerekiyor"; "kullanıcı güvenlik bulgusunu kabul et geç diyemez"; "çözülemezse diye bişey yok. çözülecek"; "bütün legal yaklaşımları düşünecek. en yüksek…

- **Tek istek, kısıt cümlesi yüzünden iki işe bölünmez; onaysız geçen Faz 1, 2, 3 kaydı "kullanıcı onayladı" demez (prompt 270).** Kanıt (deneme 286 ve 287): ileti girişi "Tarayıcıdan kullanılan arayüz olsun, sunucuda SQLite kullanılsın.

- **MyGort az sorar: Faz 1, 2 ve 3 onayı ile "Faz kapsamı nasıl olsun?" sorusu kalktı; istekte geçmeyen özellik ne sorulur ne eklenir (prompt 269).** Sahibin kararı (Ümit, 2026-12-16): "tamam kaldır. … sen ona elma yap diyosun. ağaç yapıyım mı diyor mesela." Deneme 284–287: her yeni projede 7–10 soru; aynı isteğin özetine dört onay, ayrıca kapsam sorusu; istekte olmayan düzenleme, silme…

- **Kullanıcının istekte açıkça yazdığı değer ve yasak şartnameye kadar aynen taşınır; şartnamede geçmeyen sayısal değer onay sorusunda görünür (prompt 268).** Neden (deneme 286): istek "Uygulama 3210 portunda çalışsın, 3001 kullanılmasın." dedi; değer Faz 1 özetinde düştü, şartname "the requested port" yazdı, arka uç yasaklanan 3001'e varsaydı ve hiçbir kapı yakalamadı.

- **Faz 8 düzeltme kipinin test temeli istek çapasından geçer: aynı istekte bozulan test "önceden kırık" sayılmaz (prompt 267).** Neden (deneme 280): Faz 8 düzeltme kipi temeli düzeltmenin hemen öncesindeki koşudan alıyordu; aynı istekte bozulan iki test altı kez "no-regression (pre-existing 2 fail)" ile yeşil sayıldı, gerileme koruması onları sonra yakaladı.

- **Kod bozma sınaması aynı istekte yakalanmış bozukluğu yeniden denemez (prompt 266).** Neden (deneme 285): aday seçimi kesin sıralı olduğu için aynı isteğin her geçişinde aynı satırlar geliyordu; Faz 9 son geçişinde üç denemenin ikisi Faz 8'de zaten yakalanmış bozukluğa gitti, öteki satırlar hiç sınanmadı.

- **Emin olmayan teşhis sorulur; Faz 11 ilk istekten koşar; yetki açığı ölçüt ve testle kapanır (prompt 265).** Neden: Ümit'in onayı (2026-12-15), eleştiri taramasının üç açığı.

- **MyGort'in sorularını kendiliğinden cevaplayan hazır deneme betikleri depodan silindi (prompt 264).** Neden: Ümit'in kararı (2026-12-15): "MyGort'in sorularını kendiliğinden cevaplayan hazır deneme betikleri yok et".

- **Hata kataloğu arıza kaydıdır: 4xx yanıtlar kataloğa yazılmaz, kırmızı hata diye gösterilmez (prompt 262).** Neden (deneme 233 ve 284): şablonlar her 4xx yanıtını kataloğa yazdırıyordu; MyGort'in kendi Faz 4 kör nokta merceği ve Faz 9 risk incelemesi bunu her koşuda yanlış bulup düzeltiyordu (deneme 284'te bir kapı düşüşü, bir geri dönüş…

- **Test geçerliliği yoklaması denemediği bozukluğu "yakalandı" saymaz (prompt 261).** Neden (deneme 284, `toplanti-odasi-284`): ana Faz 8 geçişinde `server/app.js:13` ve `server/db.js:45` kaçtı, güçlendirme Faz 9'a ertelendi.

- **Onay sorusunda "Revize": belgenin tamamı görünür, kullanıcı yer yer alıntılayıp fikir yazar, hepsi tek cevapta gider (prompt 260).** Neden: Ümit: "Revizeyi seçince şartnamenin tamamını göstersin.

- **Faz 1 tek yerden başlar; akış sonu yalnız Faz 17 kapanınca koşar; Faz 0'dan ilerleme reddedilir; reddedilen düzeltme açık istek yokken yeni istek açar; ileri istek saklanır (prompt 257).** Neden: Ümit'in kuralı: "2. satır çalışmadan 3. satır çalışamaz." Prompt 256'dan sonra Faz 1'i başlatan üç ayrı yol vardı (devam, kenar çubuğu, sıra kapısı) ve `advanceToNextPhase(0)` döngüye girip sıradaki fazı bulamayınca akış sonunu…

- **80 kod satırını geçen fonksiyon kendi dosyasında durur: ölçüm betiğine ikinci kural; bugün uymayan 13 dosya dondurulur (prompt 259).** Neden: Ümit (2026-12-15) büyük fonksiyonların ayrı dosyaya alınmasını istedi ve sınırı kendisi seçti: "80 satır".

- **Fonksiyon boyu kuralı: MyGort'in kendi kaynağında hiçbir fonksiyon 200 kod satırını geçemez; bugün geçen 30 işlev bugünkü boyunda dondurulur (prompt 258).** Neden: Ümit (2026-12-15): "eskiden yazılanlar ve yeni yazılacaklar, yorum ve boş satırlar çıkınca max 200 satır olabilir." Kapsam yalnız MyGort'in kendi kodu; hedef projelere ve `prototypes/` altına uygulanmaz.

- **Fazlar sırayla yürür: tek sıra kapısı; haftalık limit bekle ve devam yolunda (prompt 256, deneme 281).** Neden: deneme 281'de Faz 2 "You've hit your weekly limit" ile düştü; metin limit sayılmadı.

- **Okunamayan güvenlik çözümlemesi kapıyı kabul ettirmez; gerileme yaratan kapı onarımı geri alınıp aynı onarıma en çok 3 kez dönülür; hüküm PASS değilse iş "tamamlandı" yazılmaz (prompt 255, deneme 277).** Neden: deneme 277'de Faz 13'ün onarımı semgrep'i geçirdi ama iki eski testi kırdı (`regression-guard-fail`).

- **Eski test kaybı Faz 8 diliminin sonunda yakalanır; akış sonu emniyeti düşen iş "tamamlandı" yazılmaz (prompt 254, deneme 276).** Neden: deneme 276'da Faz 8'in ilk dilimi önceki isteğin uçtan uca testini değiştirdi (dört yer).

- **Durmuş işten sonra "devam" denince iş kuyruktan yeni istek olarak açılır; istek tabanı yoksa akış Faz 5'e girmez (prompt 253, deneme 274).** Neden: deneme 273'te iş Faz 14'te durdu, durum sıfırlandı (`iteration-state-reset terminal_fail`). 274'te "Kaldığın yerden devam et" orkestratörde `resume_pipeline` oldu.

- **Faz 9 çürütücüsünün yanlış alarm saydığı düşman testinin kırmızı testi kaldırılır (prompt 252, deneme 273).** Neden: deneme 273'te çürütücü düşman testi bulgusunu "testin kendisi yanlış" diye eledi, bulgu düştü ama kırmızı test dosyası diskte kaldı; takım Faz 14'e kadar kırmızı taşındı.

- **Faz 9 düzeltmesinden sonra MyGort tam takımı koşar, kırılmada aynı düzeltmeye döner; gerileme temeli isteğin çapasına göre (prompt 251, deneme 273).** Neden: deneme 273'te Faz 9'un arayüz düzeltmesi sayfayı yeni bileşene böldü, durum sırasına bağlı on testi kırdı ("tweak verified" birim testlerini koşmuyor).

- **Yaşayan döküman istek sonunda yalnız değişen bölümleri günceller (prompt 250, deneme 272).** Neden: prompt 249 ölçümü; küçük bir arama kutusu isteğinde ajan bütün belgeleri baştan yazdı (19,7 bin çıktı jetonu, ~86 sn / 106 sn).

- **Akış sonu: gerçek uygulama doğrulaması ve yaşayan döküman satırlarına süre ve araç sayısı (prompt 249, deneme 272).** Neden (ölçüm, `.mygort/trace.log`): Faz 17'den sonra 432 sn.

- **Faz 8 düşman testi: ajan yalnız kendi test dosyalarını koşar, tam takımı MyGort koşar; süre ve araç sayısı kayda (prompt 248, deneme 271).** Neden (ölçüm, `.mygort/trace.log`): adım 443 sn sürdü.

- **Kapı düzeltmesinin değiştirdiği eski test görünür olur (prompt 247, deneme 271).** Neden: deneme 271'de Faz 16 düzeltmesi önceki işlerin iki uçtan uca testinde silme düğmesinin seçicisini daralttı (`getByRole("button")` → `getByRole("button", { name: /notunu sil$/ })`), kapı yeşile döndü; ne kayıt ne özet satırı vardı.

- **Faz 8 dilim döngüsü, ilk adım: döngüyü model değil MyGort yürütür (prompt 246).** Neden: deneme 268 ve 270'te süre hedefin iki katı (yeni proje 32 dk, küçük istek 31 dk; hedef 15).

- **Deneme anahtarı: `MYGORT_TRIAL_RUN_AGE_GATED=1` ile Faz 11 ve Faz 17 proje yaşına bakmadan koşar (prompt 245).** Neden: deneme projeleri hep gençtir; prompt 152'nin yaş kuralı yüzünden Faz 11 ve 17 denemelerde hiç koşmuyordu (deneme 267: `project_age<6mo age=1`).

- **Faz 9: dökümden üretilen bulgu çürütülünce sessiz düşmez (prompt 244, deneme 264).** Neden: deneme 264'te "4 giriş noktası, 4 korumasız, 4 bulgu MyGort üretti" yazıldı, dördü de çürütüldü ve denetim kaydında tek satır yoktu (`phase-9.ts` yalnız kör nokta merceğinin çürütülenlerini yazıyordu); gerekçeler izde 100 karakterde…

- **"Hiçbir şey sorma" (tam otonom) modu kaldırıldı (prompt 242).** Neden: Ümit (2026-12-13): "\"hiçbir şey sorma\" modunu kaldıralım." Mod kapalıyken izlenen yol tek yol oldu; yeni davranış yazılmadı.

- **Ekransız koşu betiği serbest metne açık soruyu öneriyle yanıtlamaz (prompt 241, deneme 262).** Neden: deneme 262'de Faz 1, iadenin kayıttan mı ters transferle mi yapılacağını sordu; MyGort bu soruyu kendi kuralıyla (`isUserPreferenceClarify`) insana bıraktı, ama `harness-answer.mjs` önerili her soruyu yanıtladığı için kayda…

- **Faz 9: aynı isteğin iki kez gelmesi için zorunlu döküm; korumasız satırı MyGort bulguya çevirir (prompt 240, deneme 260).** Neden: aynı risk dört denemede dört ayrı gerekçeyle yazılmadı (236 ve 238 hiç; 248 "daily cap limits the harm"; 256 "beyond this scope"; 260 "Two withdrawals from the same request each deduct legitimately, so I'm not treating replay as a…

- **Bu istekte yazılmış ya da değişmiş dosya iterasyon kapılarıyla dondurulamaz; dosya planı dondurulmuş dosyayı değiştiremez (deneme 259).** Neden: deneme 259'da (para çekme isteğinin 2. denemesi) kaplama seçicisi, 1. denemede yazılan ve susturma işaretini taşıyan `tests/integration/test_withdraw_adversarial.py` dosyasını `file_immutable` ile dondurdu.

- **Düşman testi ajanı susturma işareti yazmaz; susturma kapısının düşüş nedeni düzeltmenin hedefini (dosya ve satır) taşır (deneme 258).** Neden: deneme 258'de bağımsız düşman testi ajanı kendi test dosyasına `except Exception as e: # noqa: BLE001` yazdı; susturma kapısı Faz 8'i düşürdü.

- **Faz 9 bulucusu gerçek zararlı riski bırakamaz: "düzeltmesi büyük", "kapsamı aşıyor gibi", "uygulama küçük ya da yerel", "istemcinin yeniden göndermesi gerekir" gerekçeleri kapandı (deneme 256).** Neden: deneme 256'da (e-cüzdan, spec yinelenen isteği dışlamıyor) "Error & edge paths" bulucusu "a replayed transfer request could move money twice" dedi, "adding a transaction-id scheme feels beyond this scope, so I'm leaning toward…

- **"Elle incele" notu kendiliğinden başlamaz; döngü kırıcı kuyruk işinde ayrı not açmaz ve gerçekte olacağı söyler; "Dur — elle inceleyeceğim" o anki işi de durdurur (deneme 250 ve 253).** Neden: deneme 253'te MyGort kendi yazdığı "Faz 8 art arda 3 kez geçemedi … (elle incele)" notunu kullanıcı isteği gibi Faz 1'den koşturdu; deneme 250'de döngü kırıcı "otomatik tekrarı durdurdum" derken iş 140 ms sonra baştan başladı ve…

- **Faz 8 yerel kod yazarı, adım C: Faz 8'de üretim dosyalarını Ayarlar'da seçilen Ollama modeli yazar. Uzak ajan yalnız planın test dosyalarını yazar; MyGort her üretim dosyası için yerel modeli bir kez çağırır (proje kuralları, beş başlıklı iş tanımı, var olan dosyada bugünkü içerik), cevaptaki tek kod bloğunu dosyaya yazar, test koşusunu yapar, düşerse ilgili dosyaları en çok iki kez yeniden yazdırır. Yazılamayan dosya ya da hâlâ düşen test görünür iletiyle uzak yazara geçer ve bugünkü akış sürer. Girdi sınırı her çağrıdan önce ölçülür; kod çıkmazsa 2. deneme sıcaklık 0.3 ve farklı seed, 3. deneme düşünme kapalı (yalnız model düşünme yeteneği bildiriyorsa).** Neden: Ümit (2026-12-11): proje kodu yerel modelden çıksın, uzak model değişse de proje etkilenmesin; "Modelin hiç kod üretmeden dönmesi asla kabul edilemez"; başarı kod kalitesi ve süreyle ölçülür.

- **Faz 8 yerel kod yazarı, adım B: Ollama bağlantısı ve Ayarlar'da "🖥️ Faz 8 kod yazarı". Varsayılan bugünkü uzak model; öteki seçenek bilgisayardaki Ollama modeli. Model adı hiçbir yere sabit yazılmaz: "Modelleri listele" Ollama'nın kendi listesini getirir, model oradan seçilir. Çağrı ayarları bağlam penceresi 24576, cevap sınırı 20000, sıcaklık 0, girdi sınırı 12000 token ile gelir ve değiştirilebilir. Ollama'ya ulaşılamazsa ya da seçili model listede yoksa ekran bunu yazar. Bu adımda Faz 8'in akışı değişmez (yerel yazım adım C'de).** Neden: Ümit (2026-12-11): "Ayarlarda model sabit yazılmasın.

- **Kuyruğa dönüp yeniden denenen iş aynı istektir: istek damgası ve istek tabanı ilk denemeninki kalır; Faz 9'un değişen dosya, bağımlı dosya ve önceden var olan test listeleri, eski test koruması, kural susturma ve ölçü ayarı ölçüsü, gerçek uygulama doğrulamasının dosya adı, davranış onayının önceki spec'i ve aynı işin önceki denemesinde verilen onaylar bütün denemeleri kapsar (prompt 232)** Neden: denemeler 250–252 (`e-cuzdan-236`): iş `2d25e35e` Faz 8'de düştü, kuyruğa döndü ve 140 ms sonra yeni yineleme olarak başladı.

- **Faz 8: yeni testler süre eşiğine dayanmaz; eski test bildirim satırının ikinci izin durumu (eski test yalnız duvar saati süre eşiği yüzünden yük altında düşüyorsa iddia yükten bağımsız ölçüye çevrilebilir, kullanıcıya bugünkü gibi sorulur); düz kırmızı tam koşuda düşen testlerin adları denetim kaydında, sohbet iletisinde ve düşüş nedeninde (prompt 231)** Neden: denemeler 248 ve 250 (`e-cuzdan-236`): Faz 9'un "her yüklemede bütün hareket geçmişi okunuyor" bulgusunun düzeltme turunda yazılan `tests/store-topup-history-scan.test.js`, 200 bin satırlık geçmişte yüklemenin 60 ms altında…

- **Gerçek uygulama doğrulamasının test dosyası adı istek damgasını taşır: özeti aynı sözlerle başlayan iki isteğin doğrulama testi artık aynı dosyaya yazılmaz; aynı istekte (Faz 16 dönüşündeki yeniden doğrulama, onarım turları, kesintiden sonra sürdürme) ad hep aynı (prompt 230)** Neden: deneme 249 (`e-cuzdan-236`, `a1189d4`): MyGort'in istek özeti önce projeyi tanıttığı için para çekme ve günlük yükleme sınırı isteklerinin özetleri aynı 125 karakterle başladı.

- **Faz 9 hata ve uç yollar merceğinin yinelenen istek cümlesi korumayı tanımlar: koruma yalnız durumun değiştiği yerde uygulanıyorsa sayılır; kilitli düğme ya da başka bir istemci tarafı denetim ve kaybı yalnız sınırlayan üst sınır koruma değildir (prompt 229)** Neden: deneme 248 (`e-cuzdan-236`, `a1189d4`): para yüklemeye günlük sınır isteğinde hata ve uç yollar bulucusu yüklemede çift istek korumasının olmadığını gördü ama bulgu yazmadı.

- **Faz 8 öncesi davranış onayı, Faz 3 etki analizinin "riske atar" (`at_risk`: davranış korunmalı) dediği önceki ölçütle eşleşen yeni ölçütü değişiklik saymaz: sorulmaz, onay kaydı ve not satırı yazılmaz, hiçbir şey sorma kipinde onaylanmaz; tek görünür ileti (prompt 228)** Neden: deneme 244 (`e-cuzdan-236`, `ba66090`): toplu gönderim isteğinde Faz 3 etki analizi sekiz var olan ölçütü `at_risk` yazdı (çift gönderim koruması ve yetersiz bakiye engeli dahil; gerekçe: ikisi de toplu gönderimde de tutmalı).

- **Faz 9 hata ve uç yollar merceği, durum değiştiren bir isteğin iki kez gelmesini sorar; yalnız ikinci uygulama gerçek zarar veriyorsa ve kodda onu durduran koruma yoksa bulgu yazılır (prompt 227)** Neden: denemeler 236 ve 238 (`e-cuzdan-236`, `f438c6e`): Faz 9 para gönderme kodunu iki kez inceledi (9 ve 5 bulgu); hiçbir `risk-decision` kaydı aynı isteğin iki kez gelmesinden söz etmedi, ne düzeltme ne not.

- **Faz 9 bulucunun "kapsam dışı" etiketi şartnameye karşı denetlenir: şartnamenin dışlamadığı bir koruma riski gideriyorsa not, yalnız o koruma için düzeltmeye döner (dışlanan şey eklenmez); okunabilir hükmü olmayan bulgu ayrı sayılır ve görünür (prompt 226)** Neden: deneme 234 (`e-cuzdan-234`, `0aca18a`): bulucu "sunucu bütün ağ arayüzlerine açık ve girişsiz; aynı ağdaki herkes başkasının parasını gönderebilir" bulgusunu `severity: low` ve "Out of scope: … host-binding the spec excludes" diye…

- **Faz 9 kapsam dışı bulguda "sorulsun mu" kararı gerekçesiz geçmez: karar hangi yönde verilirse verilsin iki cümle zorunlu (eklenmezse ne kaybedilir; neden soruldu ya da sorulmadı, dört koşuldan hangisi belirledi), biri boşsa ya da şablondaki yer tutucu aynen kaldıysa karar bozuk sayılır (soru yok, koruma yok, görünür uyarı, neden kayda); çürütücünün çıktı şablonunda hazır değer yerine yer tutucu; bulucunun kendi yazdığı kapsam dışı not da kararın kapsamında; API şablonu ve tek ajanın karar şeması aynı (prompt 225)** Neden: deneme 234 (`e-cuzdan-234`, `0aca18a`): üç kapsam dışı bulgunun üçü de gerekçesiz `show` kaydı aldı; dokuz çürütücü hükmünün dokuzunda çıktı şablonundaki hazır değerler birebir vardı (`ask_user` yanlış, gerekçe boş).

- **Faz 9, şartnamenin kapsam dışı bıraktığı bir korumayı bulunca kullanıcıya şimdi sorup sormayacağına kendisi karar verir (sabit eşik yok; karar var olan çürütücü hükmündeki yeni alan); sorarsa yanıtı bekler ve aynı akışta işler: «Ekle» bulguyu düzeltmeye çevirip var olan risk düzeltmesi dağıtımına verir, «Ekleme» bulguyu bugünkü 📌 satırında bırakır; "hiçbir şey sorma" kipinde sorulmaz; her kapsam dışı bulgu `risk-scope-question` olayıyla kayda girer, sayıları akış özetinde (prompt 224, ürün bölümü)** Neden: Ümit (2026-12-11): "senin koşumun sırasında bulguyu bana gösterdiğinde onu nerde göreceğim. ben bulguyu cevaplamak istiyorum. cevabımı koşuma dahil etmelisin." ve "buna mygort karar verebilmeli. karar eşiği sabit birşey değil.…

- **Oto onay listesi (`--allowedTools`) `claude` sürecine artık TEK değerde virgülle verilir (`--allowedTools "Read,Grep,Glob,Bash"`); üç başlatıcı bayrağı tek saf işlevden alır, boş ya da tanımsız listede bayrak yine yok, yalın ad olmayan girdi görünür hatayla durur; ret listesinin yazımı değişmedi (prompt 223)** Neden: `claude` 2.1.333 sürüm notu (belgedeki değişiklik günlüğü ve GitHub'daki CHANGELOG): "`--allowedTools` ve `--tools` birden çok değerle verilen bazı listelerde başlatmayı durdurur; listeyi tek değere koy, örnek…

- **MyGort'in `claude` ile başlattığı her ajan yalnız politikasının listelediği yerleşik araçları görür (`--tools` izin listesi artık her politikada) ve yalnız açıkça verilen MCP sunucularını yükler (`--strict-mcp-config` artık her çağrıda): öteki Claude oturumlarına mesaj ve ajan listesi, araç arama, bulgu raporu, zamanlayıcı gibi araçlar ve kullanıcının kendi MCP sunucuları ile claude.ai bağlayıcıları hiçbir MyGort ajanına sunulmaz; MyGort'in kendi sunucuları (codebase memory, cognee) açıkken eskisi gibi yüklenir (prompt 222)** Neden: deneme 230 (`~/mygort-deneme/veteriner-230`, yapı `6bb1bc4`): Faz 1 oturum ajanı (`claude-opus-4-8`) 2026-12-10 13:25:07 UTC'de `ListAgents` çağırdı; ret listesinde yoktu, `tool-permission-denied` yazılmadı. 112 projenin izinde…

- **Dört karar "bu ajan hangi dosyayı değiştirdi" sorusunu yalnız araç çağrılarından cevaplamaz, var olan dosya durumu ölçüsü de girer: Faz 8 teknik borç taraması, Faz 5 "değişiklik gerekmedi" kararı, kapı düzeltmesinden sonraki kurulum, yeniden başlatma ve geç düzeltme kararları, düşman testinin test dosyası listesi; MyGort'in projeye tek seferlik yazdıkları iş damgasında ajanın işi sayılmaz (prompt 221).** Neden: denemeler 227 ve 228: hiç yazma olayı yokken `phase-8-complete | green=2/3 debt=0`.

- **İşin tamamlanma kararı dosya durumunu da kanıt sayar: yazma kaydı yokken istek tabanından beri eklenen ya da değişen proje dosyası (MyGort'in kendi çıktıları hariç) işi tamamlar ve bu kör nokta sohbette ve denetim kaydında görünür; dosya yazan ajanların talimatı proje dosyasını dosya araçlarıyla yazmayı ister; deneme aracının hükmü yalnız süren istekten hesaplanır (prompt 220).** Neden: deneme 228 (`kargo-sabit-228`, build `8462268`, Faz 9 deneme anahtarıyla kapalı).

- **Sınıf başına ultracode anahtarı: Ayarlar'da güçlü ve dengeli sınıfın kendi ultracode kutusu (varsayılan kapalı, yalnız abonelik); açıkken o sınıfın modeliyle koşan uygun çağrı `--settings` içinde ultracode alır ve `--effort` aynen kalır; kapının göremeyeceği kanıta bağlı çağrı türlerine verilmez ve bu sohbete bir kez yazılır (prompt 219).** Neden: Ümit'in isteği (2026-12-10): "dengeli sonnet 5.5 yüksek ultracode / güçlü opus 4.8 max ultracode".

- **Ajanların yazamadığı MyGort kayıtlarına (`.mygort/`) bağlı kabul ölçütü, test ve çözüm üretilmez; düşman testinin bu kayıtları okuyan yeni dosyası geçersiz test sayılıp kaldırılır; reddedilen yazma `code-edit` yazmaz, ayrı ve görünür kaydedilir; değişen karar notu akış sonunda yeni kurala göre yenilenir (prompt 218).** Neden: deneme 218 (`veteriner-198`, kural değişikliği isteği) Faz 14'te kilitlendi.

- **Deneme anahtarı: MyGort süreci `MYGORT_TRIAL_SKIP_PHASE_9=1` ile başlatılırsa Faz 9 (risk incelemesi) o süreçte koşmaz; görünür kayıt ve ileti, akış Faz 10'dan sürer, hüküm KISMİ (prompt 217).** Neden: Ümit (2026-12-10 gece): "bu şekilde çok uzun sürüyor. faz 9 u atla sen koşarken".

- **Orkestratörün karar çıktısındaki düşünme alanı yalnız kararın kısa özetini ister; sürecin adım adım dökümü istenmez (prompt 216).** Neden: deneme 208 (2026-12-09, `veteriner-198`, commit `5e158cf`; güçlü sınıf `claude-fable-5-2`, dengeli sınıf `claude-opus-5-5`, bütün roller `cli`).

- **Güçlü sınıfın modeli bir mesajı güvenlik süzgecine takarsa orkestratör ajanı aynı mesajı dengeli sınıfın modeliyle yeniden dener (prompt 215).** Neden: deneme 207 (2026-12-09, `veteriner-198`, commit `2396bfa`; güçlü sınıf `claude-fable-5-2`, dengeli sınıf `claude-opus-5-5`, bütün roller abonelikte, API anahtarı yok).

- **Düşük sınıf ayarı kalktı; MyGort kendiliğinden hiçbir işi düşük sınıf modelle koşturmaz, çeviri ve ilgi işleri dengeli sınıfın modeline geçti (prompt 214).** Neden: Ümit'in kararı (2026-12-09, danışmanın prompt 214'ü): "gerek yok. düşük model kullanmasın mygort. dengeli ve güçlü yeter."; "Hazırla, çeviri dahil" cevabı ve "Gönder" onayı.

- **Ayarlar'da güçlü ve dengeli sınıfın kendi eforu; o sınıfın modeliyle koşan her çağrı tabanı bu efordan alır (prompt 213).** Neden: Ümit'in isteği (2026-12-09, danışmanın prompt 213'ü; "Sınıf başına efor ekle" cevabı ve "Gönder" onayı).

- **Kanıt taşıyan fazda (5, 8, 14, 15, 16) faz düşünce mahkeme düzeltmeden önce toplanmaz; akış doğrudan hata analizine gider (prompt 212).** Neden: Ümit'in yönü (2026-12-09) ve onayladığı ilke: kesin ölçünün kırmızısını bir model hükmü yeşile çevirmez; önce düzeltilir, yeniden ölçülür. 103 deneme projesinde bu fazlarda düzeltmeden önce toplanan 28 turun 28'i…

- **Model sınıfı işin türünden gelir; Faz 3'ün faz planı tümüyle kaldırıldı (prompt 211).** Neden: Ümit'in kararı (2026-12-09): planlayan ve denetleyen işler güçlü, kodu yazan ve düzelten işler dengeli sınıfla koşsun; işi yapan model işi denetlemesin.

- **Faz 3'ün "bu istek şu var olan davranışı bilerek değiştiriyor" kaydı kapı mahkemesine, kapı düzelticisine ve hata analizine gider (prompt 210).** Neden: üç ajan isteğin hangi davranışı bilerek değiştirdiğini bilmiyordu; eski biçimi doğrulayan eski test düşünce uygulama kodunu eski davranışa döndürmeye yönelebiliyordu.

- **fix(eski test koruması): kayıp birimi zarar görmüş taban satırı; eski teste yalnız ekleme yapan düzeltme artık reddedilmez, akış sonu emniyeti onaylı kaybı yeniden saymaz (prompt 209)** Neden. Deneme 203: Faz 10 lint düştü; kapı içi düzeltme iki kez yalnız satır ekledi (kullanılmayan değişkenlere beklenti) ve ikisi de `gate-autofix-old-test-refused` ile geri alındı, iş mahkeme, hata analizi ve Faz 0'a girdi.

- **feat(Faz 8 kapısı): yalnız testsiz kabul ölçütü düşürünce düşüş yerine kapı içi tek düzeltme turu; düşen fazın süre ve jeton kaydı Faz 0 kovası açılmadan yazılır (prompt 208)** Neden. Deneme 198, 200 ve 201: Faz 8 yalnız "testsiz kabul kriterleri" ile düştü (ölçüt adı test adında yok). 198'de 32 saniyelik test adı düzeltmesi için mahkeme, hata analizi ve Faz 0 koştu (5 dk 34 sn); 200 süre sınırında bu yolda…

- **feat(akış sonu): gerçek uygulama doğrulaması düşünce iş kuyruğa dönmeden bir kez Faz 16'ya dönülür; Faz 16'nın onarım döngüsü hatayı akış içinde düzeltir (prompt 207)** Neden. Deneme 193 ve 194: Faz 9'un bir düzeltmesi çalışan uygulamayı bozdu, bunu yalnız akış sonundaki kapı yakaladı; kapının tek yolu işi kuyruğa döndürmekti (ilk akış 52 dk'da KISMİ, ikinci deneme Faz 1'den yanlış sayfayı düzeltti).

- **fix(gerçek uygulama doğrulaması): ajan "test doğru, uygulama bozuk" deyince onarım turları durur; kök neden teşhisi kanıta, iletiye, kayda ve sonraki denemenin notuna taşınır (prompt 206)** Neden. Deneme 193 ve 194: Faz 9 düzeltmesi listeyi "Yükleniyor…" durumunda bıraktı, bunu yalnız gerçek uygulama doğrulaması yakaladı.

- **fix(Faz 7 göç): yazılacak göç dosyaları Faz 12/13'ün şema kurallarından yazmadan önce geçer; ret nedeni ve düzeltme yolu ajana döner (prompt 205)** Neden. Deneme 193'te Faz 7'nin hedefli düzeltmesi `.mygort/migrations/` altına geri alma bölümü olmayan bir tablo yenilemesi yazdı; Faz 13 bu dosyada altı kez `irreversible_migration` buldu, düzelticiler `.mygort/` altına yazamadı, bulgu…

- **chore(Faz 5 CSP): şablondaki taramanın ölçtüğü kuralların uzun anlatımı tek maddeye indi; düzeltme girdisi listede geçen her ihlal türü için şartı ve düzeltme yolunu söyler (prompt 204, plan P4 ölçüm deneyi)** Neden. Faz 5'in kaynak taraması (`violationsInLine`) altı türü ölçüyor ve düşünce fazın içinde düzeltme koşuyor; 101 deneme projesinde 9 düzeltmenin 9'u çözüldü.

- **fix(Faz 10 mimari): `arch-check.mjs` test dosyalarını ölçmez; ihlal iletisi dosyanın neden istemci sayıldığını yazar (prompt 203)** Neden. Deneme 190'da (yeni proje) Faz 8'in yazdığı Vitest birim testi `tests/unit/eslint-react-hooks-config.test.js` `node:fs` import ediyordu ve ESLint'e denetlettiği şablon dizgisinde `import … from "react"` geçiyordu.

- **fix(başlatma): ilk kurulumda spec başlatma komutlarını yapılandırılmış alanda taşır, yoksa yazılmaz; zaman aşımında ileti "öldü" demez, PORT gerçeklerini ve sözleşmesini söyler (prompt 202)** Neden. Bir deneme koşusunda sunucu çalıştı ama beklenen port yerine 3210'da dinledi; ileti süreç için "ÖLDÜ" yazdı (zincir süreci zaman aşımında kendisi durdurduğu için canlılık sorgusu hep "ölü" diyordu) ve düzeltici yanlış yere baktı.

- **feat(deploy): `npm run deploy` kaynak değişmediyse derlemeyi atlar; değiştiyse build numarası 1 artar ve uygulamanın sürüm alanına yazılır (prompt 201)** Ümit'in isteği (2026-12-03): "bu projeyi her seferinde derlemek yerine tekrar açılmasını nasıl sağlarım. derleme numarası sadece güncelleme varsa değişmeli", sonra "ekle".

- **feat(akış sonu): Faz 9'dan sonra yapılan düzeltmelerin farkı hükümden önce odaklı risk incelemesinden geçer; inceleme koşmadan ya da koşamazsa hüküm KISMİ olur (prompt 200)** Ümit'in plan isteği (2026-12-07, "denetim zincirindeki beş boşluk", boşluk 1).

- **feat(iş parçaları): ayar açıkken aynı mesajdan çıkan işler bir üst işin parçaları olur ve Prompt 195'in paralel küme yoluna girer; küme kurulamazsa nedeni denetim kaydına ve sohbete yazılır (prompt 198)** Ümit'in isteği: "worktree ayarı açıksa işi parçalarına bölsün… paralel çalışırlar" (2026-12-07).

- **chore(kurallar): eski 6. kuralın ("önden çöz") çalışma zamanı kopyaları Ümit'in yeni cümlesine çekildi: kapının yakaladığı şey için ayrıca karar ya da kural yazılmaz (prompt 199)** Ümit'in sözü (2026-12-07): "6 şöyle olmalı. daha önce gate ile yakalanmış bir şeye karar verme. tekrar yakalanır çünkü." Neden.

- **feat(iş parçaları): paralel kümenin birleşik sonucunda Faz 8'in tam takım ve ölçüt testi kapıları bir kez koşar; birleşik sınama düşerse düşüş tek parçaya bağlanabiliyorsa o parça Faz 0 ile ayıklanır (prompt 195, ikinci kısım)** Ümit'in sözü: "merge ettikten sonra tekrar test etmesi gerekir. hata çıkarsa ilgili iş parçasını faz 0 ile debug eder." Danışman kararı, madde 3 ve 4.

- **feat(iş parçaları): ayar açıkken kapsamı ayrık parçaların kodu izole worktree'lerde paralel yazılır; her parça Faz 3–7'yi sırayla koşar, birleşik sonuç Faz 9–17'den bir kez geçer (prompt 195, birinci kısım)** Ümit'in sözü: "worktree açıksa ve o iş parçası paralel geliştirmeye uygunsa, git worktree kullanarak paralel geliştirir ve o işin tüm parçaları bitince merge eder." Danışman kararı (B): parça spec'siz, onaysız ve Faz 6'sız kalamaz (katı…

- **fix(kayıt): Opus 5 ve Sonnet 5 çağrılarında düşünce metni artık kayda gelir; CLI ajanları düşünce özetini `--thinking-display summarized` bayrağıyla ister (prompt 197)** Kanıt (deneme 180, `veteriner-uzun-167/.mygort/trace.log`): düşünce yalnız `claude-haiku-4-5` çağrılarında vardı; Opus 5 ve Sonnet 5 çağrılarında "sağlayıcı düşünce metnini boş verdi" yazıyordu.

- **feat(kayıtlar): 📜 Kayıtlar görünümü — bütün `.mygort/` kayıtları zaman sırasıyla tek listede, bütün dosyalarda arama; seçili metne sağ tıklayıp yazılan fikir Enter ile sohbete gider ve koşan işi durdurmaz (prompt 196, ikinci kısım)** Ümit'in sözü: "ayrıca tüm logları bi yerde göstersin. ben adım adım okuyabiliyim. arama yapabiliyim." ve "yanlış olduğunu düşündüğüm yer olursa metni seçip sağ tıklayıp fikir yazabiliyim. enter a basınca mygort e gönderiyim o fikri".

- **feat(kayıt): her ajan çağrısının girdisi ve modelin düşünceleri `.mygort/trace.log` günlüğüne yazılır; CLI ve API yolu aynı kaydı üretir (prompt 196, birinci kısım)** Ümit'in sözü: "mygort yaptığı herşeyi ve kullandığı LLM lerin düşüncelerini bile loglasın. yapılan işle ilgli merak ettiğim bişey olursa ona soracağım." Yazılan.

- **feat(iş parçaları, ek karar): bölme yalnız "⚡ İş parçaları ve paralel iş kümeleme" ayarı açıkken yapılır; bölünmeyen iş tek iş parçası sayılır, başlangıç ve bitiş satırı her işte yazılır (prompt 194, ek karar)** Ümit'in sözü: "worktree ayarı açıksa işi parçalarına bölsün. o zaman süre uzaması ihtimali olmaz. paralel çalışırlar çünkü." Yazılan.

- **feat(iş parçası kaydı): Faz 3 her iş ve iş parçası için ayrı süre tahmini verir, işin kaydına yazar ve işin adıyla sohbete söyler; her işin ve her faz geçişinin satırı `.mygort/` altındaki iki CSV dosyasına yazılır (prompt 194, ikinci kısım)** Ümit'in isteği: "mygort faz 3 te her bir iş parçası başına süre tahmini versin" ve "…2 csv dosyası tutarak loglayabilir. … önemli olan herşeyin düzgün loglanması." Yazılan.

- **feat(iş parçaları): Faz 2 sonucundaki her ayrı iş bir iş parçası olur; parçalar üst işe bağlı olarak kuyruğa eklenir, öteki bekleyen işlerin önünde kendi sırasıyla Faz 3'ten koşar; üst iş bütün parçaları bitince biter (prompt 194, birinci kısım)** Ümit'in isteği: "iş parçası faz değil. faz 2 den çıkan sonucun içindeki her bir ayrı iş, iş parçasıdır." Parça başına süre tahmini ve iki CSV kaydı ikinci kısımdadır.

- **fix(Faz 4 merceği): onay otomatikse kör nokta merceği onayı bekletmez; sonucu en geç Faz 8 ve Faz 9 başlamadan bugünkü yazımla kayda geçer; onayı insan veriyorsa sıra aynı (prompt 193)** Kanıt (deneme 173, `veteriner-uzun-167`): spec 23:39:56'da yazıldı, onay bloğu 23:40:01'de geldi; mercek 23:40:01 → 23:42:00 (1 dk 59 sn, 22 tur) sürdü ve bu sürede başka iş yürümedi.

- **fix(mahkeme süre sınırı): mahkemenin tek turu en çok 300 sn sürer (abonelik ve API yolu aynı sabit); sınırda kesilen tur hüküm uydurmaz, "değerlendirme üretilemedi" yoluna düşer ve nedeni taşır; Faz 10, 11 ve 12'de müfettişe ulaşılamayan tur artık kabul edilip geçilmez (prompt 192)** Kanıt (deneme 166): Faz 8 düşüşünden sonra mahkeme 11 dk sürdü.

- **fix(eski test koruması): birim test kapısında (Faz 14) eski testi değiştirdiği için reddedilen düzeltmeden sonraki deneme mahkeme gerekçesi olmadan, reddedilen dosya ve yer adıyla kesin bir kısıtla koşar; aynı ret ikinci kez gelince üçüncü deneme yok (prompt 191).** Kanıt (deneme 164 ve 165, `veteriner-uzun-158`, 2026-12-06 UTC): Faz 5 ince ayarı listeye erişilebilir ad ekledi; 20:08:47 Faz 14 kırmızı, var olan testin `[aria-label], .slot-grid` seçicisi yeni `ul[aria-label]` öğesini buluyor.

- **chore(iz kaydı): Faz 9 bulucularının, çürütücülerin ve bağımsız düşman testi yazarının Bash komutları; gerçek uygulama doğrulamasında onarım turunu başlatan koşunun çıktısı iz kaydına yazılır (prompt 190; gözlem satırları, yeni modül yok).** Kanıt (deneme 163): istek koşusu 19 dk 6 sn sürdü; düşman testi yazarını Faz 9 bulucularıyla aynı anda koşturma tasarımı durdu, çünkü bulucuların Bash'i var (`phase-9-debate-review.ts` araç listesi Read/Grep/Glob/Bash; kum havuzu projeyi…

- **fix(risk düzeltme dağıtımı): düşman testi bulgusunun geçişi, önceki geçişte giderildiği MyGort'in kendi ölçümüyle kanıtlanınca ajan koşmadan kapanır (prompt 189 A2).** Kanıt (deneme 162): düşman testi bulgusunun kod geçişi (dördüncü geçiş) 88 sn koştu; oysa önceki `[1,3]` geçişi düşman testini zaten yeşile çevirmişti (izde `baseline_fixed_count: 2`).

- **fix(girişteki karar merceği): kör nokta merceği kararın yürütülmesini bekletmez (prompt 189 B). 189 A (düşman testi bulgusu ilk kod geçişine katılır) yazılmadı.** Kanıt (deneme 162, `veteriner-uzun-158`): koşu 18 dk 13 sn sürdü (hedef 15).

- **fix(iş kuyruğu): var olan projeye gelen yeni istek tavandaki işe "aynı" sayılıp yutulmaz; iletideki işler kuyrukta zaten varsa kuyruk hemen sürer (prompt 188).** Kanıt (deneme 161, `veteriner-uzun-158`): kuyrukta tek iş vardı, deneme tavanındaki ilk kurulum işi (`attempts: 3`).

- **fix(CLI ajanları, Faz 5): kişisel talimat dosyaları MyGort ajanlarına yüklenmez; yazmadan biten Faz 5 koşusunda zorunlu dosya "değişiklik gerekmedi" kararından önce denetlenir (prompt 187).** Kanıt (deneme 159, `.mygort/trace.log`): Faz 5 ajanı 4 saniyede, hiç araç çağırmadan "Bu kapsamlı bir iş; … Onay verirsen başlıyorum." yazıp bitti.

- **fix(gerçek uygulama doğrulaması, Faz 9 risk düzeltmesi): onarımın beklentiyi değiştirmesi ayrı neden ve doğru metinle yazılır; aynı yeri gösteren kod bulguları tek geçişte düzeltilir (prompt 186).** Kanıt (deneme 158): (A) Gerçek uygulama doğrulamasının ilk taslağı üç yanlış varsayımla yazıldı: sayfanın dili isteğin dili sanıldı (test tarayıcısının dili ayrıdır), seçici sıkı kipte iki öğeye eşleşti, iptal edilen randevu satırda "İptal…

- **fix(faz süre bütçesi): bütçesi aşılmış kesin kapıya yeniden giriş her zaman ölçümdür; süresini aşıp geçmiş bir kapıya aynı yinelemede dönülünce iş artık durmaz (prompt 185).** Kanıt: (A) Akış döngüsünün yeniden giriş karar noktası (`budgetVerifyRunAtReentry` → `budgetReentryDecision`) fazın son sonucuna bakmıyordu: bütçesi aşılmış ama GEÇMİŞ bir kapıya aynı yinelemede yeniden girilince, giriş düzeltme dönüşünün…

- **fix(Faz 16 hazırlığı, uçtan uca sözleşmesi): kurulum yeniden koşusu geç düzeltme damgasından ayrıldı ve akış başına bir kez; sözleşme metni eksik yapılandırmada çökmez (prompt 184).** Kanıt: 183'ün CI'ı kırmızı (koşu `47123305596`, 4 dosyada 27 test).

- **fix(uçtan uca sözleşmesi, Faz 16 hazırlığı, test güçlendirme): denetçi ve düzelticiler MyGort'in uçtan uca katmanını bilir; Faz 16 hazırlığı bildirimi değiştirince kesin kapılar bir kez yeniden koşar; güçlendirme turu üretim kodunu değiştiremez (prompt 183).** Kanıt (deneme 155 ve 156, proje `veteriner-uzun-155`): 155'te Faz 5 şablonun istediği uçtan uca test betiğini ve bağımlılığını bildirime yazdı; Faz 9 denetçisi Faz 16'dan önceki eksik ayar dosyasını ve test klasörünü bulgu yaptı, düzeltme…

- **fix(yapı planı): Faz 5 ajanına planın yalnız kendi payı gider; test dosyaları ve Faz 5'e yasak yollar "Faz 8'e bırakıldı" diye ayrı listelenir (prompt 182).** Kanıt (deneme 154): plan dört dosyaydı (`src/lib/animalActiveAppointmentCount.js` yeni, `src/pages/HomePage.jsx` ve `src/lib/i18n/messages.js` değişecek, `tests/integration/animalActiveAppointmentCount.test.ts` yeni).

- **fix(faz süre bütçesi): uygulanmış bir düzeltmenin kapı koşusu bütçe aşımında bir kez koşar (prompt 181).** Kanıt (deneme 153, `veteriner-uzun-140`): Faz 16 `e2e-fail`; mahkeme 11 dk 23 sn, hata analizi 4 dk 44 sn, Faz 0 D1 ve Faz 5 rötuşuyla düzeltme uygulandı, `fix-return-skip failed_phase=16 skip=7,8,9`, Faz 10–15 geçti.

- **feat(yapı planı): spec onayından sonra, kod yazılmadan önce değişecek ve yeni açılacak dosyalar çıkarılır; MyGort doğrular, mühürler, ajana verir ve sonda plana uyumu ölçer (prompt 180).** Faz 4 → Faz 5 geçişinde (`index.ts`, `runImpactCheckpoint` ile aynı desende `runStructureCheckpoint`) abonelik kipinde, stack biliniyorsa ve onaylı spec'in kabul ölçütü adları okunabiliyorsa tek salt okunur CLI çağrısı…

- **feat(gerçek uygulama doğrulaması): doğrulama testine tek onarım yerine en son koşunun çıktısıyla en çok üç onarım turu (prompt 179).** Kanıt: deneme 151 ve 152'de aynı istek iki kez `realapp-verify-fail` ile düştü.

- **feat(Faz 3 → Faz 8/5): iş paketi — kod yazan ajan önce dokunulacak var olan dosyaları okur; paket dışı yazım yalnız ölçülür (prompt 162, ilk adım).** Kanıt (kod): Faz 3'ün etki analizi dokunulacak birimleri ve bağımlılık genişletmesini kesin hesaplıyordu ama bu bilgi yalnız Faz 4 ve Faz 9'a metin olarak gidiyordu; Faz 8 ve Faz 5 ajanı projeyi baştan tarıyordu.

- **feat(Faz 3): etki analizi — istek projede var olan neleri bozar, kod yazılmadan tespit edilir; bozulacaksa karar kullanıcının (prompt 178).** Ümit'in açık isteği (kural 15 için): "faz 3 de istek projede neleri bozar tespit edilsin. bozulacak bişey varsa insana yükseltilsin konu. belki de o istek yapılmamalı. insan karar verir." Kanıt (kod): Faz 3 ajanı projeden hiçbir şey…

- **feat(Faz 8): kabul ölçütü kapsamasının kanıtı test dosyaları; doğrulama testinin onarımı beklenti kaybettiremez (prompt 177).** Kanıt (koşu kayıtları, veteriner-uzun-140): her istekte tek satır `tdd-green | green: AC1,AC2,AC3,AC4,AC5`, ardından `phase-8-complete … ac=true ölçü=ac-kapsama 5/5`.

- **feat(kapılar): ölçü ayarı gevşetilerek kapı geçilemez; ölçü bütünlüğünün üçüncü türü (prompt 176 B).** Kanıt (83 deneme projesinin iz kayıtları): kapı düzelticisi `playwright.config.ts`'e `testMatch: ['/*.spec.ts']` ekledi (hangi testlerin koşacağı daraldı), `.semgrepignore`'a dizin ekledi, Faz 5 `vitest.config.js` `exclude` listesini…

- **feat(spec bütünlüğü): onaylanmış spec onaydan sonra değiştirilemez; değişirse onaylı hâli geri yazılır (prompt 176 A).** Kanıt: kargo-iter-98, 2026-12-01 14:48:15, `cli-phase-8`: Faz 8 ajanı `devs/…/iter-spec.md`'nin "Risks" bölümünü Edit ile yeniden yazdı; hiçbir kayıt ya da kontrol fark etmedi.

- **feat(kapılar): kural kod içi işaretle susturularak kapı geçilemez; güvenlik bulgusu yalnız kullanıcı onayıyla yanlış alarm sayılır (prompt 175).** Kanıt (83 deneme projesinin iz kayıtları): ajanlar 61 susturma işareti ekledi (`eslint-disable-next-line` 26, `# noqa: BLE001` 20, `nosemgrep` 21, `@ts-expect-error` 2; Faz 8 ajanı 33, Faz 5 ajanı 7, kapı düzelticisi 21).…

- **feat(kapılar): eski testin beklentisi değiştirilerek kapı geçilemez; davranış değişecekse sorulur (prompt 174 B).** Koşu 150: kapı düzeltmesi önceki isteğin testindeki `toHaveText(String(feeValue))` beklentisini değiştirdi, kapı geçti, hüküm PASS oldu.

- **feat(Faz 9): çerçeve ya da bağımlılık klasörüne dokunan bulgu öneri olur (prompt 174 A).** Ümit'in kararı: "performans için kendiliğinden düzeltilsin. node modules gibi framework klasörü hakkındaki bakım için öneri olarak yazılsın." Çürütücü hükmünden sonra saf adım (`frameworkFolderToSuggestion`): `fix` bulgusunun risk ve…

- **feat(Faz 9): eski davranışın bozulup bozulmadığı da incelenir (prompt 173).** Ümit'in isteği: "faz 9 un başka görevi de var. projenin eski halinde ne bozuldu onu da bulması gerekiyor." Faz 9'un çok ajanlı incelemesine birinci dalgada sekizinci bulucu eklendi (`regression`, "Regression of existing behavior"); yeni…

- **feat(gerçek uygulama doğrulaması): düşüşün kanıtı yakalanır ve yeniden denemeye taşınır (prompt 172).** Koşu 151'de doğrulama "Test timeout of 30000ms exceeded" ile düştü; hangi adımda beklendiği kayıtta yoktu ve yeniden deneme yalnız 120 karakterlik bir cümle gördü.

- **test(kaynak metni iddiaları): `iteration-base.test.ts` 170'in değiştirdiği satırı arıyordu (prompt 171).** Yoklamanın aday hesabı iddiası artık `codeText` üzerinden, değişken adından bağımsız bir kalıpla (`computeChangedScope`'a dördüncü girdi olarak durum verilir) bakıyor; ürün kodu değişmedi.

- **feat(Faz 9, Faz 8): arayüz ve veritabanı düzeltmeleri tek geçişte; test güçlendirme kod kesinleşince bir kez (prompt 170).** Koşu 150'de Faz 9 altı "düzelt" kararını altı ayrı geçişte koştu (üç arayüz geçişi komşu satırlara) ve üç kod geçişinin her biri yoklamayı yeniden koşup iki kez güçlendirme turu açtı; koşu 149'da ana geçişin güçlendirmesi kod kesinleşmeden…

- **feat(düşman testi): ajana bu istekte değişen dosyalar hazır verilir (prompt 169).** Koşu 148-149'da ajan ilk yazmaya kadar 109-160 saniyeyi "neler değişti" aramasıyla geçirdi.

- **test(kaynak metni iddiaları): açıklama satırları ve satır kaydırması iddiaları bozmasın — tek ortak yardımcı (prompt 168).** CI'da `ui-rereview.test.ts` `advanceToNextPhase(6)` sayımı açıklama satırındaki adı da saydı (2 ≠ 1); aynı sınıf üçüncü kez (155, 159).

- **fix(Faz 3, Faz 6): Faz 5 kapsam dışıyken arayüz onaydan sonra değişirse inceleme bir kez daha istenir; brifin faz listesi uygulananla aynı (prompt 167).** Koşu 148: "randevuya ücret alanı + listede ücret + toplam" isteğinde brif Faz 5'i ve 6'yı "atlanacak" gösterdi; Faz 6 var olan arayüzü gösterip 21:52:55'te onay aldı, Faz 8 21:56'da `HomePage.jsx`'i değiştirdi → değişen arayüz hiç…

- **fix(kapsam, yoklama): derleme çıktısı "bu istekte değişenler" kapsamına girmesin; küçültülmüş satır bozulmasın (prompt 166).** Koşu 148: yoklama `dist/assets/index-BSy4IF8g.js:1` (küçültülmüş paket, tek satır) üzerinde `strict-eq-flip` denedi, testler onu yüklemediği için "kaçtı" → iki boşa güçlendirme turu (42 + 22 sn) ve iki yanlış `tdd-tests-weak`; aynı liste…

- **fix(kapsam): "bu istekte değişen dosyalar" isteğin başladığı andaki duruma göre; HEAD'e göre değil (prompt 165).** Kanıt (MyGort'in kayıtları, `phase-9-tech-debt-scan` ile o istekte yazılan dosya sayısı): `veteriner-uzun-140` istek 7'de 26 dosya tarandı, yazılan 1; `veteriner-sabit-129` istek 2-9'da hep 23-24 tarandı, yazılan 2-5; aynı bulgu sayısı her…

- **feat(Faz 8): test geçerliliği yoklaması kesin kurallarla çalışır ve sonuç doğurur (prompt 161).** Ümit'in açık isteği: kesin kapıların baktığı testleri de model yazıyor, test zayıfsa kapı yeşil yanar ama iş yapılmamış olur ("MyGort koda bilerek küçük bir bozukluk koyar; testler kırmızıya dönmüyorsa test işe yaramıyor" — "ok").

- **feat(Faz 9): risk incelemesi kodu yazan Faz 8 modelinden farklı bir modelle koşar (prompt 160).** Ümit'in açık isteği (kural 15): "farklı aileden seçeriz ya da farklı model seçeriz. hiç bişey yapamazsa bi alt ya da üst versiyon numarasını seçer mygort." Kendi kendini denetleme denetim değildir; varsayılanda `tdd-codegen` ve…

- **test(Türkçe kip): kural metni iddiaları satır kaydırmasından etkilenmesin (prompt 159).** CI'da `turkish-mode.test.ts` "NEVER glue two Turkish words with a hyphen" iddiası, kural metninde "hyphen" sonraki satıra kaydığı için düştü; kurala bakan yedi iddia boşlukları tekleştirilmiş metinde arar (`oneLine`).

- **fix(faz model planı): Faz 9 dengelinin altına inmesin; gösterilen efor uygulananla aynı; kayıtsız ucuzlatma yok (prompt 158).** Koşu 146 (planın ilk gerçek koşusu): Faz 3 "Faz 9: ucuz · düşük" dedi, Faz 9 `model-plan-applied tier=cheap effort=low` ile 10 dk 48 sn sürdü ve 0/2 bulgu doğruladı (önceki altı koşuda 1-5 dk, gerçek bulgu).

- **feat(dil): `turkish` ayarı (varsayılan AÇIK) — çevirmen atlanır, MyGort bütün modellerle Türkçe konuşur (prompt 157).** Ümit'in açık isteği (kural 15 istisnası): "mygort de bi ayar koy. turkish: on olsun default. bu ayar on ise translator katmanı atlanır. bütün modellerle türkçe konuşur mygort".

- **chore(belge): kullanılmayan üç md dosyası silindi (prompt 156).** Silmeden önce her biri doğrulandı (`git grep`, CHANGELOG ve `prototypes/` hariç): `KOD-ANALIZ-RAPORU.md` ve `MISSIONS-ENJEKSIYON-RAPORU.md` (kök; 2026-06-07 tarihli tek seferlik inceleme ve öneri raporları) hiçbir dosyada anılmıyor.

- **docs(README): README iki A4'e indi; ayrıntılar `docs/` altına olduğu gibi taşındı (prompt 154).** Ümit'in isteği: "githubda readme de çok fazla detay vermişiz. sayfadaki resime dokunmadan detayları sil yazıdan … 2 sayfa a4 gibi olsun en fazla".

- **feat(Faz 3): her faz için model sınıfı ve efor planı; ilk sürümde Faz 8 ve Faz 9'da uygulanır (prompt 153).** Ümit'in açık isteği ve onayı (kural 15 istisnası): "faz 3 hangi fazda hangi AI ı hangi eforda kullanmamız gerektiğini de düşünsün … ayarlar kısmında belirlenen sabit seçimlerden kurtulmak istiyorum." Yeni modül yok: var olan…

- **feat(Faz 11, Faz 17): proje 6 aylık olunca devreye girsinler (prompt 152).** Ümit'in açık kararı: "11 ve 17 koşullu olsun. proje yaşı 6 ay olduğunda devreye girsinler." Gerekçe (denemeler): Faz 11 genç projede yalnız test dosyalarındaki tekrarı yakaladı (koşu 133, 143; 3,5 dk ve bir regresyon); Faz 17'nin `nuclei`…

- **fix(Faz 11): kopya kod ölçümü test dosyalarını saymasın; ölçüm ürün kodu içindir (prompt 151).** Koşu 143: Faz 11 `simplify-agnostic-fail` "kopya kod 70 satır arttı (temel 0 → 70)" — tekrarlanan bloklar iki test dosyasındaydı (entegrasyon testi ile bağımsız düşman testi, kasıtlı olarak ayrı ajan ve ayrı dosya, aynı kurulum kodu).

- **fix(uçtan uca test kuralı): MyGort'in yazdırdığı testler öğeleri tam eşleşmeyle bulsun; sonraki özellik eski testi bozmasın (prompt 150).** Koşu 142: ilk yinelemenin testi `getByLabel('Owner name')` kullandı; sonraki yinelemede eklenen arama kutusunun etiketi de "owner name" içerdi → bulucu iki öğeyle eşleşti, eski test Faz 16'da düştü (`e2e-fail`), düzeltici `{ exact: true }`…

- **feat(süre tahmini): iş başında faz başına süre tahmini, iş sonunda tahmin–gerçek karşılaştırması, kayıtlardan öğrenme (prompt 149).** Ümit'in açık isteği ve onayı (kural 15 istisnası): "faz 3 ya da faz 4 de yapılacak işin her adımının zaman maliyetini de söylese harika olurdu … faz 17 bitince de zaman maliyetleri tuttu mu ona bakarız … spesifik rapor tutar … o raporlara…

- **fix(MyGort'in kendi dosyaları): her projede yeniden düşen iki kapı kaynağında düzeltildi; tarayıcıda proje başına tek sekme (prompt 148).** Koşu 141'de (aynısı 125 ve 130'da) Faz 10 `code-quality-fail` MyGort'in kendi duman testi şablonunu yakaladı (`mygort-e2e/smoke.e2e.ts`, `mygort-swallowed-error-js`: giriş beklemesindeki boş `catch` işleyicisi); düzeltici her projede aynı…

- **test(kapı içi düzeltme): 145A'nın test dosyası ayrıştırılabilsin (prompt 147).** `gate-autofix-loosening.test.ts` CI'da `[PARSE_ERROR] Unterminated string` (37:80) ile düşüyordu: çift tırnaklı dizide ham satır sonu vardı; dosya hiç ayrıştırılamadığı için iddiaları hiç koşmadı.

- **feat(faz bütçesi): her fazın bir üst süre bütçesi var; aşılınca faz görünür biçimde ve son kanıtla düşer, iş kendiliğinden Faz 1'den yeniden koşmaz (prompt 146).** Yeni mekanizma — kural 15'in istisnası: Ümit açıkça istedi ("her fazın max timeout kaç olmalıdır düşün. her faz ayrı iş yapıyor").

- **fix(Faz 9): risk düzeltmeleri şartname istemedikçe ürüne hız sınırı ve sessiz liste kesmesi eklemesin (prompt 145 B).** Veteriner projesinin ilk yinelemesinde (koşu 129; istek "Giriş yok" diyen yerel bir klinik uygulaması) Faz 9'un risk düzeltmesi yazma uçlarına IP başına `WRITE_MAX_PER_WINDOW = 20` / `WRITE_WINDOW_MS = 60_000` (aşınca 429) ve listelere…

- **fix(kapı içi düzeltme): düşen bir test kapısı test düzeneği gevşetilerek geçirilmesin — yeniden deneme ekleme/artırma ve testi atlama düzeltme sayılmaz (prompt 145 A).** Koşu 138'de Faz 16 düştü; mahkeme "paralel test çalıştırmasına özgü bir ortam sorunu … gerçek düzeltme test yapılandırmasında (rate limit artırımı, sıralı çalıştırma veya test izolasyonu)" dedi, düzeltici yalnız `playwright.config.ts`'te…

- **test(kapı sözlüğü): `loadGatePool` testi sabit "6 kapı" yerine havuzun gerçek içeriğini denetlesin (prompt 144).** 142'de `file_must_change` silinince havuzda 5 kapı kaldı; `gate-overlay-pool.test.ts` hâlâ `toHaveLength(6)` bekliyordu ve CI düştü (koşu 46880825033, `ba96218`).

- **fix(açılış): Faz 10-16 arasında bir mekanik faz yarıda kesilince açılışta iş Faz 1'den baştan başlamasın; o fazdan sürsün (prompt 143).** Koşu 134'ün yeniden koşusu Faz 12'nin ek taramaları sürerken kesildi: kayıtta `phase-12-skipped` (`missing_command npm run perf`), `bundle-budget-pass`, `db-schema-perf-pass`; ne `phase-12-covered-by-extras` ne `phase-12-complete`, durumda…

- **refactor(yineleme kapıları): `file_must_change` kapı sözlüğünden kaldırıldı — tahmine dayalıydı, doğru bir işi düşürüp bütün işi baştan koşturdu (prompt 142).** Koşu 134'te istek açıkça "Ana sayfadaki hayvan ve randevu listeleri olduğu gibi kalsın" dedi; seçici `file_must_change` + `src/pages/HomePage.jsx` seçti, gerekçesi "Ana sayfanın değişmediğini doğrulamak için…" (anlam ters).

- **fix(hüküm): sonradan tamamen onarılan regresyon açık kapı düşüşü sayılmasın (prompt 141).** Koşu 133'te Faz 11'in kapı içi düzeltmesi (kopya test kodunu ortak yardımcıya taşıma) iki testi bozdu: `regression-guard-fail` (faz 11), mahkeme `mahkeme-escalate-accept-continue`.

- **fix(Faz 6 onayı): inceleme park etmişken MyGort'in yazdırdığı üç onay komutu (`tamam` / `devam et` / `onayla`) birebir yazılınca onay doğrudan işlensin; model yorumuna bırakılmasın (prompt 140).** Koşu 129'da Faz 6 parkında ilk "tamam" orkestratör modelince `cancel_pipeline` sayıldı (model, Faz 1'de bir soruya verilen "iptal olarak işaretle" cevabını güncel istek sandı; yıkıcı karar yalnız onay sorusu sayesinde uygulanmadı)…

- **fix(ESLint iskeleti): MyGort'in ESLint iskeletinin paketleri iskeletin sınandığı uyumlu sürüm hatlarında sabit kalsın; `peerOptional` da bağlayıcı (prompt 139 B).** Koşu 128 ve 120'de `npm install` ERESOLVE ile düştü: `eslint ^9.7.0` (eslint-plugin-react 7.37.5'in eş bağımlılığı en çok ^9.7) ile `@eslint/js ^10.0.1` (`peerOptional eslint ^10`) birlikte yazılmıştı. 128'de ajan 137'nin kuralına uyup…

- **fix(orkestratör bağlamı): Faz 6 incelemesi beklerken "tamam" her zaman arayüz onayı anlaşılsın (prompt 139 A).** Koşu 128'de Faz 6 park etmişken sürücü dört kez "tamam" yazdı; orkestratör sırayla `chat` ("ESLint yardımcı paketini 9.x serisine düşürme talebini not ettim"), `run_maintenance` (MyGort reddetti: "önce incelemeyi bitir"), `chat` ve ancak…

- **fix(uçtan uca testler): ortak veri üzerindeki toplam ve en uç değer iddiaları veritabanında yalnız testin kayıtları varmış gibi davranmasın (prompt 138).** Koşu 125'te gerçek uygulama doğrulamasının testi bugüne iki koşu ekleyip hızlısının `entry-fastest` taşıdığını iddia etti; ortak SQLite veritabanında o haftanın daha hızlı bir koşusu vardı → `realapp-verify-fail`, ilk akış PARTIAL, iş…

- **fix(bağımlılık sürümleri): sürüm seçilirken paketlerin birbirine uyumu da denetlensin (prompt 137).** Prompt 134'ten sonra ajan her paketi `npm view <paket> version` ile ayrı ayrı sorgulayıp en güncel sürümle yazdı; koşu 120'de Faz 5 `eslint ^9.7.0` (eslint-plugin-react 7.37.5 en çok eslint 9.7'yi destekliyor) yanına `@eslint/js ^10.0.1`…

- **fix(ajan temizliği): ajanın arka planda başlattığı sunucu ajan bitince yaşamasın; prompt 51'in grup kapatmasının kaçırdığı artık dinleyiciler süpürülsün (prompt 136).** Koşu 115'te Faz 8 ajanı duman testi için arka ucu Bash ile arka plana attı (`(VET_DB_FILE=… PORT=3001 node server/index.ts &) ; sleep 1; curl …`) ve kapatmadı; süreç koşudan 2 saat sonra hâlâ `*:3001` dinliyordu (PPID 1, PGID = Bash…

- **fix(açılış): akışı bitmiş ama "tamamlandı" damgası atılmadan kapanmış iş açılışta baştan koşmasın; tamamlanma adımı bitirilsin (prompt 135).** Deneme 110'un işi 22:56:01'de `phase-17-complete` ve `pipeline_end` PASS aldı ama kuyrukta "running" kaldı: "done" damgası akış sonu işlerinden (yaşayan belge, devs tazeleme, prototip, raporlar, overlay kapısı) SONRA atılıyor, bu aralık…

- **fix(bağımlılık sürümleri): ajanlar sürümü ezberden yazmasın, paket yöneticisinin salt okuma sorgusundan alsın; Faz 13'ün güvenlik düzeltmesi geçişli bir paketi büyük sürüme zorlamasın (prompt 134).** Python'da Faz 8 ajanı `requirements.txt`'i ezberden yazıyordu (`flask==3.1.0`) ve Faz 13 her seferinde "Found 6 known vulnerabilities … flask 3.1.0 … Fix Versions 3.1.1 / 3.1.3" yakaladı (denemeler 91, 93, 94, 98, 105).

- **fix(kapı içi düzeltme): Faz 11-17'deki düzeltme test dışı bir ürün dosyasına dokunduysa önceki kesin kapılar yeniden koşsun; geç bir düzeltme önceki bir kapının sağladığını sessizce geri almasın (prompt 133).** Deneme 106'da Faz 13'ün kapı içi düzeltmesi güvenlik açığı için `package.json`'a `"overrides": { "react-router": "^7.18.3" }` ekledi (`react-router-dom` 6 altında 7 → uygulama bozuldu); Faz 16'nın uçtan uca komutu zaman aşımına uğradı, Faz…

- **fix(Python ortamı): bayat bayt kodu önbelleği eski kodu çalıştırmasın; MyGort'in başlattığı komutlar ve ajanlar projeye `__pycache__` yazmasın (prompt 132).** Sabit Python denemesi 105 PASS ama 33 dk (önceki iki deneme 18-19 dk): 19:19:57 Faz 14 `unit-fail` (7 kırık test); mahkeme ~21 dk uğraştı ("Check pyc header - stored timestamp vs actual file mtime") ve sonunda buldu: "kaynak kod mantığı…

- **fix(uçtan uca testler): MyGort'in yazdırdığı test yazıldığı anda iki kez koşturulsun; veri kuralı dar aralıklı ve sabit saatli "tekil" değerleri de kapatsın (prompt 131).** Deneme 104'te (128'li derleme) gerçek uygulama doğrulamasının testi tarihi `Date.now()`'dan türetti ama `10 + (unique % 50)` gün ve sabit saat kullandı — yalnız 50 olası yuva.

- **fix(kör nokta merceği): `high` görüşler ayrı iş açmasın; aynı yinelemede Faz 9'un çürütücüsüne gitsin. Mercek işi üreten yol silindi (prompt 130).** Her mercek işi Faz 1'den tam bir akıştı ve ana akış PASS dedikten SONRA koşuyordu (hüküm görüşü yansıtmıyordu): deneme 97'de "eşik tarihi sabit mi?" işi Faz 1 ajanı 40 sn'de "iddia geçersiz" dediği hâlde Faz 17'ye kadar gitti, reddedilip…

- **fix(çalışma zamanı hata eklentisi): MyGort'in Vite geliştirme eklentisi sayfaya satır içi betik koymasın; uygulamanın CSP'sine dokunmadan aynı kökenden çalışsın (prompt 129).** `mygort-runtime-error-plugin.cjs`'in `transformIndexHtml`'i sayfaya satır içi `<script>` ekliyor ve hataları başka bir kökene (`http://localhost:<port>/__mygort/runtime-error`) POST ediyordu.

- **fix(uçtan uca testler): MyGort'in yazdırdığı e2e testleri uygulamanın tekil tutabileceği her değeri koşu başına tekil üretsin; aynı veritabanında yeniden ve paralel koşabilsin (prompt 128).** Deneme 102'de uygulamanın kuralı "aynı tarih ve saatte ikinci randevu alınmasın" iken `mygort-e2e/` altındaki iki test (ilk yinelemenin gerçek uygulama doğrulama testi ve düzeltmenin yazdığı `filter-date-auto-switch.e2e.ts`) aynı sabit…

- **fix(Faz 1 ve Faz 4 şablonları): var olan projede "tutucu varsayılan" var olan davranışı korumak demek olsun; istenmeyen bir varsayılan eski davranışı değiştirmesin (prompt 127).** Deneme 102'de var olan veteriner projesine "randevu listesine tarihe göre filtre ekle" istendi.

- **fix(düşman testi): ajana MyGort'in kullandığı test komutu verilsin; ajan test aracını bulmak için diskte ve kullanıcının ev klasöründe arama yapmasın (prompt 126).** Sistem istemi "RUN them with the project's test command via Bash" diyordu ama komutu hiçbir yerde vermiyordu; Python projesinde araç `.venv/bin/` altında olduğu için ajan onu aradı (MyGort'in "proje dışı yol" uyarıları): deneme 93…

- **test(uçtan uca): `project-type-classifier` sahtesi özgün modülü geçirsin; 122'nin `mergeProjectFacts`'i eksik kalıp Faz 2'yi düşürüyordu (prompt 125).** CI 46661576086 (`68a9717`): `test/integration/pipeline-e2e.test.ts`'in iki testi ("spine: 2→17 tam geçiş…", "codegen-dahil: Faz 5 (UI) + Faz 8 (TDD)…") `phase-3-complete bekleniyor` ile düştü; gerçek hata…

- **fix(iş tamamlanma): kör nokta merceğinin doğrulama işi akışı bitirip "değişiklik gerekmedi" sonucuna vardığında kuyruğa geri konmasın; görünür notla tamamlansın (prompt 124).** Deneme 97'de mercek işi "Spec, AC3'te eşik tarihini sabit değer olarak yazıyor…" yineleme 5'te koştu: Faz 2 ajanı "This was a verification task, not a code change" dedi, Faz 3 kapsamı Faz 8'i dışarıda bıraktı, akış `phase-17-complete` ile…

- **fix(kod haritası): var olan projeye (daha önce bir akışı tamamlanmış ya da MyGort dışından açılmış) başka projelerin senaryo dosyaları yerleştirilmesin (prompt 123).** Deneme 97'de aynı Python API projesinin dört yinelemesinin dördünde (ilk akış 12:06'da tamamlanmıştı) harita başka projelerin senaryolarını yerleştirdi ('Book lending tracker …' 9 dosya, 'Shared task list JSON REST API' 5 dosya; puanlayıcı…

- **fix(Faz 2): var olan projede proje türü, veritabanı bilgisi ve arayüz fazları her yinelemenin metninden yeniden belirlenmesin; arayüzlü projede Faz 6 atlanmasın (prompt 122).** Deneme 97'de aynı API projesinin dört yinelemesinden biri (mercek doğrulama işi: "örnek tarih sabit mi?") `project_type: unknown, has_database: false` sınıflandı → `skip_ui_phases: false`; arayüzü olmayan projede Faz 6 açıldı ve…

- **fix(davranış onayı): yineleme spec'inde yeniden yazılmayan eski ölçüt "kaldırılıyor" sayılmasın; yalnız yeniden yazılıp değişen davranış sorulsun (prompt 121).** Deneme 96'da (var olan kargo API'sine isteğe bağlı tahmini teslim tarihi) akış Faz 8'den önce "Var olan bir davranışı kaldırmak üzereyim: • Bir kargo kaydı oluşturmak … Bu davranışı kaldırayım mı?" sorusunda durdu; davranış genişliyordu.

- **test(Faz 9 düşman testi bulguları): sahte CLI'nın kurulumu düzeltildi; 119'un 8 testi CI'da düşüyordu (prompt 120).** CI koşuları 46644533714 (`077c9c3`) ve 46644604982 (`3f8760a`): `test/phase-9-adversarial-findings.test.ts`'in `runDebateReview` gruplarındaki 8 testin 8'i `TypeError: Cannot read properties of undefined (reading 'systemPrompt')` ile…

- **fix(Faz 9): Faz 8 düşman testinin bulguları Faz 9'da kaybolmasın; bulucu mercekleri atlanarak doğrudan çürütücülere gitsin (prompt 119).** Deneme 94'te (Python API) düşman testi gerçek bir spec ihlali buldu ("AC1: a newly created shipment is not persisted with an initial status …", test kırmızı).

- **fix(kör nokta merceği): mercek işinin kendi Faz 4'ü yeni mercek işi açmasın; zincir bir adımda bitsin (prompt 118).** Koşu 88 kuyruğunda her mercek işinin kendi Faz 4'ü yeni bir mercek işi açtı (5 işte 5).

- **fix(Faz 10): ana lint aracı yoksa ya da işletim sistemi onu engellerse MyGort'in stack'ten bağımsız ek kontrolleri yine koşsun (prompt 117).** Deneme 91'de (sabit Python API) hüküm KISMİ'ydi; tek neden GORT'un ruff'ı başlar başlamaz öldürmesiydi (`blockedTools: [".venv/bin/ruff"]`).

- **fix(işletim sistemi engeli, açılış): park kuyrukta iş olup olmamasından bağımsız sürsün (prompt 116).** 114'ün CI koşusu (46622796047) kırmızıydı: `test/env-block-park.test.ts`, kuyrukta yalnız biten iş varken `env-parked` (taskId null) bekliyordu, `decideBootQueueAction` `none` döndü — "iş yok" erken dönüşü park denetiminden önce geliyordu.

- **fix(Faz 8 uygulama ölçümü): hata kataloğu klasörü uygulamanın kendisince kurulsun; düzeltmeden sonraki test denetimi düşman testinin zaten kırık testlerini düzeltmeye yüklemesin (prompt 115).** Koşu 87'de (Python API, PASS) düşman testinin yazdığı testler kırmızıydı (`adversarial-test-fail`, Faz 9'a doğru gidiyor).

- **fix(işletim sistemi engeli): program engellenince akış park etsin; kuyruktaki öteki işler de kendiliğinden başlamasın, `devam` aynı işi kaldığı fazdan sürdürsün (prompt 114).** Koşu 88'de (Node web, derleme `57556fa`) 113 engeli doğru tanıyıp görünür durdu (`os_blocked … evidence=dump`), ama aynı anda uzlaştırma niyeti ve spec onayını sildi; canlılık bekçisi 07:53'te Faz 4 kör nokta merceğinin kuyruğa koyduğu işi…

- **fix(Faz 5 kurulumu): işletim sistemi kurulum sırasında bir programı başlar başlamaz öldürünce MyGort bunu bildirim dosyası hatası sanmasın; programın adını söyleyip dursun (prompt 113).** Koşu 86'da (Node web) `npm install` çıkış 1: esbuild'in kurulum betiği `…/node_modules/esbuild/bin/esbuild --version` çalıştırdı, Santa (Lockdown) ikiliyi başlar başlamaz öldürdü (`status: null`, `signal: 'SIGKILL'`, boş çıktı).

- **fix(Faz 8 mesajı): entegrasyon testlerinin yerini söyleyen cümle sözleşme bölümüne bağlı olmasın; düzeltme kipi dışındaki her geçişte bilinen profilden gelsin (prompt 112).** Prompt 110'un cümlesi `projectContractSection` içindeydi; o bölüm yalnız taze tespit `unknown` iken eklenir.

- **fix(kapı düşüş metni): aracın iki çıktı akışı da düzeltene ulaşsın; pip-audit bulgu sayısı yakınsama sayacına girsin (prompt 111).** Koşu 83'te Faz 13 üç kez `stdout_len:158, stderr_len:43` ile düştü: 43 karakter pip-audit özeti ("Found 2 known vulnerabilities in 1 package"), 158 karakter tablo (paket, sürüm, kimlik, düzeltilen sürüm).

- **fix(Faz 15 ve hüküm): entegrasyon testlerinin yeri ajana baştan söylensin; arayüz sunmayan türde entegrasyon testi yoksa hüküm KISMİ olsun (prompt 110).** Python API koşularında (79, 82) Faz 15 "tests/integration yok" ile `missing_command` atlandı; 73 ve 74'te ajan klasörü rastlantıyla kurmuştu.

- **fix(sızma testi): işletim sistemi nuclei'yi öldürünce tarama "temiz" sayılmasın; yapılmadı sayılsın, hüküm KISMİ olsun (prompt 109).** Koşu 82'de nuclei (Santa, Lockdown) 0,12 sn'de öldü ve Faz 17 "✅ … temiz" yazdı; denetim kaydı ayrıntısız `phase-17-complete`.

- **fix(kapı komutları): işletim sistemi aracı başlar başlamaz öldürünce MyGort bunu kod hatası ya da zaman aşımı sanmasın; araç görünür atlansın, hüküm KISMİ olsun (prompt 108).** Koşu 81'de (Santa, Lockdown kipi) Faz 10'da ruff `Killed: 9` ile 137 döndü ve sıradan lint düşüşü sayıldı: mahkeme, kapı içi düzeltme, iki hata analizi, Faz 8 iki kez, sonra iş Faz 1'den yeniden başladı. semgrep 0,4 sn'de öldü ama ileti…

- **fix(Faz 16 kapısı): arayüz sunmayan proje türünde (api, cli, library, ml) şartnamedeki "No UI" sözcüğü Faz 16'yı koşturmasın (prompt 107).** Koşu 73, 77 ve 79'da (üçü de Python API) `phase-16-skipped missing_command cmd="hurl …"` yazıldı ve hüküm KISMİ çıktı.

- **fix(kod haritası): kapısı geçmemiş senaryo yeni projeye yerleştirilmesin; Faz 8 kapı iletisinde sabit "(npm test)" kalksın (prompt 106).** Koşu 71 ve 79'da harita kapısı geçmemiş senaryoyu yerleştirdi.

- **fix(şema denetimi): tablo düzeyi `FOREIGN KEY (col) REFERENCES …` sütunu doğru okunsun; bulgu yolu `.` kökünde kırpılmasın; Faz 7 şablonu yabancı anahtar dizinini baştan istesin (prompt 105).** Koşu 79'da Faz 12 `fk_without_index … ycl/migrations/002-…: "registrations.foreign"` ile düştü, ama dizin 003 ve 004'te vardı.

- **fix(kod haritası): kullanılmayan yerleştirilmiş dosya kaldırılırken ajanın yeniden yazdığı dosya silinmesin (prompt 104).** Koşu 79'da harita `app/db.py` ile `app/factory.py`'yi yerleştirdi.

- **fix(ajan ortamı): pip korumalı ortamda sertifika hatası vermesin — `PIP_USE_DEPRECATED=legacy-certs` (prompt 103).** Koşu 74, 76 ve 77'de Faz 8 ajanı Flask'ı kuramadı.

- **fix(yer tutucu dedektörü): sözcükler ayrı sözcük olarak aransın; Türkçe "yok" içindeki "ok" Python entegrasyon komutunu yer tutucu saymasın (prompt 102).** Koşu 77'de `phase-15-skipped: stub_script` görüldü.

- **fix(sınıflandırıcı iletisi): kullanıcı metni yokken veri uyarısı `<user_request>` adını geçirmesin (prompt 101).** Prompt 98'den beri CI kırmızıydı: `buildCliClassifyMessage`'ın veri uyarısı blok eklenmese de "(and <user_request> and </user_request>)" diyordu.

- **feat(Faz 8 dil sözleşmesi): yeni projede stack bilinmiyor ama istenen dil biliniyorsa Faz 8 ajanı o dilin varsayılan profilinin sözleşmesini baştan bilsin (prompt 100).** Koşu 76'da Faz 8 başında stack bilinmiyordu, istenen dil `python` biliniyordu, ama ajana giden bölümler geneldi.

- **fix(Faz 8 uygulama ölçümü): arayüzsüz HTTP projelerinde (API) sunucunun açıldığı ölçülsün; başlatma hata iletisi stack'ten bağımsız olsun (prompt 99).** Koşu 76'da Python API'sinin `Procfile`'ı yoktu.

- **feat(istenen dil): kullanıcının istediği programlama dili yapısal alan; boş projede Faz 8 kod haritası yalnız o dilin senaryolarını yerleştirir, Faz 8 ajanına dil şart olarak söylenir (prompt 98).** Koşu 69, 73, 74 ve 75'te (dördü de Python) Faz 8 başında, proje boş ve stack bilinmezken harita bir node-npm senaryosu yerleştirdi; 75'te ajan projeyi Node ile yazdı, kaldırılan senaryoların kullanım sayısı da arttı.

- **fix(iş kuyruğu): kullanıcının açık kısıtları (dil, çerçeve…) kuyruğa girerken kaybolmasın; Faz 1 tek işlik mesajda kullanıcının kendi metnini görsün (prompt 97).** Koşu 75'te "Python ile …" diye istenen iş kuyruğa kısaltılarak girdi, "Python" düştü, Faz 1 yalnız kısa metni gördü ve proje Node ile teslim edildi.

- **fix(python-pip entegrasyon komutu): pytest "hiç test toplanmadı" (çıkış 5) klasörün yokluğuyla aynı görünür atlama sayılsın.** Koşu 74'te `tests/integration/` vardı ama boştu; pytest çıkış 5 verdi, Faz 15 `integration-fail … collected 0 items` yazdı.

- **fix(Faz 8 şablonu + kapı içi düzeltme): hata kaydı yakalaması ruff'ın kabul ettiği biçimde yazılsın; düzeltme testin koruduğu davranışı lint için değiştirmesin.** Koşu 74'te (Python API) Faz 10 `BLE001 Do not catch blind exception` (`errors_db.record_error(...)`'ı saran blok) verdi — ENSURE ruff'ı sürüm sabitlemeden kurduğu için güncel varsayılan kural seti (BLE001 dahil) geçerli.

- **fix(Faz 7 kapsamı): veritabanı varsa ve şema henüz yoksa Faz 7 kapsam listesinden bağımsız koşsun.** Koşu 69, 71, 72, 73, 74'ün beşinde de Faz 2 "Veritabanı var — Faz 7 çalışacak" dedi; ama Faz 3 kapsamı 69 ve 74'te 7'yi önermedi, `phase-7-skipped-by-scope` yazıldı, şema (`.mygort/migrations/*.sql`) oluşmadı, Faz 13'ün `db-schema-check`…

- **fix(başlatma sözleşmesi): Node dışı projelerde sunucu komutu kökteki `Procfile`'ın `web:` satırından gelsin; MyGort onu bağımlılık klasörünün `bin`'i PATH'teyken koşsun.** Koşu 73'te (arayüzsüz Python API) ajan sunucuyu standart kütüphaneyle yazdı (`python -m server.main`); MyGort'in deneyeceği komutlar yalnız profilin tahminiydi (`.venv/bin/python -m uvicorn main:app --reload`, `.venv/bin/python main.py`)…

- **fix(Faz 12/17): arayüzü olmayan ama HTTP sunan (API) projelerde de MyGort uygulamayı açmayı denesin.** Koşu 73'te (arayüzsüz Python REST API) Faz 17 `phase-17-skipped: no_dev_server` yazdı; iz kaydında hiçbir başlatma denemesi yoktu.

- **fix(Faz 10 Python hata yutma kuralı): yalnız gövdesi `pass` ya da `...` olan except bulgu sayılsın; Python için davranış kilidi.** Koşu 73'te (arayüzsüz Python REST API, PARTIAL `gateFailures: [10]`) `mygort-swallowed-error-python` 5 bulgu verdi, dört düzeltme turundan sonra 1 kaldı; mahkeme "kod `except ValueError: raise HttpError(...)`, yutulmuyor" dedi.

- **fix(kod haritası): akış sonunda bu projenin senaryoları bütün kapıları geçen sürümle tazelensin.** Koşu 72'de (PASS) tek gecikme haritadandı: Faz 5'te yerleşen eski kaydın `src/context/LangContext.jsx`'i prompt 79'un şablondan kaldırdığı `new RegExp` çerez okumasını geri getirdi, Faz 13 `detect-non-literal-regexp` verdi ve kapı içi…

- **fix(iletiler): otomatik kabul "kullanıcı kabul etti" diye yazılmasın; bulunamayan araç "komut tanımlı değil" diye gösterilmesin.** Koşu 69'da MyGort Faz 13 bulgusu için otomatik "kabul et + devam" seçti, ama sohbet "kullanıcı tarafından kabul edildi" yazdı ve denetim `caller=user detail=security_accepted_by_user` kaydetti; iki kabul yolu da seçim nereden gelirse…

- **fix(Faz 13 osv-scanner): bağımlılık bildirmeyen `pyproject.toml` temiz sayılsın; bildiren `pyproject.toml`'da atlama nedenli kalsın.** Koşu 71'de (Python komut satırı, PARTIAL) tek neden `osv-scanner-skipped` idi: ajanın `pyproject.toml`'u bağımlılık bildirmiyordu, osv-scanner ise `pyproject.toml`'daki bağımlılıkları hiç okumuyor (2.7.1, danışman ölçtü: bağımlılık…

- **fix(gerçek uygulama doğrulaması): hata özeti düşen seçiciyi göstersin; ajan etiket metnini çeviri anahtarından tahmin etmesin.** Koşu 70'te Faz 10-17'nin hepsi geçti, yalnız doğrulama düştü: `locator.fill: Test timeout of 30000ms exceeded`.

- **fix(python-pip profili): projenin `.venv`'inde koşsun; MyGort kapı araçlarını oraya kendisi kursun.** Koşu 69'da stack `python-pip` olduktan sonra Faz 10 (`ruff`), 13 (`pip-audit`, PARTIAL), 14 (`pytest`) ve 15 hepsi `missing_command` ile atlandı: bu Mac'te `python`/`pip` yok, yalnız `python3` 3.15 (PEP 668: sistem Python'una pip kurulumu…

- **fix(Faz 8 stack): yeni projede stack Faz 8 içinde bilinsin — ajan önce bildirim dosyasını yazsın, MyGort çapadan önce stack'i yeniden tespit etsin.** Koşu 69'da Faz 5'in atlandığı komut satırı projesinde stack Faz 8 başında `unknown` idi; ajan yalnız standart kütüphane kullanıp bildirim dosyası yazmadı.

- **fix(Faz 8 bütünlük çapası): ajanın son test komutu doğru tanınsın, çapada boru atılsın, Python'un test koşucuları tanınsın.** Profilde test komutu yokken çapanın koştuğu "ajanın son test komutu" bütün deneme koşularında 7 kez kullanıldı, 7'si de yanlıştı: 6'sı `… 2>&1 | tail -N` ile bitiyordu (çıkış kodu tail'in → kırık takım "GEÇTİ"), 1'i…

- **fix(kod haritası): `unused_placed` senaryonun içine yazılsa da okunsun; talimat alanın yerini göstersin.** Koşu 69'da harita node-npm "Expense tracker REST API" senaryosunun 6 Express dosyasını boş Python projesine yerleştirdi; ajan 21 saniyede fark edip bildirdi ama `unused_placed`'ı senaryo nesnesinin içine yazdı.

- **fix(Faz 13 gitleaks): tarama projenin tamamına baksın, araç hatası sızıntıdan ayrılsın.** Koşu 69'da (ilk Python denemesi) Faz 13 yalnız gitleaks yüzünden düştü: `FTL stat src/: no such file or directory` (projede `src/` yok).

- **fix(gerçek uygulama doğrulaması): test Playwright'ın sıkı kipine uygun, kapsamlı seçicilerle yazılsın; onarma düşen seçiciyi görsün.** Koşu 67 (PARTIAL, `gateFailures: [16]`): doğrulama testi `getByLabel('Student', { exact: true })` ile "strict mode violation … resolved to 2 elements" düştü (aynı etiket sayfada iki kez).

- **fix(Faz 5 + Faz 8 şablonları): `/api/log-error` için tek gövde sözleşmesi.** Koşu 62, 63 ve 66'da Faz 9 hata kaydı ucundan yine düzeltme bulgusu çıkardı (66: "log-error 'context' field has no length cap", "leaks internal error details").

- **fix(Faz 5 şablonu): Faz 13'ün her koşuda yeniden düzelttiği iki bulgu baştan önlensin.** Koşu 55-64'te Faz 13 aynı iki bulguyu faz içinde düzeltiyordu; her düzeltme ardından kurulum ve uygulamanın yeniden başlatılmasını getiriyordu.

- **fix(kod haritası): yerleşen dosyalar fazın şablonundaki zorunlu bölümlere göre de gözden geçirilsin.** Şablonla sıfırdan yazılan koşularda (59, 60, 61) hata kaydından düzeltme bulgusu çıkmadı; koşu 62'de bir, koşu 63'te iki çıktı ve ikisinde de sunucu dosyaları Faz 8'de kod haritasından yerleştirildi (koşu 63'ün senaryosu prompt 67 ve…

- **fix(Faz 10 hata yutma kuralı): gövdesinde gerekçe yorumu olan söz zinciri `.catch(...)` işleyicisi de bulgu sayılmasın.** Koşu 63'te (PARTIAL, `gateFailures: [10]`) Faz 5 ajanı şablonun istediği sessiz yutmayı yazdı (`fetch("/api/log-error", …).catch(() => { // best-effort: … })`); `mygort-swallowed-error-js` bunu bulgu saydı, çünkü prompt 55'in muafiyeti…

- **fix(Faz 5 şablonu): ESLint ayarı projedeki TypeScript dosyalarını da lint etsin.** Bu projelerde arayüz JSX, sunucu TypeScript (koşu 60: `server/db.ts`, `server/logger.ts`, `server/app.ts`, `server/index.ts`; koşu 62: `server/db.ts`, `server/app.ts`).

- **fix(Faz 8 düzeltme kipi): kesin kapı düşüşünden gelen düzeltmede "önce kırmızı" istenmesin; kanıt kapının yeniden koşusu.** Koşu 61'de Faz 10 lint düşüşü (ESLint ayarı yok, başıboş `mock-http-test.mjs`) hata analizinden Faz 8 düzeltme kipine gitti; değişen dosyalar çalışan üretim dosyası olduğu için "önce kırmızı" zorunlu sayıldı, ajanlar…

- **fix(Faz 8 düşman testi): ajan projeye karalama dosyası bırakmasın; bırakırsa MyGort kaldırsın.** Koşu 61'de ajan `/tmp`'deki deney betiğini proje köküne kopyaladı (`mock-http-test.mjs`), iki kez `rm -f` ile silmeye çalıştı ama `rm` ret listesinde; Faz 10'da lint ve kod kalitesi o dosyada düştü, sonraki düzeltme geçişleri onu üretim…

- **fix(kod haritası): harita ESLint ayarını yerleştirmeyince Faz 5 ajanı onu şablondan yazsın.** Koşu 61'de harita Faz 5'te 17 dosya yerleştirdi, prompt 59'un süzgeci `eslint.config.js`'i bilerek atladı; ajan hazır dosyalarla gelen projede ayarın eksik olduğunu fark etmedi, Faz 10 "couldn't find an eslint.config" ile düştü ve ağır yol…

- **fix(gerçek uygulama doğrulaması): doğrulama ajanı uygulamayı kendisi başlatmasın.** Koşu 59'da arka uç ölüyken `verify-feature` ajanı kendi geliştirme sunucusunu açtı (`nohup npm run dev &`); bu MyGort'in yönettiği uygulamayla çakışır (port, ikinci arka uç, yetim süreç).

- **fix(Faz 8 şablonu): girdi doğrulaması somut kurallarla tarif edilsin.** Koşu 56-60'ın her birinde Faz 9 aynı doğrulama eksiklerinden düzeltme bulgusu çıkardı: metin alanında uzunluk sınırı yok, bozuk ya da aşırı büyük gövde 400 yerine 500, tür zorlaması (`Boolean(x)`, `Number(null)` → 0).

- **fix(iş kuyruğu): önceki projenin yarım işi yeni projenin niyetini silmesin; CI'daki kararsız uçtan uca test.** `pipeline-e2e` "codegen-dahil" senaryosu zaman zaman Faz 4'te "intent_summary missing" ile düşüyordu (CI 46264544866, 46277862531).

- **fix(uygulama yaşam döngüsü): Faz 9 sonrasındaki faz içi düzeltme dosya değiştirdiyse MyGort yönettiği uygulamayı yeniden başlatsın.** Koşu 59: Faz 13 düzeltmesi `server/app.ts`'e henüz kurulmamış bir paketi ekledi; izleme kipindeki arka uç hemen yeniden başlayıp çöktü, kurulumdan sonra bir daha kalkmadı ve Faz 14–17 ölü arka uca karşı geçti, gerçek uygulama doğrulaması…

- **fix(Faz 8 düşman testi): ajandan sonra MyGort test takımını kendisi koşsun; "ihlal yok" deyip kırmızı test bırakmak bulgu sayılsın.** Ajan `broke=false` dese de yazdığı testler kırmızı kalabiliyordu ve bu hiçbir yere geçmiyordu.

- **fix(Faz 8 şablonu): zorunlu hata kaydı uçlarının güvenli biçimi baştan tarif edilsin.** Koşu 54-58'in beşinde de (daha önce 47, 48, 49, 53) Faz 9 MyGort'in zorunlu tuttuğu hata kaydı uçlarından düzeltme bulgusu çıkardı: yollar yazılmamış, log-error yükünde uzunluk sınırı yok, büyüme tavanı yok, `GET /api/errors` yığın…

- **fix(Faz 5 şablonu, ESLint): `eslint-plugin-react-hooks` de kayıtlı olsun; React kodundaki `react-hooks` kapatma yorumları lint'i düşürmesin.** Koşu 58: Faz 10 lint ilk geçişte düştü — `HelpButton.jsx 29:5 Definition for rule 'react-hooks/exhaustive-deps' was not found` (kodda `// eslint-disable-next-line react-hooks/exhaustive-deps`).

- **fix(güvenlik düzeltmesi): açıklı DOĞRUDAN bağımlılık `overrides` ile değil, kendi sürüm aralığı yükseltilerek düzeltilsin.** Koşu 57: Faz 13 osv-scanner 4 bulguyla düştü (`vitest@2.1.9`, `tinypool`, `vite`); faz içi düzeltme `package.json`'a `"overrides": {"vitest": …, "tinypool": …, "vite": …}` ekledi ama `devDependencies`'teki `vite`/`vitest` aralıklarına…

- **fix(kesinti): Claude'a ağ üzerinden ulaşılamayınca MyGort var olan "erişim bekleniyor" beklemesine girsin; işi deneme sayıp durumu sıfırlamasın.** Koşu 54: 07:35'ten sonra ağ gitti, çağrılar "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)" ile düştü (32 kez).

- **feat(kod haritası): haritanın bu geçişte yerleştirdiği ama ajanın kullanmadığı dosyaları MyGort kaldırsın.** Koşu 56: Faz 9'un beş risk düzeltmesinden ikisi dosya silmeyi gerektirdiği için geri alındı ("Dead/duplicate server module files", "Superseded duplicate test file"); dört dosyanın dördünü de harita Faz 8'de yerleştirmişti.

- **feat(Faz 12): ölçümlerden önce proje profilin derleme komutuyla derlensin; derleme düşerse faz düşsün, paket boyutu ölçümü bu çıktıyı ölçsün.** Faz 12'nin paket boyutu ölçümü koşu 49, 50, 53, 54 ve 55'in beşinde de "build çıktısı bulunamadı" diye atlandı: boru hattında hiçbir faz projeyi derlemiyordu (koşu 53-55'in denetim kaydında tek bir derleme olayı yok).

- **fix(kod haritası yerleştirmesi): kodu sessizce bozmasın — yer tutucusu sözcüğe yapışık ya da değeri harfsiz olan bağlama kaynak değerini korusun; seçilen değerler iz kaydına düşsün.** `deriveTemplate` bağlama değerini düz alt dize olarak yer tutucuya çeviriyor (sözcük sınırı yok); 558 dosya kaydının 53'ünde yer tutucu bir tanımlayıcıya yapışık: `{{mygort:lang_storage_key}}uageOptions` (değer `"lang"`, ESLint'in…

- **fix(Faz 8 "önce kırmızı"): düzeltmeden önce kırık test, düzeltme sonrası MyGort'in kendi koşusunda yeşile döndüyse bu da kanıt sayılsın.** Koşu 55: düşman testi AC5 ihlalini kırık testlerle gösterdi, Faz 9 riski Faz 8'e verdi; temel "2 test düzeltmeden ÖNCE de KIRIK" dedi, ajan yalnız üretim kodunu düzeltti, MyGort'in tam takım koşusu geçti.

- **fix(Faz 10 lint ayarı): tek kaynaktan gelsin — Faz 5 şablonu iskeletteki ayarı versin, kod haritası lint ayarını taşımasın.** Faz 10 lint kapısı Faz 10'a varan son altı koşunun altısında (48, 49, 50, 53, 54, 55) ilk geçişte düştü; her seferinde mahkeme ve fazın içi düzeltme gerekti.

- **fix(gerileme koruması): düşünce kırılan testlerin adı ve test çıktısının özeti hata analizine ve mahkemeye gitsin.** Koşu 54: `runRegressionGuard` yeni kırılanları ve çıktıyı biliyordu ama yalnız `{ran, pass, note}` döndürüyordu; iki çağıran düşüş nedenine sabit "regression-guard: fix broke tests" koyuyordu.

- **fix(düşman testi): yalnız projede bildirilmiş paketlerle test yazsın, paket kurmasın; araç çağrıları iz kaydına düşsün.** Koşu 54: düşman testi ajanı `package.json`'da olmayan `light-my-request` ile test yazdı; test üç tam takım koşusunda geçti.

- **fix(Faz 8 "önce kırmızı"): kanıt ajanın bildiriminden değil, MyGort'in test çıktısını kendisinin görmesinden gelsin.** Faz 9 risk düzeltmelerinde (Faz 8 düzeltme kipi) kapı koşu 48-54'te 14 kez düştü; 14'ünde de ajan testleri 2-5 kez koştu ama yalnız `MYGORT_TEST_RESULT: green` yazdı.

- **fix(Faz 10 hata yutma kuralı, prompt 55 eki): blok yorumu kendi kapanışını geçmesin.** `937cd8e`'deki dışlama kalıbının blok yorumu parçası (`/\*[\s\S]*?\*/`) eşleşme tutmayınca ilerideki bir `*/ }` çiftine kadar uzanabiliyordu: yorumla başlayan ama boş olmayan bir `catch` (`catch (e) { /* note */ g(e); }`) eşleşmeyi…

- **fix(Faz 10 hata yutma kuralı): gövdesinde gerekçe yorumu olan `catch` bloğu bulgu sayılmasın.** MyGort kendisiyle çelişiyordu: şablonlar (`phase-05-ui.md`, `phase-08-tdd.md`) ajana `catch { /* best-effort: … */ }` biçimini öğretiyor, Faz 10 kuralı (`mygort-swallowed-error-js`) aynı kodu düşürüyordu (yorumlar sözdizim ağacında…

- **fix(uygulama başlatıcı): `PORT` kuralı devredilen betikleri görsün; başlatıcı da aynı kuralı kullansın.** Koşu 53 (`film-sunucu-53`): `phase-8-app-check-fail | data request /api/films returned 404`.

- **fix(Faz 9): risk incelemesi şartnamenin kapsamını görsün; kapsam dışını uygulayan bulgu kod değişikliği olmasın.** Koşu 48 (`harcama-sunucu-48`, istek "Giriş olmasın"): bulucu "No authentication/authorization on any state-mutating endpoint" buldu, düzeltme imzalı oturum çerezi ekledi ve var olan testleri değiştirdi.

- **fix(Faz 8 ölçümü): ölçüm hazır olmayı beklesin, düşerse sürecin kendi çıktısını göstersin; ajanlar MyGort'in yönettiği süreçlere dokunmasın.** Prompt 50'deki ölçüm, uygulama yeniden başlatıldıktan hemen sonra tek atışla yapılıyordu (koşu 51: iki ölçüm de başlatmadan ~2 sn sonra, `/api/recipes returned 500`; arka ucun o an dinleyip dinlemediği bilinmiyor).

- **fix(CLI çağrısı): tek atışlık çağrı ilk sonuç olayıyla tamamlansın; süreç grubu kapatılsın.** Koşu 51 (`tarif-sunucu-51`): ajan arka planda süreç bıraktığında (`node server/index.ts` arka plan görevi, `npm run dev … &`) CLI o görev bitene kadar çıkmadı, bitince bir tur daha atıp ikinci sonuç yazdı.

- **fix(Faz 8 ölçümü + check): vekil hatası kalıbındaki ham bayt düzeltildi; kaynakta ham denetim karakteri denetlensin.** `4917caf` için CI kırmızıydı (`phase-8-gate.test.ts` "izleyici vekil hatası kaydetti → düşer", `expected true to be false`).

- **fix(Faz 8): arka uç yazıldıktan sonra uygulama yeniden başlasın ve "uygulama bütün hâlinde yanıt veriyor" ölçülsün.** Koşu 50 (`aliskanlik-sunucu-50`): uygulama yalnız Faz 5'te, sunucu dosyası henüz yokken başlatıldı (pid 2638); Faz 12, 16, 17 `already_alive` dedi. 20:08–20:34 arası on bir kez "Vite HTTP proxy hatası: /api/habits" kaydedildi, hiçbir kapı…

- **fix(mahkeme "escalate"): otomatik kipte kabul etmeden önce mahkemenin gerekçesiyle bir kez fazın içinde düzeltme denensin.** Koşu 49 (`alisveris-33`): mahkeme kök nedeni ve doğru düzeltmeyi yazdığı hâlde "escalate" hükmü düzeltme denemeden kabul edilip geçiliyordu.

- **fix(akış sonu): gerçek uygulama doğrulaması her tam geliştirmede ve hükümden ÖNCE koşsun; özet ile hüküm aynı girdiden beslensin.** Koşu 48 (`harcama-sunucu-48`) 19:26:35: aynı saniyede iz kaydında `pipeline_end` PASS (harness çıkış 0), sohbet özetinde "istediğin özellik özel olarak test edilmedi … Giriş yapılmadı … KISMÎ".

- **perf(Faz 13): kendi düzeltmesi bulgu azalırken fazın içinde yinelensin; bağımlılık satırı düzeltildiği sürümü söylesin.** Koşu 48 (`harcama-sunucu-48`): ilk deneme (63 sn) kapıyı düşüren bulguyu 2'ye indirdi, tek deneme hakkı bittiği için ağır yol (hata analizi, Faz 0, Faz 8 düzeltmesi, Faz 9 yeniden, beş risk düzeltmesi) 18 dakika sürdü ve Faz 13 yine 2…

- **perf(akış): geç fazın düzeltmesinden sonra doğrudan kesin kapılara dön.** Koşu 47 (`anket-sunucu-47`, 88 dk): Faz 13'e ilk varış 17:51:14, temiz geçiş 18:36:28; aradaki 45 dakikada asıl iki düzeltme toplam 2 dk 15 sn sürdü.

- **fix(Faz 17 atlama kararı): "HTTP sunuyor mu" durumdan okunsun, şartname sözcüğü tek başına atlatmasın.** Koşu 47 (`anket-sunucu-47`) 18:36:35: `mechanical phase skipped (gate) {"phase":17,"reason":"has_web_target"}` → sızma testi hiç koşmadı.

- **fix(Faz 8 test geçerliliği): yoklama araç ayar dosyalarını hedef seçmesin.** Koşu 47 (`anket-sunucu-47`) 17:30:01: "⚠️ Test geçerliliği UYARISI: `eslint.config.js` küçük bir davranış bozumunda testler HÂLÂ geçti … sahte yeşil riski" — önceki koşularda da aynı dosyayla.

- **perf(çevirmen): CLI çevirisinde düşünme kapalı; çıktı jetonu kayda düşsün.** Koşu 44: 27 çeviri 8 dk 32 sn (34 dakikalık koşunun dörtte biri); koşu 46: 274 karakterlik çeviri 2591 çıktı jetonu, 767 karakter 6167 jeton — çevirinin kendisinin yaklaşık on katı.

- **fix(güvenlik araçları): boru hattında eksik araç atlanmasın, önce kurulsun.** Altı deneme koşusunun altısında Faz 13'te `semgrep*`, `web-security`, `data-sanitization` ve Faz 10'da `code-quality` `missing_command` ile atlandı; akış sonu hükmü her projede "güvenlik taraması atlandı" dedi.

- **fix(Faz 5 rötuşu): Faz 5 kapı düşüşünün düzeltme isteğinde ajan yazmadıysa hükmü kapılar versin.** Koşu 46: hata analizi "Kurulumu yeniden çalıştırın; çakışan sürüm zaten değiştirildi" dedi (manifest gerçekten düzeltilmişti), rötuş ajanı `Bash` denedi (engellendi), dosya yazmadı → "tweak mode: no ui-tweak-applied events" → üçüncü…

- **fix(kum havuzu): salt okunur roller projeye çekirdek düzeyinde yazamasın.** Koşu 46 (`ziyaretci-defteri-sunucu-46`): kurulum ERESOLVE ile düştü; 16:51:35-16:54:04 yalnız mahkeme koştu ve dersi "v5.0.0'a yükseltme tek doğru çözümdü.

- **fix(Faz 5): kesin kapı düşünce önce fazın içinde odaklı düzeltme; dakikalar süren genel yol ikinci adım.** Beş sunuculu deneme projesinin üçünde Faz 5 ilk geçişte kesin bir kapıda düştü.

- **fix(mahkeme + Faz 13): doğrulanan bulgu fazın içinde düzeltilsin; Faz 13'te mahkeme düzeltmenin önünden kalksın.** Dört sunuculu projede 24 mahkeme oturumu; 17 "escalate" hükmünün 8'i "Yüksek-risk + müfettiş katıldı ama anlaşma tek başına güvenli değil → insana" idi (müfettiş bulguyu doğrulamıştı, düzeltme koşmadı: 5'i Faz 13, 3'ü Faz 5 ve 14).

- **fix(Faz 13): üç kalıcı bulgu kaynağında önlensin — güvenlik başlıkları, politika ölçütü, bağımlılık önem eşiği.** Dört sunuculu deneme projesinin dördünde (`yapilacaklar-sunucu-28`, `alisveris-sunucu-33`, `not-defteri-sunucu-40`, `kitaplik-sunucu-44`) Faz 13 aynı üç olayla düştü (`security-headers-fail`, `csp-evaluator-fail`, `osv-scanner-fail`)…

- **fix(Faz 17): hızlı sızma testi bitebilir olsun; kesilirse ne kadar ilerlediğini ve bulduklarını söylesin.** Koşu 45 (`kitaplik-sunucu-44`): 16:19:19 `starting nuclei scan {urls:4}`, 16:20:19 "⏱ … 60s sınırında durduruldu" → `phase-17-skipped scan_failed timeout`.

- **fix(ilk istek, prompt 34'ün eki): açılıştaki model yükseltme sorusu "park" sayılmasın.** Prompt 34'ün ölçütü hatanın görüldüğü iki koşunun (20, 43) durumunda "iş var" diyordu: her yeni projenin ilk saniyesinde korumalı model sorusu açılıyor (`ipc-out askq … "Yeni güçlü model … çıkmış"`, `protected:true`), ölçüt açık soruyu…

- **fix(ilk istek): hiçbir iş başlamamış projede sohbet cevabı iş başlatmaya çevrilsin; durum bunu açıkça söylesin.** Yaklaşık on bir yeni proje koşusunun ikisinde (20 ve 43) ilk isteğe "isteğini aldım, bir sonraki adıma geçiyorum" dendi ve hiçbir iş başlamadı.

- **fix(Faz 16 iskelesi): E2E dosyaları kendi klasöründe; smoke ağın susmasını beklemiyor; düzeltmeler ezilmiyor.** Koşu 42 (`not-defteri-sunucu-40`) doksan dakikanın 83'ünü Faz 16 döngüsünde geçirdi.

- **refactor(paralel risk düzeltme silindi): her çağrıda hata verip seri yola düşen kod kaldırıldı.** Danışman kararı (kural 15). Davranış değişmedi: bugüne kadar her seferinde seri yol çalıştı.

- **fix(kod haritası): yeni projede Faz 5'te aransın; düzeltilen senaryolar güncel sürümle yeniden kaydedilsin.** Harita üç projede çalıştı ama hız kazandırmadı.

- **fix(Faz 16/12/17): arayüzü akış kurduysa E2E atlanmasın; çalışan uygulama gereken adımlar önce uygulamayı açsın.** Danışman kararı (Ümit proje kararlarını devretti).

- **fix(Faz 6 boş ekran): içeriği olan sade sayfa "boş" sayılmasın.** Koşu 40 (`not-defteri-sunucu-40`, `a00f84b`): `phase-6-deferred | blank_screen routes=/ errors=3`, `ui_review_blank: true`.

- **fix(akış sonu hükmü): bir faz bu yinelemedeki SON sonucu başarısızlıksa başarısız sayılsın.** İki bitmiş projenin kaydı (danışmanın sınaması): `yapilacaklar-sunucu-28` hükmü `gateFailures=[8,10,13]` verdi, doğrusu [13]; `alisveris-sunucu-33` `[8,10,13,14]` verdi, doğrusu [10, 13].

- **refactor(Çoklu Ajan Seçimi kaldırıldı): yeni iş her zaman Faz 1'den akışa girsin.** Danışman kararı (Ümit proje kararlarını devretti, 2026-11-28).

- **fix(tek akış kuralı): akış sürerken kullanıcı iletisi ikinci bir boru hattı başlatmasın.** Koşu 38 (`alisveris-sunucu-33`, `2b1ecc4`) ve koşu 31 (`yapilacaklar-sunucu-28`, `e7092ed`).

- **fix(bağımsız düşman testi): yalnız ana Faz 8 geçişinde koşsun; hüküm süslü ayraca dayanıklı olsun. + fix(test fazı kısa nedeni): kırık testleri göstersin.** Ekransız deneme koşusu 37 (`alisveris-sunucu-33`, `39877a9`): doksan dakikada bitmedi.

- **fix(Faz 6): uygulama açılamazsa incelemeye park etmesin; Faz 5'in düşüşü olarak düzeltilsin. + fix(kuyruk iletisi): bekleyen cevabı söylesin.** Ekransız deneme koşuları 34 ve 35 (`alisveris-sunucu-33`, `cd41ca6`): sürdürmede `npm install` ERESOLVE ile düştü.

- **fix(Faz 5): kırmızıyken "kabul edip" Faz 6'ya geçilmesin; bağımlılık kurulumu düşünce uygulama başlatılmasın.** Ekransız deneme koşusu 33 (yeni proje `alisveris-sunucu-33`, `4e53226`): Faz 5 CSP ihlaliyle düştü (`ErrorBoundary.jsx` inline stil), ileti "Faz 5 yeniden çalışacak" dedi.

- **fix(regresyon guard): yalnız YENİ kırılan testte düşsün. + fix(durdurma bayrağı): başka bir fazın düşüşüne taşınmasın.** Ekransız deneme koşusu 32 (`yapilacaklar-sunucu-28`, `54f4fe2`): takım bağımsız test yazarının bıraktığı 4 kırık testle düzeltmeden ÖNCE de kırmızıydı.

- **fix(Faz 8 teknik borç): kapı kararını kapı anında, dosyaların o anki içeriğiyle versin; `todo_comment` yalnız gerçek yorum işaretini yakalasın. + fix(kod haritası): değeri geçmeyen bağlama senaryoyu düşürmesin.** Ekransız deneme koşusu 31 (`yapilacaklar-sunucu-28`, `e7092ed`): yapılacaklar uygulamasında…

## 2026-11-27

- **fix(korumalı soru): kullanıcının serbest metniyle cevaplanmasın; Faz 6'da "tamam" arayüz onayı sayılsın. + fix(kod haritası): bağlama adını MyGort düzeltsin.** Ekransız deneme koşusu 29 (`334d5d0`): sunuculu proje Faz 6'da beklerken açılışta korumalı model geçişi sorusu çıktı ("Evet, geç" / "Hayır, kalsın"); kullanıcı Faz 6 için "tamam" yazdı, orkestratör `answer_askq` ile "Evet, geç" dedi…

- **feat(kod haritası): kayıt koşulu gevşedi, senaryolara kullanım sayısı eklendi.** Geliştiricinin isteği (Ümit, 2026-11-27): "kapı çok zor olmamalı … kodu kaydedeceğiz sadece, projeyi etkilemeyecek. hatta kayıtlara kullanım sayısı ekleriz. o kayıt çok kullanıldıysa sağlamlığı ispatlanır zamanla" ve "kodun yeni versiyonu…

- **refactor(kod haritası): ilk sürüm için sadeleştirildi — yalnız DOSYA ve SENARYO kaydı kaldı.** Neden (Ümit, 2026-11-27: "sen de çalışırken over engineering kontrolü yapmalısın"): ilk prompt ilk sürüm için fazlasını istedi; `code-map.ts` 1177 satıra çıktı, iki inceleme turu tam fazla kısımlarda (kimlik ve sürüm zinciri, faz…

- **fix(kod haritası): yeni (boş) projede de çalışsın — kayıt anında stack yeniden belirlensin, arama stack bilinmeden de yapılabilsin.** Ekransız deneme koşusu 23 (`aa6e094`, yeni arayüzlü proje): Faz 5 başında arama ve Faz 5 sonunda kayıt "projenin stack'i bilinmiyor" diye atlandı; `state.stack` proje açılırken boş klasörden "unknown" alınıyor ve ancak faz bittikten sonra…

- **feat(kod haritası, ilk sürüm): MyGort kod yazma fazlarında yazdığı kodu yeniden kullanılabilir kayıtlar olarak saklasın; yeni işte kod yazmadan önce haritaya baksın, bulduğunu yerleştirip toplu inceletsin, bulamadığını yazsın.** Geliştiricinin açık isteği (Ümit, 2026-11-27; kural 15'in aradığı istek): "aynı kodları tekrar yazmak yerine … haritalanması … ai sürekli düşünmez, haritadan bakar ve sonra review eder"; "projeye özel yerleri binding ile"; "yenilenirse…

- **fix(geri alma): başarısız düzeltmeden sonra geri alma düzeltmenin başındaki duruma dönsün; fazın başında (kod yokken) alınmış yedeğe dönüp projenin bütün kaynağını silmesin.** Ekransız deneme koşusu 22 (`0fa98d1`, arayüzsüz Node.js, git yok): Faz 8 başında proje kodsuzken kopya yedek alındı ve geri alma noktası olarak kuruldu ("ilk kurulan kazanır"); ilk deneme kapıda düştü, nokta kurulu kaldı.

- **fix(Faz 8 kapısı): bütün kabul ölçütleri yeşil bildirilmiş ve MyGort'in kendi son koşusu yeşilken "yeşil sayısı az" diye düşmesin; düzeltme kipinde "kırmızı önce" kuralının neden uygulandığı kayda geçsin.** Ekransız deneme koşusu 18 (`00b3270`, arayüzsüz Node.js komut satırı, 6 kabul ölçütü): ajan altı ölçütü tek satırda bildirdi (`tdd-green | green: AC1,…,AC6`), MyGort'in son koşusu yeşildi; kapı `greens=2 < minGreens=3` diye "AC coverage…

- **fix(Faz 5 şablonu): statik uygulamada stiller geliştirme sunucusunda da yüklensin.** Ekransız deneme koşuları 6 ve 19'da (`yapilacaklar-5`, Vite + React, statik, `style-src 'self'`) Faz 6 kaydı `Applying inline style violates the following Content Security Policy directive 'style-src 'self''` diyordu; ekran görüntüsünde…

- **fix(Faz 13 CSP): politika denetimi giriş sayfasındaki politikayı TAM okusun; statik uygulamada `script-src 'self'` serbest (karar: Ümit, 2026-11-27, "statik uygulamalarda kalksın").** Danışman `00b3270` üzerinde denetimi örnek sayfalarla elle çalıştırdı: meta değeri `content="'["']` ile okunuyordu, değer ilk tırnakta kesiliyordu (okunan metin `default-src `).

- **fix(araç politikası): yalnız metin işleyen yardımcı çağrılar kendi sistem istemiyle koşsun ve girdilerini görev sanmasın.** Ekransız deneme koşuları 6, 7 ve 13'te ilgililik sınıflandırıcısı puan yerine işe girişme metni üretti ("Proje durumunu kontrol edeyim…", "Phase 5'e geçmeli ve todo app'i implementation yapmalıyım"); yaklaşık on denemenin dördü.

- **fix(araç politikası): araçsız koşması gereken yardımcı çağrılarda modelin elinde hiç araç kalmasın.** Ekransız deneme koşuları 9, 10 ve 11'de ilgililik sınıflandırıcısı sıfır araç ret listesiyle koştuğu hâlde `ListAgents`, `ToolSearch`, `SendMessage` ve `Glob` çağırdı (iz: `araçsız çağrıda model araç çağırmayı denedi`).

- **fix(dev sunucu): açılamayan sunucunun gerçek çıktısı kayda ve kullanıcı iletisine girsin; asıl hata satırı kesilmesin.** Ekransız deneme koşusu 11'de `npm run dev` ve `npx vite` bir saniyede öldü.

- **fix(faz 5): "rötuş hiçbir şeyi değiştirmedi" hükmü komut ayrıştırarak değil dosya durumuyla verilsin.** Bir önceki düzeltme (aşağıdaki girdi) sonuçsuz kullanıcı rötuşunu başarısız faz saymamak için dört koşul arıyordu; üçüncüsü ajanın her araç çağrısının "kanıtlanabilir biçimde salt okunur" olmasıydı ve kabuk komutlarını ayrıştırarak…

- **fix(faz 5): hiçbir şey yazmadan biten kullanıcı rötuşu "başarısız faz" sayılmasın; Faz 6 beklemesine dönülsün.** Ekransız deneme koşusu 9'da kullanıcının Faz 6'da yazdığı cümle rötuş isteği sayıldı; ajan yalnız `git status`, `git log`, `find`, `cat` çağırdı, yazmayı hiç denemedi.

- **fix(açılış, faz 5): sonuçsuz kalan arayüz rötuş isteği bayat kalmasın; uygulama yeniden açılınca iş Faz 1'den başlamasın.** Ekransız deneme koşusu 6'da Faz 6'da bekleyen projeye yazılan cümle rötuş isteği sayıldı, Faz 5 rötuş ajanı hiçbir şey yazmadı ve faz başarısız oldu; mahkeme "devam" deyince akış Faz 6'ya geçti ama `pending_ui_tweak` durumda kaldı (silme…

- **fix(araç politikası): yalnız metin işleyen yardımcı çağrılar araçsız koşsun; politika vermeyen çağrı tam yetkiyle koşamasın.** Ekransız deneme koşusu 6'da ilgililik sınıflandırıcısı parça metinlerini görev sandı ve MyGort'in başlatıldığı klasöre 10 dosya yazdı; iki deneme 147 ve 93 saniye sürdü.

- **fix(faz 6): katı güvenlik politikası (CSP) altında erişilebilirlik taraması koşsun, boş ekran kaydı nedenini taşısın.** Ekransız deneme koşusunda (Vite + React, MyGort'in kendi istediği katı politika) tarama `page.addScriptTag` ile sayfaya satır içi betik eklediği için engellendi (`a11y-scan-skipped`) ve Faz 6 yalnız `blank_screen` yazdı; sayfayı açan kod…

- **fix(kaplama): boş projede `forbid_dependency_change` ilk bağımlılık dosyasının yazılmasını engellemesin.** Ekransız deneme koşusunda model boş projede bu kapıyı seçti; kilitlenecek dosya yoktu ama muhafız ada baktığı için ajan `package.json` dosyasını hiç yazamadı, Faz 5 ve Faz 8 başarısız oldu.

## 2026-11-26

- **fix: model yükseltme sorusunu otomatik cevaplayan araç kullanıcının model ayarını değiştirmesin.** Ekransız koşu betiği (`harness.mjs`) soruları…

- **feat: API anahtarı olmadan, yalnız abonelikle çalışma.** `loadConfig` anahtar yokken hata atıyor, roller abonelikte olsa bile proje açılamıyordu.

- **docs: README baştan yazıldı.** Olay günlüğüne dönmüş 731 satırlık metin yerine kodun bugünkü hâlini anlatan 452 satır.

- **ci: MyGort kendi kural doğrulamasını CI'da gerçekten koşuyor.** `check.sh` 6. adım semgrep yokken atlanıyor ve ✓ basıyordu; CI'da semgrep hiç kurulmadığı için adım orada her zaman atlanıp yeşil geçiyordu.

- **sadeleştirme (danışman incelemesi, kayıpsız adımlar).** Silindi: `agent-quality.ts` (üretimde çağıranı yoktu) ve alaka motorundaki `user-guide` kaynağı (hiçbir enjektör istemiyordu).

- **fix(kapı): "atlandı" kararı artık aracın serbest çıktısına değil başlatıcının sözüne dayanıyor.** Kaçış yolu avında gösterildi: başarısız bir test koşusu, çıktısında "command not found" ya da "tsc … FileNotFoundError" geçtiği için "atlandı / uygulanamaz" sayılıyor, faz tamamlanıyor, hüküm GEÇTİ çıkıyordu.

- **kural: mekanizma dondurması** (`CLAUDE.md` madde 15, danışman incelemesi).

- **fix(güvenlik): yazma araçlarındaki `Edit(...)` reddi hiçbir dosyayla eşleşmiyordu (gerçek ortam denemesi):** Yukarıdaki "doğrulanmadı" maddesi gerçek `claude` 2.1.332 + macOS Seatbelt altında denendi (geçici proje, MyGort'in kendi `buildAgentSandboxSettings` çıktısıyla).

- **fix(güvenlik): ev dizini altındaki projede dosya araçları tümüyle kilitliydi (önceden var olan; gerçek ortam denemesi):** `Read(//<ev>)` reddi `claude` 2.1.332'de tüm alt ağacı kapsıyor ve ret izinden baskın → proje ev dizini altındayken Read / Write / Edit HER proje dosyasında reddediliyordu ("covered by a Read deny rule"); ajan yalnız Bash ile…

- **fix(güvenlik): harness kaçış denetimi — hükmün üretildiği satırlar korumasızdı + ajan kendi talimatını yazabiliyordu:** İki açık, tek soru: "model söyleneni gözden kaçırır ya da tersini mantıklı bulursa harness'tan çıkabilir mi?" (1) Çapa hükmün girdisini kapsamıyordu.

## 2026-07-14 – 2026-11-25

Bu aralık için girdi yazılmadı; git'te 142 commit var. Kaynak: `git log --since=2026-07-14 --until=2026-11-25`.

## 2026-07-13

- **feat(ui): kuyruk işinin GERÇEK süresini göster (running→done) — "kaç dakika sürdü" (YZLLM canlı "tamamlanma saatleri + kaç dakika sürdü bilmem lazım"):** Kuyruk item'ı tamamlanma SAATİni gösteriyordu ama SÜREYİ değil.

- **fix(sahte-yeşil): müfettiş sistematik erişilemezken pipeline HER fazı geçip görevi "tamamlandı" sayıyordu — HİÇBİR ŞEY inşa etmeden (YZLLM canlı cave-7ac855d7 "gerçekten hepsini tamamladı mı?"):** Canlı (foreign, never-ask AÇIK): 6 kuyruk görevi "✅ Tamamlandı" ama forensik (audit + filesystem): hiçbir şey inşa edilmemiş (code-edit:0, phase-8-complete:0, test/UI/kod yok, package.json değişmemiş).

- **feat(hafıza): Phase B — cognee kalıcı çapraz-oturum hafıza entegrasyonu (opt-in): remember/recall/forget bilgi grafiği (YZLLM "cognee'yi de ciddi planla" → "kur"):** cognee (topoteretes, Apache-2.0): kalıcı bilgi grafiği + vektör hafıza — codegen ajanı `recall` ile geçmiş deneyimi (kararlar, ne işe yaradı/patladı) getirir, `remember` ile öğrenir → koşular arası "hataları tekrarlama".…

- **feat(hafıza): Phase A — codebase-memory-mcp entegrasyonu (opt-in): codegen ajanlarına YAPISAL kod grafiği, grep yerine ucuz sorgu (YZLLM "bu iki repoyu MyGort'e nasıl entegre ederiz"):** codebase-memory-mcp (DeusData, MIT): hedef projeyi SQLite bilgi grafiğine indeksler (158 tree-sitter grammar + 12 dil LSP tip çözümü) → çağrı-zinciri/import/route/ölü-kod'u deterministik sorgu (dosya-dosya aramaya göre ~%99 token).

- **fix(ui): "🤖 Model çalışıyor" göstergesi BAYAT kalıyordu — model gerçekte boştayken 17dk "takıldı" görünümü (YZLLM canlı cave5):** Foreign proje açılışında MyGort Faz 1'de "Model çalışıyor" 17dk asılı kaldı; forensik (canlı .mygort + ps/lsof): orkestratörde açık model bağlantısı YOK + %0 CPU + son mesaj boot-idle → model GERÇEKTE çalışmıyordu, yalnız gösterge bayattı.

## 2026-07-12

- **feat(görünürlük): Katman Maliyeti Raporu — pipeline-end'de her doğrulama katmanının ne-yaptığı + (ölçülebildiği yerde) süresi; deterministik (YZLLM "~20 doğrulama katmanının toplam maliyet görünürlüğü"; over-engineering denetimi #7c):** Tek koşuda ~20 bağımsız doğrulama/inceleme katmanı çalışıyor (mutasyon probu, düşman testi, Faz 9 risk incelemesi + paralel risk-fix, lint/simplify/perf/güvenlik/unit/entegrasyon/e2e gate'leri, regresyon guard…) ama toplam maliyeti tek…

- **fix(edd): foreign analizi (EDD) rate-limit/kota'da FAIL-FAST — 3 saat boşa deneme + sahte "analiz-dışı" son buldu (YZLLM canlı "dün geceden beri takıldı"):** Canlı (cave5): foreign projede EDD (birim-birim analiz) Anthropic 429 rate-limit'ine RAĞMEN fail-fast yapmadan 65 batch'i tek tek ~3 saat deneyip 408 birimi YANLIŞLIKLA "analysis-failed" (kalıcı) işaretledi + UI "çalışıyor" gösterdi…

## 2026-07-11

- **refactor(sadelik): over-engineering denetimi — parite bug'ları + kopya birleştirme + ölü temizlik (YZLLM "over engineering olan yerleri tespit et"; Fable 5 ↔ Opus 4.8 müzakere listesi):** 3-koldan denetim (çekirdek/kopya/özellik-değer) + Opus 4.8 bağımsız mimar müzakeresi → "gerçekten yapılması gerekenler" listesi uygulandı.

- **feat(advisor): Claude Code "Advisor" (danışman) + "Bağlam Sadeleştirme" (Trim CLAUDE.md) uyarlaması (YZLLM "bu özellikleri ekle"):** İki yeni özellik (kullanıcı seçimi: "Advisor + bağlam sadeleştirme"). 1) Advisor — GÜVENLİ kalite-takviye modu: strong-ALTI CLI akıl-yürütme ajanları (şu an tasarım fan-out'un ux/security/data/hypothesis rolleri) kritik karar anlarında…

## 2026-07-10

- **feat(otonom): "Hiçbir şey sorma"da asılı kalan soruları orkestra ajanı/mahkeme cevaplasın — korunan istisnalar kod-seviyesinde (YZLLM "sorulan soruları orkestra ajanı cevaplasın"):** Hiçbir şey sorma modu AÇIKKEN kapsanmamış bir askq (ör.

- **fix(otonom): gate-timeout/asılma → durmak YOK; gerçek çözüm + çok-açılı orkestra (YZLLM "MyGort hiçbir sorunu atlamasın"):** Hiçbir şey sorma modu AÇIKKEN bir mekanik gate (Faz 10-17, özellikle Faz 16 E2E) komutu zaman aşımına/asılmaya uğrayınca pipeline SESSİZCE duruyordu (iş "düştü"; `failPhase`'in `isEnvironmentError` dalı koşulsuz `return`).

## 2026-07-09

- **feat(otonom): "Hiçbir şey sorma" (tam otonom) modu — MyGort kullanıcıya hiç sormaz, zor kararlar mahkemeye (YZLLM):** Composer'da oto-cevabın ÜST KÜMESİ yeni bir toggle (`set_never_ask` IPC + `mygort_never_ask` localStorage + boot-sync).

- **fix(entegre): güvenlik-oto-fix döngü koruması TÜM bulgulara (çapraz-aile mahkemesi blocker'ı):** Önceki commit'te (f9307e3) entegre güvenlik-oto-fix'in "yalnız yakınsarken" (`secStep.converging`) döngü koruması YALNIZ kuyruğun ilk bulgusuna uygulanıyordu; aynı taramadaki 2+ bulgu (`emitQueuedFinding`) converging'i kontrol etmeden…

- **feat(entegre): "ajan eminse otomatik düzelt" — entegre modda EMİN güvenlik-fix'ini oto-uygula (opt-in, YZLLM):** Entegre modda Faz 13 güvenlik bulguları eskiden tek tek kullanıcıya soruluyordu (kod-değiştiren = dangerous → foreign'de kullanıcı).

## 2026-07-08

- **feat(entegre): gate-fail'de "nasıl ilerleyelim?" sorusuna EDD-dokunulan-davranış bağlamı (YZLLM):** Entegre modda bir hata çıkınca MyGort kullanıcıya "nasıl ilerleyelim?

- **feat(entegre): B1.1 — risk-fix paralel yolunda GERÇEK-dosya hassas onayı (YZLLM):** B1 kapısı risk-fix'leri NİYET kapsamıyla (fix detail'inden çıkarım) onaylatıyordu; paralel yol (`runParallelRiskFixes`) düzeltmeleri izole kopyada koşup ana ağaca UYGULAMADAN önce GERÇEKTEN değişecek dosyaları (`toWrite`) bilir.

- **feat(entegre): kategori-farkında oto-cevap — entegre modda YALNIZ güvenli akış kararları oto (Part A, YZLLM):** Entegre (foreign) modda oto-cevap eskiden TAMAMEN bastırılıyordu; artık kategori-farkında (kullanıcı isteği "sadece emin olduğu konularda").

- **feat(entegre): yabancı-yazma onay kapısı — MyGort var olan kodu değiştirmeden önce EDD-bilgili onay ister (YZLLM):** Entegre (foreign) modda `dispatchRiskFixes` (Faz 9 risk düzeltmeleri) oto-cevaptan BAĞIMSIZ çalışıyor + `behavior-consent-gate` foreign'de erken-return ediyordu → yabancı kod ONAYSIZ değişebiliyordu (entegre oto-cevap özelliğinin daha önce…

- **feat(edd): EDD Faz 4 — bayatlama önleme (kaynak-hash uzlaşması, YZLLM):** Codegen (ya da harici edit / git pull) bir birimi değiştirdikten sonra o birimin EDD davranış-sözleşmesi bayatlar; Faz 4 bunu otomatik tazeler: `reconcileEddStaleness` her done birimin güncel kaynak-hash'ini analiz-anı hash'iyle…

- **feat(edd): EDD Faz 3 — Faz 1 (niyet) + Faz 9 (risk) ajanlarına mevcut-davranış zemini (YZLLM):** Faz 1 niyet ve Faz 9 risk incelemesi ajanları, entegre edilen yabancı projenin mevcut davranışından haberdar olsun: yeni `orchestrator/src/edd/grounding.ts` kompakt (bir-satırlık "ne yapar") genel-bakış üretir → niyet ajanı iş-listesi dışı…

- **feat(edd): EDD Faz 2 — mevcut-davranış haritasını Faz 8 codegen'e enjekte et (kanıtlı boşluk kapatma, YZLLM):** Faz 8 TDD codegen eskiden mevcut proje bilgisinin hiçbirini almıyordu (yalnız `PROJECT_ROOT` + `SPEC_PATH`) → yabancı kodu her iterasyonda sıfırdan keşfedip mevcut davranışı bilmeden kırabiliyordu.

- **feat(edd): Entegrasyon Driven Define — yabancı projeyi birim-birim TAM anla + belgele (Faz 1 / motor, YZLLM):** Yabancı proje entegre edildiğinde MEVCUT davranışını BİRİM-BİRİM derin analiz eden yeni `orchestrator/src/edd/` modülü.

## 2026-07-07

- **feat(ui): "Kodu göster" popup'unda söz dizimi renklendirmesi — dile göre, daha okunabilir (YZLLM):** CodeModal düz mono metin gösteriyordu; artık dosya uzantısından dil tespit edilip (syntax.tsx) renklenir: HTML özel tokenizer (etiket/attr/değer/yorum), diğer diller (JS/TS/CSS/JSON/Python/Go/Rust/Shell/SQL/YAML) ortak soldan-sağa…

- **fix(proje-tipi): sınıflandırıcı geçici JSON-glitch'te "unknown"a düşmeden ÖNCE bir kez yeniden dener (canlı cave5):** YZLLM canlıda gördü: "⚠️ Proje tipi otomatik belirlenemedi.

- **perf(gate-eskalasyon): aynı gate bulgusunu iki kez müfettişe gönderme — çift-inceleme dedup (4c, YZLLM zaman-kaybı planı):** Bir mekanik gate hatası oto-cevap açıkken İKİ kez çapraz-aile Sonnet müfettişine (tam agentik pass + Bash repro) gidiyordu: #1 gate-loop'ta (index.ts `advanceToNextPhaseInner`), #2 `failPhase`'de — aynı `inspectGateFinding`. #1 ESCALATE…

- **perf(model-yönlendirme): relevance-Opus bug sınıfını koddan sistematik tara + hafif işleri doğru tier'a indir (YZLLM "bunun gibi şeyleri sen koddan tespit et"):** Relevance sınıflandırıcısının Opus'a düşmesi (aşağıda) tek örnekti; iterasyon akışı baştan sona tarandı (3 Explore denetimi) → aynı sınıftan çağrı yerleri Opus/`main`'de koşuyordu (ucuz iş → pahalı model).

- **perf(relevance): alaka sınıflandırıcısı `main` (Opus 4.8) yerine `translator` (ucuz tier) kullansın — Faz 1 önsözünde ~27s (YZLLM):** Canlı trace kanıtı (cave5 iterasyon #30): "Yeni iterasyon başlıyor" ile ana ajanın başlaması arasındaki 38 saniyenin ~27'si, geçmiş bağlamı "alakalı mı" diye 0-10 puanlayan relevance sınıflandırıcısının Opus 4.8 ile koşmasıydı.

- **perf(faz-9): risk düzeltmelerini İZOLE KOPYALARDA paralel koş + çakışmada mahkeme birleştir (YZLLM):** Faz 9 risk incelemesi ≥2 kod düzeltmesi bulduğunda eskiden bunları TEK TEK (her biri tam Faz 8) seri koşuyordu.

- **perf(efor): kod üretimi + inceleme fazları max→xhigh (en büyük gecikme kaynağı) — kullanıcı canlıda izler (YZLLM):** `selectEffortForTask`'e per-iş efor tavanı: codegen (Faz 5/8) + review (Faz 2/9) → xhigh (Claude Code'un kodlama/ agentik iş için önerdiği varsayılan; max nadiren ek değer katar ama belirgin daha yavaş).

- **perf(faz-8): bağımsız düşman testi 15dk wall-clock + `adversarial_tester` bayrağı (YZLLM):** Faz 8 yeşilinde kodu kırmaya çalışan bağımsız düşman-test ajanı (2.

- **perf(qa-askq): Faz 1/2/9 keşif oturumuna zaman bütçesi — 62dk "niyet toplama"yı keser (YZLLM):** Canlı kanıt: Faz 1 (Niyet) tek oturumda 62 DK `jQuery|bootstrap` grepledi (soru sormadan) — `runClaudeCliSession`'a wall-clock geçilmiyordu (default 30dk + retry = 62dk).

- **perf(codegen): SDK codegen'de GÖRÜNÜR force-conclude + TÜM codegen çağıranlarına tur-bütçesi (YZLLM):** SDK codegen backend'i (`codegen-controller.ts` `for(;;)`) maxTurns tavanında eskiden yalnız sessiz `log.warn` ediyordu → şimdi GÖRÜNÜR banner + `codegen-budget-cap` audit + `{kind:"done", capped:true}` (CLI backend ile simetrik…

- **perf(codegen): CLI codegen backend'ine idle + wall-clock zaman bütçesi — 4.8-saat kuyruğunu keser (YZLLM):** Zaman-kaybı tespiti (cave5 19 iterasyon gerçek verisi): Faz 8 TDD codegen medyan 12dk ama MAX 288dk (4.8 saat) — `codegen/cli-backend.ts`'te HİÇBİR timer yoktu, sınırsız thrashing.

## 2026-07-06

- **fix(boot): iş kuyruğundan işi alınca "niyet bekliyorum" diye tekrar sorma — kuyruk = tek narrator (YZLLM):** İş kuyruğundan bir iş işlenmeye başladığında (iş metni niyeti zaten belli ediyor) MyGort AYRICA "Faz 1'deyiz, niyet bekliyorum.

- **fix(boot): kuyruk yükleme sessizce patlarsa görünür hata (çapraz-aile mahkemesi bulgusu):** `emitInitialTaskQueue` catch'i eskiden yalnız `log.warn`'du → bozuk task-queue.jsonl / geçici I/O ile patlarsa kullanıcı boş ekranla kalırdı (KATI #4 sessiz fallback yok + DONMUŞ HEDEF #1 asla sessiz-tıkanma).

- **test(boot): `decideBootQueueAction` birim testleri geri dolduruldu:** 2026-07-03 resume işinde iddia edilen ama commit edilmemiş `resume-detection.test.ts` yazıldı (decideBootQueueAction 8 senaryo + shouldRunBootStatusCheck 8 senaryo, cave5 kuyruk senaryosu dahil).

## 2026-07-03

- **fix(resume): yarım iterasyonu kapat-aç'ta kaldığı yerden devam + önceki her şeyi hatırla (YZLLM):** İterasyon TAMAMLANMADAN kapatıp açınca MyGort Faz 1'e (Niyet Toplama) dönüp önceki soruları/kararları TEKRAR soruyordu.

- **feat(hata): gate birden çok DISTINCT sorun bulduğunda TEKER TEKER sor + "Kodu göster" popup (YZLLM):** Canlı (Faz 13 Güvenlik) gate 3 ayrı sorun (SQL injection + test parolaları + 3.taraf takvim) bulup hepsini TEK birleşik soruda soruyordu.

- **feat(ses): MyGort cevap beklerken bip çalar + sesi aç/kapa (mute) butonu (YZLLM):** Kullanıcıdan cevap beklenen her an (clarifying askq, gate-hatası, Faz 2 onay, Faz 6 inceleme — hepsi tek `askq` kanalından) kısa, nazik bir iki-ton bip çalar; pencere önündeyken de duyulur (kaçırma yok).

- **remove(ui): "🕵️ Kalite Kontrol" butonu sohbet araç çubuğundan kaldırıldı (YZLLM):** Yalnız UI girişi (buton + `QualityAuditModal`) kaldırıldı; orkestratör Denetim Ajanı akışı (`quality-audit.ts` + `start_quality_audit` handler) ileride yeniden açılabilmek için korundu.

- **feat(faz-8): BDD dış döngü — önce davranış dosyası, sonra TDD (çift döngü, outside-in):** Faz 8 artık davranış öncelikli çalışır: yeni/değişen her AC için önce insanın okuyabileceği `features/*.feature` yaşayan dokümantasyonunu yazar (spec'in Given/When/Then'inden türetilir; yalnız `statement` içeren AC'de davranış türetilir) —…

- **feat(hatırlama): tekrarlayan kapı sorusunda cevabı hatırla — 3 kademeli merdiven:** Aynı faz-hatası imzası ("Nasıl ilerleyelim?") tekrar geldiğinde MyGort baştan sormaz: (1) ilk kez sorar + seçilen çözüm yönünü `.mygort/answer-memory.jsonl`'e kalıcı yazar; (2) yine gelince "geçen sefer X demiştin — aynı cevabı kullanayım…

- **fix(hatırlama): 2 düşük-öncelik KATI#4 sağlamlaştırma (ikinci çapraz-aile mahkemesi, 13 ajan):** `recordAnswer` okuma hatasını `.catch(()=>null)` ile sessizce yutmuyor (gerçek disk/izin hatası çağıranın logged-catch'ine propagate eder); `markReuseApproved` disk hatasında kullanıcıya yanlış "otomatik seçilecek" demiyor — kalıcılık…

- **docs(bayat): kök .md/yorum bayat-denetimi:** orchestrator-system.md'de Faz 8 (TDD) + Faz 9 (Risk) yanlışlıkla "Opsiyonel fazlar" altında listelenmişti → ikisi de REQUIRED_PHASES'te zorunlu, "Zorunlu fazlar" listesine taşındı; README test sayısı 1300→1600; kaldırılan Faz 18-20…

- **fix(çift-soru): faz-hatasında çözüm iki kez sorulmuyor (YZLLM: "aynı şeyi 2 kere sordu"):** Canlı (Faz 5 CSP): error-analysis "Nasıl ilerleyelim?" → kullanıcı çözüm seçti → debug (Faz 0) "Hangi çözümü uygulayalım?" AYNI seçimi tekrar sordu.

## 2026-07-02

- **fix(kuyruk): iş yeşil tamamlandığı halde 'Düştü' kalıyordu → yeşil-sonda 'Tamamlandı' kurtarması (YZLLM: "bunu yaptı ama işaretlemedi"):** Canlı: "Faz 5 hatası (ertelendi)" işi, pipeline debug'a yönlenirken reconcile'da 'dropped' damgalanıyordu; ama pipeline sonra debug fazından ilerleyip Faz 17 yeşiline ulaşıyordu → iş "Düştü" kalıyor (kullanıcı işi yapıldı sanıyor, doğru).

- **fix(semgrep): minified KOPYA dosyaları da hariç (`*.min.js` → `*.min*.js`; YZLLM canlı iterasyon incelemesi):** Vendor-exclude fix'inden sonra son iterasyonda `bundles/ckeditor` temizlendi ama `public/assets/js/table.min - Copy.js` (DataTables minified'ının Windows kopyası, `.min` ekten sonra ` - Copy` alıyor) Faz 10 (25 bulgu) + Faz 13'te sarı…

- **fix(UX): kullanıcıya gösterilen hata kartları artık Türkçe — ham teknik detay "Detay göster" altında (YZLLM: "kullanıcıya ingilizce yazmasın; gerekirse detay göster butonunun altında gösterir"):** Canlı Faz 4'te kullanıcı "dispatch threw" + ham `ENOENT ... iter-spec.md` İngilizce kırmızı kart gördü.

- **fix: token öngörü kalitesi + sarı fazların sebebi + iterasyon log sorunları (YZLLM: "tahmin çok farklı çıktı, sarı olanların sebebini bul ve düzelt"):** Canlı koşuda (cave5, JS/Express) Token Zaman Çizelgesi "öngörü 536K / 130dk" dedi ama gerçek 347K / 84dk (%54 fazla); Faz 10/11/13 sarı kaldı. 3 Explore + 1 Plan + 3 Sonnet müfettiş kökü doğruladı. 4 MyGort düzeltmesi (cave5 test-hedef…

## 2026-07-01

- **fix(döngü): aynı soru tekrar tekrar sorulmuyor + önceki karar hatırlanıyor + model gürültüsü kesildi + kalıcı kabul (YZLLM: "aynı konuyu 4 kez sordu, uzun döngüye girdi, önceki kararımı hatırlamıyor"):** Canlı Faz 8'de MyGort aynı tech-debt gate hatasını (dev-login parolası + boş catch) tekrar tekrar sordu; kullanıcı hep aynı çözümü seçti, fix → Faz 8 yeniden → gate yine fail → tekrar sor. 3 Explore + çapraz-aile Sonnet 4.6 mahkemesi kökü…

## 2026-06-30

- **feat(UX): kullanıcıya sorular + cevaplar SADE + istenirse "Detay göster" (YZLLM: "çok teknik, bu kadarı fazla"):** Kullanıcı Faz 8 gate hatasında dosya/satır/kod dolu bir özet + tam-yama seçenekler görüyordu (fazla teknik).

- **perf(faz 9): örtüşen inceleme eksenleri 2-dalga sıralı — mükerrer iş azaldı, bulgu kaybı YOK (YZLLM):** Kullanıcı canlı Ajan Takımı popup'ında Faz 9 incelemesindeki örtüşen eksenleri fark etti (Security↔STRIDE, Correctness↔Error-paths, Maintainability↔Tech-debt aynı sorunu farklı açıdan bulup ayrı çürütücülere gidiyordu).

## 2026-06-27

- **fix(fallback): API kredisi bitince CLI aboneliğe geçilir (artık denenmeden z.ai'ye düşmüyor) + orkestratör direktifi değerlendirebilir (YZLLM, canlı log teşhisi):** Canlı koşuda (paketlenmiş .app) kullanıcı "API çökünce Claude aboneliğe geç" direktifi verdi; orkestratör "Yönerge değerlendirilemedi" dedi + API kredisi bitince z.ai'ye düştü.

- **feat(UI): kalıcı yönerge konuşması ana chat yerine orkestratör panelinde + iki buton panele taşındı + müfettiş.md ajanlara öğretildi (YZLLM, 3 istek):** (1) Yönerge → orkestratör paneli: Kullanıcı "yönerge için konuşurken orkestratör paneli cevap versin; o konuştuklarımız ana chat'te olmasın." handleOrchestratorDirective artık cevabı (benimse/itiraz/parse-error/hata) `emitChatMessage`…

- **feat(UI): "Ajan Takımı" popup'ı — çoklu-ajan takımlarını canlı görünür kılar (YZLLM):** Sağ kenar çubuğuna 👥 Ajan Takımı butonu + drawer.

- **fix(orkestratör): tool-turn limiti "karar veremedi" düşüşünü bitirir — tavan yükseltildi + son turda karar ZORLANIR (YZLLM):** SDK orkestratör ajanı 8 tool-turn'de karar (decide_action) veremeyince "MAX_TOOL_TURNS (8) aşıldı" ile DÜŞÜYORDU (kompleks çok-dosyalı analizde 8 yetmiyor — canlı: parmak-izi/step-up). agent.ts: tavan 8→30 (cömert araştırma alanı) + SON…

- **chore(temizlik): Linear aynası + İkili Soru Bankası özellikleri TAMAMEN kaldırıldı (YZLLM kararı):** Kullanıcı kararı: Linear kullanılmayacak; Soru Bankası'nın değeri ölçüldü (son ~30 gerçek bug'ın yalnız ~%13'ü deterministik-yakalanabilir + o da mevcut kapılarca zaten kapanıyor → benzersiz değer ≈ 0).

- **fix(UX): "konu" (üzerinde çalışılan iş) sola alındı + üst bardaki kopyası kaldırıldı (YZLLM):** Konu iki yerde gösteriliyordu: üst bar (AppHeader.tsx) + chat toolbar (ChatPanel.tsx, `panel-label` space-between ile SAĞA itiliyordu).

- **fix(UX): chat otomatik aşağı kaydırma YALNIZ oto-cevap açıkken (YZLLM):** Yeni içerikte (mesaj/askq/banner-heartbeat) chat panelini otomatik en alta kaydırma artık yalnız oto-cevap modu açıkken yapılır (ChatPanel.tsx).

- **feat(yedek): ~/.mygort/backups proje başına son 3 yedeği tutar + test artık gerçek ~/.mygort'i kirletmez (YZLLM):** Oto-düzeltme öncesi kopya-yedekleri (fix-snapshot.ts) sınırsız birikiyordu (adminpanel 111, Vestel_BO 25…).

- **fix(çeviri): çeviri ajanı artık kelime-kelime DEĞİL, ANLAM-odaklı anlaşılır Türkçe üretir (YZLLM):** Eski prompt katı verbatim/kelime-kelimeydi → "device step-up layer" → "cihaz adım yukarı katmanı" gibi anlamsız çıktı veriyor, "compliance/schema drift/fail-closed" gibi İngilizce jargonu ya çevirmeden bırakıyor ya saçmalıyordu.

- **fix(UX): 60 sn'lik "çalışıyor" durumu artık CHAT'i şişirmiyor — alttaki banda yazılıyor (YZLLM):** Uzun işlerde dakikada bir gelen heartbeat ("⏳ TDD uygulanıyor — 300s sürüyor · son adım…") chat paneline birikiyordu (gürültü).

## 2026-06-26

- **fix(orkestra): aynı-ms olaylar Orkestra panelinden DÜŞMÜYOR — req 3 "yaptığı herşeyi göster" tam karşılandı (YZLLM, bütünsel mahkeme):** Reducer `agent_event`'i `ts === d.ts` ile eliyordu → aynı milisaniyede gelen DISTINCT iki tool_use'dan biri sessizce düşüyordu (req 3 ihlali).

- **feat(orkestra): panel altına KALICI YÖNERGE composer'ı — orkestratör benimser/itiraz eder + sonraki tüm işlere uyar (YZLLM req 4):** Orkestra panelinin altındaki yeni composer "iş" değil, işin NASIL yapılacağına dair KALICI bir ÇAPA verir (örn.

- **feat(UI): kapsam onaylanınca çalışacak fazlar belirgin, kapsam-dışı opsiyoneller SOLUK (YZLLM req 11):** Kapsam onaylanınca ("Kapsam onaylandı: ...") PhaseSidebar artık çalışacağı belli fazları normal/belirgin, GERÇEKTEN atlanacak opsiyonelleri SOLUK (opacity 0.4) gösterir ("Diğerleri pasif görünsün").

- **fix(z.ai): Claude (abonelik+API) tükenince z.ai'ya OTOMATİK geç — "z.ai tükendi" YALANI kökünden düzeltildi (YZLLM canlı bug):** Canlı koşuda z.ai bakiyesi $6.29 olmasına rağmen MyGort Faz 1'de "⛔ tüm sağlayıcılar tükendi (Claude kredisi/limiti + z.ai)" deyip işi bloke etti — çünkü hata-analizi (error-analysis.ts) Claude account-error görünce z.ai'yi HİÇ DENEMEDEN…

- **feat(UI): sağ panel 3 ayrı ajan görünümüne bölündü (Main / Çeviri / Orkestra) + Orkestratör Kararları paneli (YZLLM):** Eski tek "Sağ Panel" butonu kaldırıldı; yerine 3 toggle buton geldi (RightActionBar.tsx): 🤖 Main Ajan (Claude Code), 🌐 Çeviri Ajanı, 🧠 Orkestra Ajanı.

- **fix(sağlayıcı): Claude tükenince z.ai EVRENSEL devralır + kredi/yetki hatasında boş döngüler kırılır (YZLLM canlı bug):** Canlı koşuda Claude aboneliği limitli + API kredisi bitti ("credit balance too low") → MyGort anlamsız döngüye girdi, z.ai fallback'i devreye girmedi.

- **fix(yönlendirme): yeni iş "Faz N'de kaldığı yerden sürüyor" diye yanlış duyurulmaz (YZLLM: "söylediği halde 8'e geçmedi"):** Tamamlanmış önceki koşudan kalan `current_phase=8`'i orkestratör ajanı bayat görmeyip yeni özelliği (tema + responsive) "TDD aşamasında, kaldığı yerden sürüyor" diye duyurdu — kullanıcı Faz 8 bekledi ama pipeline Faz 1'den başladı (yeni…

- **fix(dil): MyGort mesajları kullanıcıya sade + kısa + jargonsuz (YZLLM: "kapı mapı anlamam; çok uzatıyor"):** YZLLM debug akışındaki mesajların jargonlu ("CSP kapısı", "2. derece bağımlı", "deterministik", "ölü yedek") ve uzun olmasından şikayet etti.

- **feat(z.ai): z.ai'a geçilince orkestratör ve çevirmen de z.ai kullanır (YZLLM):** Önceden main z.ai (glm-5.2) iken çevirmen Claude'da (haiku) kalıp fail veriyordu — pipeline tıkanıyordu. config.ts `resolveAgentBackends`: main=zai ise, açıkça ayarlanmamış ("auto") orchestrator ve translator otomatik z.ai'ya geçer (açık…

- **fix(dil): kullanıcıya yazılan Türkçe'de tire ile uydurma bileşik kullanılmaz (YZLLM: "anlamıyorum, kullanma"):** YZLLM uyardı: "önceden-var" gibi iki kelimeyi tire ile birleştirip uydurma bileşik yapma — okunmuyor; MyGort de kullanmasın.

- **feat(entegre/recent): "Proje Aç" ile açılan proje son projelerde görünür — okunamayan-proje KOPYAsı dahil:** YZLLM ("entegre modunda açtığım proje de son projelere gelsin"): MyGort okunamayan (ev-altı/sandbox) bir projeyi ev-DIŞI `/Users/Shared/MyGort Projeler/<isim>-<hash>`'e kopyalayıp KOPYAYI açıyor (`open_project_request`), ama o kopya…

- **feat(entegre): Faz 6 (UI İncelemesi) entegre modunda atlanır + bayat-park unpark guard (KATI #9 bilinçli istisnası):** YZLLM ("entegre modunda UI incelemesi atlanmalı"): foreign-origin (mevcut) projede gap-işleri UI-yapımı değil, dev-server çoğu zaman yok → Faz 6 atlanır. index.ts 3 giriş yolu kapatıldı (`advanceToNextPhaseInner` next===6, `runPhaseOnce`…

## 2026-06-22

- **fix(kalıcı oturum): geçici API kesintisi artık "oturum kararsız" diye YANLIŞ etiketlenmez (canlı transcript teşhisi):** `translator-en-to-tr` "kararsız sayıldı; cold-start'a düşülüyor" uyarısının kök sebebini canlı `session-transcripts.jsonl`'den tespit ettim.

- **feat(z.ai/GLM çoklu-sağlayıcı — TEMEL + Settings UI iskelesi; routing ⑤'de):** z.ai (GLM) claude'un yanına tam sağlayıcı olarak ekleniyor (Yol A: Anthropic-uyumlu endpoint, geniş adapter YOK).

- **feat(mahkeme): Faz 13 güvenlik gate'i bağlayıcı mahkemeden geçer (evrensel-yetki boşluğu kapandı):** Mahkeme şimdiye dek gate-autofix yolundaydı ama Faz 13 güvenlik KENDİ dalında raw `runGateAutofix` ile mahkemesiz koşuyordu — "yetki fix-kararları üzerinde evrensel" ilkesindeki boşluk (EN yüksek-risk alan denetimsizdi). index.ts Faz 13…

## 2026-06-21

- **feat(KENDİ-YETERLİLİK MEKANİZMASI: "iki bilim insanı" müfettiş + müdahale-seçimi + tecrübe katmanı — TEMELLER):** Uzun tasarım dialoğunun (handikaplar, çift-yönlü-itiraf, çapraz-aile model) ürünü: orkestratörün ÜSTÜNDE bağımsız MÜFETTİŞ + kanıt-temelli tartışma.

- **fix(Faz 11 ts-prune Next-aware: config-ignore ÇALIŞMIYOR → CLI `-i` enjeksiyonu — AMPİRİK):** Faz 11 framework-convention export'larını (middleware/layout/page/global-error/route/loading + vitest/playwright.config + `.next/`) ölü-kod sanıp false-positive flood'u üretiyordu → stall.

- **fix(hata-kataloğu 404-flood: watcher stable-debounce + template self-loop guard):** İstemci var route yok → `/api/log-error` 404 flood.

- **feat(BASE STANDART: responsive mobil+tablet + dark/light mode ZORUNLU + Faz 6 dark-açış):** phase-05-ui.md yeni MANDATORY bölüm: responsive (mobile-first, fluid layout, breakpoint, tap≥44px) + dark/light (semantic color token, OS-default + toggle + localStorage, `?theme=dark|light` URL-override). smoke-test.ts…

## 2026-06-20

- **fix(SARI-GATE KÖK: verdict çapraz-iterasyon fail-carryover'ı — Faz 11/12/16 "yine sarı"):** Canlı testte Faz 11/12/16 bu iterasyonda 1 kez koşup TEMİZ GEÇTİ (önden-doğru config çalıştı: .ts-prunerc yazıldı vb.) ama yine sarı/PARTIAL kaldı.

## 2026-06-19

- **fix(GATE 1.3 + STRAY-CLEANUP — son sağlamlaştırmalar):** (1) Gate 1.3: YZLLM kuralı (Faz 5 UI-işi yoksa atlanır, Faz 6 her zaman inceleme ister) ZATEN uygulu (index.ts `isPhaseSkippedByScope` — Faz 6 hiç scope-skip edilmez, 2026-06-15).

- **feat(Faz 17 "Yük Testi" → "Sızma Testi" = gerçek pentest; bulgular → Faz-3 iterasyon; cascade-guard):** Yük testi araçsız atlanıp MAVİ kalıyordu → yerine GERÇEK pentest.

- **feat(Güvenlik bulguları → iş kuyruğuna "sistem işi" → her biri Faz 3'ten iterasyon):** "Güvenlik Taraması (DAST)" butonu zaten katana+nuclei ile full-projede aktif tarama yapıyordu; artık BULGULAR otomatik düzeltme-iterasyonlarına dönüşüyor.

- **feat(STANDART: ziyaretçi dijital parmak izi + profil + login-mismatch mail doğrulama — her üretilen app):** Her MyGort projesi için codegen standardı (backend varsa). phase-08-tdd.md yeni MANDATORY bölüm: (1) server-side dijital parmak izi (`computeFingerprint` SAF, IP/24 + UA ailesi + dil + client-hints SHA-256; `visitor_id` httpOnly çerez)…

- **feat(UI chat: beyaz assistant balonu → koyu temaya uyumlu + balonlara "Yanıtla" butonu):** (1) `.msg.assistant` BEYAZ (`#f0f5f7`) idi, koyu temada sırıtıyordu → App.css `--bubble-assistant-bg` koyu nötr gri tint + açık metin + sınır (system'in mavi-tintinden ayırt edilir, uyumlu); beyaz-balon link override'ı (koyu mavi) → açık…

- **fix(SORU MODU context tutmuyordu — oturum-içi geçmiş + aç/kapa hatırlatması + cevap-emit disiplini):** Soru modunda orkestratör turlar arası bağlamı KAYBEDİYORDU — handleAskQuestion her tur yalnız o anki soruyu geçiriyordu (CLI fresh-spawn, geçmiş yok) → "nereye yazdın?" gibi follow-up'lara alakasız/uydurma cevap (canlı…

- **fix(GATE SAFETY-NET #1 + #4: Faz-8 repro gate görev-sınıfı-duyarlı + decision/error-analysis hang-timeout):** (#1) Faz-8 repro-first gate, tip-only refactor / ölü-kod removal / re-export gibi STATIC-ONLY değişiklikte runtime kırmızı→yeşil İMKANSIZ olduğu için fix'i reddediyordu → fix hiç uygulanmadan döngü (canlı: Faz 11 simplify ↔ Faz 8…

- **feat(ÖNDEN-DOĞRU config — "sarı kalmasın": Faz-16 playwright webServer + Faz-11 ts-prune Next.js-aware + Faz-12 perf-DRY):** Sarı = gate fail-then-fix. Codegen/MyGort config'i BAŞTAN doğru üretirse gate temiz geçer (ensureCspMeta deseni).

- **change(CSP: DEV DAHİL hiç `unsafe-*` YOK — dev-only carve-out KALDIRILDI):** Canlı remax_BO CSP'sinde `script-src ... 'unsafe-eval'` vardı (CSP Evaluator flag'ledi) — eski dev-only Fast-Refresh carve-out'undan.

- **change(PDF KULLANIM KILAVUZU KURALI KALDIRILDI — yalnız app-içi kılavuz + her sayfada "?"):** Eski F4 kuralı (program 6/8) proje-içi PDF kullanım kılavuzu (`public/docs/kullanim-kilavuzu.pdf`, headless Chromium + `page.pdf()`) üretiyordu.

- **feat(Faz 5 LOGIN-İSTİSNASI: auth'lu app'te reviewer giremezse tasarımı göremez → MİNİMAL dev-login Faz 5'te):** Tavuk-yumurta: Faz 5 UI-only (backend Faz 8).

## 2026-06-18

- **feat(Faz 5: dev-server "ayakta" YETMEZ → 200/3xx SERVİS ettiğini doğrula (build-breaker yakala) + görsel-ajan hang timeout):** Canlı remax_BO: `HelpButton` (`'use client'`) server-only `lib/help.server`'ı (`import 'server-only'`+`fs`) import etti → client bundle'a sızdı → Next.js tüm build'i kırdı → TÜM route 500.

- **change(YÖNLENDİRME KURALI TERSİNE: onarım → her zaman debug_triage fast-path; yeni/değişiklik → develop_new_or_iter tam pipeline):** ESKİ kural (decision.ts:329) "her iş Faz 1'den başlar" idi: `develop_new_or_iter`=HER yeni iş (bug/hata düzeltme DAHİL)→tam pipeline; `debug_triage`=YALNIZ pipeline-içi gate-hatası, "kullanıcı talebini buraya ASLA yönlendirme".

## 2026-06-17

- **change(Faz 5 CSP-talimat güçlendirme — "önden-doğru yaz, gate son-çare"):** phase-05-ui.md CSP bölümünün başına PROAKTİF vurgu eklendi: "Get this right UP FRONT while writing — gate fires → phase RE-RUNS (wasted token+time)".

- **change(UI: İş göstergesi ChatPanel başlığında da — "Tümünü kopyala" yanında):** O anki iş, üst-bar (AppHeader 🔧) yanında artık ChatPanel.tsx başlığında "Tümünü kopyala" butonunun YANINDA da görünüyor (🔧 + kısa iş metni, ellipsis).

- **feat(UI: Token Zaman Çizelgesi — Faz 0/1 de gösterilir + ortalama/faz + 17-faz öngörü):** (a) Faz 0 (Debug) + Faz 1 (Niyet) çizelgede ATLANIYORDU (Faz 2'den başlıyordu) — çünkü bunlar advanceToNextPhase loop'u DIŞINDA (handleUserMessage / failPhase-debug) çalışıp `beginPhaseCost` almıyordu (Faz 2-9 loop-içinde alır). index.ts…

- **change(UI: AppHeader aksiyon butonları → sağ DİKEY bar (RightActionBar), alt alta):** Üst-bardaki aksiyon butonları (Çalıştır/Duraklat/sağ-panel-toggle/Faz-menüsü/İş Kuyruğu/Yeni Pencere/Güncelle/Token/Ayarlar) AppHeader'dan yeni RightActionBar.tsx'a dikey (alt-alta) taşındı.

- **fix(529 tespiti GÜÇLENDİRME: codegen "exit=1" yolunda da 529'u yakala — canlı koşu-3'te HER faz 529 aldı):** İlk 529-fix (f9fb803) `failPhase`'e 529-branch ekledi AMA: (1) codegen claude'u AYRI spawn ediyor (cli-backend.ts, cli-run.ts'i değil); (2) 529 "Overloaded" mesajı claude STDOUT/assistant-text'te, STDERR'de DEĞİL → `reason="claude exit=1"`…

- **fix(Faz fail: 529 Overloaded = geçici API yükü → debug/tweak'e DEĞİL "bekle+Çalıştır"a yönlendir):** Canlı temiz koşuda Faz 5 = 11.5 dakika (cost_phase: 688931ms, 15 tur).

- **fix(CSP gate YANLIŞ-POZİTİF: yorum + build-config + test-fixture'ı ihlal sanıyordu):** Temiz greenfield koşuda Faz 5 CSP-gate 3 "ihlal" raporladı — ÜÇÜ DE yanlış pozitif (MyGort-debug ajanı da bağımsız doğruladı): (1) index.html'de "no unsafe-inline" AÇIKLAMA YORUMU; (2) vite.config.js dev-CSP'si (HMR için gevşek…

- **fix(Faz 6 UI incelemesi: "UI'yi onayla" derken dev-server GARANTİLE — orkestratör reask yolu dev-server'ı atlıyordu):** BULGU (adminpanel canlı): boot-resume adminpanel'i Faz 6'dan açtı + Faz 5 (dev-server başlatan faz) koşmadı → dev-server yok (portlar boş). phase-6.ts controller'ı dev-server-restart yapıyor AMA "onaylıyor musun" reask mesajı oradan DEĞİL…

- **feat(Faz 5 sonrası GÖRSEL TASARIM ajanı — estetik rötuş, yalnız CSS, CSP-güvenli):** Motivasyon: Faz 5 codegen işleve odaklı (CSP/a11y/spec) → estetik elde kalıyor (canlı kanıt: sayaç çalışıyor ama çirkin). visual-design-agent.ts: dev-server açıkken sayfanın ekran görüntüsünü alır → görüntü-anlayan claude'a verir (Read…

- **fix(sandbox/ağ + cache: npm/paket-yöneticisi engellenmesin — allowedDomains + allowWrite):** E2BIG-fix claude'u başlatınca GİZLİ iki engel açığa çıktı (önceden argv-E2BIG claude'u hiç başlatmadığı için görünmüyordu): (1) `sandbox.enabled` → claude AĞI da default DENY-ALL eder → `npm install` registry.npmjs.org'a ulaşamıyordu…

- **feat(Faz 5: %100 CSP uyumluluğu — talimat + DETERMİNİSTİK gate, unsafe-* YOK):** İki katman: (1) Talimat — phase-05-ui.md: kapsamlı CSP bölümü — katı politika (meta-tag; `unsafe-inline`/`unsafe-eval`/`*` YOK) + no inline-script/handler, no `eval`/`new Function`/string-timer, no inline-style (static), no `javascript:`…

- **fix(sandbox/E2BIG KÖK: home'u TEK kuralla deny + proje/runtime `allowRead` ile re-allow — "spawn E2BIG: argument list too long" biter, güvenlik AYNI):** KÖK: agent-sandbox.ts eski kod home'daki HER girdiyi (YZLLM'in home'unda 355) tek tek `denyRead`'e koyuyordu → claude bunu her Bash çağrısında sandbox-exec/bwrap profil argv'sine çevirince argv ~10KB → spawn `E2BIG` → ajan Bash/test ASLA…

## 2026-06-16

- **change(UI: ChatPanel "MYGORT" başlığı kaldırıldı + iş göstergesi HER ZAMAN kullanıcı-orijinal kısa metin):** (1) ChatPanel `panel-label`'daki "MyGort" span kaldırıldı (yer kaplıyordu; "Tümünü kopyala" butonu kalır).

- **fix(boot-resume devamı: spec-üretici faza resume'da devs/_pending DİZİNİNİ garantile — ENOENT/"boot resume failed" önle):** fix(spec-missing→Faz 4) sonrası ikinci edge-case çıktı: boot-resume Faz 4'e yönlendiriyordu ama Faz 1 girişini ATLADIĞI için `ensurePendingIterationDir` çağrılmamış → `devs/_pending/<ts>/` dizini YOK → Faz 4 spec'i oraya YAZAMIYORDU…

- **fix(boot-resume: spec-gerektiren faza resume + iter-spec YOKSA → Faz 4'ten başla — devs/-silme kırılganlığı):** YZLLM adminpanel/devs/'i silip tekrar test edince çıktı: boot-resume eski işi Faz 8'den sürüyordu (`iteration_started_at` eski ts) ama spec artık `devs/_pending/<ts>/iter-spec.md`'de (Faz 2+3) ve devs/ silindiği için YOK → Faz 8 "spec.md…

- **change(merdiven kelimesi temizliği — görünür mesajlardan "(merdiven)" kaldırıldı) [canlı test bulgusu]:** Canlı testte yakalandı: merdiven davranışsal kaldırıldı ama 2 görünür mesajda "(merdiven)" etiketi kalmıştı — phase-4.ts "🧠 Spec: … efor X (merdiven)" + phase-8.ts "🧠 Codegen: … efor X (merdiven)".

- **fix(Faz 8 gate: suite-EXECUTION-failure (E2BIG/ortam) ≠ GERÇEK test-failure — yanlış-pozitif önleme) [CANLI kanıt]:** Canlı adminpanel koşusunda Faz 8 "AC coverage 0/3 + tam-suite KIRMIZI" verdi ve 3 escalation turu + derin-çözüm harcadı — OYSA dedup testleri izole koşunca 5/5 GEÇİYORDU (fix doğruydu).

- **change(Token Zaman Çizelgesi: para ($) kaldırıldı, faz + toplam SÜRE eklendi):** TokenTimelinePanel.tsx'den `$` gösterimi (toplam 💵 + faz-başı `total_cost_usd`) tamamen kaldırıldı — yalnız token + tur + süre.

- **change(iş göstergesi HER ZAMAN kullanıcı-orijinal kısa metin — Faz 1 türetilmiş özet üzerine yazmaz):** İş göstergesi (üst bar 🔧) artık kullanıcının kuyruğa yazdığı KISA orijinal metni (`next.text`, `startNextPendingTask`'te set) gösteriyor.

- **change(ChatPanel: büyük "İş" kutusu kaldırıldı — yer kaplıyordu, üst bar zaten gösteriyor):** ChatPanel üstündeki `first-prompt-box` (iterationIntent display — o anki işin uzun metnini büyük kutuda gösteriyordu) kaldırıldı.

- **refactor(escalation iç ölü-kod temizliği — merdiven kaldırmanın 2. parçası):** escalation.ts ladder altyapısı (`buildLadder`/`firstRung`/`nextRung`/`resolveRung`/`rungForDomain`/`rungLabel`/`isRung`/`Rung`/`Effort`/tier-efor tabloları) tamamen kaldırıldı → dosya yalnızca `escalatedModelEffort` + `DOMAIN_TO_TASK`.

- **change(escalation MERDİVENİ kaldırıldı — model/efor İŞ-TÜRÜNE göre, başarısızlıkta tırmanma YOK):** Canlı adminpanel koşusunda E2BIG yanlış-pozitifinde merdiven 3 tur boşa tırmandı (Faz 8 hep "0/3 KIRMIZI" sandı; aslında testler izole 5/5 geçiyordu).

- **feat(devs/ Faz 5: SORU modu — salt-okunur danışma; composer toggle, pipeline TETİKLENMEZ):** Composer'a "Soru modu" toggle'ı (oto-cevap deseni: localStorage + checkbox, ChatPanel.tsx `data-testid=question-mode-toggle`).

- **feat(devs/ Faz 4b: iterasyon-SONU spec tazeleme — kök GENEL spec + per-birim page-spec.md):** Yeni devs-spec-refresh.ts `refreshDevsSpecs(state, config, outcome)` pipeline-end'de `finalizeDevsArtifacts`'tan SONRA FAIL-SOFT çağrılır (index.ts).

- **feat(devs/ Faz 4a: iterasyon-SONU — _pending/<ts>/ artefaktları iş-birimi klasörlerine böl):** Yeni devs-finalize.ts `finalizeDevsArtifacts(state)` pipeline-end'de FAIL-SOFT çağrılır (index.ts, `updateLivingDocs`'tan sonra — throw pipeline'ı KIRMAZ).

- **feat(devs/ Faz 2+3: spec PER-İTERASYON — codegen kök yerine devs/_pending/<ts>/iter-spec.md):** Faz 2 WRITE: Faz 4 spec'i kök `.mygort/spec.md` yerine `devs/_pending/<ts>/iter-spec.md`'ye yazar — `withDevsPath` TEK choke-point (devs-paths.ts + phase-4.ts); ikiz SDK+CLI yazıcı paritesi yapısal garanti (birini değiştirip ötekini…

- **feat(devs/ Faz 1: route-resolver — dosya→birim fallback zinciri, deterministik):** Yeni route-resolver.ts: değişen dosya → iş-birimi DETERMİNİSTİK eşleme (LLM YOK), fallback zinciri sayfa → endpoint → tablo → shared ().

- **feat(devs/ per-iterasyon yapı — Faz 0: temel, davranış değişmez):** YZLLM'in tasarımı: her iterasyonun çıktısı (spec/değişiklik/ilerleme + LLM akışı) projede `devs/<birim>/<ts>/` altında yaşar — birim = sayfa (`devs/pages/`) → endpoint (`devs/endpoints/`) → tablo (`devs/tables/`) → `devs/<ts>` fallback…

- **fix(spec-sızıntısı: her spec KENDİNE ÖZEL — eski INCREMENTAL/merge modu kaldırıldı):** Canlı survey testinde yakalandı: yeni "anket çift-oy" işinin Faz 4 spec'i 2 ALAKASIZ birim içerdi — UNIT A (eski user-list araştırması) + UNIT B (survey) — oysa Faz 1 niyeti VE Faz 2 enriched_summary'si TERTEMİZ survey'di.

- **perf(Faz 4 lens koşullu + Faz 2 scope-soru guard — kaliteyi DÜŞÜRMEDEN):** 6-ajan analiz + düşman-kalite-kapısı, cazip kesintileri REDDETTİ (lens'i ucuz-tier'a indirmek + Faz 2 batch kaliteyi bozardı; ayrıca Faz 2 digest'leri ZATEN `Promise.all` paralel — 2026-06-12 optimizasyonu — ve cold-start hipotezi ölçümle…

- **refactor(MyGort hata-kataloğu DB adı: `errors.db` → `mygort_errors.db`):** MyGort'in HER projeye enjekte ettiği hata-kataloğu DB'si artık `error_folder/mygort_errors.db` — net MyGort-isimli, uygulamanın olası kendi `errors.db`'siyle karışmaz.

## 2026-06-15

- **fix(spec: errors.db SADECE hata kataloğu — app verisi ayrı DB'de):** Kullanıcı-listesi araştırmasında ortaya çıktı: adminpanel'in `error_folder/errors.db`'si `errors` + `users` + `surveys` + `survey_responses` + `survey_answers` HEPSİNİ tutuyor — yani MyGort'in hata kataloğu uygulamanın iş-verisiyle…

- **fix(Faz 5: "kod zaten spec'i karşılıyor" → temiz tamamla, sonsuz loop yerine):** Zaten çözülmüş bir bug (YouTube binding — önceki iterasyon düzeltmiş) tekrar gönderilince: codegen ajanı kodu okudu, doğru olduğunu görüp YAZMADI (prompt'taki "no change needed, move on" gereği) → ama phase-5.ts NORMAL mode'da "no…

- **feat(Faz 6 bileşik mesaj: onay + yeni-iş AYNI mesajda — ikisi de ele alınır):** Kullanıcı UI incelemesi (Faz 6 park) sırasında HEM mevcut işi onaylayıp HEM yeni/farklı bir iş bildirebilir ("Tamam bu çözülmüş.

- **fix(intake semantik dedup: "zaten kuyruktaysa ekleme"):** Kelime-örtüşme (Jaccard 0.7) PARAFRAZ duplikesini kaçırıyordu — canlı testte aynı kullanıcı-listesi bug'ı iki farklı cümleyle yazılınca İŞ 2 + İŞ 3 olarak İKİ KEZ eklendi (Jaccard ~0.5 < 0.7).

- **fix(dev-server self-heal: Vite runtime-error plugin'i dev-server'dan ÖNCE garantile):** Faz 6 zorunlu olunca Faz 5 ATLANAN işlerde (mantık/wiring fix) bir regresyon çıktı: `ensureViteRuntimeInjection` (`.mygort/runtime-error-plugin.cjs`'i üreten) YALNIZ Faz 5'te çağrılıyordu; Faz 5 atlanınca plugin üretilmiyor ama proje…

- **fix(spec kapsam-şişmesi: alakasız scope ÖNCEDEN kesildi):** KÖK NEDEN (LLM halüsinasyonu DEĞİL, template zorluyordu): phase-04-spec.md error-catalog'u (6 AC: errors.db/şema/middleware/error-boundary/hata-kodlari-sayfası/gitignore) + perf-bütçesini + dev-script'leri HER spec'e ZORUNLU kılıyordu —…

- **feat(STRIDE tehdit-modeli — Faz 9 risk incelemesine 7. eksen):** gstack incelemesinden esinli. STRIDE akıl-yürütme-tabanlı olduğu için mekanik Faz 13 (semgrep/gitleaks) yerine akıl-yürütme-tabanlı Faz 9'a (risk incelemesi, bulan→çürüten→oto-fix) eklendi.

- **feat(Faz 6 UI incelemesi ARTIK ZORUNLU — asla atlanmaz):** Önceden Faz 6 (UI inceleme) opsiyonel kümedeydi {5,6,7}; backend/mantık işinde needed_phases'e girmeyince "Faz 6 atlandı — gerekli değil" deyip es geçiyordu.

- **fix(oto-cevap onay-boşluğu: TÜM backend'lerde onay-askq'leri otomatik yanıtlanır):** Canlı testte oto-cevap AÇIK olmasına rağmen Faz 3 brief / Faz 4 spec / Faz 7 DB onayları + faz-kapsam askq'si yanıtlanmadı → pipeline 47 dk takıldı.

- **fix(kuyruk izolasyon + dedup: canlı test #2 + 14-ajan düşman-denetim bulguları):** Canlı 2-bug testi + arka plan düşman-denetim iki gerçek MyGort-bug'ı ortaya çıkardı, ikisi de "2 iş birbirine karışmasın" hedefini bozuyordu:

- **fix(env-uyum: deny-list'ten "MultiEdit" kaldırıldı — güncel Claude Code CLI tanımıyor):** Güncel claude CLI "MultiEdit"i araç olarak tanımıyor → disallowedTools'ta geçince `Permission deny rule "MultiEdit" matches no known tool` hatası verip TÜM salt-okunur çağrıları (intake-split, çevirmen, living-docs, orkestratör)…

- **fix(iş-listesi modeli: 5 açık — izolasyon / mükerrer / kısa-açıklama / Faz-6-revize / oto-onay):** Canlı test, hızlı kurulan iş-listesi modelinin açıklarını gösterdi; hepsi düzeltildi:

- **change(üst barda o anki İŞ + iş başında niyet emit):** Header'a `currentJob` (proje yolu ile faz göstergesi arasında "🔧 <iş>") eklendi; App `mainState.iterationIntent` geçer.

- **change(UI: Kılavuz butonu → Proje Dökümanı):** Kullanım kılavuzu artık projenin İÇİNDE (Faz 17 in-app kılavuz sayfaları) → MyGort'deki 📖 Kılavuz butonu kaldırıldı.

- **fix(iş-listesi tek sürücü: boot-resume çakışmasını gider):** İş-listesi-güdümlü modelde boot-resume (`detectInterruptedPhase1/2To9`) bekleyen iş-listesini görmezden gelip eski niyeti işliyor + kuyruk aynı işi TEKRAR işliyordu (duplicate).

- **change(iş-listesi-güdümlü model: "niyet" → "iş", tüm işler sıra sıra otomatik pipeline):** MyGort artık iş-listesini (İş Kuyruğu) kendiliğinden boşalan SIRALI kuyruk olarak kullanır: işler (manuel "İş Ekle" VEYA çok-problem intake — kaynak ayrımı YOK) öncelik sırasıyla TEK TEK Faz 1→17 pipeline'dan otomatik geçer.

## 2026-06-14

- **change(routing: kullanıcının yazdığı HER yeni iş Faz 1'den başlar — bug dahil; debug_triage iç-araç):** Önceki kural (orchestrator-system.md, YZLLM 2026-06-10) Faz 1'den yeniden başlamayı "boşa iş + bağlam kaybı" sayıyor ve kullanıcı bug'ını `debug_triage` (Faz 0) ile çözüyordu.

- **feat(iş-kuyruğu temeli: önceliklendirilmiş yaşam-döngüsü):** `TaskQueueItem` genişledi: `priority` (1=en yüksek), `status` (pending/running/done/dropped), `completed_at`, `source` (manual/auto).

- **feat(iş-kuyruğu: intake bölme + öncelikli drain + UI; + 18-bulgu sağlamlaştırma):** Intake (`task-queue/intake.ts`): kullanıcı mesajını LLM ile ayrı işlere böl + öneme göre önceliklendir (CLI runClaudeCli / API SDK; salt-sınıflandırma; fail-soft → ham metin tek iş; boş-metin guard). source=auto/pending kuyruğa.

- **fix(iş-kuyruğu sağlamlaştırma round-2: yeniden düşman-inceleme 23 bulgu):** İkinci çok-ajanlı inceleme (senaryo-izleme + race + regresyon + completeness) çekirdek bir KRİTİK kaçırmayı buldu + düzeltildi:

- **fix(iş-kuyruğu round-3: yakınsama-kontrolü — round-2 regresyonu düzeltildi):** Üçüncü inceleme round-2'nin SOKTUĞU bir regresyonu buldu: `isPipelineParked()`'taki `current_phase===6` heuristiği, Faz 6 controller'ı (deferred-dönüş yerine) THROW ederse de "park" sanıp kuyruk işini sonsuza kilitliyordu (Faz 7/8 ile…

- **fix(iş-kuyruğu round-4: son iki kilit yolu — yapısal):** Dördüncü tur, round-3'ün açtığı bir kilit + bir pre-existing kilit buldu (ikisi de YÜKSEK):

- **fix(iş-kuyruğu round-5: YAKINSAMA — kilit yolu kalmadı + 2 trivial temizlik):** Beşinci tur YAKINSAMAYI ONAYLADI: 0 yüksek/kritik; "kalıcı kuyruk-kilidi bırakan TEK yol KALMADI — üç reconcile tetikleyicisi (advanceToNextPhase finally / handleUserMessage tail / askq_answer tail) tüm park-çözüm yollarını kapsıyor".

- **fix(boot-resume: mid-pipeline GATE fazında (10-16) pending_ui_tweak ile parkı önle):** Faz 13 (Güvenlik) gibi gate fazında yarıda kalan bir projeyi açınca boot-check pipeline'ı sürdürmek yerine "sessiz geç" deyip PARKEDİYORDU (kullanıcının gördüğü "öylece duruyor/sessizlik").

- **change(Faz 13 yakınsama-kırıcı: İNSANA DEVRETME YOK — basamak yükselt + otomatik devam):** Aynı gün eklenen yakınsama-kırıcı (aşağıdaki girdi) bulgular azalmayınca oto-düzeltmeyi DURDURUP insana "elle düzelt" diyordu — YZLLM bunu yasakladı.

- **feat(Faz sidebar ikonları: ▶️ çalışan / ✅ tamamlanan / ⏸️ yarım / ⏹️ çalışmamış):** Debug için Faz 0'a dönüldüğünde önceden bitmiş fazlar YEŞİL (✅) kalır (eskiden hepsi 🔘 oluyordu); yarım kalan (kesilen) faz ⏸️, çalışan faz ▶️ (play), henüz çalışmamış fazlar ⏹️ (stop). gate-fail ⚠️ override'ı korundu ("sessiz yeşil…

- **feat(Faz 13 güvenlik yakınsama-kırıcı: yakınsamayan fix-loop'u durdur):** Gerçek-koşu: Faz 13 güvenlik bulgularını (semgrep owasp 52 / genel 57 / secrets 53 / audit 52) oto-düzeltmeye çalışırken bulgular HİÇ azalmıyordu ama orkestratör fix→re-scan→fix sonsuz döngüsüne girip kotayı yakıyordu.

## 2026-06-13

- **fix(çevirmen/kalıcı-oturum asılması: tek hung LLM çağrısı tüm pipeline'ı donduruyordu):** Canlı koşuda haiku çevirmen kalıcı-oturum turu 16+ dk %0 CPU asılı kaldı; orkestratör her şeyi çevirmenden geçirdiği için tüm pipeline Faz 8'de dondu + öldürünce bile toparlamadı.

- **remove(model raporu butonu):** Composer'daki "📊 Model Raporu" düğmesi + `get_model_strength_report`/`model_strength_report` IPC yolu (ChatPanel.tsx butonu, App.tsx popup+handler, events.ts tip+komut, index.ts handler, `buildStrengthReportTR` importu) kaldırıldı.

- **remove(üst-basamak kontrolü "verify-up" + ayarlardaki merdiven-sıfırlama düğmesi):** Her onay/escalation fazı (2,3,4,5,7,8,9) tamamlanınca işi bir ÜST basamağa (efor+1 / model+1) yeniden denetleten verify-up adımı KALDIRILDI — anlamsızdı ve Faz 4/7'de İYİ işi "yetersiz" sanıp (yanlış-negatif) gereksiz…

- **fix(Faz 8 gate: spawn/ortam faultu artık kod-hatası sayılmıyor) [deep-research: adminpanel 21-iterasyon loop kök neden]:** Faz 8 final-suite `npm test` runner süreci E2BIG/posix_spawn/ARG_MAX ile BAŞLATILAMAYINCA gate bunu `tdd-red` yazıyordu → ortam-hatasını kod-hatası sanıp codegen→rollback→tekrar döngüsüne giriyordu (testler hiç koşmadan).

- **feat(Duraklat/Devam düğmesi: token tasarrufu):** Header'da ⏸ Duraklat / ▶ Devam düğmesi (data-testid="pause-btn").

- **fix(orchestrator→debug handoff: bulunan çözüm kaybolmuyor):** Bir faz gate-fail olunca derin-çözüm akışı somut çözümü buluyor (`error-analysis.ts` → `solutions_tr`), ama debug_triage'a devirde bu yapılandırılmış çözüm düz-metne çevrilip KAYBOLUYORDU → Faz 0 D1 sıfırdan yeniden araştırıp (~5dk…

- **fix(orchestrator hız + döngü):** adminpanel'i tarayıcı köprüsünde sürerken çıkan 4 verimlilik/doğruluk kusuru.

- **fix(tarayıcı köprüsü sağlamlık) [canlı sürüş regresyonları]:** (a) StrictMode çift-mount churn emici — `kill_orchestrator` 2.5s geciktirilir, arada spawn gelirse iptal → orchestrator HİÇ öldürülmez (resume yarıda kalmaz).

- **feat(tarayıcı köprüsü: MyGort Studio'yu düz Chromium'da Playwright ile uçtan-uca test):** Tauri WebView (WKWebView/WebKitGTK) Playwright/CDP'ye bağlanamadığı için uygulamayı düz tarayıcıda açan köprü eklendi.

## 2026-06-11

- **feat(6'lı paket: kalite + merdiven iyileştirmeleri):** (1) Popup başlıkları: GuideModal title prop — Model Raporu artık "📊 Model Güç Raporu", spec kapısı "📋 Spec İncelemesi" (yanlış "Kullanma Kılavuzu" başlığı gitti).

- **feat(escalation L3: merdiven CANLI — sorun çıktıkça tırman + rapor):** Yeni iterasyon `escalation_rung=firstRung` (cheap·low) ile başlar.

- **fix(model politikası: ayarlar tek doğruluk kaynağı + keşif SORAR + translator SABİT):** (A) Ayarlar dikkate alınıyor: `selectModelForTask`'tan canlı-keşif override'ı (`_liveTiers`) KALDIRILDI — keşif kullanıcı `config.selected_models`'ını eziyordu ("ondan sonra bozuldu" buydu).

# MyGort Studio — Değişiklik Günlüğü

> AI (Claude) tarafından yapılan işlerin zaman damgalı kaydı. Yeni → eski.
> Amaç: eski kararları/kuralları unutup bozmamak; bir işi değiştirmeden önce buraya bak.
> Eski bir işi değiştirmek/silmek gerekiyorsa ÖNCE YZLLM'e sor (kural, 2026-06-03).

## 2026-06-10

- **fix(orkestratör: "N. fazda kaldık" → resume, yeni-iterasyon DEĞİL):** Orkestratör yarım-kalan işi "yeni iterasyon (Faz 1)" diye ele alıp tamamlanmış Faz 1-9'u tekrar ediyordu. orchestrator-system.md'ye HARD RULE: "N. fazda kaldık / yarım kaldı, devam" + state mid-pipeline ise → `run_phase` target_phase=N…

- **fix(geri-alma veri kaybı yapmasın: faz geçince rollback kilitlenir):** Otomatik geri-alma, başka bir hatanın tükenmesinde önceki BAŞARILI bir fazı/düzeltmeyi geri alabiliyordu (iyi işi kaybetme).

- **feat(otomatik geri alma: Oto-cevap açık + çare kalmadıysa MyGort kendi geri alır):** `fix-snapshot.ts`: `restoreSnapshot` (git → restoreCheckpoint checkout+clean; copy → yedeği proje üstüne) + rollback-registry (`armRollback` ilk-kazanır = dizinin en temiz hali, `takeRollback`, `disarmRollback`). snapshotBeforeAutofix her…

- **feat(silme öncesi MUTLAKA yedek — codegen fazları da snapshot'lı):** Codegen ajanı dosya silebilir/üstüne yazabilir (supersession: eski sayfa/route'u kaldır).

- **feat(oto-cevap güvenli otonomi: snapshot + gate-integrity + darboğazda durmama):** Oto-cevap AÇIKKEN MyGort artık darboğazları otonom geçer, güvenlik ağıyla: (1) Snapshot her oto-düzeltmeden önce (`fix-snapshot.ts`): git varsa checkpoint; git YOKSA kaynak ağacı `~/.mygort/backups/<proje>-autofix-<ts>/`'a kopyalanır…

- **fix(otonomi = Oto-cevap opt-in: oto-davranışlar toggle'a bağlandı):** KRİTİK uyumsuzluk: faz-fail oto-çözüm (`failPhase`), Faz 0 D2 oto-seçim (`auto_selected_label`) ve gate-autofix Oto-cevap toggle'ına HİÇ bakmıyordu — toggle KAPALIYKEN bile otomatik kod değiştiriyorlardı ("otonomi tehlikesi"nin asıl…

- **fix(2 guardrail: gate-fail asla oto-yeni-iterasyon + MyGort kararını "kullanıcı istiyor" diye yazmaz):** (1) Pipeline-restart asla otomatik değil: Faz 0 oto-seçimi, planKind `full-stack`/`new-iteration` (tüm pipeline'ı yeniden başlatan) bir çözümü AUTO uygulamaz — bu büyük karar kullanıcıya askq ile sorulur (yanlışsa tüm ilerleme yok olur).

- **feat(KÖK FİX: ajanlara PROJE-GERÇEKLERİ ver — JS/TS körlüğü):** Vaka: Faz 11 `ts-prune` (TS-only) JS projesinde çöktü → hata-analizi ajanı (API tek-atış, bağlamsız) yalnız hata metnini görüp "tsconfig oluştur" dedi → full-stack → yeni iterasyon → "Kullanıcı tsconfig istiyor" diye FABRİKLEDİ.

- **fix(debug dönüş noktası: hata hangi fazda çıktıysa orada düzelt+doğrula — Faz 8'e geri dönme):** Kanıt: debug-fix routing plan_kind'a göre SABİT faza dönüyordu (backend-only → current_phase=7 → advanceToNextPhase(7) → TAMAMLANMIŞ Faz 8 yeniden koşar), hatanın çıktığı fazı (Faz 10) hiç dikkate almıyordu.

- **feat(Lint fazı kendi içinde düzeltir — debug'a kaçmaz):** Audit kanıtı: lint fazı reach edildi, `eslint --fix`'i koştu (scan→fix→rescan) ama `no-unused-vars`'ı ESLint otomatik SİLMEZ → faz fail → 1 satırlık iş debug→Faz 8 codegen döngüsüne gitti (orantısız + kullanıcı oradan çıkamadı).

- **fix(her faz-fail araştırılıp çözülür + MyGort kendi bozuk aracını proje hatası saymaz):** (A) `mechanical-runner.isMyGortToolBroken`: MyGort'in KENDİ node aracı (csp-check/headers-check) bundle'da kendi modülünü bulamayınca (module-not-found + yol app-bundle'ı işaret eder) → PROJE hatası DEĞİL → `skipped` + dürüst mesaj ("kendi…

- **fix(KÖR TEŞHİS kökü: dev-server çöküşünün GERÇEK hatasını yakala+göster):** Log analizi: dev server 3 denemede düşüyordu, ajan port/vite/node_modules PROJE fix'lerini DÖNGÜDE deniyordu — ama hiçbiri sonucu değiştirmiyordu (kök neden E2BIG spawn-ortamı).

- **fix(hata-analizi API modunda da çalışır — CLI-only gate kaldırıldı):** `analyzeAndAskError` artık backend-aware: orkestratör cli → `runClaudeCli` (Read/Grep/Bash ile araştırmalı, eskisi gibi); orkestratör api → Anthropic SDK TEK-ATIŞ triage (tool yok — hata mesajı + detail/stderr'den sınıflandır + çözüm öner).

- **fix(ayar değişikliği restart'sız aktif + görünür onay):** Backend (api/cli) zaten her save'de `runtime.config` reload edilip canlı okunuyordu; ama (1) config-türevi SINGLETON'lar (`setSandboxPolicy` + `setCacheTtl`) yalnız boot/open'da set ediliyordu → bu ayarlar gerçekten restart istiyordu.

- **feat(OTO-EFOR: efor seçimi iş-tipine göre otomatik):** `model-catalog.selectEffortForTask`: KALİTE-kritik (strong-tier: codegen/spec/design/review/debug) işler config eforunu AYNEN alır (varsayılan max — tam düşünme, DOKUNULMAZ); hafif/sık işler (orkestrasyon/niyet/doğrulama/…

- **feat(tasarım paneli çatışma çıtası yükseltildi):** `design-synthesizer.md`'ye CONFLICT BAR eklendi: yerleşik sektör-standardı cevabı olan / saf konvansiyon soruları (HTTP status semantiği, isimlendirme, dosya düzeni) ÇATIŞMA DEĞİL — sentezleyici kendisi karara bağlar + Decisions log'a…

- **fix(boot-resume: faz başa sarmasın + chat geçmişi geri gelsin):** İki kök neden: (1) Chat boş geliyordu — boot 48s/2000-event yüklüyor ama yoğun codegen oturumunda en yeni 2000 event'in ~hepsi claude_stream delta'sı → chat_message pencereye giremiyordu.

- **feat(faz-hatası OTO-ÇÖZÜM + E2BIG öz-iyileştirme):** Üç kök neden, üç düzeltme: (1) Faz-fail artık sormuyor — error-analysis JSON'una `best_index` eklendi; `analyzeAndAskError(autoResolve)` askq AÇMADAN en iyi çözümü döndürür, `failPhase` aynı routing'le (handleAskqAnswer → debug akışı → D2…

## 2026-06-09

- **feat(hata çözümü OTOMATİK — askq kaldırıldı):** v15.7'nin "auto-apply kaldırıldı, kullanıcı her zaman seçer" kararı YZLLM talimatıyla TERSİNE DÖNDÜ.

- **feat(agent-skills OTOMATİK kurulum + bağlama):** Eski karar ("auto-clone yok — supply-chain riski") YZLLM talimatıyla tersine döndü; risk PIN ile sınırlandı.

- **fix(çalışırken HER ZAMAN loading + ne yaptığı):** Önceden `emit("phase_running")` sticky banner'ı YALNIZ Faz 0 + DAST kullanıyordu → diğer fazlarda (tasarım paneli, müzakere, codegen, mekanik) hiç gösterge yoktu.

- **feat(API desteği TAMAMLANDI: model-discovery de backend-aware):** discovery artık cli → claude CLI WebSearch/WebFetch, api → Anthropic SDK + server-side web_search tool (`web_search_20250305`, name `web_search`, max_uses 5 — beta header GEREKMEZ; tool spec resmi Anthropic dökümanından doğrulandı, tahmin…

- **feat(onboarding git-intent: yabancı projede "neden/ne"):** `onboarding/project-map.ts` artık dep-map'e ek olarak `buildBackground`: README özeti (ilk 1200 char) + son 12 commit subject'i → "Proje arka planı" digesti.

- **feat(API desteği: parallel-codegen WORKER backend-aware):** worker (`module-parallel/worker.ts`) artık `runClaudeCli` (CLI-only) yerine `createCodegenBackend` kullanıyor → `backendForRole`'a göre CLI ya da SDK (API). tag "parallel-module" CLI_ELIGIBLE_TAGS'e eklendi (CLI'da CLI, API'de SDK). state…

- **feat(orkestratör kuralı: dev-ortam ayrımı + dil hattı):** `orchestrator-system.md`'ye eklendi: (1) ÜÇÜNCÜ kategori — DEV-ORTAM sorunu (port/server/install) kod bug'ı DEĞİL → `chat` ile çöz + pipeline'ı sürdür, full `debug_triage` YAPMA (o kodu teşhis eder); "kod mu, IDE mi, ortam mı?" diye analiz…

- **perf(model-discovery günlük cache):** Keşif her açılışta web-arama yapıp token yakıyordu.

- **feat(API desteği: decompose + review backend-aware):** `llm-reasoning.ts` `runReasoning` — backend-aware (api/cli) tek-atış reasoning (backendForRole → cli=runClaudeCli, api=Anthropic SDK; modelId dışarıdan = canlı-tier uyumlu).

- **fix(model keşfi: YENİ aile otomatik tier'lanıp KULLANILIR — manuel bırakma):** Önceki tutum yeni aileyi (Mythos vb.) "manuel" bırakıyordu → MyGort eski kalırdı.

- **fix(model keşfi: API yerine WEB ARAMA):** Models-API keşfi (API key gerektiriyordu → abonelik-only kullanıcıda çalışmıyordu) WEB-ARAMA keşfiyle DEĞİŞTİRİLDİ.

- **feat(model AUTO-KEŞİF: açılışta güncel modelleri çek + tier'la):** `model-catalog.ts` `setLiveTiersFromModels` — canlı model listesinden (Anthropic Models API, `listModels`, created_at-desc) her aileye EN YENİ sürümü tier'lar: opus→strong, sonnet→balanced, haiku→cheap.

- **feat(model "kaliteli hız" — Faz 0 debug + parallel-review de strong tier):** Faz 0 debug (kök-neden akıl yürütmesi, CLI+SDK+D1 yolları) + `module-parallel/review.ts` (birleşik çıktı incelemesi) artık `selectModelForTask` ile strong (opus) seçer; debug ayrıca chat'te gösterir.

- **fix(model-alaka "kaliteli hız" kesin tanım: kaliteyi düşüren hız YOK):** Kalite SABİT kısıt. TASK_RELEVANCE'tan `classification → cheap` (haiku) KALDIRILDI → artık HİÇBİR iş cheap(haiku)'ya düşmüyor (haiku sınıflandırma/çeviri kalitesini riske atar); en düşük tier = balanced (sonnet, tam-kalite + hızlı).

- **feat(model "kaliteli hız" — Faz 4 spec + Faz 8 codegen → strong tier):** Auto-override AÇIK + akıllı: KALİTE-kritik fazlar (spec her şeyi sürer, codegen kod üretir) selectModelForTask ile strong tier (opus) seçer + formatModelChoice ile chat'te gösterir.

- **feat(model-alaka listesi — katalog + iş→model seçimi):** `model-catalog.ts` — TÜM Claude modelleri (opus-4-8/4-7/4-6, sonnet-4-6, haiku-4-5) tier'lı HATASIZ katalog + `TASK_RELEVANCE` (iş→tier: classification/translation→fast-değil-balanced, orchestration/intent/ verification→balanced…

- **fix(Faz 5 dev-ortam ≠ proje: çalışan server'ı tanı):** Faz 5 eskiden HER ZAMAN yeni dev-server spawn ediyordu; dışarıdan çalışan server'ı (kullanıcı elle başlatmış, örn. başka portta) tanımıyordu → resume edilince boşuna yeniden deneyip fail ediyordu.

- **fix(Faz 4 DİL HATTI: kullanıcıya İngilizce sızıntı kapatıldı):** Ekran kanıtı: spec varsayımları kullanıcıya İNGİLİZCE gösteriliyordu (main spec EN üretir, çevrilmeden emit ediliyordu).

- **fix(UI: askq kartı kronolojik konumda — "yazım yukarı geliyordu"):** ChatPanel eskiden tüm mesajları sonra askq kartını render ediyordu → kart hep en altta sabit → askq pending iken composer'dan yazılan mesaj kartın ÜSTÜNDE kalıyordu.

- **fix(Faz 0 orkestratör hakimiyeti: debug iptali → kaldığı yerden DEVAM):** D2_WAITING "Vazgeç" eskiden sadece `pending_diagnostic`'i temizleyip `return` ediyordu → pipeline kaldığı fazda donuyor, orkestratör Faz 0'da takılı görünüyordu.

- **feat(orkestratör düşünme süreci görünür: `thinking` alanı):** `decide_action` şemasına `thinking` alanı eklendi — action'dan ÖNCE (chain-of-thought: önce adım-adım muhakeme, sonra karar → karar kalitesine de katkı).

- **feat(paralel titizlik açığı KAPATILDI: tam kalite pipeline + anlamsal review):** Çoklu Ajan Seçimi yolu artık erken `return` ETMİYOR → paralel sonucu `advanceToNextPhase(9)` ile Faz 10-17 tam kalite pipeline'ından geçiriyor (codegen'den sonra geldiği için ezmez, sadece doğrular…

- **feat(#3: paralel sonrası dinamik kısımlar bayatlamasın — "her zaman dinamik kal"):** ARAŞTIRMA: Çoklu Ajan Seçimi yolu erken `return` ettiği için pipeline-SONU tazeleme adımlarını (updateLivingDocs + proje-haritası + handoff + module-stock) ATLIYORDU → yaşayan dökümanlar/proje-haritası/devir bayatlıyordu.

- **perf(#2: kalite kapısı taramalarını paralelleştir — güvenli kısım):** `mechanical-runner` `extra_scans` döngüsü (Faz 13: semgrep/gitleaks/csp/headers vb.) seri `for...await`'ten `Promise.all`'a → BAĞIMSIZ + salt-okunur taramalar paralel = saf hız, çakışma yok (kod yazmazlar). abort'ta hiç başlatma…

- **feat(Çoklu Ajan Seçimi TAMAMLANDI — #1: paralel sonrası kalite kapıları + Settings toggle):** (a) `module-parallel/verify.ts` — `verifyBuild`: paralel build SONRASI stack profilinden build/lint/test/güvenlik koşar (komut yoksa skip), `formatVerifyResult` özet.

- **feat(ajan-içi TAM İZ — kör nokta kalmasın):** `agent-trace.ts` — kalıcı iz (`.mygort/traces/agents.jsonl`): `setAgentTraceRoot` (open_project'te set) + `traceAgentEvent` (O_APPEND, non-blocking) + `readAgentTrace`.

- **feat(ÇOKLU AJAN SEÇİMİ — paralel codegen develop akışına bağlandı):** Flag `multi_agent_selection` (config, varsayılan KAPALI → normal akış sıfır etkilenir).

- **feat(modül-paralel — decomposition + TÜM canlı zincir E2E GEÇTİ):** `module-parallel/ decompose.ts` — `proposeModules` (LLM işi ≥2 AYRIK modüle böler; planlayıcı promptu "kod yazma, SADECE JSON"; `allowedTools:[]`+`disallowedTools` ile kodlama moduna kaçışı engellenir) + `parseModulesResponse` (saf, +3…

- **test(modül-paralel codegen — GERÇEK 2-modül E2E GEÇTİ, no mock):** `orchestrator/scripts/e2e-parallel-codegen.mjs` — geçici git repo + 2 ayrık modül (greet/calc), GERÇEK `makeScopedCodegenWorker` (sonnet, abonelik) ile `runParallelModules`.

- **feat(#2 onboarding — yabancı koda hakimiyet, ilk artım):** MyGort kendi yaratmadığı/ilk gördüğü projeyi anlasın diye: `onboarding/project-map.ts` — `buildProjectMap` (mevcut `fix/dep-graph` reverse-import'undan en MERKEZİ modülleri çıkarır = "önce buraya bak, dokunursan etkisi geniş") +…

- **feat(Agent Teams görünürlüğü):** Mevcut `agent_event` + `AgentThinkingModal` altyapısı yalnız TEK orkestratör ajanını gösteriyordu; design-fanout'un 4 perspektifi (Mimari/UX/Güvenlik/Veri — asıl Agent Teams) hiç emit etmiyordu.

- **feat(modül-paralel codegen — K4 dispatch motoru):** `module-parallel/dispatch.ts` `runParallelModules`: gate(K1) → her modül izole worktree(K2) → worker'lar PARALEL(`Promise.allSettled`) → hepsi başarılıysa disjoint değişiklikleri ana ağaca SERİ entegre (`integrateWorktrees`: kapsam-dışı +…

- **feat(modül-paralel codegen — K1 güvenlik kapısı + K2 worktree izolasyon):** Plan: additive + gated + fail-closed (mevcut SERİ codegen DEĞİŞMEZ).

## 2026-06-08

- **feat(WTF/gotcha kaydı — Cichra karar-yakalamanın 4. biçimi):** "Bu tuhaf şey bilerek böyle, dokunma" tuzak notları.

- **feat(#3 bağımlılık etki-alanı → fix codegen'i):** Faz 0 D1'in ZATEN hesapladığı deterministik bağımlılık blast-radius'unu (`state.pending_diagnostic.affected`) fix payload'ına ekler → Faz 8 codegen AI "bu fix şu dosyaları etkiler"i grep'le yeniden keşfetmeden görür (token tasarrufu +…

- **fix(2 olmazsa-olmaz kusur — aktif "must-have" taramasından):** 3-ajan salt-okunur tarama (sessiz-başarısızlık / yarım-bağlı / yeni-eklentiler) + süzgeç → 2 GERÇEK bulgu (kalan ~15 aday enhancement/test-açığı/kasıtlı-tasarım diye ATLANDI, ilkeyi çiğnememek için).

- **fix(noteCliRateLimitError'ı BAĞLA — yarım-bağlı güvenilirlik yolu):** `noteCliRateLimitError` tanımlıydı ama HİÇ çağrılmıyordu (ts-prune "ölü" sandı — aslında bağlanmamış).

- **feat(#1 varsayım görünürlüğü — Faz 4 spec) [Gemini-vizyon tartışması → "alan aç, gör + itiraz et"]:** Yapay zekânın kullanıcının AÇIKÇA demediği ama spec'in dayandığı varsayımları görünür kılar — KAPI DEĞİL (tek tek onaylatmaz, AI'a alan açık kalır; kullanıcı yanlış görürse itiraz eder). write_spec'e opsiyonel…

- **test(klasör-guard kararını ağ kapsamına al — "test'i test et" deneyinin sonucu):** check'in gerçek sınırını ampirik gösterdik (test edilen mantığı yakalar, test edilmeyen yolu kaçırır).

- **fix(macOS izin pencereleri — KAYNAĞINDA kes: sandbox-exec klasör-guard):** Env bayrakları (DISABLE_ATTACHMENTS vb.) claude'un başlangıç klasör-taramasını (Downloads/Documents/ Desktop/Music/Pictures/Movies) DURDURMUYORDU — bunu kapatan bir bayrak YOK.

- **fix(macOS izin — "diğer uygulamaların verisi" + bunun gibi hepsi):** Klasör-guard deny-listesi genişletildi: kişisel klasörlere ek olarak `~/Library/{Containers, Group Containers, Application Support, Mail, Calendars, Mobile Documents}` (kTCCServiceSystemPolicyAppData "diğer uygulama verisi" + Mail/Takvim/…

- **fix(macOS izin — framework-tabanlı TCC: Apple Music/Media + Photos):** Dosya-deny bunları kesemiyordu (kTCCServiceMediaLibrary + kTCCServicePhotos = framework çağrısı, dosya değil).

## 2026-06-07

- **feat(keystone ① — AC→test izlenebilirliği: çalıştırılabilir doğrulama-sözleşmesi) [4-talk birleşimi raporu]:** Cichra ("çalıştırılabilir şartname") + Missions ("validation-contract-önce-kod") birleşiminin MyGort'deki somut karşılığı.

- **feat(③ handoff consumer — devir döngüsünü kapat):** ③'ün yazma-tarafı vardı (handoffs.jsonl); şimdi OKUMA/tüketme: `readHandoffs` (audit.ts) + orkestratör recall (context-builder.ts) son 6 faz devrini system-prompt'a enjekte ediyor ("### Recent phase handoffs").

- **feat(② validator-katmanı framing + ③ structured handoff — Luke/Missions):** ② Orchestrator-system.md §14'e "doğrulama katmanı" notu: 3 bağımsız adversarial validator (pre-commit-lens= kör-nokta, harness-verdict=scrutiny, verify-feature=user-testing/canlı-davranış) tek disiplin altında; özellik milestone'u bitince…

- **feat(keystone ① ENFORCEMENT — Michal "ölçemiyorsan zorlayamazsın"):** Faz 8 gate artık KOŞULLU zorluyor: worker testleri AC-id ile etiketliyorsa (`acCov.tagged`) VE kapsanmayan AC varsa → gate GEÇMEZ (fail-reason'da testsiz AC'ler + nasıl etiketleneceği).

- **feat(pre-hoc bağımsız kör-nokta merceği — algoritmanın kalıcı parçası):** Felsefe: odak = çevreyi bilinçsizce paranteze almak (kör nokta).

- **fix(kod-analiz B7 — ölü kod: duplicate run_phase case) [audit]:** `executeAgentDecision` switch'inde `case "run_phase"` İKİ kez vardı; JS ilk eşleşeni (emitPhaseRunAskq) çalıştırdığından ikinci dal (pendingAgentDecision onayı) ÖLÜ koddu + yorum tersini iddia ediyordu.

- **fix(kod-analiz B6 — IPC race-guard + Faz 0 D1 parite) [audit]:** (1) IPC dispatch race (kontrol kaybının #1 yapısal kaynağı): `app.ts rl.on("line")` dispatch'i await etmiyordu → kullanıcı faz koşarken ikinci mesaj yazınca İKİ `handleUserMessage` aynı `runtime.state`/ `runtime.controller`'ı eşzamanlı…

- **fix(kod-analiz B5 — config kalıcılık merge + list_models stuck-loading) [audit]:** (1) `persistApiKeys` + `persistSelectedModels` artık alan-bazlı MERGE (`mergeDefinedFields`): eskiden tam-üzerine-yazma + UI payload relevance/orchestrator/subagent_models taşımadığından bu key/model'ler sessizce SİLİNİP main'e düşüyordu…

- **fix(kod-analiz B4 — spawn-env + argv disiplini) [audit]:** (1) orchestrator-agent Grep/Bash `execAsync` çağrıları `process.env`'i filtrelemeden miras alıyordu → child ANTHROPIC_API_KEY/AWS/GH_TOKEN görüyordu (tek savunma `validateBashCommand` allowlist'i).

- **fix(kod-analiz B3 — false-pass / "yeşil ama atlanmış" deliklerini kapat) [audit]:** (1) harness-verdict false-green: `isSecuritySkip` sabit isim-listesi (csp/secret-scan/semgrep) `security-headers`/`data-sanitization`/`web-security` skip'lerini KAÇIRIYORDU → güvenlik fazı atlansa bile PASS verilebiliyordu.

- **fix(kod-analiz B2 — SDK timeout regresyon sınıfını kapat) [audit]:** list_models'ı vuran SDK 0.102 kısa-default-timeout yalnız `models.ts`'te yamanmıştı; `runTurn` (codegen/ orchestrator/relevance/project-type'ın hepsi), `translator`, `conversation-context` hâlâ açıktı.

- **fix(kod-analiz B1 — yaşam-döngüsü kilidi + orphan) [18-ajan audit, KOD-ANALIZ-RAPORU.md]:** Kontrol kaybı hissinin #1 yapısal kaynağı.

- **fix(macOS izin pencerelerinin ASIL kaynağı: `claude update` claudeSpawnEnv'i baypas ediyordu):** YZLLM'in içgörüsü doğru çıktı: claude'u terminalde çalıştırınca izin çıkmıyor ama MyGort'de çıkıyordu → kaynak FAZ-1 claude'u değil. claude-updater.ts:67 startup'ta `spawn(claudeBin, ["update"])`'i `env: claudeSpawnEnv()` OLMADAN…

- **fix(macOS izin pencereleri 2: klasör taramasını da kapat — DISABLE_ATTACHMENTS):** AUTO_CONNECT_IDE=0 IDE/tarayıcı taramasını kestiyse de "Belgeler/İndirilenler" izinleri sürdü — ayrı yol: claude'un `KR7` fonksiyonu `{HOME/Desktop/Documents/Downloads}` haritasını kurup dosya-ekleme (attachment) özelliği için dokunuyor…

- **fix(macOS izin pencerelerinin GERÇEK kaynağı: claude IDE oto-bağlanma taraması):** Whack-a-mole çözüldü: claude binary'sinde ComputerUseSwift + IDE oto-bağlanma var — `InstalledApps` (kurulu uygulama enum → "Apple Music"), Chrome/Brave/Edge `DevToolsActivePort`, DESKTOP/DOCUMENTS/DOWNLOADS tarıyor → macOS her korumalı…

- **fix(görünür hataları temizle: graceful degradation + A2 geri-al):** Kullanıcı Cmd+Q ile tam yeniden başlattı → relevance fix aktif ama hata sürüyor → deployed-bağlamda claude-CLI çağrısının kendisi düşüyor (exit=1 / parse-edilemez; harness'te üretilemedi).

- **fix(list_models "Request timed out" — SDK 0.102 timeout regresyonu):** SDK yükseltmesinden (0.40→0.102) sonra startup'ta `list_models failed: Request timed out` çıkıyordu (`client.models.list()` geçici API/ağ yavaşlığında 0.102'nin daha kısa varsayılan timeout'uyla patlıyordu; 0.40 toleranslıydı).

- **fix(relevance CLI prompt-çelişkisi → "no valid relevance_scores block"):** Abonelik/CLI modunda relevance classifier hata veriyordu (trace.log: `cli classifier: no valid relevance_scores block`).

- **fix(macOS "başka uygulama verisi" izin penceresi):** macOS TCC prompt'u "MyGort Studio diğer uygulamalardaki verilere erişmek istiyor" çıkıyordu.

- **fix(rate-limit yanlış-pozitif: "allowed_warning" ≠ bloklu):** Kullanıcıda "🔁 abonelik limiti doldu (seven_day) → API'ye geçildi" + ardından "relevance scoring failed" çıkıyordu AMA limit dolu değildi.

- **security(least-privilege: yalnız gerekli Tauri izinleri):** `src-tauri/capabilities/default.json` plugin izinleri `:default` setlerinden frontend'in GERÇEKTEN çağırdığı alt-izinlere daraltıldı (kaynak doğrulandı): `dialog:default`→`dialog:allow-open` (yalnız Splash dosya seçici)…

- **style(orkestratör çıktısı: cümleler arası boş satır):** orchestrator-system.md "## 12. Tone" bölümüne "Sentence spacing" alt-kuralı eklendi — orkestratör ajanı `reason` (chat) çıktısında birden çok cümle yazınca her cümleyi 1 boş satırla ayırır (chat panelinde ayrı paragraf → okunaklı).

- **fix(API effort) + feat(maliyet toplama, 1h cache) [F1/F2/F3; Claude Code geçmiş-taramasından, plan onaylı]:** Geçmiş-tarama workflow'undan (350 özellik) seçilen 3 özellik; F4 (hooks/auto-mode) ertelendi.

## 2026-06-06

- **feat(Faz 0 Bash-inceleme: kanıta-dayalı hipotezler) [WS2; ultracode-3, minimal varyant A]:** `agent_teams_optin` açık + main backend CLI/abonelik iken, Faz 0 D1'den ÖNCE çok-perspektifli kök-neden İNCELEMESİ koşar — yeni `hypothesis-investigation.ts` `runHypothesisInvestigations`: 3 mercek (state-data/async-timing/integration…

- **feat(spec gate: ui_complexity tier) [WS3; ultracode-3]:** Faz 2 sınıflandırıcısı artık projeyi UI karmaşıklığına göre de etiketler (`simple`/`moderate`/`complex`) — `has_database` desenini birebir izler: TOOL_DEF.input_schema'ya `ui_complexity` enum (required'a EKLENMEDİ = geriye-uyumlu) +…

- **fix(agent-sandbox denyRead dir-only + brace-trap belgele) [WS1; ampirik /tmp testleri]:** macOS'ta `buildAgentSandboxSettings` denyRead'i dir-only yapar — Seatbelt subpath semantiği bir dizini reddederken içeriğini de reddeder (V3: dir-only "secret" → "secret/data.txt" engellendi), `/` REDUNDANT → atlamak profili ~2x küçültür.

- **feat(claude oto-güncelleme):** MyGort açılışında (App.start) claude CLI'yı arka planda otomatik günceller — yeni `claude-updater.ts` (`autoUpdateClaude`): non-blocking (boot'u geciktirmez), feature flag `features.auto_update_claude` (default AÇIK), test/CI/harness'ta…

- **feat(orkestratör yetenek farkındalığı):** orchestrator-system.md'ye "Multi-agent capabilities (v15.13)" bölümü — design panel (Faz 5 fan-out), Agent Teams çatışma-müzakeresi, auto-model tier'ları; Claude Code Workflow/Teams/ultracode eşlemesi.

- **feat(Faz 0 debug hipotez fan-out) [competing-hypotheses]:** `agent_teams_optin` açıkken Faz 0 D1 araştırmasından ÖNCE 3 mercekten (state-data / async-timing / integration-contract) PARALEL kök-neden hipotezi üretilir (MyGort-native saf-akıl-yürütme, toplanan deterministik kanıt üzerine — Bash YOK…

## 2026-06-05

- **feat(Faz 5 tasarım paneli) [Workflow/Agent Teams entegrasyonu — Faz A]:** Çok-perspektifli DETERMİNİSTİK tasarım fan-out'u.

- **feat(Faz 5 Layer B) [Agent Teams çatışma-müzakeresi]:** Faz A synthesizer'ının döndürdüğü `conflicts[]` + `agent_teams_optin` (default false) açıksa: abonelik (CLI) modunda GERÇEK Agent Teams (env `CLAUDE_CODE_WORKFLOWS=1` + `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, cli-run yeni `extraEnv` ile…

- **feat(auto-model) [yapılacak işe göre model + auto-agent — YZLLM isteği]:** Fan-out alt-ajan modelleri artık OTOMATİK iş-seviyesine göre: config `model_tiers` (strong/balanced/cheap — TAM model id, kullanıcı Settings'te seçer → hardcoded SÜRÜM yok) + MyGort rolleri tier'a dağıtır…

- **feat(Settings UI) [çok-ajanlı tasarım kontrolleri]:** Modeller sekmesine "Çok-ajanlı tasarım (deneysel)" bölümü — `design_workflow` seçici (off/create-only/always) + `agent_teams_optin` toggle + iş-seviyesi model katmanı (strong/balanced/cheap) seçicileri.

## 2026-06-04

- **fix(dev-server) [E2E-bulgusu]:** Port false-match — Faz 5 dev-server tespiti, beklenen portta (5173) yanıt veren BAŞKA bir app'i (kullanıcının adminpanel'i 5173'ü tutuyordu) kendi sunucusu sanıp "✅ dev server hazır, tarayıcı açılıyor" diyordu → tarayıcı + Faz 16 e2e…

- **fix(API-yolu paritesi) [E2E API-trace bulguları]:** API-backend kod-yolu çift-doğrulama workflow'u (wf_9a83bb03) gerçek bulguları (dedup "HIGH" YANLIŞ POZİTİF çıktı — ölü kod): (1) verify-feature codegen `failed`/`aborted` outcome'unu yutup "özellik bulunamadı" diyordu → artık "codegen…

- **fix(abonelik-paritesi):** Saf-abonelik (tüm roller CLI) modunda relevance (recall sıralaması) + konuşma-özeti ARTIK atlanmıyor — proje-tipindeki (v15.10 `classifyViaCli`) kanıtlı text-JSON CLI desenine taşındı. — haklı: bu yarım kalmış migrasyondu (forced-tool…

- **feat(WP4) [DAST]:** Composer'da 🛡️ Güvenlik Taraması butonu — çalışan localhost uygulamasına onay-gated aktif DAST (nuclei).

- **feat(WP3) [kalite-boyutları]:** a11y + i18n + contract + resilience (design+adversaryal workflow, wf_b73b3b8f). 5-ajanlı inceleme her boyutu süzdü; memory kurallarıyla (yokluk-tespiti=FP tuzağı, minimal-dep, duplikasyon-yok) uyumlu net karar:

- **feat(WP2) [observability]:** Üretilen uygulamaya gözlemlenebilirlik — codegen guidance (design+adversaryal workflow, wf_7eee4df7).

- **fix(WP1) [katman-denetimi]:** Tüm katmanların gerçekten kaliteli çalıştığını doğrulama programı (). 5-ajanlı adversaryal denetim 6 GERÇEK bug buldu (kanıtlı) → hepsi düzeltildi + regresyon testi + `npm run check` yeşil (858 test):

- **feat(security) [tamamlık-2]:** Kalan dedicated güvenlik kontrolleri ().

- **feat(security) [tamamlık]:** Faz 13'e iki adanmış kontrol — security-headers + veri-güvenliği sanitizer (YZLLM talebi).

- **feat(token-timeline) [program 8/8]:** Faz-bazında token harcaması zaman çizelgesi UI paneli.

- **feat(orchestrator/proaktif-risk) [doğru-karar B]:** Orkestratör artık interaktif + proaktif — riski sessizce tahmin etmek yerine kullanıcıya SOMUT seçeneklerle sorar (; yalnız sürekli orkestratör-içi, sabit faz-kapısı yok).

- **feat(orchestrator/recall) [doğru-karar A]:** Orkestratör karar anında "doğru geri-çağırma" güçlendirildi (doğru karar = depolama + doğru geri-çağırma + iyi muhakeme).

- **feat(ultracode) [program 7/8]:** ultracode artık İKİ MODDA uygulanıyor. CLI tarafı zaten alıyordu (`cli-run`/`cli-session`: `effort==="ultracode"` → `--settings {ultracode}`).

- **feat(prototype-cache) [program 4/8]:** Stack başına golden scaffold cache (`~/.mygort/prototypes/<stack>/`) — "sağlam + hızlı başlangıç".

- **feat(security-baseline/Unit 3) [program 3/8 — item 3 TAMAM]:** secret-scan + runner robustness. gitleaks YERİNE semgrep `p/secrets` (4. semgrep extra_scan) — gitleaks'in sürüm/komut (`dir` vs deprecated `detect`)/scope kırılganlığı yok; mevcut semgrep mimarisine birebir oturur (registry config, path…

- **feat(security-baseline/Unit 2) [program 3/8]:** Faz 13 (Güvenlik) artık BLOCKING — "TAMAMLANDI deme" (YZLLM kararı; MEDIUM dahil bloklar).

- **feat(security-baseline/Unit 1) [program 3/8]:** Faz 13'e CSP değerlendirme eklendi — Google `csp_evaluator` lib'i (Chrome "CSP Evaluator" extension'ının headless/otomatik karşılığı).

- **feat(error-analysis/F1) [program 2/8]:** Bir faz HATA verince MyGort artık sessiz kalmıyor: orkestratör rolüyle (ana ajan değil) tek-atışlık LLM analizi yapıp karar askq'ı açıyor + (F5'in mevcut askq yolundan) OS bildirimi gidiyor; FINAL kararı kullanıcı veriyor.

- **feat(headless-harness) [program 1/8]:** Tam pipeline'ı GUI'siz, terminalden koşup dürüst verdict üreten harness — kanıt katmanı.

- **feat(auto-answer) [saha-3/5]:** Composer'da "Orkestrator" yanına "Oto-cevap" checkbox'ı.

- **feat(os-notification) [saha-5/5]:** Kullanıcı aksiyonu beklenirken (askq) OS bildirimi.

- **feat(living-docs) [saha-2/5]:** `.mygort/features.md` + `user-guide.md` artık ORKESTRATÖR rolü yazar (ana ajana/codegen'e GİTMEZ — kullanıcı kuralı).

## 2026-06-03

- **22:06 fix(robustness):** Pipeline ARTIK ajan text-JSON bozukluğunda TAKILMIYOR (kullanıcı şartı: "hiçbir yerde takılmamalı; her özellik işini iyi yapmalı").

- **21:38 fix(main-agent-english):** Ana ajan ARTIK kesin İngilizce konuşur (kullanıcı şartı; ekran: CLAUDE CODE paneli Faz 2'de Türkçe üretmişti).

- **20:46 feat(auto-mode-symmetric):** Auto Mode artık SİMETRİK çift-yön, 3 rol de.

- **20:13 feat(auto-mode-seamless):** Auto Mode'a FAZ-İÇİ kesintisiz retry (YZLLM onayı: "Evet, kesintisiz yap").

- **19:36 feat(auto-mode):** Rol başına backend'e 3. seçenek "auto" (Auto Mode) — CLI (Claude Code aboneliği) ile başlar; abonelik usage-limit'i dolunca otomatik API'ye geçer, limit açılınca CLI'ye döner.

- **18:22 feat(phase-9-tech-debt):** Faz 9 (Risk Review) artık TEKNİK BORÇ kontrolü de yapar (kullanıcı: "Faz 9'da teknik borç kontrolü de yapsın" + "sadece o iterasyondaki iş için").

- **17:40 chore(scope):** Windows KAPSAM DIŞI bırakıldı (kullanıcı kararı: "sadece linux ve mac").

- **17:20 feat(agent-sandbox-xplatform):** Sandbox ÇAPRAZ-PLATFORM yapıldı (kural: "her zaman çapraz-platform"; 16:35 macOS-only halini Linux/Windows'a genişletti).

- **16:35 feat(agent-sandbox):** GÜVENLİK — spawn edilen `claude` ajan alt-süreçleri artık YALNIZ açık proje klasörü + alt klasörlerine erişir, OS-zorlamalı (macOS Seatbelt).

- **15:32 fix(main-agent-language):** Main ajan GENEL kuralla yalnız İngilizce yazar — ortak `MAIN_AGENT_LANGUAGE_RULE` (yeni `agent-language.ts`) tüm main-ajan backend factory'lerine (qa-askq / production-schema / codegen, CLI+SDK) + Faz 0'a enjekte edildi.

- **14:50 `98eb69e` feat(living-docs):** Yaşayan özellik dökümantasyonu (`.mygort/features.md`) + UI kullanma kılavuzu (`.mygort/user-guide.md`).

- **12:32 `e3b8882` fix(runtime-watcher):** infra/başlangıç hataları (EADDRINUSE/ECONNREFUSED/ ENOENT/EACCES/EPERM) artık chat'e basılmıyor (ortam sorunu, app bug'ı değil). errors.db + event korunur.

- **12:07 `609a28b` fix:** CLI/abonelik saha-doğrulamasından çıkan 10 düzeltme — CLI streaming (observer/onText/idle-timeout/token_usage + --include-partial-messages), stack stale-detection re-detect, project_type abonelik text-JSON sınıflandırma, fix-safety tüm kod…

## 2026-06-02

- **17:19 `7cc66c1` fix(cli):** codegen `--max-budget-usd` cap'i kaldırıldı (gerekli codegen'i kesiyordu).

- **16:34 `23d1ffe` fix(cli):** QA-askq terminal blok zorunlu-alan doğrulaması + nudge (Faz 2 contract bug).

- **14:23–14:07 `4a82db3` `32f430e` `2a19d4e` feat(scope):** scoped mekanik gate'ler — pipeline akışına bağlama + mod ayrımı/skip, scope-aware komut + profil şablonları, değişen-kapsam altyapısı (git diff + blast-radius).

- **12:52–11:01 fix/dev olgunlaşması (D1-D6):** Faz 8 repro-first gate + checkpoint + regresyonda rollback; git checkpoint/rollback; incremental spec (eski spec.md korunur); D2 blast-radius + dokunuş haritası; çok-dilli reverse-import bağımlılık grafiği; Faz 8 bütünlük çapası…

- **09:48 `1cbb672` fix(updater):** paketli app'te orchestrator değişikliği de "full" güncelleme tetikler.

## 2026-06-01

- **23:53 `499075a` refactor:** ölü chat/question handler + legacy router.ts kaldırıldı.

- **22:46 `0b13e57` fix(cli):** codegen'den `--bare` kaldırıldı (abonelik OAuth/keychain'i kırıyordu).

- **22:30 `0515aa1` fix(cli):** production-schema CLI talimatı sıkılaştırıldı.

## Kalıcı mimari kurallar (bozma!)
- **Ana ajan Türkçe bilmemeli:** Claude Code panelindeki main-ajan output'u EN; brief.md EN; yalnız orkestratörün `reason`/`message_to_user` + askq UI gösterimi TR (çevirmen çevirir).

- **CLI seçiliyken sessiz API fallback yok** (görünür hata + dur).

- **Ajan dosya hapsi:** spawn edilen `claude` YALNIZ proje + alt klasörlerine erişir (`--settings` sandbox, OS-zorlamalı).

- **Çapraz-platform = macOS + Linux** (Windows KAPSAM DIŞI): her özellik baştan mac ve Linux düşünülür; macOS-only yazıp Linux'u "sonraki faza" erteleme.

- **Her anlamlı değişiklikten sonra `npm run check` yeşil olmalı** (proje gate'i).

- **Tamamlanan + check-yeşil işi sormadan commit + main'e push.**
