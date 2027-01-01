// This repository's own lint rules. Turn each one on below the marker in
// bunfig.toml, as `repository/<name>`.

// Whether the expression is `files.root`, also as in `shoot.files.root`.
const isShootRoot = (node) =>
  node?.type === 'MemberExpression' &&
  node.property.name === 'root' &&
  (node.object.name === 'files' || node.object.property?.name === 'files');

// Rejects a path built below a shoot's folder outside src/shared/store.ts.
// `shootFiles` there names them all, and its test checks that nothing of one
// photo lies inside what belongs to another, such as the photos `A` and `A/B`.
const noShootPathOutsideStore = {
  meta: {
    type: 'problem',
    messages: {
      found:
        "Name this path in shootFiles in src/shared/store.ts instead, so that its test checks that photos named like each other's folders don't share it.",
    },
    schema: [],
  },
  create: (context) => ({
    CallExpression: (node) => {
      if (
        node.callee.type === 'MemberExpression' &&
        node.callee.property.name === 'join' &&
        isShootRoot(node.arguments[0])
      ) {
        context.report({ node, messageId: 'found' });
      }
    },
    TemplateLiteral: (node) => {
      for (const expression of node.expressions.filter(isShootRoot)) {
        context.report({ node: expression, messageId: 'found' });
      }
    },
  }),
};

export default {
  meta: { name: 'repository' },
  rules: { 'no-shoot-path-outside-store': noShootPathOutsideStore },
};
