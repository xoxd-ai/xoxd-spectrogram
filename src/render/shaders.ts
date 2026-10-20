/**
 * GLSL ES 3.00 sources for the WebGL2 ring. One full-screen triangle generated from
 * gl_VertexID (no vertex buffers), and a fragment shader that draws the mirrored band
 * ring, its held peaks and a flux-driven glow, coloured through a 256×1 palette texture.
 * Low bands sit at the bottom and rise up both sides, as a spectrogram reads.
 */
import { MAX_BANDS } from './features.js';

export const RING_VERTEX_SHADER = `#version 300 es
void main() {
	vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const RING_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
#define MAX_BANDS ${MAX_BANDS}

uniform vec2 u_resolution;
uniform float u_bands[MAX_BANDS];
uniform float u_peaks[MAX_BANDS];
uniform int u_count;
uniform float u_flux;
uniform float u_energy;
uniform sampler2D u_palette;

out vec4 o_colour;

const float PI = 3.141592653589793;

float bandAt(float t) {
	float x = clamp(t, 0.0, 1.0) * float(u_count - 1);
	int i = int(floor(x));
	int j = min(i + 1, u_count - 1);
	return mix(u_bands[i], u_bands[j], fract(x));
}

float peakAt(float t) {
	float x = clamp(t, 0.0, 1.0) * float(u_count - 1);
	int i = int(floor(x));
	int j = min(i + 1, u_count - 1);
	return mix(u_peaks[i], u_peaks[j], fract(x));
}

vec3 ramp(float v) {
	return texture(u_palette, vec2(clamp(v, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).rgb;
}

void main() {
	float side = min(u_resolution.x, u_resolution.y);
	vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / side;
	float px = 1.0 / side;
	float r = length(p);
	float t = abs(atan(p.x, -p.y)) / PI;
	float level = bandAt(t);
	float held = peakAt(t);
	float base = 0.2 + 0.035 * u_flux;
	float reach = 0.2;
	float radius = base + reach * level;
	float d = abs(r - radius);
	float width = 1.5 * px + 0.006 * level;
	float line = 1.0 - smoothstep(width, width + 1.5 * px, d);
	float glow = exp(-d * (26.0 - 12.0 * u_flux)) * (0.3 + 0.7 * level);
	float peak = (1.0 - smoothstep(0.75 * px, 2.0 * px, abs(r - (base + reach * held)))) * held;
	float core = (1.0 - smoothstep(0.0, base, r)) * u_energy * 0.22;
	float v = clamp(max(line * (0.55 + 0.45 * level), 0.75 * glow) + 0.55 * peak + core, 0.0, 1.0);
	o_colour = vec4(ramp(v), 1.0);
}
`;

/** Every uniform the fragment shader declares; the plumbing looks each up once per program. */
export const RING_UNIFORMS = [
	'u_resolution',
	'u_bands',
	'u_peaks',
	'u_count',
	'u_flux',
	'u_energy',
	'u_palette',
] as const;

export type RingUniform = (typeof RING_UNIFORMS)[number];
