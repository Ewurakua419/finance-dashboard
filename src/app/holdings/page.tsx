import type { Metadata } from "next";
import { HoldingsContent } from "@/components/holdings/HoldingsContent";

export const metadata: Metadata = { title: "Assets & debts · Household Finance" };

export default function HoldingsPage() {
  return (
    <>
      <h1>Assets &amp; debts</h1>
      <p className="purpose-note">
        What you own and owe on any date, your net worth, how much cash is accessible, set aside and uncommitted, property equity, and your mortgages and loans:
        their schedules, options and what-ifs. Every figure shows where it came from; estimates are marked. Everything stays on this device.
      </p>
      <HoldingsContent />
    </>
  );
}
