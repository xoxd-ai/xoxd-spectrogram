import { describe, expect, it } from 'vitest';
import { staticQuery } from '../../src/core/demo.js';

describe('staticQuery (shared auto → static rule)', () => {
	it('matches Reveal print-pdf and ?static anywhere in the query', () => {
		for (const q of ['?print-pdf', '?static', '?x=1&static', '?static=1', 'print-pdf', '?a=b&print-pdf&c'])
			expect(staticQuery(q), q).toBe(true);
	});
	it('ignores other params, substrings and empty input', () => {
		for (const q of ['', null, undefined, '?', '?statically', '?x=static', '?printpdf'])
			expect(staticQuery(q), String(q)).toBe(false);
	});
});
