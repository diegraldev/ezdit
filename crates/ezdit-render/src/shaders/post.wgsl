// Post pass: camera motion blur and the zoom spotlight, ported from `POST_FRAGMENT`.
//
// The quad is drawn without a vertical flip so the output keeps the scene texture's y-down
// orientation; the final present pass performs the same flip it always has.

struct PostUniform {
    // xy = motion-blur UV offset at half a frame, zw = output resolution.
    velocity: vec4<f32>,
    // xy = spotlight centre in device pixels, z = radius px, w = feather px.
    spotlight: vec4<f32>,
    // x = dim 0..1, y = enabled flag.
    spot: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: PostUniform;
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
    // y-down: uv (0, 0) is the top-left texel.
    out.uv = vec2<f32>(a.x, 1.0 - a.y);
    out.position = vec4<f32>(a * 2.0 - 1.0, 0.0, 1.0);
    return out;
}

fn motion_blurred(uv: vec2<f32>) -> vec4<f32> {
    let velocity = u.velocity.xy;
    if (dot(velocity, velocity) < 1e-12) {
        return textureSample(u_texture, u_sampler, uv);
    }
    var sum = vec4<f32>(0.0);
    var total = 0.0;
    for (var i = 0; i < 8; i = i + 1) {
        let t = (f32(i) + 0.5) / 8.0 * 2.0 - 1.0;
        let weight = exp(-2.0 * t * t);
        sum = sum + textureSample(u_texture, u_sampler, uv + velocity * t) * weight;
        total = total + weight;
    }
    return sum / total;
}

@fragment
fn fs_main(input: VertexOut) -> @location(0) vec4<f32> {
    let base = motion_blurred(input.uv);
    if (u.spot.y < 0.5) {
        return base;
    }

    let resolution = u.velocity.zw;
    let distance_to_focus = length(input.uv * resolution - u.spotlight.xy) - u.spotlight.z;
    let feather = max(u.spotlight.w, 0.5);
    let mask = 1.0 - smoothstep(-feather, 0.0, distance_to_focus);
    if (mask > 0.999) {
        return base;
    }

    let blur_radius = max(4.0, feather * 0.5);
    var sum = vec4<f32>(0.0);
    for (var i = 0; i < 8; i = i + 1) {
        let angle = (f32(i) + 0.5) / 8.0 * 6.2831853;
        let offset = vec2<f32>(cos(angle), sin(angle)) * blur_radius / resolution;
        sum = sum + textureSample(u_texture, u_sampler, input.uv + offset);
    }
    let blurred = sum / 8.0;
    let dimmed = blurred.rgb * (1.0 - clamp(u.spot.x, 0.0, 1.0));
    return vec4<f32>(mix(dimmed, base.rgb, mask), 1.0);
}
