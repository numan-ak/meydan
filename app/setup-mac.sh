#!/bin/bash
# Meydan · iOS + Android projects on a Mac. Safe to run again: every step checks what is already done.
# Needs: Node 22+, Xcode 26+ (opened once, licence accepted) for iOS, Android Studio (opened once, SDK
# installed) for Android. Capacitor 8 uses Swift Package Manager, CocoaPods is not needed.
#
#   cd meydan/app && ./setup-mac.sh
set -euo pipefail
cd "$(dirname "$0")"

say(){ printf '\n\033[1;33m▸ %s\033[0m\n' "$1"; }
warn(){ printf '\033[1;35m! %s\033[0m\n' "$1"; }
die(){ printf '\n\033[1;31m✕ %s\033[0m\n' "$1"; exit 1; }

command -v node >/dev/null || die "Node yok. https://nodejs.org adresinden Node 22 LTS kur, sonra tekrar çalıştır."
NODEV=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODEV" -ge 22 ] || die "Node $NODEV kurulu; Capacitor 8 için Node 22 veya üstü gerekli."
IOS=1
if ! command -v xcodebuild >/dev/null || ! xcodebuild -version >/dev/null 2>&1; then
  IOS=0; warn "Xcode bulunamadı: yalnızca Android hazırlanacak. iOS için App Store'dan Xcode'u kur, bir kez aç, betiği tekrar çalıştır."
fi

say "Web oyununun paketleri kuruluyor (../ npm install)"
(cd .. && npm install --no-fund --no-audit)

say "Uygulama paketleri kuruluyor (npm install)"
npm install --no-fund --no-audit

say "Oyun derleniyor ve www klasörüne kopyalanıyor"
node build-www.mjs

if [ "$IOS" = 1 ] && [ ! -d ios ]; then say "iOS projesi oluşturuluyor"; npx cap add ios; fi
if [ ! -d android ]; then say "Android projesi oluşturuluyor"; npx cap add android; fi

say "İkonlar ve açılış ekranları üretiliyor (resources/ → ios, android)"
npm run icons

# ------------------------------------------------------------------------------------------ iOS
if [ "$IOS" = 1 ]; then
  say "iOS ayarları"
  APPD=ios/App/App/AppDelegate.swift
  [ -f "$APPD" ] || die "$APPD bulunamadı."
  if ! grep -q MeydanViewController "$APPD"; then
    printf '\n' >> "$APPD"
    cat ios-extra/MeydanPlugin.swift >> "$APPD"
  fi
  SB=ios/App/App/Base.lproj/Main.storyboard
  perl -pi -e 's/customClass="CAPBridgeViewController" customModule="Capacitor"/customClass="MeydanViewController" customModule="App" customModuleProvider="target"/' "$SB"
  grep -q MeydanViewController "$SB" || die "Main.storyboard güncellenemedi."

  PL=ios/App/App/Info.plist
  PB=/usr/libexec/PlistBuddy
  setp(){ $PB -c "Delete :$1" "$PL" >/dev/null 2>&1 || true; $PB -c "Add :$1 $2 $3" "$PL"; }
  setp CFBundleDisplayName string Meydan
  setp UIStatusBarHidden bool true
  setp UIViewControllerBasedStatusBarAppearance bool true
  # The games lock their own orientation (ScreenOrientation plugin); on iPad that needs full screen.
  setp UIRequiresFullScreen bool true
  # Only HTTPS/WSS through the system: exempt from export compliance documents.
  setp ITSAppUsesNonExemptEncryption bool false
  $PB -c "Delete :UISupportedInterfaceOrientations" "$PL" >/dev/null 2>&1 || true
  $PB -c "Add :UISupportedInterfaceOrientations array" "$PL"
  $PB -c "Add :UISupportedInterfaceOrientations:0 string UIInterfaceOrientationPortrait" "$PL"
  $PB -c "Add :UISupportedInterfaceOrientations:1 string UIInterfaceOrientationLandscapeLeft" "$PL"
  $PB -c "Add :UISupportedInterfaceOrientations:2 string UIInterfaceOrientationLandscapeRight" "$PL"
  K="UISupportedInterfaceOrientations~ipad"
  $PB -c "Delete :$K" "$PL" >/dev/null 2>&1 || true
  $PB -c "Add :$K array" "$PL"
  $PB -c "Add :$K:0 string UIInterfaceOrientationPortrait" "$PL"
  $PB -c "Add :$K:1 string UIInterfaceOrientationPortraitUpsideDown" "$PL"
  $PB -c "Add :$K:2 string UIInterfaceOrientationLandscapeLeft" "$PL"
  $PB -c "Add :$K:3 string UIInterfaceOrientationLandscapeRight" "$PL"
  $PB -c "Delete :CFBundleLocalizations" "$PL" >/dev/null 2>&1 || true
  $PB -c "Add :CFBundleLocalizations array" "$PL"
  $PB -c "Add :CFBundleLocalizations:0 string tr" "$PL"
  $PB -c "Add :CFBundleLocalizations:1 string en" "$PL"
  setp CFBundleDevelopmentRegion string tr
fi

# -------------------------------------------------------------------------------------- Android
say "Android ayarları"
JD=android/app/src/main/java/com/numanak/meydan
mkdir -p "$JD"
cp android-extra/MainActivity.java "$JD/MainActivity.java"
cp android-extra/MeydanPlugin.java "$JD/MeydanPlugin.java"
MAN=android/app/src/main/AndroidManifest.xml
# Games decide their own orientation at run time; the activity must not pin one.
perl -0pi -e 's/\n\s*android:screenOrientation="[^"]*"//g' "$MAN"
# Handheld game: tell Android it is a game (Game Dashboard, Play's games category).
grep -q 'android:appCategory' "$MAN" || perl -0pi -e 's/(<application\b)/$1\n        android:appCategory="game"/' "$MAN"

say "Senkronize ediliyor"
npx cap sync

say "Hazır."
cat <<'TXT'

Sıradaki adımlar (ayrıntılar: ../store/MAGAZA.md):
  iOS     : npx cap open ios
            Xcode → App hedefi → Signing & Capabilities → Team: kendi hesabın
            iPhone'unu kabloyla bağla, üstten seç, ▶ ile dene.
            Yayın: üstten "Any iOS Device (arm64)" → Product → Archive → Distribute App → App Store Connect.
  Android : npx cap open android
            Telefonu USB hata ayıklama ile bağla, ▶ ile dene.
            Yayın: Build → Generate Signed App Bundle → Android App Bundle (yeni bir upload anahtarı oluştur;
            .jks dosyasını ve şifresini güvenli bir yere yedekle).

Oyunu güncelledikten sonra yalnızca:  npm run sync
TXT
