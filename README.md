<p align="center">
  <img src="web/public/org/MatchTrack_Logo_Full_Slogan.svg" width="520" alt="MatchTrack Online Logo" />
</p>

<p align="center">
  <strong>Die moderne Open-Source Plattform für Fußball-Videoanalyse, Taktik & Team-Organisation.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-14.1-black?style=for-the-badge&logo=next.js" alt="Next.js" />
  <img src="https://img.shields.io/badge/FastAPI-0.95.2-009688?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Python-3.10+-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python" />
  <img src="https://img.shields.io/badge/TypeScript-5.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/TailwindCSS-3.4-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white" alt="TailwindCSS" />
  <img src="https://img.shields.io/badge/YOLOv8-AI%20Tracking-FF6F00?style=for-the-badge&logo=opencv&logoColor=white" alt="YOLOv8" />
  <img src="https://img.shields.io/badge/PWA-Ready-39b068?style=for-the-badge&logo=pwa&logoColor=white" alt="PWA Ready" />
</p>

---

## 🌟 Übersicht & Vorschau

MatchTrack Online verbindet professionelle Videospielanalyse mit einfacher Teamorganisation. Entwickelt für Trainer, Analysten und Vereine, die ihre Spiele ohne teure Abo-Modelle auf eigener Infrastruktur (VPS oder lokal) analysieren möchten.

<p align="center">
  <img src="web/public/screenshots/desktop-1.png" width="85%" alt="MatchTrack Videoanalyse Dashboard" />
</p>

<table align="center" width="100%">
  <tr>
    <td width="60%" valign="top">
      <h3>🚀 Highlights auf einen Blick</h3>
      <ul>
        <li><strong>Dual-Video-Perspektiven:</strong> Standard- und Panorama-Videos synchron abspielen und im Player frei umschalten.</li>
        <li><strong>KI-Laufweg-Heatmaps (YOLOv8):</strong> Automatisches Spielertracking und Laufwege-Visualisierung ohne manuelle Markierung.</li>
        <li><strong>@-Mentions für Spieler:</strong> Szenenkommentare mit Spielern verknüpfen – erscheint automatisch in deren Profil.</li>
        <li><strong>Taktikboard & Squad Drawer:</strong> Interaktive Taktiktafel für Mannschaftsbesprechungen mit Aufstellungsexport.</li>
        <li><strong>Live-Streaming & Turnier-Center:</strong> RTMP-Livestreams mit Live-Scoreboard, Sponsoren-Overlays, Stream-Recording & MeinTurnierplan-Integration.</li>
        <li><strong>Trainer-Organizer:</strong> Spielpläne via fussball.de oder ICS importieren, Anwesenheiten erfassen, Wetter & Schulferien einsehen.</li>
        <li><strong>Smart Sharing & Passwortablauf:</strong> Spielzugriff mit Ablaufzeitpunkt für externe Gäste teilen.</li>
      </ul>
    </td>
    <td width="40%" align="center" valign="middle">
      <img src="web/public/screenshots/mobile-1.png" width="240" alt="MatchTrack Mobile App Ansicht" />
      <br />
      <em>📱 Vollwertige Mobile PWA App</em>
    </td>
  </tr>
</table>

---

## ⚡ Kernfunktionen

### 📹 Videoanalyse & Dual-Streaming
* **Multi-Stream Player:** Gleichzeitige Bereitstellung von **Standard-** (`📹 STD`) und **Panorama/Breitbild-** (`🏟️ PANO`) Videospuren mit synchronisierter Abspielposition (`currentTimeMs`).
* **Selektiver Spuraustausch:** Tausche oder ergänze einzelne Videospuren, ohne dass bestehende Notizen, Zeitstempel oder Zeichnungen verloren gehen.
* **Adaptives HLS-Streaming (ABR):** Automatische Skalierung (1080p, 720p, 480p) für flüssige Wiedergabe auch bei schwacher Mobilfunkverbindung.
* **Taktisches Zeichnen:** Pfeile, Zonen, Kreise und Freihandzeichnungen direkt auf Standbildern anfertigen und speichern.
* **Farbanpassungen & Fisheye:** Live-Regler für Helligkeit, Kontrast, Sättigung sowie Korrektur von Objektivkrümmungen.

