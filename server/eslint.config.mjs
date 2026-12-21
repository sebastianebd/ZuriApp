import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "tests/**",
      "scripts/**",
      "migrations/**",
    ],
  },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
    rules: {
      "no-console": "error",
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message:
            "Lee variables de entorno solo en server/config/env.config.ts",
        },
      ],
    },
  },
  {
    files: ["config/env.config.ts"],
    rules: {
      "no-restricted-properties": "off",
    },
  },
];
