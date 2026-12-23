# prototypes/ — depoyla gelen hazır projeler (git'te, public)

MyGort'ün taze kurulumda yanında gelen hazır projeleri. MyGort buraya YAZMAZ: biten koşuları yalnız kullanıcının
bilgisayarına, `~/.mygort/prototypes/` klasörüne kaydeder ve yeni projede ikisine de bakar (aynı adlıda yerel olan kazanır).
Ne kaydedildiği koşunun sonucuna göre değişir:

- **Tam yeşil koşu** (tüm gate'ler PASS): projenin **TAMAMI** kaydedilir — feature/business
  kodu DAHİL (`app/`, `components/`, `lib/`, `backend/`, testler). Meta'da `full: true`.
- **Tamamlanmış ama yeşil olmayan koşu**: yalnız baseline iskele kaydedilir
  (config + giriş dosyaları + `public/**`; feature/business kodu HARİÇ). Meta'da `full: false`.

Yarım kalan koşu (iterasyon sonuna ulaşmamış) ve deliverable üretmemiş proje hiç kaydedilmez.

```
prototypes/<tam-stack>/            # ör. node-npm_typescript_react/
prototypes/<tam-stack>.meta.json   # stack, tarih, dosya sayısı, full, modül listesi
```

`<tam-stack>` = base stack + spec'ten dil/framework. Yeni projede şartname onaylanınca, dosya planı yapılmadan önce isteğe en
yakın hazır proje kopyalanır; dil aynı olmalıdır, çerçeve ya da proje tipi ayrıysa farklı parçalar istenene çevrilir. Sır ve veritabanı
dosyaları, eski testler, `devs/`, `features/` ve belgeler kopyalanmaz.

Kod: [orchestrator/src/prototype-cache.ts](../orchestrator/src/prototype-cache.ts)
(`snapshotPrototype` yazar, `applyPrototype` okur). Test/izole koşu için `MYGORT_PROTOTYPES_DIR`
env override'ı vardır.
