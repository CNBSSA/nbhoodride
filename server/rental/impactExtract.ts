/** Bounded export-function body slice for WO #11157 impact map (no cross-function regex). */
export function extractExportFunctionBody(source: string, name: string): string {
  const re = new RegExp(`export (?:async )?function ${name}\\s*\\(`);
  const m = re.exec(source);
  if (!m) throw new Error(`export function ${name} not found`);
  const paramOpen = m.index + m[0].length - 1;
  let paren = 0;
  let i = paramOpen;
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === "(") paren++;
    else if (c === ")") {
      paren--;
      if (paren === 0) {
        i++;
        break;
      }
    }
  }
  if (paren !== 0) throw new Error(`unclosed params for ${name}`);

  let angle = 0;
  let retBrace = 0;
  let bodyStart = -1;
  for (; i < source.length; i++) {
    const c = source[i];
    if (c === "<") angle++;
    else if (c === ">") angle = Math.max(0, angle - 1);
    else if (angle === 0 && retBrace === 0 && c === "{") {
      bodyStart = i;
      break;
    } else if (angle === 0 && c === "{") retBrace++;
    else if (angle === 0 && c === "}") retBrace = Math.max(0, retBrace - 1);
  }
  if (bodyStart < 0) throw new Error(`no body brace for ${name}`);

  let depth = 0;
  for (let j = bodyStart; j < source.length; j++) {
    if (source[j] === "{") depth++;
    else if (source[j] === "}") {
      depth--;
      if (depth === 0) return source.slice(m.index, j + 1);
    }
  }
  throw new Error(`unclosed body for ${name}`);
}