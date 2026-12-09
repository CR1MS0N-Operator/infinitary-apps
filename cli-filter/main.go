package main

// infinitary-cli-filter: reads one command's output on stdin and writes the
// filtered output on stdout, for JobManager to substitute before the output
// reaches a model (INA2-48 Piece 6).
//
// Usage: infinitary-cli-filter --family <name> [--exit-code <n>]
// Families: vitest, cargo, gotest, tsc, gitdiff, auto.
//
// Contract with the caller: exit 0 means stdout is the output to show (for
// an unknown or undetected command that is the raw input, byte for byte).
// Any other exit means "show the raw output instead"; JobManager treats a
// missing or failing filter exactly that way, so filtering can never lose
// output. The filter never touches the command's own exit code: JobManager
// passes it in with --exit-code only to choose how conservative to be.
import (
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
)

func main() {
	if err := run(os.Args[1:], os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
}

func run(args []string, stdin io.Reader, stdout io.Writer) error {
	fam := familyAuto
	exitCode := 0
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--family":
			if i+1 >= len(args) {
				return fmt.Errorf("--family needs a value")
			}
			i++
			fam = family(args[i])
		case "--exit-code":
			if i+1 >= len(args) {
				return fmt.Errorf("--exit-code needs a value")
			}
			i++
			code, err := strconv.Atoi(args[i])
			if err != nil {
				return fmt.Errorf("--exit-code %q is not a number", args[i])
			}
			exitCode = code
		default:
			return fmt.Errorf("unknown argument %q", args[i])
		}
	}

	raw, err := io.ReadAll(stdin)
	if err != nil {
		return err
	}

	lines := strings.Split(string(raw), "\n")
	// A trailing newline would leave a final empty element; filtering rejoins
	// with one, so drop it here and remember the input ended with a newline.
	hadTrailingNewline := strings.HasSuffix(string(raw), "\n")
	if hadTrailingNewline && len(lines) > 0 {
		lines = lines[:len(lines)-1]
	}

	resolved := fam
	if resolved == familyAuto {
		resolved = detectFamily(lines)
	}
	switch resolved {
	case familyVitest, familyCargo, familyGoTest, familyTsc, familyGitDiff:
		filtered := filterLines(lines, resolved, exitCode)
		text := strings.Join(filtered, "\n")
		if text != "" && hadTrailingNewline {
			text += "\n"
		}
		_, err := io.WriteString(stdout, text)
		return err
	default:
		// Unknown command: automatic passthrough, byte for byte.
		_, err := stdout.Write(raw)
		return err
	}
}
