import nextVitals from "eslint-config-next/core-web-vitals";
import { base, webBoundary } from "@wg/config/eslint";

const config = [...base, ...nextVitals, ...webBoundary];

export default config;
