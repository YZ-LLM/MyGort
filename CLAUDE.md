# MyGort Studio — proje talimatları

## Değişmez katı kurallar (her zaman sağlam ilerle)

Bu kurallar her oturumda, her işte geçerlidir — koddan ve aşağıdaki gate'ten önce gelir.
Yeni bir katı kural konuşulduğunda buraya ekle (tek doğruluk kaynağı budur).

1. **Stack-bağımsızlık.** Güvenlik taraması butonu dahil MyGort'deki HER süreç stack-bağımsızdır.
   Stack'e bağlı her komut (lint/test/build/security/perf/e2e) [stack profilinden](assets/profiles/)
   okunur; `npm`/`Next.js`/tek bir framework hiçbir yere hardcode EDİLMEZ. Framework-spesifik
   mantık (örn. dosya→route eşlemesi) agnostik olmalı VEYA güvenli fallback'e düşmeli (kuşkuda full).
2. **Kalite sabit kısıt; yarım iş yok.** Hız yalnız kaliteyi DÜŞÜRMEYEN yerde. Bir işi ya tam bitir
   ya da temiz bir sınırda durup durumu dürüstçe söyle — yarım/half-finished bırakma.
3. **Doğrula sonra iddia et.** "Çalışıyor / bitti / temiz" demeden ÖNCE kanıtla (ilgili kod-yolunu
   gez, testi/komutu koş). Araç çıktısını, kendi varsayımını, hatta kullanıcı çerçevesini kendi
   kanıtınla doğrula.
4. **Sessiz fallback yok.** Hiçbir şey sessizce bozulmasın/atlanmasın → görünür hata + dur.
   Güvenlik aracı eksikse atlamak YOK: ya kur ya görünür hata ver.
5. **MyGort-kodu vs proje-spesifik.** MyGort'in tekrar-takıldığı / loop / yanlış-teşhis = MyGort kodunda
   BEN çözerim; proje-spesifik sorun = MyGort'in runtime işi. İkisini karıştırma.
   **Hedef projeye YALNIZ MyGort dokunur; BEN yalnız MyGort koduna dokunurum.** Kullanıcının hedef projelerine
   (cave, cave5, arcelik… — MyGort'in geliştirdiği/koştuğu projeler) BEN müdahale ETMEM: onları çalıştırmam,
   komut koşmam, dosyalarını değiştirmem, `node_modules`/deps'lerini elle kurup incelemem. Bir MyGort bug'ını
   teşhis ederken hedef projeyi BEN koşup gözlemlemem — MyGort'in KENDİ yakaladığı kanıttan (audit/log/
   `attempt.output`/`.mygort/`) muhakeme ederim; eksik bilgi varsa MyGort'i o bilgiyi YAKALAYACAK/YÜZEYE
   ÇIKARACAK şekilde düzeltirim. "Projeyi çalıştırmak/incelemek üzereyim" = SERT DUR noktası → dur, yeniden
   yönlen. Fix'lerimi hedef projeye karşı DEĞİL, birim testleriyle (tmpdir/mock) doğrularım. (Ben MyGort
   kaynağını geliştiririm; projeyle etkileşim MyGort'in runtime işidir.)
6. **Kapının yakaladığına karar verme.** Daha önce bir kapının yakaladığı şey için ayrıca karar ya da kural yazma; kapı onu yine yakalar.
7. **Çapraz-platform = macOS + Linux.** Windows kapsam dışı; araç eksikse görünür + fail-closed.
8. **Faz 5 sonrası uygulama AÇILIR.** UI kurulduktan sonra MyGort uygulamayı ÇALIŞTIRIR (dev server +
   tarayıcı) — inceleme/kullanıcı için ayakta olmalı; sessizce geçmez.
9. **Faz 6 HER ZAMAN kullanıcıdan inceleme ister.** UI'lı projede
   (skip_ui_phases=false) Faz 6 ASLA atlanmaz/oto-geçilmez; uygulamayı açıp kullanıcı UI'yi inceleyip
   karar verene kadar park eder (kullanıcı sürer; spec-keyword heuristiğiyle skip YASAK).
10. **README güncel kalsın.** Kullanıcıya görünür bir özellik/davranış değiştiğinde README'yi AYNI
    değişiklikte güncelle ve push'la — README hiçbir zaman bayat kalmasın (özellikler tek bakışta doğru
    görünsün). Saf-iç fix'te (test/CI/refactor) README değişmez ama her seferinde "değişti mi?" diye bak.
    Belgeler yalnız README'dedir (`docs/` 2026-12-20'de kaldırıldı). README iki dosyadır: `README.md` (İngilizce, varsayılan) ve `README.tr.md` (Türkçe).
    İkisi AYNI değişiklikte, aynı bölüm yapısıyla birlikte güncellenir; biri güncellenip öteki bırakılamaz.
