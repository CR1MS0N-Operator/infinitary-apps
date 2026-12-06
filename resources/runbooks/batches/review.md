# A held batch's fix under review

When the change under review repairs a held batch and carries a live validation record, the batch's own check run with the fix is its delivery check, never its proof.
A check only that run can prove is not omitted coverage: leave it out of omitted.
A scenario that waits on that run is a finding, auto-fix: the builder records its scenarios again without it, saying why, and names that check in its report instead.
