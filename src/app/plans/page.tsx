import type { Metadata } from "next";
import { PlansContent } from "@/components/plans/PlansContent";

export const metadata: Metadata = { title: "Goals & plans · Household Finance" };

export default function PlansPage() {
  return (
    <>
      <h1>Goals &amp; plans</h1>
      <p className="purpose-note">
        Your children&apos;s goals and their dated costs, what&apos;s set aside and still needed, planned costs and income, the forward cash flow month by month,
        and what savings could grow to. Every figure comes from your own entries and assumptions. Everything stays on this device.
      </p>
      <PlansContent />
    </>
  );
}
