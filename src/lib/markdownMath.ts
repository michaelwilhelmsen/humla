function isWs(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function fenceMarker(line: string): { char: "`" | "~"; len: number } | null {
  const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
  if (!m) return null;
  const run = m[1];
  if (run[0] === "`" && line.slice(m[0].length).includes("`")) return null;
  return { char: run[0] as "`" | "~", len: run.length };
}

function findInlineClose(src: string, startAfterOpen: number): number {
  let i = startAfterOpen;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n" || ch === "\r") return -1;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") return -1;
    if (ch === "$") {
      if (src[i + 1] === "$") return -1;
      const prev = src[i - 1];
      const next = src[i + 1];
      if (!isWs(prev) && prev !== "\\" && !isDigit(next) && i > startAfterOpen) {
        return i;
      }
      return -1;
    }
    i++;
  }
  return -1;
}

function transformLineSegment(src: string, start: number, end: number): string {
  let out = "";
  let i = start;
  while (i < end) {
    const ch = src[i];
    if (ch === "\\") {
      out += src.slice(i, Math.min(i + 2, end));
      i += 2;
      continue;
    }
    if (ch === "`") {
      let ticks = 1;
      while (i + ticks < end && src[i + ticks] === "`") ticks++;
      const closeIdx = src.indexOf("`".repeat(ticks), i + ticks);
      if (closeIdx !== -1 && closeIdx < end) {
        out += src.slice(i, closeIdx + ticks);
        i = closeIdx + ticks;
      } else {
        out += src.slice(i, i + ticks);
        i += ticks;
      }
      continue;
    }
    if (ch === "$") {
      if (src[i + 1] === "$") {
        const closeDouble = src.indexOf("$$", i + 2);
        if (closeDouble !== -1 && closeDouble < end) {
          out += src.slice(i, closeDouble + 2);
          i = closeDouble + 2;
        } else {
          out += "$$";
          i += 2;
        }
        continue;
      }
      const next = src[i + 1];
      if (next !== undefined && !isWs(next) && next !== "$") {
        const close = findInlineClose(src.slice(0, end), i + 1);
        if (close !== -1) {
          out += `$$${src.slice(i + 1, close)}$$`;
          i = close + 1;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

export function preprocessSingleDollarMath(source: string): string {
  const lines = source.split("\n");
  const out: string[] = [];
  let activeFence: { char: "`" | "~"; len: number } | null = null;
  let inDisplayMath = false;

  for (const line of lines) {
    if (activeFence) {
      out.push(line);
      const closeRe = new RegExp(`^ {0,3}${activeFence.char}{${activeFence.len},}[ \\t\\r]*$`);
      if (closeRe.test(line)) activeFence = null;
      continue;
    }

    const fence = fenceMarker(line);
    if (fence) {
      activeFence = fence;
      out.push(line);
      continue;
    }

    if (/^\s*\$\$\s*$/.test(line)) {
      inDisplayMath = !inDisplayMath;
      out.push(line);
      continue;
    }

    if (inDisplayMath) {
      out.push(line);
      continue;
    }

    out.push(transformLineSegment(line, 0, line.length));
  }

  return out.join("\n");
}
