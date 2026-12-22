import type { SiteCopy } from "./types.ts";

// Portuguese, Brazilian-leaning (arquivo, baixar, cadastro, você) but avoiding words that only
// work in one country (telefone rather than celular/telemóvel).
const pt = {
  site: {
    tagline: "Todos os recursos de scanner, grátis. Seus arquivos, onde você quiser.",
    skipToContent: "Pular para o conteúdo",
    allTools: "Todas as ferramentas",
    language: "Idioma",
    privacyTitle: "Os arquivos nunca saem do seu navegador",
    privacyBody: "Tudo acontece no seu dispositivo. Sem envio de arquivos, sem conta, sem rastreadores, sem cookies.",
    badges: { free: "Grátis", noSignup: "Sem cadastro", noWatermark: "Sem marca d’água" },
    howItWorks: "Como funciona",
    stepN: "Passo {n}",
    faqTitle: "Perguntas e respostas",
    relatedTitle: "Ferramentas relacionadas",
    specTitle: "Requisitos",
    breadcrumbHome: "Início",
    source: {
      official: "Fonte oficial",
      none: "Ainda sem link oficial",
      verified: "Última verificação: {date}",
      notVerified: "Ainda não verificado — confira o site oficial antes de enviar.",
    },
    cta: {
      title: "Guarde junto com o resto dos seus documentos",
      body: "O Freedomscan é um app de scanner gratuito. Todos os recursos são grátis, e seus arquivos são PDFs comuns guardados onde você escolher: no seu telefone, na sua própria nuvem ou na nossa.",
      save: "Salve na sua biblioteca gratuita",
      app: "Baixe o app",
    },
    footer: {
      about: "As ferramentas do Freedomscan funcionam inteiramente no seu navegador. Nada do que você abre aqui é enviado.",
      license: "Código aberto sob a licença AGPL-3.0",
      source: "Código-fonte",
      languages: "Idiomas",
      icpPending: "Registro ICP em andamento",
    },
    notFound: {
      title: "Página não encontrada",
      body: "Esta página não existe ou foi movida.",
      home: "Ver todas as ferramentas",
    },
  },
  home: {
    title: "Scanner e ferramentas de PDF grátis no navegador",
    description:
      "Transforme fotos em digitalizações, junte frente e verso do documento, faça fotos para passaporte e comprima ou converta PDFs. Grátis, sem cadastro, nada é enviado.",
    h1: "Scanner e ferramentas de PDF grátis que funcionam no navegador",
    lead: "Digitalize, faça fotos para documentos e ajuste seus PDFs sem instalar nada. Seus arquivos ficam no seu dispositivo.",
    scanTitle: "Digitalizar",
    pdfTitle: "PDF",
    idPhotoTitle: "Fotos para documentos e passaporte",
    idPhotoLead: "Uma página para cada tamanho oficial, com os requisitos.",
    presetTitle: "Requisitos de envio",
    presetLead: "Regras de arquivos de sites oficiais, com links para a fonte.",
    seeAll: "Ver tudo",
    whyTitle: "O que estas ferramentas têm de diferente",
    why: [
      {
        title: "Privadas desde a concepção",
        body: "Seus arquivos são processados pelo seu próprio navegador. Nós nunca os recebemos, então não podemos perdê-los, lê-los nem vendê-los.",
      },
      {
        title: "Grátis, sem letras miúdas",
        body: "Sem cadastro, sem e-mail, sem marca d’água, sem limite de páginas, sem anúncios.",
      },
      {
        title: "Código aberto",
        body: "Todo o código é público sob a licença AGPL-3.0, então qualquer pessoa pode verificar o que ele faz.",
      },
    ],
  },
  root: {
    title: "Freedomscan — scanner e ferramentas de PDF grátis",
    description:
      "Scanner e ferramentas de PDF grátis que funcionam no navegador, em 10 idiomas. Os arquivos nunca saem do seu dispositivo.",
    h1: "Escolha seu idioma",
    lead: "Scanner e ferramentas de PDF grátis que funcionam no navegador. Os arquivos nunca saem do seu dispositivo.",
  },
  tools: {
    photoToScan: {
      name: "Foto para digitalização",
      summary: "Transforme a foto de uma página, tirada com o telefone, em uma digitalização limpa e reta.",
      title: "Foto para PDF digitalizado — endireite e limpe",
      description:
        "Transforme a foto de um documento em uma digitalização limpa: encontre as bordas, endireite a página, clareie o papel e salve em PDF ou JPG. Grátis, sem enviar nada.",
      h1: "Transforme uma foto em documento digitalizado",
      lead: "Tire ou escolha uma foto de uma página. Encontramos as bordas, endireitamos a página e limpamos a imagem para que ela pareça digitalizada.",
      steps: [
        "Tire uma foto da página ou escolha uma que você já tenha.",
        "Confira o resultado e escolha um estilo: automático, colorido, tons de cinza ou preto e branco.",
        "Baixe um PDF ou JPG.",
      ],
      faq: [
        {
          q: "Meu documento é enviado para algum lugar?",
          a: "Não. A foto é processada pelo seu navegador, no seu dispositivo. Nada é enviado para nós nem para mais ninguém.",
        },
        {
          q: "Como consigo o melhor resultado?",
          a: "Coloque a página plana sobre uma superfície escura e lisa, faça com que ela ocupe quase todo o enquadramento e evite sombras e reflexos. Luz natural uniforme funciona melhor.",
        },
        {
          q: "Posso colocar várias páginas em um só PDF?",
          a: "Sim. Adicione quantas fotos quiser; cada uma vira uma página, na ordem mostrada.",
        },
        {
          q: "É possível pesquisar no texto?",
          a: "Não nesta ferramenta web. O app Freedomscan reconhece o texto no seu dispositivo e torna as digitalizações pesquisáveis.",
        },
        {
          q: "É grátis mesmo?",
          a: "Sim. Sem cadastro, sem marca d’água, sem limite de páginas. O Freedomscan só cobra por recursos opcionais do app: armazenamento em nuvem e IA na nuvem.",
        },
      ],
      ui: {
        look: "Estilo",
        filters: { auto: "Automático", color: "Colorido", grayscale: "Tons de cinza", bw: "Preto e branco" },
        edgesFound: "Bordas encontradas e página endireitada.",
        edgesNotFound:
          "Não foi possível encontrar as bordas da página, então a foto inteira é usada. Um fundo escuro e liso ajuda.",
        pageN: "Página {n}",
        tip: "Dica: coloque a página sobre uma superfície escura e lisa e evite sombras.",
      },
    },
    idCardCopy: {
      name: "Frente e verso do documento em uma página",
      summary: "Os dois lados de um cartão em uma página A4 ou Letter, em tamanho real.",
      title: "Documento frente e verso em uma página, tamanho real",
      description:
        "Coloque frente e verso do documento de identidade ou da carteira de motorista em uma página A4 ou Letter, em tamanho real, com marca d’água opcional. Grátis.",
      h1: "Coloque frente e verso do documento em uma página",
      lead: "Adicione uma foto da frente e outra do verso. Recortamos cada lado no tamanho do cartão (85,6 × 54 mm) e colocamos os dois em uma página que sai em tamanho real na impressão.",
      steps: [
        "Tire ou escolha uma foto da frente e depois uma do verso.",
        "Escolha A4 ou Letter e adicione uma marca d’água, se quiser.",
        "Baixe o PDF ou JPG e imprima em 100%.",
      ],
      faq: [
        {
          q: "A impressão sai no tamanho real do cartão?",
          a: "Sim, se você imprimir em 100% (“Tamanho real”). Desative “Ajustar à página” na janela de impressão; caso contrário, a impressora muda a escala da página.",
        },
        {
          q: "Por que adicionar uma marca d’água?",
          a: "Uma linha como “Somente para proposta de aluguel · 21/12/2026” na cópia dificulta que alguém reutilize seu documento para outra coisa.",
        },
        {
          q: "Funciona com carteira de motorista e outros cartões?",
          a: "Sim. Funciona com qualquer cartão no tamanho padrão ID-1: carteiras de identidade, carteiras de motorista, autorizações de residência, cartões de seguro e cartões bancários.",
        },
        {
          q: "Meu documento é enviado?",
          a: "Não. As fotos são processadas no seu navegador e nunca saem do seu dispositivo. Feche a aba e elas desaparecem.",
        },
      ],
      ui: {
        front: "Frente",
        back: "Verso (opcional)",
        watermark: "Marca d’água (opcional)",
        watermarkPlaceholder: "Somente para proposta de aluguel",
        watermarkHint: "Escreva para quem é a cópia e a data.",
        create: "Criar página",
        printNote:
          "Imprima em 100% (“Tamanho real”), não em “Ajustar à página”, para o cartão sair no tamanho real.",
        cardNotFound:
          "Não foi possível encontrar as bordas do cartão, então a foto inteira é usada. Recorte mais perto do cartão ou fotografe-o sobre uma superfície escura e lisa.",
      },
    },
    signature: {
      name: "Remover fundo de assinatura",
      summary: "A foto da sua assinatura vira um PNG transparente.",
      title: "Remover fundo da assinatura — PNG transparente",
      description:
        "Tire uma foto da sua assinatura no papel e receba um PNG transparente para colocar em documentos. Ajuste a sensibilidade e a cor da tinta. Grátis, sem enviar nada.",
      h1: "Crie uma assinatura transparente a partir de uma foto",
      lead: "Assine em papel branco, tire uma foto e receba sua assinatura em PNG com fundo transparente.",
      steps: [
        "Assine em papel branco liso e tire uma foto, ou escolha uma que você já tenha.",
        "Ajuste a sensibilidade e a cor da tinta até sobrar só a assinatura.",
        "Baixe o PNG transparente.",
      ],
      faq: [
        {
          q: "Como coloco o PNG em um PDF ou documento do Word?",
          a: "Insira como imagem. Como o fundo é transparente, só a tinta aparece sobre o documento.",
        },
        {
          q: "Por que aparecem pontinhos cinza em volta da minha assinatura?",
          a: "A textura do papel ou sombras foram captadas como tinta. Aumente a sensibilidade ou tire a foto de novo com luz uniforme.",
        },
        {
          q: "Minha assinatura fica guardada em algum lugar?",
          a: "Não. Ela é processada no seu navegador e nunca é enviada. Guarde o PNG em um lugar seguro, como faria com um carimbo.",
        },
        {
          q: "A imagem de uma assinatura tem validade legal?",
          a: "Depende do documento e do país. Muitos formulários do dia a dia aceitam; alguns contratos exigem assinatura eletrônica certificada. Na dúvida, pergunte a quem vai receber o documento.",
        },
      ],
      ui: {
        sensitivity: "Sensibilidade",
        sensitivityHint: "Aumente se sobrar textura do papel; diminua se traços finos sumirem.",
        inkColor: "Cor da tinta",
        inks: { original: "Original", black: "Preto", blue: "Azul" },
        trim: "Cortar espaço vazio",
        previewLabel: "Assinatura em fundo transparente",
        tip: "Dica: use caneta escura em papel branco liso e tire a foto com luz uniforme.",
      },
    },
    compressPdf: {
      name: "Comprimir PDF",
      summary: "Reduza um PDF até um limite de tamanho, como 200 KB ou 1 MB.",
      title: "Comprimir PDF para um tamanho máximo, com privacidade",
      description:
        "Deixe um PDF com menos de 200 KB, 500 KB, 1 MB ou o tamanho que o formulário pedir. Funciona no navegador; o arquivo nunca é enviado. Grátis, sem cadastro.",
      h1: "Comprima um PDF até o tamanho necessário",
      lead: "Escolha o limite que o site pede. Reduzimos as imagens das páginas até o arquivo caber.",
      steps: [
        "Escolha o PDF que você precisa diminuir.",
        "Escolha um limite de tamanho: 200 KB, 500 KB, 1 MB, 2 MB ou um personalizado.",
        "Baixe o PDF menor.",
      ],
      faq: [
        {
          q: "Por que nem todo PDF fica abaixo de 200 KB?",
          a: "Documentos longos e páginas cheias de fotos precisam de uma quantidade mínima de dados para continuar legíveis. Se não for possível chegar ao limite, avisamos, entregamos a menor versão e sugerimos o que tentar, como dividir o arquivo.",
        },
        {
          q: "O texto vai continuar nítido?",
          a: "Texto real continua nítido e pesquisável, porque só as imagens são comprimidas. Páginas digitalizadas são imagens, então ficam menos nítidas conforme o arquivo diminui.",
        },
        {
          q: "Meu PDF é enviado para algum servidor?",
          a: "Não. A compressão acontece no seu navegador e o arquivo nunca sai do seu dispositivo, então você pode usá-la com documentos confidenciais.",
        },
        {
          q: "Meu arquivo original é alterado?",
          a: "Não. Você baixa uma cópia nova e menor; o original continua como está.",
        },
      ],
      ui: {
        target: "Limite de tamanho",
        custom: "Personalizado",
        customLabel: "Limite de tamanho em KB",
        currentSize: "Tamanho atual: {size}",
        alreadySmall: "Este arquivo tem {size}, já abaixo de {target}. Você pode usá-lo como está.",
        compress: "Comprimir",
        achieved: "Pronto: {before} → {after}",
        notAchieved: "Não foi possível ficar abaixo de {target}. A menor versão tem {after}.",
        reasonTitle: "Por quê",
        suggestionsTitle: "O que você pode tentar",
        downloadSmallest: "Baixar a menor versão",
        note: "Criamos um arquivo novo; o original continua como está.",
      },
    },
    pdfToWord: {
      name: "PDF para Word",
      summary: "Converta um PDF em um arquivo .docx editável.",
      title: "Converter PDF para Word no seu próprio dispositivo",
      description:
        "Converta um PDF em um documento do Word editável (.docx) direto no navegador. Mantém o texto e o layout básico. Grátis, sem cadastro e sem enviar o arquivo.",
      h1: "Converta PDF para Word",
      lead: "Receba um .docx editável com o texto e o layout básico do seu PDF. A conversão acontece no seu dispositivo.",
      steps: ["Escolha um PDF.", "Ele é convertido no seu navegador.", "Baixe o documento do Word (.docx)."],
      faq: [
        {
          q: "O layout vai ficar exatamente igual?",
          a: "Este conversor, que funciona no seu dispositivo, mantém o texto, os parágrafos e a formatação básica. Layouts complexos, tabelas e fontes especiais podem precisar de alguns ajustes no Word.",
        },
        {
          q: "Ele converte PDFs digitalizados?",
          a: "Só se o PDF tiver uma camada de texto. Uma digitalização simples é apenas um conjunto de imagens de páginas; digitalize primeiro com o app Freedomscan, que reconhece o texto no seu dispositivo.",
        },
        {
          q: "O arquivo abre no Google Docs, Pages e LibreOffice?",
          a: "Sim. Um arquivo .docx abre no Microsoft Word, Google Docs, Apple Pages e LibreOffice.",
        },
        {
          q: "Meu PDF é enviado para algum servidor?",
          a: "Não. Ele é convertido no seu navegador e nunca sai do seu dispositivo.",
        },
      ],
      ui: {
        convert: "Converter para Word",
        scannedWarning:
          "Este PDF parece uma digitalização sem camada de texto, então o arquivo do Word pode sair quase vazio. Digitalizar com o app Freedomscan adiciona antes o texto reconhecido.",
        note: "Convertido no seu dispositivo: o texto e o layout básico são mantidos.",
      },
    },
    jpgToPdf: {
      name: "JPG para PDF",
      summary: "Junte fotos e imagens em um só PDF.",
      title: "JPG para PDF — junte imagens em um só PDF",
      description:
        "Converta imagens JPG, PNG, HEIC e WebP em um único PDF. Reordene e gire as páginas e escolha A4, Letter ou o tamanho da imagem. Grátis, no navegador, sem enviar nada.",
      h1: "Converta imagens JPG para PDF",
      lead: "Coloque uma ou várias imagens em um único PDF, na ordem que você quiser. Funciona com JPG, PNG, HEIC e WebP.",
      steps: [
        "Escolha uma ou mais imagens.",
        "Coloque-as em ordem, gire as que estiverem de lado e escolha um tamanho de página.",
        "Baixe o PDF.",
      ],
      faq: [
        {
          q: "Posso juntar muitas fotos em um só PDF?",
          a: "Sim. Cada imagem vira uma página, na ordem mostrada. Use as setas para mudar a ordem.",
        },
        {
          q: "Funciona com fotos do iPhone (HEIC)?",
          a: "Sim, em navegadores que abrem HEIC, como o Safari. Em outros navegadores, exporte as fotos como JPG antes.",
        },
        {
          q: "Minhas fotos vão perder qualidade?",
          a: "Arquivos JPG e PNG entram no PDF como estão. Outros formatos, e fotos que você girar, são salvos de novo em alta qualidade.",
        },
        {
          q: "Minhas imagens são enviadas para algum servidor?",
          a: "Não. O PDF é criado no seu navegador; suas imagens nunca saem do seu dispositivo.",
        },
      ],
      ui: {
        create: "Criar PDF",
        orderHint: "As páginas seguem esta ordem. Use as setas para movê-las.",
        formatsNote: "JPG, PNG, WebP e HEIC, quando o navegador oferece suporte.",
      },
    },
    mergePdf: {
      name: "Juntar PDF",
      summary: "Junte vários PDFs em um só arquivo.",
      title: "Juntar arquivos PDF em um só, no navegador",
      description:
        "Junte vários arquivos PDF em um único documento, na ordem que você escolher. Grátis, sem cadastro, sem marca d’água. Tudo acontece no seu dispositivo, sem envio.",
      h1: "Junte arquivos PDF",
      lead: "Junte PDFs em um só arquivo, na ordem que você escolher. Tudo acontece no seu dispositivo.",
      steps: ["Escolha dois ou mais arquivos PDF.", "Coloque-os na ordem que quiser.", "Baixe o PDF combinado."],
      faq: [
        {
          q: "Existe limite de arquivos ou páginas?",
          a: "Não há limite fixo. Arquivos muito grandes dependem da memória do seu dispositivo.",
        },
        {
          q: "O texto continua selecionável?",
          a: "Sim. As páginas são copiadas como estão, então o texto continua selecionável e pesquisável.",
        },
        {
          q: "Posso juntar PDFs protegidos por senha?",
          a: "Remova a senha antes. O app Freedomscan faz isso em PDFs cuja senha você conhece.",
        },
        {
          q: "Meus arquivos são enviados para algum servidor?",
          a: "Não. Eles são combinados no seu navegador e nunca saem do seu dispositivo.",
        },
      ],
      ui: {
        merge: "Juntar PDFs",
        needTwo: "Adicione pelo menos dois PDFs.",
        orderHint: "Os arquivos são combinados nesta ordem. Use as setas para movê-los.",
      },
    },
  },
  compressTo: {
    name: "Comprimir PDF para {size}",
    title: "Comprimir PDF para {size} — grátis, sem enviar arquivos",
    description:
      "Precisa de um PDF com menos de {size} para um formulário? Reduza para {size} ou menos direto no navegador. Grátis, sem cadastro e sem enviar o arquivo.",
    h1: "Comprima um PDF para {size}",
    lead: "Escolha seu PDF e nós deixamos o arquivo com {size} ou menos, desde que continue legível.",
    faqQ: "Todo PDF pode ser comprimido para {size}?",
    faqA: "Quase todos, sim. Documentos longos ou páginas cheias de fotos podem não caber em {size} e continuar legíveis. Se isso acontecer, explicamos o motivo, entregamos a menor versão e sugerimos opções, como dividir o arquivo.",
  },
  idPhoto: {
    index: {
      name: "Fotos para documentos",
      summary: "Fotos para passaporte, visto e documentos nos tamanhos oficiais.",
      title: "Fotos para passaporte e documentos em tamanho oficial",
      description:
        "Faça fotos para passaporte, visto e documentos no tamanho oficial do seu país. Troque o fundo, confira a cabeça e imprima em 10×15 cm. Grátis, sem enviar nada.",
      h1: "Faça uma foto para documento ou passaporte",
      lead: "Escolha o documento para o qual você precisa da foto. Cada tamanho tem sua própria página com os requisitos oficiais.",
      chooseSpec: "Escolha um tamanho",
    },
    page: {
      title: "Foto para {spec} {size} — grátis",
      description:
        "Faça uma foto para {spec} em {size}, com fundo {background}, a partir de qualquer imagem. Ajuste o tamanho da cabeça, confira e imprima uma folha 10×15 cm. Grátis, sem enviar nada.",
      h1: "Foto para {spec} em {size}",
      lead: "Tire ou escolha uma foto, alinhe a cabeça e baixe uma foto neste tamanho exato, além de uma folha 10×15 cm (4×6 in) para imprimir.",
    },
    steps: [
      "Tire uma foto em frente a uma parede lisa ou escolha uma que você já tenha.",
      "Marque o topo da cabeça, os olhos e o queixo e escolha a cor do fundo.",
      "Confira as verificações e baixe a foto ou a folha 10×15 cm para imprimir.",
    ],
    faq: [
      {
        q: "Minha foto vai ser aceita?",
        a: "Recortamos no tamanho oficial e verificamos o tamanho da cabeça, a posição e o fundo, mas a decisão final é do órgão que recebe a foto. Leia os requisitos oficiais indicados no link desta página.",
      },
      {
        q: "Posso imprimir em casa ou numa loja de fotos?",
        a: "Sim. Baixe a folha 10×15 cm (4×6 in), imprima em 100% em papel fotográfico em casa ou em qualquer loja de revelação e recorte nas linhas.",
      },
      {
        q: "Vocês retocam o rosto?",
        a: "Não. A maioria das regras oficiais proíbe retoques, então só recortamos, redimensionamos e trocamos o fundo.",
      },
      {
        q: "Minha foto é enviada para algum servidor?",
        a: "Não. Tudo acontece no seu navegador, e sua foto nunca sai do seu dispositivo.",
      },
    ],
    sizeFaqQ: "Qual é o tamanho da foto para {spec}?",
    sizeFaqA: "{size}{pixels}, com fundo {background}.",
    specLabel: "{purpose} ({country})",
    purposes: {
      passport: "passaporte",
      visa: "visto",
      passport_visa: "passaporte e visto",
      id_card: "documento de identidade",
      resume: "currículo",
      drivers_license: "carteira de motorista",
      residence_permit: "autorização de residência",
      exam: "inscrição em exames",
      general: "documentos",
    },
    regionNames: { schengen: "Schengen", eu: "UE", hk: "Hong Kong" },
    backgrounds: {
      white: "branco",
      off_white: "quase branco",
      light_gray: "cinza-claro",
      light: "claro e liso",
      blue: "azul",
      red: "vermelho",
    },
    table: {
      size: "Tamanho",
      pixels: "Pixels (foto digital)",
      dpi: "Resolução",
      headHeight: "Altura da cabeça (do queixo ao topo do cabelo)",
      eyeLine: "Linha dos olhos (a partir da borda inferior)",
      background: "Fundo",
      glasses: "Óculos",
      fileSize: "Tamanho do arquivo (foto digital)",
      notes: "Observações",
    },
    glassesAllowed: "Permitidos",
    glassesNotAllowed: "Não permitidos",
    rangeMm: "{min}–{max} mm",
    rangeBytes: "{min}–{max}",
    upTo: "até {max}",
    atLeast: "no mínimo {min}",
    ui: {
      guidesTitle: "Alinhe a cabeça",
      guidesHint:
        "Arraste cada linha, ou selecione-a e use as setas do teclado: topo do cabelo, olhos, queixo e meio do rosto.",
      guideTop: "Topo da cabeça",
      guideEyes: "Olhos",
      guideChin: "Queixo",
      guideCenter: "Meio do rosto",
      background: "Cor do fundo",
      make: "Criar foto",
      resultTitle: "Sua foto",
      checksTitle: "Verificações",
      status: { pass: "Correto", warn: "Confira", unknown: "Não foi possível verificar" },
      checks: {
        head_height: "Tamanho da cabeça",
        eye_position: "Posição dos olhos",
        background_uniform: "Fundo uniforme",
        shadow: "Sombras",
        glasses: "Óculos",
        centered: "Centralizado",
        resolution: "Resolução",
      },
      acceptanceNote: "Quem decide se a foto é aceita é o órgão que a recebe.",
      downloadPhoto: "Baixar foto (JPG)",
      downloadSheet: "Baixar folha 10×15 cm para imprimir",
      sheetNote: "Imprima a folha em 100% em papel fotográfico 10×15 cm (4×6 in) e recorte nas linhas.",
      noRetouch: "Não retocamos rostos: as regras oficiais não permitem.",
      glassesOff: "Tire os óculos para esta foto.",
      expression: "Olhe para a câmera com expressão neutra, boca fechada e olhos abertos.",
    },
  },
  presets: {
    index: {
      name: "Requisitos para envio de arquivos",
      summary: "Regras de arquivos de sites oficiais, com verificador.",
      title: "Requisitos de arquivos para envio em sites oficiais",
      description:
        "Limites de tamanho, formato e páginas de portais de vistos, imigração e governo, com fontes oficiais. Verifique e corrija seus arquivos no navegador.",
      h1: "Requisitos para envio de arquivos",
      lead: "O que cada site aceita, com link para a fonte oficial e a data da nossa última verificação. Confira seus arquivos antes de enviar.",
    },
    page: {
      title: "{name}: tamanho e formato de arquivos",
      description:
        "{name} aceita {formats}, até {maxFile} por arquivo. Verifique seus arquivos e corrija-os no navegador: comprimir, converter ou dividir. Nada sai do seu dispositivo.",
      descriptionNoLimit:
        "{name} aceita {formats}. Verifique seus arquivos e corrija-os no navegador: comprimir, converter ou dividir. Nada sai do seu dispositivo.",
      h1: "{name}: requisitos para envio de arquivos",
      lead: "Confira seus arquivos com estas regras e corrija-os no seu dispositivo antes de enviar.",
    },
    steps: [
      "Escolha os arquivos que você vai enviar.",
      "Veja quais regras cada arquivo cumpre e corrija o resto: comprimir, converter ou dividir.",
      "Baixe os arquivos corrigidos e envie-os no site oficial.",
    ],
    faq: [
      {
        q: "Esses requisitos são oficiais?",
        a: "Eles vêm da fonte oficial indicada nesta página, com a data da nossa última verificação. Os sites mudam as regras, então confira a página oficial antes de enviar.",
      },
      {
        q: "E se meu arquivo for grande demais?",
        a: "Use “Comprimir” para deixar um PDF abaixo do limite. Se ainda não couber, divida em vários arquivos, se o site permitir.",
      },
      {
        q: "Vocês enviam algo por mim?",
        a: "Não. Só ajudamos você a preparar os arquivos. Quem envia no site oficial é você.",
      },
      {
        q: "Meus arquivos são enviados para o Freedomscan?",
        a: "Não. As verificações e correções acontecem no seu navegador; seus arquivos nunca saem do seu dispositivo.",
      },
    ],
    table: {
      formats: "Formatos aceitos",
      maxFile: "Tamanho máximo por arquivo",
      maxTotal: "Tamanho máximo total",
      maxPages: "Máximo de páginas por arquivo",
      color: "Cor",
      dpi: "Resolução",
      paper: "Tamanho do papel",
      combine: "Arquivos",
      naming: "Nome do arquivo",
      notes: "Observações",
    },
    colors: { color: "Colorido", grayscale: "Tons de cinza", bw: "Preto e branco", any: "Qualquer um" },
    papers: { A4: "A4", Letter: "US Letter", any: "Qualquer um" },
    combine: {
      single_file: "Tudo em um só arquivo",
      file_per_item: "Um arquivo por documento",
      any: "Qualquer um dos dois",
    },
    noLimit: "Nenhum limite informado",
    dpiRange: "{min}–{max} dpi",
    dpiMin: "no mínimo {min} dpi",
    dpiMax: "até {max} dpi",
    ui: {
      checkTitle: "Verifique seus arquivos",
      allGood: "Atende às regras listadas.",
      formatBad: "Arquivos {type} não são aceitos. Permitidos: {formats}.",
      sizeBad: "{size} ultrapassa o limite de {max} por arquivo.",
      pagesBad: "{pages} páginas; o limite é {max} por arquivo.",
      totalBad: "Juntos, estes arquivos somam {size}; o limite é {max}.",
      combineHint: "Este site quer tudo em um só arquivo.",
      pagesUnknown: "Não foi possível contar as páginas.",
      fixCompress: "Comprimir para {max}",
      fixSplit: "Dividir em arquivos de {max} páginas",
      fixConvert: "Converter para PDF",
      fixCombine: "Juntar em um só PDF",
    },
  },
  ui: {
    chooseFile: "Escolher arquivo",
    chooseFiles: "Escolher arquivos",
    takePhoto: "Tirar foto",
    dropHint: "ou arraste os arquivos para cá",
    addMore: "Adicionar mais",
    remove: "Remover",
    moveUp: "Mover para cima",
    moveDown: "Mover para baixo",
    rotate: "Girar",
    startOver: "Recomeçar",
    download: "Baixar",
    downloadPdf: "Baixar PDF",
    downloadJpg: "Baixar JPG",
    downloadPng: "Baixar PNG",
    downloadDocx: "Baixar arquivo do Word",
    working: "Processando…",
    loadingEngine: "Carregando a ferramenta. Isso só acontece uma vez.",
    ready: "{name} está pronto.",
    pages: { one: "{count} página", other: "{count} páginas" },
    files: { one: "{count} arquivo", other: "{count} arquivos" },
    notPdf: "{name} não é um PDF. Escolha um arquivo .pdf.",
    notImage: "{name} não é uma imagem que este navegador consiga abrir. Tente JPG ou PNG.",
    encrypted: "{name} está protegido por senha. Remova a senha antes.",
    genericError:
      "Algo deu errado com este arquivo. Ele não foi enviado; continua só no seu dispositivo. Tente de novo ou use outro arquivo.",
    comingSoonTitle: "Quase pronta",
    comingSoonBody:
      "Esta ferramenta ainda está sendo finalizada e logo vai funcionar aqui. Seu arquivo ficou no seu dispositivo.",
    paperSize: "Tamanho da página",
    paperFit: "Igual à imagem",
    paperA4: "A4",
    paperLetter: "Letter",
    sizeChange: "{before} → {after}",
    keepInLibrary: "Quer manter tudo organizado?",
    keepInLibraryLink: "Salve na sua biblioteca gratuita do Freedomscan",
    privacyInline: "Processado neste dispositivo. Nada é enviado.",
    preview: "Pré-visualização",
    fileItem: "{name}, {size}",
  },
} satisfies SiteCopy;

export default pt;
