import type { Metadata } from "next";
import { ReconciliationContent } from "@/components/reconciliation/ReconciliationContent";

export const metadata: Metadata = { title: "Reconciliation · Household Finance" };

export default function ReconciliationPage() {
  return (
    <>
      <h1>Reconciliation</h1>
      <p className="purpose-note">
        Check that each statement&apos;s figures add up, see where any difference is, and confirm the payments matched between your own
        accounts (such as a credit card paid from a current account), so nothing is counted twice.
      </p>
      <ReconciliationContent />
    </>
  );
}
