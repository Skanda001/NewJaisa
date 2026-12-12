"use client";

import { useLayoutEffect, useRef } from "react";
import { MAX_CODE_LENGTH } from "@/lib/services/constants.js";
import styles from "./CodeEditor.module.css";

export default function CodeEditor({
  value,
  onChange,
  disabled = false,
  onPaste,
  onCopy,
  onCut,
  onDrop,
}) {
  const textareaRef = useRef(null);
  const gutterRef = useRef(null);
  const pendingSelectionRef = useRef(null);

  const lineCount = Math.max(1, value.split("\n").length);

  useLayoutEffect(() => {
    const pos = pendingSelectionRef.current;
    if (pos !== null && textareaRef.current) {
      textareaRef.current.setSelectionRange(pos, pos);
      pendingSelectionRef.current = null;
    }
  }, [value]);

  function handleScroll(event) {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = event.currentTarget.scrollTop;
    }
  }

  function handleKeyDown(event) {
    if (disabled || event.key !== "Tab") {
      return;
    }

    event.preventDefault();
    const target = event.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const indent = "  ";
    const next = value.slice(0, start) + indent + value.slice(end);

    if (next.length > MAX_CODE_LENGTH) {
      return;
    }

    pendingSelectionRef.current = start + indent.length;
    onChange(next);
  }

  function handleChange(event) {
    const next = event.target.value;
    onChange(
      next.length > MAX_CODE_LENGTH ? next.slice(0, MAX_CODE_LENGTH) : next
    );
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.toolbar}>
        <label htmlFor="code-editor">JavaScript Solution</label>
        <span>
          {value.length.toLocaleString()} / {MAX_CODE_LENGTH.toLocaleString()}{" "}
          characters
        </span>
      </div>
      <div className={styles.editorArea}>
        <div className={styles.gutter} ref={gutterRef} aria-hidden="true">
          {Array.from({ length: lineCount }, (_, index) => (
            <div key={index + 1} className={styles.lineNum}>
              {index + 1}
            </div>
          ))}
        </div>
        <textarea
          id="code-editor"
          ref={textareaRef}
          className={styles.textarea}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onScroll={handleScroll}
          onPaste={onPaste}
          onCopy={onCopy}
          onCut={onCut}
          onDrop={onDrop}
          disabled={disabled}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label="JavaScript code editor"
        />
      </div>
    </div>
  );
}
