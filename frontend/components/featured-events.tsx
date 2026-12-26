"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { legacyUrl } from "@/lib/legacy-url";
import { publicEventsSchema } from "@/lib/schemas";
import { DataLoadError } from "./data-load-error";

async function fetchEvents() {
  const response = await api.get<unknown>("/api/public/events?limit=3");
  return publicEventsSchema.parse(response.data);
}

export function FeaturedEvents() {
  const query = useQuery({ queryKey: ["public-events", "featured"], queryFn: fetchEvents });

  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading published events" className="feature-grid feature-grid-skeleton" role="status">
        {Array.from({ length: 3 }, (_, index) => (
          <article aria-hidden="true" className="feature-card feature-card-skeleton" key={index}>
            <span className="skeleton-pulse skeleton-line skeleton-line-short" />
            <span className="skeleton-pulse skeleton-line skeleton-line-title" />
            <span className="skeleton-pulse skeleton-line" />
            <span className="skeleton-pulse skeleton-line skeleton-line-wide" />
            <span className="skeleton-pulse skeleton-line skeleton-line-action" />
          </article>
        ))}
      </div>
    );
  }

  if (query.isError) {
    return <DataLoadError isFetching={query.isFetching} message="Published events could not be loaded." onRetry={() => void query.refetch()} />;
  }

  const events = query.data.filter((event) => event.status === "published");

  if (events.length === 0) {
    return <p className="content-state" role="status">There are no published upcoming events yet.</p>;
  }

  return (
    <div className="feature-grid">
      {events.map((event) => (
        <article className="feature-card" key={event.id}>
          <span className="eyebrow">{event.registration_open ? "Registration open" : "Registration closed"}</span>
          <h3>{event.title}</h3>
          {event.date && <p className="event-date">{event.date}</p>}
          {event.description && <p>{event.description}</p>}
          <a className="feature-action" href={legacyUrl("/events.html")}>
            View event schedule <span aria-hidden="true">→</span>
          </a>
        </article>
      ))}
    </div>
  );
}