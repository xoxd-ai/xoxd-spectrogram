import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

describe('version', () => {
	it('MODULE.bazel is the only version site: package.json and BUILD npm_package agree with it', () => {
		const version = read('MODULE.bazel').match(/module\([^)]*version = "([^"]+)"/s)?.[1];
		expect(version).toBe('0.1.0');
		expect(JSON.parse(read('package.json')).version).toBe(version);
		expect(read('BUILD.bazel')).toMatch(new RegExp(`npm_package\\([^)]*version = "${version}"`, 's'));
	});

	it('peers are pinned to the deck and registry versions', () => {
		const { peerDependencies } = JSON.parse(read('package.json'));
		expect(peerDependencies).toMatchObject({
			'@skeletonlabs/skeleton-svelte': '5.0.1',
			'@tummycrypt/tinyland-composables': '0.2.4',
			'@tummycrypt/tinyland-color-utils': '0.2.3',
			'fft.js': '4.0.4',
		});
	});
});
