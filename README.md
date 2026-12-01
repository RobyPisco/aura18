# AURA 18

**A live suite for the Behringer X Air XR18 digital mixer**: personal in-ear monitoring from the musicians' phones, backing tracks, setlist, music stand and teleprompter. One computer runs it, and every device on the stage Wi-Fi uses it from the browser.

*Italiano più sotto: [vai alla sezione in italiano](#italiano).*

<p align="center">
  <img src="docs/screenshots/stage-setlist.png" alt="AURA 18 on the PC: setlist with the backing tracks bar" width="68%">
  &nbsp;
  <img src="docs/screenshots/phone-monitor.png" alt="A musician's personal in-ear mix on the phone" width="24%">
</p>

> AURA 18 is an independent project. It is not affiliated with, endorsed by or connected to Behringer or Music Tribe. "Behringer", "X Air" and "XR18" are trademarks of their owners and are used only to say which mixer AURA 18 works with.

## What it does

- **Personal monitoring.** Each musician pairs a phone with the band PIN and controls their own mix: their channels on top, "More me", groups (e.g. the whole drum kit on one fader), pan on stereo in-ears. The sound engineer prepares **in-ear templates** before the gig: what each musician sees, what they can touch and the starting mix.
- **Backing tracks.** Three mono files per song (backing, click, cue), WAV or MP3, exported from your DAW. AURA plays them on the XR18 USB outputs: click and cue on channel 5 (in-ears only), the backing track on channel 6 (in-ears and PA). The singer holds Play for one second to start. Medleys, safety checks (the click never goes to the PA), and a spoken announcement of the next song in the in-ears.
- **Setlist, music stand and teleprompter.** The lyrics follow the backing track through time anchors; PDF sheet music with synced handwritten notes; Bluetooth page-turn pedals.
- **Mixer.** Channel strips, EQ with live RTA, dynamics, FX rack, routing, snapshots, X-Air Edit `.scn` scenes, profiles, undo per person and "Restore all".
- **More.** 18-track recorder and virtual soundcheck, tuner and analyser, sampler pads, DMX/Art-Net lights, MIDI.
- **Languages.** Italian, English and Spanish; every device picks its own.

## Screenshots

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/phone-monitor.png" alt="Personal monitor mix on a phone"><br><sub><b>Personal mix on the phone.</b> Big faders, mute, "More me".</sub></td>
    <td width="33%"><img src="docs/screenshots/phone-settings.png" alt="Musician's mix settings on a phone"><br><sub><b>Your mix.</b> Star your channels, hide the ones you don't need, make groups; the language is chosen here too.</sub></td>
    <td width="33%"><img src="docs/screenshots/phone-stage.png" alt="Stage view with the backing tracks on a phone"><br><sub><b>The singer's phone.</b> Hold Play for one second to start the backing tracks.</sub></td>
  </tr>
</table>

| | |
|---|---|
| ![In-ear templates](docs/screenshots/iem-templates.png)<br><sub><b>In-ear templates.</b> The sound engineer decides before the gig what each in-ear mix shows and allows.</sub> | ![Teleprompter](docs/screenshots/teleprompter.png)<br><sub><b>Teleprompter.</b> The lyrics follow the backing track through time anchors.</sub> |
| ![Music stand](docs/screenshots/music-stand.png)<br><sub><b>Music stand.</b> Chords, transposition per instrument, handwritten notes, Bluetooth pedals.</sub> | ![Setlist](docs/screenshots/stage-setlist.png)<br><sub><b>Setlist and backing tracks.</b> Repertoire, setlists with breaks and encores, print.</sub> |
| ![Mixer](docs/screenshots/mixer.png)<br><sub><b>Mixer console.</b> Every channel of the XR18, with meters and EQ curves.</sub> | ![Channel view](docs/screenshots/channel.png)<br><sub><b>Channel view.</b> Parametric EQ over the live RTA.</sub> |

*Screenshots taken in demo mode, with the example songs that ship with AURA 18.*

## Requirements
- Windows 10 or 11 (64-bit) on the computer connected to the mixer.
- A Behringer XR18 on the same network (Ethernet or Wi-Fi) for the mixer control.
- For backing tracks and recording: the XR18 connected with the USB cable and the **"X-AIR USB Audio Driver"** from the [official XR18 page](https://www.behringer.com/products/0605-AAD). The installer warns you if it is missing.
- Phones and tablets: any recent browser on the same network.

## Install

Download `AURA18-Setup-x.y.z.exe` from the [Releases](../../releases) page and run it. It installs everything needed (including its own Node.js), opens the firewall for the band's phones, and can start AURA 18 when the PC starts. Your data stays in `%APPDATA%\AURA 18`; backing tracks go in `Documents\AURA 18\Basi`.

**Change the default band PIN (1818)** in *Band / QR & PIN* before using AURA 18 on a network you do not control.

## Development

```sh
npm install
npm run build      # shared + server + client
npm run dev        # server and client with live reload
npm test           # server tests (node:test)
npm run installer  # Windows installer (needs Inno Setup 6)
```

Monorepo: `shared/` (types, mixer maths, translations), `server/` (Node.js: XR18 OSC, backing track player, REST + WebSocket), `client/` (React + Vite + Tailwind).

**Translations.** Every visible text is written in Italian in the code and wrapped in `tr()`; the Italian sentence is the key of the English and Spanish dictionaries in `shared/src/i18n/`. `node scripts/i18n.mjs todo <out.json>` lists the texts still to translate; a test fails if any is missing.

## License

[GNU GPL v3.0](LICENSE). You may use, study, change and share AURA 18; if you distribute a modified version, you must share its source code under the same license.

---

## Italiano

**Una suite live per il mixer digitale Behringer X Air XR18**: monitoraggio personale in cuffia dai telefoni dei musicisti, basi, scaletta, leggio e gobbo. Gira su un computer, e ogni dispositivo collegato al Wi-Fi del palco la usa dal browser.

> AURA 18 è un progetto indipendente, senza alcun legame con Behringer o Music Tribe. I marchi "Behringer", "X Air" e "XR18" appartengono ai rispettivi proprietari e sono citati solo per indicare con quale mixer funziona AURA 18.

### Cosa fa

- **Monitor personali.** Ogni musicista abbina il telefono con il PIN della band e regola il proprio mix: i suoi canali in cima, "Più me", gruppi (per esempio tutta la batteria su un fader), pan sulle in-ear stereo. Il fonico prepara prima del concerto i **modelli in-ear**: cosa vede ogni musicista, cosa può toccare e il mix di partenza.
- **Basi.** Tre file mono per brano (base, click, cue), in WAV o MP3, esportati dal tuo programma di registrazione. AURA li suona sulle uscite USB dell'XR18: click e cue sul canale 5 (solo cuffie), la base sul canale 6 (cuffie e impianto). Il cantante tiene premuto Play per un secondo. Medley, controlli di sicurezza (il click non va mai all'impianto) e annuncio vocale del brano successivo in cuffia.
- **Scaletta, leggio e gobbo.** Il testo segue la base tramite le ancore a tempo; spartiti PDF con note a mano sincronizzate; pedali Bluetooth per girare pagina.
- **Mixer.** Canali, EQ con RTA, dinamiche, effetti, routing, snapshot, scene `.scn` di X-Air Edit, profili, annulla per persona e "Ripristina tutto".
- **E poi.** Registratore a 18 tracce e soundcheck virtuale, accordatore e analizzatore, campionatore, luci DMX/Art-Net, MIDI.
- **Lingue.** Italiano, inglese e spagnolo; ogni dispositivo sceglie la sua.

### Schermate

Le schermate sono nella [sezione Screenshots](#screenshots) qui sopra (l'app è mostrata in inglese; si usa anche in italiano e spagnolo).

### Requisiti

- Windows 10 o 11 a 64 bit sul computer collegato al mixer.
- Un Behringer XR18 sulla stessa rete (cavo o Wi-Fi) per il controllo del mixer.
- Per basi e registrazione: l'XR18 collegato con il cavo USB e il driver **"X-AIR USB Audio Driver"** dalla [pagina ufficiale dell'XR18](https://www.behringer.com/products/0605-AAD). L'installer ti avvisa se manca.
- Telefoni e tablet: un browser recente sulla stessa rete.

### Installazione

Scarica `AURA18-Setup-x.y.z.exe` dalla pagina [Releases](../../releases) e avvialo. Installa tutto il necessario (anche il suo Node.js), apre il firewall per i telefoni della band e può avviare AURA 18 all'accensione del PC. I tuoi dati restano in `%APPDATA%\AURA 18`; le basi vanno in `Documenti\AURA 18\Basi`.

**Cambia il PIN predefinito della band (1818)** in *Band / QR & PIN* prima di usare AURA 18 su una rete che non controlli.

### Licenza

[GNU GPL v3.0](LICENSE): puoi usare, studiare, modificare e condividere AURA 18; se distribuisci una versione modificata, devi condividerne il codice con la stessa licenza.
