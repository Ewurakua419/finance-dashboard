import type { Metadata } from "next";
import { TransactionsContent } from "@/components/transactions/TransactionsContent";

export const metadata: Metadata = { title: "Income & spending · Household Finance" };

export default function TransactionsPage() {
  return (
    <>
      <h1>Income &amp; spending</h1>
      <p className="purpose-note">
        Every transaction from your statements and anything added by hand, what each was for, your giving and support, and
        anything that still needs a decision. Categories are chosen on this device; nothing leaves it.
      </p>
      <TransactionsContent />
    </>
  );
}
