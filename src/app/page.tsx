import { OverviewContent } from "@/components/OverviewContent";

export default function OverviewPage() {
  return (
    <>
      <h1>Overview</h1>
      <p className="purpose-note">
        Your household&apos;s financial position at a glance. Open a section to see more. Figures appear once statements and balances have been
        added. Figures always show the dates they relate to.
      </p>
      <OverviewContent />
    </>
  );
}
