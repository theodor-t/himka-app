export const RECORDS_PER_PAGE = 20;

export function paginateRecords(items, requestedPage = 1) {
  const pageCount = Math.max(1, Math.ceil(items.length / RECORDS_PER_PAGE));
  const page = Math.max(1, Math.min(pageCount, Number(requestedPage) || 1));
  return {
    items: items.slice((page - 1) * RECORDS_PER_PAGE, page * RECORDS_PER_PAGE),
    page,
    pageCount,
    total: items.length,
  };
}
