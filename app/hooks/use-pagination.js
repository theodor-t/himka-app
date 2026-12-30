"use client";

import { useEffect, useState } from "react";
import { paginateRecords } from "../lib/pagination.mjs";

export function usePagination(items) {
  const [page, setPage] = useState(1);
  const signature = items.map((item) => String(item?.id ?? "")).join("|");
  useEffect(() => setPage(1), [signature]);

  return {
    ...paginateRecords(items, page),
    setPage,
  };
}
