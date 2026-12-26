export default function OverviewPage() {
  return (
    <>
      <h1>Overview</h1>
      <p className="purpose-note">
        Your household&apos;s financial position and recent activity will appear here once statements and
        balances have been added. Figures always show the dates they relate to.
      </p>

      <section className="card" aria-labelledby="empty-heading" data-testid="empty-state">
        <h2 id="empty-heading">Your workspace is empty</h2>
        <p>
          The app starts with no financial data: no example accounts, transactions, balances or goals.
          Nothing has been imported and nothing has been saved.
        </p>
        <p className="muted">
          Creating, saving and opening an encrypted workspace comes in the next build.
        </p>
      </section>
    </>
  );
}
