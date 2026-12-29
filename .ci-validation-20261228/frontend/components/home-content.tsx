"use client";

import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { homeContentSchema } from "@/lib/schemas";
import { DataLoadError } from "./data-load-error";

async function fetchHomeContent() {
  try {
    const response = await api.get<unknown>("/api/public/content/home");
    return homeContentSchema.parse(response.data);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function HomeContent() {
  const query = useQuery({ queryKey: ["public-content", "home"], queryFn: fetchHomeContent });

  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading published updates" className="content-state content-state-skeleton" role="status">
        <span aria-hidden="true" className="skeleton-pulse skeleton-line skeleton-line-title" />
        <span aria-hidden="true" className="skeleton-pulse skeleton-line" />
        <span aria-hidden="true" className="skeleton-pulse skeleton-line skeleton-line-wide" />
      </div>
    );
  }

  if (query.isError) {
    return <DataLoadError isFetching={query.isFetching} message="Published updates could not be loaded." onRetry={() => void query.refetch()} />;
  }

  const message =
    query.data?.summary ??
    query.data?.description ??
    query.data?.announcement ??
    query.data?.message;

  if (!message) {
    return <p className="content-state" role="status">There are no published updates yet.</p>;
  }

  return (
    <article className="announcement-card">
      <span className="eyebrow">Published update</span>
      {query.data?.title && <h3>{query.data.title}</h3>}
      <p>{message}</p>
    </article>
  );
}