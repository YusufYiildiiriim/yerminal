[English](README.md) | Türkçe

# yerminal

<p align="center">
  <strong>Birden fazla AI kodlama ajanını yan yana çalıştırmak için bir masaüstü çalışma alanı.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows-0078D4?logo=windows11&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/built%20with-Tauri%202-FF1313?logo=tauri&logoColor=white" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/frontend-React%2019-61DAFB?logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License" />
</p>

yerminal, Claude Code ve Codex CLI gibi birden fazla AI kodlama ajanını aynı anda çalıştıran geliştiriciler için bir Windows masaüstü uygulamasıdır. Her ajan ya da kabuk kendi PTY tabanlı terminaline sahiptir. Bu terminaller; bir dosya gezgini, Monaco kod editörü, Git araçları ve çalışırken açık tuttuğunuz web uygulamalarıyla aynı pencerede durur. Bir klasör açın, terminallerinizi düzenleyin ve ajanlar çalışırken kodu ve farkları görünür tutun.

## Özellikler

- **Terminal çalışma alanı**: Her biri kendi bölmesinde çalışan PowerShell, Bash veya Zsh oturumları. **Split** düzeniyle yan yana dizebilir ya da **Free** düzeniyle bir tuval üzerinde serbestçe yerleştirebilirsiniz. Bir terminali kapattığınızda, o terminalin başlattığı işlemler de durdurulur.
- **Terminal grupları**: Terminalleri kenar çubuğunda gruplayın. Örneğin ajanları bir grupta, geliştirme sunucularını ya da günlükleri başka bir grupta tutun.
- **Ajan profilleri**: Claude Code, Codex CLI, Antigravity CLI, Kimi Code ve OpenCode hazır gelir (bkz. Desteklenen ajanlar). Kendi ajanlarınızı (komut ve argümanlar) `agents.toml` dosyasına ekleyebilirsiniz.
- **Alt ajanlar**: Bir ajan, bağlı terminallerde başka ajanlar açabilir; bunlar kenar çubuğunda ağaç olarak görünür (bkz. [Alt ajanlar](#alt-ajanlar)).
- **Kaynak kullanımı**: Her oturumun CPU ve bellek kullanımı, çalışma alanının altındaki şeritte gösterilir.
- **Ajan kullanımı**: Codex CLI ve Claude Code'un yerel kullanımını, 5 saatlik ve haftalık limitleriyle birlikte gösteren, isteğe bağlı bir kenar çubuğu paneli.
- **Editör**: Dosya sekmeleri, otomatik kaydetme, dosya gezgini, Ctrl+P ile dosya ve klasör için hızlı açma ve resim önizleme özellikli Monaco editörü. Razor (`.razor`, `.cshtml`) varsayılan olarak etkindir; XML (`.csproj`, `.props`, `.targets`) ise Ayarlar'dan etkinleştirilebilir.
- **Git**: Değişiklikleri hazırlama, hazırlığı geri alma, geri alma (discard) ve commit atma; Stage all, Unstage all ve klasör ya da tümü için discard işlemleri dahil; yan yana fark görünümü; dal oluşturma, geçiş, yeniden adlandırma, silme ve çakışma çözümlü birleştirme; fetch, pull ve push; GitHub CLI ile isteğe bağlı GitHub deposu oluşturarak dal yayımlama; dosyaları, farkları ve salt okunur dosya anlık görüntüleriyle commit geçmişi grafiği.
- **Apps paneli**: YouTube Music, YouTube ve X'i uygulama penceresi olarak barındıran, sağda duran bir dock. Eklediğiniz yerel `.exe` dosyaları da burada açılır.
- **Çalışma alanı**: Özel başlık çubuğu, isteğe bağlı otomatik gizlemeli daraltılabilir araç kenar çubuğu, uygulama içi sürüm notları, arayüz boyutu ayarları ve koyu temalar.

## Kullanım

### Terminaller ve gruplar

Terminaller kenar çubuğunda gruplar altında durur. Bir grubun `+` düğmesiyle o gruba yeni terminal ekleyin. **Split** düzeni terminalleri çalışma alanında yan yana dizer; tek bir terminal varsa tüm alanı kaplar. **Free** düzeni her terminali tuval üzerinde sürükleyip boyutlandırmanıza izin verir. Bir bölmenin menüsündeki **Split right** seçeneğiyle onun yanına yeni bir terminal açabilirsiniz. Terminal açarken, çalışma alanı klasörünün bir alt klasörünü o terminalin çalışma dizini olarak seçebilir ya da onu ada veya yola göre arayabilirsiniz. Başka bir gruptaki bir terminali seçtiğinizde o terminal odağa gelir.

### Alt ajanlar

[`@yerminal/agents-mcp`](https://github.com/yerminal-dev/agents-mcp) sunucusu kuruluysa, bir yerminal terminalindeki ajan alt ajanlar başlatabilir, onlara görev verebilir, ekranlarını okuyabilir ve raporlarını bekleyebilir. Her alt ajan, sizin de yazabileceğiniz kendi terminalinde çalışır ve kenar çubuğunda üst ajanının altında iç içe görünür. Alt ajanlar da kendi alt ajanlarını başlatabilir.

Üst ajan bir model ve bir izin seviyesi seçebilir: `ask` (varsayılan), `edits`, `auto` ya da `full`. Hangi seviyelerin çalışacağı ajan profiline bağlıdır ve bir alt ajan, kendi alt ajanlarına sahip olduğundan yüksek bir seviye veremez. `full` tüm izin sorularını kapatır. Terminal panelindeki **Agents help** düğmesi her ajanın modellerini ve her seviyenin komutunu listeler.

### Ajan kullanımı

Yerel Codex CLI ve Claude Code günlüklerinden token kullanımını görmek için Ayarlar'dan **Agent usage** seçeneğini açın. Claude'un 5 saatlik ve haftalık limitlerini göstermek için yerminal önce izin ister, sonra Claude Code'un `settings.json` dosyasına bir durum satırı komutu ekler. **Claude limits** ya da **Agent usage** kapatıldığında komut silinir; kendi durum satırınız varsa asla değiştirilmez. Claude Code bu limitleri Pro ve Max aboneliklerinde, bir yanıttan sonra bildirir.

### Hızlı açma

Dosya ve klasörleri ada veya yola göre aramak için **Ctrl+P** tuşuna basın. Dosya editörde açılır, klasör ise gezginde gösterilir. Arama, **Settings → Editor → Quick Open scope** seçeneğine bağlı olarak etkin çalışma alanında ya da tüm çalışma alanlarında yapılır.

### Editör

Sol taraftaki dosya gezgini çalışma alanının klasörlerini listeler. Daha fazla klasör eklemek için başlığındaki **Add folders** düğmesini kullanın. Uzun klasör yolları birden fazla satıra sarılır. **New File** ve **New Folder** gezginin içinde bir ad alanı açar. Bir dosyaya tıkladığınızda editörde bir sekmede açılır. Resim dosyaları (PNG, JPG, GIF, WebP, SVG, ICO) yakınlaştırılabilen bir önizleme olarak açılır; SVG metin olarak da düzenlenebilir. Free düzeninde her editör bölmesi taşınabilir ve boyutlandırılabilir. **Move file…** menüsü bir dosyayı başka bir bölmeye taşır. **Auto Save** açıkken değişiklikler yazmayı bıraktıktan bir saniye sonra kaydedilir. **Ctrl+S** ise hemen kaydeder.

### Git Changes

**Git Changes** sekmesi her deponun hazırlanmış ve hazırlanmamış değişikliklerini gösterir. Dosyaları hazırlayıp hazırlığını geri alabilir, ya da bir liste başlığındaki **+** ve **−** düğmeleriyle hepsini topluca hazırlayıp hazırlığını kaldırabilirsiniz. Bir dosyanın değişikliklerini geri alabilir (discard), bir klasör ya da liste başlığındaki **↶** düğmesiyle o klasördeki ya da tüm değişikliklerdeki değişiklikleri geri alabilirsiniz. Commit mesajı yazıp hazırlanmış dosyaları commit edebilirsiniz. Bir dosya seçtiğinizde farkını yan yana görürsünüz. Uzak sunucusu olmayan bir dal için **Publish** bir pencere açar. Bu pencere GitHub CLI ile yeni bir GitHub deposu oluşturur ya da girdiğiniz bir uzak adresi kullanır.

### Git Graph

**Git Graph** sekmesi seçili dalın commit'lerini yazarı, tarihi ve commit kimliğiyle listeler. Bir commit seçtiğinizde o commit'te değişen dosyaları ve farklarını görürsünüz. Bir dosyayı o commit'teki haliyle de açabilirsiniz. Bu anlık görüntüler salt okunurdur.

### Apps paneli

Apps paneli pencerenin sağında duran bir dock'tur. Açık her uygulama için bir sekmesi vardır. YouTube Music, YouTube ve X hazır gelir. Her biri Brave'de, Brave yüklü değilse Microsoft Edge'de bir uygulama penceresi olarak açılır. Dock'taki **Add app** (+) düğmesiyle bir uygulama açabilir ya da kendi `.exe` dosyanızı bir ad ve isteğe bağlı başlatma argümanlarıyla (örneğin Android emülatörünün `-avd` seçeneği) ekleyebilirsiniz. Kendi uygulamalarınızı aynı menüden düzenleyebilir ya da kaldırabilirsiniz. yerminal'i uygulamalar açıkken kapatırsanız, uygulamaları da kapatmak, açık bırakmak ya da işlemi iptal etmek isteyip istemediğiniz sorulur.

Varsayılan olarak bir uygulama penceresi **dock'a kilitlidir** ve dock'u doldurur. Dock araç çubuğundaki **Free window** düğmesiyle etkin uygulamayı, dock içinde taşınıp boyutlandırılabilen serbest bir pencereye çevirebilirsiniz. yerminal bu tercihi her uygulama için hatırlar. Kendi en-boy oranını koruyan bir uygulama, dock'a bu oranı bozulmadan sığdırılır ve esnetilmez.

### Tasarım modu

Tasarım modu, pencerenin sağ tarafını Apps panelinde barındırılan bir uygulama için tasarım alanına çevirir. Uygulamayı tasarım alanında barındırın, sahnedeki öğeleri, pencere başlık çubuğunu ya da bir tarayıcı sekmesini işaretleyin ve istediğiniz değişikliği anlatın. Tek bir düzeltme yerine arayüzün tamamını yeniden tasarlatmak için **Redesign whole screen** düğmesini kullanın. Her projeye bir UI tasarım becerisi bağlayabilirsiniz; böylece yeniden tasarımlar her seferinde aynı yönergeleri izler. İşaretler turlar halinde gruplanır; **Current** ve **History** görünümleri gönderdiğiniz turları ve uygulanan değişiklikleri gösterir.

Ajanlar tasarım alanına [`@yerminal/design-mcp`](https://www.npmjs.com/package/@yerminal/design-mcp) paketi üzerinden ulaşır. Tasarım alanı, desteklenen ajan CLI'ları için kurulum komutlarını listeler. Tüm kurulum komutları sunucuyu kullanıcı kapsamında kaydeder (`claude mcp add -s user`); böylece yalnız tek bir proje klasöründe değil her klasörde kullanılabilir.

### Ayarlar

Ayarlara kenar çubuğunun altındaki **Help & Settings** düğmesinden ulaşırsınız. Bölümler şunlardır:

- **Appearance**: Tema ve arayüz boyutu.
- **Editor**: Editör yazı tipi ve boyutu, minimap, Auto Save ve Quick Open scope.
- **Languages**: Etkinleştirdiğiniz editör dilleri.
- **Explorer**: Gezgin ayarları.
- **Terminal**: Yeni terminaller için varsayılan klasör ve grup, başlangıçta terminallerin geri yüklenip yüklenmeyeceği, scrollback uzunluğu, GPU (WebGL) işleme, Agent usage ve Claude limits. Metin ekran kartınızda bozuk görünüyorsa GPU işlemeyi kapatın.
- **Keyboard shortcuts**: Kısayolların listesi.

## Desteklenen ajanlar

Her ajan `agents.toml` içinde bir profildir. Bir profil, terminalin ana ajanı olarak da, başka bir ajan tarafından başlatılan alt ajan olarak da çalışır (`@yerminal/agents-mcp` sunucusunun `agent_*` araçları üzerinden).

| Ajan | Profil id | Komut | Ana ajan | Alt ajan |
| --- | --- | --- | --- | --- |
| Claude Code | `claude` | `claude` | evet | evet |
| Codex CLI | `codex` | `codex` | evet | evet |
| Antigravity CLI | `antigravity` | `agy` | evet | evet |
| Kimi Code CLI | `kimi` | `kimi` | henüz doğrulanmadı | henüz doğrulanmadı |
| OpenCode | `opencode` | `opencode` | evet | evet |

GLM ve diğer modeller ayrı profil değildir: bunları OpenCode ya da Claude Code içinde model olarak kullanın.

Bir profil kendi modellerini (`models`, boşluksuz en çok 128 ad) ve model seçen bayrağı (`model_flag`, örneğin `--model`) da listeleyebilir. `level_notes` (`ask`, `edits`, `auto`, `full`) her izin seviyesinin ne yaptığını açıklar. Hazır `models` listeleri bir başlangıç noktasıdır (Kimi Code CLI'nınki boştur) ve hesabınız her adı kabul etmeyebilir; listeleri kendi `agents.toml` dosyanızda değiştirin. `model_flag` ya da `level_notes` içermeyen bir kullanıcı profili, bunları aynı id ya da komuta sahip hazır profilden alır; `models` içermeyen ise aynı id'li profilden alır.

## Kurulum

1. Son sürümü [GitHub Releases](https://github.com/YusufYiildiiriim/yerminal/releases/latest) sayfasından indirin. Windows'ta kurulum dosyasını (`.exe`) ya da MSI dosyasını (`.msi`), Linux'ta `.deb` ya da `.AppImage` dosyasını seçin.
2. yerminal'i açın ve bir proje klasörü seçin.
3. Bir kabuk başlatın ya da Claude Code veya Codex CLI profiliyle bir ajan açın.

Gereksinimler ve notlar:

- **Ana doğrulanan platform Windows'tur.** Linux paketleri (`.deb`, `.AppImage`) CI'da Ubuntu 22.04 ve üstü için derlenir. macOS sürümü sunulmuyor.
- Debian ya da Ubuntu'da `.deb` dosyasını `sudo apt install ./yerminal-*.deb` ile kurun. AppImage için `chmod +x yerminal-*.AppImage` çalıştırıp başlatın.
- Apps paneli şimdilik yalnızca Windows'ta çalışır, Linux'ta yoktur.
- Windows kurulum dosyaları imzasız olduğu için Windows SmartScreen uyarısı gösterebilir.
- Ajan profilleri `agents.toml` içindeki `command` değerini çalıştırır. Claude Code ya da Codex CLI'yi kurun ve `PATH` üzerinde olduğundan emin olun.
- Fetch, pull ve push işlemleri sistemdeki `git` programını kullanır. Mevcut Git kimlik bilgileriniz bu yüzden çalışmaya devam eder.
- Apps paneli için Brave ya da Microsoft Edge kurulu olmalı.

`main` dalına her push, `v<uygulama-sürümü>-build.<çalıştırma-numarası>` etiketli bir GitHub sürümü oluşturan sürüm iş akışını çalıştırır. Sürüm, yalnızca tüm platform derlemeleri başarılı olduğunda yayımlanır. Kurulum dosyalarını kendiniz derlemek için [Geliştirme](#geliştirme) bölümüne bakın.

## Teknoloji yığını

**Masaüstü kabuğu**

- [Tauri 2](https://v2.tauri.app): `@tauri-apps/cli` `^2.8.0` ve `tauri` crate'i `2`; ön yüzde `@tauri-apps/api` `^2.8.0`
- Tauri eklentileri: `@tauri-apps/plugin-dialog` `^2.8.4` ve `@tauri-apps/plugin-opener` `^2.7.3` (JS), `tauri-plugin-dialog` `2.8.4` ve `tauri-plugin-opener` `2` (Rust)

**Arka uç (Rust, sürüm 2021 edition)**

- Pseudo-terminal oturumları için `portable-pty` `0.9`
- Git okuma ve yazma işlemleri için `git2` `0.20` (libgit2)
- Kaynak kullanımı için `sysinfo` `0.40.1`
- Dosya sistemi izleme için `notify` `7`
- `agents.toml` için `toml` `0.9`, ayrıca `serde` `1`, `serde_json` `1` ve `chrono` `0.4`
- Yalnızca Windows'a özgü Apps paneli kodu için `windows-sys` `0.61`

**Ön yüz (TypeScript)**

- React `^19.1.0` ve React DOM, TypeScript `~5.8.3`
- Vite `^6.3.5` ve `@vitejs/plugin-react` `^4.7.0`
- Editör ve fark görünümleri için [Monaco Editor](https://microsoft.github.io/monaco-editor/) `0.57.0`
- Terminaller için [xterm.js](https://xtermjs.org) `@xterm/xterm` `^5.5.0` ve `@xterm/addon-fit` `^0.10.0`
- Boyutlandırılabilir düzen için `react-resizable-panels` `^2.1.9`
- Geist ve Geist Mono yazı tipleri (`@fontsource-variable/geist` `^5.3.0`, `@fontsource-variable/geist-mono` `^5.3.0`)

**Testler ve CI**

- Vitest `^5.1.0` ile jsdom `^31.0.0`; Testing Library (`@testing-library/react` `^16.3.3`, `@testing-library/user-event` `^14.6.10`, `@testing-library/jest-dom` `^7.0.1`)
- `cargo test` ile Rust birim testleri
- `tauri-driver` ve Microsoft Edge WebDriver ile masaüstü duman testleri (yerelde çalışır, CI'da değil)
- CI ve sürüm derlemeleri için GitHub Actions

## Proje yapısı

```
src/                        React + TypeScript ön yüzü
  features/
    terminal/               terminal bölmeleri, Split ve Free düzenleri, gruplar, kaynak şeridi
    editor/                 Monaco editörü, dosya sekmeleri, hızlı açma, otomatik kaydetme
    explorer/               dosya gezgini ve klasör menüleri
    git/                    Git Changes, Git Graph, dal seçici, fark görünümleri
    app-panel/              uygulama pencerelerini barındıran sağ dock
    agent-usage/            yerel ajan kullanımı için kenar çubuğu paneli
    agents/                 alt ajan ağacı ve Agents yardım penceresi
    ai-setup/               MCP kurulum komutları
    bridge/                 ajanlardan gelen uygulama istekleri
    design/                 tasarım modu
    settings/               ayarlar penceresi
    releaseNotes/           uygulama içi sürüm notları (releases.json)
    workspace/              düzen kabuğu, kenar çubuğu, menüler
  components/               ortak arayüz parçaları
  shell/                    özel pencere başlık çubuğu
  styles/                   temalar ve genel CSS
src-tauri/                  Rust arka ucu (Tauri 2)
  src/lib.rs                uygulama kurulumu; Tauri komutları src/commands/ içinde
  src/commands/             Tauri komut işleyicileri
  src/terminal/             PTY oturumları, kabuk algılama, ajan profilleri, Job Object temizliği
  src/agents/               alt ajan başlatma, izleme ve izinler
  src/bridge/               MCP sunucularının bağlandığı yerel boru ya da soket
  src/design/               tasarım modu hedefleri ve turları
  src/settings_guard/       yerminal dışında değişen ayar dosyalarını kabul etmeden önce sorar
  src/git/                  libgit2 ile Git okuma ve yazma işlemleri
  src/git_remote/           sistemdeki git ile fetch, pull ve push, ayrıca GitHub yayımlama
  src/git_gate.rs           aynı anda çalışan Git okumalarının sayısını sınırlar
  src/app_panel/            tarayıcı uygulama pencerelerinin dock'a yerleştirilmesi (Windows)
  src/app_panel_apps/       hazır ve kullanıcı uygulamalarının kataloğu
  src/app_panel_rescue.rs   yerminal beklenmedik şekilde kapanırsa barındırılan pencereleri geri verir
  src/agent_usage/          yerel Codex CLI ve Claude Code kullanımı
  src/workspace_fs/         çalışma alanı dosya erişimi
  src/workspace_watch.rs    gezgin için dosya sistemi izleyicisi
  agents.toml               varsayılan ajan profilleri
tests/                      özellik bazında gruplanmış Vitest ön yüz testleri
  e2e/                      Windows masaüstü duman testleri
  config/                   derleme ve sürüm kontrolleri
docs/                       köprü protokolü (mcp-bridge-protocol.md) ve görseller
scripts/                    Tauri CLI sarmalayıcısı (tauri.mjs, tauri.ps1) ve İngilizce denetimi
.github/workflows/          CI (ci.yml) ve sürüm derlemeleri (release.yml)
```

### Nerelere bakmalı

- **Terminal davranışı**: `src/features/terminal/TerminalPane.tsx` (xterm.js) ve `src-tauri/src/terminal/` (oturumlar ve kabuklar).
- **Ajan profilleri**: `src-tauri/agents.toml` ve `src-tauri/src/terminal/profiles.rs` içindeki `load_agent_profiles`.
- **Alt ajanlar**: `src-tauri/src/agents/`, `src-tauri/src/bridge/agents.rs` ve `src/features/agents/`.
- **Editör**: `src/features/editor/CodeWorkspace.tsx` ve `MonacoCodeEditor.tsx`.
- **Git**: arayüz için `src/features/git/GitCard.tsx`, yerel işlemler için `src-tauri/src/git/`, fetch, pull ve push için `src-tauri/src/git_remote/`.
- **Apps paneli**: arayüz için `src/features/app-panel/AppPanelDock.tsx`, pencere barındırma için `src-tauri/src/app_panel/`, uygulama kataloğu için `src-tauri/src/app_panel_apps/`.
- **Ayarlar**: `src/features/settings/SettingsDialog.tsx`.
- **Temalar**: `src/styles/themes.css`.
- **Sürüm notları**: `src/features/releaseNotes/releases.json`. Uygulama sürümü `package.json`, `src-tauri/tauri.conf.json` ve `src-tauri/Cargo.toml` dosyalarında durur. `tests/config/release-check.test.ts` bunların birbiriyle uyumlu olduğunu denetler.

## Geliştirme

### Ön koşullar

- [Node.js](https://nodejs.org) 22 (CI'ın kullandığı sürüm)
- [rustup](https://rustup.rs) ile kurulan Rust araç zinciri. Windows'taki Tauri betiği bunu `%USERPROFILE%\.cargo\bin` içinde bekler.
- Windows için [Tauri 2 ön koşulları](https://v2.tauri.app/start/prerequisites/). MSVC C++ bileşenleriyle Visual Studio Build Tools kurun. Tauri betiği Visual Studio geliştirici kabuğunu yükler.
- MSI paketlemesi için Windows Script Host isteğe bağlı özelliği.
- Linux'ta Tauri'nin gerektirdiği sistem paketleri. Debian ya da Ubuntu'da: `sudo apt install build-essential curl wget file patchelf libssl-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev`. Linux'ta Tauri betiği `tauri` CLI'sını doğrudan çağırır; `npm ci` bunu kurar.

### Çalıştırma ve derleme

```sh
npm ci
npm run tauri dev                          # masaüstü uygulamasını geliştirme modunda çalıştırır
npm run frontend:dev                       # yalnızca Vite geliştirme sunucusu; yerel komutlar kullanılamaz
npm run build                              # ön yüzün tür denetimi ve derlemesi
npm run tauri -- build --bundles nsis,msi  # Windows kurulumları src-tauri/target/release/bundle/ içinde
npm run tauri -- build --bundles deb,appimage  # Linux paketleri src-tauri/target/release/bundle/ içinde
```

### Testler

```sh
npm run test:run         # ön yüz testleri, tek çalıştırma (CI'ın kullandığı komutun aynısı)
npm test                 # ön yüz testleri, izleme modunda
npm run release:check    # uygulama sürüm dosyaları ile sürüm notları uyumlu olmalı
cd src-tauri && cargo test --locked
cd src-tauri && cargo clippy --all-targets --locked
```

Masaüstü duman testleri, derlenmiş Windows çalıştırılabilir dosyasını `tauri-driver` ve Microsoft Edge WebDriver ile çalıştırır. Bu testler CI'da çalışmaz. Önce `npm run tauri -- build --no-bundle` ile çalıştırılabilir dosyayı derleyin, `tauri-driver` (`cargo install tauri-driver --locked`) kurun ve Microsoft Edge sürümünüze uyan bir Edge sürücüsü yükleyin. Ardından `npm run test:e2e` komutunu çalıştırın. Varsayılan olarak betik `src-tauri/target/release/yerminal.exe` dosyasını ve sürücüleri `%USERPROFILE%\.cargo\bin` içinde bekler. Bunu geçersiz kılan iki isteğe bağlı ortam değişkeni vardır:

- `YERMINAL_E2E_APP`: test edilecek yerminal çalıştırılabilir dosyasının yolu.
- `YERMINAL_E2E_NATIVE_DRIVER`: Edge sürümünüzle uyumlu bir `msedgedriver.exe` yolu. Cargo bin klasöründeki kopya güncel değilse kullanın.

## Katkıda bulunma

Sorunlar (issue) ve pull request'ler memnuniyetle karşılanır.

- **Dallar**: Özellik dallarını `develop` üzerinden açın ve pull request'leri `develop`'a gönderin. `main` yayımlanan kodu tutar.
- **Commit'ler**: İngilizce olarak [Conventional Commits](https://www.conventionalcommits.org) biçimini kullanın. Örneğin `fix(app-panel): keep free window inside the dock`.
- **Dil**: Kod, yorumlar, kullanıcıya görünen metinler, testler, dokümanlar, commit'ler, dallar, issue'lar ve pull request'ler İngilizcedir. CI'da çalışan `node scripts/check-english.mjs`, kısa istisna listesi (çevrilmiş README ve Unicode test verileri) dışında Türkçe metin bulursa başarısız olur.
- **Testler**: Bir davranışı değiştirmeden önce bir test ekleyin ya da güncelleyin. Pull request açmadan önce `npm run test:run` ve `cargo test --locked` komutlarını çalıştırın.
- **Büyük değişiklikler**: Yaklaşımı birlikte belirleyebilmemiz için önce bir issue açın.
- **Diğer platformlar**: yerminal'i Linux ya da macOS'ta çalıştırıyorsanız neyin bozulduğuna dair raporlar çok değerlidir.

## Durum ve sınırlar

yerminal erken bir sürümdür, pürüzler olabilir.

- Ana doğrulanan platform Windows'tur. Linux paketleri CI'da derlenir, Apps paneli orada henüz yoktur.
- Apps paneli Brave veya Microsoft Edge'e ve her uygulamanın kendi pencere davranışına bağlıdır. Taşınmayı ya da boyutlandırılmayı engelleyen uygulamalar dock'u tam olarak takip etmeyebilir.
- Gezgin dosya sistemi olaylarıyla güncellenir. Git görünümleri dosya sistemi olaylarıyla yenilenmez. Git Changes içindeki yenile düğmesiyle yeniden yükleyin.

## Lisans

[MIT](LICENSE)
