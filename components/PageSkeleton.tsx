export function PageSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <main className="page-shell bill-ui" aria-busy="true" aria-label="กำลังโหลดข้อมูล">
      <div className="page-wrap">
        <section className="card skeleton-hero">
          <div className="skeleton-line skeleton-pill" style={{ width: 120 }} />
          <div className="skeleton-line skeleton-title" style={{ width: '58%' }} />
          <div className="skeleton-line" style={{ width: '82%' }} />
          <div className="skeleton-actions">
            <div className="skeleton-btn" />
            <div className="skeleton-btn" />
          </div>
        </section>

        <div className="skeleton-kpi-row">
          <div className="card skeleton-kpi" />
          <div className="card skeleton-kpi" />
          <div className="card skeleton-kpi" />
        </div>

        <div className="skeleton-stack">
          {Array.from({ length: cards }).map((_, idx) => (
            <div className="card skeleton-card" key={idx}>
              <div className="skeleton-line skeleton-subtitle" style={{ width: '46%' }} />
              <div className="skeleton-line" style={{ width: '74%' }} />
              <div className="skeleton-line" style={{ width: '36%' }} />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
