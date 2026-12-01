// AURA 18 translations tool.
//   node scripts/i18n.mjs wrap <file...>   wrap visible Italian texts with tr('...') (codemod)
//   node scripts/i18n.mjs keys             every tr() key used in client + shared + server
//   node scripts/i18n.mjs missing [en|es]  keys without a translation (JSON list)
//   node scripts/i18n.mjs merge <file.json> add translations {"it": ["en", "es"], ...}
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (...p) => path.join(root, ...p);

// ---------------------------------------------------------------- rules
/** JSX attributes that hold visible text */
const UI_ATTRS = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label', 'description', 'shortDesc', 'hint', 'message', 'tooltip', 'subtitle', 'heading', 'text', 'emptyText', 'confirmText', 'caption', 'aria-description', 'aria-valuetext', 'helper', 'info', 'unitLabel']);
/** Attributes that never hold visible text */
const NO_ATTRS = new Set(['className', 'class', 'style', 'key', 'id', 'href', 'src', 'type', 'name', 'value', 'defaultValue', 'htmlFor', 'role', 'inputMode', 'autoComplete', 'accept', 'rel', 'target', 'method', 'd', 'viewBox', 'fill', 'stroke', 'transform', 'points', 'mode', 'variant', 'color', 'accent', 'icon', 'size', 'lang', 'dir', 'pattern', 'step', 'min', 'max', 'form', 'tabIndex', 'xmlns', 'strokeLinecap', 'strokeLinejoin', 'fontFamily', 'textAnchor', 'dominantBaseline', 'preserveAspectRatio', 'gradientTransform', 'offset', 'stopColor', 'clipPath', 'mask', 'filter', 'download', 'capture', 'enterKeyHint', 'wrap', 'spellCheck', 'autoCapitalize']);
/** Object properties that hold visible text */
const UI_PROPS = new Set(['label', 'title', 'text', 'desc', 'description', 'shortDesc', 'hint', 'message', 'placeholder', 'tooltip', 'help', 'subtitle', 'caption', 'info', 'error', 'warning', 'summary', 'detail', 'note', 'humanSummary', 'tip', 'longLabel', 'shortLabel', 'name', 'heading', 'body', 'explain', 'explanation', 'action', 'reason', 'unitLabel']);
/** Calls whose text argument is shown to the user */
const UI_CALL = /^(alert|confirm|prompt|set\w*(Message|Msg|Error|Status|Text|Info|Hint|Notice|Toast|Label|Title|Note|Feedback|Warning|Banner)|toast|notify|showToast|flash)$/;
/** Calls whose LAST argument is the description shown in "Annulla: ..." */
const UNDO_LABEL_CALL = /^(set|setParam|setStripParam|setBusParam|onSet|onParam|onChange|update|change|apply|commit)\w*$/;
/** Technical tokens that need no translation */
const TECH = /^[A-Z0-9 .:+\-/%×·#()&<>=°,]+$|^(dB|Hz|kHz|ms|dBFS|BPM|EQ|FX|USB|OSC|LR|IEM|PDF|WAV|MP3|AI|IA|OK|Wi-?Fi|Ethernet|XR18|X AIR|AURA 18|Solo|Mute|Gate|Comp|Pan|Gain|Phantom|Low Cut|Hi Cut)$/;

function isUiText(s) {
  const x = s.replace(/\s+/g, ' ').trim();
  if (!/[A-Za-zÀ-ÿ]{2,}/.test(x)) return false;
  if (TECH.test(x)) return false;
  if (/^(https?:|\/|#|\.|data:|ws:|mailto:)/.test(x)) return false;
  if (/^[a-z0-9_.\-:/#?=&%[\]]+$/.test(x)) return false; // ids, keys, css classes, paths
  if (/^[a-z]+(-[a-z0-9]+)+( [a-z]+(-[a-z0-9[\]/.:%]+)+)*$/.test(x)) return false; // "bg-red-500 text-white"
  if (/^[\w.$]+\(.*\)$/.test(x)) return false; // css functions, code
  return true;
}

const decodeEntities = (s) =>
  s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

function attrName(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isJsxAttribute(n)) return n.name.getText();
    if (ts.isJsxExpression(n) && n.parent && !ts.isJsxAttribute(n.parent)) return null;
    if (ts.isCallExpression(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) return null;
  }
  return null;
}

/** Where a string/template sits decides whether it is visible text */
function isUiPosition(node) {
  const p = node.parent;
  if (!p) return false;
  // comparisons, switch cases, keys, imports, types: data, not text
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword, ts.SyntaxKind.PlusToken].includes(p.operatorToken.kind)) return false;
  if (ts.isCaseClause(p) || ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isElementAccessExpression(p) || ts.isComputedPropertyName(p)) return false;
  if (ts.isPropertyAssignment(p) && p.name === node) return false;
  if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && /^(log|warn|error|info|debug)$/.test(p.expression.name.text) && /console/.test(p.expression.expression.getText())) return false;

  const attr = attrName(node);
  if (attr) return !NO_ATTRS.has(attr) && (UI_ATTRS.has(attr) || climbsToJsxValue(node));
  if (ts.isPropertyAssignment(p) && UI_PROPS.has(p.name.getText().replace(/['"]/g, ''))) return true;
  if (ts.isCallExpression(p) && p.arguments.includes(node)) {
    const callee = p.expression.getText().split('.').pop();
    if (UI_CALL.test(callee)) return true;
    if (ts.isNewExpression(p)) return false;
  }
  if (ts.isNewExpression(p) && p.expression.getText() === 'Error') return true;
  // Undo description: set('name', value, 'Rinomina canale')
  if (ts.isCallExpression(p) && p.arguments.length >= 3 && p.arguments[p.arguments.length - 1] === node && UNDO_LABEL_CALL.test(p.expression.getText().split('.').pop())) return true;
  // ['eq', 'Compressore']: id + label pairs
  if (ts.isArrayLiteralExpression(p) && p.elements.length === 2 && p.elements[1] === node && ts.isStringLiteral(p.elements[0]) && /^[\w.-]+$/.test(p.elements[0].text)) return true;
  // cond ? 'A' : 'B' / x ?? 'A' anywhere the whole expression is visible text
  if (ts.isParenthesizedExpression(p) || (ts.isConditionalExpression(p) && p.condition !== node) || (ts.isBinaryExpression(p) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind) && p.right === node)) return isUiPosition(p);
  return climbsToJsxValue(node);
}

/** "{cond ? 'Testo' : 'Altro'}" and "{x ?? 'Testo'}" inside JSX children or UI attributes */
function climbsToJsxValue(node) {
  let n = node;
  for (;;) {
    const p = n.parent;
    if (!p) return false;
    if (ts.isJsxExpression(p)) {
      if (ts.isJsxAttribute(p.parent)) {
        const a = p.parent.name.getText();
        return !NO_ATTRS.has(a);
      }
      return true; // child of an element
    }
    if (ts.isConditionalExpression(p) && p.condition !== n) { n = p; continue; }
    if (ts.isParenthesizedExpression(p)) { n = p; continue; }
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(p.operatorToken.kind) && p.right === n) { n = p; continue; }
    if (ts.isTemplateSpan(p) || ts.isTemplateExpression(p)) { n = p; continue; }
    return false;
  }
}

const q = (s) => JSON.stringify(s);

// ---------------------------------------------------------------- wrap
function wrapFile(file) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const keys = [];

  const visit = (node) => {
    // already translated
    if (ts.isCallExpression(node) && node.expression.getText() === 'tr') return;

    if (ts.isJsxText(node)) {
      const raw = node.getFullText();
      const text = decodeEntities(raw).replace(/\s+/g, ' ').trim();
      if (text && isUiText(text)) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        // JsxText starts at the first non-trivia char: replace the whole raw text, keeping its spacing
        edits.push([node.getFullStart(), node.getEnd(), `${lead}{tr(${q(text)})}${trail}`]);
        keys.push(text);
      }
      return;
    }

    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && isUiText(node.text) && isUiPosition(node)) {
      const text = node.text;
      const inAttr = ts.isJsxAttribute(node.parent);
      edits.push([node.getStart(), node.getEnd(), inAttr ? `{tr(${q(text)})}` : `tr(${q(text)})`]);
      keys.push(text);
      return;
    }

    if (ts.isTemplateExpression(node) && isUiPosition(node)) {
      const literal = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ');
      const simple = node.templateSpans.every((s) => !ts.isTemplateExpression(s.expression) && !/[<>]/.test(s.expression.getText().replace(/=>/g, '')));
      if (isUiText(literal) && simple) {
        let template = node.head.text;
        const params = [];
        const used = new Set();
        node.templateSpans.forEach((span, i) => {
          const expr = span.expression.getText();
          let name = /^[\w.?!]+$/.test(expr) ? expr.split('.').pop().replace(/[?!]/g, '') : `v${i}`;
          if (!/^[A-Za-z_]\w*$/.test(name) || used.has(name)) name = `v${i}`;
          used.add(name);
          template += `{${name}}${span.literal.text}`;
          params.push(name === expr ? name : `${name}: ${expr}`);
        });
        edits.push([node.getStart(), node.getEnd(), `tr(${q(template)}, { ${params.join(', ')} })`]);
        keys.push(template);
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (!edits.length) return { file, count: 0, keys };

  edits.sort((a, b) => b[0] - a[0]);
  let out = src;
  for (const [s, e, txt] of edits) out = out.slice(0, s) + txt + out.slice(e);

  // import { tr } from '@aura18/shared'
  if (!/import\s*\{[^}]*\btr\b[^}]*\}\s*from\s*'@aura18\/shared'/.test(out)) {
    const m = out.match(/import\s*(type\s*)?\{([^}]*)\}\s*from\s*'@aura18\/shared';/);
    if (m && !m[1]) out = out.replace(m[0], `import {${m[2].replace(/[\s,]*$/, '')}, tr } from '@aura18/shared';`);
    else {
      const lastImport = [...out.matchAll(/^import [^;]+;\s*$/gm)].pop();
      const at = lastImport ? lastImport.index + lastImport[0].length : 0;
      out = out.slice(0, at) + `\nimport { tr } from '@aura18/shared';` + out.slice(at);
    }
  }
  fs.writeFileSync(file, out);
  return { file, count: edits.length, keys };
}

