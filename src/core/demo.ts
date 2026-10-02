/**
 * Shared demo contract helpers (no Svelte, no DOM). Every component's 'auto' mode goes
 * static under Reveal's ?print-pdf or an explicit ?static; this is the one parser for it.
 */
export type DemoMode = 'auto' | 'live' | 'static';

/** True when a location.search asks for the static render (?print-pdf or ?static, any position). */
export function staticQuery(search: string | null | undefined): boolean {
	if (!search) return false;
	const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
	return params.has('print-pdf') || params.has('static');
}
