/**
 * What stands on invoices, letters, contracts, forms and signs in six more languages. A network makes a saint of
 * "Std." (hours) and something false of "Pos.": here is what they mean.
 *
 * English, as it stands in `phrases.ts` | German | French | Spanish | Italian | Portuguese | Korean. The first of
 * several ways is the one that is written.
 */
const ROWS = `
Invoice | Rechnung | Facture | Factura | Fattura | Fatura | 청구서; 계산서; 인보이스
Receipt | Quittung; Beleg; Kassenbon; Kassenbeleg | Reçu; Ticket de caisse; Quittance | Recibo; Ticket | Ricevuta; Scontrino | Recibo; Talão | 영수증
Quotation | Angebot; Kostenvoranschlag | Devis | Presupuesto; Cotización | Preventivo; Offerta | Orçamento; Cotação | 견적서
Order confirmation | Auftragsbestätigung; Bestellbestätigung | Confirmation de commande | Confirmación de pedido | Conferma d'ordine | Confirmação de encomenda; Confirmação de pedido | 주문 확인서
Delivery note | Lieferschein | Bon de livraison | Albarán; Nota de entrega | Documento di trasporto; Bolla di consegna; DDT | Guia de remessa; Nota de entrega | 납품서; 거래명세서
Payment reminder | Mahnung; Zahlungserinnerung | Rappel de paiement; Relance | Recordatorio de pago | Sollecito di pagamento | Lembrete de pagamento; Aviso de cobrança | 독촉장
Credit note | Gutschrift | Avoir; Note de crédit | Nota de crédito; Factura rectificativa | Nota di credito | Nota de crédito | 대변표
Statement | Kontoauszug | Relevé de compte; Relevé bancaire | Extracto de cuenta; Extracto bancario | Estratto conto | Extrato bancário; Extrato de conta | 거래 내역서
Contract | Vertrag | Contrat | Contrato | Contratto | Contrato | 계약서
Lease | Mietvertrag | Contrat de location; Bail; Contrat de bail | Contrato de arrendamiento; Contrato de alquiler | Contratto di locazione; Contratto di affitto | Contrato de arrendamento; Contrato de aluguel; Contrato de locação | 임대차 계약서; 임대차계약서
Employment contract | Arbeitsvertrag | Contrat de travail | Contrato de trabajo; Contrato laboral | Contratto di lavoro | Contrato de trabalho | 근로계약서; 근로 계약서
Sales contract | Kaufvertrag | Contrat de vente; Compromis de vente | Contrato de compraventa | Contratto di compravendita; Contratto di vendita | Contrato de compra e venda | 매매계약서; 매매 계약서; 부동산 매매 계약서
Service agreement | Dienstleistungsvertrag; Dienstvertrag | Contrat de prestation de services; Contrat de service | Contrato de prestación de servicios; Contrato de servicios | Contratto di servizi; Contratto di prestazione d'opera | Contrato de prestação de serviços | 용역계약서; 서비스 계약서
Non-disclosure agreement | Geheimhaltungsvereinbarung; Vertraulichkeitsvereinbarung | Accord de confidentialité | Acuerdo de confidencialidad | Accordo di riservatezza | Acordo de confidencialidade | 비밀유지계약서; 비밀유지 계약서
Power of attorney | Vollmacht | Procuration | Poder notarial; Poder | Procura; Delega | Procuração | 위임장
Certificate of employment | Arbeitsbescheinigung; Beschäftigungsnachweis; Arbeitszeugnis | Attestation d'emploi; Attestation de travail; Certificat de travail | Certificado laboral; Certificado de trabajo; Constancia laboral | Certificato di servizio; Attestato di servizio | Declaração de trabalho; Declaração da entidade patronal | 재직증명서; 재직 증명서
Certificate of enrollment | Immatrikulationsbescheinigung; Schulbescheinigung; Studienbescheinigung | Certificat de scolarité; Attestation de scolarité | Certificado de matrícula; Constancia de estudios | Certificato di iscrizione | Declaração de matrícula; Comprovativo de matrícula | 재학증명서; 재학 증명서
Transcript | Notenspiegel; Leistungsnachweis; Notenübersicht | Relevé de notes | Certificado de notas; Expediente académico | Certificato degli esami sostenuti | Histórico escolar; Histórico académico | 성적증명서; 성적 증명서; 성적표
Diploma | Diplom; Abschlusszeugnis | Diplôme | Diploma; Título universitario | Diploma; Diploma di laurea | Diploma; Carta de curso | 졸업증명서; 졸업 증명서; 졸업장; 학위기
Payslip | Gehaltsabrechnung; Lohnabrechnung; Entgeltabrechnung | Bulletin de paie; Fiche de paie; Bulletin de salaire | Nómina; Recibo de nómina; Recibo de sueldo | Busta paga; Cedolino; Cedolino paga | Recibo de vencimento; Holerite; Contracheque | 급여명세서; 급여 명세서; 임금명세서
Birth certificate | Geburtsurkunde | Acte de naissance; Extrait d'acte de naissance | Certificado de nacimiento; Acta de nacimiento; Partida de nacimiento | Certificato di nascita; Estratto di nascita | Certidão de nascimento; Assento de nascimento | 출생증명서; 출생 증명서
Marriage certificate | Heiratsurkunde; Eheurkunde | Acte de mariage | Certificado de matrimonio; Acta de matrimonio | Certificato di matrimonio | Certidão de casamento | 혼인증명서; 혼인관계증명서
Certificate of residence | Meldebescheinigung | Certificat de résidence; Attestation de domicile; Justificatif de domicile | Certificado de empadronamiento; Volante de empadronamiento; Certificado de residencia | Certificato di residenza | Atestado de residência; Comprovativo de morada; Comprovante de residência | 주민등록등본; 주민등록표 등본; 주민등록초본
Business license | Gewerbeschein; Gewerbeanmeldung | Licence commerciale; Extrait Kbis; Extrait K-bis | Licencia de actividad; Licencia comercial | Licenza commerciale; Visura camerale | Alvará de funcionamento; Alvará | 사업자등록증; 사업자 등록증
Medical certificate | Ärztliches Attest; Attest; Arbeitsunfähigkeitsbescheinigung | Certificat médical | Certificado médico | Certificato medico | Atestado médico | 진단서; 소견서
Prescription | Rezept | Ordonnance | Receta médica; Receta | Ricetta medica; Ricetta | Receita médica; Receita | 처방전
Diagnosis | Diagnose | Diagnostic | Diagnóstico | Diagnosi | Diagnóstico | 진단명; 병명; 진단
Patient | Patient; Patientin | Patient; Patiente | Paciente | Paziente | Paciente; Doente; Utente | 환자; 환자명; 환자 성명
Insurance policy | Versicherungsschein; Versicherungspolice | Contrat d'assurance; Police d'assurance | Póliza de seguro; Póliza | Polizza assicurativa; Polizza; Polizza di assicurazione | Apólice de seguro; Apólice | 보험증권; 보험 증권
Policy period | Versicherungszeitraum; Versicherungsdauer | Période d'assurance; Durée du contrat | Período de seguro; Período de cobertura; Vigencia | Periodo di assicurazione; Durata della polizza | Período de seguro; Vigência | 보험기간; 보험 기간
Insured person | Versicherte Person; Versicherter | Assuré; Personne assurée; Assurée | Asegurado; Persona asegurada; Asegurada | Assicurato; Persona assicurata; Assicurata | Segurado; Pessoa segura; Segurada | 피보험자
Policyholder | Versicherungsnehmer; Versicherungsnehmerin | Souscripteur; Preneur d'assurance | Tomador del seguro; Tomador | Contraente | Tomador do seguro; Estipulante | 보험계약자; 계약자
Premium | Versicherungsprämie; Prämie; Versicherungsbeitrag | Prime d'assurance; Prime; Cotisation | Prima; Prima de seguro | Premio assicurativo; Premio | Prémio; Prêmio; Prémio de seguro | 보험료
Deductible | Selbstbeteiligung; Selbstbehalt | Franchise | Franquicia; Deducible | Franchigia; Scoperto | Franquia | 자기부담금; 공제액
Résumé | Lebenslauf | Curriculum vitae; CV | Currículum; Currículum vitae; Hoja de vida | Curriculum vitae; Curriculum | Currículo; Curriculum vitae | 이력서
Minutes | Protokoll; Sitzungsprotokoll | Compte rendu; Procès-verbal; Compte rendu de réunion | Acta; Acta de reunión | Verbale; Verbale di riunione | Ata da reunião; Ata; Acta | 회의록
Agenda | Tagesordnung | Ordre du jour | Orden del día | Ordine del giorno | Ordem de trabalhos; Ordem do dia | 회의 안건; 안건
Notice | Bekanntmachung; Mitteilung; Aushang | Avis | Aviso | Avviso | Aviso | 안내문; 공지; 공지사항
Packing list | Packliste | Liste de colisage | Lista de contenido; Lista de empaque | Distinta dei colli | Lista de embalagem; Romaneio | 포장명세서; 포장 명세서
Customs declaration | Zollanmeldung; Zollinhaltserklärung | Déclaration en douane | Declaración de aduana; Declaración aduanera | Dichiarazione doganale | Declaração aduaneira; Declaração alfandegária | 세관 신고서; 세관신고서; 수입신고서
Item number | Artikelnr.; Art.-Nr.; Artikelnummer; Artikel-Nr.; Art.Nr.; Bestellnr.; Materialnr. | Réf. article; Référence article; N° d'article; Code article | Código de artículo; Cód.; Código | Codice articolo; Cod. articolo; Cod.; Codice | Código do artigo; Código; Cód. | 품번; 상품 코드; 제품 번호; 품목 코드
Reference | Referenz; Unser Zeichen; Ihr Zeichen; Zeichen; Aktenzeichen | Réf.; Référence; N/Réf.; V/Réf.; Nos réf.; Vos réf. | Ref.; Referencia | Rif.; Riferimento | Ref.; Referência | 참조; 참조 번호
Item | Pos.; Position; Artikel | Article; Poste | Artículo; Concepto | Articolo; Voce | Artigo; Item | 항목; 품목
Inventory list | Inventurliste; Bestandsliste; Lagerliste; Inventarliste | Liste d'inventaire; Inventaire; État des stocks | Lista de inventario; Inventario | Elenco inventario; Inventario | Lista de inventário; Inventário | 재고 목록; 재고목록
Stock | Bestand; Lagerbestand; Auf Lager; Istbestand | Stock; En stock | Existencias; Stock | Giacenza; Scorta | Stock; Estoque; Existências | 재고; 재고량
Minimum stock | Mindestbestand; Sollbestand; Meldebestand | Stock minimum; Stock mini | Stock mínimo; Existencias mínimas | Scorta minima; Giacenza minima | Stock mínimo; Estoque mínimo | 최소 재고; 안전 재고
Warehouse | Lager; Lagerhaus | Entrepôt; Magasin | Almacén | Magazzino | Armazém; Depósito | 창고
Storage location | Lagerort; Lagerplatz; Regal | Emplacement; Rayon | Ubicación | Ubicazione; Scaffale | Localização; Prateleira | 보관 위치; 위치
Pack | Pack.; Packung; Pkg.; Paket; Pck. | Paquet; Paq. | Paquete; Paq. | Pacco; Conf.; Confezione | Pacote; Emb.; Embalagem | 팩; 봉
Description | Bezeichnung; Beschreibung; Artikelbezeichnung; Leistung | Désignation; Description; Libellé | Descripción | Descrizione | Descrição; Designação | 내용; 품명; 적요
Quantity | Menge; Anzahl; Anz. | Quantité; Qté; Qté. | Cantidad; Cant. | Quantità; Q.tà; Qtà | Quantidade; Qtd.; Qtde.; Qtd | 수량
Unit | Einheit; Einh.; ME | Unité | Unidad; Ud. | Unità; U.M.; UM | Unidade; Un.; Unid. | 단위
pcs | Stk.; Stück; St. | pcs; pièces; pce | uds.; unidades | pz.; pezzi; pz | un.; unidades; peças | 개
Time | Uhrzeit; Zeit | Heure | Hora | Ora; Orario | Hora | 시간; 시각
Bag | Beutel; Tüte; Sack | Sachet; Sac | Bolsa; Saco | Sacchetto; Busta | Saco; Saqueta | 봉지
hrs | Std.; Stunden; Stunde | h; heures; heure | horas; hora | ore; ora | horas; hora | 시간
Flat rate | Pauschal; psch.; Pauschale; pausch. | Forfait | Tarifa plana; Tanto alzado | Forfait; A corpo | Preço fixo; Valor fixo | 정액
Unit price | Einzelpreis; Stückpreis; E-Preis; EP | Prix unitaire; P.U.; PU; Prix unitaire HT; P.U. HT | Precio unitario; Precio unidad; P. unitario | Prezzo unitario; Prezzo un. | Preço unitário; P. unitário; Valor unitário | 단가
Price | Preis | Prix | Precio | Prezzo | Preço | 가격
Amount | Betrag | Montant | Importe; Monto | Importo | Valor; Montante; Importância | 금액
Net amount | Nettobetrag; Netto; Nettosumme; Summe netto | Montant HT; Total HT; Net HT | Importe neto; Base imponible | Importo netto; Imponibile; Totale imponibile | Valor líquido; Base tributável | 공급가액
Gross amount | Bruttobetrag; Brutto; Bruttosumme | Montant TTC; Total TTC | Importe bruto; Total con IVA | Importo lordo; Totale ivato | Valor bruto; Total com IVA | 총액
Subtotal | Zwischensumme | Sous-total | Subtotal | Subtotale; Totale parziale | Subtotal | 소계
Total | Gesamt; Summe; Gesamtbetrag; Gesamtpreis; Gesamtsumme; Endbetrag | Total; Montant total; Total général | Total; Importe total | Totale; Totale complessivo | Total; Valor total | 합계; 총계; 총액
Discount | Rabatt; Nachlass | Remise; Réduction | Descuento | Sconto | Desconto | 할인
VAT | MwSt.; Mehrwertsteuer; USt.; Umsatzsteuer; MwSt; USt | TVA | IVA | IVA | IVA | 부가가치세; 부가세
Tax included | inkl. MwSt.; einschl. MwSt.; inkl. USt. | TTC; TVA comprise | IVA incluido | IVA inclusa; IVA compresa | IVA incluído | 부가세 포함; 세금 포함
Tax excluded | zzgl. MwSt.; exkl. MwSt.; ohne MwSt.; zzgl. USt. | HT; Hors taxes | IVA no incluido; Sin IVA | IVA esclusa | IVA não incluído; Sem IVA | 부가세 별도; 세금 별도
Tax | Steuer | Taxe; Impôt | Impuesto | Imposta; Tassa | Imposto | 세금; 세액
Amount due | Rechnungsbetrag; Zahlbetrag; Zu zahlender Betrag; Zu zahlen; Offener Betrag | Net à payer; Montant à payer; Montant dû; Total à payer | Importe a pagar; Total a pagar | Importo dovuto; Totale da pagare; Netto a pagare | Valor a pagar; Total a pagar; Montante a pagar | 청구 금액; 청구금액; 납부 금액
Amount paid | Bereits bezahlt; Gezahlter Betrag | Montant payé; Acompte versé | Importe pagado | Importo pagato | Valor pago; Montante pago | 납부한 금액
Balance | Saldo; Kontostand | Solde | Saldo | Saldo | Saldo | 잔액
Balance due | Restbetrag; Offener Saldo | Solde dû; Reste à payer | Saldo pendiente | Saldo dovuto | Saldo devedor | 미지급 잔액
Opening balance | Anfangssaldo; Alter Saldo; Alter Kontostand | Solde initial; Ancien solde; Solde précédent | Saldo inicial; Saldo anterior | Saldo iniziale | Saldo inicial; Saldo anterior | 이전 잔액; 전월 잔액
Closing balance | Endsaldo; Neuer Saldo; Neuer Kontostand | Solde final; Nouveau solde | Saldo final; Nuevo saldo | Saldo finale; Nuovo saldo | Saldo final; Novo saldo | 최종 잔액; 현재 잔액
Salary | Gehalt; Lohn | Salaire | Salario; Nómina; Sueldo | Stipendio; Salario | Salário; Ordenado | 급여; 월급
Direct debit | Lastschrift; Einzugsermächtigung; SEPA-Lastschrift | Prélèvement; Prélèvement automatique | Domiciliación; Adeudo directo | Addebito diretto; Domiciliazione | Débito direto; Débito automático | 자동 이체; 자동이체
Shipping | Versandkosten; Versand; Lieferkosten; Porto | Frais de port; Livraison; Frais de livraison | Gastos de envío; Envío | Spese di spedizione; Spedizione | Portes; Portes de envio; Frete | 배송비
Invoice number | Rechnungsnummer; Rechnungsnr.; Rechnungs-Nr.; Rechnung Nr.; Rechnungs-Nr | Numéro de facture; N° de facture; Facture n° | Número de factura; N.º de factura; Factura n.º; Nº de factura | Numero fattura; Fattura n.; N. fattura | Número da fatura; Fatura n.º; Nº da fatura; N.º da fatura | 청구서 번호; 계산서 번호
Invoice date | Rechnungsdatum | Date de facture; Date de facturation; Date de la facture | Fecha de factura; Fecha de la factura | Data fattura; Data della fattura | Data da fatura | 청구일; 청구 일자
Date of service | Leistungsdatum; Leistungszeitraum | Date de prestation; Date de la prestation | Fecha de servicio; Fecha de prestación | Data della prestazione; Data prestazione | Data do serviço | 서비스 제공일
Delivery date | Lieferdatum; Liefertermin | Date de livraison | Fecha de entrega | Data di consegna | Data de entrega | 납품일; 배송일
Order number | Bestellnummer; Bestell-Nr.; Auftragsnummer; Auftrags-Nr. | Numéro de commande; N° de commande; Commande n° | Número de pedido; N.º de pedido; Nº de pedido | Numero d'ordine; Ordine n.; N. ordine | Número da encomenda; Número do pedido; N.º do pedido; Nº do pedido | 주문 번호; 주문번호
Order date | Bestelldatum; Auftragsdatum | Date de commande | Fecha de pedido; Fecha del pedido | Data dell'ordine; Data ordine | Data da encomenda; Data do pedido | 주문일; 주문 일자
Customer number | Kundennummer; Kunden-Nr.; Kundennr. | Numéro client; N° client; Numéro de client | Número de cliente; N.º de cliente; Nº de cliente | Codice cliente; Numero cliente | Número de cliente; N.º de cliente; Código do cliente | 고객 번호; 고객번호
Customer | Kunde; Kundin; Auftraggeber | Client; Cliente | Cliente | Cliente | Cliente | 고객
Terms of payment | Zahlungsbedingungen | Conditions de paiement; Modalités de paiement | Condiciones de pago; Forma de pago | Condizioni di pagamento; Termini di pagamento | Condições de pagamento | 지급 조건; 결제 조건
Due date | Zahlbar bis; Fällig am; Fälligkeitsdatum; Fälligkeit; Zahlungsziel | Date d'échéance; Échéance; Date limite de paiement; À payer avant le | Fecha de vencimiento; Vencimiento; Fecha límite de pago | Data di scadenza; Scadenza | Data de vencimento; Vencimento; Data limite de pagamento | 지급 기한; 납부 기한; 납부기한; 결제일
Payment method | Zahlungsart; Zahlungsweise; Zahlungsmethode | Mode de paiement; Moyen de paiement; Mode de règlement | Método de pago; Medio de pago | Metodo di pagamento; Modalità di pagamento | Método de pagamento; Forma de pagamento | 결제 방법; 결제 수단; 지불 방법
Bank details | Bankverbindung | Coordonnées bancaires; RIB | Datos bancarios | Coordinate bancarie; Dati bancari | Dados bancários | 계좌 정보; 입금 계좌
Account number | Kontonummer; Konto-Nr. | Numéro de compte; N° de compte | Número de cuenta; N.º de cuenta | Numero di conto; Numero conto | Número da conta; Número de conta | 계좌 번호; 계좌번호
Account name | Kontoinhaber | Titulaire du compte | Titular de la cuenta; Titular | Intestatario del conto; Intestatario | Titular da conta; Titular | 예금주
Bank transfer | Überweisung; Banküberweisung | Virement; Virement bancaire | Transferencia bancaria; Transferencia | Bonifico; Bonifico bancario | Transferência bancária; Transferência | 계좌 이체; 계좌이체
Credit card | Kreditkarte | Carte de crédit; Carte bancaire | Tarjeta de crédito | Carta di credito | Cartão de crédito | 신용카드; 신용 카드
Cash | Bar; Barzahlung; Bargeld | Espèces; Comptant | Efectivo; Contado | Contanti | Dinheiro; Numerário | 현금
Change | Rückgeld | Monnaie rendue; Rendu; Rendu monnaie | Cambio | Resto | Troco | 거스름돈
Refund | Rückerstattung; Erstattung | Remboursement | Reembolso; Devolución | Rimborso | Reembolso; Devolução | 환불
Tax ID | Steuernummer; Steuer-Nr.; USt-IdNr.; USt-IdNr; USt-ID; UID; Umsatzsteuer-ID; Umsatzsteuer-Identifikationsnummer | Numéro de TVA; N° TVA; N° de TVA; TVA intracommunautaire; N° TVA intracommunautaire | NIF; CIF; NIF/CIF; RFC | Partita IVA; P.IVA; P. IVA; Codice fiscale; C.F. | NIF; Contribuinte; CNPJ; CPF; NIPC | 사업자등록번호; 사업자 등록 번호
Company | Firma; Unternehmen | Société; Entreprise; Raison sociale | Empresa; Razón social | Azienda; Ragione sociale; Società; Ditta | Empresa; Razão social | 회사명; 상호; 회사
Name | Name; Vor- und Nachname | Nom et prénom; Nom complet; Nom, prénom | Nombre y apellidos; Nombre completo; Nombre | Nome e cognome; Nominativo | Nome completo; Nome | 이름; 성명
First name | Vorname; Vornamen | Prénom; Prénoms; Prénom(s) | Nombres; Nombre de pila | Nome | Primeiro nome; Nome próprio | 이름
Last name | Nachname; Familienname; Zuname | Nom; Nom de famille | Apellidos; Apellido | Cognome | Apelido; Sobrenome | 성
Date | Datum | Date | Fecha | Data | Data | 날짜; 일자
Date of birth | Geburtsdatum; Geburtstag; geboren am | Date de naissance; Né(e) le | Fecha de nacimiento | Data di nascita; Nato il; Nata il | Data de nascimento | 생년월일
Place of birth | Geburtsort | Lieu de naissance | Lugar de nacimiento | Luogo di nascita | Local de nascimento; Naturalidade | 출생지
Sex | Geschlecht | Sexe | Sexo | Sesso | Sexo | 성별
Nationality | Staatsangehörigkeit; Nationalität | Nationalité | Nacionalidad | Cittadinanza; Nazionalità | Nacionalidade | 국적
Marital status | Familienstand | Situation familiale; État civil | Estado civil | Stato civile | Estado civil | 결혼 여부; 혼인 여부
Occupation | Beruf | Profession | Profesión; Ocupación | Professione; Occupazione | Profissão; Ocupação | 직업
Address | Adresse; Anschrift; Wohnort | Adresse; Domicile | Dirección; Domicilio | Indirizzo; Residenza | Morada; Endereço | 주소
Street | Straße; Straße, Hausnummer; Straße, Nr.; Straße und Hausnummer | Rue; Rue et numéro | Calle; Calle y número | Via; Via e numero civico | Rua | 도로명
Postal code | PLZ; Postleitzahl | Code postal | Código postal; C.P. | CAP | Código postal; CEP | 우편번호
City | Stadt; Ort | Ville | Ciudad; Localidad | Città; Comune | Cidade; Localidade | 도시
Country | Land | Pays | País | Paese; Stato | País | 국가
Phone | Telefon; Tel.; Telefonnummer; Tel | Téléphone; Tél.; Tél; Numéro de téléphone | Teléfono; Tel.; Tlf.; Tfno. | Telefono; Tel. | Telefone; Tel.; Telef. | 전화; 전화번호; 연락처
Mobile | Mobil; Handy; Mobiltelefon; Mobilnummer | Portable; Mobile; Téléphone portable | Móvil; Celular; Teléfono móvil | Cellulare; Cell. | Telemóvel; Celular | 휴대폰; 휴대전화; 핸드폰
Email | E-Mail; E-Mail-Adresse; Mail | E-mail; Courriel; Adresse e-mail | Correo electrónico; Correo; E-mail | E-mail; Posta elettronica; Indirizzo e-mail | E-mail; Correio eletrónico; Correio eletrônico | 이메일; 이메일 주소
Contact person | Ansprechpartner; Ansprechpartnerin; Kontaktperson; Ihr Ansprechpartner | Interlocuteur; Personne à contacter; Votre contact | Persona de contacto | Referente; Persona di contatto | Pessoa de contacto; Pessoa de contato | 담당자
Signature | Unterschrift | Signature | Firma | Firma | Assinatura | 서명; 서명란
Place, date | Ort, Datum; Ort/Datum; Datum, Ort | Lieu et date; Lieu, date; Fait à, le | Lugar y fecha; Lugar, fecha | Luogo e data; Luogo, data | Local e data; Local, data | 장소, 날짜
Subject | Betreff; Betr. | Objet | Asunto; Ref. | Oggetto | Assunto | 제목; 건명
Dear Sir or Madam | Sehr geehrte Damen und Herren | Madame, Monsieur; Mesdames, Messieurs; Monsieur, Madame | Estimados señores; Estimado/a señor/a; Muy señores míos; A quien corresponda | Gentili Signori; Spettabile Ditta; Egregi Signori; Spett.le Ditta; A chi di competenza | Exmos. Senhores; Prezados Senhores; Caros Senhores; A quem possa interessar | 담당자님께; 관계자 귀하
Yours sincerely | Mit freundlichen Grüßen; Mit freundlichem Gruß; Freundliche Grüße; Hochachtungsvoll | Cordialement; Bien cordialement; Salutations distinguées; Sincères salutations; Veuillez agréer nos salutations distinguées | Atentamente; Saludos cordiales; Un cordial saludo; Cordialmente | Cordiali saluti; Distinti saluti; Cordialmente | Com os melhores cumprimentos; Atenciosamente; Cumprimentos; Melhores cumprimentos | 올림; 드림
Thank you | Danke; Vielen Dank; Herzlichen Dank; Danke schön | Merci; Merci beaucoup | Gracias; Muchas gracias | Grazie; Grazie mille | Obrigado; Obrigada; Muito obrigado | 감사합니다; 고맙습니다
Thank you for your purchase | Vielen Dank für Ihren Einkauf; Danke für Ihren Einkauf | Merci de votre achat; Merci de votre visite; Merci pour votre achat | Gracias por su compra | Grazie per l'acquisto; Grazie per il Suo acquisto | Obrigado pela sua compra; Obrigado pela preferência | 구매해 주셔서 감사합니다; 이용해 주셔서 감사합니다
Page # of # | Seite # von #; Seite #/#; Seite # / # | Page # sur #; Page #/#; Page # / # | Página # de #; Pág. # de # | Pagina # di #; Pag. # di #; Pag. #/# | Página # de #; Pág. # de # | #/#페이지; #페이지 / #페이지
Page # | Seite # | Page # | Página #; Pág. # | Pagina #; Pag. # | Página #; Pág. # | #페이지; #쪽
Attachment | Anlage; Anlagen; Anhang | Pièce jointe; Pièces jointes; Annexe; P.J. | Anexo; Adjunto; Anexos | Allegato; Allegati | Anexo; Anexos | 첨부; 첨부 서류; 첨부파일
Remarks | Bemerkungen; Bemerkung; Hinweise; Hinweis; Anmerkungen | Remarques; Observations; Commentaires | Observaciones; Notas; Comentarios | Note; Osservazioni | Observações; Notas; Comentários | 비고; 메모
Tenant | Mieter; Mieterin | Locataire; Le locataire | Arrendatario; Inquilino; El arrendatario | Conduttore; Inquilino; Il conduttore | Arrendatário; Inquilino; Locatário | 임차인
Landlord | Vermieter; Vermieterin | Bailleur; Propriétaire; Le bailleur | Arrendador; Propietario; El arrendador | Locatore; Proprietario; Il locatore | Senhorio; Locador; Proprietário; Arrendador | 임대인
Rent | Miete; Kaltmiete; Monatsmiete | Loyer; Loyer mensuel | Alquiler; Renta; Renta mensual | Canone; Affitto; Canone mensile | Renda; Aluguel; Renda mensal | 월세; 임대료; 차임
Deposit | Kaution; Mietkaution | Dépôt de garantie; Caution | Fianza; Depósito | Deposito cauzionale; Cauzione | Caução; Depósito de garantia; Depósito caução | 보증금; 임대 보증금
Utilities | Nebenkosten; Betriebskosten | Charges; Charges locatives | Gastos de suministros; Suministros; Gastos comunes | Spese condominiali; Utenze | Despesas; Encargos | 관리비; 공과금
Buyer | Käufer; Käuferin | Acheteur; Acquéreur; L'acheteur | Comprador; Compradora | Acquirente; Compratore | Comprador; Compradora | 매수인; 구매자
Seller | Verkäufer; Verkäuferin | Vendeur; Le vendeur | Vendedor; Vendedora | Venditore; Cedente | Vendedor; Vendedora | 매도인; 판매자
Yes | Ja | Oui | Sí | Sì | Sim | 예; 네
No | Nein | Non | No | No | Não | 아니요; 아니오
Male | Männlich; männl. | Masculin; Homme | Masculino; Varón; Hombre | Maschio; Maschile | Masculino | 남; 남성; 남자
Female | Weiblich; weibl. | Féminin; Femme | Femenino; Mujer | Femmina; Femminile | Feminino | 여; 여성; 여자
Valid until | Gültig bis; Gültig bis zum | Valable jusqu'au; Date d'expiration | Válido hasta; Fecha de caducidad | Valido fino al; Valido fino a | Válido até; Data de validade | 유효 기간; 유효기간
Entrance | Eingang | Entrée | Entrada | Ingresso; Entrata | Entrada | 입구
Exit | Ausgang; Ausfahrt | Sortie | Salida | Uscita | Saída | 출구
Emergency exit | Notausgang | Sortie de secours; Issue de secours | Salida de emergencia | Uscita di emergenza; Uscita di sicurezza | Saída de emergência | 비상구
Push | Drücken | Poussez; Pousser | Empujar; Empuje | Spingere | Empurre; Empurrar | 미세요; 미시오
Pull | Ziehen | Tirez; Tirer | Tirar; Tire; Jalar | Tirare | Puxe; Puxar | 당기세요; 당기시오
Closed | Geschlossen | Fermé | Cerrado | Chiuso | Fechado; Encerrado | 닫힘; 영업 종료; 휴무
Open | Geöffnet; Offen | Ouvert | Abierto | Aperto | Aberto | 영업 중; 영업중
Opening hours | Öffnungszeiten; Geschäftszeiten | Horaires d'ouverture; Heures d'ouverture; Horaires | Horario; Horario de apertura; Horario de atención | Orari di apertura; Orario di apertura | Horário de funcionamento; Horário | 영업시간; 영업 시간
No smoking | Rauchen verboten; Nichtraucher | Défense de fumer; Interdiction de fumer; Interdit de fumer | Prohibido fumar; No fumar | Vietato fumare | Proibido fumar | 금연
No parking | Parken verboten; Parkverbot; Einfahrt freihalten | Défense de stationner; Stationnement interdit | Prohibido aparcar; Prohibido estacionar; No aparcar | Divieto di sosta; Sosta vietata | Estacionamento proibido; Proibido estacionar | 주차 금지; 주차금지
No entry | Kein Zutritt; Zutritt verboten; Betreten verboten | Entrée interdite; Défense d'entrer; Accès interdit | Prohibido el paso; Prohibida la entrada | Vietato l'ingresso; Divieto di accesso | Entrada proibida; Proibida a entrada | 출입 금지; 출입금지; 관계자 외 출입금지
Caution | Achtung; Vorsicht | Attention; Prudence | Atención; Precaución; Cuidado | Attenzione | Atenção; Cuidado | 주의
Danger | Gefahr | Danger | Peligro | Pericolo | Perigo | 위험
Toilet | Toilette; Toiletten; WC | Toilettes; WC | Aseos; Baño; Servicios; Baños | Bagno; Toilette; Servizi igienici | Casa de banho; Banheiro; WC; Sanitários | 화장실
Menu | Speisekarte; Speisen | Carte; Menu; La carte | Carta; Menú; La carta | Menù; Menu | Ementa; Cardápio; Menu | 메뉴; 메뉴판; 차림표
Starters | Vorspeisen; Vorspeise | Entrées; Hors-d'œuvre | Entrantes; Entradas; Primeros | Antipasti | Entradas | 전채; 애피타이저
Main courses | Hauptgerichte; Hauptspeisen; Hauptgericht | Plats; Plats principaux; Plat principal | Platos principales; Segundos; Plato principal | Secondi; Secondi piatti; Piatti principali | Pratos principais; Pratos; Prato principal | 메인 요리; 주요리
Side dishes | Beilagen; Beilage | Accompagnements; Garnitures | Guarniciones; Acompañamientos | Contorni | Acompanhamentos; Guarnições | 반찬; 사이드 메뉴
Desserts | Nachspeisen; Desserts; Nachtisch; Süßspeisen | Desserts | Postres | Dolci; Dessert | Sobremesas | 디저트; 후식
Drinks | Getränke | Boissons | Bebidas | Bevande; Bibite | Bebidas | 음료; 음료수
Application form | Antrag; Antragsformular; Anmeldeformular | Formulaire de demande; Formulaire d'inscription | Solicitud; Formulario de solicitud | Domanda; Modulo di domanda; Modulo di richiesta | Requerimento; Formulário de candidatura; Formulário de inscrição | 신청서
Instructions | Bedienungsanleitung; Gebrauchsanweisung; Anleitung | Mode d'emploi; Notice d'utilisation; Manuel d'utilisation | Instrucciones; Manual de instrucciones; Modo de empleo | Istruzioni; Istruzioni per l'uso; Manuale d'uso | Instruções; Manual de instruções; Modo de usar | 사용 설명서; 사용설명서; 사용법
Ingredients | Zutaten | Ingrédients; Composition | Ingredientes | Ingredienti | Ingredientes | 원재료명; 성분; 재료
Best before | Mindestens haltbar bis; Mindestens haltbar bis Ende | À consommer de préférence avant; À consommer de préférence avant le; À consommer de préférence avant fin | Consumir preferentemente antes de; Consumir preferentemente antes del | Da consumarsi preferibilmente entro; Da consumarsi preferibilmente entro il; Da consumarsi preferibilmente entro la fine di | Consumir de preferência antes de; Consumir de preferência antes do fim de | 소비기한; 유통기한
Warranty | Garantie; Gewährleistung | Garantie | Garantía | Garanzia | Garantia | 품질보증; 보증
Certificate | Bescheinigung; Zertifikat; Urkunde; Zeugnis | Certificat; Attestation | Certificado; Constancia | Certificato; Attestato | Certificado; Certidão; Atestado | 증명서; 확인서
Summary | Zusammenfassung | Résumé | Resumen | Riepilogo; Sommario; Riassunto | Resumo | 요약
Monday | Montag; Mo.; Mo | Lundi; Lun. | Lunes | Lunedì; Lun. | Segunda-feira; Segunda | 월요일
Tuesday | Dienstag; Di.; Di | Mardi; Mar. | Martes | Martedì; Mar. | Terça-feira; Terça | 화요일
Wednesday | Mittwoch; Mi.; Mi | Mercredi; Mer. | Miércoles | Mercoledì; Mer. | Quarta-feira; Quarta | 수요일
Thursday | Donnerstag; Do.; Do | Jeudi; Jeu. | Jueves | Giovedì; Gio. | Quinta-feira; Quinta | 목요일
Friday | Freitag; Fr.; Fr | Vendredi; Ven. | Viernes | Venerdì; Ven. | Sexta-feira; Sexta | 금요일
Saturday | Samstag; Sa.; Sa; Sonnabend | Samedi; Sam. | Sábado | Sabato; Sab. | Sábado | 토요일
Sunday | Sonntag; So.; So | Dimanche; Dim. | Domingo | Domenica; Dom. | Domingo | 일요일
`;

export type Other = "de" | "fr" | "es" | "it" | "pt" | "ko";
const ORDER: Other[] = ["de", "fr", "es", "it", "pt", "ko"];
export const isOther = (lang: string): lang is Other => (ORDER as string[]).includes(lang);

/** The list line by line: how an English entry is written in each language. */
export const words = (): { english: string; ways: Record<Other, string[]> }[] =>
  ROWS.trim().split("\n").map((line) => {
    const [english, ...cells] = line.split(" | ");
    return { english: english!, ways: Object.fromEntries(ORDER.map((l, i) => [l, cells[i]?.split("; ") ?? []])) as Record<Other, string[]> };
  });
