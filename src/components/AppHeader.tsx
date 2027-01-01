import Link from "next/link";
import { DisplayControl } from "./DisplayControl";

const NAV_ITEMS = [
  { href: "/", label: "Overview" },
  { href: "/accounts/", label: "Statements & accounts" },
  { href: "/transactions/", label: "Income & spending" },
  { href: "/cashflow/", label: "Cash flow" },
  { href: "/holdings/", label: "Assets & debts" },
  { href: "/plans/", label: "Goals & plans" },
  { href: "/pay/", label: "Pay & retirement" },
  { href: "/scenarios/", label: "Compare decisions" },
  { href: "/reconciliation/", label: "Reconciliation" },
  { href: "/security/", label: "Security, privacy and release information" },
] as const;

export function AppHeader() {
  return (
    <header className="app-header">
      <span className="app-name">Household Finance</span>
      <DisplayControl />
      <nav aria-label="Main">
        <ul className="nav-list">
          {NAV_ITEMS.map((item) => (
            <li key={item.href}>
              <Link href={item.href}>{item.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
