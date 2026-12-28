#version 300 es
precision highp float;
uniform float time;
uniform float dark;
uniform vec2 size;
out vec4 pixel;

// A silk fold has a narrow specular edge and a much wider, soft underside.
vec3 fold(float d, float width, vec3 tint, float light) {
    float v = d / width;
    float edge = exp(-abs(v) * 55.);
    float falloff = exp(-abs(v) * mix(1.7, 7., smoothstep(-.04, .04, v)));
    float sheen = .52 + .48 * cos(7. * v + light);
    float fibers = pow(.5 + .5 * cos(v * 160. + light), 6.);
    vec3 silk = tint * (falloff * (.25 + .57 * sheen + .04 * fibers) + .22 * exp(-abs(v)));
    return silk + edge * (.32 * tint + .13);
}

void main() {
    vec2 uv = gl_FragCoord.xy / size;
    float t = time * .28;
    float x = uv.x - .5;
    float y = uv.y - .5;
    float a = x + .095 * sin(5. * y + t * .73) + .045 * cos(3. * y - t);
    float wave = .14 * sin(a * 7. + .7 * sin(t)) + .38 * a + .065 * sin(t * 1.2 + 3. * a);
    float d = y - wave;
    float w = .17 + .09 * sin(8. * a - t * .86);
    float blend = smoothstep(-.4, .4, a + .10 * sin(t + 3. * y));
    vec3 blue = vec3(.085, .29, 1.);
    vec3 aqua = vec3(.11, .89, 1.);
    vec3 violet = vec3(.49, .18, 1.);
    vec3 rose = vec3(1., .36, .68);
    vec3 mainColor = mix(mix(blue, aqua, .5 + .46 * cos(11. * a + t)), mix(violet, rose, .45 + .44 * sin(10. * a - t)), blend);
    vec3 glow = fold(d - .12 * cos(7. * a - t * .75), w, mainColor, t + 6. * a);
    glow += .76 * fold(-d - .17 * sin(5. * a + t * .85) - .09, .24 - .42 * w, mix(blue, violet, blend), t - 9. * a);
    glow += .65 * fold(d + .20 + .105 * sin(9. * a + t), .16, mix(violet, blue, blend), .6 * t + 4. * a);
    glow += .32 * fold(-d + .24 + .07 * cos(a * 9. + t), .12, mix(aqua, violet, blend), -t);
    float halo = exp(-4. * abs(y - .5 * x));
    vec3 haze = mix(blue, violet, blend) * halo;
    vec3 night = vec3(.014, .023, .07) + .18 * haze + glow;
    vec3 day = vec3(.975, .982, 1.) - .13 * (1. - mix(blue, violet, blend)) * halo;
    day -= .55 * (1. - mainColor) * glow.b + .24 * vec3(glow.g, glow.r, 0.);
    day += .42 * glow * glow;
    float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .005837)))) - .5;
    pixel = vec4(mix(day, night, dark) + grain * .024, 1.);
}
