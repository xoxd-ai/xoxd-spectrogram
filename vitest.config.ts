import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Rooted at this file: Bazel runs vitest from the runfiles root, not the package.
export default defineConfig({
	root: fileURLToPath(new URL('.', import.meta.url)),
	test: {
		include: ['test/**/*.test.ts'],
		environment: 'node',
		passWithNoTests: false,
		// tinyland-color-utils 0.2.3 ships ESM with extensionless relative imports
		// (dist/utils/color/index.js → './parser'), which Node cannot load; let Vite resolve it.
		server: { deps: { inline: ['@tummycrypt/tinyland-color-utils'] } },
	},
});
