# Meydan · App Store ve Google Play rehberi

`app/` klasörü, web oyununu telefona gömen mobil uygulamadır (Capacitor 8). Bütün oyun dosyaları uygulamanın içindedir. Yapay zekâya karşı ve aynı cihazda oynanan her şey internetsiz çalışır. İnternet yalnızca online odalar için gerekir.

- **Paket kimliği (iki mağazada aynı):** `com.numanak.meydan`
- **Uygulama adı (ana ekranda):** Meydan
- **İlk sürüm:** 1.0.0 (build / versionCode 1)
- **Gizlilik politikası:** https://numanak.com/meydan/gizlilik.html (uygulamanın içinde de var: Meydan → alttaki "Gizlilik")
- **Destek sayfası:** https://numanak.com/meydan/kurallar.html
- **İletişim:** hello@numanak.com

> Gizlilik ve destek sayfaları `public/` içindedir. Web sitesi yayınlandığında yukarıdaki adreslerde açılırlar. Mağaza formlarını doldurmadan önce bu iki adresin açıldığını kontrol et.

---

## 1. Mac'te bir kez kurulum

1. [nodejs.org](https://nodejs.org) adresinden **Node 22 LTS** kur.
2. **Xcode**'u App Store'dan kur. Bir kez aç ve lisansı kabul et.
3. [Android Studio](https://developer.android.com/studio)'yu kur. Bir kez aç ve SDK'nın kurulmasını bekle.
4. Terminalde şunları çalıştır:
   ```bash
   git clone https://github.com/numan-ak/meydan.git
   cd meydan/app
   ./setup-mac.sh
   ```
   Betiğin yaptıkları:
   - Web oyununu derler (`npm run build`) ve `app/www` klasörüne kopyalar. Servis çalışanını, "ana ekrana ekle" ekranını ve web manifestini çıkarır.
   - iOS ve Android projelerini oluşturur (`app/ios`, `app/android`).
   - `app/resources/` içindeki çizimlerden bütün ikon ve açılış ekranı boyutlarını üretir.
   - Meydan eklentisini (ekranın oyunda kararmaması) iki platforma bağlar.
   - Tam ekranı açar. Dönme ayarını her oyunun kendisine bırakır: yatay oyunlar (okey, batak, tank, futbol, bomba, altın avcısı…) açılınca ekran yataya, kelime dikeye kilitlenir.
   - Betiği tekrar çalıştırmak güvenlidir, yapılmış adımları atlar.
5. `app/ios` ve `app/android` klasörlerini git'e ekle. İmza ve sürüm ayarların orada durur.

Oyunu güncelledikten sonra yalnızca şunu çalıştır:
```bash
cd app && npm run sync
```

### Kimlik, imza, sürüm (bir kez)
- **iOS:** Xcode → sol üstte **App** projesi → **App** hedefi → **Signing & Capabilities**.
  - Team: Apple Developer hesabın.
  - Bundle Identifier: `com.numanak.meydan`
  - "Automatically manage signing" açık kalsın.
  - **General** sekmesi → Version `1.0.0`, Build `1`.
  - Her yüklemede Build'i 1 artır. Yeni sürümde Version'ı değiştir.
- **Android:** `app/android/app/build.gradle`
  - `applicationId "com.numanak.meydan"` (betik ayarlar)
  - `versionCode 1`, `versionName "1.0.0"`
  - Her yüklemede versionCode'u 1 artır.
- **Android imza anahtarı:** İlk AAB'de oluşturacaksın (bkz. 4. bölüm). `.jks` dosyasını ve şifresini **iki ayrı yere yedekle**. Play App Signing açık olduğunda anahtarı kaybedersen Play'den sıfırlatabilirsin, ama bu günler sürer.

## 2. Telefonda dene

**iPhone**
1. `npx cap open ios` ile Xcode'u aç.
2. iPhone'u kabloyla bağla, üstten seç ve ▶ ile çalıştır.
3. İlk seferde iPhone'da **Ayarlar → Genel → VPN ve Cihaz Yönetimi** altından geliştiriciye güven.

**Android**
1. Telefonda Geliştirici seçenekleri → USB hata ayıklama'yı aç.
2. `npx cap open android` ile Android Studio'yu aç, telefonu seç ve ▶ ile çalıştır.

**Kontrol listesi** (iki telefonda da):
- [ ] Açılış ekranı kısa görünüp Meydan'a geçiyor. Beyaz flaş yok.
- [ ] Ses çalıyor. Uygulamayı arka plana alınca ses duruyor ve oyun duraklıyor; dönünce devam ediyor.
- [ ] Tetris, tank ve futbolda titreşim (dokunsal geri bildirim) var.
- [ ] Okey, batak, tank, futbol, bomba ve altın avcısı açılınca ekran yataya dönüyor, çıkınca serbest kalıyor. Kelime dikey açılıyor.
- [ ] Çentik ve alt çubuk oyunun üstüne binmiyor. Dikey ve yatayda, iPhone'da ve Android'de bak.
- [ ] Satrançta yapay zekâ düşünüyor ve konsol doluyor. Bu, iş parçacığının (Web Worker) uygulamada çalıştığını gösterir.
- [ ] Android geri tuşu: oyundan Meydan'a döner, Meydan'dan uygulamayı kapatır.
- [ ] Bir oyunda 3 dakika dokunmadan bekle: ekran kararabiliyor. Oyun sırasında kararmıyor.
- [ ] **Uçak modunda** uygulamayı kapatıp aç. Her şey açılıyor, yapay zekâya karşı oyunlar oynanıyor.
- [ ] Uçak modundayken Arkadaşla → İnternetten'e gir. "İnternet bağlantısı yok…" uyarısı çıkıyor.
- [ ] Online oda: iki cihazla (ya da biri numanak.com/meydan'da) bir oda kur ve katıl.
- [ ] "Bağlantıyı gönder" telefonun paylaşma ekranını açıyor. Paylaşılan link `https://numanak.com/meydan/#/...oda=KOD` biçiminde.
- [ ] Alttaki GitHub / Numan AK / Gizlilik bağlantıları açılıyor ve geri dönülebiliyor.

## 3. App Store Connect

### Uygulamayı oluştur
**Apps → + → New App**
- Platform: iOS
- Name: aşağıdaki "Ad"
- Primary language: Turkish
- Bundle ID: `com.numanak.meydan` (listede yoksa önce developer.apple.com → Identifiers'dan ekle ya da Xcode'un otomatik imzasını bir kez çalıştır)
- SKU: `meydan-ios-1`
- User Access: Full Access

### Uygulama bilgileri

| Alan | Türkçe | English (U.S. ya da U.K. yerelleştirmesi ekle) |
|---|---|---|
| Ad (30) | Meydan: 20 Oyun, 20 Yapay Zekâ | Meydan: 20 Games, 20 AIs |
| Alt başlık (30) | Satranç, tavla, okey ve dahası | Chess, backgammon, okey & more |
| Birincil kategori | Games, alt kategoriler: **Board**, **Strategy** | |
| İkincil kategori | Entertainment (isteğe bağlı) | |
| Fiyat | Ücretsiz, bütün ülkeler | |
| Gizlilik politikası URL | https://numanak.com/meydan/gizlilik.html | https://numanak.com/meydan/gizlilik.html#en |
| Destek URL | https://numanak.com/meydan/kurallar.html | https://numanak.com/meydan/kurallar.html#en |
| Pazarlama URL | https://numanak.com/meydan/ | aynı |
| Telif | © 2027 Numan AK | |

"Meydan" adı tek başına alınmışsa hata verir. Yukarıdaki uzun ad bunun için seçildi. Ana ekranda yine "Meydan" yazar.

**Anahtar kelimeler (100 karakter, virgülle, boşluksuz; addaki kelimeleri tekrarlama)**
- TR: `satranç,tavla,okey,batak,dama,mangala,sudoku,tetris,kelime,amiral battı,tank,futbol,internetsiz`
- EN: `chess,backgammon,checkers,draughts,sudoku,minesweeper,tetris,snake,battleship,word,offline,board`

**Tanıtım metni (170)**
- TR: Her rakip farklı bir yapay zekâ tekniğiyle oynar ve nasıl düşündüğünü canlı gösterir. Reklam yok, hesap yok; internetsiz oynanır.
- EN: Every opponent plays with a different AI technique and shows how it thinks, live. No ads, no account, plays offline.

**Açıklama (TR)**
```
Meydan, yirmi beş klasik oyunun tek simgede buluştuğu bir oyun salonu. Her oyunda farklı bir yapay zekâ rakip var ve her biri nasıl düşündüğünü sana gösteriyor.

Satranç, tavla, dama, okey, batak, mangala, kelime, amiral battı, dörtte dört, sudoku, mayın tarlası, tetris, yılan, kanat, bomba, hava hokeyi, barikat, tank, futbol ve altın avcısı.

YAPAY ZEKÂ KONSOLU
Her oyunun yanında rakibin o an ne yaptığını gösteren bir konsol var: satrançta hesapladığı hamle dizisi ve değerlendirme çubuğu, tavlada 21 zar ihtimalinin ortalaması, amiral battıda gemilerin olasılık haritası, okeyde her rakibin ne topladığına dair tahmini, kanatta kuşların sinir ağının canlı çalışması. Alfa-beta araması, Monte Carlo ağaç araması, bilgi teorisi, pekiştirmeli öğrenme, genetik algoritma ve nöroevrim: her oyun başka bir teknik.

OYNAMA ŞEKİLLERİ
• Tek kişi: kolaydan zora, her oyunda ayarlanabilir yapay zekâ
• Yapay zekâyı yapay zekâya karşı izle
• Aynı cihazda iki kişi: satranç, tavla, dama, mangala, hava hokeyi, futbol ve dahası
• Arkadaşla internetten: bir oda kur, beş harfli kodu paylaş. İki kişilik maçlar, dört kişiye kadar yarışlar ve masalar. Arkadaşının uygulaması yoksa web sürümünden katılabilir.

TELEFON İÇİN
• Yatay oyunlar kendiliğinden yataya döner
• Dokunmatik kontroller, dokunsal geri bildirim, çentiğe uygun ekran
• Rekorlar ve istatistikler cihazında saklanır

• Reklam yok, hesap yok, uygulama içi satın alma yok
• İnternetsiz oynanır; internet yalnızca online odalar için gerekir
• Kart ve taş oyunları yalnızca eğlence içindir: para, jeton ya da bahis yoktur
```

**Description (EN)**
```
Meydan is an arcade of twenty-five classic games behind one icon. Every game has a different AI opponent, and each one shows you how it thinks.

Chess, backgammon, draughts, okey, batak, mangala, a word game, battleship, connect four, sudoku, minesweeper, tetris, snake, flap, blast, air hockey, barricade, tanks, football and gold rush.

THE AI CONSOLE
Next to every game a console shows what the opponent is doing right now: the line it is calculating in chess with an evaluation bar, the average over all 21 dice rolls in backgammon, a probability heat map of your ships in battleship, its guess of what each rival collects in okey, the neural networks of the birds firing live in flap. Alpha-beta search, Monte Carlo tree search, information theory, reinforcement learning, a genetic algorithm and neuroevolution: every game uses a different technique.

WAYS TO PLAY
• Solo: an adjustable AI in every game, from easy to hard
• Watch the AI play against itself
• Two players on one device: chess, backgammon, draughts, mangala, air hockey, football and more
• Online with friends: open a room and share the five-letter code. Two-player matches, races and tables for up to four. Friends without the app can join from the web version.

MADE FOR PHONES
• Landscape games turn the screen by themselves
• Touch controls, haptic feedback, notch-aware layout
• Records and statistics stay on your device

• No ads, no account, no in-app purchases
• Plays offline; the internet is only needed for online rooms
• Card and tile games are for fun only: no money, chips or betting
```

**Bu sürümdeki yenilikler (ilk sürümde gerekmez, sonrakiler için örnek)**
- TR: Hata düzeltmeleri ve iyileştirmeler.
- EN: Bug fixes and improvements.

### Yaş derecelendirmesi (Age Rating)
Apple'ın sorularını şöyle cevapla. Apple yaşı bu cevaplardan kendisi hesaplar; büyük ihtimalle 9+ çıkar.

| Soru | Cevap | Neden |
|---|---|---|
| Cartoon or Fantasy Violence | **Infrequent/Mild** | Tank oyununda tanklar, bomba oyununda karakterler patlayıp kayboluyor. Kan yok, gerçekçi değil. |
| Realistic Violence, Prolonged Graphic Violence | None | |
| Sexual Content, Nudity | None | |
| Profanity or Crude Humor | None | |
| Alcohol, Tobacco, Drugs | None | |
| Mature/Suggestive Themes, Horror/Fear | None | |
| Medical/Treatment Information | None | |
| **Simulated Gambling** | **None** | Okey (rummy türü) ve batak (el alma oyunu) geleneksel oyunlar. Tavlada zar var. Hiçbirinde para, jeton, bahis, puan satın alma ya da kumarhane oyunu (poker, slot, rulet, blackjack) yok. Apple'ın "simulated gambling" tanımı kumarhane tarzı oyunlar içindir. |
| Contests | None | |
| Unrestricted Web Access | **No** | Yalnızca GitHub ve numanak.com'a giden iki sabit bağlantı var. Bunlar sistem tarayıcı sayfasında açılır. Uygulamada adres çubuğu ya da serbest gezinme yok. |
| User-Generated Content | **No** | Online odalarda yalnızca oyun hamleleri gider. Metin, takma ad, resim ya da ses yok. |
| Messaging and Chat | **No** | Sohbet yok. |
| Advertising | No | |
| Parental Controls / Age Assurance | No | |
| Gambling (real money) | No | |
| Made for Kids | **No** | Kids kategorisi seçme. |

### App Privacy (Gizlilik etiketleri)
**"Do you or your third-party partners collect data from this app?" → No** ("Data Not Collected").

Gerekçe (Apple'ın tanımına göre): Apple'a göre veriyi "toplamak", cihazdan çıkan veriye senin ya da iş ortağının gerçek zamanlı hizmetin gerektirdiğinden uzun süre erişebilmesidir. Meydan'ın sunucusu yok, analiz/reklam aracı yok. Online odalarda hamleler herkese açık MQTT aktarıcılarından (HiveMQ, EMQX) gerçek zamanlı geçip karşı tarafa ulaşır ve saklanmaz. Kalıcı bir cihaz kimliği, ad ya da hesap yok. Her şey cihazın yerel depolamasında kalır.

Daha temkinli olmak istersen şunu da işaretleyebilirsin: **User Content → Gameplay Content**. Bu seçimde Purpose: App Functionality, Linked to user: No, Used for tracking: No. Yanlış olmaz, ama gerekli de değil.

Tracking: **No**. ATT (izleme izni) penceresi gerekmez.

### Ekran görüntüleri
Ekran görüntüleri `store/screens/` klasöründe. Hepsi `app/tools/shots.py` ile gerçek oyun ekranlarından üretildi.

| Cihaz | Dosyalar | Boyut |
|---|---|---|
| iPhone 6.9" (6.5" için de geçerli) | `iphone-tr-*.jpg`, `iphone-en-*.jpg` | 1320×2868 |
| iPad 13" | `ipad-tr-*.jpg`, `ipad-en-*.jpg` | 2064×2752 |

- Her dil için 8 görüntü var; numara sırasıyla yükle.
- Türkçe görüntüler Türkçe sayfaya, İngilizce görüntüler İngilizce sayfaya yüklenir.
- Oyunlarda değişiklik yaptıktan sonra yeniden üret: önce siteyi çalıştır (`npm run build && npx vite preview --port 8796`), sonra `python3 app/tools/shots.py http://localhost:8796/`.
- Playwright için bir kez `pip install playwright pillow && playwright install chromium` çalıştır.

**Ekran planı** (her cihaz ve dil için aynı sıra):
1. **Meydan ana ekranı**, gece panosu. "20 klasik oyun, 20 yapay zekâ rakip."
2. **Satranç**, yapay zekâ yapay zekâya karşı; düşündüğü hamle okla gösteriliyor. "Rakibin nasıl düşündüğünü canlı izle."
3. **Okey ve batak** (yatay). "Okey ve batak: botlarla ya da arkadaşlarla."
4. **Tank ve futbol** (yatay). "Tank ve futbol, tam yatay ekran."
5. **Tavla ve mangala.** "Tavladan mangalaya, hepsi tek simgede."
6. **Altın avcısı ve bomba** (yatay). "Altın avcısı, bomba, tetris ve daha fazlası."
7. **Arkadaşla → İnternetten** oda ekranı. "Kodu paylaş, birlikte oyna. Hesap yok."
8. **Sudoku ve kelime.** "Reklam yok, hesap yok. İnternetsiz oynanır."

Tabletlerde her görüntüde tek büyük ekran var.

### İnceleme notu (App Review Information → Notes)
Demo hesabı gerekmez: "Sign-in required" kutusunu boş bırak. İletişim bilgisi olarak kendi adını, telefonunu ve hello@numanak.com'u yaz.
```
Meydan is an arcade of 20 classic games (chess, backgammon, okey, batak, mangala, tanks, football and more). Every opponent is an on-device AI, and a panel next to each game shows how it thinks. No login, no ads, no in-app purchases.

The whole game is bundled in the app (no remote code, not a website wrapper): you can test everything in Airplane Mode. Native features: orientation lock per game (landscape games rotate the screen by themselves), haptic feedback, screen kept awake during play, pause/resume when the app goes to the background, the system share sheet for room links, and the Android back button.

Card and tile games (okey, batak) and backgammon are traditional games played for fun only. There is no currency, no chips, no betting and nothing to buy.

Optional online play needs no account and has no chat or free text: only game moves are exchanged, through a public MQTT relay (HiveMQ, EMQX fallback). To try it:
1. Device A: tap "With friends" → "Online" → Chess → a five-letter room code appears.
2. Device B (or a browser at https://numanak.com/meydan/): tap "With friends" → "Online", type the code and tap "Join".
Without a network the app shows "No internet connection" on the room screens; everything else keeps working.

Privacy policy in the app: Meydan home screen → bottom → "Privacy".
Contact: hello@numanak.com
```

### AB "trader" durumu (Digital Services Act)
App Store Connect → Business kısmı AB için "trader" (tacir) olup olmadığını sorar.
- Ücretsiz, reklamsız ve kişisel bir projeyse genellikle **"not a trader"** seçilir.
- "Trader" seçersen adresin ve telefonun AB'deki mağaza sayfasında görünür.
- Emin değilsen bir hukukçuya danış. Bu seçim yalnızca AB'de yayını etkiler.

### Yayın
1. `cd app && npm run sync`
2. Xcode'da üstten hedef olarak **Any iOS Device (arm64)** seç.
3. **Product → Archive**, ardından **Distribute App → App Store Connect → Upload**.
4. Yükleme birkaç dakika sonra App Store Connect → TestFlight'ta görünür.
5. Şifreleme sorusu çıkmaz, çünkü betik `ITSAppUsesNonExemptEncryption = NO` ayarını yapar.
6. Önce **TestFlight**'ta kendi iPhone'unda dene. Sonra sürüme build'i seç ve **Add for Review → Submit**.

---

## 4. Google Play Console

### Uygulamayı oluştur
- Uygulama adı: Meydan: 20 Oyun, 20 Yapay Zekâ
- Varsayılan dil: Türkçe (tr-TR)
- Uygulama mı oyun mu: **Oyun**
- Ücretsiz mi ücretli mi: **Ücretsiz** (sonradan ücretliye çevrilemez)
- Geliştirici Program Politikaları ve ABD ihracat yasaları kutularını işaretle.

### Ana mağaza girişi

| Alan | Türkçe | English (en-US çevirisi ekle) |
|---|---|---|
| Ad (30) | Meydan: 20 Oyun, 20 Yapay Zekâ | Meydan: 20 Games, 20 AIs |
| Kısa açıklama (80) | Satranç, tavla, okey, batak ve 16 oyun daha. Her rakip farklı bir yapay zekâ. | Chess, backgammon, okey and 17 more games, each with a different AI opponent. |
| Tam açıklama (4000) | App Store açıklamasının aynısı | App Store description, same text |
| Uygulama simgesi | `store/art/play-icon-512.png` (512×512) | aynı |
| Öne çıkan görsel | `store/art/play-feature-1024x500-tr.png` | `store/art/play-feature-1024x500-en.png` |
| Telefon ekran görüntüleri | `store/screens/android-tr-*.jpg` (1080×1920, 8 adet) | `android-en-*.jpg` |
| 7" ve 10" tablet ekran görüntüleri | `store/screens/tablet-tr-*.jpg` (1600×2560) | `tablet-en-*.jpg` |

**Mağaza ayarları**
- Kategori: Oyun → **Masa Oyunu** (Board)
- Etiketler: Masa oyunu, Strateji, Klasik, Arcade, Çevrimdışı, Çok oyunculu, Tek oyunculu
- E-posta: hello@numanak.com
- Web sitesi: https://numanak.com/meydan/
- Gizlilik politikası: https://numanak.com/meydan/gizlilik.html

### Uygulama içeriği (App content)
- **Gizlilik politikası:** https://numanak.com/meydan/gizlilik.html
- **Uygulama erişimi:** Bütün işlevler özel erişim olmadan kullanılabilir.
- **Reklamlar:** Uygulamamda reklam yok.
- **İçerik derecelendirmesi (IARC):**
  - E-posta: hello@numanak.com. Kategori: Oyun.
  - Şiddet: **Evet**, yalnızca fantastik/çizgi film tarzı, hafif. Tanklar ve patlayan bombalar var; kan yok, insan karakterlere gerçekçi şiddet yok.
  - Korku, cinsellik, küfür, uyuşturucu: Hayır.
  - **Kumar / simüle kumar: Hayır.** Okey ve batak geleneksel kart/taş oyunlarıdır. Kumarhane oyunu yok. Sanal ya da gerçek para, jeton, bahis yok.
  - Kullanıcılar birbiriyle iletişim kurabiliyor ya da içerik paylaşabiliyor mu: **Hayır.** Online odalarda yalnızca oyun hamleleri gider; sohbet, metin, resim ya da ses yok.
  - Konum paylaşımı: Hayır. Dijital satın alma: Hayır.
  - Beklenen sonuç: PEGI 7 / ESRB Everyone 10+ civarı.
- **Hedef kitle ve içerik:** 13–15, 16–17, 18+.
  - 13 yaş altını seçme. Seçersen Aileler politikası (Families) geçerli olur ve herkese açık aktarıcıyla online oyun ek inceleme gerektirir.
  - "Uygulamanız çocukların ilgisini çekebilir mi?" → **Hayır.** Klasik masa oyunları ve yapay zekâ anlatımı; çocuklara yönelik karakter ya da pazarlama yok.
- **Haber uygulaması:** Hayır.
- **COVID-19 takip uygulaması:** Hayır.
- **Veri güvenliği (Data safety):**
  - Uygulama kullanıcı verisi topluyor ya da paylaşıyor mu: **Evet.** Google'ın tanımı, cihazdan çıkan her veriyi kapsar; online odalarda hamleler cihazdan çıkar.
  - Aktarılan bütün veriler şifreleniyor mu: **Evet** (WSS/TLS).
  - Kullanıcılar veri silme isteyebiliyor mu: Sunucuda veri tutulmadığı için silinecek veri yok. "Evet, e-postayla" seçip hello@numanak.com yazabilirsin; gizlilik politikası bunu açıklıyor.
  - Hesap oluşturma: **Hesap yok.**
  - İşaretlenecek tek veri türü: **Uygulama etkinliği → Diğer işlemler** (online odalardaki oyun hamleleri):
    - Toplanıyor: Evet. Paylaşılıyor: Hayır. Kullanıcının istediği, odadaki diğer oyunculara aktarım Google'ın tanımına göre "paylaşım" sayılmaz. Aktarıcı sunucular hizmet sağlayıcıdır.
    - Geçici olarak işleniyor (ephemeral): **Evet**
    - Zorunlu mu: **İsteğe bağlı**. Yalnızca online oda açılırsa gider.
    - Amaç: **Uygulama işlevselliği**
  - Başka hiçbir türü işaretleme: konum, kişisel bilgi, cihaz kimliği, analiz, çökme kaydı yok.
- **Finansal özellikler, sağlık, hükümet:** Yok.
- **Hassas izinler:** Yok. Android yalnızca INTERNET ve VIBRATE izinlerini kullanır; ikisi de normal izindir.

### Kapalı test (yeni kişisel geliştirici hesapları için zorunlu)
1. **Test → Kapalı test → Kanal oluştur.**
2. Testçilerin Google hesaplarını (e-posta) bir liste olarak ekle.
3. AAB dosyasını yükle (aşağıya bak) ve sürümü incelemeye gönder.
4. Onaydan sonra **katılım linkini** testçilere gönder. Linke tıklayıp "Test kullanıcısı ol"a basmaları, sonra uygulamayı Play'den indirmeleri gerekir.
5. **En az 12 testçi 14 gün kesintisiz** kayıtlı kalmalı. Testçilerin uygulamayı gerçekten açması ve geri bildirim göndermesi başvuruda işe yarar.
6. 14 gün dolunca **Panel → Üretim erişimi için başvur** formunu doldur. Neyi test ettiğini, ne düzelttiğini ve neden hazır olduğunu yaz.

### AAB oluşturma
1. `cd app && npm run sync`, sonra `npx cap open android`.
2. **Build → Generate Signed App Bundle or APK → Android App Bundle** seç.
3. **Create new…** ile anahtar dosyası (`meydan-upload.jks`) oluştur. Bu dosyayı ve şifresini **mutlaka yedekle**. Git'e koyma; `.gitignore` zaten engelliyor.
4. **release** seç. Çıktı: `android/app/release/app-release.aab`
5. Play Console'da **Play App Signing**'i kabul et ve dosyayı yükle.

---

## 5. Yayın kontrol listesi

**Kod ve içerik**
- [ ] `npm test` ve `npm run build` temiz.
- [ ] `cd app && npm run sync` hatasız bitiyor ("www ready: …" satırı çıkıyor).
- [ ] 2. bölümdeki telefon kontrol listesi iPhone'da ve bir Android telefonda tamam.
- [ ] Bir tablette (iPad ya da Android) yatay ve dikey bakıldı.
- [ ] Ekran görüntüleri son sürümden yeniden üretildi (`app/tools/shots.py`).

**Web**
- [ ] https://numanak.com/meydan/gizlilik.html ve kurallar.html açılıyor.

**App Store**
- [ ] Ad, alt başlık, anahtar kelimeler, açıklama TR + EN
- [ ] 6.9" ve 13" ekran görüntüleri TR + EN
- [ ] Yaş derecelendirmesi, App Privacy ("Data Not Collected"), fiyat ücretsiz, bütün ülkeler
- [ ] İnceleme notu ve iletişim bilgisi
- [ ] AB trader seçimi
- [ ] TestFlight'ta denendi, sonra "Submit for Review"

**Google Play**
- [ ] Mağaza girişi TR + EN, ikon, öne çıkan görsel, telefon ve tablet görüntüleri
- [ ] Uygulama içeriğindeki bütün formlar yeşil
- [ ] Kapalı test: 12 testçi, 14 gün
- [ ] Üretim erişimi başvurusu, sonra üretim sürümü

---

## 6. Dosyalar

| Yol | Ne işe yarar |
|---|---|
| `app/setup-mac.sh` | Tek seferlik kurulum (iOS + Android projeleri, ikonlar, ayarlar) |
| `app/build-www.mjs` | Web derlemesini `app/www`'ye kopyalar ve uygulama için düzenler |
| `app/native.js` | Uygulama köprüsü: titreşim, duraklatma, geri tuşu, ekranın açık kalması, paylaşma, bağlantılar, internet yok uyarısı |
| `app/ios-extra/MeydanPlugin.swift` | iOS: ekranın açık kalması, tam ekran görünüm denetleyicisi |
| `app/android-extra/*.java` | Android: tam ekran MainActivity ve ekranın açık kalması |
| `app/resources/` | İkon, uyarlanabilir Android ikonu (ön/arka plan), açılış ekranı kaynakları |
| `app/tools/art.py` | Bütün ikonları ve mağaza görsellerini yeniden çizer (`npm run app:art`) |
| `app/tools/shots.py` | Mağaza ekran görüntülerini üretir (`npm run app:shots`) |
| `store/art/` | App Store ikonu 1024, Play ikonu 512, öne çıkan görsel 1024×500 (TR, EN) |
| `store/screens/` | Ekran görüntüleri: iphone, ipad, android, tablet × tr, en |
| `public/gizlilik.html`, `public/kurallar.html` | Gizlilik politikası ve destek/kurallar sayfası (TR + EN) |

Game Center ve Google Play Games bilerek eklenmedi. Yirmi beş oyunun her birinin kendi rekor biçimi var ve giriş istemeyen sade bir uygulama incelemede daha az soru çıkarır. İstenirse sonraki bir sürümde eklenebilir.
