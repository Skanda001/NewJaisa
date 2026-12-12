import { tokenizeCodeLines } from "@/lib/services/highlighter.js";
import styles from "./HighlightedCode.module.css";

function getTokenClass(type) {
  switch (type) {
    case "keyword":
      return styles.tokKeyword;
    case "literal":
      return styles.tokLiteral;
    case "string":
      return styles.tokString;
    case "comment":
      return styles.tokComment;
    case "number":
      return styles.tokNumber;
    case "operator":
      return styles.tokOperator;
    case "punctuation":
      return styles.tokPunctuation;
    default:
      return styles.tokPlain;
  }
}

export default function HighlightedCode({ code, language = "javascript" }) {
  const source = typeof code === "string" ? code : "";
  if (!source) {
    return (
      <div className={styles.empty}>No code submitted for this session.</div>
    );
  }

  const lines = tokenizeCodeLines(source, language);

  return (
    <div className={styles.codeFrame} role="region" aria-label="Submitted code">
      {lines.map((lineTokens, lineIdx) => (
        <div key={lineIdx} className={styles.lineRow}>
          <span className={styles.lineNum} aria-hidden="true">
            {lineIdx + 1}
          </span>
          <code className={styles.lineCode}>
            {lineTokens.length === 0 ? (
              "\u00A0"
            ) : (
              lineTokens.map((tok, tokIdx) => (
                <span key={tokIdx} className={getTokenClass(tok.type)}>
                  {tok.value}
                </span>
              ))
            )}
          </code>
        </div>
      ))}
    </div>
  );
}
