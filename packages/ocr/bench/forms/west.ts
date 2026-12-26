/** Forms in English, German, French, Spanish, Italian and Portuguese. All drawn here; clinics, clubs and offices are invented. */
import { bl, box, boxes, comb, dots, form, type FormDoc, ln, lns, low, mark, rows, tb, td, th, tr } from "./mark.ts";

const dmy = (m: Parameters<typeof ln>[1], w = 9) => `<span data-b='${JSON.stringify({ u: "dmy", ...m })}'>${ln0(w)}/${ln0(w)}/${ln0(w * 1.6)}</span>`;
const ln0 = (w: number) => `<span class="ln" style="width:${w}mm"></span>`;
/** The label in small print below its line. */
const under = (w: number, text: string, m: Parameters<typeof ln>[1]) => `<div class="un" style="width:${w}mm"><div class="ln" style="width:100%;height:8mm" data-b='${JSON.stringify(m)}'></div><small>${text}</small></div>`;
const UNDER = ".un{display:inline-block;margin-right:5mm;vertical-align:top}.un small{display:block;font-size:7.5pt;line-height:1.3}.row{margin-bottom:2.5mm;white-space:nowrap}";

export const WEST: FormDoc[] = [
  form("us-clinic", "us", "en", `<h1>Maple Street Family Clinic</h1><h2 style="text-align:center;margin-top:0">Patient Registration</h2>
<p>Last name ${ln(48, { l: "Last name", v: "Miller" })} First name ${ln(42, { l: "First name", v: "Anna" })} Middle initial ${ln(10, { l: "Middle initial", v: "M" })}</p>
<p>Date of birth (MM/DD/YYYY) ${ln(40, { l: "Date of birth (MM/DD/YYYY)", v: "11/03/1985" })} &nbsp; Sex: ${boxes("Sex", ["Male", "Female"], "Female")}</p>
<p>Street address ${ln(105, { l: "Street address", v: "2570 24th Street Apt 4" })}</p>
<p>City ${ln(55, { l: "City", v: "Springfield" })} State ${ln(14, { l: "State", v: "IL" })} ZIP code ${ln(28, { l: "ZIP code", v: "62704" })}</p>
<p>Phone ${ln(50, { l: "Phone", v: "(415) 555-0134" })} E-mail ${ln(68, { l: "E-mail", v: "anna@example.com" })}</p>
<p>Employer ${ln(60, { l: "Employer", v: "Northwind LLC" })} Occupation ${ln(48, { l: "Occupation", v: "Nurse" })}</p>
<h2>Emergency contact</h2>
<p>Name ${ln(60, { l: "Name", s: "Emergency contact" })} Relationship ${ln(48, { l: "Relationship", s: "Emergency contact" })}</p><p>Phone ${ln(50, { l: "Phone", s: "Emergency contact" })}</p>
<h2>Insurance</h2>
<p>Insurance company ${ln(60, { l: "Insurance company" })} Policy number ${ln(42, { l: "Policy number" })}</p>
<p>Do you have any allergies? ${boxes("Do you have any allergies?", ["Yes", "No"])} &nbsp; If yes, please list: ${ln(56, { l: "If yes, please list" })}</p>
<p style="margin-top:12mm">Signature ${ln(75, { l: "Signature", k: "signature" })} Date ${ln(35, { l: "Date", v: "12/24/2026" })}</p>`, "p{margin:0 0 5mm;white-space:nowrap}h2{margin:3mm 0}", { serif: true }),

  form("us-member", "us", "en", `<h1 style="text-align:left;margin-bottom:1mm">Form M-9 &nbsp;Request for Member Number</h1><p class="s">Give this form to the cooperative. Do not send it to the state office.</p>
<table class="g">
${tr(bl("1&nbsp; Name (as shown on your identity document). Name is required on this line.", { l: "Name (as shown on your identity document)", v: "Anna Maria Miller" }, "colspan='3'"))}
${tr(bl("2&nbsp; Business name, if different from above", { l: "Business name, if different from above" }, "colspan='3'"))}
${tr(`<td colspan="3" class="bl"><small>3&nbsp; Check the box that applies to you. Check only one.</small><div style="padding:1.5mm 0">${boxes("Check the box that applies to you", ["Individual", "Partnership", "Corporation", "Trust/estate"])}</div></td>`)}
${tr(bl("4&nbsp; Address (number, street, and apt. or suite no.)", { l: "Address (number, street, and apt. or suite no.)", v: "2570 24th Street Apt 4" }, "colspan='2' style='width:62%'"), bl("Requester's name and address (optional)", { l: "Requester's name and address (optional)" }, "rowspan='2'"))}
${tr(bl("5&nbsp; City, state, and ZIP code", { l: "City, state, and ZIP code", v: "Springfield, IL 62704" }, "colspan='2'"))}
${tr(bl("6&nbsp; List account number(s) here (optional)", { l: "List account number(s) here (optional)" }, "colspan='3'"))}
</table>
<h2 style="background:#222;color:#fff;padding:1mm 2mm">Part I &nbsp; Social Security Number</h2>
<p>Enter your number in the boxes. &nbsp;&nbsp;${comb(3, { l: "Social Security Number", free: 1 }, 6.5)} – ${comb(2, { l: "Social Security Number", free: 1 }, 6.5)} – ${comb(4, { l: "Social Security Number", free: 1 }, 6.5)}</p>
<h2 style="background:#222;color:#fff;padding:1mm 2mm">Part II &nbsp; Certification</h2>
<p class="s">Under penalties of perjury, I certify that the number shown on this form is my correct number and that I am a resident of the state. You must cross out this statement if you have been told that it does not apply to you.</p>
<table class="g" style="margin-top:3mm"><tr><td style="width:14%" class="b">Sign here</td>${bl("Signature of member", { l: "Signature of member", k: "signature" }, "style='width:56%'")}${bl("Date", { l: "Date", v: "12/24/2026" })}</tr></table>`),

  form("us-job", "us", "en", `<h1>Application for Employment</h1><h2>Personal Information</h2>
<div class="row">${under(58, "Last Name", { l: "Last Name", v: "Miller" })}${under(58, "First Name", { l: "First Name", v: "Anna Maria" })}${under(42, "Phone Number", { l: "Phone Number", v: "(415) 555-0134" })}</div>
<div class="row">${under(95, "Street Address", { l: "Street Address", v: "2570 24th Street Apt 4" })}${under(68, "Email", { l: "Email", v: "anna@example.com" })}</div>
<div class="row">${under(70, "City", { l: "City", v: "Springfield" })}${under(30, "State", { l: "State", v: "IL" })}${under(38, "Zip Code", { l: "Zip Code", v: "62704" })}</div>
<p style="margin-top:4mm">Are you at least 18 years old? ${boxes("Are you at least 18 years old?", ["Yes", "No"])}</p><p>Position applied for: ${ln(60, { l: "Position applied for" })} Desired pay: $${ln(30, { l: "Desired pay" })}</p>
<h2>Employment History</h2>
<table class="g f"><tr class="sh">${["Company", "Job title", "From", "To", "Reason for leaving"].map((t) => th(t)).join("")}</tr>${rows(3, () => tr(...["Company", "Job title", "From", "To", "Reason for leaving"].map((l) => tb({ l }))))}</table>
<h2>References</h2>
<div class="row">${under(58, "Name", { l: "Name", s: "References" })}${under(58, "Relationship", { l: "Relationship", s: "References" })}${under(42, "Phone", { l: "Phone", s: "References" })}</div>
<p class="s" style="margin-top:5mm">I certify that my answers are true and complete to the best of my knowledge.</p>
<div class="row" style="margin-top:6mm">${under(95, "Applicant Signature", { l: "Applicant Signature", k: "signature" })}${under(50, "Date", { l: "Date", v: "12/24/2026" })}</div>`, UNDER),

  form("us-order", "us", "en", `<h1>Bake Sale Order Form</h1><p>Name: ${low(30, { l: "Name", v: "Anna Maria Miller" })} Phone: ${low(22, { l: "Phone", v: "(415) 555-0134" })}</p><p>Pickup date: ${low(16, { l: "Pickup date" })} &nbsp; ${mark("Pickup", { q: "Pickup date", free: 1 })} ${mark("Delivery", { q: "Pickup date", free: 1 })}</p>
<table class="g f"><tr class="sh">${["Item", "Size", "Price", "Qty", "Total"].map((t) => th(t)).join("")}</tr>
${[["Chocolate chip cookies", "Dozen", "$12.00"], ["Blueberry muffins", "Half dozen", "$10.50"], ["Banana bread", "Loaf", "$8.00"], ["Lemon tart", "9 inch", "$22.00"], ["Cinnamon rolls", "Pan of 8", "$18.00"]].map((r) => tr(td(r[0]!), td(r[1]!), td(r[2]!, "class='r'"), tb({ l: "Qty" }), tb({ l: "Total" }))).join("")}
${tr(td("Order total", "colspan='4' class='r b'"), tb({ l: "Order total" }))}</table>
<p style="margin-top:7mm">Special instructions:</p>${lns(3, { l: "Special instructions" })}`, "p{white-space:nowrap}"),

  form("us-slip", "us", "en", `<h1>Field Trip Permission Slip</h1><p>Dear parents,</p><p>On Friday, October 16, the fourth grade will visit the Lakeside Nature Center. We leave at 8:30 a.m. and return by 2:45 p.m. Students need a packed lunch, water and walking shoes.</p>
<p style="border-top:.3mm dashed #444;padding-top:6mm;margin-top:6mm;line-height:2.4">I give permission for my child ${ln(70, { l: "I give permission for my child" })} in room ${ln(18, { l: "in room" })} to attend the field trip to the Lakeside Nature Center on October 16.</p>
<p><span data-b='{"k":"checkbox","l":"I enclose $15 for the bus.","free":1}'>( &nbsp; )</span> I enclose $15 for the bus.</p>
<p>Parent/guardian name: ${ln(70, { l: "Parent/guardian name" })}</p><p>Daytime phone: ${ln(50, { l: "Daytime phone", free: 1 })} Cell phone: ${ln(50, { l: "Cell phone", free: 1 })}</p>
<p>Medical needs or allergies:</p>${lns(2, { l: "Medical needs or allergies" })}
<p style="margin-top:10mm">Parent/guardian signature: ${ln(65, { l: "Parent/guardian signature", k: "signature" })} Date: ${ln(30, { l: "Date", free: 1 })}</p>`, "p{margin-bottom:5mm}", { serif: true, size: "12pt" }),

  form("arrival-card", "gb", "en", `<h1 style="margin-bottom:1mm">ARRIVAL CARD 入境登記表</h1><p class="s" style="text-align:center">Please write in capital letters 請以大寫英文填寫</p>
<table class="g">
${tr(bl("Family name 姓", { l: "Family name 姓", v: "Hughes" }, "style='width:50%'"), bl("Given name 名", { l: "Given name 名", v: "Oliver" }))}
${tr(bl("Passport No. 護照號碼", { l: "Passport No. 護照號碼", v: "533401372" }), bl("Nationality 國籍", { l: "Nationality 國籍", v: "British" }))}
${tr(`<td class="bl"><small>Date of birth 出生日期 (DD/MM/YYYY)</small>${comb(8, { l: "Date of birth 出生日期", free: 1 }, 6)}</td>`, `<td class="bl"><small>Sex 性別</small><div style="padding:1.5mm 0">${box("Male 男", { q: "Sex 性別", v: "x" })} &nbsp; ${box("Female 女", { q: "Sex 性別" })}</div></td>`)}
${tr(bl("Occupation 職業", { l: "Occupation 職業", v: "Teacher" }), bl("Flight / vessel No. 航班．船名", { l: "Flight / vessel No. 航班．船名" }))}
${tr(bl("Home address 居住地", { l: "Home address 居住地", v: "14 Mill Lane, York YO1 7EP" }, "colspan='2'"))}
${tr(bl("Address or hotel during your stay 來訪住址", { l: "Address or hotel during your stay 來訪住址" }, "colspan='2'"))}
${tr(`<td class="bl" colspan="2"><small>Purpose of visit 旅行目的</small><div style="padding:1.5mm 0">${["Sightseeing 觀光", "Business 商務", "Visiting relatives 探親", "Study 求學", "Others 其他"].map((l) => box(l, { q: "Purpose of visit 旅行目的" })).join(" ")}</div></td>`)}
${tr(bl("Signature 旅客簽名", { l: "Signature 旅客簽名", k: "signature" }), `<td class="bl sh"><small>Official use only 公務用欄</small><div class="rest" data-b='{"l":"Official use only 公務用欄","free":1}'></div></td>`)}
</table>`, "", { widthMm: 190, heightMm: 170, padding: "10mm 12mm" }),

  form("gb-order", "gb", "en", `<h1>Standing Order Mandate</h1><p>To the manager of: ${ln(100, { l: "To the manager of", free: 1 })}</p><h2>Your account</h2>
<p>Account name: ${ln(90, { l: "Account name", free: 1 })}</p><p>Sort code: ${comb(2, { l: "Sort code", free: 1 })}-${comb(2, { l: "Sort code", free: 1 })}-${comb(2, { l: "Sort code", free: 1 })} &nbsp; Account number: ${comb(8, { l: "Account number" })}</p>
<h2>Payment</h2><p>Please pay £${ln(30, { l: "Please pay" })} on the ${ln(16, { l: "on the" })} day of each month, starting on ${dmy({ l: "starting on" })}</p>
<h2>Your details</h2><p>Full name: ${ln(80, { l: "Full name", v: "Oliver Hughes" })}</p><p>Address: ${ln(130, { l: "Address", v: "14 Mill Lane, York YO1 7EP" })}</p><p>Telephone: ${ln(50, { l: "Telephone", v: "07700 900123" })} Email: ${ln(65, { l: "Email", v: "oliver@example.co.uk" })}</p>
<p>Date of birth: ${dmy({ l: "Date of birth", v: "17|02|1979" })}</p>
<p>Gift Aid: ${box("I am a UK taxpayer. Please treat this and all my gifts as Gift Aid donations.", { q: "Gift Aid" })}</p>
<p style="margin-top:12mm">Signed: ${ln(70, { l: "Signed", k: "signature" })} Date: ${ln(35, { l: "Date", v: "24/12/2026" })}</p>`, "p{margin-bottom:5mm;white-space:nowrap}"),

  form("de-verein", "de", "de", `<h1>Turn- und Sportverein Musterstadt e. V.</h1><h2 style="text-align:center">Aufnahmeantrag</h2><p>Hiermit beantrage ich die Aufnahme in den Verein.</p>
<p>Name: ${ln(62, { l: "Name", v: "Müller" })} Vorname: ${ln(62, { l: "Vorname", v: "Jonas" })}</p><p>Straße, Nr.: ${ln(135, { l: "Straße, Nr.", v: "Lindenstraße 12a" })}</p><p>PLZ, Ort: ${ln(70, { l: "PLZ, Ort", v: "10969 Berlin" })} Telefon: ${ln(50, { l: "Telefon", v: "+49 151 23456789" })}</p>
<p>Geburtsdatum: ${ln(40, { l: "Geburtsdatum", v: "24.07.1979" })} E-Mail: ${ln(75, { l: "E-Mail", v: "jonas@example.org" })}</p><p>Abteilung: ${boxes("Abteilung", ["Turnen", "Handball", "Tischtennis", "Schwimmen"])}</p>
<p>Mitgliedschaft: ${boxes("Mitgliedschaft", ["aktiv", "passiv"], undefined, mark)}</p>
<h2>SEPA-Lastschriftmandat</h2><p>Kontoinhaber: ${ln(90, { l: "Kontoinhaber", free: 1 })}</p><p>IBAN: ${comb(22, { l: "IBAN" }, 6)}</p><p>Kreditinstitut: ${ln(90, { l: "Kreditinstitut" })}</p>
<div style="margin-top:12mm;white-space:nowrap">${under(70, "Ort, Datum", { l: "Ort, Datum", free: 1 })}${under(85, "Unterschrift (bei Minderjährigen: gesetzlicher Vertreter)", { l: "Unterschrift (bei Minderjährigen: gesetzlicher Vertreter)", k: "signature" })}</div>`, UNDER + "p{margin-bottom:4.5mm;white-space:nowrap}"),

  form("de-praxis", "de", "de", `<h1>Patientenaufnahme</h1><p>Bitte füllen Sie diesen Bogen vollständig in Druckbuchstaben aus.</p>
<table class="g f">
${tr(td("Name, Vorname", "class='sh' style='width:24%'"), tb({ l: "Name, Vorname", v: "Müller, Jonas" }), td("Geburtsdatum", "class='sh' style='width:18%'"), tb({ l: "Geburtsdatum", v: "24.07.1979" }))}
${tr(td("Straße und Hausnummer", "class='sh'"), tb({ l: "Straße und Hausnummer", v: "Lindenstraße 12a" }), td("PLZ / Wohnort", "class='sh'"), tb({ l: "PLZ / Wohnort", v: "10969 Berlin" }))}
${tr(td("Telefon (mobil)", "class='sh'"), tb({ l: "Telefon (mobil)", v: "+49 151 23456789" }), td("Beruf", "class='sh'"), tb({ l: "Beruf", v: "Tischler" }))}
${tr(td("Krankenkasse", "class='sh'"), tb({ l: "Krankenkasse" }), td("Versichertennr.", "class='sh'"), tb({ l: "Versichertennr." }))}
${tr(td("Hausarzt", "class='sh'"), tb({ l: "Hausarzt" }, "colspan='3'"))}
</table><h2>Leiden Sie an einer der folgenden Erkrankungen?</h2>
<table class="g f"><tr class="sh">${th("Erkrankung")}${th("ja", "class='c'")}${th("nein", "class='c'")}${th("Bemerkung")}</tr>
${["Bluthochdruck", "Diabetes", "Asthma", "Schilddrüsenerkrankung", "Blutgerinnungsstörung"].map((t) => tr(td(t), td(box("", { l: "ja", q: t }), "class='c'"), td(box("", { l: "nein", q: t }), "class='c'"), tb({ l: "Bemerkung" }))).join("")}</table>
<p style="margin-top:6mm">Nehmen Sie regelmäßig Medikamente ein? ${boxes("Nehmen Sie regelmäßig Medikamente ein?", ["ja", "nein"])} Welche?</p>${lns(2, { l: "Welche?" })}
<p style="margin-top:12mm">Datum ${ln(40, { l: "Datum", v: "24.12.2026" })} Unterschrift ${ln(80, { l: "Unterschrift", k: "signature" })}</p>`),

  form("fr-inscription", "fr", "fr", `<h1>Fiche d'inscription</h1><p style="text-align:center">Association culturelle des Trois Rivières – Saison 2026/2027</p>
<p>Nom : ${dots(46, { l: "Nom", v: "Martin" })} Prénom : ${dots(46, { l: "Prénom", v: "Claire" })}</p><p>Date de naissance : ${dots(34, { l: "Date de naissance", v: "14/03/1991" })} Lieu de naissance : ${dots(36, { l: "Lieu de naissance", v: "Lyon" })}</p>
<p>Adresse : ${dots(106, { l: "Adresse", v: "12 rue de la Paix" })}</p><p>Code postal : ${dots(24, { l: "Code postal", v: "75002" })} Ville : ${dots(66, { l: "Ville", v: "Paris" })}</p><p>Téléphone : ${dots(38, { l: "Téléphone", v: "06 12 34 56 78" })} Courriel : ${dots(50, { l: "Courriel", v: "claire@example.fr" })}</p>
<p>Activité choisie : ${boxes("Activité choisie", ["Théâtre", "Chorale", "Peinture", "Photographie"])}</p><p>Personne à prévenir en cas d'urgence : ${dots(62, { l: "Personne à prévenir en cas d'urgence" })}</p><p>Téléphone : ${dots(40, { l: "Téléphone" })}</p>
<p>${box("J'autorise l'association à utiliser mon image dans ses publications.", {})}</p>
<p style="margin-top:12mm">Fait à ${dots(40, { l: "Fait à" })} le ${dots(30, { l: "le", free: 1 })}</p><p style="margin-top:8mm">Signature : ${dots(50, { l: "Signature", k: "signature", free: 1 })}</p>`, "p{margin-bottom:6mm}", { serif: true, size: "12pt" }),

  form("es-solicitud", "es", "es", `<h1>Solicitud de tarjeta de biblioteca</h1>
<table class="g">
${tr(bl("Apellidos", { l: "Apellidos", v: "García López" }, "colspan='2'"), bl("Nombre", { l: "Nombre", v: "Lucía" }))}
${tr(bl("DNI / NIE", { l: "DNI / NIE", v: "12345678Z" }, "style='width:33%'"), bl("Fecha de nacimiento (dd/mm/aaaa)", { l: "Fecha de nacimiento (dd/mm/aaaa)", v: "02/12/1987" }, "style='width:34%'"), bl("Teléfono", { l: "Teléfono", v: "612 345 678" }))}
${tr(bl("Domicilio (calle, número, piso)", { l: "Domicilio (calle, número, piso)", v: "Calle Mayor 5" }, "colspan='3'"))}
${tr(bl("Código postal", { l: "Código postal", v: "28013" }), bl("Localidad", { l: "Localidad", v: "Madrid" }), bl("Correo electrónico", { l: "Correo electrónico", v: "lucia@example.es" }))}
</table><p style="margin-top:6mm">Tipo de solicitud: ${boxes("Tipo de solicitud", ["Primera tarjeta", "Renovación", "Duplicado"])}</p>
<p>Datos del padre, madre o tutor (solo menores de 14 años)</p><table class="g">${tr(bl("Nombre y apellidos", { l: "Nombre y apellidos", s: "Datos del padre, madre o tutor (solo menores de 14 años)" }, "style='width:66%'"), bl("DNI / NIE", { l: "DNI / NIE", s: "Datos del padre, madre o tutor (solo menores de 14 años)" }))}</table>
<p style="margin-top:10mm">En ${ln(45, { l: "En" })}, a ${ln(12, { l: "a", free: 1 })} de ${ln(35, { l: "de", free: 1 })} de 20${ln(10, { l: "de 20", free: 1 })}</p><p style="margin-top:14mm">Firma del solicitante: ${ln(65, { l: "Firma del solicitante", k: "signature" })}</p>`),

  form("it-modulo", "it", "it", `<h1>Modulo di iscrizione</h1><p>Corso di lingua – anno 2026/2027</p><div style="line-height:2.5"><p>Il/La sottoscritto/a ${dots(80, { l: "Il/La sottoscritto/a", v: "Marco Rossi" })}</p><p>nato/a a ${dots(50, { l: "nato/a a", v: "Roma" })} il ${dots(34, { l: "il", v: "09/02/1983" })}</p><p>residente in via ${dots(66, { l: "residente in via", v: "Via Roma 10" })} CAP ${dots(20, { l: "CAP", v: "00184" })}</p><p>Città ${dots(50, { l: "Città", v: "Roma" })} Cellulare ${dots(42, { l: "Cellulare", v: "333 1234567" })}</p><p>E-mail ${dots(80, { l: "E-mail", v: "marco@example.it" })}</p></div>
<p>chiede di essere iscritto/a al corso di:</p><p>${boxes("chiede di essere iscritto/a al corso di", ["Inglese", "Francese", "Tedesco", "Spagnolo"], undefined, mark)}</p><p style="margin-top:14mm">Data ${ln(40, { l: "Data", v: "24/12/2026" })} &nbsp;&nbsp;&nbsp; Firma ${ln(70, { l: "Firma", k: "signature" })}</p>`, "", { serif: true, size: "12pt" }),

  form("pt-ficha", "pt", "pt", `<h1>Ficha de sócio</h1><p>Nome completo: ${ln(120, { l: "Nome completo", v: "João Silva" })}</p><p>Data de nascimento: ${dmy({ l: "Data de nascimento", v: "21|07|1995" })} Nacionalidade: ${ln(55, { l: "Nacionalidade", v: "portuguesa" })}</p><p>Morada: ${ln(130, { l: "Morada", v: "Rua Augusta 20" })}</p><p>Código postal: ${ln(30, { l: "Código postal", v: "1100-053" })} Localidade: ${ln(70, { l: "Localidade", v: "Lisboa" })}</p><p>Telemóvel: ${ln(50, { l: "Telemóvel", v: "912 345 678" })} E-mail: ${ln(65, { l: "E-mail", v: "joao@example.pt" })}</p>
<p>Modalidade: ${boxes("Modalidade", ["Natação", "Ginásio", "Ténis"])}</p><p>Encarregado de educação (se menor): ${ln(80, { l: "Encarregado de educação (se menor)" })}</p><p style="margin-top:14mm">Assinatura: ${ln(80, { l: "Assinatura", k: "signature" })}</p>`, "p{margin-bottom:6mm;white-space:nowrap}"),
];

