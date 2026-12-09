package main

// Semantic filtering for noisy test/build/git output (INA2-48 Piece 6).
//
// The one rule the filter is built around: every failure line in the input
// appears in the output. Passing-test noise may be dropped; an error, an
// assertion, or a stack frame never is. filterLines ends with a self-check
// that enforces the rule against its own result and falls back to the full
// ANSI-stripped input if the check fails, so a filter bug degrades to more
// output, never to a lost failure.

import (
	"regexp"
	"strings"
)

type family string

const (
	familyVitest  family = "vitest"
	familyCargo   family = "cargo"
	familyGoTest  family = "gotest"
	familyTsc     family = "tsc"
	familyGitDiff family = "gitdiff"
	familyAuto    family = "auto"
)

var ansiPattern = regexp.MustCompile("\x1b\\[[0-9;?]*[ -/]*[@-~]|\x1b\\][^\x07\x1b]*(?:\x07|\x1b\\\\)|\x1b[@-_]")

func stripANSI(line string) string {
	return ansiPattern.ReplaceAllString(line, "")
}

var failurePatterns = []*regexp.Regexp{
	regexp.MustCompile(`\bFAIL\b`),
	regexp.MustCompile(`(^|\s)FAILED\b`),
	regexp.MustCompile(`AssertionError`),
	regexp.MustCompile(`panic:`),
	regexp.MustCompile(`error TS\d+`),
	regexp.MustCompile(`error\[`),
	regexp.MustCompile(`^error\b`),
	regexp.MustCompile(`: error:`),
	regexp.MustCompile(`\bError:`),
	regexp.MustCompile(`panicked at `),
}

// isFailureLine states the preservation rule's input side: a line carrying an
// error or a failed assertion in any of the known command families.
func isFailureLine(line string) bool {
	for _, pattern := range failurePatterns {
		if pattern.MatchString(line) {
			return true
		}
	}
	return false
}

var stackPatterns = []*regexp.Regexp{
	// JavaScript frames: "    at name (file.ts:12:34)" or "    at file.ts:12:34".
	regexp.MustCompile(`^\s+at\s+.*:\d+:\d+\)?$`),
	regexp.MustCompile(`^\s+at\s+\S+:\d+`),
	// Go frames ride on a tab: "\tpath/file.go:12 +0x1f".
	regexp.MustCompile(`^\s*\S+\.go:\d+\s`),
	regexp.MustCompile(`^goroutine \d+ \[`),
	// Source locations printed on their own line.
	regexp.MustCompile(`^\s*\S+\.(ts|tsx|js|jsx|mjs|cjs|go|rs):\d+:\d*(:\d+)?\s*$`),
}

func isStackLine(line string) bool {
	for _, pattern := range stackPatterns {
		if pattern.MatchString(line) {
			return true
		}
	}
	return false
}

var summaryPatterns = []*regexp.Regexp{
	regexp.MustCompile(`^Test Files\b`),
	regexp.MustCompile(`^Tests\s+\d`),
	regexp.MustCompile(`^test result:`),
	regexp.MustCompile(`^(ok|FAIL)\s+\t`),
	regexp.MustCompile(`^\d+ (passed|failed)`),
}

func isSummaryLine(line string) bool {
	trimmed := strings.TrimSpace(line)
	for _, pattern := range summaryPatterns {
		if pattern.MatchString(trimmed) {
			return true
		}
	}
	return false
}

func indented(line string) bool {
	return len(line) > 0 && (line[0] == ' ' || line[0] == '\t')
}

// isPassingNoise reports the per-test lines a family prints for tests that
// passed. With a nonzero exit code the filter is conservative and only drops
// these; everything else survives untouched.
func isPassingNoise(fam family, line string) bool {
	trimmed := strings.TrimSpace(line)
	switch fam {
	case familyVitest:
		return strings.HasPrefix(trimmed, "✓") ||
			strings.HasPrefix(trimmed, "✔") ||
			strings.HasPrefix(trimmed, "PASS ") ||
			strings.HasPrefix(trimmed, "PASS\t") ||
			trimmed == "PASS"
	case familyCargo:
		return regexp.MustCompile(`^test \S+ \.\.\. ok$`).MatchString(trimmed)
	case familyGoTest:
		return strings.HasPrefix(trimmed, "--- PASS") ||
			strings.HasPrefix(trimmed, "=== RUN") ||
			strings.HasPrefix(trimmed, "=== PAUSE") ||
			strings.HasPrefix(trimmed, "=== CONT") ||
			(trimmed == "PASS" && !strings.Contains(line, "FAIL"))
	}
	return false
}

