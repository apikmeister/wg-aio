import { base } from "@wg/config/eslint";

export default [...base, { ignores: ["test-results/**", "playwright-report/**"] }];
