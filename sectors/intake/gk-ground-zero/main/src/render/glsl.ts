// Shared GLSL snippets.
export const NOISE = /* glsl */ `
float gkHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float gkHash3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gkNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = gkHash(i), b = gkHash(i + vec2(1.0, 0.0)), c = gkHash(i + vec2(0.0, 1.0)), d = gkHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float gkFbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++){ s += a * gkNoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
  return s;
}
float gkNoise3(vec3 x){
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gkHash3(i), gkHash3(i + vec3(1,0,0)), f.x), mix(gkHash3(i + vec3(0,1,0)), gkHash3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(gkHash3(i + vec3(0,0,1)), gkHash3(i + vec3(1,0,1)), f.x), mix(gkHash3(i + vec3(0,1,1)), gkHash3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float gkFbm3(vec3 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++){ s += a * gkNoise3(p); p = p * 2.07 + vec3(11.3, 5.1, 7.7); a *= 0.5; }
  return s;
}
// blackbody-ish colour ramp for incandescence, x in 0..1 (cold..white hot)
vec3 gkHeat(float x){
  x = clamp(x, 0.0, 1.0);
  vec3 c = mix(vec3(0.0), vec3(0.9, 0.08, 0.0), smoothstep(0.0, 0.25, x));
  c = mix(c, vec3(1.0, 0.42, 0.04), smoothstep(0.25, 0.5, x));
  c = mix(c, vec3(1.0, 0.82, 0.4), smoothstep(0.5, 0.78, x));
  c = mix(c, vec3(1.0, 0.97, 0.9), smoothstep(0.78, 1.0, x));
  return c;
}
`;

/** Height-integrated exponential fog: extinction s0 at sea level falling off with a
 *  1.1 km scale height, integrated exactly along the eye ray. Returns fog fraction. */
export const FOG_FN = /* glsl */ `
float gkFogFactor(vec3 p, vec3 cam, float s0){
  const float H = 1100.0;
  float L = length(p - cam);
  float y0 = max(cam.y, 0.0), y1 = max(p.y, 0.0);
  float dy = y1 - y0;
  float e0 = exp(-y0 / H);
  float od = abs(dy) < 2.0 ? s0 * L * e0 : s0 * L * H * (e0 - exp(-y1 / H)) / dy;
  return 1.0 - exp(-max(od, 0.0));
}
`;
