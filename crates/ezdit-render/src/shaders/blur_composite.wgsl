// Composite a blurred redaction block through the rounded, feathered SDF mask.

struct CompositeUniform {
    // xy = capture rect top-left in device pixels, zw = capture size.
    aabb: vec4<f32>,
    // xy = active sub-rect of the scratch texture, zw = last valid texel centre.
    scale: vec4<f32>,
    // xy = block centre, zw = half extents.
    block: vec4<f32>,
    // x = rotation radians, y = feather px, z = radius px, w = opacity.
    block2: vec4<f32>,
    // xy = output resolution.
    resolution: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: CompositeUniform;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_texture: texture_2d<f32>;

struct VertexOut {
    @builtin(position) position: vec4<f32>,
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
    out.position = vec4<f32>(a * 2.0 - 1.0, 0.0, 1.0);
    return out;
}

fn rounded_box(p: vec2<f32>, half_size: vec2<f32>, radius: f32) -> f32 {
    let q = abs(p) - half_size + vec2<f32>(radius);
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

@fragment
fn fs_main(@builtin(position) frag: vec4<f32>) -> @location(0) vec4<f32> {
    // `frag.xy` is y-down device pixels, matching the authoring space.
    let screen = frag.xy;
    let offset = screen - u.block.xy;
    let c = cos(-u.block2.x);
    let s = sin(-u.block2.x);
    let local = vec2<f32>(offset.x * c - offset.y * s, offset.x * s + offset.y * c);
    let edge = rounded_box(local, u.block.zw, u.block2.z);
    let feather = max(u.block2.y, 0.75);
    let mask = 1.0 - smoothstep(-feather, 0.0, edge);
    if (mask <= 0.002) {
        discard;
    }

    let uv = (frag.xy - u.aabb.xy) / u.aabb.zw * u.scale.xy;
    let blurred = textureSample(u_texture, u_sampler, clamp(uv, vec2<f32>(0.0), u.scale.zw));
    let alpha = mask * clamp(u.block2.w, 0.0, 1.0);
    return vec4<f32>(blurred.rgb * alpha, alpha);
}
