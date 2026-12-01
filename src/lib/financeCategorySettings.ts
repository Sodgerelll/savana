import { doc, onSnapshot, setDoc, type FirestoreError } from "firebase/firestore";
import { db } from "./firebase";
import {
  DEFAULT_FINANCE_CATEGORIES,
  normalizeFinanceCategories,
  type FinanceCategoryLists,
} from "./accounting/financeCategories";

/**
 * The admin-managed income/expense category lists, one doc: { income: [...], expense: [...] }.
 * Until the doc is first saved the code's defaults are used.
 */
export const FINANCE_SETTINGS_COLLECTION = "financeSettings";
export const FINANCE_CATEGORIES_DOC = "categories";

const categoriesRef = () => doc(db, FINANCE_SETTINGS_COLLECTION, FINANCE_CATEGORIES_DOC);

export function subscribeToFinanceCategories({
  onData,
  onError,
}: {
  onData: (lists: FinanceCategoryLists) => void;
  onError?: (error: FirestoreError) => void;
}) {
  return onSnapshot(
    categoriesRef(),
    (snapshot) => {
      onData(snapshot.exists() ? normalizeFinanceCategories(snapshot.data()) : DEFAULT_FINANCE_CATEGORIES);
    },
    onError,
  );
}

export async function saveFinanceCategories(lists: FinanceCategoryLists, updatedByUid: string): Promise<void> {
  // The system flag is derived from the code on read, so it is not stored.
  const strip = (list: FinanceCategoryLists["income"]) => list.map(({ id, mn, en }) => ({ id, mn, en }));
  await setDoc(categoriesRef(), {
    income: strip(lists.income),
    expense: strip(lists.expense),
    updatedByUid,
    updatedAt: new Date().toISOString(),
  });
}
