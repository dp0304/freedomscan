/** One or two pages each of languages that share a script with those in `east.ts` and `west.ts`, and of languages in Latin letters with many accents. Everything is made up. */
import type { Words } from "./common.ts";

type Two = Pick<Words, "notice" | "book">;
type One = Pick<Words, "notice">;

export const uk: Two = {
  notice: {
    title: "Оголошення про відключення води",
    intro: "Шановні мешканці! У зв'язку із заміною старих труб подачу води в будинку буде тимчасово припинено. Просимо вибачення за незручності.",
    sections: [["1. Дата і час", "Понеділок, 18 травня 2026 року, з 9:00 до 17:00. Час закінчення робіт може змінитися."], ["2. Де не буде води", "Усі квартири під'їздів з першого по восьмий, приміщення управителя та підземна стоянка."]],
    list: ["Заздалегідь запасіться необхідною кількістю води.", "Тримайте всі крани закритими.", "Після ввімкнення дайте воді стекти кілька хвилин.", "Довідки за телефоном 0 (00) 765-43-21."],
  },
  book: {
    chapter: "Розділ третій. Зима біля моря",
    paras: ["Зима того року видалася надзвичайно довгою. Сніг тихо падав щоночі, а вранці мешканці селища виходили з мітлами й розчищали вузькі провулки. Хлопчик сидів біля вікна й чекав, коли повернеться дідусь.", "— Коли прийде човен? — запитав він. Бабуся відклала плетіння й подивилася вдалечінь. Над обрієм висів легкий туман, кілька чайок летіли проти вітру. — Вщухне вітер, тоді й прийде, — коротко відповіла вона."],
  },
};
export const bg: Two = {
  notice: {
    title: "Съобщение за спиране на водата",
    intro: "Уважаеми живущи, поради подмяна на старите тръби водоподаването ще бъде временно прекъснато. Извиняваме се за причиненото неудобство.",
    sections: [["1. Дата и час", "Понеделник, 18 май 2026 г., от 9:00 до 17:00 часа. Краят на работите може да се промени."], ["2. Къде няма да има вода", "Всички апартаменти във входове от първи до осми, офисът на управителя и подземният гараж."]],
    list: ["Запасете се предварително с необходимото количество вода.", "Дръжте всички кранове затворени.", "След пускането оставете водата да тече няколко минути.", "Справки на телефон 02 000 5678."],
  },
  book: {
    chapter: "Глава трета. Зима край морето",
    paras: ["Зимата през онази година беше необичайно дълга. Снегът падаше тихо всяка нощ, а сутрин хората от селото излизаха с метли и чистеха тесните улички. Момчето седеше до прозореца и чакаше дядо си да се върне.", "— Кога ще дойде лодката? — попита то. Баба остави плетката и погледна към далечното море. Над хоризонта висеше лека мъгла, а няколко чайки летяха срещу вятъра. — Щом утихне вятърът — отговори кратко тя."],
  },
};
export const sr: Two = {
  notice: {
    title: "Обавештење о прекиду воде",
    intro: "Поштовани станари, због замене старих цеви снабдевање водом биће привремено прекинуто. Извињавамо се због непријатности.",
    sections: [["1. Датум и време", "Понедељак, 18. мај 2026. године, од 9:00 до 17:00 часова. Завршетак радова може да се промени."], ["2. Где неће бити воде", "Сви станови од првог до осмог улаза, просторије управника и подземна гаража."]],
    list: ["Унапред обезбедите потребну количину воде.", "Држите све славине затворене.", "Након укључења пустите воду да тече неколико минута.", "Обавештења на телефон 011 000 5678."],
  },
  book: {
    chapter: "Треће поглавље. Зима крај мора",
    paras: ["Зима је те године била необично дуга. Снег је тихо падао сваке ноћи, а ујутру су мештани излазили са метлама и чистили уске сокаке. Дечак је седео крај прозора и чекао да се деда врати.", "— Кад ће доћи чамац? — упитао је. Бака је одложила плетиво и погледала ка пучини. Над хоризонтом је лебдела лака магла, а неколико галебова летело је уз ветар. — Кад се ветар стиша — кратко је одговорила."],
  },
};
export const kk: Two = {
  notice: {
    title: "Су берудің тоқтатылуы туралы хабарландыру",
    intro: "Құрметті тұрғындар! Ескі құбырларды ауыстыруға байланысты үйге су беру уақытша тоқтатылады. Қолайсыздық үшін кешірім сұраймыз.",
    sections: [["1. Күні мен уақыты", "Дүйсенбі, 2026 жылғы 18 мамыр, сағат 9:00-ден 17:00-ге дейін. Жұмыстың аяқталу уақыты өзгеруі мүмкін."], ["2. Су болмайтын жерлер", "Бірінші кіреберістен сегізінші кіреберіске дейінгі барлық пәтерлер және жерасты тұрағы."]],
    list: ["Қажетті суды алдын ала дайындап қойыңыз.", "Барлық шүмектерді жабық ұстаңыз.", "Су қосылғаннан кейін бірнеше минут ағызып жіберіңіз.", "Анықтама телефоны: 8 (000) 765-43-21."],
  },
  book: {
    chapter: "Үшінші тарау. Теңіз жағасындағы қыс",
    paras: ["Сол жылғы қыс ерекше ұзақ болды. Қар әр түнде үнсіз жауып, таңертең ауыл тұрғындары сыпырғыштарымен шығып, тар көшелерді тазалайтын. Бала терезенің жанында отырып, атасының оралуын күтті.", "— Қайық қашан келеді? — деп сұрады ол. Әжесі тоқымасын қойып, алыстағы теңізге қарады. Көкжиектің үстінде жеңіл тұман тұрды, бірнеше шағала желге қарсы ұшып жүрді. — Жел басылса, келеді, — деді ол қысқаша."],
  },
};
export const be: One = {
  notice: {
    title: "Аб'ява аб адключэнні вады",
    intro: "Паважаныя жыхары! У сувязі з заменай старых труб падача вады ў доме будзе часова спынена. Просім прабачэння за нязручнасці.",
    sections: [["1. Дата і час", "Панядзелак, 18 мая 2026 года, з 9:00 да 17:00. Час заканчэння работ можа змяніцца."], ["2. Дзе не будзе вады", "Усе кватэры пад'ездаў з першага па восьмы, памяшканне ўпраўляючага і падземная стаянка."]],
    list: ["Загадзя зрабіце неабходны запас вады.", "Трымайце ўсе краны закрытымі.", "Пасля ўключэння дайце вадзе сцячы некалькі хвілін.", "Даведкі па тэлефоне 8 (000) 765-43-21."],
  },
};
export const mk: One = {
  notice: {
    title: "Известување за прекин на водата",
    intro: "Почитувани станари, поради замена на старите цевки снабдувањето со вода ќе биде привремено прекинато. Се извинуваме за непријатноста.",
    sections: [["1. Датум и време", "Понеделник, 18 мај 2026 година, од 9:00 до 17:00 часот. Крајот на работите може да се промени."], ["2. Каде нема да има вода", "Сите станови од првиот до осмиот влез, просториите на управителот и подземната гаража."]],
    list: ["Меѓувремено обезбедете ја потребната количина вода.", "Држете ги сите славини затворени.", "По вклучувањето оставете ја водата да тече неколку минути.", "Информации на телефон 02 000 5678."],
  },
};
export const mn: One = {
  notice: {
    title: "Ус түр хаах тухай мэдэгдэл",
    intro: "Эрхэм оршин суугчид аа! Хуучин хоолойг солих ажилтай холбоотойгоор байрны усан хангамжийг түр зогсооно. Төвөг удсанд хүлцэл өчье.",
    sections: [["1. Огноо, цаг", "2026 оны 5-р сарын 18, Даваа гараг, 9:00-17:00 цаг. Ажил дуусах цаг өөрчлөгдөж болно."], ["2. Ус тасрах газар", "Нэгдүгээрээс наймдугаар орцны бүх айл, байрны ажлын өрөө болон газар доорх зогсоол."]],
    list: ["Хэрэгцээт усаа урьдчилан нөөцөлнө үү.", "Бүх крантыг хаалттай байлгана уу.", "Ус ирсний дараа хэдэн минут гоожуулна уу.", "Лавлах утас: 7000-5678."],
  },
};
export const ky: One = {
  notice: {
    title: "Сууну убактылуу өчүрүү жөнүндө билдирүү",
    intro: "Урматтуу тургундар! Эски түтүктөрдү алмаштырууга байланыштуу үйгө суу берүү убактылуу токтотулат. Ыңгайсыздык үчүн кечирим сурайбыз.",
    sections: [["1. Күнү жана убактысы", "Дүйшөмбү, 2026-жылдын 18-майы, саат 9:00дөн 17:00гө чейин. Иштин бүтүү убактысы өзгөрүшү мүмкүн."], ["2. Суу болбой турган жерлер", "Биринчиден сегизинчи подъездге чейинки бардык батирлер, башкаруучунун бөлмөсү жана жер астындагы токтотмо жай."]],
    list: ["Керектүү сууну алдын ала камдап коюңуз.", "Бардык крандарды жабык кармаңыз.", "Суу берилгенден кийин бир нече мүнөт агызыңыз.", "Маалымат телефону: 0 (000) 76-54-32."],
  },
};
export const tg: One = {
  notice: {
    title: "Эълон дар бораи қатъи об",
    intro: "Сокинони муҳтарам! Бинобар иваз кардани қубурҳои кӯҳна таъмини об дар бино муваққатан қатъ карда мешавад. Барои нороҳатӣ узр мепурсем.",
    sections: [["1. Сана ва вақт", "Душанбе, 18 майи соли 2026, аз соати 9:00 то 17:00. Вақти анҷоми кор метавонад тағйир ёбад."], ["2. Дар куҷо об намешавад", "Ҳамаи хонаҳо аз даромадгоҳи якум то ҳаштум, идораи бино ва таваққуфгоҳи зеризаминӣ."]],
    list: ["Оби заруриро пешакӣ захира кунед.", "Ҳамаи ҷумакҳоро баста нигоҳ доред.", "Пас аз пайваст шудан обро чанд дақиқа равон кунед.", "Маълумот: телефони 000 76 54 32."],
  },
};
export const fa: Two = {
  notice: {
    title: "اطلاعیه قطع آب",
    intro: "ساکنان گرامی، به دلیل تعویض لوله‌های قدیمی، آب ساختمان به طور موقت قطع خواهد شد. از صبر و همکاری شما سپاسگزاریم.",
    sections: [["1. تاریخ و ساعت", "دوشنبه 18 مه 2026 از ساعت 9 صبح تا 5 بعد از ظهر. پایان کار ممکن است تغییر کند."], ["2. محل‌های بدون آب", "همه آپارتمان‌های ساختمان 101 تا 108، دفتر مدیریت و پارکینگ زیرزمین."]],
    list: ["لطفا آب مورد نیاز را از قبل ذخیره کنید.", "همه شیرها را بسته نگه دارید.", "پس از وصل شدن، چند دقیقه آب را باز بگذارید.", "اطلاعات بیشتر: تلفن 021-0000-5678"],
  },
  book: {
    chapter: "فصل سوم: زمستان کنار دریا",
    paras: ["زمستان آن سال به طور غیرعادی طولانی بود. هر شب برف آرام می‌بارید و صبح‌ها اهالی روستا با جارو بیرون می‌آمدند و کوچه‌های تنگ را پاک می‌کردند. پسرک کنار پنجره نشسته بود و منتظر بازگشت پدربزرگ بود.", "پرسید: قایق کی می‌رسد؟ مادربزرگ بافتنی را کنار گذاشت و به دریای دور نگاه کرد. مه سبکی بالای افق بود و چند پرنده خلاف باد پرواز می‌کردند. کوتاه جواب داد: وقتی باد آرام بگیرد، می‌آید."],
  },
};
export const ur: Two = {
  notice: {
    title: "پانی کی بندش کا اعلان",
    intro: "معزز رہائشی حضرات، پرانے پائپ تبدیل کرنے کی وجہ سے پانی کی فراہمی عارضی طور پر بند رہے گی۔ تکلیف کے لیے معذرت خواہ ہیں۔",
    sections: [["1. تاریخ اور وقت", "پیر، 18 مئی 2026، صبح 9 بجے سے شام 5 بجے تک۔"], ["2. متاثرہ علاقے", "عمارت 101 سے 108 تک تمام گھر، دفتر اور زیر زمین پارکنگ۔"]],
    list: ["ضرورت کا پانی پہلے سے جمع کر لیں۔", "تمام نل بند رکھیں۔", "پانی آنے کے بعد چند منٹ بہنے دیں۔", "معلومات کے لیے فون: 021-000-5678"],
  },
  book: {
    chapter: "تیسرا باب: سمندر کنارے سردی",
    paras: ["اس سال سردی بہت لمبی تھی۔ ہر رات ٹھنڈی ہوا چلتی اور صبح گاؤں کے لوگ جھاڑو لے کر تنگ گلیاں صاف کرتے۔ لڑکا کھڑکی کے پاس بیٹھا دادا کے لوٹنے کا انتظار کرتا تھا۔", "اس نے پوچھا: کشتی کب آئے گی؟ دادی نے بنائی چھوڑ کر دور سمندر کی طرف دیکھا۔ افق پر ہلکی دھند تھی اور چند پرندے ہوا کے خلاف اڑ رہے تھے۔ مختصر جواب دیا: ہوا رکے گی تو آ جائیں گے۔"],
  },
};
export const mr: Two = {
  notice: {
    title: "पाणीपुरवठा बंद राहण्याची सूचना",
    intro: "सर्व रहिवाशांना कळविण्यात येते की जुन्या पाइपलाइन बदलण्याच्या कामामुळे पाणीपुरवठा काही काळ बंद राहील. गैरसोयीबद्दल दिलगीर आहोत.",
    sections: [["1. दिनांक आणि वेळ", "सोमवार, 18 मे 2026, सकाळी 9 ते संध्याकाळी 5 वाजेपर्यंत."], ["2. बाधित भाग", "इमारत 101 ते 108 मधील सर्व घरे, कार्यालय आणि तळघरातील वाहनतळ."]],
    list: ["आवश्यक पाणी आधीच भरून ठेवा.", "सर्व नळ बंद ठेवा.", "पुरवठा सुरू झाल्यावर काही मिनिटे पाणी वाहू द्या.", "चौकशी: कार्यालय 020-000-5678"],
  },
  book: {
    chapter: "प्रकरण 3: समुद्रकिनारी हिवाळा",
    paras: ["त्या वर्षी हिवाळा फार मोठा होता. दररोज रात्री थंड वारा वाहत असे आणि सकाळी गावकरी झाडू घेऊन अरुंद गल्ल्या साफ करत. मुलगा खिडकीजवळ बसून आजोबांची वाट पाहत असे.", "“नाव कधी येईल?” त्याने विचारले. आजीने विणकाम थांबवून दूर समुद्राकडे पाहिले. क्षितिजावर हलके धुके होते आणि काही पक्षी वाऱ्याविरुद्ध उडत होते. “वारा थांबला की येतील,” आजीने थोडक्यात उत्तर दिले."],
  },
};
export const ne: One = {
  notice: {
    title: "खानेपानी बन्द हुने सूचना",
    intro: "सम्पूर्ण बासिन्दाहरूलाई जानकारी गराइन्छ कि पुराना पाइप फेर्ने काम भएकाले भवनको खानेपानी केही समय बन्द रहनेछ। असुविधाका लागि क्षमा चाहन्छौं।",
    sections: [["1. मिति र समय", "सोमबार, 18 मे 2026, बिहान 9 बजेदेखि साँझ 5 बजेसम्म। काम सकिने समय परिवर्तन हुन सक्छ।"], ["2. पानी नआउने ठाउँ", "भवन 101 देखि 108 सम्मका सबै घर, कार्यालय र भूमिगत पार्किङ।"]],
    list: ["आवश्यक पानी पहिले नै भरेर राख्नुहोस्।", "सबै धारा बन्द राख्नुहोस्।", "पानी आएपछि केही मिनेट बग्न दिनुहोस्।", "थप जानकारी: कार्यालय 01-000-5678"],
  },
};
export const pl: Two = {
  notice: {
    title: "Ogłoszenie o przerwie w dostawie wody",
    intro: "Szanowni mieszkańcy, w związku z wymianą starych rur dopływ wody zostanie tymczasowo wstrzymany. Przepraszamy za niedogodności i dziękujemy za cierpliwość.",
    sections: [["1. Data i godzina", "Poniedziałek, 18 maja 2026 r., od godziny 9:00 do 17:00. Czas zakończenia prac może ulec zmianie."], ["2. Gdzie nie będzie wody", "Wszystkie mieszkania w klatkach od pierwszej do ósmej, biuro zarządcy oraz garaż podziemny."]],
    list: ["Prosimy wcześniej zgromadzić potrzebną ilość wody.", "Proszę trzymać wszystkie krany zakręcone.", "Po włączeniu należy odczekać kilka minut, aż woda będzie czysta.", "Więcej informacji: 22 000 56 78, źródło: dział techniczny."],
  },
  book: {
    chapter: "Rozdział trzeci. Zima nad morzem",
    paras: ["Zima tego roku była niezwykle długa. Śnieg cicho padał każdej nocy, a rankiem mieszkańcy wsi wychodzili z miotłami i odśnieżali wąskie zaułki. Chłopiec siedział przy oknie i czekał na powrót dziadka.", "— Kiedy przypłynie łódź? — zapytał. Babcia odłożyła robótkę i spojrzała w dal. Nad horyzontem wisiała lekka mgła, a kilka mew leciało pod wiatr. — Gdy ucichnie wiatr — odpowiedziała krótko i znów chwyciła za druty."],
  },
};
export const cs: Two = {
  notice: {
    title: "Oznámení o přerušení dodávky vody",
    intro: "Vážení nájemníci, z důvodu výměny starého potrubí bude dodávka vody dočasně přerušena. Omlouváme se za způsobené potíže a děkujeme za pochopení.",
    sections: [["1. Datum a čas", "Pondělí 18. května 2026 od 9:00 do 17:00 hodin. Čas ukončení prací se může změnit."], ["2. Kde nepoteče voda", "Všechny byty od prvního do osmého vchodu, kancelář správce a podzemní garáže."]],
    list: ["Připravte si předem dostatečné množství vody.", "Nechte všechny kohoutky zavřené.", "Po obnovení nechte vodu několik minut odtéct.", "Bližší informace: 200 000 567, technické oddělení."],
  },
  book: {
    chapter: "Kapitola třetí. Zima u moře",
    paras: ["Zima byla toho roku neobyčejně dlouhá. Sníh tiše padal každou noc a ráno vycházeli vesničané s košťaty a uklízeli úzké uličky. Chlapec seděl u okna a čekal, až se dědeček vrátí.", "„Kdy připluje loď?“ zeptal se. Babička odložila pletení a pohlédla do dálky. Nad obzorem visela lehká mlha a několik racků letělo proti větru. „Až se vítr utiší,“ odpověděla stručně a znovu vzala jehlice."],
  },
};
export const tr: Two = {
  notice: {
    title: "Su kesintisi duyurusu",
    intro: "Değerli sakinlerimiz, eski boruların değiştirilmesi nedeniyle binamızın suyu geçici olarak kesilecektir. Verdiğimiz rahatsızlıktan dolayı özür dileriz.",
    sections: [["1. Tarih ve saat", "18 Mayıs 2026 Pazartesi günü saat 09.00 ile 17.00 arasında. Çalışmanın bitiş saati değişebilir."], ["2. Etkilenen yerler", "Birinci girişten sekizinci girişe kadar bütün daireler, yönetim ofisi ve yer altı otoparkı."]],
    list: ["Gerekli suyu önceden hazırlayınız.", "Bütün muslukları kapalı tutunuz.", "Su geldikten sonra birkaç dakika akıtınız.", "Ayrıntılı bilgi: 0212 000 56 78, teknik bölüm."],
  },
  book: {
    chapter: "Üçüncü bölüm: Deniz kıyısında kış",
    paras: ["O yıl kış alışılmadık derecede uzun sürdü. Kar her gece sessizce yağıyor, sabahları köylüler süpürgeleriyle çıkıp dar sokakları temizliyordu. Çocuk pencerenin önünde oturmuş, dedesinin dönmesini bekliyordu.", "“Tekne ne zaman gelecek?” diye sordu. Büyükannesi örgüsünü bırakıp uzaklara baktı. Ufkun üzerinde hafif bir sis vardı, birkaç martı rüzgâra karşı uçuyordu. “Rüzgâr dinince,” diye kısaca cevap verdi ve şişlerini yeniden eline aldı."],
  },
};
export const vi: Two = {
  notice: {
    title: "Thông báo tạm ngừng cấp nước",
    intro: "Kính gửi quý cư dân, do phải thay đường ống cũ nên tòa nhà sẽ tạm ngừng cấp nước. Chúng tôi xin lỗi vì sự bất tiện này và cảm ơn sự thông cảm của quý vị.",
    sections: [["1. Thời gian", "Thứ Hai, ngày 18 tháng 5 năm 2026, từ 9 giờ sáng đến 5 giờ chiều. Giờ kết thúc có thể thay đổi."], ["2. Khu vực bị ảnh hưởng", "Tất cả căn hộ từ cửa số một đến cửa số tám, văn phòng quản lý và bãi đỗ xe dưới tầng hầm."]],
    list: ["Vui lòng trữ sẵn lượng nước cần dùng.", "Khóa tất cả các vòi nước trong thời gian ngừng cấp.", "Khi có nước trở lại, hãy để nước chảy vài phút trước khi sử dụng.", "Mọi thắc mắc xin gọi 028 0000 5678."],
  },
  book: {
    chapter: "Chương ba: Mùa đông bên bờ biển",
    paras: ["Mùa đông năm ấy dài lạ thường. Đêm nào gió cũng thổi mạnh, và mỗi buổi sáng dân làng lại cầm chổi ra quét những con hẻm nhỏ. Cậu bé ngồi bên cửa sổ chờ ông nội trở về.", "“Khi nào thuyền về hả bà?” cậu hỏi. Bà ngừng đan và nhìn ra biển xa. Một làn sương mỏng lơ lửng trên đường chân trời, vài con hải âu đang bay ngược gió. “Gió lặng thì ông về,” bà đáp ngắn gọn rồi lại cầm kim lên."],
  },
};
export const ro: Two = {
  notice: {
    title: "Anunț privind întreruperea apei",
    intro: "Stimați locatari, din cauza înlocuirii țevilor vechi, furnizarea apei va fi oprită temporar. Ne cerem scuze pentru neplăcerile create și vă mulțumim pentru înțelegere.",
    sections: [["1. Data și ora", "Luni, 18 mai 2026, între orele 9:00 și 17:00. Ora la care se încheie lucrările se poate schimba."], ["2. Unde nu va fi apă", "Toate apartamentele de la scara întâi până la scara a opta, biroul administrației și parcarea subterană."]],
    list: ["Vă rugăm să vă faceți din timp rezerve de apă.", "Țineți toate robinetele închise.", "După pornire, lăsați apa să curgă câteva minute.", "Informații suplimentare: 021 000 5678, secția tehnică."],
  },
  book: {
    chapter: "Capitolul al treilea. Iarna la malul mării",
    paras: ["Iarna din anul acela a fost neobișnuit de lungă. Zăpada cădea în liniște în fiecare noapte, iar dimineața oamenii din sat ieșeau cu măturile și curățau ulițele înguste. Băiatul stătea la fereastră și aștepta să se întoarcă bunicul.", "„Când vine barca?” întrebă el. Bunica își lăsă împletitura și privi în depărtare. Deasupra zării plutea o ceață ușoară, iar câțiva pescăruși zburau împotriva vântului. „Când se potolește vântul”, răspunse ea scurt."],
  },
};
export const hu: Two = {
  notice: {
    title: "Értesítés vízszünetről",
    intro: "Tisztelt Lakóink! A régi csövek cseréje miatt a vízszolgáltatás átmenetileg szünetel. Az okozott kellemetlenségért elnézést kérünk, türelmüket köszönjük.",
    sections: [["1. Időpont", "2026. május 18., hétfő, 9:00 és 17:00 óra között. A munkálatok befejezésének ideje változhat."], ["2. Érintett területek", "Az első lépcsőháztól a nyolcadikig minden lakás, a kezelő irodája és a mélygarázs."]],
    list: ["Kérjük, előre gyűjtsék össze a szükséges vizet.", "Tartsák zárva az összes csapot.", "A víz visszatérése után néhány percig folyassák ki.", "Bővebb felvilágosítás: 06 1 000 5678, műszaki osztály."],
  },
  book: {
    chapter: "Harmadik fejezet: Tél a tengerparton",
    paras: ["A tél abban az évben szokatlanul hosszú volt. A hó minden éjjel csendesen hullott, reggelente pedig a falubeliek seprűvel tisztították a szűk közöket. A fiú az ablaknál ült, és várta, hogy nagyapja visszatérjen.", "– Mikor jön meg a csónak? – kérdezte. Nagyanyó letette a kötést, és a távolba nézett. A látóhatár fölött könnyű köd lebegett, néhány sirály a széllel szemben repült. – Ha elül a szél – felelte röviden, és újra a tűk után nyúlt."],
  },
};
