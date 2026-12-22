import type { SiteCopy } from "./types.ts";

const it = {
  site: {
    tagline: "Tutte le funzioni di uno scanner, gratis. I tuoi file dove vuoi tu.",
    skipToContent: "Vai al contenuto",
    allTools: "Tutti gli strumenti",
    language: "Lingua",
    privacyTitle: "I file non lasciano mai il tuo browser",
    privacyBody: "Tutto avviene sul tuo dispositivo. Nessun upload, nessun account, nessun tracker, nessun cookie.",
    badges: { free: "Gratis", noSignup: "Senza registrazione", noWatermark: "Senza filigrana" },
    howItWorks: "Come funziona",
    stepN: "Passo {n}",
    faqTitle: "Domande e risposte",
    relatedTitle: "Strumenti correlati",
    specTitle: "Requisiti",
    breadcrumbHome: "Home",
    source: {
      official: "Fonte ufficiale",
      none: "Ancora nessun link ufficiale",
      verified: "Ultima verifica: {date}",
      notVerified: "Non ancora verificato: controlla il sito ufficiale prima dell'invio.",
    },
    cta: {
      title: "Conservalo insieme agli altri documenti",
      body: "Freedomscan è un'app scanner gratuita. Tutte le funzioni sono gratuite e i tuoi file sono normali PDF salvati dove scegli tu: sul telefono, sul tuo cloud personale o sul nostro.",
      save: "Salvalo nella tua libreria gratuita",
      app: "Scarica l'app",
    },
    footer: {
      about: "Gli strumenti di Freedomscan funzionano interamente nel browser. Nulla di ciò che apri qui viene caricato online.",
      license: "Open source con licenza AGPL-3.0",
      source: "Codice sorgente",
      languages: "Lingue",
      icpPending: "Registrazione ICP in corso",
    },
    notFound: {
      title: "Pagina non trovata",
      body: "Questa pagina non esiste o è stata spostata.",
      home: "Vai a tutti gli strumenti",
    },
  },
  home: {
    title: "Scanner e strumenti PDF gratuiti nel browser",
    description:
      "Trasforma foto in scansioni, metti fronte e retro di un documento su una pagina, crea fototessere, comprimi, unisci o converti PDF. Gratis e senza upload.",
    h1: "Scanner e strumenti PDF gratuiti che funzionano nel browser",
    lead: "Scansiona, crea fototessere e sistema i PDF senza installare nulla. I tuoi file restano sul tuo dispositivo.",
    scanTitle: "Scansione",
    pdfTitle: "PDF",
    idPhotoTitle: "Fototessere e foto per passaporto",
    idPhotoLead: "Una pagina per ogni formato ufficiale, con i requisiti elencati.",
    presetTitle: "Requisiti per il caricamento",
    presetLead: "Regole sui file per i siti ufficiali, con link alla fonte.",
    seeAll: "Vedi tutti",
    whyTitle: "Cosa rende diversi questi strumenti",
    why: [
      {
        title: "Privacy fin dalla progettazione",
        body: "I tuoi file vengono elaborati dal tuo browser. Non li riceviamo mai, quindi non possiamo perderli, leggerli o venderli.",
      },
      {
        title: "Gratis, senza sorprese",
        body: "Nessuna registrazione, nessuna email, nessuna filigrana, nessun limite di pagine, nessuna pubblicità.",
      },
      {
        title: "Open source",
        body: "Tutto il codice è pubblico con licenza AGPL-3.0, così chiunque può verificare cosa fa.",
      },
    ],
  },
  root: {
    title: "Freedomscan – scanner e strumenti PDF gratuiti",
    description:
      "Scanner e strumenti PDF gratuiti che funzionano nel browser, in 10 lingue. I file non lasciano mai il tuo dispositivo.",
    h1: "Scegli la lingua",
    lead: "Scanner e strumenti PDF gratuiti che funzionano nel browser. I file non lasciano mai il tuo dispositivo.",
  },
  tools: {
    photoToScan: {
      name: "Da foto a scansione",
      summary: "Trasforma la foto di una pagina scattata col telefono in una scansione pulita e dritta.",
      title: "Da foto a PDF scansionato: raddrizza e pulisci",
      description:
        "Trasforma la foto di un documento in una scansione pulita: trova i bordi, raddrizza la pagina, sbianca la carta e salva in PDF o JPG. Gratis, senza upload.",
      h1: "Trasforma una foto in un documento scansionato",
      lead: "Scatta o scegli la foto di una pagina. Troviamo i bordi, la raddrizziamo e la puliamo perché sembri scansionata.",
      steps: [
        "Scatta una foto della pagina o scegline una che hai già.",
        "Controlla il risultato e scegli un aspetto: automatico, colori, scala di grigi o bianco e nero.",
        "Scarica un PDF o un JPG.",
      ],
      faq: [
        {
          q: "Il mio documento viene caricato da qualche parte?",
          a: "No. La foto viene elaborata dal browser sul tuo dispositivo. Nulla viene inviato a noi o ad altri.",
        },
        {
          q: "Come ottengo il risultato migliore?",
          a: "Appoggia la pagina su una superficie scura e uniforme, fai in modo che occupi quasi tutta l'inquadratura ed evita ombre e riflessi. Funziona meglio con una luce naturale uniforme.",
        },
        {
          q: "Posso mettere più pagine in un unico PDF?",
          a: "Sì. Aggiungi tutte le foto che vuoi: ognuna diventa una pagina, nell'ordine mostrato.",
        },
        {
          q: "Il testo è ricercabile?",
          a: "Non con questo strumento web. L'app Freedomscan riconosce il testo sul tuo dispositivo e rende ricercabili le scansioni.",
        },
        {
          q: "È davvero gratis?",
          a: "Sì. Nessuna registrazione, nessuna filigrana, nessun limite di pagine. Freedomscan fa pagare solo lo spazio cloud e l'IA cloud opzionali nell'app.",
        },
      ],
      ui: {
        look: "Aspetto",
        filters: { auto: "Automatico", color: "Colori", grayscale: "Scala di grigi", bw: "Bianco e nero" },
        edgesFound: "Bordi trovati e pagina raddrizzata.",
        edgesNotFound:
          "Non è stato possibile trovare i bordi della pagina, quindi viene usata l'intera foto. Uno sfondo scuro e uniforme aiuta.",
        pageN: "Pagina {n}",
        tip: "Consiglio: appoggia la pagina su una superficie scura e uniforme ed evita le ombre.",
      },
    },
    idCardCopy: {
      name: "Carta d'identità fronte e retro su una pagina",
      summary: "Entrambi i lati di una tessera su un foglio A4 o Letter, a grandezza reale.",
      title: "Carta d'identità fronte e retro su un unico foglio",
      description:
        "Metti fronte e retro di carta d'identità o patente su un foglio A4 o Letter a grandezza reale, con filigrana facoltativa. In PDF o JPG. Gratis, senza upload.",
      h1: "Metti fronte e retro di una carta d'identità su una pagina",
      lead: "Aggiungi una foto del fronte e una del retro. Ritagliamo ogni lato al formato tessera (85,6 × 54 mm) e li mettiamo su un foglio che si stampa a grandezza reale.",
      steps: [
        "Scatta o scegli una foto del fronte, poi del retro.",
        "Scegli A4 o Letter e, se vuoi, aggiungi una filigrana.",
        "Scarica il PDF o il JPG e stampalo al 100%.",
      ],
      faq: [
        {
          q: "La tessera verrà stampata a grandezza reale?",
          a: "Sì, se stampi al 100% («Dimensioni effettive»). Nella finestra di stampa disattiva «Adatta alla pagina», altrimenti la stampante ridimensiona la pagina.",
        },
        {
          q: "Perché aggiungere una filigrana?",
          a: "Una riga come «Solo per la richiesta di affitto · 21/12/2026» sulla copia rende più difficile a chiunque riutilizzare il tuo documento per altri scopi.",
        },
        {
          q: "Funziona anche con patenti e altre tessere?",
          a: "Sì. Va bene qualsiasi tessera nel formato standard ID-1: carte d'identità, patenti di guida, permessi di soggiorno, tessere sanitarie e carte bancarie.",
        },
        {
          q: "Il mio documento viene caricato online?",
          a: "No. Le foto vengono elaborate nel browser e non lasciano mai il tuo dispositivo. Chiudi la scheda e non ci sono più.",
        },
      ],
      ui: {
        front: "Fronte",
        back: "Retro (facoltativo)",
        watermark: "Filigrana (facoltativa)",
        watermarkPlaceholder: "Solo per la richiesta di affitto",
        watermarkHint: "Scrivi a chi è destinata la copia e la data.",
        create: "Crea pagina",
        printNote:
          "Stampa al 100% («Dimensioni effettive»), non con «Adatta alla pagina», così la tessera viene stampata a grandezza reale.",
        cardNotFound:
          "Non è stato possibile trovare i bordi della tessera, quindi viene usata l'intera foto. Ritaglia la foto più vicino alla tessera o fotografala su una superficie scura e uniforme.",
      },
    },
    signature: {
      name: "Rimuovi sfondo dalla firma",
      summary: "La foto della tua firma diventa un PNG trasparente.",
      title: "Rimuovi lo sfondo dalla firma: PNG trasparente",
      description:
        "Fotografa la tua firma su carta e ottieni un PNG trasparente da inserire nei documenti. Regola sensibilità e colore dell'inchiostro. Gratis, senza upload.",
      h1: "Crea una firma trasparente da una foto",
      lead: "Firma su carta bianca, scatta una foto e ottieni la tua firma in PNG con sfondo trasparente.",
      steps: [
        "Firma su un foglio bianco senza righe e scatta una foto, oppure scegline una esistente.",
        "Regola sensibilità e colore dell'inchiostro finché non resta solo l'inchiostro.",
        "Scarica il PNG trasparente.",
      ],
      faq: [
        {
          q: "Come aggiungo il PNG a un PDF o a un documento Word?",
          a: "Inseriscilo come immagine. Dato che lo sfondo è trasparente, sul documento si vede solo l'inchiostro.",
        },
        {
          q: "Perché ci sono puntini grigi intorno alla firma?",
          a: "La trama della carta o le ombre sono state rilevate come inchiostro. Aumenta la sensibilità o rifai la foto con una luce uniforme.",
        },
        {
          q: "La mia firma viene salvata da qualche parte?",
          a: "No. Viene elaborata nel browser e non viene mai caricata online. Conserva il PNG in un posto sicuro, come faresti con un timbro.",
        },
        {
          q: "L'immagine di una firma ha valore legale?",
          a: "Dipende dal documento e dal paese. Molti moduli di uso quotidiano la accettano; alcuni contratti richiedono una firma elettronica qualificata. Se hai dubbi, chiedi al destinatario.",
        },
      ],
      ui: {
        sensitivity: "Sensibilità",
        sensitivityHint: "Aumentala se resta la trama della carta; abbassala se spariscono i tratti sottili.",
        inkColor: "Colore inchiostro",
        inks: { original: "Originale", black: "Nero", blue: "Blu" },
        trim: "Elimina lo spazio vuoto",
        previewLabel: "Firma su sfondo trasparente",
        tip: "Consiglio: usa una penna scura su carta bianca senza righe e scatta la foto con una luce uniforme.",
      },
    },
    compressPdf: {
      name: "Comprimi PDF",
      summary: "Riduci un PDF entro un limite come 200 KB o 1 MB.",
      title: "Comprimi PDF alla dimensione richiesta, in privato",
      description:
        "Riduci un PDF a meno di 200 KB, 500 KB, 1 MB o al limite di un modulo online. Il file non lascia il tuo dispositivo. Gratis, senza registrazione.",
      h1: "Comprimi un PDF alla dimensione che ti serve",
      lead: "Scegli il limite richiesto dal sito. Riduciamo le immagini delle pagine finché il file non rientra.",
      steps: [
        "Scegli il PDF da ridurre.",
        "Scegli una dimensione massima: 200 KB, 500 KB, 1 MB, 2 MB o una personalizzata.",
        "Scarica il PDF ridotto.",
      ],
      faq: [
        {
          q: "Perché non tutti i PDF scendono sotto i 200 KB?",
          a: "I documenti lunghi e le pagine piene di foto richiedono una quantità minima di dati per restare leggibili. Se il limite non si può raggiungere, te lo diciamo, ti diamo la versione più piccola e ti suggeriamo cosa provare, ad esempio dividere il file.",
        },
        {
          q: "Il testo resterà nitido?",
          a: "Il testo vero resta nitido e ricercabile, perché vengono compresse solo le immagini. Le pagine scansionate sono immagini, quindi perdono nitidezza man mano che il file diventa più piccolo.",
        },
        {
          q: "Il mio PDF viene caricato online?",
          a: "No. La compressione avviene nel browser e il file non lascia mai il tuo dispositivo, quindi va bene anche per documenti riservati.",
        },
        {
          q: "Il file originale viene modificato?",
          a: "No. Scarichi una nuova copia più piccola; l'originale resta com'è.",
        },
      ],
      ui: {
        target: "Dimensione massima",
        custom: "Personalizzata",
        customLabel: "Dimensione massima in KB",
        currentSize: "Dimensione attuale: {size}",
        alreadySmall: "Questo file è di {size}, già sotto il limite di {target}. Puoi usarlo così com'è.",
        compress: "Comprimi",
        achieved: "Fatto: {before} → {after}",
        notAchieved: "Non è stato possibile scendere sotto il limite di {target}. La versione più piccola è di {after}.",
        reasonTitle: "Perché",
        suggestionsTitle: "Cosa puoi provare",
        downloadSmallest: "Scarica la versione più piccola",
        note: "Creiamo un nuovo file; l'originale resta com'è.",
      },
    },
    pdfToWord: {
      name: "Da PDF a Word",
      summary: "Converti un PDF in un file .docx modificabile.",
      title: "Converti PDF in Word direttamente sul dispositivo",
      description:
        "Converti un PDF in un documento Word modificabile (.docx) nel browser. Mantiene il testo e l'impaginazione di base. Gratis, senza registrazione né upload.",
      h1: "Converti PDF in Word",
      lead: "Ottieni un .docx modificabile con il testo e l'impaginazione di base del tuo PDF. La conversione avviene sul tuo dispositivo.",
      steps: ["Scegli un PDF.", "Viene convertito nel browser.", "Scarica il documento Word (.docx)."],
      faq: [
        {
          q: "L'impaginazione sarà identica?",
          a: "Questo convertitore funziona sul dispositivo e mantiene testo, paragrafi e formattazione di base. Layout complessi, tabelle e caratteri particolari potrebbero richiedere qualche ritocco in Word.",
        },
        {
          q: "Può convertire PDF scansionati?",
          a: "Solo se il PDF ha un livello di testo. Una semplice scansione contiene solo immagini delle pagine: scansiona prima il documento con l'app Freedomscan, che riconosce il testo sul tuo dispositivo.",
        },
        {
          q: "Il file si apre in Google Docs, Pages e LibreOffice?",
          a: "Sì. Un file .docx si apre in Microsoft Word, Google Docs, Apple Pages e LibreOffice.",
        },
        {
          q: "Il mio PDF viene caricato online?",
          a: "No. Viene convertito nel browser e non lascia mai il tuo dispositivo.",
        },
      ],
      ui: {
        convert: "Converti in Word",
        scannedWarning:
          "Questo PDF sembra una scansione senza livello di testo, quindi il file Word potrebbe risultare quasi vuoto. Se lo scansioni prima con l'app Freedomscan, viene aggiunto il testo riconosciuto.",
        note: "Convertito sul tuo dispositivo: testo e impaginazione di base vengono mantenuti.",
      },
    },
    jpgToPdf: {
      name: "Da JPG a PDF",
      summary: "Unisci foto e immagini in un unico PDF.",
      title: "Da JPG a PDF: unisci le immagini in un unico PDF",
      description:
        "Converti immagini JPG, PNG, HEIC e WebP in un unico PDF. Riordina e ruota le pagine, scegli A4, Letter o le dimensioni dell'immagine. Gratis, senza upload.",
      h1: "Converti immagini JPG in PDF",
      lead: "Metti una o più immagini in un unico PDF, nell'ordine che preferisci. Funziona con JPG, PNG, HEIC e WebP.",
      steps: [
        "Scegli una o più immagini.",
        "Mettile in ordine, ruota quelle girate di lato e scegli un formato pagina.",
        "Scarica il PDF.",
      ],
      faq: [
        {
          q: "Posso unire molte foto in un unico PDF?",
          a: "Sì. Ogni immagine diventa una pagina, nell'ordine mostrato. Usa le frecce per cambiare l'ordine.",
        },
        {
          q: "Funziona con le foto dell'iPhone (HEIC)?",
          a: "Sì, nei browser che aprono i file HEIC, come Safari. Negli altri browser, esporta prima le foto in JPG.",
        },
        {
          q: "Le mie foto perderanno qualità?",
          a: "I file JPG e PNG vengono inseriti nel PDF così come sono. Gli altri formati e le foto che ruoti vengono salvati di nuovo in alta qualità.",
        },
        {
          q: "Le mie immagini vengono caricate online?",
          a: "No. Il PDF viene creato nel browser; le tue immagini non lasciano mai il tuo dispositivo.",
        },
      ],
      ui: {
        create: "Crea PDF",
        orderHint: "Le pagine seguono quest'ordine. Usa le frecce per spostarle.",
        formatsNote: "JPG, PNG, WebP e HEIC, se il browser lo supporta.",
      },
    },
    mergePdf: {
      name: "Unisci PDF",
      summary: "Unisci più PDF in un unico file.",
      title: "Unisci file PDF in uno solo, nel browser",
      description:
        "Unisci più file PDF in un unico documento, nell'ordine che scegli. Gratis, senza registrazione né filigrana. Tutto avviene sul tuo dispositivo.",
      h1: "Unisci file PDF",
      lead: "Unisci i PDF in un unico file, nell'ordine che scegli. Tutto avviene sul tuo dispositivo.",
      steps: ["Scegli due o più file PDF.", "Mettili nell'ordine che vuoi.", "Scarica il PDF unito."],
      faq: [
        {
          q: "C'è un limite di file o di pagine?",
          a: "Nessun limite fisso. Per i file molto grandi dipende dalla memoria del tuo dispositivo.",
        },
        {
          q: "Il testo resta selezionabile?",
          a: "Sì. Le pagine vengono copiate così come sono, quindi il testo resta selezionabile e ricercabile.",
        },
        {
          q: "Posso unire PDF protetti da password?",
          a: "Prima rimuovi la password. L'app Freedomscan può farlo per i PDF di cui conosci la password.",
        },
        {
          q: "I miei file vengono caricati online?",
          a: "No. Vengono uniti nel browser e non lasciano mai il tuo dispositivo.",
        },
      ],
      ui: {
        merge: "Unisci PDF",
        needTwo: "Aggiungi almeno due PDF.",
        orderHint: "I file vengono uniti in quest'ordine. Usa le frecce per spostarli.",
      },
    },
  },
  compressTo: {
    name: "Comprimi PDF a {size}",
    title: "Comprimi PDF a {size}: gratis, senza upload",
    description:
      "Ti serve un PDF di massimo {size} per un modulo online? Riducilo a {size} o meno direttamente nel browser. Gratis, senza registrazione né upload.",
    h1: "Comprimi un PDF a {size}",
    lead: "Scegli il tuo PDF e lo portiamo a {size} o meno, purché resti leggibile.",
    faqQ: "Ogni PDF si può comprimere a {size}?",
    faqA: "Quasi tutti sì. Documenti lunghi o pagine piene di foto potrebbero non stare in {size} restando leggibili. In quel caso ti spieghiamo perché, ti diamo la versione più piccola e ti suggeriamo alternative, come dividere il file.",
  },
  idPhoto: {
    index: {
      name: "Crea fototessere",
      summary: "Foto per passaporto, visto e documenti nei formati ufficiali.",
      title: "Fototessere e foto per passaporto in formato ufficiale",
      description:
        "Foto per passaporto, visto e documenti nel formato ufficiale del tuo paese. Cambia lo sfondo, controlla la testa, stampa un foglio 10×15. Gratis, senza upload.",
      h1: "Crea una fototessera o una foto per passaporto",
      lead: "Scegli il documento per cui ti serve la foto. Ogni formato ha la sua pagina con i requisiti ufficiali.",
      chooseSpec: "Scegli un formato",
    },
    page: {
      title: "Foto per {spec} da {size}, gratis",
      description:
        "Crea una foto per {spec} da {size}, sfondo {background}. Testa alla misura giusta, controlli e foglio 10×15 da stampare. Gratis, senza upload.",
      h1: "Foto per {spec} da {size}",
      lead: "Scatta o scegli una foto, allinea la testa e scarica una foto esattamente in questo formato, più un foglio 10×15 cm da stampare.",
    },
    steps: [
      "Scatta una foto davanti a una parete uniforme, oppure scegline una.",
      "Segna la sommità della testa, gli occhi e il mento, e scegli il colore dello sfondo.",
      "Rivedi i controlli, poi scarica la foto o il foglio 10×15 da stampare.",
    ],
    faq: [
      {
        q: "La mia foto verrà accettata?",
        a: "Ritagliamo la foto al formato ufficiale e controlliamo dimensione e posizione della testa e sfondo, ma la decisione finale spetta all'ufficio che riceve la foto. Leggi i requisiti ufficiali collegati in questa pagina.",
      },
      {
        q: "Posso stamparla a casa o in un negozio di fotografia?",
        a: "Sì. Scarica il foglio 10×15 cm (4×6 pollici), stampalo al 100% su carta fotografica, a casa o in un negozio di fotografia, poi ritaglia lungo le linee.",
      },
      {
        q: "I volti vengono ritoccati?",
        a: "No. La maggior parte delle regole ufficiali vieta il ritocco, quindi ci limitiamo a ritagliare, ridimensionare e sostituire lo sfondo.",
      },
      {
        q: "La mia foto viene caricata online?",
        a: "No. Tutto avviene nel browser e la tua foto non lascia mai il tuo dispositivo.",
      },
    ],
    sizeFaqQ: "Che dimensioni ha la foto per {spec}?",
    sizeFaqA: "{size}{pixels}, sfondo {background}.",
    specLabel: "{purpose} ({country})",
    purposes: {
      passport: "passaporto",
      visa: "visto",
      passport_visa: "passaporto e visto",
      id_card: "carta d'identità",
      resume: "curriculum",
      drivers_license: "patente di guida",
      residence_permit: "permesso di soggiorno",
      exam: "iscrizione agli esami",
      general: "documenti",
    },
    regionNames: { schengen: "Area Schengen", eu: "UE", hk: "Hong Kong" },
    backgrounds: {
      white: "bianco",
      off_white: "bianco sporco",
      light_gray: "grigio chiaro",
      light: "chiaro e uniforme",
      blue: "blu",
      red: "rosso",
    },
    table: {
      size: "Formato",
      pixels: "Pixel (foto digitale)",
      dpi: "Risoluzione",
      headHeight: "Altezza della testa (dal mento alla sommità dei capelli)",
      eyeLine: "Linea degli occhi (dal bordo inferiore)",
      background: "Sfondo",
      glasses: "Occhiali",
      fileSize: "Dimensione del file (foto digitale)",
      notes: "Note",
    },
    glassesAllowed: "Consentiti",
    glassesNotAllowed: "Non consentiti",
    rangeMm: "{min}–{max} mm",
    rangeBytes: "{min}–{max}",
    upTo: "fino a {max}",
    atLeast: "almeno {min}",
    ui: {
      guidesTitle: "Allinea la testa",
      guidesHint:
        "Trascina ogni linea, oppure selezionala e usa i tasti freccia: sommità dei capelli, occhi, mento e centro del viso.",
      guideTop: "Sommità della testa",
      guideEyes: "Occhi",
      guideChin: "Mento",
      guideCenter: "Centro del viso",
      background: "Colore dello sfondo",
      make: "Crea la foto",
      resultTitle: "La tua foto",
      checksTitle: "Controlli",
      status: { pass: "Superato", warn: "Da verificare", unknown: "Non verificabile" },
      checks: {
        head_height: "Dimensione della testa",
        eye_position: "Posizione degli occhi",
        background_uniform: "Sfondo uniforme",
        shadow: "Ombre",
        glasses: "Occhiali",
        centered: "Centratura",
        resolution: "Risoluzione",
      },
      acceptanceNote: "L'accettazione della foto spetta all'ufficio che la riceve.",
      downloadPhoto: "Scarica la foto (JPG)",
      downloadSheet: "Scarica il foglio 10×15 da stampare",
      sheetNote:
        "Stampa il foglio al 100% su carta fotografica 10×15 cm (4×6 pollici), poi ritaglia lungo le linee.",
      noRetouch: "Non ritocchiamo i volti: le regole ufficiali non lo consentono.",
      glassesOff: "Togli gli occhiali per questa foto.",
      expression: "Guarda l'obiettivo con espressione neutra, bocca chiusa e occhi aperti.",
    },
  },
  presets: {
    index: {
      name: "Requisiti per il caricamento",
      summary: "Regole sui file per i siti ufficiali, con verifica.",
      title: "Requisiti per caricare file sui siti ufficiali",
      description:
        "Limiti di dimensione, formato e pagine per i portali di visti, immigrazione ed enti pubblici, con fonti ufficiali. Controlla e sistema i file nel browser.",
      h1: "Requisiti per il caricamento dei file",
      lead: "Cosa accetta ogni sito, con il link alla fonte ufficiale e la data del nostro ultimo controllo. Verifica i tuoi file prima di caricarli.",
    },
    page: {
      title: "{name}: dimensione e formato dei file",
      description:
        "{name} accetta {formats}, fino a {maxFile} per file. Controlla e sistema i file nel browser: comprimi, converti o dividi. Restano sul tuo dispositivo.",
      descriptionNoLimit:
        "{name} accetta {formats}. Confronta i tuoi file con le regole e sistemali nel browser: comprimi, converti o dividi. Restano sul tuo dispositivo.",
      h1: "{name}: requisiti per il caricamento dei file",
      lead: "Confronta i tuoi file con queste regole e sistemali sul tuo dispositivo prima di caricarli.",
    },
    steps: [
      "Scegli i file che vuoi caricare.",
      "Guarda quali regole rispetta ogni file e sistema il resto: comprimi, converti o dividi.",
      "Scarica i file sistemati e caricali sul sito ufficiale.",
    ],
    faq: [
      {
        q: "Questi requisiti sono ufficiali?",
        a: "Provengono dalla fonte ufficiale collegata in questa pagina, con la data del nostro ultimo controllo. I siti cambiano le loro regole, quindi controlla la pagina ufficiale prima dell'invio.",
      },
      {
        q: "E se il mio file è troppo grande?",
        a: "Usa «Comprimi» per ridurre un PDF sotto il limite. Se ancora non rientra, dividilo in più file, se il sito lo consente.",
      },
      {
        q: "Freedomscan invia qualcosa al posto mio?",
        a: "No. Ti aiutiamo solo a preparare i file. Li carichi tu sul sito ufficiale.",
      },
      {
        q: "I miei file vengono caricati su Freedomscan?",
        a: "No. Controlli e correzioni avvengono nel browser; i tuoi file non lasciano mai il tuo dispositivo.",
      },
    ],
    table: {
      formats: "Formati accettati",
      maxFile: "Dimensione massima per file",
      maxTotal: "Dimensione massima totale",
      maxPages: "Numero massimo di pagine per file",
      color: "Colore",
      dpi: "Risoluzione",
      paper: "Formato carta",
      combine: "File",
      naming: "Nome del file",
      notes: "Note",
    },
    colors: { color: "A colori", grayscale: "Scala di grigi", bw: "Bianco e nero", any: "Qualsiasi" },
    papers: { A4: "A4", Letter: "US Letter", any: "Qualsiasi" },
    combine: { single_file: "Tutto in un unico file", file_per_item: "Un file per documento", any: "Indifferente" },
    noLimit: "Nessun limite indicato",
    dpiRange: "{min}–{max} dpi",
    dpiMin: "almeno {min} dpi",
    dpiMax: "fino a {max} dpi",
    ui: {
      checkTitle: "Controlla i tuoi file",
      allGood: "Rispetta le regole indicate.",
      formatBad: "I file {type} non sono accettati. Consentiti: {formats}.",
      sizeBad: "{size} supera il limite di {max} per file.",
      pagesBad: "{pages} pagine; il limite è di {max} per file.",
      totalBad: "Insieme questi file occupano {size}; il limite è di {max}.",
      combineHint: "Questo sito vuole tutto in un unico file.",
      pagesUnknown: "Impossibile contare le pagine.",
      fixCompress: "Comprimi a {max}",
      fixSplit: "Dividi in file da {max} pagine",
      fixConvert: "Converti in PDF",
      fixCombine: "Unisci in un unico PDF",
    },
  },
  ui: {
    chooseFile: "Scegli un file",
    chooseFiles: "Scegli i file",
    takePhoto: "Scatta una foto",
    dropHint: "oppure trascina qui i file",
    addMore: "Aggiungi altri",
    remove: "Rimuovi",
    moveUp: "Sposta su",
    moveDown: "Sposta giù",
    rotate: "Ruota",
    startOver: "Ricomincia",
    download: "Scarica",
    downloadPdf: "Scarica PDF",
    downloadJpg: "Scarica JPG",
    downloadPng: "Scarica PNG",
    downloadDocx: "Scarica file Word",
    working: "Elaborazione in corso…",
    loadingEngine: "Preparazione dello strumento in corso. Succede solo la prima volta.",
    ready: "{name} è pronto.",
    pages: { one: "{count} pagina", other: "{count} pagine" },
    files: { one: "{count} file", other: "{count} file" },
    notPdf: "{name} non è un PDF. Scegli un file .pdf.",
    notImage: "{name} non è un'immagine che questo browser può aprire. Prova con JPG o PNG.",
    encrypted: "{name} è protetto da password. Rimuovi prima la password.",
    genericError:
      "Qualcosa è andato storto con questo file. Non è stato caricato online: si trova ancora solo sul tuo dispositivo. Riprova o prova con un altro file.",
    comingSoonTitle: "Quasi pronto",
    comingSoonBody:
      "Stiamo completando questo strumento, che funzionerà qui a breve. Il tuo file è rimasto sul tuo dispositivo.",
    paperSize: "Formato pagina",
    paperFit: "Come l'immagine",
    paperA4: "A4",
    paperLetter: "Letter",
    sizeChange: "{before} → {after}",
    keepInLibrary: "Vuoi tenere tutto in ordine?",
    keepInLibraryLink: "Salvalo nella tua libreria gratuita di Freedomscan",
    privacyInline: "Elaborato su questo dispositivo. Nessun file viene inviato.",
    preview: "Anteprima",
    fileItem: "{name}, {size}",
  },
} satisfies SiteCopy;

export default it;
