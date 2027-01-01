/* global window */
/**
 * Runs in the terminal page (so it can't use anything outside itself) and
 * tracks what each command printed. The shell marks where output starts and
 * ends with an escape sequence that draws nothing; see `RC` in terminal.mjs.
 */
export function watchShell() {
  const { term } = window;
  const shell = { exitCode: null, output: "", marker: null, clearedTo: null };
  window.recorderShell = shell;

  shell.begin = () => {
    shell.marker = term.registerMarker(0);
    shell.clearedTo = null;
    shell.exitCode = null;
  };

  shell.read = () => {
    const buffer = term.buffer.normal;
    const last = buffer.baseY + buffer.cursorY;
    // The marker is gone (-1) if its line was erased or scrolled out.
    const from = shell.clearedTo ?? Math.max(0, shell.marker.line);
    let text = "";
    for (let row = from; row <= last; row += 1) {
      const line = buffer.getLine(row);
      const continues = row < last && buffer.getLine(row + 1).isWrapped;
      if (row > from && !line.isWrapped) text += "\n";
      text += line.translateToString(
        !continues,
        0,
        row === last ? buffer.cursorX : undefined,
      );
    }
    return text.trimEnd();
  };

  term.parser.registerOscHandler(7777, (data) => {
    if (data === "start") {
      shell.begin();
    } else {
      shell.output = shell.read();
      shell.exitCode = Number(data);
    }
    return true;
  });

  // `clear` erases the marker, so note where the emptied screen begins.
  term.parser.registerCsiHandler({ final: "J" }, ([mode]) => {
    const buffer = term.buffer.active;
    if (buffer.type === "normal") {
      if (mode === 2) shell.clearedTo = buffer.baseY;
      if (mode === 3) shell.clearedTo = 0;
    }
    return false;
  });
}
