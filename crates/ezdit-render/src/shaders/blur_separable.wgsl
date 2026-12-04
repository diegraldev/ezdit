// One separable Gaussian axis for a redaction block; run twice (horizontal, then vertical).

struct BlurUniform {
    // xy = full-texture UV per tap.
    step: vec4<f32>,
    // xy = active sub-rect of the fixed scratch target, zw = last valid texel centre.
    scale: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: BlurUniform;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_texture: texture_2d<f32>;

struct VertexOut {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) index: u32) -> VertexOut {
    var corners = array<vec2<f32>, 4>(
        vec2<f32>(0.0, 0.0),
        vec2<f32>(1.0, 0.0),
        vec2<f32>(0.0, 1.0),
        vec2<f32>(1.0, 1.0),
    );
    let a = corners[index];
    var out: VertexOut;
    out.uv = vec2<f32>(a.x, 1.0 - a.y);
    out.position = vec4<f32>(a * 2.0 - 1.0, 0.0, 1.0);
    return out;
}

fn tap(uv: vec2<f32>) -> vec4<f32> {
    return textureSample(u_texture, u_sampler, clamp(uv, vec2<f32>(0.0), u.scale.zw));
}

@fragment
fn fs_main(input: VertexOut) -> @location(0) vec4<f32> {
    let uv = input.uv * u.scale.xy;
    let step = u.step.xy;
    var sum = tap(uv) * 0.2042;
    sum = sum + (tap(uv + step) + tap(uv - step)) * 0.1802;
    sum = sum + (tap(uv + step * 2.0) + tap(uv - step * 2.0)) * 0.1238;
    sum = sum + (tap(uv + step * 3.0) + tap(uv - step * 3.0)) * 0.0663;
    sum = sum + (tap(uv + step * 4.0) + tap(uv - step * 4.0)) * 0.0276;
    return sum;
}
