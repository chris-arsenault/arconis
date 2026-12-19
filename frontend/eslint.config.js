import js from "@eslint/js";
import ts from "typescript-eslint";
import globals from "globals";
import react from "eslint-plugin-react";
import hooks from "eslint-plugin-react-hooks";
import refresh from "eslint-plugin-react-refresh";
import perf from "eslint-plugin-react-perf";
import a11y from "eslint-plugin-jsx-a11y";
import sonar from "eslint-plugin-sonarjs";
import prettier from "eslint-config-prettier";
import * as ahara from "@ahara/standards/eslint-rules";

const rules = Object.fromEntries(
  Object.entries(ahara).map(([name, rule]) => [
    name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
    rule,
  ])
);
export default ts.config(
  {
    ignores: [
      "dist/**",
      "dist-relay/**",
      "coverage/**",
      "node_modules/**",
      "public/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommendedTypeChecked.map((config) => ({
    ...config,
    files: ["**/*.{ts,tsx}"],
  })),
  {
    files: ["src/**/*.{js,jsx}"],
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { ahara: { rules } },
    rules: { "ahara/no-js-file-extension": "error" },
  },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: {
      react,
      "react-hooks": hooks,
      "react-refresh": refresh,
      "react-perf": perf,
      "jsx-a11y": a11y,
      sonarjs: sonar,
      ahara: { rules },
    },
    settings: { react: { version: "detect" } },
    rules: {
      ...react.configs.recommended.rules,
      ...hooks.configs.recommended.rules,
      ...a11y.configs.recommended.rules,
      // The spatial editor owns keyboard interaction within its application region.
      "jsx-a11y/no-noninteractive-tabindex": ["error", { roles: ["tabpanel", "application"] }],
      ...sonar.configs.recommended.rules,
      // Yjs implements textual serialization, but its YText declarations omit that override.
      "@typescript-eslint/no-base-to-string": [
        "error",
        {
          ignoredTypeNames: ["Error", "RegExp", "URL", "URLSearchParams", "YText"],
        },
      ],
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "react-refresh/only-export-components": "warn",
      "react-perf/jsx-no-new-object-as-prop": "warn",
      "react-perf/jsx-no-new-array-as-prop": "warn",
      complexity: ["error", 10],
      "max-lines": ["error", { max: 400, skipBlankLines: true, skipComments: true }],
      "max-lines-per-function": ["error", { max: 75, skipBlankLines: true, skipComments: true }],
      "max-depth": ["warn", 4],
      "ahara/max-jsx-props": "warn",
      "ahara/no-inline-styles": "error",
      "ahara/no-direct-fetch": "error",
      "ahara/no-direct-store-import": "warn",
      "ahara/no-escape-hatches": "error",
      "ahara/no-manual-async-state": "warn",
      "ahara/no-manual-view-header": "warn",
      "ahara/no-manual-expand-state": "warn",
      "ahara/no-raw-undefined-union": "warn",
      "ahara/no-non-vitest-testing": "error",
      "ahara/no-js-file-extension": "error",
    },
  },
  {
    files: ["src/document/**/*.ts"],
    ignores: ["src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "react",
                "@maxgraph/*",
                "../editor/*",
                "../components/*",
                "../relay/*",
                "../accounts/*",
              ],
              message:
                "Domain policies must remain independent of UI, graph and server implementations.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "src/components/TextProperties.tsx",
      "src/components/MarkdownPreview.tsx",
      "src/components/MarkdownTools.tsx",
      "src/components/ObjectProperties.tsx",
      "src/components/ConnectionControls.tsx",
      "src/components/TopicControls.tsx",
      "src/components/SlideControls.tsx",
      "src/components/CommentControls.tsx",
      "src/components/DrawingTools.tsx",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["../editor/styles", "../editor/controller", "@maxgraph/*"],
              message:
                "Leaf controls consume semantic values and focused operations; compose graph dependencies outside them.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/files/**/*.ts", "src/account/savedRoom.ts"],
    ignores: ["src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["../collaboration/room", "../editor/controller", "@maxgraph/*"],
              message:
                "File and saved-copy operations receive collaborators rather than room or graph implementations.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "src/protocol/**/*.ts",
      "src/collaboration/channel.ts",
      "src/collaboration/serviceProtocol.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "../account/*",
                "../accounts/*",
                "../relay/*",
                "../components/*",
                "../editor/*",
                "@aws-sdk/*",
                "react",
                "@maxgraph/*",
              ],
              message: "Shared protocol contracts must remain runtime-neutral.",
            },
          ],
        },
      ],
      "no-restricted-globals": ["error", "window", "document", "navigator", "BroadcastChannel"],
    },
  },
  {
    files: ["src/viewer/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.ts", "src/**/*.browser.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "../account/*",
                "../accounts/*",
                "../agents/*",
                "../cli/*",
                "../collaboration/*",
                "../components/*",
                "../help/*",
                "../interchange/*",
                "../relay/*",
                "../editor/controller",
                "../editor/drawingEditor",
                "../editor/input",
                "../editor/commandTable",
                "../editor/pointerButtons",
              ],
              message:
                "The readonly viewer must stay independent of collaboration, accounts, relay, help, and editing controllers.",
            },
          ],
        },
      ],
    },
  },
  prettier
);
