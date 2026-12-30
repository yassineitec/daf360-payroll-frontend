import { EMPTY, Observable, expand, map, reduce } from 'rxjs';

/** One page of a Spring `Page` endpoint; only `content` is read. */
interface PageLike<T> { content?: T[] | null }

/**
 * Loads EVERY page of a paged endpoint and returns all rows in one array.
 *
 * For screens that filter, count or add up in the browser: with only the first page, those
 * results silently stopped at that page. Stops at the first page that is not full (shorter
 * than `size`), so it does not depend on how `totalPages` is serialised. `size` must not
 * exceed the server's own page cap, or the first page would look "not full" too early.
 * `maxPages` is a safety net against an endpoint that ignores `page`.
 */
export function fetchAllPages<T>(
  fetchPage: (page: number, size: number) => Observable<PageLike<T> | null>,
  size = 100,
  maxPages = 200,
): Observable<T[]> {
  return fetchPage(0, size).pipe(
    map(res => ({ page: 0, rows: res?.content ?? [] })),
    expand(({ page, rows }) => rows.length < size || page + 1 >= maxPages
      ? EMPTY
      : fetchPage(page + 1, size).pipe(map(res => ({ page: page + 1, rows: res?.content ?? [] })))),
    reduce((all, { rows }) => all.concat(rows), [] as T[]),
  );
}
