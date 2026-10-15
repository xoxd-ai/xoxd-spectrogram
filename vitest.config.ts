import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Rooted at this file: Bazel runs vitest from the runfiles root, not the package.
export default defineConfig({
	root: fileURLToPath(new URL('.', import.meta.url)),
	test: {
		include: ['test/**/*.test.ts'],
		environment: 'node',
		passWithNoTests: false,
	},
});
