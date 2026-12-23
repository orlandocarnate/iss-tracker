uniform sampler2D uEarthTexture;
uniform sampler2D uNightTexture;
uniform vec3 uSunDirectionLocal;
uniform float uHasSolarPosition;
uniform float uTextureLongitudeOffset;
varying vec2 vertexUV; // [u,v]
varying vec3 vertexNormal;
varying vec3 earthLocalNormal;


void main() {
    float intensity = 1.05 - dot(vertexNormal, vec3(0.0, 0.0, 1.0));
    vec3 atmosphere = vec3(0.3, 0.6, 1.0) * pow(intensity, 1.5);

    vec2 earthUV = vec2(fract(vertexUV.x + uTextureLongitudeOffset), vertexUV.y);
    vec3 dayColor = texture2D(uEarthTexture, earthUV).rgb;
    vec3 surfaceColor = dayColor;
    if (uHasSolarPosition > 0.5) {
        vec3 nightColor = texture2D(uNightTexture, earthUV).rgb;
        float sunlight = dot(normalize(earthLocalNormal), normalize(uSunDirectionLocal));
        float dayBlend = smoothstep(-0.12, 0.08, sunlight);
        surfaceColor = mix(nightColor, dayColor, dayBlend);
    }

    gl_FragColor = vec4(atmosphere + surfaceColor, 1.0);
}