// ---------------------------------------------------------------- keys
function sourceFiles() {
  const list = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'dist', 'i18n'].includes(e.name)) walk(p); }
      else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.ts$|\.d\.ts$/.test(e.name)) list.push(p);
    }
  };
  for (const d of ['client/src', 'shared/src', 'server/src']) walk(rel(d));
  return list;
}

/** Every first argument of tr(...) / tx(...) that is a plain string */
export function usedKeys() {
  const keys = new Map();
  for (const file of sourceFiles()) {
    const src = fs.readFileSync(file, 'utf8');
    if (!/\b(tr|tx|tk)\(/.test(src)) continue;
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n) => {
      if (ts.isCallExpression(n) && /^(tr|tx|tk)$/.test(n.expression.getText()) && n.arguments[0] && (ts.isStringLiteral(n.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(n.arguments[0]))) {
        const k = n.arguments[0].text;
        if (!keys.has(k)) keys.set(k, path.relative(root, file));
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return keys;
}

function readDict(lang) {
  const file = rel('shared', 'src', 'i18n', `${lang}.ts`);
  const src = fs.readFileSync(file, 'utf8');
  const body = src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1);
  return { file, src, dict: body.trim() === '{}' ? {} : JSON.parse(body) };
}

function writeDict(lang, dict, header) {
  const file = rel('shared', 'src', 'i18n', `${lang}.ts`);
  const sorted = Object.fromEntries(Object.entries(dict).sort(([a], [b]) => a.localeCompare(b, 'it')));
  fs.writeFileSync(file, `${header}\nconst ${lang}: Record<string, string> = ${JSON.stringify(sorted, null, 2)};\n\nexport default ${lang};\n`);
}

// ---------------------------------------------------------------- cli
const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'wrap') {
  let total = 0;
  for (const f of args) {
    const r = wrapFile(path.resolve(f));
    total += r.count;
    console.log(`${String(r.count).padStart(4)}  ${path.relative(root, r.file)}`);
  }
  console.log(`testi avvolti: ${total}`);
} else if (cmd === 'keys') {
  for (const [k, f] of usedKeys()) console.log(`${f}\t${k}`);
} else if (cmd === 'missing') {
  const langs = args.length ? args : ['en', 'es'];
  const used = usedKeys();
  const out = {};
  for (const [k, f] of used) {
    const miss = langs.filter((l) => !(k in readDict(l).dict));
    if (miss.length) (out[f] ??= []).push(k);
  }
  console.log(JSON.stringify(out, null, 1));
  console.error(`mancanti: ${Object.values(out).flat().length} su ${used.size}`);
} else if (cmd === 'merge') {
  const add = JSON.parse(fs.readFileSync(args[0], 'utf8'));
  const headers = {
    en: '/** English. Key: the Italian text used in the code. */',
    es: '/** Español. Clave: el texto italiano usado en el código. */',
  };
  for (const [i, lang] of ['en', 'es'].entries()) {
    const { dict } = readDict(lang);
    for (const [k, v] of Object.entries(add)) if (Array.isArray(v) && v[i]) dict[k] = v[i];
    writeDict(lang, dict, headers[lang]);
  }
  console.log(`aggiunte ${Object.keys(add).length} voci`);
} else if (cmd === 'todo') {
  // Numbered list of the keys still missing in en or es: translations are written by number
  const { dict: en } = readDict('en');
  const { dict: es } = readDict('es');
  const todo = [...usedKeys()].filter(([k]) => !(k in en) || !(k in es));
  fs.writeFileSync(args[0], JSON.stringify(todo.map(([k, f]) => ({ k, f })), null, 0));
  for (const [i, [k, f]] of todo.entries()) console.log(`${i + 1}\t${path.basename(f)}\t${JSON.stringify(k).slice(1, -1)}`);
  console.error(`da tradurre: ${todo.length}`);
} else if (cmd === 'apply') {
  // apply <todo.json> <translations.tsv>: lines "N<TAB>English<TAB>Español" (\n allowed as \\n)
  const todo = JSON.parse(fs.readFileSync(args[0], 'utf8'));
  const headers = {
    en: '/** English. Key: the Italian text used in the code. */',
    es: '/** Español. Clave: el texto italiano usado en el código. */',
  };
  const dicts = { en: readDict('en').dict, es: readDict('es').dict };
  let n = 0;
  const problems = [];
  for (const line of fs.readFileSync(args[1], 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [num, en, es] = line.split('\t');
    const item = todo[Number(num) - 1];
    if (!item || en === undefined || es === undefined) { problems.push(line.slice(0, 60)); continue; }
    // same spaces around as the Italian (fragments like ' (consigliato)' rely on them)
    const lead = item.k.match(/^\s*/)[0];
    const trail = item.k.match(/\s*$/)[0];
    const fix = (s) => lead + s.replace(/\\n/g, '\n').trim() + trail;
    // the {placeholders} must survive the translation
    const ph = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    if (ph(item.k) !== ph(fix(en)) || ph(item.k) !== ph(fix(es))) problems.push(`#${num} segnaposto diversi: ${item.k}`);
    dicts.en[item.k] = fix(en);
    dicts.es[item.k] = fix(es);
    n++;
  }
  writeDict('en', dicts.en, headers.en);
  writeDict('es', dicts.es, headers.es);
  console.log(`tradotte: ${n}`);
  if (problems.length) console.log(`problemi:\n${problems.join('\n')}`);
} else {
  console.log('uso: wrap <file...> | keys | missing [en|es] | merge <file.json> | todo <out.json> | apply <todo.json> <tsv>');
}
