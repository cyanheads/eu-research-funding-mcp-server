/**
 * @fileoverview A process that starts one build job and waits for it, for a test that kills it.
 * Its arguments are the address of the compiled `build-runner.js` and the dataset.
 * @module tests/fixtures/job-parent
 */

const [runnerFile = '', dataset] = process.argv.slice(2);
const { createBuildRunner } = await import(runnerFile);
const log = { error: () => {}, info: () => {}, warning: () => {} };
await createBuildRunner({ log }).run(dataset);
