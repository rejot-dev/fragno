/**
 * @import { Rule } from 'eslint'
 */

// A numeric margin, padding, gap, or space-between utility, with any variants in front of it:
// `p-4`, `sm:-mt-2.5`, `group-hover:gap-x-3`. Zero is allowed; it is not a space.
const NUMERIC_SPACING_CLASS =
  /(?:^|[\s"'`{(])((?:[^\s"'`:{}()]+:)*-?(?:space-[xy]|gap-[xy]|gap|m[xytblrse]?|p[xytblrse]?)-(\d+(?:\.\d+)?))(?=$|[\s"'`})\];!])/g;

/**
 * @param {string} text
 * @returns {string[]}
 */
function numericSpacingClasses(text) {
  /** @type {string[]} */
  const found = [];
  for (const match of text.matchAll(NUMERIC_SPACING_CLASS)) {
    if (Number(match[2]) !== 0) {
      found.push(match[1]);
    }
  }
  return found;
}

/** @type {Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require the design system's spacing scale and layout tokens instead of numeric Tailwind spacing utilities.",
    },
    messages: {
      numeric:
        "`{{className}}` uses the 3.2px spacing unit. Use the spacing scale (p-space-200, gap-space-300) or a layout token (px-page, pt-section, mt-heading, mt-stack, gap-cards, p-card, p-pane); see AGENTS.md, Spacing.",
    },
  },
  create(context) {
    /**
     * @param {any} node
     * @param {string} text
     */
    function check(node, text) {
      for (const className of numericSpacingClasses(text)) {
        context.report({ node, messageId: "numeric", data: { className } });
      }
    }

    return {
      Literal(node) {
        if (typeof node.value === "string") {
          check(node, node.value);
        }
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
    };
  },
};

const plugin = {
  meta: {
    name: "design-system-spacing",
    version: "1.0.0",
  },
  rules: {
    "use-spacing-scale": rule,
  },
};

export default plugin;
