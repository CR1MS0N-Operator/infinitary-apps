package main

import (
	"math/rand"
	"strings"
	"testing"
)

// The rule, stated apart from the filter's own drop decisions: in output from
// a known test/build command, every line carrying a failure marker (FAIL,
// Error:, AssertionError, panic:, error TS, cargo's error[) appears in the
// filtered output, with ANSI codes removed. Noise lines may be dropped.
//
// Method property: no prover reads this Go code and the input space (any
// sequence of lines) is unbounded, so neither a proof nor a bounded check
// applies; this seeded loop varies the line kinds, their order, counts and
// ANSI wrapping over 2,000 generated outputs per family.
func ruleFailureLine(line string) bool {
	for _, marker := range []string{"FAIL", "Error:", "AssertionError", "panic:", "error TS", "error["} {
		if strings.Contains(line, marker) {
			return true
		}
	}
	return false
}

var generatedKinds = []string{
	"✓ src/ok.test.ts (2 tests) 3ms",
	"test cart::adds ... ok",
	"--- PASS: TestAdds (0.00s)",
	"=== RUN   TestAdds",
	"ok  \texample.com/repo/cart\t0.012s",
	"running 4 tests",
	" FAIL  src/cart.test.ts > adds items",
	"AssertionError: expected 3 to be 2",
	"Error: cart is locked",
	"panic: cart is locked",
	"test cart::removes ... FAILED",
	"src/cart.ts:22:9 - error TS2322: bad type",
	"error[E0308]: mismatched types",
	"    at src/cart.test.ts:14:29",
	"\t/example/repo/cart.go:22 +0x55",
	"goroutine 12 [running]:",
	"expected: 2",
	"actual:   3",
	" Test Files  1 failed | 2 passed (3)",
	"test result: FAILED. 2 passed; 1 failed",
	"FAIL\texample.com/repo/cart\t0.020s",
	"a plain line of build output",
	"",
}

func TestFilterNeverDropsAFailureLine(t *testing.T) {
	families := []family{familyVitest, familyCargo, familyGoTest, familyTsc}
	for _, fam := range families {
		rng := rand.New(rand.NewSource(42))
		for caseNum := 0; caseNum < 2000; caseNum++ {
			count := rng.Intn(24)
			lines := make([]string, count)
			exitCode := rng.Intn(2)
			for i := range lines {
				line := generatedKinds[rng.Intn(len(generatedKinds))]
				if rng.Intn(4) == 0 && line != "" {
					line = "\x1b[31m" + line + "\x1b[0m"
				}
				lines[i] = line
			}
			filtered := filterLines(lines, fam, exitCode)
			kept := make(map[string]bool, len(filtered))
			for _, line := range filtered {
				kept[line] = true
			}
			for _, line := range lines {
				stripped := stripANSI(line)
				if ruleFailureLine(stripped) && !kept[stripped] {
					t.Fatalf("family %s case %d exit %d dropped failure line %q\ninput:\n%s\noutput:\n%s",
						fam, caseNum, exitCode, stripped,
						strings.Join(lines, "\n"), strings.Join(filtered, "\n"))
				}
			}
		}
	}
}
