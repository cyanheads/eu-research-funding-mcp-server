/**
 * @fileoverview Loaded into a build job before its own code: sends every request to the source server
 * of the test in place of the host it names, with the job's process ID and OpenAIRE credentials.
 * Without such a server on this machine nothing is sent.
 * @module tests/fixtures/redirect-fetch
 */

const send = globalThis.fetch;

async function redirected(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const source = process.env.TEST_SOURCE;
  if (!source?.startsWith('http://127.0.0.1:')) throw new Error('There is no server to ask.');
  const { host, pathname } = new URL(input instanceof Request ? input.url : input);
  const { OPENAIRE_CLIENT_ID, OPENAIRE_CLIENT_SECRET } = process.env;
  const headers = new Headers(init?.headers);
  headers.set('x-job-pid', String(process.pid));
  headers.set(
    'x-job-credentials',
    JSON.stringify([OPENAIRE_CLIENT_ID ?? null, OPENAIRE_CLIENT_SECRET ?? null]),
  );
  return send(`${source}/${host}${pathname}`, { ...init, headers });
}

globalThis.fetch = Object.assign(redirected, { preconnect: () => {} });
