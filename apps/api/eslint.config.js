import { base } from "@wg/config/eslint";

const clockOnly = "Use clock.now() for business rules, or realNow() from clock.ts for sessions, OTPs and rate limits.";

export default [
  ...base,
  {
    files: ["src/**/*.ts"],
    ignores: ["src/clock.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: clockOnly },
        { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: clockOnly },
      ],
    },
  },
];
