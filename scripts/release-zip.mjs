/** The signing job's checked zip, found while that job still builds the disk
 * image (release.yml's `zip` job; docs/alpha.md, "The update check").
 *
 * The signing job uploads its checked zip as an artifact of its own,
 * `release-handoff-<attempt>-zip`, minutes before it finishes the disk image
 * (INF-3193). A job's outputs reach later jobs only once it ends, so the
 * update check, which reads only the zip, would wait for the disk image too.
 * This reads the run instead: the signing job's latest execution names the
 * attempt whose artifact is its own, and the artifact appears once its upload
 * finished, so a zip an earlier attempt left is never taken for this one.
 */
import { splitLevel } from "./ci-job-names.mjs";

/** The signing job's purpose, after its trigger (release.yml's `release` job). */
export const SIGNING_JOB = "Build, sign and notarize (Mac)";

/** The checked zip's artifact name for the signing job's `attempt`. */
export const zipArtifactName = (attempt) => `release-handoff-${attempt}-zip`;

/**
 * Reads run `runId` every `pauseMs` until the signing job's checked zip is
 * listed, and answers its artifact id. It fails once the signing job ended
 * with no zip of its attempt listed, or ended skipped or cancelled.
 */
export async function findSignedZip({
  github,
  repo,
  runId,
  pauseMs = 30_000,
  pause = (ms) => new Promise((done) => setTimeout(done, ms)),
  log = (line) => console.log(line),
}) {
  for (;;) {
    const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
      ...repo,
      run_id: runId,
      filter: "latest",
      per_page: 100,
    });
    const signing = jobs.find((job) => splitLevel(job.name)?.purpose === SIGNING_JOB);
    if (signing) {
      const name = zipArtifactName(signing.run_attempt);
      const artifacts = await github.paginate(github.rest.actions.listWorkflowRunArtifacts, {
        ...repo,
        run_id: runId,
        name,
        per_page: 100,
      });
      const zip = artifacts.find((artifact) => artifact.name === name && !artifact.expired);
      if (zip) {
        log(`The signing job's checked zip is artifact ${zip.id}, ${name}.`);
        return zip.id;
      }
      if (signing.status === "completed")
        throw new Error(`The signing job ended ${signing.conclusion} in attempt ${signing.run_attempt} with no ${name} listed.`);
      log(`The signing job's attempt ${signing.run_attempt} has not listed ${name} yet; reading again in ${pauseMs / 1000}s.`);
    } else log(`This run lists no signing job yet; reading again in ${pauseMs / 1000}s.`);
    await pause(pauseMs);
  }
}
