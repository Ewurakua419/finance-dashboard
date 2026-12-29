import type { Metadata } from "next";
import { CashflowContent } from "@/components/cashflow/CashflowContent";

export const metadata: Metadata = { title: "Cash flow · Household Finance" };

export default function CashflowPage() {
  return (
    <>
      <h1>Cash flow</h1>
      <p className="purpose-note">
        Where your income went (spending, debt, saving and investing), how bank cash moved and why it differs, regular
        payments, normal and one-off spending, and how many months your cash would cover essentials. Everything is worked
        out on this device from your statements; nothing leaves it.
      </p>
      <CashflowContent />
    </>
  );
}