11. *(Kaldırıldı 2026-12-20: cevap uzunluğu `~/.claude/CLAUDE.md`'deki kurallarla yönetilir.)*
12. *(Kaldırıldı 2026-12-20: mahkeme MyGort'in eski iç mekanizmasıydı, geliştirme kuralı değil. Numara
    sabit kalsın diye yer tutucu; öteki kuralların numarası değişmez.)*
13. *(Kaldırıldı 2026-12-20: 5. kurala birleştirildi.)*
14. **Davranış regresyonu kontrolü — kullanıcı bundan nefret ediyor (2026-07-17).** Her değişiklikten
    sonra ÖNCEKİ davranışların korunduğunu AÇIKÇA kontrol et: kaldırdığın/yeniden yazdığın her dalın eski
    davranışını listele ve "yeni akışta bu durumda ne oluyor?" sorusuna KANITLA cevap ver; bir davranışı
    bilerek değiştiriyorsan yerine geçen mekanizmayı AYNI işte kur (boş bırakma).
    Canlı ders: z.ai söküldü, üçüncü halkanın örttüğü "iki kanal da
    kapalı" durumuna otomatik devam konmadı → MyGort 2 saat dondu.
15. **Mechanism freeze (2026-11-26, consultant review of MyGort's breadth).** When working on MyGort's own source,
    do NOT add a new mechanism — a new LLM reviewer / judge / inspector role, a new memory or learning store, a
    new gate type, a second implementation of something that already exists on the other backend, or a new stack
    profile — unless the developer asks for that specific mechanism in the current conversation. When a problem
    shows up in MyGort, first fix or tighten an EXISTING deterministic gate (exit code, file state, a pure check);
    prefer deleting or merging over adding. A change to MyGort's source that still needs a new module must state
    in its CHANGELOG entry which existing module it replaces, or why no existing module can carry it.
    <!-- loc: TR: Mekanizma dondurması. MyGort'in kendi kaynağında çalışırken yeni mekanizma (yeni model tabanlı denetçi, yeni hafıza ya da öğrenme deposu, yeni kapı türü, öteki arka uçta zaten var olanın ikinci uygulaması, yeni stack profili) EKLEME; geliştirici o mekanizmayı o konuşmada açıkça isterse ekle. MyGort'de bir sorun çıkınca önce VAR OLAN kesin kapıyı düzelt ya da sıkılaştır; eklemek yerine silmeyi ve birleştirmeyi seç. Yine de yeni modül gerekiyorsa CHANGELOG girdisinde hangi modülün yerine geçtiğini ya da neden var olanın taşıyamadığını yaz. -->

16. **Her `.md` dosyasının yanında `.html` kopyası durur (2026-12-21, kullanıcı kararı).** Markdown dosyaları kaynaktır ve
    silinmez; HTML kopyası `node scripts/md2html.mjs` ile üretilir (kartlı, kapalı gelen açılır kapanır konular, grafikler).
    Herhangi bir `.md` değiştiğinde (ya da eklenip silindiğinde) AYNI değişiklikte betiği koş ve değişen `.html` dosyalarını da
    commit'le; HTML'e elle dokunma. Betik kökteki `md.html` dizin sayfasını da (bütün HTML kopyalarına bağlantılar) her koşuda baştan
    üretir; tek dosya modunda da. Betik belirlidir (zaman damgası yok): md değişmediyse HTML de değişmez. Tek dosya için `node scripts/md2html.mjs <dosya.md>`.
    <!-- loc: TR: Her md'nin yanında html kopyası durur; md kaynaktır. md değişince aynı değişiklikte betiği koş, html'i de commit'le. -->

## Geliştirme sonrası gate (DEĞİŞMEZ KURAL)

Bu projede her anlamlı kod/davranış değişikliğinden sonra **`npm run check`** koş.
Tek doğruluk kaynağı [scripts/check.sh](scripts/check.sh): build + test + frontend
typecheck + sızıntı + eski-iddia taraması.

- Gerçek zorlayıcı **CI**'dır ([.github/workflows/check.yml](.github/workflows/check.yml)) —
  her push'ta sunucuda koşulsuz çalışır; ben (AI) onu çağırmayı atlasam bile devreye girer.
- Yine de **push'tan önce yerelde `npm run check` koş** ki kırmızıyı CI'dan önce gör.
- **Yerel-yeşil ≠ CI-yeşil.** Bir fix'i "düzeldi/çözüldü" diye iddia etmeden ÖNCE CI'nın GERÇEKTEN
  yeşile döndüğünü gör (gerçek ortam = hâkim). Yerel hızlı/çekirdek-sayısı/stray-server gibi farklar
  CI'da bambaşka davranabilir (bu oturum: 4 "kök" hipotezi yerelde geçip CI'da çürüdü). Kanıtlanmamış
  teşhisi "GERÇEK kök" diye commit'leme; "hipotez — CI doğrulaması bekliyor" de.
- Otomatize edilemeyen tek iş: **zihinsel kod-yolu gezintisi** — değişen path'leri elle
  gez, kullanıcıdan önce bug'ı yakala.

Yeni bir kontrol gerekiyorsa prose listeye değil, `scripts/check.sh`'e ekle.
