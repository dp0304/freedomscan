/** Invented people, one for each country the forms come from. */
import type { FormCard, FormOptions } from "@freedomscan/core";
import type { FormDoc } from "./mark.ts";

const card = (o: Record<string, string>): FormCard => ({ relation: "self", values: Object.entries(o).map(([key, value]) => ({ key: key as never, value })) });
const TODAY = "2026-12-24";

export const PEOPLE: Record<FormDoc["who"], { card: FormCard; opts: FormOptions }> = {
  tw: { opts: { region: "TW", locale: "zh-Hant", today: TODAY }, card: card({ fullName: "張小明", latinName: "CHANG, HSIAO-MING", birthDate: "1990-01-05", sex: "M", nationality: "TWN", idNumber: "A123456789", passportNumber: "301234567", passportExpiry: "2031-08-20", passportIssueDate: "2021-08-20", phone: "0912-345-678", email: "ming@example.com", address: "106臺北市大安區和平東路一段10號5樓", employer: "晨光有限公司", occupation: "工程師" }) },
  cn: { opts: { region: "CN", locale: "zh-Hans", today: TODAY }, card: card({ fullName: "李华", latinName: "LI, HUA", birthDate: "1988-06-15", sex: "F", nationality: "CHN", idNumber: "110199198806150024", phone: "13800138000", email: "lihua@example.com", address: "北京市朝阳区建国路88号3号楼1202室", employer: "晨光科技有限公司", occupation: "会计" }) },
  jp: { opts: { region: "JP", locale: "ja", today: TODAY }, card: card({ fullName: "山田 太郎", latinName: "YAMADA, TARO", birthDate: "1985-04-12", sex: "M", nationality: "JPN", phone: "090-1234-5678", email: "taro@example.jp", address: "150-0002 東京都渋谷区渋谷1-2-3 サンプルハイツ405", occupation: "会社員" }) },
  kr: { opts: { region: "KR", locale: "ko", today: TODAY }, card: card({ fullName: "김민수", latinName: "KIM, MINSU", birthDate: "1992-09-30", sex: "M", nationality: "KOR", phone: "010-1234-5678", email: "minsu@example.kr", address: "서울특별시 강남구 테헤란로 123, 101동 202호", occupation: "회사원" }) },
  us: { opts: { region: "US", locale: "en", today: TODAY }, card: card({ fullName: "Anna Maria Miller", birthDate: "1985-11-03", sex: "F", nationality: "USA", idNumber: "111-22-3333", phone: "(415) 555-0134", email: "anna@example.com", address: "2570 24th Street Apt 4, Springfield, IL 62704", employer: "Northwind LLC", occupation: "Nurse", driversLicenseNumber: "D123-4567-8901", driversLicenseExpiry: "2029-11-03" }) },
  gb: { opts: { region: "GB", locale: "en", today: TODAY }, card: card({ fullName: "Oliver Hughes", birthDate: "1979-02-17", sex: "M", nationality: "GBR", passportNumber: "533401372", passportExpiry: "2030-05-31", passportIssueDate: "2020-05-31", phone: "07700 900123", email: "oliver@example.co.uk", address: "14 Mill Lane, York YO1 7EP", occupation: "Teacher" }) },
  de: { opts: { region: "DE", locale: "de", today: TODAY }, card: card({ fullName: "Jonas Müller", birthDate: "1979-07-24", sex: "M", nationality: "DEU", idNumber: "L01X00T47", phone: "+49 151 23456789", email: "jonas@example.org", address: "Lindenstraße 12a, 10969 Berlin", birthPlace: "Köln", occupation: "Tischler" }) },
  fr: { opts: { region: "FR", locale: "fr", today: TODAY }, card: card({ fullName: "Claire Martin", birthDate: "1991-03-14", sex: "F", nationality: "FRA", phone: "06 12 34 56 78", email: "claire@example.fr", address: "12 rue de la Paix, 75002 Paris", birthPlace: "Lyon", occupation: "Architecte" }) },
  es: { opts: { region: "ES", locale: "es", today: TODAY }, card: card({ fullName: "Lucía García López", birthDate: "1987-12-02", sex: "F", nationality: "ESP", idNumber: "12345678Z", phone: "612 345 678", email: "lucia@example.es", address: "Calle Mayor 5, 28013 Madrid" }) },
  it: { opts: { region: "IT", locale: "it", today: TODAY }, card: card({ fullName: "Marco Rossi", birthDate: "1983-02-09", sex: "M", nationality: "ITA", phone: "333 1234567", email: "marco@example.it", address: "Via Roma 10, 00184 Roma", birthPlace: "Roma" }) },
  pt: { opts: { region: "PT", locale: "pt", today: TODAY }, card: card({ fullName: "João Silva", birthDate: "1995-07-21", sex: "M", nationality: "PRT", phone: "912 345 678", email: "joao@example.pt", address: "Rua Augusta 20, 1100-053 Lisboa" }) },
};
