import type { Metadata } from "next";
import { AccountsContent } from "@/components/accounts/AccountsContent";

export const metadata: Metadata = { title: "Statements & accounts · Household Finance" };

export default function AccountsPage() {
  return (
    <>
      <h1>Statements &amp; accounts</h1>
      <p className="purpose-note">
        Upload bank statement files, see which account each one belongs to and whether its figures add up, and keep your list of
        accounts and household members up to date. Uploaded files are read on this computer only and never changed.
      </p>
      <AccountsContent />
    </>
  );
}
