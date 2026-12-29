const printsText = (name) => /^(printf|echo)$/.test(name?.split("/").pop());
const quotedWord = /^['"]/;

// A pipeline can feed printed text to a shell or supply a list of paths.
// Only discard it for a known data consumer at the end of the pipeline.
function readsText(next) {
  if (!next || next.piped) return false;
  const name = next.words[0].split("/").pop();
  if (/^(cat|tee|grep|rg)$/.test(name)) return true;
  // ssh without a remote command can run stdin as a shell script.
  return name === "ssh" && /\s--filename(?:=|\s+)-(?=[\s'"]|$)/.test(next.words.join(" "));
}

function checkedWords(command, next) {
  const { words, piped } = command;
  if (!printsText(words[0]) || (piped && !readsText(next))) return words;
  // Keep every word from the first redirection, including quoted targets.
  const redirect = words.findIndex((word) => !quotedWord.test(word) && /[<>]/.test(word));
  return words.filter((word, i) => (redirect >= 0 && i >= redirect) || !quotedWord.test(word));
}

// Only refine the path checks when we can identify the shell words. Keep
// quotes so an operator in code can be distinguished from a path argument.
export function shellCommands(cmd) {
  const fallback = [{ text: cmd, words: [] }];
  // Paths can be passed between commands via expansions or xargs.
  if (/\$[\w({]|`|<<|\\\n|\bxargs\b/.test(cmd)) return fallback;

  const commands = [];
  let words = [];
  // A quoted argument can contain literal apostrophes written as '\'' or '"'"'.
  const literal = /(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\'|[\w.-])+(?=$|[\s;&|])/y;
  const part = /[ \t\r]+|[;&|\n]+|'[^']*'|"(?:[^"\\]|\\.)*"|[^\s;&|'"\\]+/y;
  for (let i = 0; i < cmd.length;) {
    const print = quotedWord.test(cmd[i]) && printsText(words[0]);
    literal.lastIndex = part.lastIndex = i;
    const match = (print && literal.exec(cmd)) || part.exec(cmd);
    if (!match) return fallback;
    const word = match[0];
    const adjacent = i > 0 && !/[\s;&|]/.test(cmd[i - 1]);
    i += word.length;
    if (/^[;&|\n]/.test(word)) {
      if (words.length) commands.push({ words, piped: word.startsWith("|") });
      words = [];
    } else if (!/^\s/.test(word)) {
      // Joined quoted/unquoted words and directory changes need the
      // conservative whole-command check.
      if (adjacent || /^(cd|pushd|popd)$/.test(unquote(word))) return fallback;
      words.push(word);
    }
  }
  if (words.length) commands.push({ words });
  return commands.map((command, i) => {
    const checked = checkedWords(command, commands[i + 1]);
    return { text: checked.join(" "), words: checked };
  });
}

const unquote = (word) => /^['"]/.test(word) ? word.slice(1, -1) : word;

/**
 * Drop only spaced division operators in a quoted interpreter argument.
 * Keep string literals, including shell commands embedded in the program.
 */
export function pathText({ text, words }) {
  const interpreter = words[0]?.split("/").pop();
  if (!/^(python[0-9.]*|node|deno|bun|perl|ruby|php|lua)$/.test(interpreter)) return text;
  const index = words.findIndex((word) => /^(-c|-e|--eval)$/.test(word)) + 1;
  if (!index || !/^['"]/.test(words[index])) return text;
  const quoted = words[index];
  const code = quoted.startsWith('"')
    ? unquote(quoted).replace(/\\(["\\])/g, "$1")
    : unquote(quoted);
  const cleaned = code.replace(
    /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|(?<=\s)\/\/?(?=\s)/g,
    (part) => part.startsWith("/") ? " " : part,
  );
  return words.with(index, quoted[0] + cleaned + quoted[0]).join(" ");
}

/** Input paths for simple searches and copies. null keeps the broad scan. */
export function readOperands(words) {
  const [name, ...args] = words.map(unquote);
  const command = name?.split("/").pop();
  if (!["rg", "grep", "cp"].includes(command)) return null;
  const paths = [];
  let positionalPattern = command !== "cp";
  let options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (options && arg === "--") {
      options = false;
    } else if (options && arg.startsWith("-")) {
      if (command === "cp") {
        if (!/^-[aRrpfivnLHP]+$/.test(arg)) return null;
      } else if (/^(-e|--regexp|-f|--file)$/.test(arg)) {
        positionalPattern = false;
        i++;
      } else if (command === "rg" && arg === "--files") {
        positionalPattern = false;
      } else if (command === "rg" && /^(-g|--glob|--iglob|-t|--type)$/.test(arg)) {
        i++;
      } else if (!/^(-[nrRiIlHFwvhcs]+|--hidden|--no-ignore|--line-number|--recursive)$/.test(arg)) {
        // An unknown option could consume a path or supply the pattern.
        return null;
      }
    } else {
      paths.push(arg);
    }
  }
  if (positionalPattern) paths.shift();
  if (paths.some((arg) => /[<>$*?[\]{}\\]/.test(arg))) return null;
  if (command === "cp") return paths.length >= 2 ? paths.slice(0, -1) : null;
  return paths.length ? paths : ["."];
}
