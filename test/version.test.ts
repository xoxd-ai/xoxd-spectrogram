import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

const bazelDep = (module: string, name: string) =>
	module.match(new RegExp(`bazel_dep\\(name = "${name}", version = "([^"]+)"\\)`))?.[1];

describe('version', () => {
	it('MODULE.bazel is the only version site: package.json and BUILD npm_package agree with it', () => {
		const version = read('MODULE.bazel').match(/module\([^)]*version = "([^"]+)"/s)?.[1];
		expect(version).toBe('1.0.0');
		expect(JSON.parse(read('package.json')).version).toBe(version);
		expect(read('BUILD.bazel')).toMatch(new RegExp(`npm_package\\([^)]*version = "${version}"`, 's'));
	});

	it('in-house modules come from the registry only, at their 1.x releases (RU6)', () => {
		const module = read('MODULE.bazel');
		expect(bazelDep(module, 'tummycrypt_tinyland_composables')).toBe('1.0.0');
		expect(bazelDep(module, 'tummycrypt_tinyland_color_utils')).toBe('1.0.0');
		expect(bazelDep(module, 'xoxd_theme')).toBe('0.1.1');
		const pkg = JSON.parse(read('package.json'));
		for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
			expect(Object.keys(pkg[field] ?? {}).filter((name) => name.startsWith('@tummycrypt/'))).toEqual([]);
		}
	});

	it('the RU1 stack is pinned exactly (RU5) and peers are exact (RS11)', () => {
		const { peerDependencies, devDependencies } = JSON.parse(read('package.json'));
		expect(peerDependencies).toEqual({
			'@skeletonlabs/skeleton-svelte': '5.0.1',
			'fft.js': '4.0.4',
			svelte: '5.57.2',
		});
		expect(devDependencies).toMatchObject({
			'@skeletonlabs/skeleton-svelte': '5.0.1',
			svelte: '5.57.2',
			typescript: '7.0.2',
			vite: '8.3.3',
			vitest: '5.0.3',
		});
	});
});
