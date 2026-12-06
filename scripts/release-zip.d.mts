export declare const SIGNING_JOB: string;
export declare function zipArtifactName(attempt: number): string;
/** Waits for the signing job's checked zip in run `runId` and answers its artifact id. */
export declare function findSignedZip(options: {
  github: unknown;
  repo: { owner: string; repo: string };
  runId: number;
  pauseMs?: number;
  pause?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}): Promise<number>;
