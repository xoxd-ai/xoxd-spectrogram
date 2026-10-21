#!/usr/bin/env node
// Builds dist/ in one action: svelte-package compiles src/ (runes, .svelte, .d.ts), then
// esbuild bundles the DSP worker into one self-contained dist/worker/dsp.worker.js with
// fft.js and the core inlined (useWorker's `new Worker(url)` is invisible to Vite, so the
// worker must not import anything at runtime). Pattern: tinyland-composables
// scripts/bazel/run-svelte-package.mjs (BAZEL_TARGET → external repo root).
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

function packageRoot() {
	const target = process.env.BAZEL_TARGET ?? '';
	const match = target.match(/^@@?([^/@][^/]*)\/\//);
	return match ? path.join('external', match[1]) : '.';
}

const cwd = packageRoot();
const out = process.argv[2] ?? 'dist';
const require = createRequire(import.meta.url);

function run(bin, args) {
	const result = spawnSync(process.execPath, [bin, ...args], { cwd, stdio: 'inherit', env: process.env });
	if (result.error) process.stderr.write(`build-dist: failed to spawn ${bin}: ${result.error.message}\n`);
	if (result.status !== 0) process.exit(result.status ?? 1);
}

const svelteBin = path.join(path.dirname(require.resolve('@sveltejs/package/package.json')), 'svelte-package.js');
run(svelteBin, ['-i', 'src', '-o', out]);
// svelte-package also emits the unbundled entry; the bundle replaces it.
for (const stale of ['dsp-worker-entry.js', 'dsp-worker-entry.d.ts'])
	rmSync(path.join(cwd, out, 'worker', stale), { force: true });

const esbuild = require('esbuild');
await esbuild.build({
	absWorkingDir: path.resolve(cwd),
	entryPoints: ['src/worker/dsp-worker-entry.ts'],
	outfile: path.join(out, 'worker', 'dsp.worker.js'),
	bundle: true,
	format: 'esm',
	platform: 'browser',
	target: 'es2022',
	// Minified (1.1.0): besides size, this drops the bundle's module-path comments and
	// __commonJS keys (`node_modules/fft.js/lib/fft.js`), which consumers' leak scans
	// flag. fft.js carries no legal comment of its own; NOTICE in //:pkg keeps its MIT
	// attribution, and any legal comment that does appear stays inline.
	minify: true,
	legalComments: 'inline',
	// Bazel stages inputs as symlinks into the execroot; without this the bundle's
	// source-path comments name ../../execroot/_main/bazel-out/... paths.
	preserveSymlinks: true,
	logLevel: 'warning',
});
