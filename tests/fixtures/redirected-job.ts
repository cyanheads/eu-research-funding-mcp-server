/**
 * @fileoverview Entry file of a build job in a thread. A thread does not get what its process loaded
 * before its own code, so this loads the redirect of `fetch` first, and then the job named in
 * `TEST_JOB`.
 * @module tests/fixtures/redirected-job
 */

await import(new URL('./redirect-fetch.ts', import.meta.url).href);
await import(process.env.TEST_JOB ?? '');
