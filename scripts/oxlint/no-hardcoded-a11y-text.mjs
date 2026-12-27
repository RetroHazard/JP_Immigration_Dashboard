// Oxlint JS plugin. Flags string literals in the JSX attributes a reader sees or
// hears, which react/jsx-no-literals can't cover (it checks children only, see
// .oxlintrc.json). Oxlint has no `no-restricted-syntax`, which did this in ESLint.
const TEXT_ATTRIBUTE = /^(aria-label|aria-description|aria-placeholder|aria-roledescription|title|placeholder|alt)$/;

const plugin = {
  meta: { name: 'local' },
  rules: {
    'no-hardcoded-a11y-text': {
      create: (context) => ({
        JSXAttribute(node) {
          if (node.value?.type !== 'Literal' || !TEXT_ATTRIBUTE.test(node.name.name)) return;
          context.report({
            node: node.value,
            message:
              'User-visible text must come from the locale catalogue — use t() from useLocale() instead of a string literal.',
          });
        },
      }),
    },
  },
};

export default plugin;
