const KEYWORDS = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "let",
  "new",
  "of",
  "return",
  "switch",
  "this",
  "throw",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const LITERALS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);

/**
 * Tokenize JavaScript source into lossless { type, value } tokens.
 * Concatenating all token values always reproduces the exact input string.
 */
export function tokenizeJavaScript(source) {
  const text = typeof source === "string" ? source : "";
  const tokens = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    // Whitespace
    if (/\s/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /\s/.test(text[end])) {
        end += 1;
      }
      tokens.push({ type: "whitespace", value: text.slice(i, end) });
      i = end;
      continue;
    }

    // Single-line comment
    if (ch === "/" && next === "/") {
      let end = i + 2;
      while (end < text.length && text[end] !== "\n") {
        end += 1;
      }
      tokens.push({ type: "comment", value: text.slice(i, end) });
      i = end;
      continue;
    }

    // Multi-line comment
    if (ch === "/" && next === "*") {
      let end = i + 2;
      while (
        end < text.length &&
        !(text[end] === "*" && text[end + 1] === "/")
      ) {
        end += 1;
      }
      if (end < text.length) {
        end += 2;
      }
      tokens.push({ type: "comment", value: text.slice(i, end) });
      i = end;
      continue;
    }

    // Strings (single, double, template backtick)
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let end = i + 1;
      while (end < text.length) {
        if (text[end] === "\\") {
          end += 2;
          continue;
        }
        if (text[end] === quote) {
          end += 1;
          break;
        }
        end += 1;
      }
      tokens.push({ type: "string", value: text.slice(i, end) });
      i = end;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[0-9a-fA-FxXoObBn._]/.test(text[end])) {
        end += 1;
      }
      tokens.push({ type: "number", value: text.slice(i, end) });
      i = end;
      continue;
    }

    // Identifiers / keywords / literals
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) {
        end += 1;
      }
      const word = text.slice(i, end);
      let type = "identifier";
      if (KEYWORDS.has(word)) {
        type = "keyword";
      } else if (LITERALS.has(word)) {
        type = "literal";
      }
      tokens.push({ type, value: word });
      i = end;
      continue;
    }

    // Operators and punctuation
    if (/[+\-*/%=&|!<>^~?:]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[+\-*/%=&|!<>^~?:]/.test(text[end])) {
        end += 1;
      }
      tokens.push({ type: "operator", value: text.slice(i, end) });
      i = end;
      continue;
    }

    tokens.push({ type: "punctuation", value: ch });
    i += 1;
  }

  return tokens;
}

/**
 * Split tokenized JavaScript into per-line token arrays for line-numbered rendering.
 * Preserves exact text across lines (normalizing CRLF to LF only if needed? No: preserves exact chars).
 */
export function tokenizeJavaScriptLines(source) {
  const tokens = tokenizeJavaScript(source);
  const lines = [[]];

  for (const token of tokens) {
    if (!token.value.includes("\n")) {
      lines[lines.length - 1].push(token);
      continue;
    }

    const parts = token.value.split("\n");
    for (let idx = 0; idx < parts.length; idx++) {
      if (parts[idx].length > 0) {
        lines[lines.length - 1].push({ type: token.type, value: parts[idx] });
      }
      if (idx < parts.length - 1) {
        lines.push([]);
      }
    }
  }

  return lines;
}
