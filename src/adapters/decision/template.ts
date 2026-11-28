// Tiny template + path helpers for decision specs.
export type TemplateVars = Record<string, unknown>;

function interpolate(s: string, vars: TemplateVars): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars && vars[k] != null ? String(vars[k]) : m));
}

/** Render a body template: whole-string `$name` -> typed value; `{name}` inside other strings -> text. */
export function renderTemplate(node: unknown, vars: TemplateVars): unknown {
  if (typeof node === "string") {
    if (/^\$\w+$/.test(node)) {
      const k = node.slice(1);
      if (k in vars) return vars[k];
    }
    return interpolate(node, vars);
  }
  if (Array.isArray(node)) return node.map((n) => renderTemplate(n, vars));
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      const key = /^\$\w+$/.test(k) && k.slice(1) in vars ? String(vars[k.slice(1)]) : k;
      out[key] = renderTemplate(v, vars);
    }
    return out;
  }
  return node;
}

/** Read a value by path: `a.b`, `{questionId}` interpolation, and `arr[key=value]` array selectors. */
export function getPath(root: unknown, path: string, vars: TemplateVars = {}): unknown {
  let cur: unknown = root;
  for (const token of interpolate(path, vars).split(".")) {
    const m = /^([^[\]]*)(?:\[([^=\]]+)=([^\]]*)\])?$/.exec(token);
    if (!m) return undefined;
    const [, field, selKey, selVal] = m;
    if (field) {
      if (cur === null || typeof cur !== "object") return undefined;
      cur = (cur as Record<string, unknown>)[field];
    }
    if (selKey !== undefined) {
      if (!Array.isArray(cur)) return undefined;
      cur = cur.find((x) => x && typeof x === "object" && String((x as Record<string, unknown>)[selKey]) === selVal);
    }
    if (cur === undefined) return undefined;
  }
  return cur;
}
