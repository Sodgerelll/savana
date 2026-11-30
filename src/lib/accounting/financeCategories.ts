// The finance ledger's income and expense categories (Санхүү → Орлого/Зарлага).
//
// One list, shared by the manual entry form and by the rows derived automatically from the
// journal, so an automatic web-order income and a hand-entered one land in the same bucket
// in the reports. Index i of a _MN list and of its _EN list are the same category.

export const INCOME_CATEGORIES_MN = [
  "Вэбсайт",
  "Facebook чат",
  "Instagram чат",
  "77770081 утас",
  "Гэрээт борлуулагч",
  "Үйлдвэрийн дэлгүүр",
  "Захирал",
  "Тэтгэлэг",
  "Зээл",
  "Хөрөнгө оруулалт",
  "Бусад",
];
export const INCOME_CATEGORIES_EN = [
  "Website",
  "Facebook chat",
  "Instagram chat",
  "77770081 phone",
  "Contract sales agent",
  "Factory store",
  "Director",
  "Grant",
  "Loan",
  "Investment",
  "Other",
];

export const EXPENSE_CATEGORIES_MN = [
  "Цалин",
  "НДШ",
  "ААНОАТ",
  "НӨАТ",
  "Татвар",
  "СӨХ",
  "Ус дулааны төлбөр",
  "Цахилгааны төлбөр",
  "Утасны төлбөр",
  "Интернетийн төлбөр",
  "Зээлийн төлбөр",
  "Хуримтлал",
  "Захирлын зардал",
  "Баяр ёслол",
  "Гадуур хоол идэх",
  "Хүнсний зардал",
  "Түүхий эдийн зардал",
  "1 удаагийн хэрэгсэл",
  "Ахуйн хэрэгсэл",
  "Сав баглаа боодол",
  "Бичиг хэрэг",
  "Тоног төхөөрөмж",
  "Касс",
  "Засвар үйлчилгээ",
  "Тээврийн зардал",
  "Бусад",
];
export const EXPENSE_CATEGORIES_EN = [
  "Salary",
  "Social insurance",
  "Corporate income tax",
  "VAT",
  "Tax",
  "Building association fee",
  "Water & heating",
  "Electricity",
  "Phone bill",
  "Internet bill",
  "Loan repayment",
  "Savings",
  "Director expenses",
  "Holidays & events",
  "Eating out",
  "Food expenses",
  "Raw materials",
  "Disposable supplies",
  "Household supplies",
  "Packaging",
  "Stationery",
  "Equipment",
  "Cash register",
  "Repairs & maintenance",
  "Transport",
  "Other",
];

/** The income categories sales are booked under automatically. */
export type IncomeChannel = "website" | "facebook" | "instagram" | "phone" | "agent" | "factoryStore" | "other";

const CHANNEL_INDEX: Record<IncomeChannel, number> = {
  website: 0,
  facebook: 1,
  instagram: 2,
  phone: 3,
  agent: 4,
  factoryStore: 5,
  other: 10,
};

export function incomeCategoryLabel(channel: IncomeChannel): { mn: string; en: string } {
  const i = CHANNEL_INDEX[channel];
  return { mn: INCOME_CATEGORIES_MN[i], en: INCOME_CATEGORIES_EN[i] };
}

/**
 * Where an order (`OrderSource`) or a sale (`SaleChannel`) came from, as an income category.
 * Chat orders carry `messenger`/`instagram`, the website widget `web`.
 */
export function incomeChannelOf(channel: string | null | undefined): IncomeChannel {
  switch (channel) {
    case "web":
      return "website";
    case "messenger":
    case "facebook":
      return "facebook";
    case "instagram":
      return "instagram";
    case "phone":
      return "phone";
    case "store":
    case "walk_in":
      return "factoryStore";
    default:
      // email, fair, other — and gift/own-use, which post no revenue anyway.
      return "other";
  }
}
