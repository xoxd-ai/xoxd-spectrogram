/** True when a location.search asks for the static render (?print-pdf or ?static, any position). */
export function staticQuery(search) {
    if (!search)
        return false;
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    return params.has('print-pdf') || params.has('static');
}
