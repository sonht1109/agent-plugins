const printsText = (name) => /^(printf|echo)$/.test(name?.split("/").pop());
const quotedWord = /^['"]/;
const unquote = (word) => /^['"]/.test(word) ? word.slice(1, -1) : word;
const inlineCode = (word) => word.startsWith('"')
  ? unquote(word).replace(/\\(["\\])/g, "$1")
  : unquote(word);

// Only recognize a quoted inline program after flags that take no argument.
// Even a later -f can turn the first positional argument into a file name.
function jqFilterIndex(words) {
  if (!/^(?:[\w./-]*\/)?jq$/.test(words[0])) return -1;
  let i = 1;
  while (/^-[cnersRCMS]+$/.test(words[i])) i++;
  if (!quotedWord.test(words[i]) || /^-|\b(import|include|module)\b/.test(unquote(words[i]))) {
    return -1;
  }
  for (const word of words.slice(i + 1)) {
    if (/^(?:\d*[<>]|>>)$/.test(word)) continue;
    if (!/^[\w.~/][\w.~/+-]*$/.test(unquote(word))) return -1;
  }
  return i;
}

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
  if (piped && !readsText(next)) return words;
  const filter = jqFilterIndex(words);
  if (filter >= 0) {
    // Keep literal strings that could contain paths or shell commands.
    const literals = inlineCode(words[filter]).match(/"(?:[^"\\]|\\.)*"/g);
    return words.with(filter, literals?.join(" ") ?? "");
  }
  if (!printsText(words[0])) return words;
  // Keep every word from the first redirection, including quoted targets.
  const redirect = words.findIndex((word) => !quotedWord.test(word) && /[<>]/.test(word));
  return words.filter((word, i) => (redirect >= 0 && i >= redirect) || !quotedWord.test(word));
}

// Only refine the path checks when we can identify the shell words. Keep
// quotes so an operator in code can be distinguished from a path argument.
export function shellCommands(cmd) {
  const fallback = [{ text: cmd, words: [] }];
  const update = tempFileUpdate(cmd);
  if (update) return update;
  // Paths can be passed between commands via expansions or xargs.
  if (/\$[\w({]|`|<<|\\\n|\bxargs\b/.test(cmd)) return fallback;

  const commands = splitCommands(cmd);
  if (!commands) return fallback;
  return commands.map((command, i) => {
    const words = checkedWords(command, commands[i + 1]);
    return { text: words.join(" "), words };
  });
}

function splitCommands(cmd, andOnly = false) {
  const commands = [];
  let words = [];
  // A quoted argument can contain literal apostrophes written as '\'' or '"'"'.
  const literal = /(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\'|[\w.-])+(?=$|[\s;&|])/y;
  const part = /[ \t\r]+|[;&|\n]+|'[^']*'|"(?:[^"\\]|\\.)*"|[^\s;&|'"\\]+/y;
  for (let i = 0; i < cmd.length;) {
    const print = quotedWord.test(cmd[i]) && printsText(words[0]);
    literal.lastIndex = part.lastIndex = i;
    const match = (print && literal.exec(cmd)) || part.exec(cmd);
    if (!match) return null;
    const word = match[0];
    const adjacent = i > 0 && !/[\s;&|]/.test(cmd[i - 1]);
    i += word.length;
    if (/^[;&|\n]/.test(word)) {
      if (andOnly && word !== "&&") return null;
      if (words.length) commands.push({ words, piped: word.startsWith("|") });
      words = [];
    } else if (!/^\s/.test(word)) {
      // Joined quoted/unquoted words and directory changes need the
      // conservative whole-command check.
      if (adjacent || /^(cd|pushd|popd)$/.test(unquote(word))) return null;
      words.push(word);
    }
  }
  if (words.length) commands.push({ words });
  return commands;
}

// A successful mktemp creates a new file in the literal cd directory. Only
// follow that binding through a simple && chain with no other substitutions,
// assignments or consumers. Keep the template and destination as checked paths.
function tempFileUpdate(cmd) {
  const prefix = /^\s*cd[ \t]+(\/[\w./-]*)[ \t]+&&\s+([a-z]\w*)=\$\(mktemp[ \t]+([\w.][\w.-]*X{3,})\)[ \t]+&&\s+/.exec(cmd);
  if (!prefix) return null;
  const [start, cwd, name, template] = prefix;
  const tail = cmd.slice(start.length);
  if (/`|\\\n|<</.test(tail)) return null;
  const commands = splitCommands(tail.trimEnd(), true);
  if (!commands) return null;
  const isTemp = (word) => word === `$${name}` || word === `"$${name}"`;
  const isFile = (word) => /^(?!\.{1,2}$)[\w.][\w.-]*$/.test(unquote(word));
  const parts = [
    { text: `cd ${cwd}`, words: ["cd", cwd] },
    { text: `mktemp ${template}`, words: ["mktemp", template], cwd },
  ];
  let moved = false;
  for (const { words } of commands) {
    const [tool, arg, target] = words;
    if (tool === "mv" || tool === "chmod") {
      if (moved || words.length !== 3) return null;
      if (tool === "mv") {
        if (!isTemp(arg) || !isFile(target)) return null;
        moved = true;
      } else if (!/^[0-7]{3,4}$/.test(arg) || !isTemp(target)) {
        return null;
      }
    } else {
      const redirect = !moved && words.at(-2) === ">" && isTemp(words.at(-1));
      const args = redirect ? words.slice(0, -2) : words;
      const filter = jqFilterIndex(args);
      if (filter < 0 || args.length !== filter + 2) return null;
      if (!isFile(args.at(-1)) || args[filter].includes("$")) return null;
    }
    const resolved = words.map((word) => isTemp(word) ? template : word);
    const paths = checkedWords({ words: resolved });
    parts.push({ text: paths.join(" "), words: paths, cwd });
  }
  return moved ? parts : null;
}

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
  const code = inlineCode(quoted);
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
