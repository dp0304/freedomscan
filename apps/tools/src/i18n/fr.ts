import type { SiteCopy } from "./types.ts";

// French typography: a narrow no-break space (\u202f) goes before ? ; : and %, and inside « ».
// Units stay as the site prints them elsewhere (KB, MB), since file sizes are formatted that way.
const fr = {
  site: {
    tagline: "Toutes les fonctions d’un scanner, gratuites. Vos fichiers, où vous voulez.",
    skipToContent: "Aller au contenu",
    allTools: "Tous les outils",
    language: "Langue",
    privacyTitle: "Vos fichiers ne quittent jamais votre navigateur",
    privacyBody: "Tout se passe sur votre appareil. Aucun envoi, aucun compte, aucun traceur, aucun cookie.",
    badges: { free: "Gratuit", noSignup: "Sans inscription", noWatermark: "Sans filigrane" },
    howItWorks: "Comment ça marche",
    stepN: "Étape {n}",
    faqTitle: "Questions et réponses",
    relatedTitle: "Outils associés",
    specTitle: "Exigences",
    breadcrumbHome: "Accueil",
    source: {
      official: "Source officielle",
      none: "Pas encore de lien officiel",
      verified: "Dernière vérification\u202f: {date}",
      notVerified: "Pas encore vérifié — consultez le site officiel avant d’envoyer votre dossier.",
    },
    cta: {
      title: "Rangez-le avec vos autres documents",
      body: "Freedomscan est une application de scanner gratuite. Toutes les fonctions sont gratuites, et vos fichiers sont de simples PDF enregistrés où vous le souhaitez\u202f: sur votre téléphone, sur votre propre cloud ou sur le nôtre.",
      save: "Enregistrez-le dans votre bibliothèque gratuite",
      app: "Télécharger l’application",
    },
    footer: {
      about: "Les outils Freedomscan fonctionnent entièrement dans votre navigateur. Rien de ce que vous ouvrez ici n’est envoyé en ligne.",
      license: "Open source sous licence AGPL-3.0",
      source: "Code source",
      languages: "Langues",
      icpPending: "Enregistrement ICP en cours",
    },
    notFound: {
      title: "Page introuvable",
      body: "Cette page n’existe pas ou a été déplacée.",
      home: "Voir tous les outils",
    },
  },
  home: {
    title: "Scanner et outils PDF gratuits dans votre navigateur",
    description:
      "Transformez une photo en scan, copiez une carte recto verso, créez des photos d’identité et compressez ou fusionnez vos PDF. Gratuit, sans inscription ni envoi.",
    h1: "Scanner et outils PDF gratuits qui fonctionnent dans votre navigateur",
    lead: "Numérisez, faites des photos d’identité et préparez vos PDF sans rien installer. Vos fichiers restent sur votre appareil.",
    scanTitle: "Numériser",
    pdfTitle: "PDF",
    idPhotoTitle: "Photos d’identité et de passeport",
    idPhotoLead: "Une page par format officiel, avec la liste des exigences.",
    presetTitle: "Règles de dépôt de fichiers",
    presetLead: "Les règles de fichiers des sites officiels, avec un lien vers la source.",
    seeAll: "Tout voir",
    whyTitle: "En quoi ces outils sont différents",
    why: [
      {
        title: "Confidentialité dès la conception",
        body: "Vos fichiers sont traités par votre propre navigateur. Nous ne les recevons jamais\u202f: nous ne pouvons donc ni les perdre, ni les lire, ni les vendre.",
      },
      {
        title: "Gratuit, sans conditions cachées",
        body: "Pas d’inscription, pas d’e-mail, pas de filigrane, pas de limite de pages, pas de publicité.",
      },
      {
        title: "Open source",
        body: "Tout le code est public sous licence AGPL-3.0\u202f: chacun peut vérifier ce qu’il fait.",
      },
    ],
  },
  root: {
    title: "Freedomscan — scanner et outils PDF gratuits",
    description:
      "Scanner et outils PDF gratuits qui fonctionnent dans votre navigateur, en 10 langues. Vos fichiers ne quittent jamais votre appareil.",
    h1: "Choisissez votre langue",
    lead: "Scanner et outils PDF gratuits qui fonctionnent dans votre navigateur. Vos fichiers ne quittent jamais votre appareil.",
  },
  tools: {
    photoToScan: {
      name: "Photo en scan",
      summary: "Transformez la photo d’une page prise au téléphone en un scan net et bien à plat.",
      title: "Photo en PDF scanné — redresser et nettoyer",
      description:
        "Transformez la photo d’un document en scan propre\u202f: détection des bords, redressement, papier blanchi, enregistrement en PDF ou JPG. Gratuit, sans envoi.",
      h1: "Transformez une photo en document scanné",
      lead: "Prenez ou choisissez la photo d’une page. Nous détectons les bords, la redressons et la nettoyons pour qu’elle ait l’air scannée.",
      steps: [
        "Prenez la page en photo, ou choisissez une photo existante.",
        "Vérifiez le résultat et choisissez un rendu\u202f: automatique, couleur, niveaux de gris ou noir et blanc.",
        "Téléchargez un PDF ou un JPG.",
      ],
      faq: [
        {
          q: "Mon document est-il envoyé quelque part\u202f?",
          a: "Non. La photo est traitée par votre navigateur, sur votre appareil. Rien n’est envoyé, ni à nous ni à personne d’autre.",
        },
        {
          q: "Comment obtenir le meilleur résultat\u202f?",
          a: "Posez la page à plat sur une surface sombre et unie, faites-lui occuper presque tout le cadre et évitez les ombres et les reflets. Une lumière du jour homogène donne les meilleurs résultats.",
        },
        {
          q: "Puis-je mettre plusieurs pages dans un seul PDF\u202f?",
          a: "Oui. Ajoutez autant de photos que vous voulez\u202f; chacune devient une page, dans l’ordre affiché.",
        },
        {
          q: "Peut-on faire des recherches dans le texte\u202f?",
          a: "Pas avec cet outil web. L’application Freedomscan reconnaît le texte sur votre appareil et permet de faire des recherches dans vos scans.",
        },
        {
          q: "Est-ce vraiment gratuit\u202f?",
          a: "Oui. Sans inscription, sans filigrane, sans limite de pages. Freedomscan ne fait payer que des options de l’application\u202f: le stockage cloud et l’IA dans le cloud.",
        },
      ],
      ui: {
        look: "Rendu",
        filters: { auto: "Automatique", color: "Couleur", grayscale: "Niveaux de gris", bw: "Noir et blanc" },
        edgesFound: "Bords de la page détectés, page redressée.",
        edgesNotFound:
          "Impossible de détecter les bords de la page\u202f: la photo entière est utilisée. Un fond sombre et uni aide.",
        pageN: "Page {n}",
        tip: "Conseil\u202f: posez la page sur une surface sombre et unie, et évitez les ombres.",
      },
    },
    idCardCopy: {
      name: "Carte d’identité recto verso sur une page",
      summary: "Les deux faces d’une carte sur une page A4 ou Letter, en taille réelle.",
      title: "Carte d’identité recto verso sur une page, taille réelle",
      description:
        "Placez les deux faces d’une carte d’identité ou d’un permis de conduire sur une page A4 ou Letter, en taille réelle, avec filigrane au choix. Gratuit, sans envoi.",
      h1: "Mettez les deux faces d’une carte d’identité sur une page",
      lead: "Ajoutez une photo du recto et une du verso. Nous recadrons chaque face au format carte (85,6 × 54 mm) et les plaçons sur une page qui s’imprime en taille réelle.",
      steps: [
        "Prenez ou choisissez une photo du recto, puis du verso.",
        "Choisissez A4 ou Letter et ajoutez un filigrane si vous le souhaitez.",
        "Téléchargez le PDF ou le JPG et imprimez-le à 100\u202f%.",
      ],
      faq: [
        {
          q: "La carte sera-t-elle imprimée à sa taille réelle\u202f?",
          a: "Oui, si vous imprimez à 100\u202f% («\u202fTaille réelle\u202f»). Désactivez «\u202fAjuster à la page\u202f» dans la fenêtre d’impression, sinon l’imprimante met la page à l’échelle.",
        },
        {
          q: "Pourquoi ajouter un filigrane\u202f?",
          a: "Une mention comme «\u202fUniquement pour un dossier de location · 21/12/2026\u202f» sur la copie rend plus difficile la réutilisation de votre pièce d’identité à d’autres fins.",
        },
        {
          q: "Est-ce que ça marche pour les permis de conduire et les autres cartes\u202f?",
          a: "Oui. Toute carte au format standard ID-1 convient\u202f: cartes nationales d’identité, permis de conduire, titres de séjour, cartes d’assurance et cartes bancaires.",
        },
        {
          q: "Ma pièce d’identité est-elle envoyée en ligne\u202f?",
          a: "Non. Les photos sont traitées dans votre navigateur et ne quittent jamais votre appareil. Fermez l’onglet et elles disparaissent.",
        },
      ],
      ui: {
        front: "Recto",
        back: "Verso (facultatif)",
        watermark: "Filigrane (facultatif)",
        watermarkPlaceholder: "Uniquement pour un dossier de location",
        watermarkHint: "Indiquez à qui est destinée la copie, et la date.",
        create: "Créer la page",
        printNote:
          "Imprimez à 100\u202f% («\u202fTaille réelle\u202f») et non «\u202fAjuster à la page\u202f», pour que la carte sorte à sa taille réelle.",
        cardNotFound:
          "Impossible de détecter les bords de la carte\u202f: la photo entière est utilisée. Recadrez plus près de la carte, ou photographiez-la sur une surface sombre et unie.",
      },
    },
    signature: {
      name: "Supprimer le fond d’une signature",
      summary: "La photo de votre signature devient un PNG transparent.",
      title: "Supprimer le fond d’une signature — PNG transparent",
      description:
        "Photographiez votre signature et obtenez un PNG transparent pour vos documents. Réglez la sensibilité et la couleur de l’encre. Gratuit, dans le navigateur, sans envoi.",
      h1: "Créez une signature transparente à partir d’une photo",
      lead: "Signez sur une feuille blanche, prenez-la en photo et récupérez votre signature en PNG sur fond transparent.",
      steps: [
        "Signez sur une feuille blanche unie et prenez-la en photo, ou choisissez une photo existante.",
        "Réglez la sensibilité et la couleur de l’encre jusqu’à ce qu’il ne reste que la signature.",
        "Téléchargez le PNG transparent.",
      ],
      faq: [
        {
          q: "Comment ajouter le PNG à un PDF ou à un document Word\u202f?",
          a: "Insérez-le comme une image. Comme le fond est transparent, seule l’encre apparaît sur le document.",
        },
        {
          q: "Pourquoi y a-t-il des points gris autour de ma signature\u202f?",
          a: "La texture du papier ou des ombres ont été prises pour de l’encre. Augmentez la sensibilité, ou reprenez la photo sous une lumière homogène.",
        },
        {
          q: "Ma signature est-elle conservée quelque part\u202f?",
          a: "Non. Elle est traitée dans votre navigateur et n’est jamais envoyée en ligne. Gardez le PNG en lieu sûr, comme vous le feriez pour un tampon.",
        },
        {
          q: "Une image de signature a-t-elle une valeur légale\u202f?",
          a: "Cela dépend du document et du pays. Beaucoup de formulaires courants l’acceptent\u202f; certains contrats exigent une signature électronique certifiée. En cas de doute, demandez au destinataire.",
        },
      ],
      ui: {
        sensitivity: "Sensibilité",
        sensitivityHint: "Augmentez-la s’il reste de la texture de papier\u202f; baissez-la si des traits fins disparaissent.",
        inkColor: "Couleur de l’encre",
        inks: { original: "D’origine", black: "Noir", blue: "Bleu" },
        trim: "Rogner l’espace vide",
        previewLabel: "Signature sur fond transparent",
        tip: "Conseil\u202f: utilisez un stylo foncé sur une feuille blanche unie, et prenez la photo sous une lumière homogène.",
      },
    },
    compressPdf: {
      name: "Compresser un PDF",
      summary: "Réduisez un PDF sous une limite de taille, comme 200 KB ou 1 MB.",
      title: "Compresser un PDF sous une taille limite, en privé",
      description:
        "Faites passer un PDF sous 200 KB, 500 KB, 1 MB ou la taille demandée par un formulaire. Tout se fait dans votre navigateur, sans envoi. Gratuit, sans inscription.",
      h1: "Compressez un PDF à la taille voulue",
      lead: "Choisissez la limite demandée par le site. Nous réduisons les images des pages jusqu’à ce que le fichier passe sous cette limite.",
      steps: [
        "Choisissez le PDF à alléger.",
        "Choisissez une limite de taille\u202f: 200 KB, 500 KB, 1 MB, 2 MB ou une valeur personnalisée.",
        "Téléchargez le PDF allégé.",
      ],
      faq: [
        {
          q: "Pourquoi tous les PDF ne peuvent-ils pas passer sous 200 KB\u202f?",
          a: "Les longs documents et les pages pleines de photos ont besoin d’un minimum de données pour rester lisibles. Si la limite ne peut pas être atteinte, nous vous le disons, vous donnons la version la plus légère et vous suggérons des pistes, comme diviser le fichier.",
        },
        {
          q: "Le texte restera-t-il net\u202f?",
          a: "Le vrai texte reste net et on peut toujours y faire des recherches, car seules les images sont compressées. Les pages scannées sont des images\u202f: elles deviennent moins nettes à mesure que le fichier s’allège.",
        },
        {
          q: "Mon PDF est-il envoyé sur un serveur\u202f?",
          a: "Non. La compression se fait dans votre navigateur et le fichier ne quitte jamais votre appareil\u202f: vous pouvez l’utiliser pour des documents confidentiels.",
        },
        {
          q: "Mon fichier d’origine est-il modifié\u202f?",
          a: "Non. Vous téléchargez une nouvelle copie, plus légère\u202f; l’original reste intact.",
        },
      ],
      ui: {
        target: "Taille limite",
        custom: "Personnalisée",
        customLabel: "Taille limite en KB",
        currentSize: "Taille actuelle\u202f: {size}",
        alreadySmall: "Ce fichier fait {size}, déjà moins de {target}. Vous pouvez l’utiliser tel quel.",
        compress: "Compresser",
        achieved: "Terminé\u202f: {before} → {after}",
        notAchieved: "Impossible de passer sous {target}. La version la plus légère fait {after}.",
        reasonTitle: "Pourquoi",
        suggestionsTitle: "Ce que vous pouvez essayer",
        downloadSmallest: "Télécharger la version la plus légère",
        note: "Nous créons un nouveau fichier\u202f; l’original reste intact.",
      },
    },
    pdfToWord: {
      name: "PDF en Word",
      summary: "Convertissez un PDF en fichier .docx modifiable.",
      title: "Convertir un PDF en Word sur votre appareil",
      description:
        "Convertissez un PDF en document Word modifiable (.docx) dans votre navigateur. Le texte et la mise en page de base sont conservés. Gratuit, sans envoi.",
      h1: "Convertissez un PDF en Word",
      lead: "Obtenez un .docx modifiable avec le texte et la mise en page de base de votre PDF. La conversion se fait sur votre appareil.",
      steps: ["Choisissez un PDF.", "Il est converti dans votre navigateur.", "Téléchargez le document Word (.docx)."],
      faq: [
        {
          q: "La mise en page sera-t-elle exactement la même\u202f?",
          a: "Ce convertisseur, qui fonctionne sur votre appareil, conserve le texte, les paragraphes et la mise en forme de base. Les mises en page complexes, les tableaux et les polices spéciales peuvent demander quelques retouches dans Word.",
        },
        {
          q: "Peut-il convertir des PDF scannés\u202f?",
          a: "Seulement si le PDF contient une couche de texte. Un simple scan n’est qu’une série d’images de pages\u202f; numérisez-le d’abord avec l’application Freedomscan, qui reconnaît le texte sur votre appareil.",
        },
        {
          q: "Le fichier s’ouvre-t-il dans Google Docs, Pages et LibreOffice\u202f?",
          a: "Oui. Un fichier .docx s’ouvre dans Microsoft Word, Google Docs, Apple Pages et LibreOffice.",
        },
        {
          q: "Mon PDF est-il envoyé sur un serveur\u202f?",
          a: "Non. Il est converti dans votre navigateur et ne quitte jamais votre appareil.",
        },
      ],
      ui: {
        convert: "Convertir en Word",
        scannedWarning:
          "Ce PDF ressemble à un scan sans couche de texte\u202f: le fichier Word risque d’être presque vide. Le numériser d’abord avec l’application Freedomscan permet d’ajouter le texte reconnu.",
        note: "Converti sur votre appareil\u202f: le texte et la mise en page de base sont conservés.",
      },
    },
    jpgToPdf: {
      name: "JPG en PDF",
      summary: "Réunissez des photos et des images dans un seul PDF.",
      title: "JPG en PDF — réunir des images dans un seul PDF",
      description:
        "Convertissez des images JPG, PNG, HEIC et WebP en un seul PDF. Changez l’ordre, faites pivoter, choisissez A4, Letter ou la taille de l’image. Gratuit, sans envoi.",
      h1: "Convertissez des images JPG en PDF",
      lead: "Réunissez une ou plusieurs images dans un seul PDF, dans l’ordre de votre choix. Fonctionne avec JPG, PNG, HEIC et WebP.",
      steps: [
        "Choisissez une ou plusieurs images.",
        "Mettez-les dans l’ordre, faites pivoter celles qui sont mal orientées et choisissez un format de page.",
        "Téléchargez le PDF.",
      ],
      faq: [
        {
          q: "Puis-je réunir beaucoup de photos dans un seul PDF\u202f?",
          a: "Oui. Chaque image devient une page, dans l’ordre affiché. Utilisez les flèches pour changer l’ordre.",
        },
        {
          q: "Est-ce que ça marche avec les photos d’iPhone (HEIC)\u202f?",
          a: "Oui, dans les navigateurs capables d’ouvrir le HEIC, comme Safari. Dans les autres navigateurs, exportez d’abord les photos en JPG.",
        },
        {
          q: "Mes photos vont-elles perdre en qualité\u202f?",
          a: "Les fichiers JPG et PNG sont intégrés au PDF tels quels. Les autres formats, et les photos que vous faites pivoter, sont réenregistrés en haute qualité.",
        },
        {
          q: "Mes images sont-elles envoyées sur un serveur\u202f?",
          a: "Non. Le PDF est créé dans votre navigateur\u202f; vos images ne quittent jamais votre appareil.",
        },
      ],
      ui: {
        create: "Créer le PDF",
        orderHint: "Les pages suivent cet ordre. Utilisez les flèches pour les déplacer.",
        formatsNote: "JPG, PNG, WebP, et HEIC si le navigateur le prend en charge.",
      },
    },
    mergePdf: {
      name: "Fusionner des PDF",
      summary: "Réunissez plusieurs PDF en un seul fichier.",
      title: "Fusionner des PDF en un seul, dans votre navigateur",
      description:
        "Réunissez plusieurs fichiers PDF en un seul document, dans l’ordre de votre choix. Gratuit, sans inscription ni filigrane. Fusion sur votre appareil, sans envoi.",
      h1: "Fusionnez des fichiers PDF",
      lead: "Réunissez des PDF en un seul fichier, dans l’ordre de votre choix. Tout se passe sur votre appareil.",
      steps: [
        "Choisissez au moins deux fichiers PDF.",
        "Mettez-les dans l’ordre voulu.",
        "Téléchargez le PDF fusionné.",
      ],
      faq: [
        {
          q: "Y a-t-il une limite de fichiers ou de pages\u202f?",
          a: "Pas de limite fixe. Pour les très gros fichiers, tout dépend de la mémoire de votre appareil.",
        },
        {
          q: "Le texte reste-t-il sélectionnable\u202f?",
          a: "Oui. Les pages sont copiées telles quelles\u202f: le texte reste sélectionnable et on peut toujours y faire des recherches.",
        },
        {
          q: "Puis-je fusionner des PDF protégés par mot de passe\u202f?",
          a: "Retirez d’abord le mot de passe. L’application Freedomscan peut le faire pour les PDF dont vous connaissez le mot de passe.",
        },
        {
          q: "Mes fichiers sont-ils envoyés sur un serveur\u202f?",
          a: "Non. Ils sont fusionnés dans votre navigateur et ne quittent jamais votre appareil.",
        },
      ],
      ui: {
        merge: "Fusionner les PDF",
        needTwo: "Ajoutez au moins deux PDF.",
        orderHint: "Les fichiers sont fusionnés dans cet ordre. Utilisez les flèches pour les déplacer.",
      },
    },
  },
  compressTo: {
    name: "Compresser un PDF à {size}",
    title: "Compresser un PDF à {size} — gratuit, sans envoi",
    description:
      "Besoin d’un PDF de moins de {size} pour un formulaire en ligne\u202f? Réduisez-le à {size} ou moins dans votre navigateur. Gratuit, sans inscription, sans envoi de fichier.",
    h1: "Compressez un PDF à {size}",
    lead: "Choisissez votre PDF\u202f: nous le ramenons à {size} ou moins, tant qu’il reste lisible.",
    faqQ: "Tous les PDF peuvent-ils être compressés à {size}\u202f?",
    faqA: "La plupart, oui. Les longs documents ou les pages pleines de photos peuvent ne pas tenir en {size} tout en restant lisibles. Dans ce cas, nous vous expliquons pourquoi, vous donnons la version la plus légère et vous proposons des solutions, comme diviser le fichier.",
  },
  idPhoto: {
    index: {
      name: "Photos d’identité",
      summary: "Photos de passeport, de visa et d’identité aux formats officiels.",
      title: "Photos d’identité et de passeport aux formats officiels",
      description:
        "Photos de passeport, de visa et d’identité au format officiel de votre pays\u202f: changez le fond, contrôlez le cadrage, imprimez une planche 10×15. Gratuit, sans envoi.",
      h1: "Faites une photo d’identité ou de passeport",
      lead: "Choisissez le document pour lequel il vous faut une photo. Chaque format a sa propre page avec les exigences officielles.",
      chooseSpec: "Choisissez un format",
    },
    page: {
      title: "Photo pour {spec} {size} — gratuit",
      description:
        "Faites une photo pour {spec} au format {size}, sur fond {background}, à partir de n’importe quelle image. Cadrage de la tête vérifié, planche 10×15 cm à imprimer. Gratuit, sans envoi.",
      h1: "Photo pour {spec} au format {size}",
      lead: "Prenez ou choisissez une photo, alignez la tête et téléchargez une photo à ce format exact, ainsi qu’une planche 10×15 cm (4×6 in) à imprimer.",
    },
    steps: [
      "Prenez une photo devant un mur uni, ou choisissez-en une.",
      "Repérez le haut de la tête, les yeux et le menton, puis choisissez la couleur du fond.",
      "Consultez les vérifications, puis téléchargez la photo ou la planche 10×15 cm à imprimer.",
    ],
    faq: [
      {
        q: "Ma photo sera-t-elle acceptée\u202f?",
        a: "Nous recadrons au format officiel et vérifions la taille de la tête, sa position et le fond, mais c’est l’administration qui reçoit la photo qui décide. Lisez les exigences officielles indiquées en lien sur cette page.",
      },
      {
        q: "Puis-je l’imprimer chez moi ou chez un photographe\u202f?",
        a: "Oui. Téléchargez la planche 10×15 cm (4×6 in), imprimez-la à 100\u202f% sur du papier photo, chez vous ou sur n’importe quelle borne photo, puis découpez le long des traits.",
      },
      {
        q: "Retouchez-vous les visages\u202f?",
        a: "Non. La plupart des règles officielles interdisent les retouches\u202f: nous nous contentons de recadrer, de redimensionner et de remplacer le fond.",
      },
      {
        q: "Ma photo est-elle envoyée sur un serveur\u202f?",
        a: "Non. Tout se passe dans votre navigateur, et votre photo ne quitte jamais votre appareil.",
      },
    ],
    sizeFaqQ: "Quelle est la taille d’une photo pour {spec}\u202f?",
    sizeFaqA: "{size}{pixels}, sur fond {background}.",
    specLabel: "{purpose} ({country})",
    purposes: {
      passport: "passeport",
      visa: "visa",
      passport_visa: "passeport et visa",
      id_card: "carte d’identité",
      resume: "CV",
      drivers_license: "permis de conduire",
      residence_permit: "titre de séjour",
      exam: "inscription aux examens",
      general: "documents administratifs",
    },
    regionNames: { schengen: "Schengen", eu: "UE", hk: "Hong Kong" },
    backgrounds: {
      white: "blanc",
      off_white: "blanc cassé",
      light_gray: "gris clair",
      light: "clair et uni",
      blue: "bleu",
      red: "rouge",
    },
    table: {
      size: "Format",
      pixels: "Pixels (photo numérique)",
      dpi: "Résolution",
      headHeight: "Hauteur de la tête (du menton au sommet des cheveux)",
      eyeLine: "Ligne des yeux (depuis le bord inférieur)",
      background: "Fond",
      glasses: "Lunettes",
      fileSize: "Taille du fichier (photo numérique)",
      notes: "Remarques",
    },
    glassesAllowed: "Autorisées",
    glassesNotAllowed: "Non autorisées",
    rangeMm: "{min}–{max} mm",
    rangeBytes: "{min}–{max}",
    upTo: "jusqu’à {max}",
    atLeast: "au moins {min}",
    ui: {
      guidesTitle: "Alignez la tête",
      guidesHint:
        "Faites glisser chaque ligne, ou sélectionnez-la et utilisez les flèches du clavier\u202f: sommet des cheveux, yeux, menton et milieu du visage.",
      guideTop: "Haut de la tête",
      guideEyes: "Yeux",
      guideChin: "Menton",
      guideCenter: "Milieu du visage",
      background: "Couleur du fond",
      make: "Créer la photo",
      resultTitle: "Votre photo",
      checksTitle: "Vérifications",
      status: { pass: "Conforme", warn: "À vérifier", unknown: "Vérification impossible" },
      checks: {
        head_height: "Taille de la tête",
        eye_position: "Position des yeux",
        background_uniform: "Fond uniforme",
        shadow: "Ombres",
        glasses: "Lunettes",
        centered: "Centrage",
        resolution: "Résolution",
      },
      acceptanceNote: "C’est l’administration qui reçoit la photo qui décide de l’accepter ou non.",
      downloadPhoto: "Télécharger la photo (JPG)",
      downloadSheet: "Télécharger la planche 10×15 cm à imprimer",
      sheetNote:
        "Imprimez la planche à 100\u202f% sur du papier photo 10×15 cm (4×6 in), puis découpez le long des traits.",
      noRetouch: "Nous ne retouchons pas les visages\u202f: les règles officielles l’interdisent.",
      glassesOff: "Retirez vos lunettes pour cette photo.",
      expression: "Regardez l’objectif avec une expression neutre, la bouche fermée et les yeux ouverts.",
    },
  },
  presets: {
    index: {
      name: "Règles de dépôt de fichiers",
      summary: "Les règles de fichiers des sites officiels, avec un vérificateur.",
      title: "Règles de dépôt de fichiers sur les sites officiels",
      description:
        "Taille, format et pages acceptés par les portails de visa, d’immigration et de l’État, avec sources officielles. Vérifiez et corrigez vos fichiers dans le navigateur.",
      h1: "Règles de dépôt de fichiers",
      lead: "Ce que chaque site accepte, avec un lien vers la source officielle et la date de notre dernière vérification. Vérifiez vos fichiers avant de les déposer.",
    },
    page: {
      title: "{name}\u202f: taille et format des fichiers",
      description:
        "{name} accepte les fichiers {formats}, jusqu’à {maxFile} chacun. Vérifiez-les et corrigez-les dans votre navigateur\u202f: compression, conversion ou découpage. Rien n’est envoyé.",
      descriptionNoLimit:
        "{name} accepte les fichiers {formats}. Vérifiez-les et corrigez-les dans votre navigateur\u202f: compression, conversion ou découpage. Rien n’est envoyé.",
      h1: "{name}\u202f: règles de dépôt de fichiers",
      lead: "Vérifiez vos fichiers par rapport à ces règles et corrigez-les sur votre appareil avant de les déposer.",
    },
    steps: [
      "Choisissez les fichiers que vous allez déposer.",
      "Voyez quelles règles chaque fichier respecte et corrigez le reste\u202f: compression, conversion ou découpage.",
      "Téléchargez les fichiers corrigés et déposez-les sur le site officiel.",
    ],
    faq: [
      {
        q: "Ces exigences sont-elles officielles\u202f?",
        a: "Elles proviennent de la source officielle indiquée en lien sur cette page, avec la date de notre dernière vérification. Les sites changent leurs règles\u202f: consultez la page officielle avant de déposer votre dossier.",
      },
      {
        q: "Et si mon fichier est trop lourd\u202f?",
        a: "Utilisez «\u202fCompresser\u202f» pour faire passer un PDF sous la limite. S’il ne tient toujours pas, divisez-le en plusieurs fichiers, si le site le permet.",
      },
      {
        q: "Envoyez-vous quelque chose à ma place\u202f?",
        a: "Non. Nous vous aidons seulement à préparer les fichiers. C’est vous qui les déposez sur le site officiel.",
      },
      {
        q: "Mes fichiers sont-ils envoyés à Freedomscan\u202f?",
        a: "Non. Les vérifications et les corrections se font dans votre navigateur\u202f; vos fichiers ne quittent jamais votre appareil.",
      },
    ],
    table: {
      formats: "Formats acceptés",
      maxFile: "Taille max. par fichier",
      maxTotal: "Taille totale max.",
      maxPages: "Pages max. par fichier",
      color: "Couleur",
      dpi: "Résolution",
      paper: "Format du papier",
      combine: "Fichiers",
      naming: "Nom du fichier",
      notes: "Remarques",
    },
    colors: { color: "Couleur", grayscale: "Niveaux de gris", bw: "Noir et blanc", any: "Indifférent" },
    papers: { A4: "A4", Letter: "US Letter", any: "Indifférent" },
    combine: { single_file: "Tout dans un seul fichier", file_per_item: "Un fichier par document", any: "Au choix" },
    noLimit: "Aucune limite indiquée",
    dpiRange: "{min}–{max} dpi",
    dpiMin: "au moins {min} dpi",
    dpiMax: "jusqu’à {max} dpi",
    ui: {
      checkTitle: "Vérifiez vos fichiers",
      allGood: "Conforme aux règles indiquées.",
      formatBad: "Les fichiers {type} ne sont pas acceptés. Formats autorisés\u202f: {formats}.",
      sizeBad: "{size} dépasse la limite de {max} par fichier.",
      pagesBad: "{pages} pages\u202f; la limite est de {max} par fichier.",
      totalBad: "Ensemble, ces fichiers font {size}\u202f; la limite est de {max}.",
      combineHint: "Ce site demande tout dans un seul fichier.",
      pagesUnknown: "Impossible de compter les pages.",
      fixCompress: "Compresser à {max}",
      fixSplit: "Diviser en fichiers de {max} pages",
      fixConvert: "Convertir en PDF",
      fixCombine: "Réunir en un seul PDF",
    },
  },
  ui: {
    chooseFile: "Choisir un fichier",
    chooseFiles: "Choisir des fichiers",
    takePhoto: "Prendre une photo",
    dropHint: "ou déposez vos fichiers ici",
    addMore: "En ajouter",
    remove: "Retirer",
    moveUp: "Monter",
    moveDown: "Descendre",
    rotate: "Faire pivoter",
    startOver: "Recommencer",
    download: "Télécharger",
    downloadPdf: "Télécharger le PDF",
    downloadJpg: "Télécharger le JPG",
    downloadPng: "Télécharger le PNG",
    downloadDocx: "Télécharger le fichier Word",
    working: "Traitement en cours…",
    loadingEngine: "Chargement de l’outil. Cela n’arrive qu’une fois.",
    ready: "{name} est prêt.",
    pages: { one: "{count} page", other: "{count} pages" },
    files: { one: "{count} fichier", other: "{count} fichiers" },
    notPdf: "{name} n’est pas un PDF. Choisissez un fichier .pdf.",
    notImage: "{name} n’est pas une image que ce navigateur peut ouvrir. Essayez JPG ou PNG.",
    encrypted: "{name} est protégé par un mot de passe. Retirez d’abord le mot de passe.",
    genericError:
      "Un problème est survenu avec ce fichier. Il n’a pas été envoyé\u202f: il se trouve toujours uniquement sur votre appareil. Réessayez, ou essayez un autre fichier.",
    comingSoonTitle: "Bientôt prêt",
    comingSoonBody:
      "Cet outil est en cours de finalisation et fonctionnera bientôt ici. Votre fichier est resté sur votre appareil.",
    paperSize: "Format de page",
    paperFit: "Taille de l’image",
    paperA4: "A4",
    paperLetter: "Letter",
    sizeChange: "{before} → {after}",
    keepInLibrary: "Envie de garder vos documents bien rangés\u202f?",
    keepInLibraryLink: "Enregistrez-le dans votre bibliothèque Freedomscan gratuite",
    privacyInline: "Traité sur cet appareil. Rien n’est envoyé.",
    preview: "Aperçu",
    fileItem: "{name}, {size}",
  },
} satisfies SiteCopy;

export default fr;
