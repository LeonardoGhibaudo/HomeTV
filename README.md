# HomeTV

**Trasforma un vecchio PC Linux con CasaOS in una Smart TV elegante e leggerissima, in stile Apple TV (tvOS) e Google TV.**

HomeTV è un launcher desktop a schermo intero costruito con **Tauri v2, React, TypeScript e Tailwind CSS**, progettato fin dal primo giorno per girare su hardware datato con pochissima RAM — mentre **CasaOS**, Docker, Jellyfin e gli altri servizi domestici girano in background.

---

## Il concetto di HomeTV

Molti home server domestici girano su vecchi mini-PC, laptop riciclati o desktop collegati alla TV del salotto via HDMI con Linux e **CasaOS**. Usare un desktop tradizionale dal divano con mouse e tastiera è scomodo, mentre i launcher basati su Electron consumano centinaia di MB di RAM preziosa.

**HomeTV** risolve entrambi i problemi:
- **Zero Electron, minima RAM**: usa la WebView di sistema tramite **Tauri v2** e un backend **Rust** compilato con profilo `opt-level = "z"`, LTO e sole 3 dipendenze principali (`tauri`, `serde`, `serde_json`).
- **Esperienza da salotto (10-foot UI)**: si apre direttamente a **schermo intero** con una breve animazione di avvio, navigabile al 100% da **controller Xbox (Gamepad API)**, telecomando/tastiera o mouse.
- **Estetica Apple TV (tvOS) + Liquid Glass**: sfondo cinematografico di **Tokyo al crepuscolo** con **Depth Effect reale sull'orologio** (le cifre scorrono dietro la cuspide della Tokyo Tower), riga superiore **Top Shelf**, card 16:9 in vetro traslucido con animazioni GPU-composited (`transform` e `opacity`) e indicatore discreto di stato **Rete / CasaOS**.
- **Espandibile come una Google TV**: oltre ai preset pronti (**Jellyfin**, **YouTube TV** con User-Agent Smart TV, **CasaOS**), include uno **Store integrato** per installare app Linux reali (`flatpak`, `apt`, `dnf`, `pacman`) o preset Web App TV, e un importatore automatico delle app Linux già presenti sul PC (`.desktop`).

---

## Funzionalità principali

- **Schermo intero automatico e Startup Splash**: animazione di avvio Liquid Glass fluida e saltabile con qualsiasi tasto/pulsante.
- **Sfondo Tokyo Aerial + Depth Effect**: orologio digitale integrato dietro la Tokyo Tower; consuma ~0% CPU a riposo.
- **Top Shelf & Griglia 16:9 Liquid Glass**: focus fluido con sollevamento e glow basato sul colore dell'app, ottimizzato per GPU integrate datate.
- **Store & Gestione App (`apps.json`)**:
  - **Catalogo & Store**: 20 app pronte tra Web App TV (Jellyfin, Emby, Plex, YouTube TV, Twitch, Spotify, Netflix, Prime Video, ecc.) e app Linux native installabili via Flatpak o gestore pacchetti di sistema.
  - **Importazione `.desktop`**: rileva automaticamente le applicazioni Linux installate sul sistema XDG e le aggiunge con un clic.
  - **Modulo manuale**: aggiungi qualsiasi URL in modalità `kiosk_url` (con User-Agent personalizzabile, es. Smart TV) o qualsiasi eseguibile Linux (`command`, es. `jellyfin-media-player`).
- **Navigazione completa**:
  - **Tastiera / Telecomando**: `↑ ↓ ← →` per navigare, `Invio` per avviare, `Esc` per tornare indietro/chiudere modali, `A` o `+` per aprire lo Store/Aggiungi App, `Canc` per rimuovere la card selezionata, `F11` per attivare/disattivare lo schermo intero.
  - **Controller Xbox (Gamepad API)**: D-Pad / Stick sinistro per navigare, `A` per avviare, `B` per tornare indietro, `Y` per aprire Aggiungi App / Store. Il polling del controller si attiva **solo** quando un gamepad è collegato.
- **Avvio ottimizzato per poca RAM**:
  - Le Web App (`kiosk_url`) vengono lanciate in Chromium/Chrome/Brave con `--kiosk --app=...` e flag a basso consumo (`--renderer-process-limit=2`, `--disable-extensions`, `--disable-sync`, `--disable-background-networking`), con fallback automatico su Firefox `--kiosk`.
  - Stato **Rete** e **CasaOS** (`127.0.0.1:80`) verificato con probe TCP concorrenti a basso overhead e cache TTL da 10 secondi.

---

## Installazione su Linux

Scarica l'ultima versione dalla pagina **[Releases](../../releases)**:

### Opzione 1 — AppImage (universale, consigliata)
```bash
chmod +x HomeTV_*_amd64.AppImage
./HomeTV_*_amd64.AppImage
```

### Opzione 2 — Pacchetto `.deb` (Debian / Ubuntu / CasaOS)
```bash
sudo apt install ./HomeTV_*_amd64.deb
```

### Requisiti consigliati su Linux
Per aprire le Web App (`kiosk_url`) in modalità schermo intero, assicurati di avere Chromium (o Chrome/Brave/Firefox) installato:
```bash
sudo apt update && sudo apt install -y chromium
```

Per installare app Linux direttamente dallo Store integrato, è consigliato `flatpak` (in alternativa HomeTV rileva automaticamente `apt`, `dnf` o `pacman`).

---

## Configurazione (`apps.json`)

Al primo avvio, HomeTV crea automaticamente il file di configurazione in:
```
~/.config/com.hometv.launcher/apps.json
```

Puoi modificarlo direttamente dalla UI oppure a mano. Esempio di struttura (vedi anche [`apps.example.json`](./apps.example.json)):
```json
[
  {
    "id": "jellyfin",
    "name": "Jellyfin",
    "description": "La tua libreria locale di film, serie TV e musica senza limiti.",
    "icon": "jellyfin",
    "type": "kiosk_url",
    "target": "http://localhost:8096",
    "accent": "#00A4DC"
  },
  {
    "id": "youtube-tv",
    "name": "YouTube TV",
    "description": "Interfaccia Smart TV ottimizzata per telecomando e controller.",
    "icon": "youtube",
    "type": "kiosk_url",
    "target": "https://www.youtube.com/tv",
    "user_agent": "Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36",
    "accent": "#FF2438"
  },
  {
    "id": "casaos",
    "name": "CasaOS",
    "description": "Pannello di controllo del server domestico, Docker e archiviazione.",
    "icon": "casaos",
    "type": "kiosk_url",
    "target": "http://localhost",
    "accent": "#2496ED"
  }
]
```

### Variabili d'ambiente opzionali
- `HOMETV_APPS_FILE`: percorso personalizzato per `apps.json`.
- `HOMETV_BROWSER`: percorso o nome del browser da usare per le app `kiosk_url` (es. `chromium`, `google-chrome`, `firefox`).

---

## Compilazione da sorgente

### Dipendenze di sistema su Debian / Ubuntu / CasaOS
```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

### Comandi di sviluppo e build
```bash
# Installa le dipendenze frontend
npm install

# Avvio in modalità sviluppo
npm run tauri dev

# Test unitari backend Rust
cargo test --manifest-path src-tauri/Cargo.toml

# Build di produzione (.AppImage, .deb, .rpm su Linux)
npm run tauri build
```

---

## Licenza

Distribuito sotto licenza [MIT](./LICENSE).