### 📡 Live-Streaming & Turnier-Center
* **RTMP-Livestreaming:** Direkte Übertragung von Spielen inkl. Live-Scoreboard, Sponsoren-Overlays und optionaler Aufnahme (`Stream Recorder`).
* **Turnier-Integration:** Anbindung an *MeinTurnierplan.de* zur Live-Anzeige von Turnierplänen und Ergebnissen.
* **Gäste-Freigabe:** Livestreams lassen sich per separatem Link direkt mit Zuschauern teilen.

### 🤖 KI-Erkennung & Spielerprofile
* **KI-Highlights & Heatmaps:** GPU-/CPU-Worker erkennt automatisch spielrelevante Szenen, kalibriert das Spielfeld (`Field Calibration`) und generiert Spieler-Heatmaps via YOLOv8 & Supervision.
* **Spieler-Mentions:** Durch Eingabe von `@` im Kommentarfeld können Spieler markiert werden. Die Szene wird sofort im Spielerprofil unter *Video-Szenen* verlinkt.
* **Kader- & Anwesenheitsmanagement:** Schnelle Anwesenheitserfassung für Training und Spiele, DFB.net-CSV-Import, druckbare Spielerberichte sowie Einverständniserklärungen.

### 📅 Trainer-Organizer, Taktik & Training
* **Spielplan- & Kalender-Import:** Automatischer Import von Spielplänen über *fussball.de* sowie allgemeiner Termine via `.ics`-Dateien.
* **Kontextdaten & Push:** Integrierte Wettervorhersage, Schulferien-Übersicht und Web-Push-Benachrichtigungen.
* **Interaktives Taktikboard:** Aufstellungen, Spielsysteme, Animationen, Pfeile und Laufwege auf einem dynamischen Spielfeld vorbereiten.
* **Übungs- & Trainingsdatenbank:** Skizzen-Editor für Trainingsübungen inkl. Zeitkontrolle, Schwerpunktfiltern und druckbarem Trainingsplan-Export.

### 🔒 Sicherheit & Berechtigungen
* **Rollenbasiertes Rechtesystem:** Flexible Abstufung für *Viewer*, *Trainer*, *TeamAdmin* und *Admin*.
* **Gäste-Freigabe mit Ablaufdatum:** Teile Spiele per Passwort mit zeitlicher Befristung (z. B. 24h, 7 Tage, 30 Tage). Gäste erhalten eine fokussierte Vollbild-Ansicht ohne interne Trainer-Werkzeuge.

---

## 🛠️ Technologie-Stack

