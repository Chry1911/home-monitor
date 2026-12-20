# Home Monitor

Widget per Windows e dashboard web per Proxmox e VM, PC, Synology e dispositivi della rete di casa.

## Installazione

1. Sul PC che resta acceso più spesso apri `HomeMonitor-Setup-2.1.0.exe` e scegli **Questo è il PC principale**.
2. Nella dashboard apri **Impostazioni** e collega Proxmox e Synology: i comandi per creare il token sono lì.
3. Su ogni altro PC apri lo stesso installer, scegli **Collega a un PC già attivo** e scrivi il codice creato in Impostazioni > Altri PC.

Il programma non ha una firma digitale: al primo avvio Windows può mostrare "PC protetto da Windows". Scegli *Ulteriori informazioni > Esegui comunque*.
Da telefono la dashboard si apre con `http://IP-DEL-PC-PRINCIPALE:8088`.

## Il widget

- Si trascina dalla barra del titolo e ricorda la posizione.
- Un clic su un host, una VM o un container apre o chiude i dettagli. La scelta resta memorizzata.
- In alto: puntina per tenerlo in primo piano, aggiornamento immediato, impostazioni.
- L'icona vicino all'orologio mostra o nasconde il widget; con il tasto destro trovi dashboard, tema chiaro o scuro e avvio con Windows.
- I dispositivi con la stella, nella pagina Dispositivi, compaiono alla voce "In casa".

## Da sapere

- **Spazio dentro le VM:** serve `qemu-guest-agent` nella VM e l'opzione QEMU Guest Agent attiva in Proxmox. Dopo averla attivata, spegni e riaccendi la VM.
- **Temperatura del nodo Proxmox:** l'API non la fornisce. In Impostazioni > Altri PC c'è il comando che installa l'agente sul nodo.
- **Container Docker:** installa l'agente Linux nella macchina con Docker aggiungendo `--docker` in fondo al comando. L'agente entra nel gruppo `docker`, che equivale a poteri di root su quella macchina.
- **Salute dei dischi Proxmox:** viene letta ogni 30 minuti, per non svegliare i dischi di continuo.
- **Temperature su Windows:** senza altri programmi si leggono i sensori ACPI, che su molti PC fissi mancano o restano fermi. Con LibreHardwareMonitor aperto e *Options > Remote Web Server* attivo, i valori arrivano da lì.
- **Smartphone:** usano un indirizzo casuale e spesso non dicono il nome, e in standby possono sparire per qualche minuto.
- **Password Synology errata:** il programma aspetta 30 minuti prima di riprovare, per non far scattare il Blocco automatico.

## Sicurezza

- Le impostazioni si cambiano solo dal PC principale, oppure da altri dispositivi se hai impostato una password.
- Senza password, chiunque sia nella tua rete può vedere la dashboard.
- Il traffico è HTTP, non cifrato: non aprire la porta 8088 sul router. Da fuori casa usa una VPN.
- I certificati di Proxmox e Synology vengono memorizzati al primo collegamento. Se cambiano, le credenziali non vengono inviate.
- Credenziali e storico stanno in chiaro sul PC principale, nella cartella `server` dei dati del programma dentro `%APPDATA%`.

## Server senza Windows

Il PC principale può essere anche un container LXC su Proxmox: copia la cartella, compresa `dist`, e avvia `node server.js` con Node 20 o successivo.
In quel caso imposta `dashboardPassword` in `config.json`, così puoi usare le impostazioni da un altro PC.

## Sviluppo

| Comando | Cosa fa |
|---|---|
| `npm install` | scarica gli strumenti |
| `npm run app` | avvia widget e dashboard |
| `npm test` | esegue i test |
| `npm run installer` | crea l'installer in `release/` (la cartella deve avere un percorso corto) |
| `npm run vendors` | scarica l'elenco IEEE dei produttori |
