import type { SiteCopy } from "./types.ts";

// Spanish for a global audience: Latin American terms where Spain and Latin America differ
// ("visa", "licencia de conducir"), tú form. "100\u00a0%" uses a no-break space (RAE/Fundéu).
const es = {
  site: {
    tagline: "Todas las funciones de escáner, gratis. Tus archivos, donde tú quieras.",
    skipToContent: "Saltar al contenido",
    allTools: "Todas las herramientas",
    language: "Idioma",
    privacyTitle: "Los archivos nunca salen de tu navegador",
    privacyBody: "Todo se procesa en tu dispositivo. Sin subir archivos, sin cuenta, sin rastreadores, sin cookies.",
    badges: { free: "Gratis", noSignup: "Sin registro", noWatermark: "Sin marca de agua" },
    howItWorks: "Cómo funciona",
    stepN: "Paso {n}",
    faqTitle: "Preguntas y respuestas",
    relatedTitle: "Herramientas relacionadas",
    specTitle: "Requisitos",
    breadcrumbHome: "Inicio",
    source: {
      official: "Fuente oficial",
      none: "Aún no hay enlace oficial",
      verified: "Última verificación: {date}",
      notVerified: "Aún sin verificar — consulta el sitio oficial antes de enviar tu solicitud.",
    },
    cta: {
      title: "Guárdalo junto al resto de tus documentos",
      body: "Freedomscan es una app de escáner gratuita. Todas las funciones son gratis y tus archivos son PDF normales guardados donde tú elijas: tu teléfono, tu propia nube o la nuestra.",
      save: "Guárdalo en tu biblioteca gratuita",
      app: "Descarga la app",
    },
    footer: {
      about: "Las herramientas de Freedomscan funcionan por completo en tu navegador. No se sube nada de lo que abras aquí.",
      license: "Código abierto bajo licencia AGPL-3.0",
      source: "Código fuente",
      languages: "Idiomas",
      icpPending: "Registro ICP en trámite",
    },
    notFound: {
      title: "Página no encontrada",
      body: "Esta página no existe o se ha movido.",
      home: "Ir a todas las herramientas",
    },
  },
  home: {
    title: "Escáner y herramientas PDF gratis en tu navegador",
    description:
      "Convierte fotos en escaneos, junta las dos caras de tu documento, haz fotos para pasaporte y comprime, une o convierte PDF. Gratis, sin registro y sin subir nada.",
    h1: "Escáner y herramientas PDF gratis que funcionan en tu navegador",
    lead: "Escanea, haz fotos para documentos y arregla tus PDF sin instalar nada. Tus archivos se quedan en tu dispositivo.",
    scanTitle: "Escanear",
    pdfTitle: "PDF",
    idPhotoTitle: "Fotos para pasaporte y documentos",
    idPhotoLead: "Una página por cada tamaño oficial, con sus requisitos.",
    presetTitle: "Requisitos para subir archivos",
    presetLead: "Las reglas de archivos de los sitios oficiales, con enlace a la fuente.",
    seeAll: "Ver todo",
    whyTitle: "En qué se diferencian estas herramientas",
    why: [
      {
        title: "Privadas por diseño",
        body: "Tus archivos los procesa tu propio navegador. Nunca nos llegan, así que no podemos perderlos, leerlos ni venderlos.",
      },
      {
        title: "Gratis, sin letra pequeña",
        body: "Sin registro, sin correo electrónico, sin marca de agua, sin límite de páginas, sin anuncios.",
      },
      {
        title: "Código abierto",
        body: "Todo el código es público bajo la licencia AGPL-3.0, así que cualquiera puede comprobar lo que hace.",
      },
    ],
  },
  root: {
    title: "Freedomscan — escáner y herramientas PDF gratis",
    description:
      "Escáner y herramientas PDF gratis que funcionan en tu navegador, en 10 idiomas. Los archivos nunca salen de tu dispositivo.",
    h1: "Elige tu idioma",
    lead: "Escáner y herramientas PDF gratis que funcionan en tu navegador. Los archivos nunca salen de tu dispositivo.",
  },
  tools: {
    photoToScan: {
      name: "Foto a escaneo",
      summary: "Convierte la foto de una página tomada con el teléfono en un escaneo limpio y plano.",
      title: "Foto a PDF escaneado — enderezar y limpiar",
      description:
        "Convierte la foto de un documento en un escaneo limpio: detecta los bordes, endereza la página, blanquea el papel y guarda en PDF o JPG. Gratis y sin subir nada.",
      h1: "Convierte una foto en un documento escaneado",
      lead: "Toma o elige una foto de una página. Detectamos los bordes, la enderezamos y la limpiamos para que parezca escaneada.",
      steps: [
        "Toma una foto de la página o elige una que ya tengas.",
        "Revisa el resultado y elige un aspecto: automático, color, escala de grises o blanco y negro.",
        "Descarga un PDF o un JPG.",
      ],
      faq: [
        {
          q: "¿Se sube mi documento a algún lugar?",
          a: "No. Tu navegador procesa la foto en tu dispositivo. No se envía nada ni a nosotros ni a nadie más.",
        },
        {
          q: "¿Cómo consigo el mejor resultado?",
          a: "Coloca la página plana sobre una superficie oscura y lisa, haz que ocupe casi todo el encuadre y evita sombras y reflejos. Lo mejor es una luz natural uniforme.",
        },
        {
          q: "¿Puedo poner varias páginas en un solo PDF?",
          a: "Sí. Añade todas las fotos que quieras; cada una será una página, en el orden que se muestra.",
        },
        {
          q: "¿Se puede buscar en el texto?",
          a: "En esta herramienta web, no. La app Freedomscan reconoce el texto en tu dispositivo y permite buscar en los escaneos.",
        },
        {
          q: "¿De verdad es gratis?",
          a: "Sí. Sin registro, sin marca de agua y sin límite de páginas. Freedomscan solo cobra por funciones opcionales de la app: almacenamiento en la nube e IA en la nube.",
        },
      ],
      ui: {
        look: "Aspecto",
        filters: { auto: "Automático", color: "Color", grayscale: "Escala de grises", bw: "Blanco y negro" },
        edgesFound: "Bordes detectados y página enderezada.",
        edgesNotFound:
          "No se encontraron los bordes de la página, así que se usa la foto entera. Ayuda un fondo oscuro y liso.",
        pageN: "Página {n}",
        tip: "Consejo: pon la página sobre una superficie oscura y lisa, y evita las sombras.",
      },
    },
    idCardCopy: {
      name: "Documento por ambas caras en una página",
      summary: "Las dos caras de una tarjeta en una página A4 o Letter, a tamaño real.",
      title: "Documento de identidad por ambas caras en una página",
      description:
        "Pon las dos caras de tu documento o licencia de conducir en una página A4 o Letter, a tamaño real y con marca de agua opcional. Gratis, en PDF o JPG, sin subir nada.",
      h1: "Pon las dos caras de tu documento de identidad en una página",
      lead: "Añade una foto del anverso y otra del reverso. Recortamos cada cara al tamaño de tarjeta (85,6 × 54 mm) y colocamos las dos en una página que se imprime a tamaño real.",
      steps: [
        "Toma o elige una foto del anverso y luego otra del reverso.",
        "Elige A4 o Letter y añade una marca de agua si quieres.",
        "Descarga el PDF o el JPG e imprímelo al 100\u00a0%.",
      ],
      faq: [
        {
          q: "¿Se imprime al tamaño real de la tarjeta?",
          a: "Sí, si imprimes al 100\u00a0% («Tamaño real»). Desactiva «Ajustar a la página» en el cuadro de impresión; si no, la impresora cambia la escala de la página.",
        },
        {
          q: "¿Para qué sirve la marca de agua?",
          a: "Una línea como «Solo para solicitud de alquiler · 21/12/2026» en la copia hace más difícil que alguien reutilice tu documento para otra cosa.",
        },
        {
          q: "¿Sirve para licencias de conducir y otras tarjetas?",
          a: "Sí. Sirve cualquier tarjeta del tamaño estándar ID-1: documentos nacionales de identidad, licencias de conducir, permisos de residencia, tarjetas de seguro y tarjetas bancarias.",
        },
        {
          q: "¿Se sube mi documento?",
          a: "No. Las fotos se procesan en tu navegador y nunca salen de tu dispositivo. Al cerrar la pestaña, desaparecen.",
        },
      ],
      ui: {
        front: "Anverso",
        back: "Reverso (opcional)",
        watermark: "Marca de agua (opcional)",
        watermarkPlaceholder: "Solo para solicitud de alquiler",
        watermarkHint: "Escribe para quién es la copia y la fecha.",
        create: "Crear página",
        printNote:
          "Imprime al 100\u00a0% («Tamaño real»), no con «Ajustar a la página», para que la tarjeta salga a su tamaño real.",
        cardNotFound:
          "No se encontraron los bordes de la tarjeta, así que se usa la foto entera. Recorta más cerca de la tarjeta o fotografíala sobre una superficie oscura y lisa.",
      },
    },
    signature: {
      name: "Quitar el fondo de una firma",
      summary: "La foto de tu firma se convierte en un PNG transparente.",
      title: "Quitar el fondo de una firma — PNG transparente",
      description:
        "Toma una foto de tu firma en papel y obtén un PNG transparente y limpio para ponerlo en documentos. Ajusta la sensibilidad y el color de la tinta. Gratis, sin subir nada.",
      h1: "Crea una firma transparente a partir de una foto",
      lead: "Firma en un papel blanco, tómale una foto y obtén tu firma como PNG con fondo transparente.",
      steps: [
        "Firma en un papel blanco liso y tómale una foto, o elige una que ya tengas.",
        "Ajusta la sensibilidad y el color de la tinta hasta que solo quede la firma.",
        "Descarga el PNG transparente.",
      ],
      faq: [
        {
          q: "¿Cómo pongo el PNG en un PDF o en un documento de Word?",
          a: "Insértalo como imagen. Como el fondo es transparente, sobre el documento solo se ve la tinta.",
        },
        {
          q: "¿Por qué hay puntos grises alrededor de mi firma?",
          a: "La textura del papel o alguna sombra se tomó como tinta. Sube la sensibilidad o repite la foto con luz uniforme.",
        },
        {
          q: "¿Se guarda mi firma en algún lugar?",
          a: "No. Se procesa en tu navegador y nunca se sube. Guarda el PNG en un lugar seguro, como harías con un sello.",
        },
        {
          q: "¿Tiene validez legal la imagen de una firma?",
          a: "Depende del documento y del país. Muchos formularios cotidianos la aceptan; algunos contratos exigen una firma electrónica certificada. Si tienes dudas, consulta al destinatario.",
        },
      ],
      ui: {
        sensitivity: "Sensibilidad",
        sensitivityHint: "Súbela si queda textura del papel; bájala si desaparecen los trazos finos.",
        inkColor: "Color de la tinta",
        inks: { original: "Original", black: "Negro", blue: "Azul" },
        trim: "Recortar el espacio vacío",
        previewLabel: "Firma sobre fondo transparente",
        tip: "Consejo: usa tinta oscura sobre papel blanco liso y toma la foto con luz uniforme.",
      },
    },
    compressPdf: {
      name: "Comprimir PDF",
      summary: "Reduce un PDF hasta un límite de tamaño, como 200 KB o 1 MB.",
      title: "Comprimir PDF a un tamaño máximo, en privado",
      description:
        "Reduce un PDF a menos de 200 KB, 500 KB, 1 MB o el tamaño que pida un formulario. Funciona en tu navegador y el archivo nunca se sube. Gratis, sin registro.",
      h1: "Comprime un PDF al tamaño que necesitas",
      lead: "Elige el límite que pide el sitio web. Reducimos las imágenes de las páginas hasta que el archivo quepa.",
      steps: [
        "Elige el PDF que necesitas reducir.",
        "Elige un límite de tamaño: 200 KB, 500 KB, 1 MB, 2 MB o uno personalizado.",
        "Descarga el PDF reducido.",
      ],
      faq: [
        {
          q: "¿Por qué no todos los PDF pueden bajar de 200 KB?",
          a: "Los documentos largos y las páginas llenas de fotos necesitan un mínimo de datos para seguir siendo legibles. Si no se puede llegar al límite, te lo decimos, te damos la versión más pequeña y te sugerimos qué probar, como dividir el archivo.",
        },
        {
          q: "¿El texto seguirá nítido?",
          a: "El texto real sigue nítido y se puede buscar, porque solo se comprimen las imágenes. Las páginas escaneadas son imágenes, así que pierden nitidez a medida que el archivo se reduce.",
        },
        {
          q: "¿Se sube mi PDF?",
          a: "No. La compresión se hace en tu navegador y el archivo nunca sale de tu dispositivo, así que puedes usarla con documentos confidenciales.",
        },
        {
          q: "¿Se modifica mi archivo original?",
          a: "No. Descargas una copia nueva y más pequeña; el original queda igual.",
        },
      ],
      ui: {
        target: "Límite de tamaño",
        custom: "Personalizado",
        customLabel: "Límite de tamaño en KB",
        currentSize: "Tamaño actual: {size}",
        alreadySmall: "Este archivo ocupa {size}, ya por debajo de {target}. Puedes usarlo tal como está.",
        compress: "Comprimir",
        achieved: "Listo: {before} → {after}",
        notAchieved: "No se pudo bajar de {target}. La versión más pequeña ocupa {after}.",
        reasonTitle: "Por qué",
        suggestionsTitle: "Qué puedes probar",
        downloadSmallest: "Descargar la versión más pequeña",
        note: "Creamos un archivo nuevo; tu original queda igual.",
      },
    },
    pdfToWord: {
      name: "PDF a Word",
      summary: "Convierte un PDF en un archivo .docx editable.",
      title: "Convertir PDF a Word en tu propio dispositivo",
      description:
        "Convierte un PDF en un documento de Word editable (.docx) en tu navegador. Conserva el texto y el diseño básico. Gratis, sin registro y sin subir el archivo.",
      h1: "Convierte un PDF a Word",
      lead: "Obtén un .docx editable con el texto y el diseño básico de tu PDF. La conversión se hace en tu dispositivo.",
      steps: ["Elige un PDF.", "Se convierte en tu navegador.", "Descarga el documento de Word (.docx)."],
      faq: [
        {
          q: "¿El diseño quedará exactamente igual?",
          a: "Este convertidor, que funciona en tu dispositivo, conserva el texto, los párrafos y el formato básico. Los diseños complejos, las tablas y las fuentes especiales pueden necesitar algunos retoques en Word.",
        },
        {
          q: "¿Puede convertir PDF escaneados?",
          a: "Solo si el PDF tiene una capa de texto. Un escaneo simple no es más que imágenes de páginas; escanéalo primero con la app Freedomscan, que reconoce el texto en tu dispositivo.",
        },
        {
          q: "¿El archivo se abre en Google Docs, Pages y LibreOffice?",
          a: "Sí. Un archivo .docx se abre en Microsoft Word, Google Docs, Apple Pages y LibreOffice.",
        },
        { q: "¿Se sube mi PDF?", a: "No. Se convierte en tu navegador y nunca sale de tu dispositivo." },
      ],
      ui: {
        convert: "Convertir a Word",
        scannedWarning:
          "Este PDF parece un escaneo sin capa de texto, así que el archivo de Word puede quedar casi vacío. Si antes lo escaneas con la app Freedomscan, se añade el texto reconocido.",
        note: "Convertido en tu dispositivo: se conservan el texto y el diseño básico.",
      },
    },
    jpgToPdf: {
      name: "JPG a PDF",
      summary: "Junta fotos e imágenes en un solo PDF.",
      title: "JPG a PDF — combina imágenes en un solo PDF",
      description:
        "Convierte imágenes JPG, PNG, HEIC y WebP en un solo PDF. Ordena y gira las páginas, y elige A4, Letter o el tamaño de la imagen. Gratis, en tu navegador, sin subir nada.",
      h1: "Convierte imágenes JPG a PDF",
      lead: "Pon una o varias imágenes en un solo PDF, en el orden que quieras. Funciona con JPG, PNG, HEIC y WebP.",
      steps: [
        "Elige una o más imágenes.",
        "Ordénalas, gira las que estén de lado y elige un tamaño de página.",
        "Descarga el PDF.",
      ],
      faq: [
        {
          q: "¿Puedo juntar muchas fotos en un solo PDF?",
          a: "Sí. Cada imagen se convierte en una página, en el orden que se muestra. Usa las flechas para cambiar el orden.",
        },
        {
          q: "¿Funciona con fotos de iPhone (HEIC)?",
          a: "Sí, en los navegadores que pueden abrir HEIC, como Safari. En otros navegadores, exporta primero las fotos como JPG.",
        },
        {
          q: "¿Mis fotos perderán calidad?",
          a: "Los archivos JPG y PNG entran en el PDF tal como están. Los demás formatos, y las fotos que gires, se vuelven a guardar con alta calidad.",
        },
        {
          q: "¿Se suben mis imágenes?",
          a: "No. El PDF se crea en tu navegador; tus imágenes nunca salen de tu dispositivo.",
        },
      ],
      ui: {
        create: "Crear PDF",
        orderHint: "Las páginas siguen este orden. Usa las flechas para moverlas.",
        formatsNote: "JPG, PNG, WebP y HEIC si el navegador lo admite.",
      },
    },
    mergePdf: {
      name: "Unir PDF",
      summary: "Junta varios PDF en un solo archivo.",
      title: "Unir archivos PDF en uno solo, en tu navegador",
      description:
        "Une varios archivos PDF en un solo documento, en el orden que elijas. Gratis, sin registro y sin marca de agua. Se unen en tu dispositivo y nunca se suben.",
      h1: "Une archivos PDF",
      lead: "Junta varios PDF en un solo archivo, en el orden que elijas. Todo ocurre en tu dispositivo.",
      steps: ["Elige dos o más archivos PDF.", "Ponlos en el orden que quieras.", "Descarga el PDF unido."],
      faq: [
        {
          q: "¿Hay un límite de archivos o de páginas?",
          a: "No hay un límite fijo. Con archivos muy grandes, depende de la memoria de tu dispositivo.",
        },
        {
          q: "¿El texto se puede seguir seleccionando?",
          a: "Sí. Las páginas se copian tal como están, así que el texto se puede seleccionar y buscar.",
        },
        {
          q: "¿Puedo unir PDF protegidos con contraseña?",
          a: "Quita primero la contraseña. La app Freedomscan puede hacerlo si conoces la contraseña del PDF.",
        },
        { q: "¿Se suben mis archivos?", a: "No. Se unen en tu navegador y nunca salen de tu dispositivo." },
      ],
      ui: {
        merge: "Unir PDF",
        needTwo: "Añade al menos dos PDF.",
        orderHint: "Los archivos se unen en este orden. Usa las flechas para moverlos.",
      },
    },
  },
  compressTo: {
    name: "Comprimir PDF a {size}",
    title: "Comprimir PDF a {size} — gratis, sin subir archivos",
    description:
      "¿Necesitas un PDF de menos de {size} para un formulario? Redúcelo a {size} o menos en tu navegador. Gratis, sin registro y sin subir el archivo.",
    h1: "Comprime un PDF a {size}",
    lead: "Elige tu PDF y lo dejamos en {size} o menos, siempre que siga siendo legible.",
    faqQ: "¿Se puede comprimir cualquier PDF a {size}?",
    faqA: "Casi siempre, sí. Los documentos largos o las páginas llenas de fotos pueden no caber en {size} sin dejar de ser legibles. Si pasa, te explicamos por qué, te damos la versión más pequeña y te sugerimos opciones, como dividir el archivo.",
  },
  idPhoto: {
    index: {
      name: "Fotos para documentos",
      summary: "Fotos para pasaporte, visa y documentos en tamaños oficiales.",
      title: "Fotos para pasaporte y documentos en tamaño oficial",
      description:
        "Haz fotos para pasaporte, visa y documentos en el tamaño oficial de tu país. Cambia el fondo, comprueba la cabeza e imprime en 10×15 cm. Gratis, sin subir nada.",
      h1: "Haz una foto para pasaporte o documento",
      lead: "Elige el documento para el que necesitas la foto. Cada tamaño tiene su propia página con los requisitos oficiales.",
      chooseSpec: "Elige un tamaño",
    },
    page: {
      title: "Foto para {spec} {size} — gratis",
      description:
        "Haz una foto para {spec} ({size}, fondo {background}) con cualquier imagen. Ajusta el tamaño de la cabeza, revísala e imprime una hoja de 10×15 cm. Gratis, sin subir nada.",
      h1: "Foto para {spec} ({size})",
      lead: "Toma o elige una foto, alinea la cabeza y descarga la foto en este tamaño exacto, además de una hoja de 10×15 cm (4×6 in) para imprimir.",
    },
    steps: [
      "Toma una foto delante de una pared lisa o elige una que ya tengas.",
      "Marca la parte superior de la cabeza, los ojos y la barbilla, y elige el color de fondo.",
      "Revisa las comprobaciones y descarga la foto o la hoja de 10×15 cm para imprimir.",
    ],
    faq: [
      {
        q: "¿Me aceptarán la foto?",
        a: "Recortamos al tamaño oficial y comprobamos el tamaño de la cabeza, la posición y el fondo, pero la decisión final la toma la oficina que recibe la foto. Lee los requisitos oficiales enlazados en esta página.",
      },
      {
        q: "¿Puedo imprimirla en casa o en una tienda de fotos?",
        a: "Sí. Descarga la hoja de 10×15 cm (4×6 in), imprímela al 100\u00a0% en papel fotográfico en casa o en cualquier tienda de fotografía y recorta por las líneas.",
      },
      {
        q: "¿Se retocan las caras?",
        a: "No. La mayoría de las normas oficiales prohíben los retoques, así que solo recortamos, cambiamos el tamaño y sustituimos el fondo.",
      },
      {
        q: "¿Se sube mi foto?",
        a: "No. Todo ocurre en tu navegador y tu foto nunca sale de tu dispositivo.",
      },
    ],
    sizeFaqQ: "¿Qué tamaño tiene la foto para {spec}?",
    sizeFaqA: "{size}{pixels}, con fondo {background}.",
    specLabel: "{purpose} de {country}",
    purposes: {
      passport: "pasaporte",
      visa: "visa",
      passport_visa: "pasaporte y visa",
      id_card: "documento de identidad",
      resume: "currículum",
      drivers_license: "licencia de conducir",
      residence_permit: "permiso de residencia",
      exam: "inscripción en exámenes",
      general: "documentos oficiales",
    },
    regionNames: { schengen: "Schengen", eu: "UE", hk: "Hong Kong" },
    backgrounds: {
      white: "blanco",
      off_white: "casi blanco",
      light_gray: "gris claro",
      light: "claro y liso",
      blue: "azul",
      red: "rojo",
    },
    table: {
      size: "Tamaño",
      pixels: "Píxeles (foto digital)",
      dpi: "Resolución",
      headHeight: "Altura de la cabeza (de la barbilla a lo alto del pelo)",
      eyeLine: "Línea de los ojos (desde el borde inferior)",
      background: "Fondo",
      glasses: "Gafas",
      fileSize: "Tamaño del archivo (foto digital)",
      notes: "Notas",
    },
    glassesAllowed: "Permitidas",
    glassesNotAllowed: "No permitidas",
    rangeMm: "{min}–{max} mm",
    rangeBytes: "{min}–{max}",
    upTo: "hasta {max}",
    atLeast: "al menos {min}",
    ui: {
      guidesTitle: "Alinea la cabeza",
      guidesHint:
        "Arrastra cada línea, o selecciónala y usa las teclas de flecha: parte superior del pelo, ojos, barbilla y centro de la cara.",
      guideTop: "Parte superior de la cabeza",
      guideEyes: "Ojos",
      guideChin: "Barbilla",
      guideCenter: "Centro de la cara",
      background: "Color de fondo",
      make: "Crear foto",
      resultTitle: "Tu foto",
      checksTitle: "Comprobaciones",
      status: { pass: "Correcto", warn: "Revísalo", unknown: "No se pudo comprobar" },
      checks: {
        head_height: "Tamaño de la cabeza",
        eye_position: "Posición de los ojos",
        background_uniform: "Fondo uniforme",
        shadow: "Sombras",
        glasses: "Gafas",
        centered: "Centrado",
        resolution: "Resolución",
      },
      acceptanceNote: "La oficina que recibe la foto es quien decide si la acepta.",
      downloadPhoto: "Descargar foto (JPG)",
      downloadSheet: "Descargar hoja de 10×15 cm para imprimir",
      sheetNote: "Imprime la hoja al 100\u00a0% en papel fotográfico de 10×15 cm (4×6 in) y recorta por las líneas.",
      noRetouch: "No retocamos caras: las normas oficiales no lo permiten.",
      glassesOff: "Quítate las gafas para esta foto.",
      expression: "Mira a la cámara con expresión neutra, la boca cerrada y los ojos abiertos.",
    },
  },
  presets: {
    index: {
      name: "Requisitos para subir archivos",
      summary: "Las reglas de archivos de los sitios oficiales, con un comprobador.",
      title: "Requisitos de archivos para sitios web oficiales",
      description:
        "Límites de tamaño, formato y páginas de portales de visas, inmigración y gobierno, con su fuente oficial. Revisa y corrige tus archivos en tu navegador.",
      h1: "Requisitos para subir archivos",
      lead: "Qué acepta cada sitio web, con un enlace a la fuente oficial y la fecha de nuestra última comprobación. Revisa tus archivos antes de subirlos.",
    },
    page: {
      title: "{name}: tamaño y formato de archivos",
      description:
        "{name} acepta {formats}, hasta {maxFile} por archivo. Comprueba tus archivos y corrígelos en tu navegador: comprimir, convertir o dividir. Nada sale de tu dispositivo.",
      descriptionNoLimit:
        "{name} acepta {formats}. Comprueba tus archivos y corrígelos en tu navegador: comprimir, convertir o dividir. Nada sale de tu dispositivo.",
      h1: "{name}: requisitos para subir archivos",
      lead: "Comprueba tus archivos con estas reglas y corrígelos en tu dispositivo antes de subirlos.",
    },
    steps: [
      "Elige los archivos que vas a subir.",
      "Mira qué reglas cumple cada archivo y corrige lo demás: comprimir, convertir o dividir.",
      "Descarga los archivos corregidos y súbelos al sitio oficial.",
    ],
    faq: [
      {
        q: "¿Estos requisitos son oficiales?",
        a: "Vienen de la fuente oficial enlazada en esta página, con la fecha en que la comprobamos por última vez. Los sitios web cambian sus reglas, así que revisa la página oficial antes de enviar tu solicitud.",
      },
      {
        q: "¿Y si mi archivo es demasiado grande?",
        a: "Usa «Comprimir» para dejar un PDF por debajo del límite. Si aun así no cabe, divídelo en varios archivos, si el sitio lo permite.",
      },
      {
        q: "¿Se envía algo en mi nombre?",
        a: "No. Solo te ayudamos a preparar los archivos. Los subes tú al sitio web oficial.",
      },
      {
        q: "¿Se suben mis archivos a Freedomscan?",
        a: "No. Las comprobaciones y correcciones se hacen en tu navegador; tus archivos nunca salen de tu dispositivo.",
      },
    ],
    table: {
      formats: "Formatos aceptados",
      maxFile: "Tamaño máximo por archivo",
      maxTotal: "Tamaño máximo total",
      maxPages: "Máximo de páginas por archivo",
      color: "Color",
      dpi: "Resolución",
      paper: "Tamaño de papel",
      combine: "Archivos",
      naming: "Nombre del archivo",
      notes: "Notas",
    },
    colors: { color: "Color", grayscale: "Escala de grises", bw: "Blanco y negro", any: "Cualquiera" },
    papers: { A4: "A4", Letter: "US Letter", any: "Cualquiera" },
    combine: { single_file: "Todo en un solo archivo", file_per_item: "Un archivo por documento", any: "Indistinto" },
    noLimit: "Sin límite indicado",
    dpiRange: "{min}–{max} dpi",
    dpiMin: "al menos {min} dpi",
    dpiMax: "hasta {max} dpi",
    ui: {
      checkTitle: "Comprueba tus archivos",
      allGood: "Cumple las reglas indicadas.",
      formatBad: "No se aceptan archivos {type}. Se permiten: {formats}.",
      sizeBad: "{size} supera el límite de {max} por archivo.",
      pagesBad: "{pages} páginas; el límite es de {max} por archivo.",
      totalBad: "En total, estos archivos ocupan {size}; el límite es de {max}.",
      combineHint: "Este sitio pide todo en un solo archivo.",
      pagesUnknown: "No se pudieron contar las páginas.",
      fixCompress: "Comprimir a {max}",
      fixSplit: "Dividir en archivos de {max} páginas",
      fixConvert: "Convertir a PDF",
      fixCombine: "Juntar en un solo PDF",
    },
  },
  ui: {
    chooseFile: "Elegir archivo",
    chooseFiles: "Elegir archivos",
    takePhoto: "Tomar foto",
    dropHint: "o arrastra los archivos aquí",
    addMore: "Añadir más",
    remove: "Quitar",
    moveUp: "Mover arriba",
    moveDown: "Mover abajo",
    rotate: "Girar",
    startOver: "Empezar de nuevo",
    download: "Descargar",
    downloadPdf: "Descargar PDF",
    downloadJpg: "Descargar JPG",
    downloadPng: "Descargar PNG",
    downloadDocx: "Descargar archivo de Word",
    working: "Procesando…",
    loadingEngine: "Cargando la herramienta. Solo pasa la primera vez.",
    ready: "{name} está listo.",
    pages: { one: "{count} página", other: "{count} páginas" },
    files: { one: "{count} archivo", other: "{count} archivos" },
    notPdf: "{name} no es un PDF. Elige un archivo .pdf.",
    notImage: "{name} no es una imagen que este navegador pueda abrir. Prueba con JPG o PNG.",
    encrypted: "{name} está protegido con contraseña. Quita primero la contraseña.",
    genericError:
      "Algo salió mal con este archivo. No se ha subido; sigue solo en tu dispositivo. Vuelve a intentarlo o prueba con otro archivo.",
    comingSoonTitle: "Casi lista",
    comingSoonBody:
      "Esta herramienta aún se está terminando y pronto funcionará aquí. Tu archivo se ha quedado en tu dispositivo.",
    paperSize: "Tamaño de página",
    paperFit: "Igual que la imagen",
    paperA4: "A4",
    paperLetter: "Letter",
    sizeChange: "{before} → {after}",
    keepInLibrary: "¿Quieres tenerlo todo organizado?",
    keepInLibraryLink: "Guárdalo en tu biblioteca gratuita de Freedomscan",
    privacyInline: "Procesado en este dispositivo. No se sube nada.",
    preview: "Vista previa",
    fileItem: "{name}, {size}",
  },
} satisfies SiteCopy;

export default es;
