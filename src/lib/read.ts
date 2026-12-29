/**
 * Turtle reads for display, from solid-kit-core: a document that did not
 * change is not downloaded again (`If-None-Match`, 304), a folder always is.
 * The server is asked every time, and its current headers come with the text.
 *
 * Only for showing things: a write reads its base through `conditional.ts`.
 * Memory only. `forgetReads()` whenever the session ends.
 */
import { createReader } from "solid-kit-core";
import { authFetch } from "./auth";

export const { readTurtle, forgetReads } = createReader({
  fetch: (input, init) => authFetch(input, init), // looked up at each call
});
