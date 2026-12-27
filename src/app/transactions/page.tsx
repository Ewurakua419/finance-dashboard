import type { Metadata } from "next";
import { TransactionsContent } from "@/components/transactions/TransactionsContent";

export const metadata: Metadata = { title: "Transactions · Household Finance" };

export default function TransactionsPage() {
  return (
    <>
      <h1>Transactions</h1>
      <p className="purpose-note">
        Every transaction from your uploaded statements and anything added by hand, newest first. Filter by account or dates; totals
        show Money in and Money out separately for each currency.
      </p>
      <TransactionsContent />
    </>
  );
}