// isPackagePassLine is the go test "ok <pkg> <time>" line: dropped on success
// because the exit code already says it, kept under the conservative mode so
// a failing run still shows which packages passed beside the failing one.
func isPackagePassLine(fam family, line string) bool {
	return fam == familyGoTest && regexp.MustCompile(`^ok\s+\t`).MatchString(strings.TrimSpace(line))
}

func isBannerNoise(fam family, line string) bool {
	trimmed := strings.TrimSpace(line)
	switch fam {
	case familyVitest:
		return strings.HasPrefix(trimmed, "RUN  v") ||
			strings.HasPrefix(trimmed, "Start at") ||
			strings.HasPrefix(trimmed, "Duration")
	case familyCargo:
		return regexp.MustCompile(`^running \d+ tests$`).MatchString(trimmed)
	}
	return false
}

// filterLines strips ANSI codes and drops passing noise for a known family.
// Unknown families never reach here: main passes their raw bytes through.
func filterLines(lines []string, fam family, exitCode int) []string {
	stripped := make([]string, len(lines))
	for i, line := range lines {
		stripped[i] = stripANSI(line)
	}
	if fam == familyGitDiff {
		// A diff is the deliverable a reviewer reads; removing color is the
		// only safe cut, so no line is ever dropped.
		return stripped
	}

	conservative := exitCode != 0
	var out []string
	inFailureBlock := false
	previousBlank := true
	for _, line := range stripped {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			inFailureBlock = false
			if !previousBlank {
				out = append(out, "")
				previousBlank = true
			}
			continue
		}
		previousBlank = false

		switch {
		case isFailureLine(line):
			out = append(out, line)
			inFailureBlock = true
		case inFailureBlock && (indented(line) || isStackLine(line)):
			// The detail under a failure: assertion text, expected/actual
			// lines, and the stack frames that follow it.
			out = append(out, line)
		case isStackLine(line):
			out = append(out, line)
		case isPackagePassLine(fam, line) && !conservative:
			inFailureBlock = false
		case isSummaryLine(line):
			out = append(out, line)
			inFailureBlock = false
		case isPassingNoise(fam, line):
			inFailureBlock = false
		case isBannerNoise(fam, line):
			// Banners ("RUN v…", "running N tests") carry no result at any
			// exit code, so they drop even in conservative mode.
			inFailureBlock = false
		default:
			out = append(out, line)
			inFailureBlock = false
		}
	}
	for len(out) > 0 && out[0] == "" {
		out = out[1:]
	}
	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}

	if len(out) == 0 && exitCode == 0 {
		switch fam {
		case familyGoTest:
			out = append(out, "[go test: all packages passed]")
		case familyVitest:
			out = append(out, "[vitest: all tests passed]")
		}
	}

	if !preservesFailures(stripped, out) {
		return stripped
	}
	return out
}

// preservesFailures is the self-check behind the rule: every failure line in
// the input must appear in the output. It compares whole lines from the
// rule's own statement (isFailureLine), never the filter's drop decisions.
func preservesFailures(input, output []string) bool {
	kept := make(map[string]bool, len(output))
	for _, line := range output {
		kept[line] = true
	}
	for _, line := range input {
		if isFailureLine(line) && !kept[line] {
			return false
		}
	}
	return true
}

// detectFamily guesses the family from output markers for --family auto.
// Undetected input is passed through raw by main, unchanged.
func detectFamily(lines []string) family {
	checked := 0
	for _, raw := range lines {
		line := stripANSI(raw)
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		checked++
		if checked > 100 {
			break
		}
		switch {
		case strings.HasPrefix(trimmed, "diff --git "):
			return familyGitDiff
		case strings.HasPrefix(trimmed, "test result:") ||
			regexp.MustCompile(`^running \d+ tests$`).MatchString(trimmed):
			return familyCargo
		case strings.HasPrefix(trimmed, "--- PASS") ||
			strings.HasPrefix(trimmed, "--- FAIL") ||
			regexp.MustCompile(`^(ok|FAIL)\s+\t`).MatchString(trimmed):
			return familyGoTest
		case regexp.MustCompile(`error TS\d+`).MatchString(trimmed):
			return familyTsc
		case strings.HasPrefix(trimmed, "Test Files") ||
			strings.HasPrefix(trimmed, "RUN  v") ||
			strings.HasPrefix(trimmed, "FAIL "):
			return familyVitest
		}
	}
	return ""
}
