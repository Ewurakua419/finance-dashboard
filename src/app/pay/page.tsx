import type { Metadata } from "next";
import { PayContent } from "@/components/pay/PayContent";

export const metadata: Metadata = { title: "Pay & retirement · Household Finance" };

export default function PayPage() {
  return (
    <>
      <h1>Pay &amp; retirement</h1>
      <p className="purpose-note">
        See what reaches your bank after tax, National Insurance and pension contributions, compare paying more into a pension with other uses of the same money, and follow
        your plan year by year after work stops. Every figure is an estimate from what you enter. It isn&apos;t tax, pension or investment advice.
      </p>
      <PayContent />
    </>
  );
}
