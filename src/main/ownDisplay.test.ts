import { expect, it } from "vitest";
import { lastWords } from "./ownDisplay";

/**
 * Where Xvfb was installed but would not start, the work said it needs Xvfb
 * (INF-8200); the words now give the line that says why it stopped.
 * Data: Ubuntu 24.04's Xvfb under WSLg's read-only socket folder, the end of
 * its output in INF-8501's journal, and with a library it needs gone, on a
 * hosted Ubuntu 24.04 runner.
 */
it.each([
  {
    stopped: "on a fatal error, after its log's other lines",
    output: [
      "_XSERVTransmkdir: Mode of /tmp/.X11-unix should be set to 1777",
      "_XSERVTransSocketCreateListener: failed to bind listener",
      "_XSERVTransSocketUNIXCreateListener: ...SocketCreateListener() failed",
      "_XSERVTransMakeAllCOTSServerListeners: failed to create listener for unix",
      "(EE) ",
      "Fatal server error:",
      "(EE) Failed to find a socket to listen on(EE) ",
      "",
    ].join("\n"),
    said: "Failed to find a socket to listen on",
  },
  {
    stopped: "before it ran, with no fatal error",
    output:
      "Xvfb: error while loading shared libraries: libXfont2.so.2: cannot open shared object file: No such file or directory\n",
    said: "Xvfb: error while loading shared libraries: libXfont2.so.2: cannot open shared object file: No such file or directory",
  },
  { stopped: "with nothing said", output: "", said: null },
])("the line that says why Xvfb stopped $stopped", ({ output, said }) => {
  expect(lastWords(output)).toBe(said);
});
