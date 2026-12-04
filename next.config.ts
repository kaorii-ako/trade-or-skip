import type { NextConfig } from 'next';

// Pin the workspace root (a stray lockfile in a parent folder confuses Next's inference).
const config: NextConfig = { outputFileTracingRoot: __dirname };
export default config;
