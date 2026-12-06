# Waiting-line practice status in the Batches panel

`batchesViewSchema` (`src/shared/batches.ts`) adds optional `practiceOnHeld` on each repository and optional `practice` and `practiceAheadKey` on each waiting change in `line`, so the Batches panel can show which waiting changes fit, which are rebuilding for the next batch, and when practice ran on a verified held-batch snapshot.
An older view ignores these optional fields, and an older home omits them so the panel renders its existing waiting copy.
