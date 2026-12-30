"use client";

export function PaginationControls({ pagination }) {
  if (pagination.pageCount <= 1) return null;
  return (
    <nav className="record-pagination" aria-label="Страницы списка">
      <small>
        Страница {pagination.page} из {pagination.pageCount} · {pagination.total} записей
      </small>
      <div>
        <button
          type="button"
          aria-label="Предыдущая страница"
          disabled={pagination.page <= 1}
          onClick={() => pagination.setPage((current) => Math.max(1, current - 1))}
        >
          Назад
        </button>
        <button
          type="button"
          aria-label="Следующая страница"
          disabled={pagination.page >= pagination.pageCount}
          onClick={() => pagination.setPage((current) => Math.min(pagination.pageCount, current + 1))}
        >
          Далее
        </button>
      </div>
    </nav>
  );
}

export function Empty({ title, text }) {
  return <section className="empty-state"><strong>{title}</strong><p>{text}</p></section>;
}
