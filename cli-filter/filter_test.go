package main

import (
	"strings"
	"testing"
)

// Intent (INA2-48 Piece 6): known noisy commands keep every failure and
// stack trace while passing-test noise is dropped, so a crewmate reads the
// failure without paying tokens for the passes around it.

func joined(lines ...string) string { return strings.Join(lines, "\n") }

func expectFiltered(t *testing.T, fam family, exitCode int, in, want string) {
	t.Helper()
	got := strings.Join(filterLines(strings.Split(in, "\n"), fam, exitCode), "\n")
	if got != want {
		t.Errorf("family %s exit %d\ninput:\n%s\nwant:\n%s\ngot:\n%s", fam, exitCode, in, want, got)
	}
}

func TestVitestKeepsFailureBlockAndDropsPasses(t *testing.T) {
	in := joined(
		" RUN  v3.2.1 /repo",
		" ✓ src/ok.test.ts (3 tests) 12ms",
		" ✓ src/also-ok.test.ts (1 test) 4ms",
		" FAIL  src/cart.test.ts > adds items",
		"AssertionError: expected 3 to be 2",
		"    at src/cart.test.ts:14:29",
		"    at runVitest (node_modules/vitest/dist/run.js:1:10)",
		"",
		" Test Files  1 failed | 2 passed (3)",
		"      Tests  1 failed | 4 passed (5)",
		"   Duration  1.20s",
	)
	want := joined(
		" FAIL  src/cart.test.ts > adds items",
		"AssertionError: expected 3 to be 2",
		"    at src/cart.test.ts:14:29",
		"    at runVitest (node_modules/vitest/dist/run.js:1:10)",
		"",
		" Test Files  1 failed | 2 passed (3)",
		"      Tests  1 failed | 4 passed (5)",
	)
	expectFiltered(t, familyVitest, 1, in, want)
}

func TestVitestStripsANSIInsideFailureLines(t *testing.T) {
	in := joined(
		"\x1b[31m FAIL  src/a.test.ts\x1b[39m",
		"\x1b[1mAssertionError\x1b[22m: nope",
		"    at src/a.test.ts:3:5",
	)
	want := joined(
		" FAIL  src/a.test.ts",
		"AssertionError: nope",
		"    at src/a.test.ts:3:5",
	)
	expectFiltered(t, familyVitest, 1, in, want)
}

func TestVitestAllPassKeepsSummary(t *testing.T) {
	in := joined(
		" RUN  v3.2.1 /repo",
		" ✓ src/ok.test.ts (3 tests) 12ms",
		" Test Files  1 passed (1)",
		"      Tests  3 passed (3)",
		"   Duration  0.80s",
	)
	want := joined(
		" Test Files  1 passed (1)",
		"      Tests  3 passed (3)",
	)
	expectFiltered(t, familyVitest, 0, in, want)
}

func TestCargoKeepsFailuresAndResultDropsPasses(t *testing.T) {
	in := joined(
		"running 3 tests",
		"test cart::adds ... ok",
		"test cart::removes ... FAILED",
		"test cart::totals ... ok",
		"",
		"failures:",
		"",
		"---- cart::removes stdout ----",
		"thread 'cart::removes' panicked at src/cart.rs:22:5:",
		"assertion failed: cart.is_empty()",
		"note: run with `RUST_BACKTRACE=1`",
		"",
		"test result: FAILED. 2 passed; 1 failed; 0 ignored",
	)
	want := joined(
		"test cart::removes ... FAILED",
		"",
		"failures:",
		"",
		"---- cart::removes stdout ----",
		"thread 'cart::removes' panicked at src/cart.rs:22:5:",
		"assertion failed: cart.is_empty()",
		"note: run with `RUST_BACKTRACE=1`",
		"",
		"test result: FAILED. 2 passed; 1 failed; 0 ignored",
	)
	expectFiltered(t, familyCargo, 101, in, want)
}

