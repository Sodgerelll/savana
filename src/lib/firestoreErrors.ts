/**
 * Turns a Firestore failure into a sentence an admin can act on.
 *
 * The SDK's own messages are terse English ("Quota exceeded.") and say nothing about what
 * to do. `resource-exhausted` in particular is a project-level limit — the plan's daily
 * read/write allowance — not a problem with the form being saved, so it is spelled out.
 */
export function describeFirestoreError(err: unknown, mn: boolean): string {
  const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
  const message = typeof err === "object" && err !== null && "message" in err ? String((err as { message: unknown }).message) : "";

  if (code === "resource-exhausted" || /quota exceeded/i.test(message)) {
    return mn
      ? "Firebase-ийн өдрийн хязгаар (квот) дууссан тул хадгалж чадсангүй. Квот Номхон далайн цагаар шөнө дунд (УБ-ын цагаар 15:00–16:00 орчим) шинэчлэгдэнэ, эсвэл Firebase төслийг Blaze төлөвлөгөөнд шилжүүлнэ үү."
      : "Saving failed because the Firebase project's daily quota is used up. It resets at midnight Pacific time, or upgrade the project to the Blaze plan.";
  }
  if (code === "permission-denied") {
    return mn ? "Энэ үйлдлийг хийх эрх алга." : "You don't have permission to do this.";
  }
  if (code === "unavailable") {
    return mn ? "Сервертэй холбогдож чадсангүй. Интернэтээ шалгаад дахин оролдоно уу." : "Couldn't reach the server. Check the connection and try again.";
  }
  return message || (mn ? "Алдаа гарлаа." : "An error occurred.");
}
