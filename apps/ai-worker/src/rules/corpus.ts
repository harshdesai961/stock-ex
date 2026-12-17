import { createHash } from 'node:crypto';
import type { RuleChunkInput } from '@stock-ex/db';
import ts from 'typescript';

// The rules assistant's corpus (spec 9.3, docs/AI_PLAN.md A7): our rules text and the How to Play
// page, split where the text already has ids a citation can show. Nothing else is ever indexed.

const hash = (title: string, content: string) =>
  createHash('sha256').update(`${title}\n${content}`).digest('hex');

const chunk = (
  source: RuleChunkInput['source'],
  id: string,
  title: string,
  content: string,
): RuleChunkInput => ({
  id: `${source}:${id}`,
  source,
  title,
  content,
  contentHash: hash(title, content),
});

const tidy = (lines: readonly string[]) =>
  lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * `docs/rules/rules.md`: one chunk per heading (`## 6. …` → `rules:6`, `### 6.2 …` →
 * `rules:6.2`, the opening text → `rules:intro`), each holding the text up to the next heading.
 * Each row of the rulings table becomes its own chunk (`rules:R11`).
 */
export function splitRules(markdown: string): RuleChunkInput[] {
  const chunks: RuleChunkInput[] = [];
  let current = { id: 'intro', title: 'About these rules', lines: [] as string[] };
  const flush = () => {
    const body = current.lines.filter((l) => !/^\|\s*R\d+\s*\|/.test(l));
    const content = tidy(body);
    if (content) chunks.push(chunk('rules', current.id, current.title, content));
    for (const line of current.lines) {
      const ruling = /^\|\s*(R\d+)\s*\|(.+)\|(.+)\|\s*$/.exec(line);
      if (ruling?.[1] && ruling[2]) {
        chunks.push(chunk('rules', ruling[1], `Ruling ${ruling[1]}`, ruling[2].trim()));
      }
    }
  };
  for (const line of markdown.split(/\r?\n/)) {
    // A numbered heading: "## 6. End of the period" or "### 6.2 Insolvency".
    const heading = /^#{2,3}\s+(\S+)\s+(.+)$/.exec(line);
    const number = heading?.[1]?.replace(/\.$/, '');
    if (heading?.[2] && number && /^\d[\d.]*$/.test(number)) {
      flush();
      current = { id: number, title: `${number} ${heading[2].trim()}`, lines: [] };
    } else if (!/^#\s/.test(line)) {
      current.lines.push(line);
    }
  }
  flush();
  return chunks;
}

function stringAttribute(element: ts.JsxOpeningLikeElement, name: string): string | null {
  for (const prop of element.attributes.properties) {
    if (ts.isJsxAttribute(prop) && prop.name.getText() === name && prop.initializer) {
      if (ts.isStringLiteral(prop.initializer)) return prop.initializer.text;
    }
  }
  return null;
}

/** The literal text inside a JSX subtree: text nodes and string literals in `{…}`. */
function textOf(node: ts.Node, out: string[]): void {
  if (ts.isJsxText(node)) {
    const text = node.text.replace(/\s+/g, ' ').trim();
    if (text) out.push(text);
    return;
  }
  if (ts.isJsxExpression(node) && node.expression && ts.isStringLiteralLike(node.expression)) {
    out.push(node.expression.text);
    return;
  }
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const title = stringAttribute(node, 'title');
    if (title && node.tagName.getText() !== 'Section') out.push(title);
  }
  node.forEachChild((child) => {
    textOf(child, out);
  });
}

/**
 * The How to Play page (`apps/web/app/how-to-play/page.tsx`): one chunk per
 * `<Section id="…" title="…">`, read with the TypeScript parser rather than by rendering the page.
 */
export function splitHowToPlay(source: string): RuleChunkInput[] {
  const file = ts.createSourceFile(
    'page.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const chunks: RuleChunkInput[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'Section') {
      const id = stringAttribute(node.openingElement, 'id');
      const title = stringAttribute(node.openingElement, 'title');
      if (id && title) {
        const parts: string[] = [];
        for (const child of node.children) textOf(child, parts);
        const content = parts
          .join(' ')
          .replace(/\s+([.,;:!?)])/g, '$1')
          .trim();
        if (content) chunks.push(chunk('htp', id, `How to Play: ${title}`, content));
        return;
      }
    }
    node.forEachChild(visit);
  };
  visit(file);
  return chunks;
}
