import { describe, expect, it } from "vitest";
import { detectLanguages } from "../src/index.ts";

describe("the language of a page", () => {
  const first = (text: string) => detectLanguages(text)[0];

  it("comes from its script, or from the letters only one language has", () => {
    expect(
      Object.entries({
        ko: "안녕하십니까. 새해 복 많이 받으시기 바랍니다.",
        ru: "Уважаемые жильцы! В связи с заменой старых труб подача воды в подъезде будет прекращена.",
        uk: "Шановні мешканці! У зв'язку із заміною старих труб подачу води буде тимчасово припинено.",
        bg: "Уважаеми живущи! Във връзка с подмяната на старите тръби водоснабдяването ще бъде спряно.",
        sr: "Поштовани станари! Због замене старих цеви снабдевање водом биће привремено прекинуто, љубазно вас молимо за стрпљење.",
        kk: "Құрметті тұрғындар! Ескі құбырларды ауыстыруға байланысты су беру уақытша тоқтатылады.",
        th: "ประกาศแจ้งหยุดจ่ายน้ำชั่วคราว ขออภัยในความไม่สะดวก",
        ar: "السادة السكان الكرام، سيتم قطع المياه مؤقتا بسبب استبدال الأنابيب القديمة.",
        fa: "ساکنان گرامی، به دلیل تعویض لوله‌های قدیمی، آب ساختمان به طور موقت قطع می‌شود. پیشاپیش پوزش می‌خواهیم.",
        ur: "معزز رہائشیو! پرانے پائپوں کی تبدیلی کے باعث عمارت میں پانی کی فراہمی عارضی طور پر بند رہے گی۔",
        el: "Αγαπητοί ένοικοι, λόγω αντικατάστασης των παλαιών σωλήνων η παροχή νερού θα διακοπεί προσωρινά.",
        hi: "प्रिय निवासियों, पुराने पाइप बदलने के कारण पानी की आपूर्ति अस्थायी रूप से बंद रहेगी।",
        mr: "प्रिय रहिवासी, जुने नळ बदलण्याचे काम आहे आणि त्यामुळे पाणीपुरवठा बंद राहील. गैरसोयीबद्दल क्षमस्व, पर्यायी व्यवस्था येथे आहे.",
        pl: "Szanowni Państwo, w związku z wymianą starych rur dopływ wody zostanie czasowo wstrzymany. Prosimy o wyrozumiałość.",
        cs: "Vážení nájemníci, v souvislosti s výměnou starých trubek bude dočasně přerušena dodávka vody ve všech bytech.",
        tr: "Değerli sakinler, eski boruların değiştirilmesi nedeniyle su kısa süreliğine kesilecektir. Anlayışınız için teşekkürler.",
        vi: "Kính gửi quý cư dân, do thay thế đường ống cũ, nước sẽ tạm thời bị cắt. Mong quý vị thông cảm.",
        ro: "Stimați locatari, din cauza înlocuirii țevilor vechi, alimentarea cu apă va fi întreruptă temporar.",
        hu: "Tisztelt lakók! A régi csövek cseréje miatt a vízellátás átmenetileg szünetel. Előre is köszönjük a türelmüket, a tűzcsapok működnek.",
      }).filter(([lang, text]) => first(text) !== lang),
    ).toEqual([]);
  });

  it("isn't changed by single letters of another one", () => {
    expect(detectLanguages("The angle α is 30° and the sum Σ of all β is Δ, as shown in the figure.")).toEqual(["en"]);
    // A misread letter or a name.
    expect(detectLanguages("Sehr geehrte Damen und Herren, die Rechnung ist für Herrn Dvořák und die Firma Łukasz bestimmt.")).toEqual(["de"]);
    expect(first("Madame, Monsieur, votre facture est payée. Le montant est réglé pour les mois à venir.")).toBe("fr");
    expect(first("Estimados clientes, la oficina estará cerrada por vacaciones. Gracias por su comprensión.")).toBe("es");
  });
});