func TestGoTestAllPassNote(t *testing.T) {
	in := joined(
		"=== RUN   TestAdds",
		"--- PASS: TestAdds (0.00s)",
		"ok  \texample.com/repo/cart\t0.012s",
	)
	expectFiltered(t, familyGoTest, 0, in, "[go test: all packages passed]")
}

func TestGoTestFailureKeepsPanicStack(t *testing.T) {
	in := joined(
		"=== RUN   TestAdds",
		"--- PASS: TestAdds (0.00s)",
		"=== RUN   TestRemoves",
		"--- FAIL: TestRemoves (0.01s)",
		"panic: cart is locked [recovered]",
		"\tpanic: cart is locked",
		"",
		"goroutine 12 [running]:",
		"example.com/repo/cart.(*Cart).Remove(0xc1)",
		"\t/example/repo/cart.go:22 +0x55",
		"FAIL\texample.com/repo/cart\t0.020s",
	)
	want := joined(
		"--- FAIL: TestRemoves (0.01s)",
		"panic: cart is locked [recovered]",
		"\tpanic: cart is locked",
		"",
		"goroutine 12 [running]:",
		"example.com/repo/cart.(*Cart).Remove(0xc1)",
		"\t/example/repo/cart.go:22 +0x55",
		"FAIL\texample.com/repo/cart\t0.020s",
	)
	expectFiltered(t, familyGoTest, 1, in, want)
}

func TestTscKeepsEveryError(t *testing.T) {
	in := joined(
		"src/cart.ts:22:9 - error TS2322: Type 'string' is not assignable to type 'number'.",
		"",
		"22         total: payload.id,",
		"           ~~~~~",
		"src/cart.ts:31:4 - error TS7006: Parameter 'item' implicitly has an 'any' type.",
	)
	expectFiltered(t, familyTsc, 2, in, in)
}

func TestGitDiffOnlyStripsANSI(t *testing.T) {
	in := joined(
		"diff --git a/src/cart.ts b/src/cart.ts",
		"\x1b[36m@@ -1,3 +1,3 @@\x1b[0m",
		" const total = 0;",
		"\x1b[31m-const id = payload.id;\x1b[0m",
		"\x1b[32m+const id = Number(payload.id);\x1b[0m",
		" export { total };",
	)
	want := joined(
		"diff --git a/src/cart.ts b/src/cart.ts",
		"@@ -1,3 +1,3 @@",
		" const total = 0;",
		"-const id = payload.id;",
		"+const id = Number(payload.id);",
		" export { total };",
	)
	expectFiltered(t, familyGitDiff, 0, in, want)
}

func TestAutoUndetectedPassesRawThrough(t *testing.T) {
	raw := "some tool output\nwith \x1b[31mcolor\x1b[0m kept raw\n"
	var out strings.Builder
	if err := run([]string{"--family", "auto"}, strings.NewReader(raw), &out); err != nil {
		t.Fatal(err)
	}
	if out.String() != raw {
		t.Errorf("auto passthrough changed bytes:\nwant %q\ngot  %q", raw, out.String())
	}
}

func TestAutoDetectsVitest(t *testing.T) {
	raw := " ✓ src/ok.test.ts (1 test) 2ms\n FAIL  src/a.test.ts\nAssertionError: nope\n Test Files  1 failed | 1 passed (2)\n"
	var out strings.Builder
	if err := run([]string{"--family", "auto", "--exit-code", "1"}, strings.NewReader(raw), &out); err != nil {
		t.Fatal(err)
	}
	want := " FAIL  src/a.test.ts\nAssertionError: nope\n Test Files  1 failed | 1 passed (2)\n"
	if out.String() != want {
		t.Errorf("auto vitest:\nwant %q\ngot  %q", want, out.String())
	}
}

func TestUnknownArgumentFails(t *testing.T) {
	var out strings.Builder
	if err := run([]string{"--bogus"}, strings.NewReader("x\n"), &out); err == nil {
		t.Error("unknown argument must fail so the caller passes raw output through")
	}
	if out.String() != "" {
		t.Errorf("failed run wrote %q; caller passthrough needs empty stdout", out.String())
	}
}