| Schicht | Technologie | Beschreibung |
| :--- | :--- | :--- |
| **Frontend** | [Next.js 14.1](https://nextjs.org/) (React 18) | App Router, Server Components & React.memo Optimierungen |
| **Styling & UI** | [TailwindCSS 3.4](https://tailwindcss.com/), [Preline UI](https://preline.co/) & [Lucide Icons](https://lucide.dev/) | Modernes, responsives Dark-Theme für Desktop & Mobile |
| **Video & Stream** | [Hls.js](https://github.com/video-dev/hls.js/), [Video.js](https://videojs.com/), HTML5 Canvas & WebGL | Adaptive Bitrate Streaming, Hardware-beschleunigtes Zeichnen & Fisheye-Korrektur |
| **Backend API** | [FastAPI 0.95.2](https://fastapi.tiangolo.com/) (Python 3.10+) | Asynchrones High-Performance REST API Gateway |
| **Datenbank** | [SQLAlchemy 2.0](https://www.sqlalchemy.org/) ORM | Unterstützt SQLite3 (Zero-Config) und MySQL / MariaDB |
| **KI / Computer Vision** | [Ultralytics YOLOv8](https://github.com/ultralytics/ultralytics), [Supervision](https://github.com/roboflow/supervision) & [OpenCV](https://opencv.org/) | Spielertracking, Spielfeld-Kalibrierung & Heatmaps |
| **PWA & Push** | `@ducanh2912/next-pwa` & `pywebpush` | Installierbare PWA (iOS, Android, Desktop) inkl. Web-Push-Benachrichtigungen |

---

## 🚀 Schnellstart & Installation

### Option 1: Lokale Installation (Entwicklung & Tests)
```bash
# 1. Repository klonen
git clone https://github.com/soko-grafik/MatchTrackOnline-Public.git
cd MatchTrackOnline-Public

# 2. Backend starten
cd backend
python -m venv venv
source venv/bin/activate  # Windows: venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000

# 3. Frontend starten (in neuem Terminal)
cd ../web
npm install
npm run dev
```
Öffne [http://localhost:3000](http://localhost:3000) im Browser.

---

### Option 2: Linux VPS / Server Deployment
Für den Produktivbetrieb mit Nginx, PM2 und Systemd steht eine ausführliche Schritt-für-Schritt-Anleitung bereit:

📖 **[Ausführliche Server-Installationsanleitung (VPS)](./docs/install_guide.md)**

---

## 📚 Dokumentation

Alle Detailanleitungen findest du im Ordner [`docs/`](./docs):

* 📘 **[Benutzerhandbuch (User Guide)](./docs/user_guide.md)** – Anleitung zu Videoanalyse, Taktikboard, Organizer & Rollen
* ⚙️ **[Systemanforderungen](./docs/requirements.md)** – Hardware- und VPS-Spezifikationen
* 🖥️ **[Lokales Setup](./docs/local_install_guide.md)** – Anleitung für Windows, macOS und Linux
* 🌐 **[VPS & Production Deployment](./docs/install_guide.md)** – Nginx, PM2 & Systemd Konfiguration

---

## 🔗 MatchTrack Ökosystem & Verwandte Repositories

* 🖥️ **[MatchTrackStitcher-Win](https://github.com/soko-grafik/MatchTrackStitcher-Win):** Windows-Desktop-Anwendung zum Zusammenfügen (Stitching) und Synchronisieren von Dual-Kamera-Aufnahmen zu nahtlosen Panorama-Videos (inkl. Audio-Synchronisation, SIFT Feature-Matching und Anti-Ghosting).
* 📷 **[MatchTrackOnline-DualCamRig](https://github.com/soko-grafik/MatchTrackOnline-DualCamRig):** Hardware-Setup und 3D-Druck-Vorlagen für ein stabiles Dual-Kamera-Rig (z. B. DJI Action Cams) zur optimalen Montage am Stativ oder Spielfeldrand für Panoramaaufnahmen.

---

## ☕ Support & Spenden

**MatchTrack Online** ist ein unabhängiges Projekt, das mit viel Herzblut für Trainer und Vereine entwickelt wird. Der Betrieb von Testservern, die Bereitstellung von Updates und die kontinuierliche Entwicklung neuer Funktionen erfordern jedoch viel Zeit und laufende Ressourcen.

Wenn dir die Plattform bei deiner Videoanalyse, Spielvorbereitung und Trainingsarbeit hilft und du die Weiterentwicklung unterstützen möchtest, freue ich mich riesig über deine Unterstützung und einen Kaffee!

<p align="center">
  <a href="https://paypal.me/soko21061983" target="_blank">
    <img src="https://img.shields.io/badge/Donate-PayPal.Me-00457C?style=for-the-badge&logo=paypal&logoColor=white" alt="Donate via PayPal.Me" />
  </a>
  &nbsp;&nbsp;
  <a href="https://paypal.me/soko21061983" target="_blank">
    <img src="https://img.shields.io/badge/Buy_Me_A_Coffee-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" alt="Buy Me A Coffee" />
  </a>
</p>

---

<p align="center">
  Made with ⚽ for coaches and teams.
</p>

