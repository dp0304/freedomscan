import type { SiteCopy } from "./types.ts";

const de = {
  site: {
    tagline: "Alle Scanfunktionen kostenlos. Ihre Dateien dort, wo Sie sie haben möchten.",
    skipToContent: "Zum Inhalt springen",
    allTools: "Alle Tools",
    language: "Sprache",
    privacyTitle: "Dateien verlassen nie Ihren Browser",
    privacyBody: "Alles läuft auf Ihrem Gerät. Kein Upload, kein Konto, keine Tracker, keine Cookies.",
    badges: { free: "Kostenlos", noSignup: "Ohne Anmeldung", noWatermark: "Ohne Wasserzeichen" },
    howItWorks: "So funktioniert es",
    stepN: "Schritt {n}",
    faqTitle: "Fragen und Antworten",
    relatedTitle: "Ähnliche Tools",
    specTitle: "Anforderungen",
    breadcrumbHome: "Startseite",
    source: {
      official: "Offizielle Quelle",
      none: "Noch kein offizieller Link",
      verified: "Zuletzt geprüft am {date}",
      notVerified: "Noch nicht geprüft – bitte sehen Sie vor dem Einreichen auf der offiziellen Website nach.",
    },
    cta: {
      title: "Zusammen mit Ihren übrigen Dokumenten aufbewahren",
      body: "Freedomscan ist eine kostenlose Scanner-App. Alle Funktionen sind kostenlos, und Ihre Dateien sind normale PDFs, gespeichert an einem Ort Ihrer Wahl: auf Ihrem Smartphone, in Ihrem eigenen Cloud-Speicher oder in unserem.",
      save: "In Ihrer kostenlosen Bibliothek speichern",
      app: "App herunterladen",
    },
    footer: {
      about: "Die Tools von Freedomscan laufen vollständig in Ihrem Browser. Nichts, was Sie hier öffnen, wird hochgeladen.",
      license: "Open Source unter AGPL-3.0",
      source: "Quellcode",
      languages: "Sprachen",
      icpPending: "ICP-Registrierung läuft",
    },
    notFound: {
      title: "Seite nicht gefunden",
      body: "Diese Seite gibt es nicht oder sie wurde verschoben.",
      home: "Zu allen Tools",
    },
  },
  home: {
    title: "Kostenlose Scanner- und PDF-Tools im Browser",
    description:
      "Fotos zu Scans machen, Ausweise beidseitig auf eine Seite bringen, Passbilder erstellen, PDFs komprimieren, zusammenfügen oder umwandeln. Kostenlos, ohne Upload.",
    h1: "Kostenlose Scanner- und PDF-Tools, die in Ihrem Browser laufen",
    lead: "Scannen, Passbilder erstellen und PDFs in Form bringen, ohne etwas zu installieren. Ihre Dateien bleiben auf Ihrem Gerät.",
    scanTitle: "Scannen",
    pdfTitle: "PDF",
    idPhotoTitle: "Pass- und Ausweisfotos",
    idPhotoLead: "Für jedes offizielle Format eine eigene Seite mit den Anforderungen.",
    presetTitle: "Upload-Anforderungen",
    presetLead: "Dateivorgaben offizieller Websites, mit Links zur Quelle.",
    seeAll: "Alle ansehen",
    whyTitle: "Was diese Tools anders machen",
    why: [
      {
        title: "Von Grund auf privat",
        body: "Ihre Dateien werden von Ihrem eigenen Browser verarbeitet. Wir erhalten sie nie und können sie daher weder verlieren noch lesen oder verkaufen.",
      },
      {
        title: "Kostenlos, ohne Haken",
        body: "Keine Anmeldung, keine E-Mail-Adresse, kein Wasserzeichen, keine Seitenbegrenzung, keine Werbung.",
      },
      {
        title: "Open Source",
        body: "Der gesamte Code ist unter AGPL-3.0 öffentlich, sodass jeder nachprüfen kann, was er tut.",
      },
    ],
  },
  root: {
    title: "Freedomscan – kostenlose Scanner- und PDF-Tools",
    description:
      "Kostenlose Scanner- und PDF-Tools, die in Ihrem Browser laufen, in 10 Sprachen. Ihre Dateien verlassen nie Ihr Gerät.",
    h1: "Wählen Sie Ihre Sprache",
    lead: "Kostenlose Scanner- und PDF-Tools, die in Ihrem Browser laufen. Ihre Dateien verlassen nie Ihr Gerät.",
  },
  tools: {
    photoToScan: {
      name: "Foto als Scan",
      summary: "Aus dem Handyfoto einer Seite wird ein sauberer, gerader Scan.",
      title: "Foto in Scan-PDF umwandeln – begradigt und sauber",
      description:
        "Machen Sie aus dem Foto eines Dokuments einen sauberen Scan: Ränder finden, entzerren, Papier aufhellen, als PDF oder JPG speichern. Kostenlos, ohne Upload.",
      h1: "Foto in ein gescanntes Dokument umwandeln",
      lead: "Fotografieren Sie eine Seite oder wählen Sie ein vorhandenes Foto. Wir erkennen die Ränder, begradigen die Seite und bereinigen sie, sodass sie wie gescannt aussieht.",
      steps: [
        "Fotografieren Sie die Seite oder wählen Sie ein vorhandenes Foto.",
        "Prüfen Sie das Ergebnis und wählen Sie eine Darstellung: Auto, Farbe, Graustufen oder Schwarzweiß.",
        "Laden Sie ein PDF oder JPG herunter.",
      ],
      faq: [
        {
          q: "Wird mein Dokument irgendwo hochgeladen?",
          a: "Nein. Das Foto wird von Ihrem Browser auf Ihrem Gerät verarbeitet. Nichts wird an uns oder an andere gesendet.",
        },
        {
          q: "Wie erziele ich das beste Ergebnis?",
          a: "Legen Sie die Seite flach auf eine dunkle, einfarbige Unterlage, lassen Sie sie den Großteil des Bildes ausfüllen und vermeiden Sie Schatten und Spiegelungen. Am besten eignet sich gleichmäßiges Tageslicht.",
        },
        {
          q: "Kann ich mehrere Seiten in einem PDF zusammenfassen?",
          a: "Ja. Fügen Sie beliebig viele Fotos hinzu; jedes wird zu einer Seite, in der angezeigten Reihenfolge.",
        },
        {
          q: "Ist der Text durchsuchbar?",
          a: "Nicht mit diesem Web-Tool. Die Freedomscan-App erkennt den Text auf Ihrem Gerät und macht Scans durchsuchbar.",
        },
        {
          q: "Ist das wirklich kostenlos?",
          a: "Ja. Keine Anmeldung, kein Wasserzeichen, keine Seitenbegrenzung. Kosten fallen bei Freedomscan nur für optionalen Cloud-Speicher und Cloud-KI in der App an.",
        },
      ],
      ui: {
        look: "Darstellung",
        filters: { auto: "Auto", color: "Farbe", grayscale: "Graustufen", bw: "Schwarzweiß" },
        edgesFound: "Seitenränder erkannt und begradigt.",
        edgesNotFound:
          "Die Seitenränder wurden nicht gefunden, daher wird das ganze Foto verwendet. Ein dunkler, einfarbiger Hintergrund hilft.",
        pageN: "Seite {n}",
        tip: "Tipp: Legen Sie die Seite auf eine dunkle, einfarbige Unterlage und vermeiden Sie Schatten.",
      },
    },
    idCardCopy: {
      name: "Ausweis beidseitig auf einer Seite",
      summary: "Vorder- und Rückseite einer Karte auf einem A4- oder Letter-Blatt, in Originalgröße.",
      title: "Ausweis beidseitig auf einer Seite, in Originalgröße",
      description:
        "Ausweis oder Führerschein beidseitig in Originalgröße auf ein A4- oder Letter-Blatt bringen, optional mit Wasserzeichen. PDF oder JPG, kostenlos, ohne Upload.",
      h1: "Vorder- und Rückseite eines Ausweises auf eine Seite bringen",
      lead: "Fügen Sie ein Foto der Vorderseite und eines der Rückseite hinzu. Wir schneiden beide auf Kartengröße (85,6 × 54 mm) zu und platzieren sie auf einem Blatt, das in Originalgröße gedruckt wird.",
      steps: [
        "Fotografieren Sie die Vorderseite, dann die Rückseite, oder wählen Sie vorhandene Fotos.",
        "Wählen Sie A4 oder Letter und fügen Sie bei Bedarf ein Wasserzeichen hinzu.",
        "Laden Sie das PDF oder JPG herunter und drucken Sie es mit 100 %.",
      ],
      faq: [
        {
          q: "Wird die Karte in Originalgröße gedruckt?",
          a: "Ja, wenn Sie mit 100 % („Tatsächliche Größe“) drucken. Schalten Sie im Druckdialog „An Seite anpassen“ aus, sonst skaliert der Drucker die Seite.",
        },
        {
          q: "Wozu ein Wasserzeichen?",
          a: "Eine Zeile wie „Nur für Wohnungsbewerbung · 21.12.2026“ auf der Kopie erschwert es anderen, Ihren Ausweis für andere Zwecke zu verwenden.",
        },
        {
          q: "Funktioniert das auch mit Führerscheinen und anderen Karten?",
          a: "Ja. Jede Karte im Standardformat ID-1 funktioniert: Personalausweise, Führerscheine, Aufenthaltstitel, Versicherungs- und Bankkarten.",
        },
        {
          q: "Wird mein Ausweis hochgeladen?",
          a: "Nein. Die Fotos werden in Ihrem Browser verarbeitet und verlassen nie Ihr Gerät. Wenn Sie den Tab schließen, sind sie weg.",
        },
      ],
      ui: {
        front: "Vorderseite",
        back: "Rückseite (optional)",
        watermark: "Wasserzeichen (optional)",
        watermarkPlaceholder: "Nur für Wohnungsbewerbung",
        watermarkHint: "Geben Sie an, für wen die Kopie bestimmt ist, und das Datum.",
        create: "Seite erstellen",
        printNote:
          "Drucken Sie mit 100 % („Tatsächliche Größe“), nicht mit „An Seite anpassen“, damit die Karte in Originalgröße gedruckt wird.",
        cardNotFound:
          "Die Ränder der Karte wurden nicht gefunden, daher wird das ganze Foto verwendet. Schneiden Sie das Foto enger zu oder fotografieren Sie die Karte auf einer dunklen, einfarbigen Unterlage.",
      },
    },
    signature: {
      name: "Unterschrift freistellen",
      summary: "Aus dem Foto Ihrer Unterschrift wird ein transparentes PNG.",
      title: "Unterschrift-Hintergrund entfernen – transparentes PNG",
      description:
        "Unterschrift auf Papier fotografieren und als transparentes PNG für Dokumente erhalten. Empfindlichkeit und Tintenfarbe einstellbar. Kostenlos, ohne Upload.",
      h1: "Transparente Unterschrift aus einem Foto erstellen",
      lead: "Unterschreiben Sie auf weißem Papier, machen Sie ein Foto und erhalten Sie Ihre Unterschrift als PNG mit transparentem Hintergrund.",
      steps: [
        "Unterschreiben Sie auf weißem, unliniertem Papier und fotografieren Sie es, oder wählen Sie ein vorhandenes Foto.",
        "Stellen Sie Empfindlichkeit und Tintenfarbe ein, bis nur noch die Tinte übrig ist.",
        "Laden Sie das transparente PNG herunter.",
      ],
      faq: [
        {
          q: "Wie füge ich das PNG in ein PDF- oder Word-Dokument ein?",
          a: "Fügen Sie es als Bild ein. Da der Hintergrund transparent ist, ist auf dem Dokument nur die Tinte zu sehen.",
        },
        {
          q: "Warum sind um meine Unterschrift graue Punkte zu sehen?",
          a: "Papierstruktur oder Schatten wurden als Tinte erkannt. Erhöhen Sie die Empfindlichkeit oder machen Sie das Foto bei gleichmäßigem Licht neu.",
        },
        {
          q: "Wird meine Unterschrift irgendwo gespeichert?",
          a: "Nein. Die Unterschrift wird in Ihrem Browser verarbeitet und nie hochgeladen. Bewahren Sie das PNG sicher auf, so wie einen Stempel.",
        },
        {
          q: "Ist ein Bild der Unterschrift rechtsgültig?",
          a: "Das hängt vom Dokument und vom Land ab. Viele alltägliche Formulare akzeptieren es; manche Verträge erfordern eine qualifizierte elektronische Signatur. Fragen Sie im Zweifel beim Empfänger nach.",
        },
      ],
      ui: {
        sensitivity: "Empfindlichkeit",
        sensitivityHint: "Erhöhen, wenn Papierstruktur übrig bleibt; verringern, wenn dünne Striche verschwinden.",
        inkColor: "Tintenfarbe",
        inks: { original: "Original", black: "Schwarz", blue: "Blau" },
        trim: "Leeren Rand entfernen",
        previewLabel: "Unterschrift auf transparentem Hintergrund",
        tip: "Tipp: Verwenden Sie einen dunklen Stift auf weißem, unliniertem Papier und fotografieren Sie bei gleichmäßigem Licht.",
      },
    },
    compressPdf: {
      name: "PDF komprimieren",
      summary: "Ein PDF auf eine Höchstgröße wie 200 KB oder 1 MB verkleinern.",
      title: "PDF auf Wunschgröße komprimieren – ohne Upload",
      description:
        "Ein PDF unter 200 KB, 500 KB, 1 MB oder die Größe bringen, die ein Upload-Formular verlangt. Die Datei bleibt auf Ihrem Gerät. Kostenlos, ohne Anmeldung.",
      h1: "PDF auf die benötigte Größe komprimieren",
      lead: "Wählen Sie die Höchstgröße, die die Website vorgibt. Wir verkleinern die Bilder auf den Seiten, bis die Datei passt.",
      steps: [
        "Wählen Sie das PDF, das kleiner werden soll.",
        "Wählen Sie eine Höchstgröße: 200 KB, 500 KB, 1 MB, 2 MB oder einen eigenen Wert.",
        "Laden Sie das verkleinerte PDF herunter.",
      ],
      faq: [
        {
          q: "Warum lässt sich nicht jedes PDF unter 200 KB bringen?",
          a: "Lange Dokumente und Seiten voller Fotos brauchen eine Mindestmenge an Daten, um lesbar zu bleiben. Lässt sich die Grenze nicht einhalten, sagen wir das, geben Ihnen die kleinste Version und schlagen vor, was Sie versuchen können, etwa die Datei aufzuteilen.",
        },
        {
          q: "Bleibt der Text scharf?",
          a: "Echter Text bleibt scharf und durchsuchbar, da nur Bilder komprimiert werden. Gescannte Seiten sind Bilder und werden daher unschärfer, je kleiner die Datei wird.",
        },
        {
          q: "Wird mein PDF hochgeladen?",
          a: "Nein. Die Komprimierung läuft in Ihrem Browser, und die Datei verlässt nie Ihr Gerät. Das Tool eignet sich also auch für vertrauliche Dokumente.",
        },
        {
          q: "Wird meine Originaldatei verändert?",
          a: "Nein. Sie laden eine neue, kleinere Kopie herunter; das Original bleibt unverändert.",
        },
      ],
      ui: {
        target: "Höchstgröße",
        custom: "Eigener Wert",
        customLabel: "Höchstgröße in KB",
        currentSize: "Aktuelle Größe: {size}",
        alreadySmall: "Diese Datei ist {size} groß und damit schon unter {target}. Sie können sie unverändert verwenden.",
        compress: "Komprimieren",
        achieved: "Fertig: {before} → {after}",
        notAchieved: "Unter {target} ließ sich die Datei nicht bringen. Die kleinste Version ist {after} groß.",
        reasonTitle: "Warum",
        suggestionsTitle: "Was Sie versuchen können",
        downloadSmallest: "Kleinste Version herunterladen",
        note: "Wir erstellen eine neue Datei; Ihr Original bleibt unverändert.",
      },
    },
    pdfToWord: {
      name: "PDF in Word",
      summary: "Ein PDF in eine bearbeitbare .docx-Datei umwandeln.",
      title: "PDF in Word umwandeln – direkt auf Ihrem Gerät",
      description:
        "Wandeln Sie ein PDF im Browser in ein bearbeitbares Word-Dokument (.docx) um. Text und Grundlayout bleiben erhalten. Kostenlos, ohne Anmeldung, ohne Upload.",
      h1: "PDF in Word umwandeln",
      lead: "Sie erhalten eine bearbeitbare .docx-Datei mit dem Text und dem Grundlayout Ihres PDFs. Die Umwandlung findet auf Ihrem Gerät statt.",
      steps: [
        "Wählen Sie ein PDF.",
        "Es wird in Ihrem Browser umgewandelt.",
        "Laden Sie das Word-Dokument (.docx) herunter.",
      ],
      faq: [
        {
          q: "Sieht das Layout genau gleich aus?",
          a: "Dieser Konverter arbeitet auf Ihrem Gerät und übernimmt Text, Absätze und Grundformatierung. Komplexe Layouts, Tabellen und besondere Schriftarten müssen in Word eventuell nachbearbeitet werden.",
        },
        {
          q: "Lassen sich gescannte PDFs umwandeln?",
          a: "Nur wenn das PDF eine Textebene hat. Ein einfacher Scan besteht nur aus Bildern der Seiten; scannen Sie das Dokument zuerst mit der Freedomscan-App, die den Text auf Ihrem Gerät erkennt.",
        },
        {
          q: "Lässt sich die Datei in Google Docs, Pages und LibreOffice öffnen?",
          a: "Ja. Eine .docx-Datei lässt sich in Microsoft Word, Google Docs, Apple Pages und LibreOffice öffnen.",
        },
        { q: "Wird mein PDF hochgeladen?", a: "Nein. Es wird in Ihrem Browser umgewandelt und verlässt nie Ihr Gerät." },
      ],
      ui: {
        convert: "In Word umwandeln",
        scannedWarning:
          "Dieses PDF scheint ein Scan ohne Textebene zu sein, daher kann die Word-Datei fast leer bleiben. Wenn Sie es zuerst mit der Freedomscan-App scannen, erhält es eine Ebene mit erkanntem Text.",
        note: "Auf Ihrem Gerät umgewandelt: Text und Grundlayout bleiben erhalten.",
      },
    },
    jpgToPdf: {
      name: "JPG in PDF",
      summary: "Fotos und Bilder zu einem PDF zusammenfassen.",
      title: "JPG in PDF – Bilder zu einem PDF zusammenfügen",
      description:
        "JPG-, PNG-, HEIC- und WebP-Bilder in ein PDF umwandeln. Seiten sortieren und drehen, A4, Letter oder Bildgröße wählen. Kostenlos, im Browser, ohne Upload.",
      h1: "JPG-Bilder in PDF umwandeln",
      lead: "Fassen Sie ein oder mehrere Bilder in der gewünschten Reihenfolge in einem einzigen PDF zusammen. Funktioniert mit JPG, PNG, HEIC und WebP.",
      steps: [
        "Wählen Sie ein oder mehrere Bilder.",
        "Bringen Sie sie in die richtige Reihenfolge, drehen Sie seitlich liegende Bilder und wählen Sie ein Seitenformat.",
        "Laden Sie das PDF herunter.",
      ],
      faq: [
        {
          q: "Kann ich viele Fotos in einem PDF zusammenfassen?",
          a: "Ja. Jedes Bild wird zu einer Seite, in der angezeigten Reihenfolge. Mit den Pfeilen ändern Sie die Reihenfolge.",
        },
        {
          q: "Funktioniert das mit iPhone-Fotos (HEIC)?",
          a: "Ja, in Browsern, die HEIC öffnen können, etwa Safari. In anderen Browsern exportieren Sie die Fotos zuerst als JPG.",
        },
        {
          q: "Verlieren meine Fotos an Qualität?",
          a: "JPG- und PNG-Dateien kommen unverändert ins PDF. Andere Formate und Fotos, die Sie drehen, werden in hoher Qualität neu gespeichert.",
        },
        {
          q: "Werden meine Bilder hochgeladen?",
          a: "Nein. Das PDF wird in Ihrem Browser erstellt; Ihre Bilder verlassen nie Ihr Gerät.",
        },
      ],
      ui: {
        create: "PDF erstellen",
        orderHint: "Die Seiten folgen dieser Reihenfolge. Mit den Pfeilen können Sie sie verschieben.",
        formatsNote: "JPG, PNG, WebP und HEIC, sofern der Browser es unterstützt.",
      },
    },
    mergePdf: {
      name: "PDF zusammenfügen",
      summary: "Mehrere PDFs zu einer Datei zusammenfügen.",
      title: "PDFs zu einer Datei zusammenfügen – im Browser",
      description:
        "Mehrere PDFs in der gewünschten Reihenfolge zu einem Dokument zusammenfügen. Kostenlos, ohne Anmeldung, ohne Wasserzeichen. Alles bleibt auf Ihrem Gerät.",
      h1: "PDF-Dateien zusammenfügen",
      lead: "Fügen Sie PDFs in der gewünschten Reihenfolge zu einer Datei zusammen. Alles geschieht auf Ihrem Gerät.",
      steps: [
        "Wählen Sie zwei oder mehr PDF-Dateien.",
        "Bringen Sie sie in die gewünschte Reihenfolge.",
        "Laden Sie das zusammengefügte PDF herunter.",
      ],
      faq: [
        {
          q: "Gibt es eine Begrenzung für Dateien oder Seiten?",
          a: "Keine feste Grenze. Bei sehr großen Dateien hängt es vom Arbeitsspeicher Ihres Geräts ab.",
        },
        {
          q: "Bleibt der Text markierbar?",
          a: "Ja. Die Seiten werden unverändert übernommen, sodass der Text markierbar und durchsuchbar bleibt.",
        },
        {
          q: "Kann ich passwortgeschützte PDFs zusammenfügen?",
          a: "Entfernen Sie zuerst das Passwort. Das geht mit der Freedomscan-App, wenn Sie das Passwort kennen.",
        },
        {
          q: "Werden meine Dateien hochgeladen?",
          a: "Nein. Die Dateien werden in Ihrem Browser zusammengefügt und verlassen nie Ihr Gerät.",
        },
      ],
      ui: {
        merge: "PDFs zusammenfügen",
        needTwo: "Fügen Sie mindestens zwei PDFs hinzu.",
        orderHint: "Die Dateien werden in dieser Reihenfolge zusammengefügt. Mit den Pfeilen können Sie sie verschieben.",
      },
    },
  },
  compressTo: {
    name: "PDF auf {size} komprimieren",
    title: "PDF auf {size} komprimieren – kostenlos, ohne Upload",
    description:
      "Brauchen Sie ein PDF unter {size} für ein Upload-Formular? Verkleinern Sie es direkt im Browser auf {size} oder weniger. Kostenlos, ohne Anmeldung, ohne Upload.",
    h1: "Ein PDF auf {size} komprimieren",
    lead: "Wählen Sie Ihr PDF, und wir verkleinern es auf {size} oder weniger, solange es lesbar bleibt.",
    faqQ: "Lässt sich jedes PDF auf {size} komprimieren?",
    faqA: "Die meisten schon. Lange Dokumente oder Seiten voller Fotos passen eventuell nicht in {size}, ohne unlesbar zu werden. Dann sagen wir Ihnen, warum, geben Ihnen die kleinste Version und schlagen Möglichkeiten vor, etwa die Datei aufzuteilen.",
  },
  idPhoto: {
    index: {
      name: "Passbilder erstellen",
      summary: "Passbilder für Reisepass, Visum und Ausweis in offiziellen Formaten.",
      title: "Passbilder in offiziellen Formaten erstellen",
      description:
        "Passbilder für Reisepass, Visum und Ausweis im offiziellen Format Ihres Landes. Hintergrund ändern, Kopfgröße prüfen, auf 10×15 drucken. Kostenlos, ohne Upload.",
      h1: "Passbild oder Ausweisfoto erstellen",
      lead: "Wählen Sie das Dokument, für das Sie das Foto brauchen. Jedes Format hat eine eigene Seite mit den offiziellen Anforderungen.",
      chooseSpec: "Format wählen",
    },
    page: {
      title: "Passbild für {spec}: {size}, kostenlos",
      description:
        "Passbild für {spec} aus jedem Foto: {size}, Hintergrund {background}. Kopfgröße anpassen, prüfen, auf 10×15 cm drucken. Kostenlos, ohne Upload.",
      h1: "Passbild für {spec}: {size}",
      lead: "Machen Sie ein Foto oder wählen Sie eines aus, richten Sie den Kopf aus und laden Sie das Bild in genau diesem Format herunter, dazu einen Druckbogen 10×15 cm.",
    },
    steps: [
      "Machen Sie ein Foto vor einer einfarbigen Wand oder wählen Sie ein vorhandenes.",
      "Markieren Sie die Oberkante des Kopfes, die Augen und das Kinn, und wählen Sie die Hintergrundfarbe.",
      "Sehen Sie sich die Prüfungen an und laden Sie dann das Foto oder den Druckbogen 10×15 cm herunter.",
    ],
    faq: [
      {
        q: "Wird mein Foto akzeptiert?",
        a: "Wir schneiden auf das offizielle Format zu und prüfen Kopfgröße, Position und Hintergrund, aber die endgültige Entscheidung trifft die Stelle, die das Foto entgegennimmt. Lesen Sie die offiziellen Anforderungen, die auf dieser Seite verlinkt sind.",
      },
      {
        q: "Kann ich das Foto zu Hause oder im Fotogeschäft drucken?",
        a: "Ja. Laden Sie den Bogen im Format 10×15 cm (4×6 Zoll) herunter, drucken Sie ihn mit 100 % auf Fotopapier – zu Hause oder in einem Fotogeschäft – und schneiden Sie entlang der Linien aus.",
      },
      {
        q: "Werden Gesichter retuschiert?",
        a: "Nein. Die meisten offiziellen Vorgaben verbieten Retusche. Wir schneiden daher nur zu, ändern die Größe und ersetzen den Hintergrund.",
      },
      {
        q: "Wird mein Foto hochgeladen?",
        a: "Nein. Alles geschieht in Ihrem Browser, und Ihr Foto verlässt nie Ihr Gerät.",
      },
    ],
    sizeFaqQ: "Welches Format hat ein Passbild für {spec}?",
    sizeFaqA: "{size}{pixels}, Hintergrund: {background}.",
    specLabel: "{purpose} ({country})",
    purposes: {
      passport: "Reisepass",
      visa: "Visum",
      passport_visa: "Reisepass und Visum",
      id_card: "Personalausweis",
      resume: "Bewerbung",
      drivers_license: "Führerschein",
      residence_permit: "Aufenthaltstitel",
      exam: "Prüfungsanmeldung",
      general: "Ausweisdokumente",
    },
    regionNames: { schengen: "Schengen-Raum", eu: "EU", hk: "Hongkong" },
    backgrounds: {
      white: "weiß",
      off_white: "gebrochen weiß",
      light_gray: "hellgrau",
      light: "hell, einfarbig",
      blue: "blau",
      red: "rot",
    },
    table: {
      size: "Format",
      pixels: "Pixel (digitales Foto)",
      dpi: "Auflösung",
      headHeight: "Kopfhöhe (Kinn bis Oberkante der Haare)",
      eyeLine: "Augenlinie (Abstand vom unteren Rand)",
      background: "Hintergrund",
      glasses: "Brille",
      fileSize: "Dateigröße (digitales Foto)",
      notes: "Hinweise",
    },
    glassesAllowed: "Erlaubt",
    glassesNotAllowed: "Nicht erlaubt",
    rangeMm: "{min}–{max} mm",
    rangeBytes: "{min}–{max}",
    upTo: "bis {max}",
    atLeast: "mindestens {min}",
    ui: {
      guidesTitle: "Kopf ausrichten",
      guidesHint:
        "Ziehen Sie jede Linie an ihre Stelle, oder wählen Sie sie aus und verschieben Sie sie mit den Pfeiltasten: Oberkante der Haare, Augen, Kinn und Gesichtsmitte.",
      guideTop: "Oberkante Kopf",
      guideEyes: "Augen",
      guideChin: "Kinn",
      guideCenter: "Gesichtsmitte",
      background: "Hintergrundfarbe",
      make: "Foto erstellen",
      resultTitle: "Ihr Foto",
      checksTitle: "Prüfungen",
      status: { pass: "In Ordnung", warn: "Bitte prüfen", unknown: "Nicht prüfbar" },
      checks: {
        head_height: "Kopfgröße",
        eye_position: "Augenposition",
        background_uniform: "Gleichmäßiger Hintergrund",
        shadow: "Schatten",
        glasses: "Brille",
        centered: "Zentrierung",
        resolution: "Auflösung",
      },
      acceptanceNote: "Ob das Foto akzeptiert wird, entscheidet die Stelle, die es entgegennimmt.",
      downloadPhoto: "Foto herunterladen (JPG)",
      downloadSheet: "Druckbogen 10×15 cm herunterladen",
      sheetNote:
        "Drucken Sie den Bogen mit 100 % auf Fotopapier 10×15 cm (4×6 Zoll) und schneiden Sie ihn dann entlang der Linien aus.",
      noRetouch: "Wir retuschieren keine Gesichter: Offizielle Vorgaben erlauben das nicht.",
      glassesOff: "Nehmen Sie für dieses Foto die Brille ab.",
      expression: "Blicken Sie mit neutralem Gesichtsausdruck in die Kamera, Mund geschlossen, Augen offen.",
    },
  },
  presets: {
    index: {
      name: "Upload-Anforderungen",
      summary: "Dateivorgaben offizieller Websites, mit Prüffunktion.",
      title: "Anforderungen für Uploads auf offiziellen Websites",
      description:
        "Dateigröße, Formate und Seitenlimits für Visa-, Einwanderungs- und Behördenportale, mit offiziellen Quellen. Prüfen und korrigieren Sie Ihre Dateien im Browser.",
      h1: "Anforderungen für Datei-Uploads",
      lead: "Was jede Website akzeptiert, mit Link zur offiziellen Quelle und dem Datum unserer letzten Prüfung. Prüfen Sie Ihre Dateien vor dem Hochladen.",
    },
    page: {
      title: "{name}: Dateigröße und Format für Uploads",
      description:
        "{name} akzeptiert {formats} bis {maxFile} pro Datei. Dateien im Browser prüfen und korrigieren: komprimieren, umwandeln oder aufteilen. Ohne Upload.",
      descriptionNoLimit:
        "{name} akzeptiert {formats}. Dateien im Browser anhand der Vorgaben prüfen und korrigieren: komprimieren, umwandeln oder aufteilen. Ohne Upload.",
      h1: "{name}: Anforderungen für den Datei-Upload",
      lead: "Prüfen Sie Ihre Dateien anhand dieser Vorgaben und korrigieren Sie sie vor dem Hochladen auf Ihrem Gerät.",
    },
    steps: [
      "Wählen Sie die Dateien, die Sie hochladen möchten.",
      "Sehen Sie, welche Vorgaben jede Datei erfüllt, und beheben Sie den Rest: komprimieren, umwandeln oder aufteilen.",
      "Laden Sie die korrigierten Dateien herunter und anschließend auf der offiziellen Website hoch.",
    ],
    faq: [
      {
        q: "Sind diese Anforderungen offiziell?",
        a: "Die Angaben stammen aus der auf dieser Seite verlinkten offiziellen Quelle, mit dem Datum unserer letzten Prüfung. Websites ändern ihre Vorgaben, prüfen Sie daher vor dem Einreichen die offizielle Seite.",
      },
      {
        q: "Was tun, wenn meine Datei zu groß ist?",
        a: "Verkleinern Sie ein PDF mit „Komprimieren“ unter die Grenze. Passt es dann immer noch nicht, teilen Sie es in mehrere Dateien auf, sofern die Website das erlaubt.",
      },
      {
        q: "Reicht Freedomscan etwas für mich ein?",
        a: "Nein. Wir helfen Ihnen nur, die Dateien vorzubereiten. Sie laden sie selbst auf der offiziellen Website hoch.",
      },
      {
        q: "Werden meine Dateien zu Freedomscan hochgeladen?",
        a: "Nein. Prüfungen und Korrekturen laufen in Ihrem Browser; Ihre Dateien verlassen nie Ihr Gerät.",
      },
    ],
    table: {
      formats: "Akzeptierte Formate",
      maxFile: "Maximale Größe pro Datei",
      maxTotal: "Maximale Gesamtgröße",
      maxPages: "Maximale Seitenzahl pro Datei",
      color: "Farbe",
      dpi: "Auflösung",
      paper: "Papierformat",
      combine: "Dateien",
      naming: "Dateiname",
      notes: "Hinweise",
    },
    colors: { color: "Farbig", grayscale: "Graustufen", bw: "Schwarzweiß", any: "Beliebig" },
    papers: { A4: "A4", Letter: "US Letter", any: "Beliebig" },
    combine: { single_file: "Alles in einer Datei", file_per_item: "Eine Datei pro Dokument", any: "Beides möglich" },
    noLimit: "Keine Grenze angegeben",
    dpiRange: "{min}–{max} dpi",
    dpiMin: "mindestens {min} dpi",
    dpiMax: "bis {max} dpi",
    ui: {
      checkTitle: "Dateien prüfen",
      allGood: "Erfüllt die angegebenen Vorgaben.",
      formatBad: "{type}-Dateien werden nicht akzeptiert. Erlaubt: {formats}.",
      sizeBad: "{size} liegt über der Grenze von {max} pro Datei.",
      pagesBad: "{pages} Seiten; erlaubt sind {max} pro Datei.",
      totalBad: "Zusammen sind diese Dateien {size} groß; die Grenze liegt bei {max}.",
      combineHint: "Diese Website verlangt alles in einer Datei.",
      pagesUnknown: "Die Seiten konnten nicht gezählt werden.",
      fixCompress: "Auf {max} komprimieren",
      fixSplit: "In Dateien mit je {max} Seiten aufteilen",
      fixConvert: "In PDF umwandeln",
      fixCombine: "Zu einem PDF zusammenfügen",
    },
  },
  ui: {
    chooseFile: "Datei auswählen",
    chooseFiles: "Dateien auswählen",
    takePhoto: "Foto aufnehmen",
    dropHint: "oder Dateien hierher ziehen",
    addMore: "Weitere hinzufügen",
    remove: "Entfernen",
    moveUp: "Nach oben",
    moveDown: "Nach unten",
    rotate: "Drehen",
    startOver: "Neu beginnen",
    download: "Herunterladen",
    downloadPdf: "PDF herunterladen",
    downloadJpg: "JPG herunterladen",
    downloadPng: "PNG herunterladen",
    downloadDocx: "Word-Datei herunterladen",
    working: "Wird verarbeitet…",
    loadingEngine: "Das Tool wird geladen. Das passiert nur einmal.",
    ready: "{name} steht bereit.",
    pages: { one: "{count} Seite", other: "{count} Seiten" },
    files: { one: "{count} Datei", other: "{count} Dateien" },
    notPdf: "{name} ist kein PDF. Wählen Sie eine .pdf-Datei.",
    notImage: "{name} ist kein Bild, das dieser Browser öffnen kann. Versuchen Sie es mit JPG oder PNG.",
    encrypted: "{name} ist passwortgeschützt. Entfernen Sie zuerst das Passwort.",
    genericError:
      "Bei dieser Datei ist etwas schiefgelaufen. Die Datei wurde nicht hochgeladen und ist weiterhin nur auf Ihrem Gerät. Versuchen Sie es erneut oder mit einer anderen Datei.",
    comingSoonTitle: "Fast fertig",
    comingSoonBody:
      "Dieses Tool wird gerade fertiggestellt und funktioniert hier bald. Ihre Datei ist auf Ihrem Gerät geblieben.",
    paperSize: "Seitenformat",
    paperFit: "Bildgröße",
    paperA4: "A4",
    paperLetter: "Letter",
    sizeChange: "{before} → {after}",
    keepInLibrary: "Möchten Sie Ihre Dokumente geordnet aufbewahren?",
    keepInLibraryLink: "In Ihrer kostenlosen Freedomscan-Bibliothek speichern",
    privacyInline: "Auf diesem Gerät verarbeitet. Nichts wird hochgeladen.",
    preview: "Vorschau",
    fileItem: "{name}, {size}",
  },
} satisfies SiteCopy;

export default de;
