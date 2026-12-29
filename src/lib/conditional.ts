/**
 * Saving a document only if nobody changed it since it was read (ETag and
 * `If-Match`), from solid-kit-core: fixes land there, with their tests.
 *
 * Invariant 1, the one the app must keep: NEVER CACHE THE DOCUMENT ACROSS
 * EDITS. Read it again for every write, through here, never through `read.ts`.
 * Without an ETag nothing is saved (`no-etag`). To create a document, send a
 * PUT with `If-None-Match: *` instead.
 */
import { createConditional } from "solid-kit-core";
import { authFetch } from "./auth";

export type { ConditionalError, DocumentSnapshot, WriteOptions } from "solid-kit-core";

export const { readWithEtag, writeIfMatch, updateDocument } = createConditional({
  // Looked up at each call, so a test whose vi.mock("./auth") has no authFetch still loads.
  fetch: (input, init) => authFetch(input, init),
});
