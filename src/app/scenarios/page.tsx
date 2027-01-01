import type { Metadata } from "next";
import { ScenariosContent } from "@/components/scenarios/ScenariosContent";

export const metadata: Metadata = { title: "Compare decisions · Household Finance" };

export default function ScenariosPage() {
  return (
    <>
      <h1>Compare decisions</h1>
      <p className="purpose-note">
        Try out a choice or a change before it happens: paying more off your mortgage, school costs going up, your income stopping. Each scenario is worked out
        next to your plan, from the same cash and the same day. Your plan and your records don&apos;t change unless you choose to update the plan.
      </p>
      <ScenariosContent />
    </>
  );
}
